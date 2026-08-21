# Handoff — M3.4 projection store complete (M3 in progress)

**Last updated:** 2026-08-20

## Current state

M3.4 is complete on `codex/foundation`, continuing **Milestone 3 — thin control
plane**. The branch began this task clean at the M3.3 commit `80c1c6e`
(`control: add connection manager`), which is the `origin/codex/foundation` head;
the protected history through M3.3 was preserved without rewriting. M3.4 is
committed as the single unpushed commit above origin.

The new private `@paios/projection-store` package is a **bounded, queryable cache
of rebuildable activity/session summaries keyed by their source revisions**,
projected from **node-owned events** (the M2.4 projected event stream). Like the
M3.1 registry, M3.2 directory, and M3.3 connection manager it is a **projection,
never an authority**: every summary carries the source revision it was folded
from, the whole store rebuilds byte-identically from node-owned data after total
loss, and it holds no event log, message text, or approval payload. It never
drives session lifecycle (AGENTS.md rules 4, 8, 9;
`docs/architecture/overview.md` source-of-truth table — "Session event log —
Authority: Owning node; Central copy: Replayable projection/cache").

## Proven contract

- **Pure projection from M2.4 projected events (one source of truth).**
  `foldActivitySummary`/`projectActivitySummary` fold M2.4 projected events —
  whose element type **is** `@paios/protocol`'s `ProtocolEvent`, exactly what a
  `SessionEventBatch` carries — into a cumulative `ActivitySummary`. A summary's
  `sourceSeq` **is** the highest folded projected-event `seq`. The store reuses
  the protocol contract via `@paios/protocol` (pure zod, no dsh) with a
  **type-only** `SessionEventBatch` compatibility assertion; it takes no
  session-stream runtime dependency. Projected `seq` is sparse, so the fold
  requires strictly-increasing (not contiguous) seqs; every summary is cumulative
  from the session's first folded event, making max-`sourceSeq` reconciliation
  correct and order-independent.
- **Versioned, bounded, redaction-safe summary.** `ActivitySummary` holds only
  IDs, `firstSeq`/`sourceSeq`, one `lastActivityAt`, the last cached
  `lifecycle`/`activation`/`activity`, and bounded discriminated counters
  (messages, commands, approvals requested/resolved/open, errors). No message
  text, approval detail, error body, or command payload enters it.
  `activitySummarySchema` re-checks the protocol live⟺activity invariant,
  `firstSeq ≤ sourceSeq`, and `openApprovals ≤ approvalsRequested`. The cached
  state is a reflection of node events, never a control input.
- **Monotonic ingest, order-independent rebuild keyed by source revision.**
  `ingest` folds the live stream, discarding any already-applied prefix
  (idempotent on M2.4 reconnect) and advancing only when `sourceSeq` grows.
  `rebuild` reconstructs from node-owned cumulative summaries (keep max
  `sourceSeq`), atomic on any invalid/conflicting/over-capacity/unknown-node
  input; `rebuild(store.list())` reproduces the store byte-identically.
- **Reconciled against M3.1, not copied.** A summary reconciles against a
  registered node through the structural `NodeResolver` (`{ has(nodeId) }`) that
  `NodeRegistry` satisfies; each session is pinned fail-closed to one owning node
  (`wrong-stream`). No node/session record type is imported or copied.
- **Bounded fail-closed queries.** `query` filters by node/lifecycle/activation/
  activity; `activityFreshnessOf` is fail-closed (future-dated ⇒ stale) and never
  asserts session liveness. `include: 'fresh'` drops stale summaries by default.
- **Store loss / autonomy.** The summary is re-derivable directly from node-owned
  events with no store present, and a re-seeded store reproduces it byte-
  identically — the store adds no authority a node does not already own.

The reference suite (`tests/projection-store.test.ts`) covers the pure fold and
redaction; the clamped open-approval counter; continuation equalling a
from-scratch fold; fail-closed refusals (wrong-stream, non-monotonic seq, stale
continuation, oversized/raw input); monotonic idempotent ingest; unknown-node /
wrong-stream / capacity fail-closed (against a real `NodeRegistry`); bounded
fail-closed queries incl. future-dated stale; byte-identical order-independent
rebuild-after-total-loss and atomic conflict detection; the store-loss / autonomy
demonstration; the M2.4 structural compatibility (type-only); and a redaction-safe
no-leak snapshot check.

M3.4 adds no routing API (M3.5), control-plane-loss test (M3.6), remote
execution, UI, scheduler, event bus, agent hierarchy, real socket/timer, external
model/credential/runtime state, or stock dsh HTTP exposure. It imports only
`@paios/protocol` and `zod`; the M3.1 registry and M2.4 batch type are wired only
in the reference test (the latter type-only).

## Immediate next task

**M3.5 Routing API** — resolve workspace/session intent to a node, with **no
remote execution authority**. See the paste-ready prompt below.

## Repository state to preserve

The completed history beneath M3.4 is unchanged and must not be rewritten:

- `control: add projection store` (M3.4, this session — the single unpushed
  commit above origin; run `git log --oneline -1` for its hash)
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

`origin/codex/foundation` is at `80c1c6e` (M3.3); only the M3.4 commit is unpushed
by this session.

## Validation

- `pnpm typecheck`: passes for root contracts and all sixteen private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 18 files, 186 tests pass (M3.3 baseline was 17 / 171)
- Targeted M3.4 evidence: 1 file, 15 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/raw-event/queue scan: passes;
  no private material, portable path, runtime state, socket, timer, or unbounded
  queue is tracked. The store holds only node/session IDs, integer counters and
  coverage revisions, one cached state, and one node-owned timestamp — no message
  text, approval detail, error body, or event payload. The only lockfile change
  links the new `@paios/projection-store` workspace package with no dependency
  drift.

## Next session (paste-ready prompt for M3.5)

```
Continue the paios roadmap on branch codex/foundation. Execute the next task:
M3.5 — Routing API. This is the fifth Milestone 3 (thin control plane) task.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules (especially rule 3 "node autonomy is architectural",
   rule 4 "local authority stays local", rule 5 "security stays on", rule 9
   "keep the system small"), execution conventions, and commit conventions.
2. HANDOFF.md — current state; M3.4 is complete.
3. ROADMAP.md (M3.5 row + the M3 "Outcome" and "Gate" paragraphs) and
   plans/README.md ("Next plan").
4. docs/architecture/overview.md (the source-of-truth table: "Node/session
   directory — Authority: Control plane; Central copy: Authoritative for routing
   only" and "Cross-node task record — Coordinator; Node-local execution
   references"; the "MVP transport path" and "Protocol separation" sections) and
   docs/architecture/session-model.md.
5. The packages it builds on: @paios/protocol (M2.1), @paios/node-registry
   (M3.1), @paios/session-directory (M3.2 — session→node resolution),
   @paios/connection-manager (M3.3), and @paios/projection-store (M3.4).

WHAT M3.5 IS: a routing API that resolves workspace/session intent to the ONE
authoritative node that owns it — a pure, bounded resolver over the M3.1 registry
and M3.2 directory. It decides WHERE a request should go; it has NO remote
execution authority and performs NO execution, delegation, or command dispatch.
It resolves and returns a routing decision (destination node + reason), fail-
closed when the target is unknown/ambiguous/unregistered/unreachable, and never
becomes a second source of truth: the directory remains "authoritative for
routing only" and the owning node remains the execution authority.

FIRST ACTION: create plans/m3.5-routing-api.md following plans/README.md's
template and the style of plans/m3.4-projection-store.md. BEFORE writing code,
specify the routing-intent contract (resolve a session ID or a
workspace/node-scoped intent to a destination node), the pure resolution over the
M3.1 registry + M3.2 directory (reconciled, not copied), fail-closed outcomes
(unknown/ambiguous/unregistered/unreachable/archived), and the explicit NON-
authority boundary (no execution, no delegation, no command routing side effects).

NON-GOALS (do not implement): remote execution or command dispatch, the control-
plane-loss test (M3.6), agent delegation, UI, scheduler, event bus, real network
sockets/timers, external models/credentials/runtime state, or stock dsh HTTP
exposure. Do not fork/patch/vendor dsh internals. Do not bump the toolchain. Keep
the system small (AGENTS.md rule 9).

IMPLEMENTATION: likely a new private @paios/* package (e.g. @paios/routing)
exporting the routing-intent schema, a pure resolver over the registry/directory
seams, and bounded fail-closed routing decisions, with deterministic offline
tests including a resolves-to-owning-node test, fail-closed refusals, and a proof
that routing adds no execution authority (the node owns execution; routing only
locates it).

EVIDENCE & CLOSE-OUT (AGENTS.md rule 10):
- Write reference/findings/M3.5-routing-api.md
- Update ROADMAP.md (M3.5 -> done), plans/README.md, packages/README.md, and
  HANDOFF.md
- Run: pnpm typecheck, pnpm build, pnpm test (baseline is currently green:
  18 files / 186 tests). Run link checks, `git diff --check`, and the
  active-change credential/private-key/runtime/path/raw-event/queue scan.
- Commit with a conventional prefix (control:). DO NOT rewrite existing history;
  origin/codex/foundation is at 80c1c6e (M3.3) and the M3.4 commit is the only
  unpushed commit above it.

Work only on M3.5 this session.
```
