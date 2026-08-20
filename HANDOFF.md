# Handoff — M2.4 durable replay/live tail complete

**Last updated:** 2026-08-20

## Current state

M2.4 is complete on `codex/foundation`. The branch began this task clean at
`78a0559`, exactly two commits above `origin/codex/foundation` at `6a30ae7`;
the protected history through M2.3 was preserved without rewriting or pushing.
M2.4 is committed as `protocol: add durable session stream`; resolve its hash
from Git.

The new private `@paios/session-stream` package supplies strict version-1
cursor/batch/closure values, M2.3 bounded framing and authenticated context
binding, deny-by-default admission, bounded lazy replay/live capture,
replay/live overlap and duplicate removal, gap detection, slow-consumer
resumable closure, cancellation/disposal, and a private exact-pinned dsh
persistence/event adapter.

The adapter preserves M2.1's node-assigned sequence and projects only direct
user text, assistant text, and turn activity. Other raw dsh records advance
private coverage without becoming portable. The gateway relays node coverage
and events without renumbering or owning the canonical log. Authentication and
descriptive capabilities grant no stream authority; M2.6 remains required.

M2.4 adds no command execution/idempotency, caller assertion or grant
enforcement, remote execution, UI, worktree, scheduler, event bus, delegation,
general agent hierarchy, external model, credential fixture, runtime state, or
stock dsh HTTP exposure.

## Proven contract

- `afterSeq` is the last authoritative source sequence applied. Empty history,
  retained-range boundaries, stale cursors, and ahead cursors are explicit.
- Batches carry sparse reviewed M2.1 events plus contiguous private source
  coverage. Relays preserve sequence; replay/live duplicates are removed and a
  real gap closes at the last resumable cursor.
- Limits are 32 portable events, 64 source records, and 96 KiB per stream value
  inside M2.3's 128 KiB frame; mapped replay retention is at most 4,096
  records/8 MiB and live capture is at most 64 records/256 KiB.
- Slow consumers, cancellation, source/projection failure, and unavailability
  close with bounded audit-safe codes. Explicit disposal removes listeners and
  clears pending state quiescently.
- A local rc.6 SQLite integration proves cold suffix mapping, actual live dsh
  delivery, control-plane subscriber loss without stopping node persistence,
  fresh-node cold replay, and reconnect from the last applied sequence.
- The exact rc.6 public `readFrom` seam is cancellable and suffix-seeking in
  SQLite but unpaged. The dependency can transiently materialize the requested
  suffix; paios refuses mapped replay beyond its explicit total bounds, and the
  pin limitation is recorded rather than bypassed with an internal import.

Full rationale and deferrals are in
[`Finding M2.4`](./reference/findings/M2.4-durable-replay-live-tail.md).
Executable evidence is
[`tests/session-stream.test.ts`](./tests/session-stream.test.ts).

## Immediate next task

Execute M2.5 Idempotent commands from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m2.5-idempotent-commands.md` and, before
adding handlers, specify the smallest node-owned durable request record around
M2.1's `requestId`: canonical command binding/digest, in-flight and completed
states, duplicate identical-request outcomes, different-payload conflicts,
`expectedEventSeq` checks, event/outcome ordering, bounded retention and
capacity behavior, crash/restart recovery, cancellation, and audit-safe error
mapping. Reuse M2.3 authenticated transport and M2.4 replay/live outcomes. Do
not add M2.6 caller assertions/grants/authorization, remote execution, UI,
delegation, scheduling, event bus, or stock dsh HTTP early.

## Repository state to preserve

The completed history beneath M2.4 is:

- `78a0559` `security: add authenticated transport`
- `38d908a` `identity: add enrollment state machine`
- `6a30ae7` `protocol: specify versioned node values`
- `9631347` `node: prove restart and offline autonomy`
- `6260a92` `docs: require milestone session handoffs`
- `08b6f21` `node: add separated resident lifecycle`
- `fd46edd` `node: add dynamic coding preset`
- `175403e` `node: add session lifecycle adapter`
- `02d622f` `node: add explicit workspace catalog`
- `c5f79d2` `node: add minimal node core service`

Do not rewrite this history. M2.2, M2.3, and M2.4 have not been pushed by this
session; `origin/codex/foundation` remains at `6a30ae7`.

## Validation

- `pnpm typecheck`: passes for root contracts and all nine private packages
- `pnpm build`: passes for all nine private packages
- `pnpm test`: 11 files, 90 tests pass, including TLS loopback and rc.6 SQLite
- Targeted M2.4 evidence: 1 file, 13 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/sensitive/raw-event/queue
  scan: passes; terms occur only in contracts, documentary exclusions,
  synthetic sentinels, and private adapter type names; no private material,
  portable path, runtime state, or unbounded relay queue is tracked
