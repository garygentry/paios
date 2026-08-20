# Handoff — Milestone 1 complete; begin protocol specification

**Last updated:** 2026-08-19

## Current state

Milestone 1 and M1.7 are complete on `codex/foundation`. The node kernel now
proves file-backed process replacement for dynamic coding workloads and the
optional resident, plus completion of already-admitted local work after its
only observer disconnects.

M1.7 is committed as `node: prove restart and offline autonomy`. The branch is
clean and six commits ahead of `origin/codex/foundation` at `c5f79d2`; the
local foundation commits have not been pushed.

The completed history beneath M1.7 is preserved:

- `6260a92` `docs: require milestone session handoffs`
- `08b6f21` `node: add separated resident lifecycle`
- `fd46edd` `node: add dynamic coding preset`
- `175403e` `node: add session lifecycle adapter`
- `02d622f` `node: add explicit workspace catalog`

At M1.7 start, HANDOFF.md reported four local commits at HEAD `08b6f21`, but Git
was clean at `6260a92` and five commits ahead. M1.7 preserved the additional
completed documentation commit and corrected this handoff.

## Proven contract

- A replacement Cordis root over the same temporary file-backed SQLite store
  cold-discovers and explicitly resumes the same M1.4 workload session.
- The complete prior event sequence remains an unchanged prefix, new events
  remain contiguous, and M1.5's workspace-scoped tools and policy are freshly
  composed without transferring runtime objects.
- M1.5 tool counters and resident admitted-turn counters reset on process
  replacement deliberately; durable cross-restart governance remains M7.3.
- Explicit resident `start()` creates with no durable identity and resumes only
  exact `paios.resident-lifecycle.v1` history with no cwd. Incompatible or
  workspace-bound history fails closed without adoption.
- A paused locally admitted workload turn completes, reaches idle, flushes, and
  remains resumable after its only synthetic observer is disposed. No client,
  transport, gateway, UI, or control plane is composed.
- The only completed-package correction is M1.6 resident activation selection
  over the public rc.6 `agents.resume()` seam. M1.3–M1.5, pins, canonical
  requirements, architecture, security, and ADRs did not change.

Full rationale and limits are in
[`Finding M1.7`](./reference/findings/M1.7-restart-and-offline-tests.md).
Executable evidence is
[`tests/restart-offline.test.ts`](./tests/restart-offline.test.ts).

## Immediate next task

Execute M2.1 Protocol specification from [`ROADMAP.md`](./ROADMAP.md).

The first action is to create `plans/m2.1-protocol-specification.md` and define
the smallest versioned, transport-independent schema boundary for node,
workspace, session, command, event, error, and descriptive capability values.
Start from the M1 private/portable boundary and ADR-0003/0004; do not serialize
raw dsh runtime objects or expose stock dsh HTTP.

## Required new session

Milestone 1's gate is complete. Start a fresh Codex session for M2.1 and paste
the following prompt:

```text
Work in /home/gary/workspace/paios on branch codex/foundation.

Begin by reading AGENTS.md and follow its orientation order exactly. Confirm
that HANDOFF.md agrees with the current Git branch, HEAD, upstream branch, and
worktree before making changes. Preserve the completed local Milestone 1
history above origin/codex/foundation at c5f79d2, including:

6260a92 docs: require milestone session handoffs
08b6f21 node: add separated resident lifecycle
fd46edd node: add dynamic coding preset
175403e node: add session lifecycle adapter
02d622f node: add explicit workspace catalog

Also preserve the completed M1.7 commit `node: prove restart and offline
autonomy`; resolve its hash from Git. If these commits have not been pushed,
preserve them and continue locally without rewriting history.

Execute roadmap task M2.1: Protocol specification. The first repository change
must be plans/m2.1-protocol-specification.md. Before implementation, read the
M1.1 seam inventory, M1.2-M1.7 plans/findings/portable contracts and tests,
ADR-0003, ADR-0004, docs/architecture/overview.md, session-model.md,
requirements.md, and security.md. Define the smallest versioned,
transport-independent schemas for node, workspace, session, command, event,
error, and descriptive capability values, with explicit bounds, redaction,
compatibility, and unknown-version behavior.

Use the installed exact-pinned dsh 0.1.0-rc.6 public seams as private API truth,
but keep raw dsh Session, Agent, events, revisions, prompts, tools, runtime
objects, workspace paths, credentials, and provider/model details out of the
wire contract. Never fork, patch, vendor, or deep-import dsh, and do not bump
dependency pins. Preserve node autonomy, local authority, sandboxing, approvals,
and one authoritative node event order. Advertised capabilities remain
descriptive compatibility only and never grant authority.

M2.1 specifies schemas only. Do not add listeners, transport servers, gateway
services, enrollment implementation, certificate issuance, authentication
runtime, remote execution, replay/live-tail implementation, command handlers,
UI, worktrees, scheduler, event bus, delegation, general agent hierarchy,
external or paid models, credentials, $DSH_HOME, or personal runtime state. Do
not expose stock dsh HTTP endpoints. Do not implement M2.2-M2.7 or M7.3 early.

Implement M2.1 in independently verifiable slices with deterministic offline
schema/contract evidence. Update canonical requirements, architecture, or ADRs
only if evidence requires a correction. Before finishing, update the M2.1 plan
with actual results and deviations, record durable evidence under
reference/findings/, update ROADMAP.md and HANDOFF.md, and make M2.2 plus its
first action explicit.

Validate canonical Markdown links; run pnpm typecheck, pnpm build, pnpm test,
and git diff --check; scan active changes for credentials, runtime state,
personal paths, raw repository paths in portable fixtures, sensitive session
payloads, and generated scratch data. Commit completed validated work with an
appropriate conventional prefix and do not rewrite completed history.
```

## Validation

- `pnpm typecheck`: passes for root contracts and all five private packages
- `pnpm build`: passes; ignored `dist/` output is reproducible
- `pnpm test`: 7 files, 49 tests pass
- Canonical/active Markdown links: 42 files, 167 local targets resolve
- `git diff --check`: passes
- Active-change credential/runtime/path/sensitive-data scan: passes; path-like
  matches are temporary fixture variables, the required handoff repository
  path, and documentary exclusions only
