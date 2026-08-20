# Handoff — M1.4 complete; begin dynamic coding preset

**Last updated:** 2026-08-19

## Current state

M1.4 is complete on `codex/foundation`. The private
[`@paios/session-lifecycle`](./packages/session-lifecycle/) Cordis plugin owns
node-local durable dsh workload sessions associated with stable workspace IDs.
It creates, cold-lists, inspects, explicitly disposes, and resumes through the
installed public dsh `0.1.0-rc.6` AgentRegistry, Session, and persistence seams.

Completed M1.3 commit `02d622f` remains unchanged beneath this work. The branch
was one commit ahead of `origin/codex/foundation` at session start; the M1.3
commit was preserved locally and not rewritten.

## Proven contract

- The lifecycle plugin privately owns every raw dsh `AgentHandle` and guarantees
  one memoized disposal path per activation; plugin unload drains all handles.
- Stable workspace association is atomic in the private namespaced durable
  `agentPreset` composition marker, never inferred from or exposed as a path.
- Create and resume resolve `ctx.workspaceCatalog.resolveLocal(id)` immediately
  before materialization and again at synchronous publication commit.
- Cold list/inspection activate no Agent and return sorted, frozen, serializable,
  sensitive-data-free summaries with bounded lifecycle/workspace/activity state.
- Removed, unavailable, moved, duplicate, concurrent, unowned, incompatible,
  persistence, and stopping failures map to bounded local categories.
- Rc.6 cannot update immutable persisted cwd on resume; a changed current path
  therefore fails `workspace-mismatch` instead of using stale authority.
- A concrete `dsh-agent-loop` runs deterministic in-memory fake-model turns
  across dispose/resume with shared Agent/Session identity and contiguous history.
- Descriptive `session.lifecycle@1` capability and bounded health belong only to
  the plugin effect. Stop removes service/contributions and leaves no activation.

The custom-event candidate was rejected by executable evidence because rc.6
cannot cold-reload unregistered downstream required event types. Full rationale,
including lazy header materialization, is in
[`Finding M1.4`](./reference/findings/M1.4-session-lifecycle-adapter.md). The
executable contract is [`tests/session-lifecycle.test.ts`](./tests/session-lifecycle.test.ts).

## Immediate next task

Execute M1.5 Dynamic coding preset from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m1.5-dynamic-coding-preset.md` and select
the smallest workspace-scoped filesystem, shell, Git, compaction, approval,
sandbox, and budget policy composition. Explicitly decide how the actual coding
preset preserves or versions M1.4's private durable `agentPreset` association
marker; do not weaken stable workspace identity or resume validation.

Do not add transport, grants, worktrees, remote commands, UI, a scheduler, or a
general tool framework. Keep raw paths and dsh runtime data node-local, treat
capabilities as descriptive, and preserve sandbox/approval enforcement.

## Validation

- `pnpm typecheck`: passes for root contracts and all three private packages
- `pnpm build`: passes; ignored `dist/` output is reproducible
- `pnpm test`: 4 files, 32 tests pass
- Canonical/active local Markdown links: 36 files, 108 targets resolve
- `git diff --check`: passes
- Active changes contain no credential pattern, runtime-state file, personal
  path, raw repository path in portable fixtures, sensitive session payload, or
  generated scratch data; ignored `dist/` and workspace `node_modules/` contain
  reproducible output only
