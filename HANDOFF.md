# Handoff — M3.3 connection manager complete (M3 in progress)

**Last updated:** 2026-08-20

## Current state

M3.3 is complete on `codex/foundation`, continuing **Milestone 3 — thin control
plane**. The branch began this task clean at the M3.2 commit `90c4922`
(`control: add rebuildable session directory`), which is now the
`origin/codex/foundation` head; the protected history through M3.2 was preserved
without rewriting. M3.3 is committed (`61ef3d0`, `control: add connection
manager`) as the single unpushed commit above origin.

The new private `@paios/connection-manager` package is a **bounded, transient
owner of reconnect/backoff and subscription state** over already-authenticated
node connections, with explicit **stale-state semantics**. Like the M3.1 registry
and M3.2 directory it is a **cache, never an authority over lifecycle**: its loss
(or a gateway restart) degrades reconnect convenience only, and a session stays
directly resumable from its own node descriptor with the manager discarded
(AGENTS.md rules 3, 4, 9; `docs/architecture/overview.md` "MVP transport path" —
"Gateway restart therefore affects availability, not session correctness").

## Proven contract

- **Resume cursor reuses M2.4 (one source of truth).** A subscription's
  `lastAppliedSeq` **is** the M2.4 `SessionStreamRequest.afterSeq`; `applyBatch`
  advances it from the `SessionEventBatch` envelope `(afterSeq, throughSeq]`. The
  manager reuses this contract **without** a session-stream runtime dependency: a
  structural `AppliedBatch` captures the envelope, the non-strict schema accepts a
  real batch but strips every field beyond the envelope (no event content enters
  state), and the suite asserts the compatibility with a **type-only** import.
- **Resume-from-revision, no gaps/duplicates.** The cursor moves forward only and
  only across contiguous ranges: a batch beyond the cursor is a `gap` (refused,
  cursor held); an already-applied range is discarded idempotently; an
  overlapping-but-contiguous batch dedups and advances. Cursors are retained on
  disconnect, so `recordConnected` re-issues `ResumeRequest`s carrying each
  subscription's last-applied revision.
- **Bounded, deterministic reconnect over an injected clock and a transport seam.**
  `computeBackoffDelay` is pure and bounded (`min(maxDelayMs, base * factor^(n-1))`,
  no jitter), capped by `maxAttempts` into a terminal-transient `exhausted` state
  that signals nothing about the node. `tick()` fires only attempts whose injected
  time has arrived, settling state before calling the `ConnectionTransport` seam
  (no re-entrancy). No socket or timer lives in the package.
- **Reconciled against M3.1, not copied.** A connection opens only to a registered
  node via the structural `NodeResolver` (`{ has(nodeId) }`) that `NodeRegistry`
  satisfies; each session is pinned fail-closed to one owning node (`wrong-stream`
  refuses a second node claiming it). No node record type is imported or copied.
- **Explicit stale-state semantics.** `connectionFreshnessOf` is a pure fail-closed
  classification (stale unless connected with a non-future, non-aged contact) and
  never asserts session liveness. On gateway restart the manager starts empty and
  re-subscribes only from caller/node-owned cursors.
- **Autonomy seam.** `resumeSessionDirect(descriptor)` resumes from the node's own
  `lastEventSeq` with no manager present; a re-seeded manager reproduces the
  identical resume request — it reconstructs nothing a node does not own.

The reference suite (`tests/connection-manager.test.ts`) covers backoff
purity/bounds and out-of-range/invalid-policy refusal; fail-closed
open/subscribe on unknown node (against a real `NodeRegistry`), wrong-stream, and
per-connection capacity; freshness incl. future-dated fail-closed; cursor advance
with no gaps/duplicates and reconnect re-issuing retained cursors; the backoff
schedule advancing over a `FakeClock` then exhausting; the M2.4 batch structural
compatibility (type-only); the manager-loss / autonomy demonstration; and a
redaction-safe no-leak snapshot check.

M3.3 adds no authority over node/session lifecycle, no projection store (M3.4),
routing API (M3.5), remote execution, UI, scheduler, event bus, agent hierarchy,
real socket/timer, external model/credential/runtime state, or stock dsh HTTP
exposure. It imports only `zod`; the M3.1 registry and M2.4 batch type are wired
only in the reference test (the latter type-only).

## Immediate next task

**M3.4 Projection store** — rebuildable activity/session summaries with source
revisions, projected from node-owned events without becoming an authority over
them. See the paste-ready prompt below.

## Repository state to preserve

The completed history beneath M3.3 is unchanged and must not be rewritten:

- `61ef3d0` `control: add connection manager` (M3.3, this session — unpushed)
- `90c4922` `control: add rebuildable session directory` (M3.2, `origin` head)
- `9f935d7` `control: add rebuildable node registry` (M3.1)
- `b4f5c08` `protocol: add node conformance test kit` (M2.7)
- `80f6219` `security: enforce destination-node capabilities` (M2.6)
- `8f47f25` `protocol: add idempotent session commands` (M2.5)
- `0e77579` `protocol: add durable session stream` (M2.4)
- `78a0559` `security: add authenticated transport` (M2.3)
- `38d908a` `identity: add enrollment state machine` (M2.2)
- `6a30ae7` `protocol: specify versioned node values` (M2.1)

`origin/codex/foundation` is at `90c4922` (M3.2); only the M3.3 commit `61ef3d0`
is unpushed by this session.

## Validation

- `pnpm typecheck`: passes for root contracts and all fifteen private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 17 files, 171 tests pass (M3.2 baseline was 16 / 157)
- Targeted M3.3 evidence: 1 file, 14 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/raw-event/queue scan: passes;
  no private material, portable path, runtime state, socket, timer, or unbounded
  queue is tracked. The manager holds only node/session IDs, an integer resume
  cursor, and injected-clock timestamps. The only lockfile change links the new
  `@paios/connection-manager` workspace package with no dependency drift.

## Next session (paste-ready prompt for M3.4)

```
Continue the paios roadmap on branch codex/foundation. Execute the next task:
M3.4 — Projection store. This is the fourth Milestone 3 (thin control plane)
task.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules (especially rule 4 "local authority stays local",
   rule 8 "one source of truth per datum", rule 9 "keep the system small"),
   execution conventions, and commit conventions.
2. HANDOFF.md — current state; M3.3 is complete.
3. ROADMAP.md (M3.4 row + the M3 "Outcome" and "Gate" paragraphs) and
   plans/README.md ("Next plan").
4. docs/architecture/overview.md (the source-of-truth table: "Session event log —
   Authority: Owning node; Central copy: Replayable projection/cache") and
   docs/architecture/session-model.md.
5. The packages it builds on: @paios/protocol (M2.1), @paios/session-stream (M2.4
   projected events), @paios/node-registry (M3.1), @paios/session-directory
   (M3.2), and @paios/connection-manager (M3.3 last-applied revisions).

WHAT M3.4 IS: a projection store holding rebuildable activity/session summaries
keyed by their source revisions — a bounded, queryable cache projected from
node-owned events (the M2.4 projected event stream). Like M3.1/M3.2/M3.3 it is a
PROJECTION and never an authority: every summary carries the source revision it
was built from, the whole store rebuilds byte-identically from node-owned data
after total loss, and it holds no event log, message text, or approval payload
beyond the routing/activity summary. It must NOT drive session lifecycle.

FIRST ACTION: create plans/m3.4-projection-store.md following plans/README.md's
template and the style of plans/m3.3-connection-manager.md. BEFORE writing code,
specify the summary contract (versioned, bounded, redaction-safe; carries source
revision(s); references registry nodes and directory sessions without copying
their records), the pure projection from M2.4 projected events, monotonic
order-independent ingest/rebuild keyed by source revision, bounded fail-closed
queries, and the store-loss/rebuild-after-total-loss test proving the store adds
no authority a node does not already own. Do NOT decode or store raw event
payloads beyond the summary; model any event input behind the M2.4 projected
event contract.

NON-GOALS (do not implement): the routing API (M3.5), control-plane-loss test
(M3.6), remote execution, UI, scheduler, event bus, real network sockets/timers,
external models/credentials/runtime state, or stock dsh HTTP exposure. Do not
fork/patch/vendor dsh internals. Do not bump the toolchain. Keep the system small
(AGENTS.md rule 9).

IMPLEMENTATION: likely a new private @paios/* package (e.g.
@paios/projection-store) exporting the summary schema, a pure projection from
M2.4 projected events, monotonic order-independent ingest/rebuild, and bounded
fail-closed queries, with deterministic offline tests including a
rebuild-after-total-loss test and a store-loss/autonomy test.

EVIDENCE & CLOSE-OUT (AGENTS.md rule 10):
- Write reference/findings/M3.4-projection-store.md
- Update ROADMAP.md (M3.4 -> done), plans/README.md, packages/README.md, and
  HANDOFF.md
- Run: pnpm typecheck, pnpm build, pnpm test (baseline is currently green:
  17 files / 171 tests). Run link checks, `git diff --check`, and the
  active-change credential/private-key/runtime/path/raw-event/queue scan.
- Commit with a conventional prefix (control: or protocol:). DO NOT rewrite
  existing history; origin/codex/foundation is at 90c4922 (M3.2) and the M3.3
  commit 61ef3d0 is the only unpushed commit above it.

Work only on M3.4 this session.
```
