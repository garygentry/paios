# AGENTS.md — working in paios

This is the source of truth for agents and humans working in this repository.
`CLAUDE.md` imports it.

## Orient first

Read in this order before taking action:

1. [`HANDOFF.md`](./HANDOFF.md) — current state and next executable task
2. [`docs/vision.md`](./docs/vision.md) — product intent and principles
3. [`docs/architecture/overview.md`](./docs/architecture/overview.md) — durable boundaries
4. [`ROADMAP.md`](./ROADMAP.md) — milestones and task IDs
5. The active file under [`plans/`](./plans/)
6. Relevant requirements, ADRs, and experimental findings

## Hard rules

1. **Never fork, patch, or vendor dsh internals.** Paios behavior lives in
   `@paios/*` packages over documented dsh services, events, profiles, presets,
   and client-module seams. Compatibility code is explicit and tested.
2. **Pins are deliberate.** Dsh, Cordis, providers, protocol schemas, and client
   dependencies are pinned or constrained intentionally. Upgrades are roadmap
   tasks with compatibility and vertical integration evidence.
3. **Node autonomy is architectural.** Node sessions and admitted local work may
   not depend on the UI/control plane remaining online.
4. **Local authority stays local.** Do not centralize node credentials, canonical
   session logs, repositories, or unrestricted execution for convenience.
5. **Security stays on.** Sandbox and approval mechanisms remain active. Add
   policy layers for network, credentials, side effects, and delegation rather
   than weakening local enforcement.
6. **No unauthenticated network exposure.** Stock dsh web endpoints stay on
   loopback unless protected by a deliberately designed authenticated transport.
7. **Mobile is an acceptance target.** Any user-visible workflow must define and
   test narrow-screen, reconnect, suspension, and device-handoff behavior.
8. **One source of truth per datum.** Control-plane and UI projections are
   rebuildable from the node or knowledge service that owns the data.
9. **Keep the system small.** Do not introduce a general event bus, cluster
   scheduler, replicated log, vector platform, or new agent hierarchy without a
   measured milestone requirement and ADR.
10. **Evidence completes work.** A spike is complete only when its finding
    changes a contract, ADR, or implementation plan. A task is complete only
    when its roadmap acceptance behavior is demonstrated.
11. **Keep `HANDOFF.md` current.** Update it whenever state meaningfully changes
    and before ending a work session.
12. **Protect experimental history during M0.** The existing dirty Finding 08
    state must be preserved before archival or deletion. Rotate exposed tokens;
    deleting a tracked secret does not undo exposure.
13. **Start fresh after milestone completion.** When a roadmap milestone gate is
    completed, recommend that the user continue in a new session and print a
    self-contained, paste-ready prompt for that session. Preserve the same
    prompt in `HANDOFF.md` so the recommendation survives context loss.

## Repository layout

| Path | Purpose |
|---|---|
| `docs/` | Canonical vision, architecture, requirements, security, MVP, ADRs, execution |
| `ROADMAP.md` | Stable milestone/task IDs and exit gates |
| `plans/` | One executable plan per active roadmap task |
| `reference/findings/` | Future implementation findings keyed by roadmap task |
| `reference/experiments/` | Archived POC documentary evidence; runnable code lives at its tag |
| `packages/` | Product `@paios/*` packages after their contracts are selected |

## Execution conventions

- Follow [`docs/execution.md`](./docs/execution.md).
- Work on one roadmap task or one independently verifiable slice per session.
- Add or update its `plans/<task-id>-<slug>.md` before non-trivial implementation.
- Record durable architecture decisions in `docs/decisions/`; append history
  through supersession rather than rewriting it.
- Record implementation evidence under `reference/findings/` once M0 creates it.
- Preserve unrelated and pre-existing worktree changes.

## Toolchain

The experimental repo currently uses pnpm 11.7.0, Node `^22.19 || >=24`, ESM,
strict TypeScript, and vitest. M0.6 must deliberately confirm or revise this
toolchain for the clean foundation. Until then, do not bump it as a side effect.

The local dsh source checkout at `~/workspace/deepseek-harness` is read-only
reference. The installed pinned package is the API truth when versions differ.

## Commits

Use conventional area prefixes such as `docs:`, `foundation:`, `node:`,
`protocol:`, `control:`, `ui:`, `knowledge:`, `security:`, and `reference:`.
Never commit credentials, `$DSH_HOME`, session logs, runtime state, or scratch
workspaces.
