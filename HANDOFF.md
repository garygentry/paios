# Handoff — M2.5 idempotent commands complete

**Last updated:** 2026-08-20

## Current state

M2.5 is complete on `codex/foundation`. The branch began this task clean at
`0e77579`, exactly three commits above `origin/codex/foundation` at `6a30ae7`;
the protected history through M2.4 was preserved without rewriting or pushing.
M2.5 is committed as `protocol: add idempotent session commands`; resolve its
hash from Git.

The new private `@paios/session-commands` package supplies strict command-v1
receipts/closed values inside M2.3 framing, exact canonical request digests, a
versioned bounded node-local SQLite request store, atomic claim/completion and
expiry transitions, non-evicting tombstones, concurrent duplicate joining,
different-payload conflicts, `expectedEventSeq` enforcement, client-loss
independence, conservative restart interruption, and quiescent disposal.

The private exact-pinned rc.6 adapter uses public live Agent/Session,
followup/steer, inbox, cancel/whenIdle, approval request, session event, and
flush seams. M2.4 now projects the reviewed durable `approval/decided` fact to
M2.1 `approval.outcome`; all other raw command, approval, prompt, and runtime
data stays private. The gateway can relay/retry but owns no command log,
ordering, deduplication, or execution.

M2.5 adds no caller assertion, grant, authorization policy, delegation
enforcement, protocol conformance kit, remote execution, UI, worktree,
scheduler, event bus, general agent hierarchy, external model, credential,
runtime state, or stock dsh HTTP exposure. Authentication and descriptive
capabilities still grant no command authority; M2.6 remains required.

## Proven contract

- SHA-256 binds each `requestId` to an exact versioned tuple of every M2.1
  command field. The durable record stores the digest and reviewed metadata,
  never prompt/steer text or approval payload.
- The node transactionally assigns `commandSeq` and commits an in-flight claim
  before dsh invocation. Normal completion captures the authoritative dsh
  `throughEventSeq`, awaits `ctx.sessions.flush`, then commits the final receipt.
- An identical in-flight retry receives the same accepted receipt; a completed
  retry receives the exact final value; different content conflicts. One
  distinct command owns a session boundary at a time and no command queue is
  introduced.
- Defaults are 1,024 durable bindings, 4 MiB logical record bytes, 24-hour full
  results, 32 active executions, 32 duplicate waiters, 64 pending approvals,
  8 KiB command values, and M2.3's existing 128 KiB carrier frame.
- Expired results become permanent digest tombstones and return
  `stale-request`; they are not silently forgotten or re-executed. A full
  bounded tombstone set refuses new unique commands until a future explicit
  store-generation/reset contract exists.
- Client/gateway loss cancels only its wait; admitted node work continues.
  Service shutdown aborts private adapters and drains listeners. On restart,
  every crash-left in-flight record becomes retained non-retryable
  `interrupted`; completed records remain exact.
- A local rc.6 SQLite/Cordis integration proves prompt, steer, interrupt to
  idle, approval asked/decided, flush ordering, listener disposal, fresh-node
  session resume, and completed command retry without a second model call.

This is an at-most-one-dispatch-attempt boundary, not exactly-once side
effects. Rc.6 has no public downstream durable session-event registration, and
the request store cannot share a transaction with dsh persistence. M2.5 does
not patch that catalog, invent an event sequence, or hide the crash window.
Full rationale is in
[`Finding M2.5`](./reference/findings/M2.5-idempotent-commands.md), with
executable evidence in
[`tests/session-commands.test.ts`](./tests/session-commands.test.ts).

## Immediate next task

Execute M2.6 Capability enforcement from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m2.6-capability-enforcement.md` and,
before wiring policy decisions, specify the strict short-lived caller
assertion, node-issued grant, delegation, approval-freshness,
revocation/local-policy inputs, operation/resource mapping for every existing
M2.1/M2.5 request, deny codes, durable audit record, offline/stale behavior,
and the exact authorization-before-idempotency lookup boundary. Reuse M2.2
identities, M2.3 authenticated context, M2.4 session coverage, and M2.5 stable
request binding. Do not add M2.7 conformance infrastructure, remote execution,
UI, delegation execution, scheduling, an event bus, or stock dsh HTTP early.

## Repository state to preserve

The completed history beneath M2.5 is:

- `0e77579` `protocol: add durable session stream`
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

Do not rewrite this history. M2.2 through M2.5 have not been pushed by this
session; `origin/codex/foundation` remains at `6a30ae7`.

## Validation

- `pnpm typecheck`: passes for root contracts and all ten private packages
- `pnpm build`: passes for all ten private packages
- `pnpm test`: 12 files, 105 tests pass, including TLS loopback and rc.6 SQLite
- Targeted M2.5 evidence: 1 file, 15 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/sensitive/raw-event/queue
  scan: passes; terms occur only in contracts, documentary exclusions,
  synthetic sentinels, private adapter types, and bounded test state; no
  private material, portable path, runtime state, or unbounded command queue is
  tracked
