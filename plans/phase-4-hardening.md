# Plan — Phase 4: Hardening (session kickoff)

> **✅ SUPERSEDED for the budget-guard task (2026-08-16).** The gating item — the per-wake budget
> guard — is **done**: `@paios/budget` built, wired into `profiles/resident.yml`, and demonstrated
> **live on both caps** (rate + token). Design settled with the user as **decision D8**; the full
> write-up is [`specs/findings/06-budget-guard.md`](../specs/findings/06-budget-guard.md). The
> resident is now safe to leave running unattended. The remaining Phase-4 items in
> "The rest of Phase 4" below are still open — pick them up next (see `HANDOFF.md` → Next action).
> The steps/exit-criteria below are kept as the historical record of this task.

**Status:** ~~ready to execute~~ **budget guard DONE** · **This session's focus: the per-wake budget guard** (the gating
item — nothing else in Phase 4 should ship before the resident is safe to leave running).

This doubles as the **kickoff prompt for the executing session** — start a session on it and
follow it top to bottom. The repo is the source of truth; verify "key mechanics" against installed
`node_modules` (dsh `0.1.0-rc.6`) if anything looks stale.

---

You're working in `~/workspace/paios` (branch: `reset-dsh`) — a personal AI OS built as plugins on
DeepSeek Harness (dsh), **never a fork**. Phases 1–3 are done: the resident is assembled and the
wedge's success criteria are met (finding 05). Phase 3 also surfaced the hard reason Phase 4 exists:
**an always-on resident that wakes on a timer burns subscription quota unattended, and a runaway
cadence blew the model context window at ~122 wakes.** Compaction is now in and the heartbeat is
gentled, but there is still **no bound on cost per firing** — the resident must not be left running
unattended until there is one. That guard is this session's job.

## Orient first, in this order
1. [`HANDOFF.md`](../HANDOFF.md) — current state (resident STOPPED, provisioned; `session-1922b5c7`).
2. [`specs/findings/05-resident-poc.md`](../specs/findings/05-resident-poc.md) — the resident, the
   two dsh seams it needed, and **§6 (compaction + heartbeat + why the guard is mandatory)**.
3. [`specs/charter/decisions.md`](../specs/charter/decisions.md) — **D5 (Codex subscription quota
   risk)** and the Phase-3 deviations table.
4. [`ROADMAP.md`](../ROADMAP.md) Phase 4 — the four hardening items (guard is #2 and gating).
5. [`AGENTS.md`](../AGENTS.md) — hard rules (never fork/patch dsh; pins are law; sandbox stays on;
   web UI loopback only; findings discipline).
6. [`packages/triggers/README.md`](../packages/triggers/README.md) — the wake seam and its
   **"Known limitations / deferred → No per-wake budget guard"** note. The waker
   ([`packages/triggers/src/wake.ts`](../packages/triggers/src/wake.ts) `createWaker`) is the single
   chokepoint every firing passes through.

## Task
Build a **per-wake budget guard** so the resident can run unattended without burning quota or
re-blowing context: a hard, configurable bound on the cost a trigger firing may incur, enforced
before the wake drives a turn. Ship it as `@paios/*` (extend `@paios/triggers` or a new
`@paios/budget` plugin — decide below), with unit tests, and demonstrate it actually **refuses** a
wake when the budget is spent. Then write the finding.

## Design questions to settle with the user BEFORE building
The Phase-3 decisions were locked with the user; do the same here — these change what you build:
- **What to bound?** (a) wake *rate* (max N firings per rolling window), (b) *token* budget (sum of
  input+output tokens per window vs a cap), (c) a hard *cumulative* ceiling since boot, or a combo.
  Recommendation: **both a rolling token budget and a rate cap** — rate is simple insurance, tokens
  track the real quota cost.
- **Window semantics?** rolling (per hour/day) vs hard cumulative-since-boot vs manual reset.
- **On exceed?** silently **skip the wake** + log a visible line (recommended default), or
  *pause* the resident and *notify* (needs a surface — a log line the tunnel/UI shows is enough for
  the POC).
- **Home?** the waker in `@paios/triggers` (every firing already passes through it — cleanest
  chokepoint) vs a separate `@paios/budget` plugin the waker consults. Note the **goal-round-driver
  also drives autonomous turns** (bounded only by `maxGoalRounds`), which the waker does *not* see —
  decide whether the guard must account for all turns (a per-agent token accountant) or only trigger
  firings (waker-local). A per-agent accountant is more robust; a waker-local rate cap is simpler.

## Key mechanics (verify against installed rc.6 if stale)
- **The resident** = [`profiles/resident.yml`](../profiles/resident.yml): `tools` `mode: native` +
  `@paios/resident` (mounts the `paios-resident` preset) + standing-directive persona +
  `agent-loop` resident (`resumeSessionId: session-1922b5c7`, `maxTokens: 8192`, codex
  `gpt-5.3-codex-spark`) + `@paios/triggers` (schedule `everyMs: 600000`, fswatch, webhook 3099).
- **Provisioning (never `pnpm install` — the codex tarball is an expired signed URL):** copy the
  installed `web` profile → `resident`; symlink `@paios/triggers` and `@paios/resident` into its
  `node_modules/@paios/`; copy `profiles/presets/paios-resident/` → `~/.dsh/.agent-presets/`; copy
  `profiles/resident.yml` → the profile's `cordis.patch.yml`. Full steps in
  [`profiles/README.md`](../profiles/README.md).
- **Run/stop:** `pnpm dsh --profile resident`. **Stop with SIGTERM only** (`kill -TERM <dsh pid>`) —
  a graceful stop flushes the session log; an abrupt kill tears it and the next `resumeSessionId`
  resume fails. The web UI is a **tunnel** (`ssh -N -L 3080:127.0.0.1:3080 gary@grace`) — cutting the
  forward does NOT stop the server on the box.
- **Where a firing happens:** `createWaker(agents, target)` → for each idle target `agent.followup(msg)`
  drives exactly one turn. Add the budget gate here (or have this call out to the budget plugin).
- **Token accounting is available:** each turn emits `assistant/chunk` events of `type: 'usage'`
  (`{ inputTokens, outputTokens, cacheReadTokens }`) and a `turn/end`. A guard that tracks tokens
  listens to these per agent; the session log is under
  `$DSH_HOME/sessions/<cwd-slug>/session-<id>/session.jsonl.zstd`.
- **Existing bounds (not enough):** `maxTokens: 8192` caps *output per turn* only; `maxGoalRounds`
  caps a *goal's* autonomous rounds only. Neither bounds aggregate cost across trigger wakes — that
  gap is what this guard fills.

## Steps
1. Settle the design questions with the user (AskUserQuestion), then record the choice in
   `specs/charter/decisions.md`.
2. Implement the guard as `@paios/*` (extend `@paios/triggers` or new `@paios/budget`), typed against
   minimal local interfaces (mirror the existing packages — zero dsh runtime imports), with **unit
   tests** driving it with fakes.
3. Wire it into `profiles/resident.yml` (a `budget:` config block); reinstall + `--dump-config`.
4. **Demonstrate it live:** set a tiny budget, drive wakes past it, and show the waker **refuses**
   further wakes (a `[budget] skipped wake — over budget` log line and **no** new turn), while a
   window reset (or manual reset) re-allows them. Keep sandbox + approvals ON; loopback only.

## Exit criteria
1. A trigger firing is **bounded**: past the configured budget, a wake is refused before it drives a
   turn — proven live (log line + no new `turn/start`), and re-allowed after reset.
2. The bound is **configurable** in `profiles/resident.yml` and defaults to something safe for
   always-on.
3. `@paios/*` only, no dsh fork; `pnpm build` / `typecheck` / `test` green from root.
4. Finding written: `specs/findings/06-budget-guard.md` — the design chosen, what it bounds, the live
   demo, and the goal-round-driver caveat (whether autonomous goal rounds are covered).

## The rest of Phase 4 (subsequent sessions — do NOT start these until the guard lands)
- **systemd user unit** (lingering) so the resident survives reboots — its `ExecStop` must SIGTERM
  (finding 05: clean flush is required for resume). Only safe *after* the budget guard.
- **Goal re-arm** — `update_goal action resume` (or a `goals.resume()` `@paios/*` plugin) so an active
  goal auto-continues after restart; today it's manual (finding 03/05).
- **Sandbox/approval posture review** — pin explicit workspace write-roots so an unattended (or
  mis-scoped) turn cannot escalate to `danger-full-access` and write outside the workspace
  (finding 05 §3 saw exactly this).
- **A cleaner resume story** — fix or automate the create-once → `resumeSessionId` swap so the config
  is self-contained (resume-or-create is broken for a config resident, finding 05).
- **Upgrade drill** — bump the dsh pin one rc, record what breaks (its own deliberate task; pins are
  law, AGENTS.md rule 2).
- Nice-to-haves noted in finding 05: provider retry/backoff (Codex overload), the stock-UI
  server-loss robustness nit.

## Before ending the session
- Write `specs/findings/06-budget-guard.md`.
- Update [`HANDOFF.md`](../HANDOFF.md) (guard done → next Phase 4 item) and add a "superseded/done"
  note to this plan.
- Update `packages/*/README.md` (drop the "no budget guard" limitation) and `profiles/resident.yml`.
- Commit with the area-prefix convention (`triggers:` / `budget:` / `profiles:` / `plans:`).
