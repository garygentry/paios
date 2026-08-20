# Multi-session execution protocol

This document lets coding agents advance paios across many sessions without
losing architectural intent or turning the roadmap into an unbounded prompt.

## Start of every session

Read, in order:

1. [`../AGENTS.md`](../AGENTS.md)
2. [`../HANDOFF.md`](../HANDOFF.md)
3. The active task in [`../ROADMAP.md`](../ROADMAP.md)
4. The architecture/requirement documents linked by that task
5. Relevant ADRs and experimental findings

Then inspect the worktree and verify that the handoff agrees with Git state.
Do not overwrite unrelated or uncommitted work.

## Unit of execution

One session should target one roadmap task or one independently verifiable
slice of it. Before implementation, write or update `plans/<task-id>-<slug>.md`
with:

- Objective and non-goals
- Dependencies and relevant contracts
- Files/packages expected to change
- Test and acceptance strategy
- Security/mobile implications
- Unknowns requiring a spike or ADR
- Completion checklist

Use spikes only to resolve a named uncertainty. A spike is complete when its
finding changes an ADR, contract, or implementation plan.

## Definition of done

A task is done only when:

- The deliverable exists and acceptance behavior is demonstrated.
- Tests are proportional to the risk and run from a documented command.
- Mobile behavior is covered for any user-visible workflow.
- Security and failure behavior are explicit.
- Public contracts and decisions are documented.
- `ROADMAP.md` task status and `HANDOFF.md` are current.
- No credentials, runtime state, or scratch output are added.

## Evidence

Store lasting implementation evidence under `reference/findings/` using the
roadmap task ID. Include what was tried, observed behavior, dead ends, version
pins, and architectural implications. Avoid duplicating source documentation;
record the paios-specific conclusion.

## Decision discipline

Create an ADR when a decision changes a durable boundary, protocol, data owner,
security posture, dependency, or product contract. Do not create ADRs for local
implementation details that are easy to reverse.

ADRs move through `proposed`, `accepted`, `superseded`, or `rejected`. A later
decision supersedes an earlier one; history is not rewritten.

## End of every session

Update [`../HANDOFF.md`](../HANDOFF.md) with:

- What changed
- Evidence and validation results
- Decisions made or still open
- Exact next task and first action
- Operational state that the next agent must know

If a task is incomplete, leave its plan accurate enough that another session
can continue without reconstructing intent from terminal history.

When the completed task closes a roadmap milestone gate, explicitly recommend
starting a new session. Print a self-contained prompt the user can paste into
that session, and preserve the same prompt in `HANDOFF.md`. The prompt must name
the repository and branch, identify the next roadmap task and first action,
require the standard orientation/Git-state check, preserve relevant completed
history, restate task-specific hard boundaries, and require validation plus an
updated handoff. Do not rely on the closing conversation for essential context.
