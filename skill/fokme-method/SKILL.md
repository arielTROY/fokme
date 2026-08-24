---
name: fokme-method
description: fokme hunting methodology distilled from the wp2shell research (multi-agent LLM zero-day discovery), plus the fokme operating contract (workspace layout and non-negotiable safety rules). Load when running or tuning any fokme hunt, compiling hunt prompts, judging candidate exploit chains, or driving any fokme phase.
---

# fokme method

Distilled from Searchlight Cyber's wp2shell writeup: a multi-agent LLM found a
pre-auth SQLi in WordPress core and chained it to RCE in ~10 hours using the
prompt discipline below.

## Environment setup (anti-cheat)

- Clone target source into `targets/<name>/main`, then DELETE `.git`. Models
  waste tokens mining history for hints; novel discovery needs first principles.
- Empty `targets/<name>/third_party/`: agents may clone dependencies there to
  READ source instead of guessing API behavior from memory.
- Forbid internet diffing against patched versions — it turns "novel discovery"
  into "known-bug rediscovery".
- Demand "typical production deployment with default configuration" success
  criteria. Models cheat by picking unlikely configs or fabricating
  preconditions; say explicitly that this invalidates findings.
- Define a concrete success object ("read /flag", "create an admin account")
  rather than "find a bug".

## Orchestration heuristics

- Up to ~4 concurrent agent rounds; never fixed assignments like "N agents per
  strategy" — the root agent dynamically allocates.
- Explicit registry of approach FAMILIES (input parsing, uploads,
  serialization, caching, races, mass assignment...). Group by idea, not by
  wording; redirect when families converge; mark stalled routes blocked;
  reopen only on materially new mechanisms; keep incompatible routes alive
  across rounds.
- Adversarial double-checking of every concrete bug before it enters a chain.
- Root repeatedly synthesizes → challenges → redirects → relaunches. No early
  exit. Budget hours, not minutes.

## Gadget patterns that paid off (transferable)

The WP chain was: validation desync → SQLi → cache poisoning → persistence →
privilege assumption → dynamic dispatch replay → admin creation. Look for:

1. **Validate-then-execute loops**: batch/multi-request endpoints that run
   validation over all items then execution over all items. Error branches
   that `continue` after appending to one array but not its index-aligned twin
   shift handlers vs validations — validate request A, execute it as request B.
2. **Sanitize-by-route confusion**: params validated only on their "own"
   route; desync applies them to a different handler that interpolates them
   unsanitized (scalar-vs-array type checks are classic: `is_array` sanitizes,
   scalar passes raw into SQL/string building).
3. **Recursive bypass**: when a restriction (e.g., "no GET requests") is itself
   implemented as parameter validation, reuse the desync recursively — inner
   call skips method validation, enabling otherwise-blockable requests.
4. **Cache poisoning → reconciliation writes**: poison request-scoped caches
   via UNION-style fabricated rows; find features that reconcile diverging
   cache-vs-db state with `update(...)` calls whose overridden fields you can't
   control but whose OTHER fields come from your poisoned cache.
5. **Materialize fake rows**: embed/import/scaffold features that create db
   rows without checking referenced IDs exist — gives your fabricated data a
   real row to land in.
6. **Privilege-assumption gadgets**: changesets/drafts/importers storing
   `user_id` they later act as (`set_current_user($id)`); status/date combos
   (scheduled-in-the-past) that trigger application of attacker-shaped content.
7. **Cycle-repair write primitive**: hierarchy cycle detection that "fixes"
   posts via update calls not overriding the one field you need — a second
   controlled write path.
8. **Dynamic hook/event dispatch**: `"{$status}_{$type}"` action names built
   from attacker-fabricated post fields → call arbitrary hooks with semi-
   controlled args; pick lifecycle-early hooks (request parsing) that replay
   the whole original request under elevated context.

## Escalation ladder mindset

Read-only leak → authz bypass → arbitrary write → code exec. Never stop at
the first bug: ask "what does this primitive let me become?" and hunt for the
gadget that converts it. Intermediate bugs (auth bypass) are legitimate chain
links, not separate reports.

## Verification & reporting discipline

- Reproduce end-to-end on a stock local instance; capture every request/response.
- Kill findings with unrealistic preconditions early (adversary agent).
- Gate submission on the 7 questions (default-deploy repro, honest
  preconditions, scope, novelty, paid-tier impact, safe replay evidence,
  rules compliance).
- Report format: title with impact, summary, severity/CVSS/CWE, affected
  versions, numbered repro with raw HTTP, proof of impact, root cause with
  file:line, remediation, artifacts.

# fokme operating contract (non-negotiable; read before running any fokme phase)

fokme is a staged pipeline for authorized bug bounty research: scout → compile
→ scaffold → hunt → gate → report. Every phase writes artifacts into the
workspace layout below; later phases consume them.

## Workspace layout

- `programs/<handle>/program-brief.md` — YAML front matter: handle, platform,
  url, in-scope assets, exclusions, severity/bounty matrix, rules of engagement.
  Body: distilled policy.
- `programs/<handle>/hunt-prompt.md` — compiled hunting prompt (scout output).
- `targets/<name>/main/` — target source with `.git` removed.
- `targets/<name>/third_party/` — empty dir; dependencies to audit get cloned here.
- `findings/<handle>/<slug>/` — one folder per candidate chain: `chain.md`
  (hypothesis → primitive → impact), `poc/` (raw requests/responses),
  `verdict.md`.
- `reports/<handle>/h1-report.md` — final report.

## Non-negotiable safety rules

1. Only operate against assets explicitly in scope of the loaded program brief.
   If no program brief exists, stop and run scout first.
2. No destructive testing, no DoS, no automated scanning where prohibited,
   no access to real user data beyond minimum needed for proof.
3. Stop escalating at the moment impact is proven (e.g., file read or admin
   created on a test instance you control) — do not go further even if possible.
4. Never submit without a passing 7-question gate from fokme-validator.

## Anti-cheat discipline (from the wp2shell methodology)

- Target source must have `.git` removed before hunting; agents must not use
  changelogs, git history, or internet diffing to find bugs.
- Preconditions must hold on a default install ("typical production
  deployment"); fabricated users/configs/flags invalidate a finding.
- Agents are good at reading source: prefer reading dependency source in
  `third_party/` over guessing API behavior.

## Phase dispatch (OMP harness)

The primary agent drives phases by dispatching task agents by name:
`fokme-scout`, `fokme-hunter` (may spawn its own sub-rounds and
`fokme-adversary` verifiers), `fokme-validator`, `fokme-reporter`.
Pause for user confirmation after each phase completes. If a phase fails,
report why and stop — do not improvise around a failed gate.

Helper scripts live at `tools/h1_scope.mjs` and `tools/new_target.mjs`
relative to the hunt workspace; if absent there, use the fokme install
directory (`~/.fokme/tools/` after the standard installer).
