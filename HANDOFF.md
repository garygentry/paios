# Handoff — M1.3 complete; begin session lifecycle adapter

**Last updated:** 2026-08-19

## Current state

M1.3 is complete on `codex/foundation`. The private
[`@paios/workspace-catalog`](./packages/workspace-catalog/) Cordis plugin owns a
strict explicit list of local Git working trees, stable path-independent
workspace IDs, local-only resolution, immutable portable `coding@1` summaries,
bounded degradation/recovery, and clean stopping semantics.

No discovery, watcher, Git command, repository mutation, session/agent
lifecycle, tool policy, grant, enrollment, transport, listener, model,
credential, `$DSH_HOME` state, or UI was added. Node core behavior is unchanged;
only its package type entry now resolves from source so dependent workspaces
typecheck without ignored build artifacts.

## Proven contract

- Startup synchronously validates 1–64 strict configured canonical Git roots
  and fails the complete catalog closed on any invalid/duplicate entry.
- Stable workspace identity comes only from configured opaque ID and does not
  change when the local path changes.
- Portable values contain schema, ID, label, owning node ID, and `coding@1`—no
  path, hostname, authority, credential, Git state, or runtime object.
- `resolveLocal(id)` is the single local path boundary for later adapters.
- Explicit `refresh()` detects post-start path loss with bounded code
  `repository-unavailable` and recovers after restoration; there is no watcher.
- Descriptive `workspace.catalog@1` capability and catalog health are owned by
  the plugin effect and disappear on unload.
- Disposal marks retained snapshots `stopping`, clears local resolution,
  unregisters the service, and leaves the plugin fiber quiescent.

Durable rationale and the M1.4 dependency are in
[`reference/findings/M1.3-workspace-catalog.md`](./reference/findings/M1.3-workspace-catalog.md).
The executable contract is
[`tests/workspace-catalog.test.ts`](./tests/workspace-catalog.test.ts).

## Immediate next task

Execute M1.4 Session lifecycle adapter from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m1.4-session-lifecycle-adapter.md` and
select the private activation ownership, stable workspace/session association,
failure categories, disposal/resume semantics, and deterministic concrete
dsh-agent-loop plus fake-model integration contract before implementation.

The adapter may call `ctx.workspaceCatalog.resolveLocal(id)` immediately before
materialization and use the path only inside node-owned dsh context. Paios-facing
association remains the stable workspace ID. Preserve the M1.1 rule that the
hypothetical `DshNodeRuntime` is not prematurely exported as a stable product or
network API, and do not treat `coding@1` as authority.

## Validation

- `pnpm typecheck`: passes for root contracts and both private product packages
- `pnpm build`: passes; ignored `dist/` output is reproducible
- `pnpm test`: 3 files, 22 tests pass
- Canonical local Markdown links: 30 files, all targets resolve
- `git diff --check`: passes
- Active-tree scan: no credential patterns, runtime-state files, personal paths,
  literal repository paths in portable fixtures, or scratch data added; ignored
  `dist/` and workspace `node_modules/` contain reproducible output only
