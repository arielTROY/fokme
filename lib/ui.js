/**
 * fokme — tiny zero-dependency terminal UI helpers (ANSI).
 * No external packages: the installer only needs Node.js.
 */

export const ESC = "\x1b[";
const R = "\x1b[0m";

export const c = {
  bold: (s) => `\x1b[1m${s}${R}`,
  dim: (s) => `\x1b[2m${s}${R}`,
  red: (s) => `\x1b[31m${s}${R}`,
  green: (s) => `\x1b[32m${s}${R}`,
  yellow: (s) => `\x1b[33m${s}${R}`,
  blue: (s) => `\x1b[34m${s}${R}`,
  magenta: (s) => `\x1b[35m${s}${R}`,
  cyan: (s) => `\x1b[36m${s}${R}`,
};

/** Gradient progress bar, truecolor, degrades to cyan on dumb terminals. */
export function bar(frac, width, t) {
  const f = Math.max(0, Math.min(1, frac));
  const filled = Math.round(f * width);
  const cells = [];
  for (let i = 0; i < width; i++) {
    if (i < filled) {
      if (supportsTruecolor()) {
        // deep violet -> hot magenta -> amber across the filled span
        const p = width > 1 ? i / (width - 1) : 0;
        const [r, g, b] = lerp3(
          [88, 60, 220],
          [214, 48, 190],
          [255, 148, 54],
          p,
        );
        cells.push(`\x1b[38;2;${r};${g};${b}m█${R}`);
      } else {
        cells.push(`\x1b[36m█${R}`);
      }
    } else {
      cells.push(c.dim("░"));
    }
  }
  void t;
  return cells.join("");
}

function supportsTruecolor() {
  return (
    process.env.COLORTERM === "truecolor" ||
    process.env.COLORTERM === "24bit" ||
    process.env.WT_SESSION !== undefined || // Windows Terminal
    process.env.TERM_PROGRAM === "iTerm.app" ||
    process.env.TERM_PROGRAM === "vscode"
  );
}

function lerp3(a, b, cc, p) {
  const mix = (u, v, k) => u.map((x, i) => Math.round(x + (v[i] - x) * k));
  return p < 0.5 ? mix(a, b, p * 2) : mix(b, cc, (p - 0.5) * 2);
}

/** Visible length ignoring ANSI escapes. */
export function vlen(s) {
  return stripAnsi(s).length;
}

export function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return String(s).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "");
}

/** Truncate to n visible cells, appending an ellipsis when cut. */
export function clip(s, n) {
  const plain = String(s);
  if (vlen(plain) <= n) return plain;
  let out = "";
  let used = 0;
  for (const ch of plain) {
    if (used + 1 > n - 1) break;
    out += ch;
    used++;
  }
  return out + "…";
}

/** Pad a line (ANSI-aware) to exactly n visible columns. */
export function padTo(s, n) {
  const v = vlen(s);
  return v >= n ? s : s + " ".repeat(n - v);
}

export function center(s, n) {
  const v = vlen(s);
  if (v >= n) return s;
  const left = Math.floor((n - v) / 2);
  return " ".repeat(left) + s;
}

const BOX = {
  tl: "╭", tr: "╮", bl: "╰", br: "╯", h: "─", v: "│",
};

/** Wrap plain text to n visible columns. */
export function wrap(text, n) {
  const out = [];
  for (const rawLine of String(text).split("\n")) {
    if (rawLine === "") { out.push(""); continue; }
    let line = "";
    for (const word of rawLine.split(" ")) {
      if (line === "") line = word;
      else if (vlen(line) + 1 + vlen(word) <= n) line += " " + word;
      else { out.push(line); line = word; }
      while (vlen(line) > n) { // hard-split very long words
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line);
  }
  return out;
}
/** Build a box around already-wrapped lines. Title optional (right-aligned on the border). */
export function box(lines, width, title, accent = (s) => s) {
  const inner = width - 2;
  let top = accent(`${BOX.tl}${BOX.h.repeat(inner)}${BOX.tr}`);
  if (title) {
    const t = ` ${clip(title, Math.max(4, inner - 4))} `;
    const fill = Math.max(0, inner - t.length);
    top = accent(BOX.tl) + accent(BOX.h.repeat(fill)) + c.bold(t) + accent(BOX.tr);
  }
  const mid = lines.map((l) => accent(BOX.v) + padTo(l, inner) + accent(BOX.v));
  const bot = accent(`${BOX.bl}${BOX.h.repeat(inner)}${BOX.br}`);
  return [top, ...mid, bot];
}

export function fmtDuration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const mm = String(m).padStart(2, "0");
  const sss = String(ss).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${sss}` : `${String(h).padStart(2, "0")}:${mm}:${sss}`;
}
