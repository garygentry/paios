# Handoff — clean paios foundation

**Last updated:** 2026-08-19

## Current state

The experimental dsh rc.6 resident POC has been closed out and the repository is
now a clean foundation for the distributed, mobile-first paios architecture.

- Final legacy commit: `3f40802`
- Annotated legacy tag: `experiment/dsh-rc6-poc-final`
- Foundation branch: `codex/foundation`
- Canonical foundation commit: `4ed6f5c`
- POC archive/clean-scaffold commit: `65e09c2`
- Documentary POC archive:
  [`reference/experiments/dsh-rc6-poc/`](./reference/experiments/dsh-rc6-poc/)

The tag contains the complete original packages, profiles, spikes, plans,
workspace fixture, and findings through Finding 08. The active tree contains no
POC runtime packages, resident profile, spike implementation, or scratch
workspace.

Untracked/ignored compiled package residue and POC scratch files were moved to
`/tmp/paios-legacy-residual.FXEtJS` during cleanup. They are not required; the
tag is the durable recovery path.

## Canonical direction

- Autonomous dsh-based nodes own local execution, context, credentials, policy,
  and durable sessions.
- Dynamic workload agents serve session-oriented work; an optional bounded
  resident provides continuous host-local awareness.
- A thin control plane provides discovery, routing, projections, coordination,
  and mobile notifications without owning canonical node logs.
- Purpose-built coding, knowledge, research, and operations UIs compose over one
  node/session platform.
- Mobile is primary: durable replay, live tail, idempotent control commands, and
  seamless device handoff are protocol requirements.
- Local and shared knowledge coexist with explicit publication and provenance.
- Destination nodes enforce least-privilege, expiring, audited authority.

## Validation

- `pnpm typecheck` — passes
- `pnpm build` — passes; no product packages yet
- `pnpm test` — passes with no tests, by design at the empty foundation boundary
- Canonical Markdown local-link check — 25 files, all links resolve
- Active-tree credential/fixed-session/path scan — no matches
- `git diff --check` — passes

## Immediate next task

Execute [`plans/m0-architecture-baselines.md`](./plans/m0-architecture-baselines.md)
to complete M0.7:

1. Resolve [`ADR-0003`](./docs/decisions/0003-ui-node-transport.md), grounding the
   fleet/mobile transport decision in current dsh client and host seams.
2. Create ADR-0004 for identity, enrollment, authentication, rotation, and
   revocation.
3. Produce the bounded M1.1 dsh seam-contract plan.

Do not implement the node or UI in that session. Its job is to lock the two
boundaries that every implementation package will depend on.

## Start-of-session reading order

1. [`AGENTS.md`](./AGENTS.md)
2. This file
3. [`docs/vision.md`](./docs/vision.md)
4. [`docs/architecture/overview.md`](./docs/architecture/overview.md)
5. [`docs/architecture/mobile-ui.md`](./docs/architecture/mobile-ui.md)
6. [`docs/security.md`](./docs/security.md)
7. [`plans/m0-architecture-baselines.md`](./plans/m0-architecture-baselines.md)

Update this handoff before ending the next session.
