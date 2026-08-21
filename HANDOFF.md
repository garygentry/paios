# Handoff — M3.5 routing API complete (M3 in progress)

**Last updated:** 2026-08-20

## Current state

M3.5 is complete on `codex/foundation`, continuing **Milestone 3 — thin control
plane**. Only **M3.6 (control-plane-loss test)** remains before the M3 exit gate.
The branch began this task at the M3.4 commit `a9657d9`
(`control: add projection store`); the protected history through M3.4 was
preserved without rewriting. M3.5 is committed as the single unpushed commit above
`a9657d9` (`origin/codex/foundation` is at `80c1c6e`, M3.3; commits `a9657d9` (M3.4)
and the M3.5 commit are the two unpushed commits above origin — run
`git log --oneline` for hashes).

The new private `@paios/routing` package is a **pure, bounded resolver mapping a
workspace/session intent to the one authoritative node that owns it**, over the
M3.1 registry and M3.2 directory. It decides **where** a request should go and
returns a **routing decision** (destination node + reason). It has **no remote
execution authority**: it performs no execution, delegation, or command dispatch,
and never becomes a second source of truth — the directory stays "authoritative for
routing only" and the owning node stays the execution authority (AGENTS.md rules 3,
4, 5, 9; `docs/architecture/overview.md` source-of-truth table). It **locates**
work; it does not run it.

## Proven contract

- **Bounded ID-only routing intent.** `routingIntentSchema` is a strict
  discriminated union over `session` (a `sessionId`) and `workspace` (a
  `workspaceId` + optional `node` scope). Each ID is a bounded token; anything else
  is a fail-closed `invalid-intent`. The intent carries only lookup IDs — no
  node-owned detail.
- **Pure resolver, reconciled not redefined.** `resolveRoute(views, intent,
  { now, maxAgeMs })` reconciles the M3.2 directory (owns "authoritative for
  routing only") with the M3.1 registry over two minimal structural seams
  (`NodeRouteView` = `{ getNode }`, `SessionRouteView` = `{ getSession, list }`)
  that `NodeRegistry`/`SessionDirectory` satisfy directly — it imports no directory
  or registry class and copies no record. It **reuses** each owner's own fail-closed
  classifier (`routabilityOf`, `reachabilityOf`) rather than redefining freshness,
  so one source of truth for "routable"/"reachable" survives.
- **Fail-closed decision; a destination only when routable.** `RoutingDecision`
  carries `routingVersion`, `outcome`, the normalized `intent` echo (IDs only), an
  optional resolved `nodeId` (for `routable`/`unregistered-node`/`unreachable`),
  and `endpoints` present **IFF** `outcome === 'routable'` (exactly the registry
  record's endpoints). Outcomes: `routable`, `unknown-session`, `unknown-workspace`,
  `ambiguous` (a shared `workspaceId` is never silently picked), `archived`,
  `stale`, `unregistered-node`, `unreachable`. `isRoutable` narrows to the
  destination-bearing case. Invalid `now`/`maxAgeMs` throw `invalid-query`; a
  malformed intent throws `invalid-intent`; every non-routable *location* result is
  returned as data, not thrown.
- **No workspace→node mapping invented.** A workspace is known to routing only
  because a node published a session in it (ownership is lifecycle-independent
  node-owned truth); two nodes claiming one `workspaceId` is a fail-closed
  `ambiguous`.
- **No execution authority / autonomy.** The decision is a pure locator (no
  command, dispatch, execution, or payload field); the `Router` stores and mutates
  nothing. The same destination is derivable directly from the directory + registry
  without the `Router`, so routing adds no authority a node does not already own —
  it only *located* the node; the node still owns execution.

The reference suite (`tests/routing.test.ts`) covers the resolves-to-owning-node
path (session and workspace), every fail-closed outcome (incl. `ambiguous` with
`node` disambiguation, aged and future-dated `stale`, expired and revoked
`unreachable`), `invalid-intent`/`invalid-query` throwing, the no-execution-
authority demonstration (destination equals registry endpoints and is derivable
directly without the `Router`; decision exposes only locator fields), a
redaction-safe no-leak check, and `Router` equalling the pure `resolveRoute`.

M3.5 adds no control-plane-loss test (M3.6), remote execution/command dispatch,
agent delegation, UI, scheduler, event bus, real socket/timer, external
model/credential/runtime state, or stock dsh HTTP exposure. It imports only
`@paios/node-registry`, `@paios/session-directory`, and `zod`.

## Immediate next task

**M3.6 Control-plane-loss test** — the **Milestone 3 exit gate**: prove nodes
continue work and the control-plane projections (registry, directory, projection
store) reconcile accurately after control-plane loss and recovery. See the
paste-ready prompt below.

## Repository state to preserve

The completed history beneath M3.5 is unchanged and must not be rewritten:

- `control: add routing api` (M3.5, this session — the unpushed commit above
  `a9657d9`; run `git log --oneline -1` for its hash)
- `a9657d9` `control: add projection store` (M3.4)
- `80c1c6e` `control: add connection manager` (M3.3, `origin` head)
- `90c4922` `control: add rebuildable session directory` (M3.2)
- `9f935d7` `control: add rebuildable node registry` (M3.1)
- `b4f5c08` `protocol: add node conformance test kit` (M2.7)
- `80f6219` `security: enforce destination-node capabilities` (M2.6)
- `8f47f25` `protocol: add idempotent session commands` (M2.5)
- `0e77579` `protocol: add durable session stream` (M2.4)
- `78a0559` `security: add authenticated transport` (M2.3)
- `38d908a` `identity: add enrollment state machine` (M2.2)
- `6a30ae7` `protocol: specify versioned node values` (M2.1)

`origin/codex/foundation` is at `80c1c6e` (M3.3); the M3.4 and M3.5 commits are the
two unpushed commits above it from this line of work.

## Validation

- `pnpm typecheck`: passes for root contracts and all seventeen private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 19 files, 198 tests pass (M3.4 baseline was 18 / 186)
- Targeted M3.5 evidence: 1 file, 12 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/raw-event/queue scan: passes;
  no private material, portable path, runtime state, socket, timer, or unbounded
  queue is tracked. Routing holds only IDs and returns only a node ID plus the
  registry's already-known endpoints — no message text, approval detail, event
  payload, credential, or new address. The only lockfile change links the new
  `@paios/routing` workspace package (deps `@paios/node-registry`,
  `@paios/session-directory`, `zod`) with no dependency drift.

## Next session (paste-ready prompt for M3.6)

```
Continue the paios roadmap on branch codex/foundation. Execute the next task:
M3.6 — Control-plane-loss test. This is the SIXTH and FINAL Milestone 3 (thin
control plane) task, and it completes the M3 EXIT GATE.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules (especially rule 3 "node autonomy is architectural",
   rule 4 "local authority stays local", rule 8 "one source of truth per datum",
   rule 9 "keep the system small", rule 10 "evidence completes work", and rule 13
   "start fresh after milestone completion"), execution and commit conventions.
2. HANDOFF.md — current state; M3.5 is complete, only M3.6 remains.
3. ROADMAP.md — the M3.6 row AND the Milestone 3 "Outcome" and "Gate" paragraphs.
   The M3 gate is: "register two nodes, list their workspaces and sessions,
   restart the control plane, and reconstruct an accurate directory from node
   data." M3.6's acceptance: "Nodes continue work and reconcile projections after
   recovery."
4. docs/architecture/overview.md (the source-of-truth table — every control-plane
   row is a "Replayable projection/cache" / "Authoritative for routing only" /
   "Effective summary" rebuildable from node-owned data; the "MVP transport path"
   note that "Gateway restart therefore affects availability, not session
   correctness") and docs/architecture/session-model.md.
5. The M3 packages this test exercises together: @paios/node-registry (M3.1),
   @paios/session-directory (M3.2), @paios/connection-manager (M3.3),
   @paios/projection-store (M3.4), and @paios/routing (M3.5). Each already has a
   single-package rebuild/autonomy test; M3.6 is the INTEGRATED gate proof.

WHAT M3.6 IS: an integrated, deterministic, offline test (not a new authority
package) that demonstrates the whole thin control plane is a rebuildable
projection. It should: (a) register TWO nodes and their sessions/workspaces across
the registry + directory + projection store, capture routing decisions; (b) prove
NODE AUTONOMY — with the control plane discarded, node-owned work continues and a
session stays resumable/routable directly from node-owned snapshots/events (no
control-plane dependency); (c) DESTROY the control-plane projections entirely and
REBUILD them byte-identically from node-owned snapshots/summaries, reconciling
after recovery; (d) prove the post-recovery registry/directory/projection-store/
routing all agree with the pre-loss state. This is the M3 gate: "restart the
control plane, and reconstruct an accurate directory from node data."

FIRST ACTION: create plans/m3.6-control-plane-loss-test.md following
plans/README.md's template and the style of plans/m3.5-routing-api.md. BEFORE
writing test code, specify: the two-node fixture, the node-owned source artifacts
(snapshots + projected events) that are the ONLY inputs to rebuild, the
autonomy-during-loss assertion, the byte-identical rebuild-after-total-loss
assertion across all four M3 projections at once, and the post-recovery agreement
(routing resolves identically). Decide whether this lands as a top-level
tests/control-plane-loss.test.ts integration test and/or a small documented
harness; prefer reusing existing package APIs over new production code (rule 9).

NON-GOALS (do not implement): any NEW authority/package unless the test genuinely
needs a tiny shared fixture helper; remote execution, delegation, UI, scheduler,
event bus, real network sockets/timers, external models/credentials/runtime state,
or stock dsh HTTP exposure. Do not fork/patch/vendor dsh internals. Do not bump the
toolchain. Keep the system small (AGENTS.md rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 10 and 13):
- Write reference/findings/M3.6-control-plane-loss-test.md
- Update ROADMAP.md (M3.6 -> done), plans/README.md, HANDOFF.md, and (if a package
  changes) packages/README.md
- Run: pnpm typecheck, pnpm build, pnpm test (baseline is currently green:
  19 files / 198 tests). Run link checks, `git diff --check`, and the
  active-change credential/private-key/runtime/path/raw-event/queue scan.
- Commit with a conventional prefix (control: or reference:/test:). DO NOT rewrite
  existing history; origin/codex/foundation is at 80c1c6e (M3.3) and the M3.4/M3.5
  commits are the only unpushed commits above it.
- M3.6 COMPLETES THE M3 EXIT GATE. Per AGENTS.md rule 13, after it is done,
  recommend the user continue in a NEW session and print a self-contained,
  paste-ready prompt for the first Milestone 4 task (M4.1 — Dsh client-extension
  spike), preserving that prompt in HANDOFF.md.

Work only on M3.6 this session.
```
