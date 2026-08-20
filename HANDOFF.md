# Handoff — M1.6 complete; begin restart and offline tests

**Last updated:** 2026-08-19

## Current state

M1.6 is complete on `codex/foundation`. The private
[`@paios/resident-lifecycle`](./packages/resident-lifecycle/) provides one
disabled-by-default, explicitly activated resident over the exact-pinned dsh
rc.6 public factory and handle seams.

M1.6 is committed as `08b6f21` (`node: add separated resident lifecycle`).
The branch is clean and four commits ahead of `origin/codex/foundation`
(`c5f79d2`); the local commits have not been pushed.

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

## Suggested next-session prompt

Start a new Codex session and paste the following prompt:

```text
Work in /home/gary/workspace/paios on branch codex/foundation.

Begin by reading AGENTS.md and follow its orientation order exactly. Confirm
that HANDOFF.md agrees with the current Git branch, HEAD, upstream branch, and
worktree before making changes.

Preserve these completed commits and do not rewrite their history:

08b6f21 node: add separated resident lifecycle
fd46edd node: add dynamic coding preset
175403e node: add session lifecycle adapter
02d622f node: add explicit workspace catalog

They are local commits above origin/codex/foundation at c5f79d2. If they have
not been pushed, preserve them and continue locally.

Execute roadmap task M1.7: Restart and offline tests.

The first repository change must be
plans/m1.7-restart-and-offline-tests.md. Before implementation, define the
smallest deterministic process-restart matrix covering M1.4/M1.5 workload
resumption, M1.6 resident restart policy, and already-admitted local work during
complete client loss. Read the M1.4, M1.5, and M1.6 plans, findings,
implementations, tests, and HANDOFF.md dependencies before implementation.

Use the installed exact-pinned dsh 0.1.0-rc.6 public seams as API truth. Never
fork, patch, vendor, or deep-import dsh internals, and do not bump dependency
pins. Preserve node autonomy, local authority, sandboxing, and approvals. Raw
repository paths and dsh runtime data remain node-local; advertised
capabilities remain descriptive compatibility only.

Do not add transport, listeners, gateway services, enrollment, authentication,
remote grants or commands, protocol replay, UI, worktrees, a scheduler, event
bus, delegation, general agent hierarchy, external or paid models, credentials,
$DSH_HOME, or personal runtime state. Do not expose stock dsh HTTP endpoints.
Do not implement durable M7.3 resource governance as part of M1.7.

Do not modify completed M1.3-M1.6 packages for convenience. Change one only if
executable evidence proves a missing contract; document and minimize any
correction. Implement M1.7 in independently verifiable slices with
deterministic offline evidence.

Before finishing, update the M1.7 plan with actual results and deviations,
record durable evidence under reference/findings/, update ROADMAP.md and
HANDOFF.md, and make the next task and first action explicit. Update canonical
requirements, architecture, or ADRs only when evidence requires a correction.

Validate canonical Markdown links; run pnpm typecheck, pnpm build, pnpm test,
and git diff --check; scan active changes for credentials, runtime state,
personal paths, raw repository paths in portable fixtures, sensitive session
payloads, and generated scratch data. Commit completed and validated work with
an appropriate conventional prefix. If M1.7 completes the Milestone 1 gate,
recommend starting a new session and print and preserve a paste-ready prompt
for M2.1 as required by AGENTS.md.
```

## Validation

- `pnpm typecheck`: passes for root contracts and all five private packages
- `pnpm build`: passes; ignored `dist/` output is reproducible
- `pnpm test`: 6 files, 45 tests pass
- Canonical/active Markdown links: 40 files, 140 local targets resolve
- `git diff --check`: passes
- Active-change credential/runtime/path/sensitive-data scan: passes; archived
  experimental path/runtime references are unchanged documentary evidence, and
  ignored `dist/` plus workspace `node_modules/` contain reproducible output only
