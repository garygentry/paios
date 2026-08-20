# Handoff — paios foundation reset

**Last updated:** 2026-08-19

## Current objective

Turn the experimental dsh resident POC into a clean implementation foundation
for a distributed, mobile-first Personal AI OS.

The canonical direction is now documented under [`docs/`](./docs/). Existing
packages, profiles, spikes, charter material, and findings remain experimental
evidence until Milestone 0 archives or removes them deliberately.

## Agreed product direction

- Autonomous dsh-based nodes run on multiple homelab hosts.
- Each node owns local execution, context, credentials, policy, and durable
  sessions; it does not depend on a central UI for liveness.
- Dynamic workload agents serve session-oriented coding and other work. An
  optional bounded resident provides always-on host-local awareness.
- A thin control plane provides discovery, routing, projections, coordination,
  and mobile notifications without owning canonical node session logs.
- Purpose-built coding, knowledge, research, and operations UIs compose over a
  common node/session platform.
- Mobile is a primary interface. Active sessions survive UI suspension and move
  seamlessly between phone and desktop through replay plus live event streams.
- Local and shared knowledge coexist: shared context discovers and coordinates;
  local agents provide fresh or privileged node detail.
- Authority is least-privilege, destination-enforced, separately scoped by
  capability, and elevated only through expiring audited grants.

## New canonical documents

1. [`docs/vision.md`](./docs/vision.md)
2. [`docs/architecture/overview.md`](./docs/architecture/overview.md)
3. [`docs/architecture/session-model.md`](./docs/architecture/session-model.md)
4. [`docs/architecture/mobile-ui.md`](./docs/architecture/mobile-ui.md)
5. [`docs/architecture/knowledge.md`](./docs/architecture/knowledge.md)
6. [`docs/security.md`](./docs/security.md)
7. [`docs/requirements.md`](./docs/requirements.md)
8. [`docs/mvp.md`](./docs/mvp.md)
9. [`ROADMAP.md`](./ROADMAP.md)
10. [`docs/execution.md`](./docs/execution.md)

## Current repository state

- The old POC is still present and has **not** been deleted or moved.
- Before the foundation docs were added, the worktree already contained a
  modified `specs/charter/references.md` and untracked
  `specs/findings/08-upgrade-drill.md`. They belong to the experimental work and
  must be preserved before cleanup.
- An existing tag, `experiment/daily-driver-v1`, predates this reset. Do not
  assume it includes the uncommitted upgrade finding.
- `profiles/resident.yml` contains a literal webhook token from the POC. Treat it
  as exposed: rotate it and remove it from active tracked configuration during
  M0.5.
- No tag, commit, file move, deletion, install, or runtime mutation was performed
  while creating the new foundation documents.

## Immediate next action

Execute [`plans/m0-foundation-reset.md`](./plans/m0-foundation-reset.md), starting
with **M0.2 Preserve experimental state**:

1. Inspect the existing references diff and Finding 08.
2. Decide whether Finding 08 is complete and should be committed as experimental
   evidence.
3. Agree on the experimental checkpoint commit/tag boundary.
4. Only then archive and remove POC baggage according to
   [`docs/cleanup.md`](./docs/cleanup.md).

The first unresolved architecture decision is
[`ADR-0003`](./docs/decisions/0003-ui-node-transport.md): a thin central relay is
proposed, while nodes retain independently usable authenticated APIs.

## Rules for the next session

- Read `AGENTS.md`, this file, the M0 plan, and the cleanup plan before acting.
- Preserve the dirty experimental state; do not overwrite it with foundation
  work.
- Enumerate exact cleanup targets and keep archival/removal in isolated commits.
- Update this handoff before ending.
