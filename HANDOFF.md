# Handoff — M2.1 protocol specification complete

**Last updated:** 2026-08-20

## Current state

M2.1 is complete on `codex/foundation`. The branch began clean at `9631347`,
six commits ahead of `origin/codex/foundation` at `c5f79d2`; the completed local
Milestone 1 history was preserved without rewriting or pushing it.

The new private `@paios/protocol` package specifies a strict,
transport-independent protocol v1 value family. It adds no listener, gateway,
identity runtime, command handler, remote execution, replay/live tail, UI, or
stock dsh HTTP exposure. Dsh remains exact-pinned at `0.1.0-rc.6` and Zod
remains exact-pinned at `4.4.3`.

## Proven contract

- Node, workspace, session, command, event, error, and capability values have
  strict runtime schemas, inferred types, explicit collection/text bounds, and
  recursively frozen parse results.
- Unknown protocol versions fail as `unsupported-version`; unknown command or
  event variants and unknown fields fail as `invalid-value`. Rejected values
  are never echoed in bounded validation errors.
- Unknown capability IDs remain opaque descriptive compatibility facts and
  cannot dispatch behavior or grant authority.
- Commands are limited to prompt, steer, interrupt, and approval response with
  stable request identity and optional expected node sequence. M2.5 still owns
  durable idempotency.
- Events are limited to reviewed session/message/command/approval/error
  projections. The authoritative node sequence is preserved; M2.4 still owns
  replay batches and live-tail overlap.
- Raw dsh sessions, agents, headers, revisions, events, messages, prompts,
  approvals, tools, runtime objects, local paths, credentials, providers, and
  models have no protocol schema.
- Wire errors use a closed code set with no arbitrary message, details, cause,
  stack, or private runtime code. Unknown private failures map to `internal`.

Full rationale and deferrals are in
[`Finding M2.1`](./reference/findings/M2.1-protocol-specification.md). Executable
evidence is [`tests/protocol.test.ts`](./tests/protocol.test.ts).

## Immediate next task

Execute M2.2 Enrollment and identity from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m2.2-enrollment-and-identity.md` and select
the smallest node-local identity/enrollment state machine plus portable public
records for node, user, device, and service identity from ADR-0004. Specify
enroll, rotate, revoke, and expire behavior before implementation. Preserve the
M2.1 schema boundary; do not add authenticated transport (M2.3), remote command
handlers, grant enforcement (M2.6), certificate issuance infrastructure beyond
the bounded M2.2 evidence need, or stock dsh HTTP exposure.

## Repository state to preserve

The completed local history above `origin/codex/foundation` includes:

- `9631347` `node: prove restart and offline autonomy`
- `6260a92` `docs: require milestone session handoffs`
- `08b6f21` `node: add separated resident lifecycle`
- `fd46edd` `node: add dynamic coding preset`
- `175403e` `node: add session lifecycle adapter`
- `02d622f` `node: add explicit workspace catalog`

M2.1 is committed as `protocol: specify versioned node values`; resolve its
hash from Git. None of this local history was pushed during M2.1.

## Validation

- `pnpm typecheck`: passes for root contracts and all six private packages
- `pnpm build`: passes for all six private packages
- `pnpm test`: 8 files, 58 tests pass
- Canonical/active Markdown links: 40 files, 182 local targets resolve
- `git diff --check`: passes
- Active-change credential/runtime/path/sensitive-data scan: passes; sensitive
  terms occur only in documentary exclusions, synthetic rejection sentinels,
  and pre-existing lockfile dependency names
