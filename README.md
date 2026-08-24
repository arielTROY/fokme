<div align="center">

<img src="assets/banner.png" alt="fokme — AI bug bounty hunter" width="100%"/>

**One command. One API key. One URL. Hours of autonomous, multi-agent vulnerability research — ending in a submission-ready HackerOne report.**

`macOS` · `Linux` · `Windows` · `Node.js 18+` · [`omp`](https://omp.sh) · `openrouter/stealth/ox-alpha`

[Install](#-install) · [How it works](#-how-it-works) · [What you get](#-what-you-get) · [Costs](#-costs--runtime) · [Safety](#-safety--legal) · [Troubleshooting](#-troubleshooting)

</div>

---

## ⚠ Read this first

fokme is a tool for **authorized bug bounty research only**. It hunts against the program you point it at and enforces that program's published scope and rules of engagement — but *you* are the one responsible for authorization, for what the tool spends on your API key, and for everything it submits under your name. Never point fokme at systems you are not explicitly authorized to test.

---

## 🚀 Install

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/arielTROY/fokme/main/install.sh | bash
```

### Windows — PowerShell

```powershell
irm https://raw.githubusercontent.com/arielTROY/fokme/main/install.ps1 | iex
```

### Windows — Command Prompt (cmd)

```bat
powershell -NoProfile -Command "irm https://raw.githubusercontent.com/arielTROY/fokme/main/install.ps1 | iex"
```

> The installer is **iex-safe**: it never calls `exit`, so a piped run can't close your shell, and a failed step surfaces as a red error instead of killing your terminal.

> **Forking this repo?** The installers default to `arielTROY/fokme`. Change the `REPO` variable at the top of `install.sh` (and `$Repo` in `install.ps1`) to your own slug — then your users get true one-liners.

That single line:

1. installs **Node.js** if missing,
2. installs **[omp](https://omp.sh)** (`@oh-my-pi/pi-coding-agent`) — the coding-agent harness fokme drives,
3. bundles the **fokme-method skill + 5 task agents** into `~/.omp/agent/`,
4. sets your default model to **`openrouter/stealth/ox-alpha`** (only if you have no model roles yet),
5. launches the **fokme TUI**, which asks for exactly two things:

| Prompt | What to enter |
|---|---|
| **Bug bounty program URL** | e.g. `https://hackerone.com/acme` |
| **OpenRouter API key** | create one at [openrouter.ai/keys](https://openrouter.ai/keys) |

Then press Enter. A live progress bar tracks the pipeline while it runs — sometimes for hours — and when it finishes, fokme shows you **exactly what to paste into HackerOne**: title, severity, and the full report body.

> Want to see the whole flow without spending anything? Run `fokme --dry-run`.

---

## 🧠 How it works

fokme is a staged pipeline built on the [wp2shell](https://www.searchlight.cy) methodology: a multi-agent LLM found a pre-auth SQLi in WordPress core and chained it to RCE by refusing to stop at the first bug. Every stage is an omp headless session dispatching a specialized task agent; every artifact lands in a plain-text workspace you can audit.

```mermaid
flowchart LR
    U["TUI onboarding\nURL + OpenRouter key"] --> S
    subgraph P[fokme pipeline]
        S["🔍 scout\nfetch real policy/scope\ncompile hunt prompt"] --> F
        F["🧱 scaffold\ntarget source, .git removed\nanti-cheat tree"] --> H
        H["⚔️ hunt\nmulti-agent rounds\nadversarial verification"] --> G
        G["🛡 gate\n7-question submission\nreview — no waivers"] --> R
        R["📝 report\nsubmission-ready\nH1 markdown"]
    end
    R --> O["paste into HackerOne"]
```

**The discipline that makes it work:**

- **Anti-cheat environment** — target `.git` history is deleted so agents must find bugs from first principles, not changelog diffing.
- **Approach-family portfolio** — up to ~4 concurrent agent rounds across input parsing, uploads, serialization, caching, races, mass assignment… stalled families are blocked, fresh mechanisms reopen them.
- **Adversarial double-check** — every concrete bug is attacked by a dedicated adversary agent before it may enter a chain.
- **Escalation ladder** — read-only leak → authz bypass → arbitrary write → code exec. Intermediate bugs are chain links.
- **A submission gate with no waivers** — any failed question of the seven kills the finding. fokme would rather tell you "nothing to submit" than let you burn reputation on a duplicate.

### Workspace layout

```
~/fokme-workspace/
├── programs/<handle>/program-brief.md   # scope, exclusions, severity matrix
├── programs/<handle>/hunt-prompt.md     # compiled hunting prompt
├── targets/<name>/main/                 # source under audit (.git removed)
├── findings/<handle>/<slug>/chain.md    # hypothesis → primitives → impact
├── findings/<handle>/<slug>/poc/        # raw requests/responses
├── findings/<handle>/<slug>/verdict.md  # adversary + gate verdicts
├── reports/<handle>/h1-report.md        # ← what you paste into HackerOne
└── logs/<phase>.log                     # full session logs per phase
```

Interrupted? Progress is checkpointed after every phase — rerun `fokme` with the same URL and it resumes where it stopped.

---

## 📦 What you get

When the run finishes, the TUI shows a final screen with:

1. **Where to submit** — a direct link to your program's HackerOne page.
2. **The title** — e.g. `[Pre-auth] SQL injection in batch coupon endpoint leads to admin account takeover`.
3. **Severity** — mapped from the program's own published matrix.
4. **The full report body** — summary, CVSS/CWE, numbered reproduction with raw HTTP, proof of impact, root cause with file:line references, and remediation guidance — all traceable to captured PoC artifacts.

If nothing survives the gate, fokme says so plainly and writes `NO-SUBMISSION.md` explaining why. It will never hand you a padded report.

---

## 💸 Costs & runtime

| Phase | Typical duration |
|---|---|
| Scout (policy fetch + prompt compile) | ~10–30 min |
| Scaffold (clone target) | ~5 min |
| Hunt (the long part — budget configurable) | **your budget, default 6 h+** |
| Gate (7-question review) | ~15–30 min |
| Report writing | ~10–20 min |

Every token is billed to **your OpenRouter key**. A multi-hour multi-agent hunt typically costs somewhere between \$20 and \$150+ depending on budget and how deep the research goes. Start with a smaller `--hours` value on your first run if you want to bound spend.

---

## 🔒 Safety & legal

- **Authorization is yours.** fokme only operates against assets listed in the program brief it fetches at scout time; if fetching fails, it stops and asks rather than guessing.
- **Rules of engagement are enforced downstream too:** no destructive testing, no DoS, no prohibited automated scanning, minimal data access for proof only.
- **Stop-at-proof:** escalation halts the moment impact is demonstrated on an instance the pipeline controls.
- **No silent submissions.** fokme never posts to HackerOne — you review, then you paste.
- Your API key is stored locally in `~/.omp/agent/.env` (the location omp itself reads). Nothing is sent anywhere except OpenRouter's API and the program pages being analyzed.

---

## ⚙ Configuration reference

| What | Where |
|---|---|
| Skill | `~/.omp/agent/skills/fokme-method/SKILL.md` |
| Task agents | `~/.omp/agent/agents/fokme-{scout,hunter,adversary,validator,reporter}.md` |
| Program files (CLI) | `~/.fokme/bin/fokme.js` (+ shim on `PATH`) |
| Default model config | `~/.omp/agent/config.yml` → `modelRoles.*` |
| Bundled default config (reference) | [`config/fokme.default.yml`](config/fokme.default.yml) |
| API key | `~/.omp/agent/.env` → `OPENROUTER_API_KEY=sk-or-...` |
| Hunt workspaces | `~/fokme-workspace` (override: `--workspace <dir>`) |

**Use a different model?**

```bash
omp config set modelRoles '{"default":"<provider/model>","smol":"<provider/model>","slow":"<provider/model>","task":"<provider/model>","plan":"<provider/model>"}'
```

or pin it per-run: `fokme ... ` runs honor your global roles unless overridden in omp. The bundled default is `openrouter/stealth/ox-alpha` (1M context, 131K output).

**CLI flags**

```text
fokme --dry-run            simulate the whole pipeline (no API calls)
fokme --workspace <dir>    choose a different hunt workspace
fokme --url <u> --key <k>  non-interactive (also enables headless pipes)
fokme --hours <n>          hunt budget, 1–48 (default 6)
fokme --resume             skip prompts, resume previous run
fokme --fresh              ignore previous run state
fokme --no-session         ephemeral omp sessions (smaller disk usage)
```

---

## 🩺 Troubleshooting

<details>
<summary><b><code>fokme</code> command not found (Windows)</b></summary>

The installer adds `%USERPROFILE%\.fokme\bin` to your user PATH. Open a new terminal, or run `%USERPROFILE%\.fokme\bin\fokme.cmd`.
</details>
<details>
<summary><b>"omp was not found on PATH"</b></summary>

Reinstall with `npm install -g @oh-my-pi/pi-coding-agent`, then rerun fokme. Requires Node ≥ 18.
</details>
<details>
<summary><b>A phase failed (network, rate limit…)</b></summary>

The failure screen shows the log tail; press <kbd>R</kbd> to retry that phase. Full logs live in `<workspace>/logs/`.
</details>
<details>
<summary><b>HackerOne policy fetch fails at scout</b></summary>

Some programs block automated fetches. The scout stops and tells you which URLs to open manually — paste the content where it asks, then retry the phase.
</details>
<details>
<summary><b>I want to stop mid-hunt without losing progress</b></summary>

<kbd>Ctrl+C</kbd>. Completed phases are saved; rerun fokme with the same URL to resume.
</details>

---

## ❓ FAQ

**Does fokme submit reports automatically?**
No — deliberately. It produces the report and tells you what to paste. You stay the accountable researcher.

**Why an agent harness instead of a scanner?**
Scanners match known patterns. This methodology does first-principles source review with adversarial self-checking, which is how novel chains (validate/exec desyncs → cache poisoning → privilege assumption → RCE) get discovered.

**Which platforms besides HackerOne?**
The scout handles Bugcrowd, Intigriti, YesWeHack and self-hosted policy pages; the pipeline is platform-neutral after the brief exists.

**Can I use my own model/provider?**
Yes — any omp-supported provider. See configuration above.

---

<div align="center">

Built as a public service for the bug bounty community.
Methodology distilled from Searchlight Cyber's wp2shell research.
**Test only what you're authorized to test.**

[MIT License](LICENSE)

</div>
