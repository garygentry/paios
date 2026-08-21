# Handoff — M6.7 COMPLETE (MVP integration); MILESTONE 6 GATE MET; M7.1 next (a new milestone)

**Last updated:** 2026-08-21

## Current state

**Milestone 6 (shared knowledge and bounded coordination) is COMPLETE on
`codex/foundation` — the M6 gate is MET.** All seven tasks are done: **M6.1 (shared entity
schema)**, **M6.2 (explicit publication)**, **M6.3 (search and freshness)**, **M6.4
(coordinator tools)**, **M6.5 (destination authorization)**, **M6.6
(revocation/deletion)**, and now **M6.7 (MVP integration)** — the complete MVP
demonstration passing on two nodes and two devices. Milestones 0–5 remain complete.

**M6.7 IS the Milestone 6 gate, so AGENTS.md rule 13 APPLIES.** Continue Milestone 7 in a
**fresh session** using the paste-ready **M7.1** prompt at the bottom of this file. The
next task, **M7.1 (service management)**, begins Milestone 7 (pilot hardening) — a new
milestone.

## What M6.7 built

**Key decision — a composition proof, no new surface (rule 9, the M5.5/M5.6 precedent).**
Steps 7–10 of `docs/mvp.md` are already covered by shipped seams, so M6.7 is **one
deterministic, offline, integrated scenario test** (`tests/mvp-integration-scenario.test.ts`)
that wires **real instances** of them across **two nodes** (A = coding, B = knowledge) and
**two devices** — no new package, protocol event, engine, ADR, or toolchain bump.

**Step 7 (consult + delegate).** Node B `publishCollection`s a homelab collection into the
M6.1 `SharedEntityCatalog`; the session `searchSharedEntities` (M6.3, `shared` scope) finds
the runbook with provenance + a `fresh` verdict (empty scope ⇒ nothing); the coordinator
`planDelegation`s ONE bounded `observe`-tier request routed to node B via M3.5
(`tier-too-broad` refused); node B **independently** `authorizeDelegation`s on its OWN
`DestinationPolicy` (scope narrowed to exactly the entity; DENYs `peer-unrecognized` /
`entity-unavailable`) and records a `DelegationAuditTrail` entry; node A `collectResult`s
the provenance-stamped result.

**Step 8 (display).** The outcome carries node/session provenance
(`targetNodeId`/`sourceNodeId`/`sourceSessionId`/`sourceRevision`), and **the effective
policy tier IS node B's own M6.5 `EffectivePolicy.tier`** flowing through
`DelegationResult.effectivePolicy.tier` (`collectResult` fail-closes an over-broad policy
`effect-overreach`); `CoordinationLedger` records it rebuildably.

**Step 9 (approve).** A `commit` on node A's active M5.2 worktree needs a **fresh,
worktree-bound** `repository.publish` approval granted on the phone — **single-use** (a
second commit denies `approval-required`) and time-bound (`approval-stale` past its
horizon); inspect/edit/test never consult it. The publish approval is **distinct** from the
delegation authorization — neither widens the other (rule 5).

**Step 10 (restart).** Every control-plane/UI object is discarded and rebuilt
**byte-identically** from node data (registry, directory, shared catalog — order-independent;
ledger + node-B audit trail from kept records); both nodes stay routable and both sessions
resumable directly from node-owned cursors, and the delegation re-plans + re-collects
identically (rules 3, 8). No event bus, replicated log, or cache TTL.

## Artifacts changed

- **New test:** `tests/mvp-integration-scenario.test.ts` — a 15-test offline scenario.
- **No `packages/` source change; no lockfile change** — a pure composition proof.
- **Docs:** `plans/m6.7-mvp-integration.md`; `reference/findings/M6.7-mvp-integration.md`;
  `ROADMAP.md` (M6.7 → done, M6 gate → MET); `plans/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M3.6, M4.1–M4.8, M5.1–M5.6, their handoff notes, M6.1
(`2e01e34`), M6.2 (`3278510`), M6.3 (`a20b0f7`), M6.4 (`69b9a80`), M6.5 (`9b7a51a`), M6.6
(`54c28cf`), plus the new M6.7 commit.

## Validation

- `pnpm test`: **40 files / 472 tests pass** (M6.6 baseline 39 / 457; +1 file / +15 tests,
  all in `mvp-integration-scenario`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan on the new test: no `createHash`,
  `node:fs`, `node:crypto`, host path, socket, timer, `new Date()`/`Date.now()`, or dsh
  fork; the only secret-shaped literals are synthetic sentinels the no-leak assertion
  proves absent (node B's local path/byte-size, the enrollment fingerprint/signature, the
  authenticated address).

## Next task (paste-ready prompt for M7.1 — START A FRESH SESSION on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 6 (shared knowledge and
bounded coordination) is COMPLETE — the M6 gate is MET (M6.1 shared entity schema, M6.2
explicit publication, M6.3 search and freshness, M6.4 coordinator tools, M6.5 destination
authorization, M6.6 revocation/deletion, and M6.7 MVP integration are all done; the
complete MVP demonstration passes on two nodes and two devices, proven by
tests/mvp-integration-scenario.test.ts). Milestones 0–5 are complete. 40 files / 472 tests
pass. Begin MILESTONE 7 (pilot hardening) with M7.1 — SERVICE MANAGEMENT: "Clean
startup/shutdown, reboot survival, health checks, log retention." This is a NEW milestone,
not a gate task.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M7.1 is the first hardening task, so these govern: rule 1 (never
   fork/patch/vendor dsh — service lifecycle lives in @paios/* over documented dsh
   services/profiles, not a dsh patch), rule 3 (node autonomy is architectural — a node's
   service must start, survive reboot, and run admitted work with the UI/control plane
   offline), rule 4 (local authority stays local — startup/shutdown/health/logs are
   node-owned; do not centralize them), rule 6 (no unauthenticated network exposure — any
   health endpoint stays on loopback or behind the authenticated transport), rule 8 (one
   source of truth — health/lifecycle projections are rebuildable from node-owned state),
   rule 9 (keep the system small — no general supervisor/scheduler/log platform; a bounded,
   node-owned service contract), and rule 10 (evidence completes work — the acceptance is
   demonstrated startup/shutdown/reboot-survival/health/retention behavior). Rule 13 does
   NOT apply until the M7 gate (M7.7) completes — continue in the same session/branch across
   M7.x until then.
2. HANDOFF.md — current state; M6 complete, M7.1 next.
3. ROADMAP.md — the Milestone 7 rows and the M7 gate ("sustained pilot operation with
   documented SLOs, recovery procedures, and no architecture change required for a third
   node or second UI workspace"). Read M7.2–M7.7 so M7.1's contract points at them.
4. docs/architecture/overview.md and docs/security.md — the durable boundaries; find where
   node service lifecycle, health, and log retention belong. Check for an existing M1.2
   @paios/node-core health/disposal seam (bounded health + quiescent disposal) that M7.1
   should EXTEND rather than duplicate (rule 9) — service management is the lifecycle
   wrapper around the node kernel, not a new authority.
5. The M1.x node kernel seams M7.1 builds on: @paios/node-core (identity, effect-scoped
   capabilities, BOUNDED HEALTH, quiescent disposal), @paios/session-lifecycle (durable
   create/dispose/resume), and the M1.7 restart-and-offline tests (sessions resume + admitted
   work survives loss of all clients) — M7.1 is the service-level generalization of M1.7's
   node autonomy: clean startup/shutdown, reboot survival, health checks, and bounded log
   retention as a pure, deterministic, offline, node-owned contract.

FIRST ACTION: create plans/m7.1-service-management.md following plans/README.md's template
and the M6.x plan style. Decide: whether M7.1 is a new @paios/* package or a module on
@paios/node-core (justify against rule 9 — the M6.3/M6.6 same-datum vs M6.4/M6.5 new-package
reasoning); the startup/shutdown state machine and its idempotent/quiescent transitions
(reusing the M1.2 disposal contract); reboot survival as a fold of node-owned records (the
M5.6/M3.6 rebuildable-from-node-data precedent, rules 3, 8); the health-check contract
(bounded, redaction-safe, rebuildable — extending M1.2 bounded health, never a new wire
endpoint unless behind the authenticated transport, rule 6); log retention as a bounded,
node-local policy (no centralized log platform, rule 9; no session-log copying, rule 4);
and the offline acceptance (deterministic startup→ready→draining→stopped, reboot survival,
health transitions, retention bounds — no real process, signal, timer, filesystem, or dsh
runtime).

NON-GOALS (do not implement): a general supervisor/init system, cluster scheduler, or log
aggregation platform (rule 9); real process/signal/systemd integration, a real timer, or a
real filesystem (model them as pure contracts over injected seams, the M5.x discipline);
M7.2 observability, M7.3 budgets, or M7.4 security review; stock dsh HTTP exposure;
forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 8, 10, 11): write
reference/findings/M7.1-service-management.md; update ROADMAP.md (M7.1 → done),
plans/README.md, and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test (baseline 40
files / 472 tests), git diff --check, and the active-change credential/private-key/runtime/
path scan. Commit with a conventional prefix (e.g. node: or foundation:). Rule 13 does NOT
apply (M7.1 is not the M7 gate) — continue in the same session toward M7.2. DO NOT rewrite
existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M6.7 commits are the
only unpushed commits above it.

Work only on M7.1 this session.
```
</content>
