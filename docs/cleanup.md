# Experimental POC archival and cleanup

**Status:** executed 2026-08-19. Runnable snapshot:
`experiment/dsh-rc6-poc-final` (`3f40802`). Documentary archive:
[`../reference/experiments/dsh-rc6-poc/`](../reference/experiments/dsh-rc6-poc/).

The existing repository proves useful dsh seams but contains POC-specific code,
plans, host paths, session IDs, scratch files, and at least one tracked webhook
token. Cleanup must preserve evidence without treating experiments as the new
product foundation.

## Safety rules

- Commit or otherwise preserve all current work before moving or deleting it.
- Do not tag a dirty worktree and assume uncommitted findings are preserved.
- Rotate the webhook token before removing it from Git; deletion does not make a
  committed secret private.
- Use Git moves for retained evidence so history remains traceable.
- Inspect every deletion target and keep cleanup changes isolated in their own
  commit.

## Proposed archive

Create `reference/experiments/dsh-rc6-poc/` containing:

- The findings currently under `specs/findings/`
- The useful charter architecture notes and upstream reference index
- A concise POC index mapping old paths, dsh version, conclusions, and known
  invalid assumptions
- Selected configuration examples only when they demonstrate a seam not already
  captured in a finding

Create `reference/findings/` for new roadmap-task findings. Old findings keep
their original numbering and experimental label; new findings use task IDs.

## Proposed removals after archive verification

- `spikes/` throwaway implementations
- `web-site-workspace/` scratch and trigger artifacts
- Obsolete Phase 2–4 execution plans
- POC provisioning instructions tied to `~/.dsh`, fixed host paths, or session IDs
- Experimental profiles containing fixed credentials or runtime identity
- POC packages that are not deliberately selected for adaptation into
  `@paios/node-*`

Whether `triggers`, `resident`, or `budget` code is reused should be decided per
Milestone 1 contract. Preserve their findings regardless; do not carry packages
forward merely because they work.

## Original worktree caveat

At the time this plan was created, the worktree contained:

- Modified `specs/charter/references.md`
- Untracked `specs/findings/08-upgrade-drill.md`

Milestone M0.2 preserved both in the final experimental commit before any
foundation files were committed.

## Cleanup acceptance checklist

- [ ] Experimental checkpoint commit and tag identify the exact preserved tree.
- [ ] No credential-like literal remains in tracked files.
- [ ] Every retained finding is reachable from an archive index.
- [ ] Canonical docs contain no links to removed paths.
- [ ] Root install and validation run without POC profiles or scratch state.
- [ ] `rg` finds no fixed session IDs, webhook tokens, or required user-home paths
      outside explicitly labeled historical evidence.
- [ ] A fresh agent reaches the first implementation task from `HANDOFF.md`.
