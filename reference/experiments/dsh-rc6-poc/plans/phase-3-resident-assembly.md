# Plan — Phase 3: Resident POC assembly

**Status:** SUPERSEDED / DONE (2026-08-16) — executed via
[`plans/idempotent-snacking-snowglobe.md`](./idempotent-snacking-snowglobe.md); outcome in
[`specs/findings/05-resident-poc.md`](../specs/findings/05-resident-poc.md). Kept for history; do not follow.

**Status (orig):** not started · **Created:** 2026-08-16 (after Phase 2 landed `@paios/triggers`)

This doubles as the **kickoff prompt for the next session** — start a session on it and follow it top to bottom. It orients, states the task, and lists exit criteria; it links rather than restates [`ROADMAP.md`](../ROADMAP.md) / [`HANDOFF.md`](../HANDOFF.md).

---

You're working in ~/workspace/paios (branch: reset-dsh) — a personal AI OS built as
plugins on DeepSeek Harness (dsh), never a fork. Phase 1 (spikes) and Phase 2
(`@paios/triggers`) are COMPLETE. The repo is the source of truth; do not rely on
this plan for details that the repo records.

## Orient first, in this order
1. [`HANDOFF.md`](../HANDOFF.md) — current state, Phase 2 result, next action, key facts
2. [`ROADMAP.md`](../ROADMAP.md) — Phase 3 scope and the wedge's 5 success criteria
3. [`specs/charter/decisions.md`](../specs/charter/decisions.md) — locked decisions D1–D7
4. [`AGENTS.md`](../AGENTS.md) — hard rules (never fork/patch dsh; pins are law; sandbox
   stays on; web UI loopback only; findings discipline)
5. [`packages/triggers/README.md`](../packages/triggers/README.md) +
   [`packages/triggers/demo/README.md`](../packages/triggers/demo/README.md) — the seam
   you'll compose, and how the Phase-2 live demo ran
6. [`specs/findings/00`–`04`](../specs/findings/) — the Phase 1 answers; **finding 03
   (residency) is the spine of Phase 3**

## Task

Build **`profiles/resident.yml`**: base web profile + a declarative `agent-loop`
resident (stable `sessionId`, `cwd`) + `@paios/triggers` + a standing goal. Run it
foreground on this box and verify the wedge's 5 success criteria end to end, then
write the demo up as a finding.

## Key facts from Phase 2 (verify against repo + installed node_modules — rc.6 is truth)

- **`@paios/triggers`** is the unified trigger seam (D4): `TriggerSource.start(rt) →
  rt.fire(req) → Waker → resolve target via ctx.agents → agent.followup(msg)`, with
  schedule / fswatch / webhook sources. Config is passed as `apply`'s 2nd arg (see the
  demo overlay). Compiled `lib/` has zero dsh runtime imports (all dsh imports are
  `import type`). `pnpm test` / `pnpm typecheck` / `pnpm build` green from root (17 tests).
- **Packaging gotcha — the first thing to solve.** The plugin loader resolves a
  bundle/patch `name` from the **profile dir** (`$DSH_HOME/profiles/web/`), not the
  workspace. The Phase-2 demo hand-symlinked `@paios/triggers` into
  `~/.dsh/profiles/web/node_modules/@paios/` (removed after). Phase 3 must make it a
  **real profile dependency** so the bare name resolves without hand-linking — work out
  the blessed path (profile `package.json` + install, a `dsh plugin add`-style flow, or a
  repo-owned profile whose resolution we control) and record what works.
- **Residency (finding 03):** a declarative `agent-loop` `config.agents` entry with a
  stable `sessionId` (resume-or-create) brings the resident live+idle at boot, no browser,
  full memory restored, owned by the loop fiber. Reusable resident session with history:
  `session-0644b400-…` (cwd `…/web-site-workspace`).
- **Standing goal:** set via `ctx.goals` / the `goal` tool; `dsh-goal` is composed in the
  web profile by default. The goal *phase* is durable across restart, but its *activation*
  is process-local and must be **re-armed after resume** (`goals.resume(agent, ref)`) for
  the goal-round-driver to auto-continue (finding 03). Phase 3 must handle re-arming — decide
  where it lives (a small host plugin in the profile, or an accepted manual re-arm for the POC).
- **Scheduling:** `@deepseek-ai/dsh-schedule` is NOT composed by default; add it only if you
  want conversational, agent-authored reminders (finding 02). Host cadence is already covered
  by the `@paios/triggers` schedule source.
- **Sandbox / trust:** keep the standing-goal action **workspace-relative** to avoid coarse
  `danger-full-access` escalation (findings 00/01/04). Triggered payloads are untrusted input
  (triggers README design note) — the goal/system prompt stays the authority.

## Exit criteria (verify ALL FIVE end to end, then write `specs/findings/05-*.md`)
1. Resident agent configured with a standing goal.
2. Woken **without a human prompt** — a timer **and** at least one external source
   (fswatch or webhook) — and takes a real action.
3. Memory/goal **survives a process restart**.
4. **Visible/steerable** through the server-homed web UI (stock UI over the SSH tunnel).
5. **All paios code in `@paios/*` packages** — no dsh fork, no patched internals.

## Approach
- **Prefer EnterPlanMode** to present the profile design + the package-resolution approach +
  the goal re-arm decision before building.
- Assemble `profiles/resident.yml`, solve bare-name resolution for `@paios/triggers`, wire the
  standing goal + re-arm, then drive the 5-criteria demo watching the server log **and** the
  stock UI over the tunnel.
- Keep the standing-goal action cheap and workspace-relative while iterating — the Codex
  subscription is quota-metered (D5); a per-wake budget guard is Phase 4, not now.
- A live, unattended, event-woken resident is exactly the sandbox/approval use case — do not
  weaken either for convenience (hard rule 3).

## Env notes
- A clean `pnpm dsh --profile web` is running on 127.0.0.1:3080 (loopback; SSH-tunnel from
  another host, never a LAN bind). `$DSH_HOME=~/.dsh`.
- Toolchain: pnpm 11.7.0, Node ≥24, ESM, strict TS, vitest.
- Recent commits: `9a73a48` (triggers hardening), `6dff314` (triggers build).

## Before ending the session
- Update [`HANDOFF.md`](../HANDOFF.md) (state + next action) and mark this plan done/superseded.
- Write the Phase 3 demo finding to [`specs/findings/`](../specs/findings/).
- Commit with the area-prefix convention (e.g. `profiles:` / `triggers:` / `plans:`).
- Keep findings/decisions current if assembly reveals anything that changes them.
