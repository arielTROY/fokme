#!/usr/bin/env node
/**
 * fokme — one-command AI bug bounty hunter.
 *
 * Zero-dependency terminal UI that:
 *   1. asks for a bug bounty URL + OpenRouter API key (+ hunt budget)
 *   2. drives the fokme pipeline (scout → scaffold → hunt → gate → report)
 *      through omp headless sessions with a live creeping progress bar
 *   3. prints exactly what to paste into HackerOne when finished
 *
 * Usage: fokme [--dry-run] [--workspace <dir>] [--url <u>] [--key <k>]
 *              [--hours <n>] [--resume] [--fresh] [--no-session]
 */
import { emitKeypressEvents } from "node:readline";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "node:process";
import { c, bar, box, clip, padTo, vlen, stripAnsi, wrap, center, fmtDuration } from "../lib/ui.js";
import {
  MODEL, buildStages, handleFromUrl, checkPrereqs,
  ensureWorkspace, loadState, saveState, runStage, killTree,
} from "../lib/stages.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const INSTALL_DIR = resolve(__dirname, "..");
const OUT = process.stdout;

// ---------------------------------------------------------------- CLI args
function parseArgs(argv) {
  const a = {
    dryRun: false, workspace: null, url: null, key: null,
    hours: null, resume: false, fresh: false, noSession: false,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    switch (k) {
      case "--dry-run": a.dryRun = true; break;
      case "--workspace": a.workspace = argv[++i]; break;
      case "--url": a.url = argv[++i]; break;
      case "--key": a.key = argv[++i]; break;
      case "--hours": a.hours = Number(argv[++i]); break;
      case "--resume": a.resume = true; break;
      case "--fresh": a.fresh = true; break;
      case "--no-session": a.noSession = true; break;
      case "-h": case "--help":
        console.log(HELP); process.exit(0);
        break;
      default:
        console.error(`unknown flag: ${k}\n${HELP}`);
        process.exit(1);
    }
  }
  return a;
}

const HELP = `
fokme — one-line AI bug bounty hunter (powered by omp)

  fokme                     interactive TUI
  fokme --dry-run           simulate the whole pipeline (no API calls)

Options:
  --workspace <dir>         hunt workspace (default ~/fokme-workspace)
  --url <program-url>       pre-fill program URL
  --key <sk-or-...>         pre-fill OpenRouter API key
  --hours <n>               hunt budget in hours (default 6)
  --resume                  auto-resume a previous run (skips confirm screens)
  --fresh                   ignore any previous run state
`;

// ---------------------------------------------------------------- painter
let painted = 0;
let paused = false; // stop the interval renderer while another screen paints

function beginScreen() {
  OUT.write("\x1b[?1049h\x1b[?25l"); // alt screen, hide cursor
  painted = 0;
}
function paint(lines) {
  if (painted > 0) OUT.write(`\x1b[${painted}F`);
  OUT.write("\x1b[J");
  OUT.write(lines.join("\n") + "\n");
  painted = lines.length;
}
function endScreen() {
  OUT.write("\x1b[?25h\x1b[?1049l");
}

const W = () => Math.max(58, Math.min(process.stdout.columns || 100, 120));

// ---------------------------------------------------------------- banner
const BANNER = [
  "███████╗ ██████╗ ██╗  ██╗███╗   ███╗███████╗",
  "██╔════╝██╔═══██╗██║ ██╔╝████╗ ████║██╔════╝",
  "█████╗  ██║   ██║█████╔╝ ██╔████╔██║█████╗  ",
  "██╔══╝  ██║   ██║██╔═██╗ ██║╚██╔╝██║██╔══╝  ",
  "██║     ╚██████╔╝██║  ██╗██║ ╚═╝ ██║███████╗",
  "╚═╝      ╚═════╝ ╚═╝  ╚═╝╚═╝     ╚═╝╚══════╝",
];

function bannerFrame(subtitle) {
  const w = W();
  const lines = [""];
  for (const l of BANNER) lines.push(c.magenta(c.bold(center(l, Math.max(45, w - 4)))));
  lines.push(center(c.dim(subtitle ?? ""), w));
  return lines;
}
function ompEnvPath() { return join(homedir(), ".omp", "agent", ".env"); }

/**
 * Persist the OpenRouter key where omp already looks for it (~/.omp/agent/.env).
 * Keeps every other line intact; backs up a previous different key once.
 */
function persistApiKey(key) {
  try {
    const p = ompEnvPath();
    mkdirSync(dirname(p), { recursive: true });
    let lines = [];
    if (existsSync(p)) {
      lines = readFileSync(p, "utf8").split(/\r?\n/);
      const existing = lines.find((l) => /^OPENROUTER_API_KEY=/.test(l));
      const existingVal = existing?.slice("OPENROUTER_API_KEY=".length);
      if (existingVal === key) return;
      if (existingVal) {
        const bak = p + ".bak";
        if (!existsSync(bak)) writeFileSync(bak, lines.join("\n"));
      }
    }
    const others = lines.filter((l) => !/^OPENROUTER_API_KEY=/.test(l) && l !== "");
    writeFileSync(p, [...others, `OPENROUTER_API_KEY=${key}`, ""].join("\n"));
  } catch { /* non-fatal: key still passed via process env */ }
}


// ---------------------------------------------------------------- input
function rawOn() {
  emitKeypressEvents(process.stdin);
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.resume();
}

async function ask(fields) {
  rawOn();
  const results = {};
  for (const f of fields) {
    let val = f.initial ?? "";
    let err = null;
    let seeded = val.length > 0; // untouched prefill: first keystroke replaces it

    // validate-until-valid loop with live redraw on every keystroke
    for (;;) {
      const draw = () => {
        const frame = [
          "",
          ...bannerFrame(`${MODEL} · authorized testing only`),
          "",
          c.cyan(c.bold(` ${f.label}`)),
          f.hint ? c.dim(`   ${clip(f.hint, W() - 8)}`) : "",
          "",
          ` > ${f.mask ? "•".repeat(val.length) : val}${c.dim("▏")}`,
          "",
          err ? c.red(`   ✗ ${err}`) : c.dim(seeded ? "   Enter keeps the prefill · type to replace" : "   Enter to continue"),
          "",
        ];
        paint(frame);
      };
      draw();
      await new Promise((res) => {
        const onKey = (str, key) => {
          if (key && key.ctrl && key.name === "c") { shutdown(null); process.exit(130); }
          let dirty = true;
          if ((key && (key.name === "return" || key.name === "enter"))) {
            process.stdin.removeListener("keypress", onKey);
            res(true);
            return;
          }
          if (key && key.ctrl && key.name === "u") { val = ""; seeded = false; }
          else if (key && key.name === "backspace") { val = val.slice(0, -1); seeded = false; }
          else if (str && !key?.ctrl && !key?.meta && str.length >= 1 &&
                   [...stripAnsi(str)].every((ch) => ch >= " " || ch === "\t")) {
            const add = str.replace(/\t/g, "");
            val = seeded && f.initial ? add : val + add;
            seeded = false;
          } else dirty = false;
          if (!dirty) return;
          draw();
        };
        process.stdin.on("keypress", onKey);
      });
      err = f.validate ? f.validate(String(val).trim()) : null;
      if (!err) break;
    }
    results[f.id] = String(val).trim();
  }
  return results;
}

async function askYesNo(question, defYes = true, extraRows = []) {
  rawOn();
  let sel = defYes ? "yes" : "no";
  const w = W();

  const draw = () => {
    const pill = (on, label) =>
      on ? c.green(c.bold(`[ ${label} ]`)) : c.dim(`  ${label}  `);
    paint([
      "",
      ...extraRows,
      "",
      c.cyan(c.bold(` ${question}`)),
      "",
      center(`${pill(sel === "yes", "yes")}     ${pill(sel === "no", "no")}`, w),
      center(c.dim("←/→ switch · y/n quick-pick · Enter confirm"), w),
      "",
    ]);
  };

  draw();
  return await new Promise((res) => {
    const onKey = (str, key) => {
      if (key && key.ctrl && key.name === "c") { shutdown(null); process.exit(130); }
      if (key && (key.name === "return" || key.name === "enter")) {
        process.stdin.removeListener("keypress", onKey);
        res(sel === "yes");
        return;
      }
      let redraw = true;
      if (key && key.name === "left") sel = "yes";
      else if (key && key.name === "right") sel = "no";
      else if (key && key.name === "tab") sel = sel === "yes" ? "no" : "yes";
      else if (/^y$/i.test(str ?? "")) {
        process.stdin.removeListener("keypress", onKey);
        res(true);
        return;
      } else if (/^n$/i.test(str ?? "")) {
        process.stdin.removeListener("keypress", onKey);
        res(false);
        return;
      } else redraw = false;
      if (redraw) draw();
    };
    process.stdin.on("keypress", onKey);
  });
}

// ---------------------------------------------------------------- settings
function settingsPath() { return join(homedir(), ".fokme", "settings.json"); }
function loadSettings() {
  try { return JSON.parse(readFileSync(settingsPath(), "utf8")); } catch { return {}; }
}
function saveSettings(patch) {
  try {
    mkdirSync(dirname(settingsPath()), { recursive: true });
    writeFileSync(settingsPath(), JSON.stringify({ ...loadSettings(), ...patch }, null, 2));
  } catch { /* best effort */ }
}

// ---------------------------------------------------------------- run screen
const TICKS = { pending: c.dim("·"), run: c.cyan("▶"), done: c.green("✓"), fail: c.red("✗"), skip: c.yellow("⤼") };

async function runPipeline(ctx) {
  const stages = buildStages(ctx);
  const state = new Map(
    stages.map((s) => [s.key, {
      status: ctx.doneKeys.includes(s.key) ? "done" : "pending",
      start: 0, ms: 0, lastLine: "", logPath: null,
    }]),
  );

  let abortRequested = false;
  let activeChildPid = null;
  globalThis.__onSigint = () => {
    abortRequested = true;
    if (activeChildPid) killTree(activeChildPid);
  };

  const t0 = Date.now();
  const renderTimer = setInterval(() => { if (!paused) render(); }, 250);

  try {
    let i = 0;
    while (i < stages.length && !abortRequested) {
      const st = stages[i];
      const s = state.get(st.key);
      if (s.status === "done") { i++; continue; }

      if (st.key === "setup") ensureWorkspace(ctx);

      s.status = "run";
      s.start = Date.now();
      s.lastLine = "";
      paused = false;
      render();

      const res = await runStage(st, ctx, (kind, payload) => {
        if (kind === "spawned") activeChildPid = payload.pid;
        if (kind === "line") s.lastLine = payload;
      });
      activeChildPid = null;
      s.ms = res.ms;
      s.logPath = res.logPath;

      if (res.code !== 0 && !abortRequested) {
        s.status = "fail";
        paused = true;
        render();
        const retry = await failScreen(st, s);
        if (retry) {
          s.status = "pending"; s.start = 0;
          continue; // retry the same stage
        }
        clearInterval(renderTimer);
        shutdown(ctx);
        process.exit(1);
      }
      s.status = abortRequested ? "skip" : "done";

      saveState(ctx, stages.filter((x) => state.get(x.key).status === "done").map((x) => x.key));
      i++;
    }
  } finally {
    clearInterval(renderTimer);
    globalThis.__onSigint = null;
  }

  return { aborted: abortRequested, elapsed: Date.now() - t0 };

  // ---- painter ---------------------------------------------------------
  function render() {
    const w = W();
    const totalWeight = stages.reduce((a, s) => a + s.weight, 0);

    let acc = 0;
    let curLabel = "";
    for (const st of stages) {
      const s = state.get(st.key);
      if (s.status === "run") {
        const el = (Date.now() - s.start) / 1000;
        const creep = Math.min(0.92, 1 - Math.exp(-el / st.tau));
        acc += st.weight * creep;
        curLabel = st.label;
        break;
      }
      if (s.status === "done") { acc += st.weight; continue; }
      break;
    }
    const frac = acc / totalWeight;

    const rows = [];
    rows.push(...bannerFrame(null));
    rows.push("");
    rows.push(center(c.bold("HUNT IN PROGRESS"), w));
    rows.push("");

    if (ctx.warnings?.length) {
      rows.push("");
      rows.push(c.yellow(` ⚠ ${clip(ctx.warnings[0], w - 5)}`));
    }
    for (const st of stages) {
      const s = state.get(st.key);
      const icon = TICKS[s.status] ?? "?";
      const dur =
        s.status === "done" ? c.dim(fmtDuration(s.ms)) :
        s.status === "run" ? c.cyan(fmtDuration(Date.now() - s.start)) : "";
      const marks = st.artifacts()
        .map(([, p]) => (p && existsSync(p) ? c.green("●") : c.dim("○")))
        .join(" ");
      rows.push(` ${icon} ${padTo(clip(st.label, w - 32), w - 28)}${padTo(dur, 11)}${marks}`);
    }

    rows.push("");
    rows.push(" [" + bar(frac, w - 22) + "]");
    const pct = String(Math.floor(frac * 100)).padStart(3);
    rows.push(
      ` ${padTo(c.bold(`${pct}%`), 6)}${c.dim("elapsed ")}${fmtDuration(Date.now() - t0)}` +
      (curLabel ? c.cyan(`  ·  ${clip(curLabel, Math.max(8, w - 34))}`) : ""),
    );

    const running = stages.find((s2) => state.get(s2.key).status === "run");
    const last = running ? stripAnsi(state.get(running.key).lastLine) : "";
    rows.push("");
    rows.push(c.dim(` ── ${clip(last || (running ? "working…" : ""), w - 5)}`));
    rows.push("");
    rows.push(c.dim(` Ctrl+C saves progress & exits  ·  model ${MODEL}${ctx.dryRun ? "  ·  DRY RUN (simulated)" : ""}`));

    const maxRows = process.stdout.rows || rows.length;
    paint(rows.slice(0, maxRows));
  }
}

async function failScreen(stage, s) {
  const tail = tailOf(s.logPath, 12);
  const w = W();
  paint([
    "",
    c.red(c.bold(center(` STAGE FAILED — ${stage.label.toUpperCase()} `, w))),
    "",
    ...box(wrap(tail.length ? tail : "(empty log)", w - 10), w - 4, `logs/${stage.key}.log`, c.red),
    "",
    center(c.bold("R = retry this stage     Q = quit (progress is saved)"), w),
    center(c.dim(clip(s.logPath, w - 4)), w),
    "",
  ]);
  rawOn();
  return await new Promise((res) => {
    const onKey = (str, key) => {
      if ((key && key.ctrl && key.name === "c") || /^q$/i.test(str)) {
        process.stdin.removeListener("keypress", onKey); res(false);
      } else if (/^r$/i.test(str)) {
        process.stdin.removeListener("keypress", onKey); res(true);
      }
    };
    process.stdin.on("keypress", onKey);
  });
}

function tailOf(file, n) {
  try {
    const lines = readFileSync(file, "utf8").split(/\r?\n/).filter((l) => l.trim());
    return lines.slice(-n).join("\n").slice(-4000);
  } catch { return ""; }
}

// ---------------------------------------------------------------- result
function extractReportBits(md) {
  const titleMatch = md.match(/^#\s+(?:Title:\s*)?(.+)$/m);
  const sevMatch = md.match(/Severity:\s*([A-Za-z]+(?:\s+[A-Za-z]+)?)/m);
  return {
    title: titleMatch ? titleMatch[1].trim() : "Security report",
    severity: sevMatch ? sevMatch[1].trim() : "per matrix",
    md,
  };
}

async function resultScreen(ctx, outcome) {
  void outcome;
  const h = ctx.handle;
  const reportPath = join(ctx.ws, "reports", h, "h1-report.md");
  const noSubPath = join(ctx.ws, "reports", h, "NO-SUBMISSION.md");

  const submitted = existsSync(reportPath);
  const srcFile = submitted ? reportPath : noSubPath;
  const md = srcFile && existsSync(srcFile)
    ? readFileSync(srcFile, "utf8")
    : "(report file not found — see logs/report.log in the workspace)";
  const bits = extractReportBits(md);
  const w = W();

  const head = submitted
    ? c.green(c.bold(center("✔ HUNT COMPLETE — READY TO SUBMIT", w)))
    : c.yellow(c.bold(center("⚠ NOTHING CLEARED THE SUBMISSION GATE", w)));

  const instr = submitted
    ? [
        c.bold(" What to do on HackerOne now:"),
        "",
        ` 1. Open  ${c.cyan(`https://hackerone.com/${h}`)}  and click ${c.bold("Submit Report")}.`,
        ` 2. Title:  ${c.yellow(bits.title)}`,
        ` 3. Severity:  ${c.yellow(bits.severity)}${c.dim("  (adjust to the program's matrix)")}`,
        " 4. Paste the report below into the description (Markdown works as-is).",
        ` 5. Attach PoC files from ${c.cyan(clip(join(ctx.ws, "findings", h), w - 30))} if asked.`,
      ]
    : [
        c.bold(" No submission recommended."),
        "",
        " The validator gate rejected every candidate chain.",
        ` Details: ${c.cyan(noSubPath)}`,
        c.bold(" Do not submit weak findings — that is how programs ban hunters."),
      ];

  const bodyCols = w - 12;
  const bodyLines = wrap(md.replace(/\n{3,}/g, "\n\n"), bodyCols);
  const maxBody = Math.max(8, (process.stdout.rows || 40) - instr.length - 16);
  const trimmed = bodyLines.length > maxBody
    ? [...bodyLines.slice(0, maxBody), c.dim(`… ${(bodyLines.length - maxBody)} more lines — full file: ${srcFile}`)]
    : bodyLines;

  beginScreen();
  paint([
    "",
    head,
    "",
    ...instr,
    "",
    ...box(trimmed, w - 4, "report", submitted ? c.green : c.yellow),
    "",
    center(c.dim("O = open workspace folder     Q = quit"), w),
    "",
  ]);

  rawOn();
  await new Promise(() => {
    process.stdin.on("keypress", (str, key) => {
      if ((key && key.ctrl && key.name === "c") || /^q$/i.test(str)) { shutdown(null); process.exit(0); }
      if (/^o$/i.test(str)) openFolder(ctx.ws);
    });
  });
}

function openFolder(dir) {
  try {
    if (platform === "win32") spawn("explorer.exe", [dir], { detached: true, stdio: "ignore" }).unref();
    else if (platform === "darwin") spawn("open", [dir], { detached: true, stdio: "ignore" }).unref();
    else spawn("xdg-open", [dir], { detached: true, stdio: "ignore" }).unref();
  } catch { /* ignore */ }
}

// ---------------------------------------------------------------- shutdown
function shutdown(ctx) {
  if (shutdown._done) return;
  shutdown._done = true;
  endScreen();
  void ctx;
}

process.on("SIGINT", () => {
  if (globalThis.__onSigint) { globalThis.__onSigint(); return; } // run loop handles it
  shutdown(null); process.exit(130);
});

// ---------------------------------------------------------------- headless
async function runHeadless(ctx) {
  console.error(`[fokme] headless run → ${ctx.ws} (model ${MODEL})`);
  const stages = buildStages(ctx);
  for (const st of stages) {
    if (ctx.doneKeys.includes(st.key)) { console.error(`[fokme] ✓ ${st.label} (cached)`); continue; }
    if (st.key === "setup") ensureWorkspace(ctx);
    console.error(`[fokme] ▶ ${st.label} …`);
    const t = Date.now();
    const res = await runStage(st, ctx, (kind, payload) => {
      if (kind === "line") console.error(`[fokme]   ${clip(stripAnsi(payload), 200)}`);
    });
    console.error(`[fokme] ${res.code === 0 ? "✓" : "✗"} ${st.label} (${fmtDuration(res.ms)}, exit ${res.code})`);
    if (res.code !== 0) {
      console.error(`[fokme] log: ${res.logPath}`);
      process.exitCode = 1;
      return;
    }
    ctx.doneKeys.push(st.key);
    saveState(ctx, ctx.doneKeys);
  }
  const rp = join(ctx.ws, "reports", ctx.handle, "h1-report.md");
  const np = join(ctx.ws, "reports", ctx.handle, "NO-SUBMISSION.md");
  const final = existsSync(rp) ? rp : existsSync(np) ? np : null;
  console.error(`[fokme] done. report: ${final ?? "(none)"}`);
  if (final) console.log(readFileSync(final, "utf8"));
}

// ---------------------------------------------------------------- main
function mkCtx(args, ws) {
  return {
    url: args.url,
    handle: handleFromUrl(args.url),
    apiKey: args.key,
    hours: Number(args.hours || 6),
    ws,
    installDir: INSTALL_DIR,
    dryRun: !!args.dryRun,
    keepSessions: !args.noSession,
    doneKeys: [],
  };
}

async function main() {
  const args = parseArgs(process.argv);
  const settings = loadSettings();

  const ws = resolve(
    args.workspace ||
    (args.dryRun ? join(tmpdir(), "fokme-dryrun") : settings.lastWorkspace || join(homedir(), "fokme-workspace")),
  );
  const ctx = mkCtx(args, ws);

  // headless shortcut: full flags + non-TTY stdout
  if (!process.stdout.isTTY && args.url && args.key) {
    const { fatal } = checkPrereqs();
    if (fatal.length) { console.error(fatal.join("\n")); process.exit(1); }
    await runHeadless(ctx);
    return;
  }
  if (!process.stdout.isTTY) {
    console.error("fokme needs an interactive terminal (or pass --url/--key/--workspace for headless mode).");
    process.exit(1);
  }

  beginScreen();

  // ---- collect inputs ---------------------------------------------------
  if (!(args.url && args.key && args.workspace && args.hours)) {
    const got = await ask([
      {
        id: "url", label: "Bug bounty program URL",
        hint: "e.g. https://hackerone.com/acme — HackerOne, Bugcrowd, Intigriti …",
        initial: args.url ?? settings.lastUrl ?? "",
        validate: (v) => (/^(https?:\/\/.+\..+|[a-z0-9][a-z0-9_-]{1,})$/i.test(v.trim())
          ? null : "enter a program URL or handle"),
      },
      {
        id: "key", label: "OpenRouter API key", mask: true,
        hint: "create one at https://openrouter.ai/keys — every hunt agent runs on it",
        initial: args.key ?? "",
        validate: (v) => (!v.trim() ? "API key required"
          : !v.trim().startsWith("sk-or-") ? "OpenRouter keys start with sk-or-" : null),
      },
      {
        id: "hours", label: "Hunt budget in hours",
        hint: "how long the multi-agent hunt phase should dig before giving up (default 6)",
        initial: String(args.hours ?? 6),
        validate: (v) => (Number(v) >= 1 && Number(v) <= 48 ? null : "pick 1–48"),
      },
    ]);
    ctx.url = got.url; ctx.handle = handleFromUrl(got.url);
    ctx.apiKey = got.key; ctx.hours = Number(got.hours);
  }

  // ---- resume detection -------------------------------------------------
  const prior = args.fresh ? null : loadState(ws);
  if (prior && prior.url === ctx.url && Array.isArray(prior.doneKeys) && prior.doneKeys.length > 0) {
    let yes = args.resume;
    if (!yes) {
      beginScreen();
      yes = await askYesNo(`Found a previous fokme run of "${prior.handle}" (${prior.doneKeys.length}/6 phases finished). Resume it?`, true);
    }
    if (yes) ctx.doneKeys = prior.doneKeys.filter((k) =>
      ["setup", "scout", "scaffold", "hunt", "gate", "report"].includes(k));
  }

  // ---- confirm ----------------------------------------------------------
  if (!args.resume) {
    const w = W();
    const summaryRows = [
      "",
      ...bannerFrame(`${MODEL} · powered by omp`),
      "",
      box([
        padTo(` program     ${clip(ctx.url, w - 22)}`, w - 6),
        padTo(` handle      ${clip(ctx.handle, w - 22)}`, w - 6),
        padTo(` workspace   ${clip(ws, w - 22)}`, w - 6),
        padTo(` budget      ~${ctx.hours} h hunt phase (whole run ≈ ${ctx.hours}h + 1h)`, w - 6),
        padTo(` cost        runs on YOUR OpenRouter key — typically $20–$150+`, w - 6),
        padTo(` key storage ${clip(ompEnvPath(), w - 22)} (local only)`, w - 6),
      ], w - 4, "launch plan", c.magenta),
      "",
      ...wrap("Only point fokme at programs you are authorized to test. The pipeline enforces each program's scope and rules of engagement.", w - 8).map((l) => c.dim(" " + l)),
    ];
    const ok = await askYesNo("Launch the hunt now?", false, summaryRows);
    if (!ok) { shutdown(null); process.exit(0); }
  }

  const { fatal, warnings } = checkPrereqs();
  if (fatal.length) {
    beginScreen();
    paint([
      "", c.red(c.bold(" Setup problems:")), "",
      ...fatal.map((p) => c.red("  ✗ " + p)), "",
      c.dim(" Fix these and rerun fokme."), "",
    ]);
    setTimeout(() => process.exit(1), 8000);
    return;
  }
  ctx.warnings = warnings;

  saveSettings({ lastUrl: ctx.url, lastWorkspace: ws });
  if (!ctx.dryRun) persistApiKey(ctx.apiKey);

  // ---- run ----------------------------------------------------------------
  beginScreen();
  let outcome;
  try {
    outcome = await runPipeline(ctx);
  } catch (e) {
    beginScreen();
    paint(["", c.red(" fatal: " + e.message), "", c.dim(String(e.stack).split("\n").slice(0, 8).join("\n")), ""]);
    setTimeout(() => process.exit(1), 9000);
    return;
  }

  if (outcome.aborted) {
    beginScreen();
    paint([
      "",
      c.yellow(c.bold(center("RUN ABORTED — PROGRESS SAVED", W()))),
      "",
      ...wrap(`Finished phases were written to ${ws}. Rerun fokme with the same URL to resume where you left off.`, W() - 6).map((l) => " " + l),
      "",
    ]);
    setTimeout(() => { shutdown(null); process.exit(0); }, 6000);
    return;
  }

  await resultScreen(ctx, outcome);
}

main().catch((e) => { endScreen(); console.error(e); process.exit(1); });
