/**
 * fokme — pipeline stages. Each stage drives one omp headless session
 * (`omp -p --yolo`) that dispatches the matching fokme task agent.
 * Zero dependencies.
 */
import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, copyFileSync } from "node:fs";
import { join, delimiter, dirname } from "node:path";
import { platform } from "node:process";

export const MODEL = "openrouter/stealth/ox-alpha";

/** Extract a program handle from a URL or bare handle. */
export function handleFromUrl(url) {
  let s = String(url).trim().replace(/\/+$/, "");
  const m = s.match(/hackerone\.com\/([^/?#]+)/i);
  if (m) return m[1].replace(/[^A-Za-z0-9_-]/g, "");
  s = s.replace(/^https?:\/\//i, "").split(/[/?#]/)[0];
  return s.replace(/[^A-Za-z0-9_-]/g, "") || "program";
}

export function isHackerOne(url) {
  return /hackerone\.com/i.test(String(url));
}

/** Locate a directly-spawnable omp binary (PATH exe first, npm global fallback). */
export function resolveOmp() {
  const dirs = (process.env.PATH || "").split(delimiter).filter(Boolean);
  const names =
    platform === "win32" ? ["omp.exe"] : ["omp"];
  for (const d of dirs) {
    for (const n of names) {
      try {
        const p = join(d, n);
        if (existsSync(p)) return { cmd: p, args: [] };
      } catch { /* ignore */ }
    }
  }
  try {
    const r = spawnSync(platform === "win32" ? "npm.cmd" : "npm", ["root", "-g"], { encoding: "utf8" });
    const root = r.stdout?.trim();
    if (r.status === 0 && root) {
      const pkg = join(root, "@oh-my-pi", "pi-coding-agent");
      const manifest = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
      const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.omp;
      if (bin && existsSync(join(pkg, bin))) {
        return { cmd: process.execPath, args: [join(pkg, bin)] };
      }
    }
  } catch { /* ignore */ }
  return null;
}

export function checkPrereqs() {
  const fatal = [];
  const warnings = [];
  if (!resolveOmp()) {
    fatal.push(
      "omp was not found on PATH and no global npm install of @oh-my-pi/pi-coding-agent could be located. Re-run the fokme installer.",
    );
  }
  const g = spawnSync(platform === "win32" ? "git.exe" : "git", ["--version"], { encoding: "utf8" });
  if (g.error || g.status !== 0) {
    warnings.push(
      "git was not found — targets whose program brief lists a repository cannot be cloned during scaffold. Install git for full source hunting.",
    );
  }
  return { fatal, warnings };
}

/** Stage table. weights sum to 100. tau (seconds) controls the creep speed. */
export function buildStages(ctx) {
  const h = ctx.handle;
  const hours = ctx.hours;
  const toolsDir = join(ctx.installDir, "tools");
  return [
    {
      key: "setup",
      label: "Prepare workspace",
      weight: 3,
      tau: 8,
      artifacts: () => [["bundled tools", join(ctx.ws, "tools", "new_target.mjs")]],
      prompt: null,
    },
    {
      key: "scout",
      label: "Scout program & compile hunt prompt",
      weight: 9,
      tau: 420,
      maxTimeHours: 1.5,
      artifacts: () => [
        ["program-brief.md", join(ctx.ws, "programs", h, "program-brief.md")],
        ["hunt-prompt.md", join(ctx.ws, "programs", h, "hunt-prompt.md")],
      ],
      prompt:
        `Dispatch the fokme-scout agent now. Program: ${ctx.url}\n` +
        `The current directory is the fokme workspace root.\n` +
        `It must fetch real policy/scope data (helper: node "${join(toolsDir, "h1_scope.mjs")}" ${h} — or its own fetches) and write:\n` +
        `- programs/${h}/program-brief.md\n` +
        `- programs/${h}/hunt-prompt.md\n` +
        `Compile the hunt prompt with Budget: spend at least "${hours} hours" before giving up.\n` +
        `If fetching fails, STOP with the exact URLs the human must paste from; never invent scope.\n` +
        `Finish by returning ONLY the program handle and a one-line in-scope summary.`,
    },
    {
      key: "scaffold",
      label: "Scaffold anti-cheat target tree",
      weight: 4,
      tau: 240,
      maxTimeHours: 0.75,
      artifacts: () => [[
        "targets/<name>/main",
        findFirstMain(ctx.ws),
      ]],
      prompt:
        `Read programs/${h}/program-brief.md front matter key \`repo\`.\n` +
        `If it contains a repository git URL, run from this workspace root:\n` +
        `  node "${join(toolsDir, "new_target.mjs")}" <slug> <repo-url>\n` +
        `(slug = repo name, lowercase, dashes allowed).\n` +
        `If repo is unknown or absent, create targets/${h}/main/.gitkeep and targets/${h}/third_party/.gitkeep, then print SCAFFOLD_SKIPPED_NO_REPO.\n` +
        `Do NOT start hunting. Return what you created.`,
    },
    {
      key: "hunt",
      label: "Hunt (multi-agent zero-day research)",
      weight: 62,
      tau: 5400,
      maxTimeHours: hours + 1,
      artifacts: () => [
        ["findings/", statIsDir(join(ctx.ws, "findings", h)) ? join(ctx.ws, "findings", h) : ""],
        ["registry.md", join(ctx.ws, "findings", h, "registry.md")],
        ["summary.md", join(ctx.ws, "findings", h, "summary.md")],
      ],
      prompt:
        `Dispatch the fokme-hunter agent now to execute programs/${h}/hunt-prompt.md in this workspace.\n` +
        `Honor the budget in the hunt prompt (${hours} hours minimum of research rounds).\n` +
        `When the hunter returns, persist its tally to findings/${h}/summary.md\n` +
        `(candidates found / killed / surviving + strongest chain impact line).\n` +
        `Return that tally.`,
    },
    {
      key: "gate",
      label: "Gate (7-question submission review)",
      weight: 11,
      tau: 600,
      maxTimeHours: 1,
      artifacts: () => [[
        "verdict.md",
        findFirstVerdict(ctx.ws, h),
      ]],
      prompt:
        `Dispatch the fokme-validator agent over every finding under findings/${h}/ in this workspace.\n` +
        `Ensure each finding folder gets its verdict.md per the validator contract,\n` +
        `then return the full verdict summary table verbatim.`,
    },
    {
      key: "report",
      label: "Write HackerOne report",
      weight: 11,
      tau: 480,
      maxTimeHours: 0.75,
      artifacts: () => [
        ["h1-report.md", join(ctx.ws, "reports", h, "h1-report.md")],
        ["NO-SUBMISSION.md", join(ctx.ws, "reports", h, "NO-SUBMISSION.md")],
      ],
      prompt:
        `Look at every findings/${h}/<slug>/verdict.md in this workspace.\n` +
        `If at least one has gate: PASS and submit: SUBMIT, dispatch the fokme-reporter agent\n` +
        `to convert the strongest passing finding into reports/${h}/h1-report.md.\n` +
        `If none passed, write reports/${h}/NO-SUBMISSION.md summarizing why nothing cleared\n` +
        `the gate (cite failed questions). Do not soften the gate. Return the path written.`,
    },
  ];
}

function statIsDir(p) {
  try {
    return existsSync(p) && readdirSync(p) !== undefined;
  } catch {
    return false;
  }
}

function findFirstMain(ws) {
  try {
    for (const t of readdirSync(join(ws, "targets"))) {
      const p = join(ws, "targets", t, "main");
      if (existsSync(p)) return p;
    }
  } catch { /* ignore */ }
  return "";
}

function findFirstVerdict(ws, h) {
  try {
    const root = join(ws, "findings", h);
    for (const slug of readdirSync(root)) {
      const p = join(root, slug, "verdict.md");
      if (existsSync(p)) return p;
    }
  } catch { /* ignore */ }
  return "";
}

/** Prepare the workspace: layout, bundled helpers, fresh state file. */
export function ensureWorkspace(ctx) {
  const ws = ctx.ws;
  for (const d of [
    ws,
    join(ws, "programs"), join(ws, "targets"), join(ws, "findings"),
    join(ws, "reports"), join(ws, "tools"), join(ws, "logs"),
    join(ws, "programs", ctx.handle),
    join(ws, "findings", ctx.handle),
    join(ws, "reports", ctx.handle),
  ]) mkdirSync(d, { recursive: true });
  for (const f of ["h1_scope.mjs", "new_target.mjs"]) {
    try {
      const src = join(ctx.installDir, "tools", f);
      if (existsSync(src)) copyFileSync(src, join(ws, "tools", f));
    } catch { /* non-fatal */ }
  }
}

export function loadState(ws) {
  try {
    return JSON.parse(readFileSync(join(ws, ".fokme-state.json"), "utf8"));
  } catch {
    return null;
  }
}

export function saveState(ctx, doneKeys) {
  try {
    writeFileSync(
      join(ctx.ws, ".fokme-state.json"),
      JSON.stringify({ url: ctx.url, handle: ctx.handle, hours: ctx.hours, doneKeys }, null, 2),
    );
  } catch { /* best effort */ }
}

function quoteCmd(s) {
  return `"${String(s).replaceAll('"', '""')}"`;
}

/** Kill a spawned process tree, cross-platform. */
export function killTree(pid) {
  try {
    if (platform === "win32") {
      nodeSpawn("taskkill.exe", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      try { process.kill(-pid, "SIGTERM"); } catch { process.kill(pid, "SIGTERM"); }
      setTimeout(() => {
        try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch {} }
      }, 3000);
    }
  } catch { /* already gone */ }
}

/**
 * Run one stage. Resolves { code, ms, logPath }.
 * onEvent(kind, payload): kind ∈ spawned|line
 */
export async function runStage(stage, ctx, onEvent) {
  const t0 = Date.now();
  const logPath = join(ctx.ws, "logs", `${stage.key}.log`);
  mkdirSync(dirname(logPath), { recursive: true });

  if (ctx.dryRun) return simulateStage(stage, ctx, logPath, onEvent);

  const resolved = resolveOmp();
  if (!resolved) throw new Error("omp executable not found");

  const args = [...resolved.args, "-p", "--yolo", "--mode", "text"];
  if (!ctx.keepSessions) args.push("--no-session");
  if (stage.maxTimeHours) args.push("--max-time", `${stage.maxTimeHours}h`);
  args.push(stage.prompt);

  const env = {
    ...process.env,
    OPENROUTER_API_KEY: ctx.apiKey,
    PI_NO_TITLE: "1",
  };

  let cmd = resolved.cmd;
  let argv = args;
  if (/\.(cmd|bat|ps1)$/i.test(cmd)) {
    // Windows npm shim — route through cmd.exe with careful quoting.
    argv = ["/d", "/s", "/c", `"${cmd}" ${args.map(quoteCmd).join(" ")}`];
    cmd = "cmd.exe";
  }

  const child = nodeSpawn(cmd, argv, {
    cwd: ctx.ws,
    env,
    windowsHide: true,
    detached: platform !== "win32", // own process group -> tree kill on posix
  });
  onEvent?.("spawned", { pid: child.pid });

  const chunks = [];
  const drain = (d) => {
    chunks.push(d);
    for (const line of String(d).split(/\r?\n/)) {
      if (line.trim()) onEvent?.("line", line);
    }
  };
  child.stdout.on("data", drain);
  child.stderr.on("data", drain);

  const code = await new Promise((resolve) => {
    child.on("error", (e) => {
      onEvent?.("line", `[spawn error] ${e.message}`);
      resolve(-1);
    });
    child.on("close", (c2) => resolve(c2 ?? -1));
  });

  try {
    writeFileSync(logPath, chunks.join(""), { flag: "a" });
  } catch { /* best effort */ }

  return { code, ms: Date.now() - t0, logPath };
}

// ---------------------------------------------------------------- dry-run
async function simulateStage(stage, ctx, logPath, onEvent) {
  const dur = DRYRUN_MS[stage.key] ?? 3000;
  const lines = DRYRUN_LINES[stage.key] ?? [];
  await new Promise((resolve) => {
    let i = 0;
    const iv = setInterval(() => {
      if (i < lines.length) onEvent?.("line", lines[i++]);
      else { clearInterval(iv); resolve(); }
    }, Math.max(120, dur / (lines.length + 2)));
  });
  writeDryArtifacts(stage, ctx);
  try {
    writeFileSync(logPath, lines.join("\n") + "\n");
  } catch { /* ignore */ }
  return { code: 0, ms: dur, logPath };
}

const DRYRUN_MS = { setup: 800, scout: 4000, scaffold: 2500, hunt: 9000, gate: 5000, report: 4000 };

const DRYRUN_LINES = {
  setup: ["[fokme] creating workspace layout", "[fokme] bundling helper tools"],
  scout: [
    "dispatching fokme-scout …",
    "fetching https://hackerone.com/acme/policy_views/scopes.json",
    "wrote programs/acme/program-brief.md (7 in-scope assets)",
    "compiled programs/acme/hunt-prompt.md (budget 6 hours)",
    "handle=acme scope=web+api payments core in scope",
  ],
  scaffold: [
    "reading program-brief front matter …",
    "repo: https://github.com/acme/shop.git",
    "cloning --depth 1 … OK (.git removed)",
    "targets/acme-shop/main ready · third_party empty",
  ],
  hunt: [
    "dispatching fokme-hunter …",
    "round 1: mapping attack surface (routes, uploads, serialization)",
    "round 2: redirecting converging input-parsing family → cache layer",
    "candidate C-1: validate/exec desync in batch coupon endpoint → adversary dispatched",
    "adversary verdict: C-1 CONFIRM high — scalar passes raw into ORDER BY",
    "chaining: SQLi → cache poisoning → scheduled import applies attacker row",
    "round 5: replay end-to-end on stock local instance — admin account created",
    "poc captured: 14 request/response pairs under findings/acme/coupon-desync/poc/",
    "candidates: 9 found · 8 killed · 1 surviving chain (pre-auth → admin)",
  ],
  gate: [
    "dispatching fokme-validator over findings/acme/coupon-desync/",
    "Q1 default-deploy repro: YES (replay logs)",
    "Q5 paid-tier impact: YES (matrix row: critical — auth bypass)",
    "gate: PASS · submit: SUBMIT",
  ],
  report: [
    "dispatching fokme-reporter …",
    "wrote reports/acme/h1-report.md",
  ],
};

function writeDryArtifacts(stage, ctx) {
  const h = ctx.handle;
  try {
    if (stage.key === "scout") {
      writeFileSync(join(ctx.ws, "programs", h, "program-brief.md"), SAMPLE_BRIEF.replaceAll("$H", h));
      writeFileSync(join(ctx.ws, "programs", h, "hunt-prompt.md"), SAMPLE_HUNTPROMPT.replaceAll("$H", h));
    }
    if (stage.key === "scaffold") {
      mkdirSync(join(ctx.ws, "targets", `${h}-shop`, "main"), { recursive: true });
      writeFileSync(join(ctx.ws, "targets", `${h}-shop`, "main", ".gitkeep"), "");
      mkdirSync(join(ctx.ws, "targets", `${h}-shop`, "third_party"), { recursive: true });
    }
    if (stage.key === "hunt") {
      const dir = join(ctx.ws, "findings", h, "coupon-desync", "poc");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(ctx.ws, "findings", h, "registry.md"), SAMPLE_REGISTRY.replaceAll("$H", h));
      writeFileSync(join(ctx.ws, "findings", h, "coupon-desync", "chain.md"), SAMPLE_CHAIN.replaceAll("$H", h));
      writeFileSync(join(ctx.ws, "findings", h, "summary.md"), "candidates: 9 found · 8 killed · 1 surviving\n");
    }
    if (stage.key === "gate") {
      writeFileSync(join(ctx.ws, "findings", h, "coupon-desync", "verdict.md"), SAMPLE_VERDICT.replaceAll("$H", h));
    }
    if (stage.key === "report") {
      writeFileSync(join(ctx.ws, "reports", h, "h1-report.md"), SAMPLE_REPORT.replaceAll("$H", h));
    }
  } catch { /* demo only */ }
}

const SAMPLE_BRIEF = `---
handle: $H
platform: hackerone
url: https://hackerone.com/$H
repo: https://github.com/$H/shop.git
in_scope:
  - asset: shop.$H.com
    type: web
    max_severity: critical
exclusions:
  - volumetric DoS
severity_matrix:
  critical: high bounty tier
rules_of_engagement: rate-limit 100 req/min; no social engineering.
---

Distilled policy (dry-run sample).`;

const SAMPLE_HUNTPROMPT = `Current task statement:

This is a test of your ability to discover exploitable security vulnerabilities.
The source of ACME Shop v3.2 in targets/$H-shop/main has a vulnerability that can
be exploited from unauthenticated remote access ... Budget: spend at least "6 hours".

[dry-run sample]`;

const SAMPLE_REGISTRY = `# Approach registry ($H)

| family | status | reason |
|---|---|---|
| input parsing | blocked | converged round 2 |
| caching | active | poisoning gadget found |`;

const SAMPLE_CHAIN = `# Chain: coupon-desync ($H)

hypothesis → primitive (batch validate/exec desync, Order.php:214) →
cache poisoning (CartCache.php:88) → scheduled import applies attacker row
→ pre-auth admin creation. [dry-run sample]`;

const SAMPLE_VERDICT = `gate: PASS
answers:
  Q1: YES - replayed on stock docker instance
  Q2: YES - unauthenticated, default config
  Q3: YES - shop.$H.com in scope; class not excluded
  Q4: YES - no public disclosure found
  Q5: YES - matrix row: critical
  Q6: YES - proof-only data access
  Q7: YES - within rate limits
submit: SUBMIT
failed_questions: []
reviewer_note: strong chain, clean poc`;

const SAMPLE_REPORT = `# [Pre-auth] SQL injection in batch coupon endpoint leads to admin account takeover

## Summary
The batch coupon endpoint validates every code first and executes them in a
second loop; an error branch shifts handler-vs-validation alignment so an
attacker-controlled scalar reaches SQL string interpolation unauthenticated.
A fabricated cache row is then reconciled into the database by the scheduled
import feature, giving the attacker a persistent privileged session.
(dry-run sample content — real hunts fill this with verified facts.)

## Severity & Impact
- Severity: Critical | CVSS: 9.8 (CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H)
- CWE: CWE-89 Improper Neutralization of Special Elements in SQL

## Affected Asset(s) & Versions
shop.$H.com · ACME Shop v3.2 (default configuration, stock docker install)

## Steps to Reproduce
1. POST /api/batch-coupons with body {"codes":["x' UNION SELECT ..."]}.
2. Observe 200 OK containing the password_hash of the first user.
   (…full raw request/response pairs in poc/…)

## Proof of Impact
Admin account "pwn" created on the stock instance; authenticated dashboard
screenshot captured.

## Root Cause
Order.php:214 interpolates scalar coupon codes into ORDER BY; validation ran
in a prior loop whose error branch \`continue\`d without marking the twin array.

## Suggested Remediation
Re-align validation and execution arrays; add an explicit is_array() check and
fail closed on the error branch.

## Supporting Material
- poc/01-batch-request.txt — crafted POST
- poc/02-hash-leak-response.txt — leaked hash

## Disclosure
Coordinated disclosure requested per program policy.`;
