# Handoff — M1.2 complete; begin workspace catalog

**Last updated:** 2026-08-19

## Current state

M1.2 is complete on `codex/foundation`. The private
[`@paios/node-core`](./packages/node-core/) Cordis plugin now owns validated
stable node identity, fresh per-composition process identity, immutable portable
metadata, deterministic effect-scoped capabilities, bounded health, and clean
stopping semantics.

No session lifecycle, workspace discovery, enrollment, transport, listener,
gateway, authentication, model, credential, `$DSH_HOME` state, or UI was added.
The hypothetical M1.1 `DshNodeRuntime` remains unexported and deferred.

## Proven contract

- Strict configuration admits only an opaque node ID and bounded human label.
- Metadata reports start time, paios `0.0.0`, dsh `0.1.0-rc.6`, node-core API
  version 1, and an explicit absent node-protocol version.
- Capabilities are bounded descriptive `{ id, version }` values, never grants.
- Caller Cordis effects own capability and health contributions.
- Health publishes bounded issue codes and distinguishes `alive`, `degraded`,
  and `stopping` without paths, raw errors, or runtime objects.
- Disposal clears contributions, marks retained snapshots stopping, unregisters
  the service, and leaves no plugin effects.

Durable rationale and Cordis proxy/plugin-shape findings are in
[`reference/findings/M1.2-node-core.md`](./reference/findings/M1.2-node-core.md).
The executable contract is [`tests/node-core.test.ts`](./tests/node-core.test.ts).

## Immediate next task

Execute M1.3 Workspace catalog from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m1.3-workspace-catalog.md` and select the
portable configured-workspace, stable workspace-ID, capability-profile, and
failure contracts before implementation. The catalog should consume
`ctx.nodeCore` only to associate summaries with the stable node ID and to add
effect-owned catalog capability/health contributions. It must keep raw
repository paths node-local and must not change node core to add discovery,
session, transport, enrollment, or policy authority.

## Validation

- `pnpm typecheck`: passes for root contracts and `@paios/node-core`
- `pnpm build`: passes and emits the private package build (ignored in Git)
- `pnpm test`: 2 files, 14 tests pass
- Canonical local Markdown links: 28 files, all targets resolve
- `git diff --check`: passes
- Active-tree scan: no credential patterns, runtime-state files, personal paths,
  or scratch data added; ignored `dist/` and workspace `node_modules/` contain
  only reproducible build/install output
