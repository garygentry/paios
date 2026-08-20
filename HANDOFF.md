# Handoff — M2.3 authenticated transport complete

**Last updated:** 2026-08-20

## Current state

M2.3 is complete on `codex/foundation`. The branch began this task clean at
`38d908a`, exactly one commit above `origin/codex/foundation` at `6a30ae7`; the
protected history through M2.2 was preserved without rewriting or pushing.
M2.3 is committed as `security: add authenticated transport`; resolve its hash
from Git.

The new private `@paios/transport` package supplies a TLS 1.3-only mutual-auth
listener, strict node/gateway certificate profiles, staged trust-root rollover,
signed monotonic revocation freshness/rollback checks, peer profile/audience/
identity validation, bounded transport context and handshake, and strict
length-prefixed M2.1 frames. It exposes no HTTP route and has no dsh dependency.

M2.3 adds no replay/live tail, command execution, idempotency, grant or caller
assertion enforcement, remote execution, UI, worktree, scheduler, event bus,
delegation, general agent hierarchy, external model, credential fixture, or
runtime state. Stock dsh web/API surfaces remain private and loopback-only.

## Proven contract

- `node@1` server certificates and `service.gateway@1` client certificates use
  separate M2.2 identities/fingerprints/generations, exact audiences and maximum
  24-hour/8-hour lifetimes. Transport authentication grants no authority.
- Trust bundles move monotonically through active A, active B + retiring A,
  then active B. Removed issuers and lower/equal generations fail closed.
- Signed revocation status has monotonic epoch, freshness and bounded revoked
  identity generations. Lower epochs and same-epoch different content detect
  rollback/equivocation; stale/missing/untrusted status blocks new admission.
- Fresh connections and reconnects recheck profile, audience, issuer,
  fingerprint, generation, certificate/identity expiry and revocation. Cached
  material works offline only while fresh; admitted local work is unaffected.
- The immutable transport identity context contains only bounded opaque peer,
  destination, trust/revocation, expiry and connection facts. TLS/library and
  rejected-input failures map to closed audit-safe codes.
- A local integration proves TLS 1.3 mutual authentication, one strict bounded
  M2.1 frame and incomplete-handshake timeout without stock dsh HTTP.

Full rationale and deferrals are in
[`Finding M2.3`](./reference/findings/M2.3-authenticated-transport.md).
Executable evidence is [`tests/transport.test.ts`](./tests/transport.test.ts).

## Immediate next task

Execute M2.4 Durable replay/live tail from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m2.4-durable-replay-live-tail.md` and,
before adding a live subscription, specify the smallest cursor/batch/live-tail
contract around M2.1's authoritative `sessionId + seq` order: batch event/byte
bounds, cold replay suffix mapping from pinned dsh persistence, replay/live
overlap removal, backpressure, slow-consumer resumable disconnect, reconnect,
node restart and control-plane-loss behavior. Reuse M2.3 authenticated context.
Do not add command execution/idempotency, grants, caller assertions, remote
execution, UI, delegation, scheduling, event bus, or stock dsh HTTP early.

## Repository state to preserve

The completed history beneath M2.3 is:

- `38d908a` `identity: add enrollment state machine`
- `6a30ae7` `protocol: specify versioned node values`
- `9631347` `node: prove restart and offline autonomy`
- `6260a92` `docs: require milestone session handoffs`
- `08b6f21` `node: add separated resident lifecycle`
- `fd46edd` `node: add dynamic coding preset`
- `175403e` `node: add session lifecycle adapter`
- `02d622f` `node: add explicit workspace catalog`
- `c5f79d2` `node: add minimal node core service`

Do not rewrite this history. Neither M2.2 nor M2.3 has been pushed by this
session; `origin/codex/foundation` remains at `6a30ae7`.

## Validation

- `pnpm typecheck`: passes for root contracts and all eight private packages
- `pnpm build`: passes for all eight private packages
- `pnpm test`: 10 files, 77 tests pass, including the permitted TLS loopback
- Targeted loopback evidence: 1 TLS integration passes, 9 filtered tests skip
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/certificate/private-key/runtime/path/sensitive-data
  scan: passes; terms occur only in contracts, documentary exclusions, test
  generation code and synthetic rejection sentinels; no private material is
  tracked
