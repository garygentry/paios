# Plan M0 — Foundation reset

**Status:** M0.2–M0.6 completed 2026-08-19. M0.7 was subsequently completed by
[`m0-architecture-baselines.md`](./m0-architecture-baselines.md).

## Objective

Safely preserve the rc.6 experimental POC, remove its runtime baggage and
credentials from the active tree, and leave a minimal green monorepo ready for
M1.1 dsh seam-contract work.

## Non-goals

- Do not implement the node runtime or federation protocol.
- Do not decide package reuse before M1.1 identifies required contracts.
- Do not upgrade dsh or provider pins during cleanup.
- Do not destroy uncommitted Finding 08 work.

## Preconditions

1. Read [`../docs/cleanup.md`](../docs/cleanup.md).
2. Inspect `git status`, diffs, untracked files, and existing tags.
3. Confirm the desired checkpoint/tag name with the user before creating it.
4. Rotate the tracked webhook token; never assume removing it from HEAD is
   sufficient.

## Steps

### M0.2 Preserve experimental state

- Review and complete or explicitly label Finding 08.
- Commit outstanding experimental evidence separately from the new foundation
  docs if practical.
- Create an annotated experimental checkpoint tag only after the worktree state
  it is meant to preserve is committed.
- Record the commit and tag in the archive index.

### M0.3 Archive useful evidence

- Create `reference/experiments/dsh-rc6-poc/README.md` summarizing versions,
  tested seams, verdicts, and limitations.
- Move findings and selected charter references with `git mv`.
- Update links mechanically, then inspect them manually.
- Retain configuration snippets only when needed to reproduce a finding.

### M0.4 Remove POC baggage

- Enumerate exact tracked targets before deletion.
- Remove throwaway spikes, scratch workspace, obsolete plans, and fixed resident
  profiles once their evidence is archived.
- Evaluate each existing package against the M1.1 needs; temporarily move
  undecided code under the experiment archive rather than silently blessing it.

### M0.5 Sanitize

- Remove fixed webhook tokens, session IDs, credentials, and user-home paths from
  active configuration.
- Run a tracked-file secrets scan and manually review matches.
- Document runtime configuration through schemas and examples with placeholders.

### M0.6 Clean workspace

- Retain the pnpm/TypeScript/vitest toolchain only if selected for the new
  foundation.
- Establish root lint/typecheck/test/build commands and a minimal CI workflow.
- Add package and test conventions for `@paios/*` compatibility layers.
- Verify a fresh install path without `$DSH_HOME` state.

### M0.7 Baseline decisions

- Completed: ADR-0003 accepted the gateway relay and ADR-0004 selected identity
  and enrollment boundaries.
- ADR-0005 remains deliberately deferred to the M4.1 UI spike.
- M1.1 received an executable seam-contract inventory plan.

## Acceptance

- Canonical documents are internally linked and clearly separated from history.
- No active config contains a real token, session ID, or required personal path.
- Experimental evidence is checkpointed and indexed.
- Obsolete runtime code is absent from the active product tree.
- Root validation is green from a clean environment.
- `HANDOFF.md` points to M1.1 with an exact first action.

## Handoff

Update `ROADMAP.md`, `HANDOFF.md`, and any affected ADR status. Record every
removed or archived path and the validation commands run.
