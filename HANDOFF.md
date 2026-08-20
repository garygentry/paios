# Handoff — M1.6 complete; begin restart and offline tests

**Last updated:** 2026-08-19

## Current state

M1.6 is complete on `codex/foundation`. The private
[`@paios/resident-lifecycle`](./packages/resident-lifecycle/) provides one
disabled-by-default, explicitly activated resident over the exact-pinned dsh
rc.6 public factory and handle seams.

Completed M1.3 commit `02d622f`, M1.4 commit `175403e`, and M1.5 commit
`fd46edd` remain unchanged beneath this work. At M1.6 task start the branch was
clean and three commits ahead of `origin/codex/foundation` (`c5f79d2`); all
three local commits were preserved.

## Proven contract

- One strict resident Agent/Session identity and private
  `paios.resident-lifecycle.v1` marker are independent of node label, hostname,
  workspace identity/path, workload association, and advertised capability.
- Plugin composition starts no Agent. Explicit local `start()` admits at most
  one fresh activation; concurrent, live, registry, durable, and publication
  conflicts fail closed without adoption.
- The resident has no cwd and receives none of M1.5's filesystem, shell, Git,
  approval, compaction, or tool-budget composition.
- Its output-token cap and live admitted-turn counter are independent. Resident
  exhaustion denies before another model dispatch and does not change workload
  tool budgets.
- The service owns only its own rc.6 consumer `AgentHandle`. Workload
  dispose/resume leaves the resident live; resident stop/teardown leaves the
  workload live.
- Effect teardown is quiescent and removes only resident-owned counter, Agent,
  Session, service, and descriptive `resident.lifecycle@1` capability.
- M1.6 intentionally refuses existing durable resident history. Selecting and
  proving resident restart/resume behavior belongs to M1.7.

Full rationale and deviations are in
[`Finding M1.6`](./reference/findings/M1.6-resident-separation.md). Executable
evidence is [`tests/resident-lifecycle.test.ts`](./tests/resident-lifecycle.test.ts).

## Immediate next task

Execute M1.7 Restart and offline tests from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m1.7-restart-and-offline-tests.md` and
define the smallest process-restart matrix for M1.4/M1.5 workload resumption,
M1.6 resident restart policy, and admitted local work during complete client
loss. Preserve all M1.3–M1.6 history and do not add transport, remote commands,
UI, a scheduler, or durable M7.3 governance.

## Validation

- `pnpm typecheck`: passes for root contracts and all five private packages
- `pnpm build`: passes; ignored `dist/` output is reproducible
- `pnpm test`: 6 files, 45 tests pass
- Canonical/active Markdown links: 40 files, 140 local targets resolve
- `git diff --check`: passes
- Active-change credential/runtime/path/sensitive-data scan: passes; archived
  experimental path/runtime references are unchanged documentary evidence, and
  ignored `dist/` plus workspace `node_modules/` contain reproducible output only
