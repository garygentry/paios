# Handoff — M1.5 complete; begin resident separation

**Last updated:** 2026-08-19

## Current state

M1.5 is complete on `codex/foundation`. The private
[`@paios/dynamic-coding-preset`](./packages/dynamic-coding-preset/) composes a
workspace-scoped `coding@1` tool and policy surface into M1.4 workload Agents
during their unpublished create/resume transaction.

Completed M1.3 commit `02d622f` and M1.4 commit `175403e` remain unchanged
beneath this work. At task start the branch was clean and two commits ahead of
`origin/codex/foundation` (`c5f79d2`); both local commits were preserved.

## Proven contract

- M1.4's exact private durable marker
  `paios.session-lifecycle.v1:<workspaceId>` is preserved across dispose/resume.
  It selects compatibility but grants no authority; incompatible future
  composition requires an explicit marker version and resume evidence.
- Agent-scoped rc.6 `read`, `write`, and `edit` tools are bounded by a paios
  canonical filesystem-identity guard and the independent sandboxed filesystem.
  Traversal, absolute outside paths, and symlink escapes fail closed.
- Shell authority is three exact pnpm checks (`test`, `typecheck`, `build`) with
  immutable session cwd, timeout, cancellation, and resolved
  `workspace-write` policy. There is no raw command or background surface.
- Git authority is read-only exact `status`, `diff`, staged diff, and bounded
  log. Commit, push, remote, credential, hook, and arbitrary Git operations are
  absent and fail schema/tool resolution before execution.
- The rc.6 approval service remains a required fail-closed dependency. M1.5
  does not manufacture an approval path for publish authority not yet granted;
  that belongs to M5.3.
- One isolated model-free rc.6 tool-result pruner bounds live model context
  without rewriting durable events. A per-live-Agent tool-call budget denies
  before dispatch and is removed on disposal; durable restart budgets remain
  M7.3.
- Descriptive `coding.preset@1` capability, service, scoped tools, guards,
  pruners, and counters are effect-owned and disappear on teardown.
- M1.4 received only one evidence-required additive private hook:
  `setup(agentCtx)`, awaited at rc.6's supported unpublished create/resume
  composition seam. Existing ownership, association, workspace revalidation,
  publication, and error contracts remain unchanged.

Full rationale and deviations are in
[`Finding M1.5`](./reference/findings/M1.5-dynamic-coding-preset.md). Executable
evidence is [`tests/dynamic-coding-preset.test.ts`](./tests/dynamic-coding-preset.test.ts).

## Immediate next task

Execute M1.6 Resident separation from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m1.6-resident-separation.md` and select the
smallest optional, bounded resident lifecycle that coexists with dynamic
workload sessions without sharing identity, workspace authority, tool budgets,
or disposal ownership. Preserve M1.4/M1.5 history and do not add transport,
remote commands, a scheduler, or general agent hierarchy.

## Validation

- `pnpm typecheck`: passes for root contracts and all four private packages
- `pnpm build`: passes; ignored `dist/` output is reproducible
- `pnpm test`: 5 files, 37 tests pass
- Canonical/active Markdown links: 38 files, 123 local targets resolve
- `git diff --check`: passes
- Active-tree credential/runtime/path/sensitive-data scan: passes; ignored
  `dist/` and workspace `node_modules/` contain reproducible output only
