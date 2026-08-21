# Handoff — M3.2 session directory complete (M3 in progress)

**Last updated:** 2026-08-20

## Current state

M3.2 is complete on `codex/foundation`, continuing **Milestone 3 — thin control
plane**. The branch began this task clean at the M3.1 commit `9f935d7`
(`control: add rebuildable node registry`), which sits above
`origin/codex/foundation` at `6a30ae7`; the protected history through M3.1 was
preserved without rewriting or pushing. M3.2 is committed with a `control:`
prefix; resolve its hash from Git.

The new private `@paios/session-directory` package is a **rebuildable session
directory** — a bounded, queryable map from each session ID to its **one
authoritative node**, carrying only routing-level session metadata and **never
the session event log or conversation content**. Like the M3.1 node registry it
is a **projection of node-owned data, never an authority over it**: a session
keeps living and stays directly resumable on its owning node when the directory
is absent, stale, or rebuilt from scratch (AGENTS.md rules 3, 4, 8).

## Proven contract

- **Source snapshot (node-owned).** `SessionSourceSnapshot` reuses the M2.1
  `protocolSessionSchema` verbatim — one source of truth — plus a monotonic
  node-owned `revision` and an `observedAt` with coherence refinements
  (`createdAt <= lastActivityAt <= observedAt`). The descriptor is already
  routing-level metadata, so no event log, message text, or approval can enter
  an entry; the strict schema rejects any snapshot that tries.
- **Entry projection.** `projectSessionEntry(snapshot)` is pure, deterministic,
  and frozen — the single source of truth for an entry. It maps `sessionId →
  nodeId` with `workspaceId?`, `kind`, `lifecycle`, `activation`, `activity?`,
  `createdAt`, `lastActivityAt`, `lastEventSeq`, and `source: { revision,
  observedAt }`. Optional fields are omitted (not `undefined`) when absent.
- **Reconciliation against M3.1.** A minimal structural `NodeResolver`
  (`{ has(nodeId): boolean }`), which `NodeRegistry` satisfies directly, is taken
  as an optional dependency so each entry maps to a **registered** node without
  importing or copying node records. One source of truth per datum.
- **Ingest/rebuild.** `ingest` reconciles by monotonic revision (applied /
  superseded / idempotent / `source-conflict`) and against the resolver
  (`unknown-node`); new session beyond the cap ⇒ `capacity-exceeded`; invalid ⇒
  `invalid-source`. `rebuild` keeps the max-revision entry per session, enforces
  resolver and cap, is order-independent, and atomically replaces the directory
  only if every snapshot is valid.
- **Queries.** `list()` is sorted, frozen, time-free (rebuild-comparable).
  `query({ now, maxAgeMs, node?, workspace?, kind?, lifecycle?, include? })`
  defaults to `include: 'routable'` (**fail-closed**), excluding stale,
  future-dated, and archived sessions; `include: 'all'` surfaces everything.
  `routabilityOf` is exported and pure (`archived` → `stale` → `routable`),
  keeping freshness separate from activation — the directory never asserts a
  session is live.
- **Cache seam (session autonomy).** `projectSessionEntry(snapshot)` with no
  directory deep-equals `directory.getSession(sessionId)`. The suite discards the
  `SessionDirectory` and still resumes a session directly from a node's own
  descriptor, then rebuilds the pre-loss directory exactly from node data.

The reference suite (`tests/session-directory.test.ts`) covers projection
determinism/freezing (and that no node-owned session detail can enter an entry),
ingest applied/superseded/idempotent/conflict, `unknown-node` refusal against a
real `NodeRegistry` resolver, capacity/validation fail-closed,
node/workspace/kind/lifecycle queries, fail-closed exclusion of
stale/future/archived sessions, rebuild-after-total-loss with order-independence
and atomic conflict handling, the directory-as-cache / session-autonomy
demonstration, and a no-log-leak serialisation check.

M3.2 adds no session-log copying/merge, connection manager (M3.3), projection
store (M3.4), routing API (M3.5), remote execution, routing authority, UI,
scheduler, event bus, agent hierarchy, external model/credential/runtime state,
or stock dsh HTTP exposure. It imports only `@paios/protocol`; the M3.1 registry
is wired only as a structural resolver in the reference test.

## Immediate next task

**M3.3 Connection manager** — reconnect/backoff, stale-state semantics, and
bounded subscriptions over the M3.1 node registry and M3.2 session directory,
without becoming an authority over node or session lifecycle. See the paste-ready
prompt below.

## Repository state to preserve

The completed history beneath M3.2 is unchanged and must not be rewritten:

- (M3.2) `control: add rebuildable session directory` — this session
- `9f935d7` `control: add rebuildable node registry` (M3.1)
- `b4f5c08` `protocol: add node conformance test kit` (M2.7)
- `80f6219` `security: enforce destination-node capabilities` (M2.6)
- `8f47f25` `protocol: add idempotent session commands` (M2.5)
- `0e77579` `protocol: add durable session stream` (M2.4)
- `78a0559` `security: add authenticated transport` (M2.3)
- `38d908a` `identity: add enrollment state machine` (M2.2)
- `6a30ae7` `protocol: specify versioned node values` (M2.1, `origin` head)

M2.2 through M3.2 have not been pushed by this session; `origin/codex/foundation`
remains at `6a30ae7`.

## Validation

- `pnpm typecheck`: passes for root contracts and all fourteen private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 16 files, 157 tests pass (M3.1 baseline was 15 / 144)
- Targeted M3.2 evidence: 1 file, 13 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/raw-event/queue scan:
  passes; the only sensitive-looking strings are synthetic test fingerprints and
  a `messages: ['secret transcript']` fixture asserting the strict schema
  rejects node-owned session detail; no private material, portable path, runtime
  state, or unbounded queue is tracked. The only lockfile change links the new
  `@paios/session-directory` workspace package with no dependency drift.

## Next session (paste-ready prompt for M3.3)

```
Continue the paios roadmap on branch codex/foundation. Execute the next task:
M3.3 — Connection manager. This is the third Milestone 3 (thin control plane)
task.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules (especially rule 3 "node autonomy is architectural",
   rule 4 "local authority stays local", rule 6 "no unauthenticated network
   exposure", rule 9 "keep the system small"), execution conventions, and commit
   conventions.
2. HANDOFF.md — current state; M3.2 is complete.
3. ROADMAP.md (M3.3 row + the M3 "Outcome" and "Gate" paragraphs) and
   plans/README.md ("Next plan").
4. docs/architecture/overview.md ("MVP transport path": the gateway maintains
   bounded transient relay state; a reconnect presents the last node event
   sequence; gateway restart affects availability, not correctness) and
   docs/architecture/session-model.md.
5. The packages it builds on: @paios/node-registry (M3.1), @paios/session-
   directory (M3.2), @paios/transport (M2.3 authenticated transport), and
   @paios/session-stream (M2.4 durable replay/resume-from-revision).

WHAT M3.3 IS: a connection manager that owns bounded, transient reconnect/backoff
and subscription state over already-authenticated node connections, with explicit
stale-state semantics — it may cache connection health and last-observed event
revisions but must NEVER become an authority over node or session lifecycle, and
node autonomy and direct session resumption must not depend on it. Reconnect must
resume from the last applied node event revision (M2.4) with no gaps/duplicates;
all subscriptions and backoff state are bounded (rule 9).

FIRST ACTION: create plans/m3.3-connection-manager.md following plans/README.md's
template and the style of plans/m3.2-session-directory.md. BEFORE writing code,
specify the connection/subscription state contract (versioned, bounded,
redaction-safe; references registry nodes and directory sessions without copying
their records; carries last-observed revisions and a stale/fresh classification),
the reconnect/backoff policy (bounded attempts, deterministic backoff schedule
from an injected clock — no wall-clock, no timers in tests), stale-state
semantics on disconnect and on gateway restart, subscription bounds, and the seam
proving node/session autonomy survives connection-manager loss (a
manager-loss/offline test). Do NOT open real sockets or perform network I/O in
the package; model the transport behind a deterministic seam like M2.4/M2.7 do.

NON-GOALS (do not implement): the projection store (M3.4), routing API (M3.5),
remote execution, UI, scheduler, event bus, real network sockets/timers in the
package, external models/credentials/runtime state, or stock dsh HTTP exposure.
Do not fork/patch/vendor dsh internals. Do not bump the toolchain. Keep the
system small (AGENTS.md rule 9).

IMPLEMENTATION: likely a new private @paios/* package (e.g.
@paios/connection-manager) exporting the connection/subscription state schema, a
deterministic reconnect/backoff engine over an injected clock and a transport
seam, and bounded subscription APIs, with deterministic offline tests including a
resume-from-revision reconnect test and a manager-loss/autonomy test.

EVIDENCE & CLOSE-OUT (AGENTS.md rule 10):
- Write reference/findings/M3.3-connection-manager.md
- Update ROADMAP.md (M3.3 -> done), plans/README.md, packages/README.md, and
  HANDOFF.md
- Run: pnpm typecheck, pnpm build, pnpm test (baseline is currently green:
  16 files / 157 tests). Run link checks, `git diff --check`, and the
  active-change credential/private-key/runtime/path/raw-event/queue scan.
- Commit with a conventional prefix (control: or protocol:). DO NOT rewrite or
  push existing history; M2.2–M3.2 remain unpushed local commits above
  origin/codex/foundation at 6a30ae7.

Work only on M3.3 this session.
```
