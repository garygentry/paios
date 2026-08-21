# Handoff — M5.1 COMPLETE (coding workspace plugin); M5.2 next (worktree lifecycle)

**Last updated:** 2026-08-21

## Current state

**Milestone 5 (remote coding vertical slice) is in progress on `codex/foundation`.**
M5.1 (coding workspace plugin) is **done**. Milestones 0–4 remain complete (the M4
gate is met: the same active remote session is controllable on mobile and desktop,
including reconnect and an approval, as a tested accessibility/mobile contract).

M5.1 delivered the coding workspace surface — repo/session selection, conversation,
files/context, diff, and test status — as **pure, deterministic, offline view-models**
in the M4.3–M4.8 discipline, with **no new package** (rule 9), no new protocol event,
no dsh dependency, and no toolchain bump.

**M5.1 does NOT complete the Milestone 5 gate, so AGENTS.md rule 13 does not apply.**
The next task is **M5.2 — Worktree lifecycle**. The paste-ready M5.2 prompt is at the
bottom of this file; continuing in the same or a new session is fine.

## What M5.1 built

Because M2.1 has no diff/file/test event (inventing one is M5.4/protocol work), the
working set, diff, and test status are modeled as **node-owned source snapshots**
projected into bounded, redaction-safe view-models (the M3.2 `projectSessionEntry`
pattern), tested offline against fixtures. It is a projection consumer holding **no
execution authority**: the node owns repos/sessions/working-set/diffs/tests; the UI
projects and plans, and any dispatch flows through the embedded `conversation.controls`
(the M4.2 `planCommand` seam).

- **`@paios/ui-runtime` `src/coding.ts`** — `projectWorkspaceContext` /
  `projectDiffSummary` / `projectTestStatus` → frozen `WorkspaceContext` /
  `DiffSummary` / `TestStatus` (strict `zod`, fail-closed `invalid-source`,
  single-source: same snapshot ⇒ byte-identical projection). Redaction is strict —
  paths as **opaque, path-independent `pathId`s** (the node keeps the path map local,
  like `LocalWorkspaceRecord`), diffs as change-kind enums + line **counts** (no hunk/
  patch/content field exists), tests as a status enum + outcome **counts** (no name/
  message/output field exists). Added the optional `workspaces?: WorkspaceCatalogView`
  and `coding?: CodingContextView` seams on `UiRuntimeViews` (absent ⇒ empty selection /
  absent panels), and `projectRepoSelection` (advertised coding repos with M3.1
  `reachabilityOf` + coding sessions with M3.2 `routabilityOf`, order-independent).
- **`@paios/conversation` `src/coding.ts`** — `projectCodingWorkspace(views, caller,
  target, viewport, options)` composes the selection + the M4.3 `ConversationView` + the
  three panels at a viewport. Panels appear only for a **known, selected** session and
  only when the node projected them; a snapshot naming a different session/node is
  **dropped**. Responsive placement reuses the M4.3 concession chain: the panels occupy
  the `details` region — a `sheet` at phone/tablet, a `panel` at desktop — and the
  conversation stays primary at every width (rule 7). Fail-closed `invalid-query` /
  `invalid-viewport`; notices for `no-selection` / `unknown-session` / `no-caller`.

## Artifacts changed

- **Additions** (no new package, rule 9): `packages/ui-runtime/src/coding.ts`,
  `packages/conversation/src/coding.ts`.
- **Edits**: `@paios/ui-runtime` `views.ts` (two optional seams), `caller.ts`
  (`'invalid-source'` code), `index.ts`; `@paios/conversation` `index.ts`.
- **Tests**: `tests/coding-workspace.test.ts` (21, offline).
- **Docs**: `reference/findings/M5.1-coding-workspace-plugin.md`;
  `plans/m5.1-coding-workspace-plugin.md`; `plans/README.md`; `ROADMAP.md` (M5.1 → done);
  this handoff. `packages/README.md` unchanged (no new package).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M3.6, M4.1–M4.8 (through `6ae9771`), the M4.8 handoff
note (`219f20f`), and now M5.1 (`973c1df`). M5.1 adds two modules + one test file; no dsh
dependency, no toolchain bump, no lockfile change.

## Validation

- `pnpm test`: **28 files / 321 tests pass** (M4.8 baseline 27 / 300; +1 file / +21 tests,
  all in `coding-workspace`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, portable
  path, runtime state, socket, or timer; the additions hold no dsh dependency and no
  network/DOM/git/test-runner surface. The coding projections carry only ids, enums,
  counts, opaque `pathId`s, and timestamps; the no-leak test asserts no message/error
  body, credential, fingerprint, address, `requestId`, raw path, diff hunk, test output,
  or `approvalId`.

## Next task (paste-ready prompt for M5.2)

```
Continue the paios roadmap on branch codex/foundation. Milestone 5 (remote coding
vertical slice) is in progress: M5.1 (coding workspace plugin) is DONE — the coding
workspace surface (repo/session selection, conversation, files/context, diff, test
status) exists as pure offline view-models in @paios/ui-runtime (src/coding.ts: the
node-owned snapshot projections projectWorkspaceContext/projectDiffSummary/
projectTestStatus, the optional workspaces?/coding? seams on UiRuntimeViews, and
projectRepoSelection) and @paios/conversation (src/coding.ts: projectCodingWorkspace),
holding no execution authority. Do the NEXT task: M5.2 — Worktree lifecycle.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M5.2 governs isolated task worktrees, so rule 3 (node
   autonomy — worktree lifecycle is node-owned and must survive UI/control-plane loss),
   rule 4 (local authority stays local — worktrees, their paths, and cleanup are
   node-local; nothing is centralized), rule 5 (security/sandbox stays on), rule 8 (one
   source of truth — the node owns worktree state; any UI projection is rebuildable),
   and rule 9 (prefer NO new package) all govern.
2. HANDOFF.md — current state; M5.1 done, M5.2 next.
3. ROADMAP.md — the M5.2 row ("Isolated task worktrees with cleanup and collision
   rules") and the Milestone 5 Gate. Read the whole M5 table (M5.3 tool policy, M5.4
   structured activity, M5.5 mobile-to-desktop scenario, M5.6 failure recovery) so
   M5.2's contracts leave room for them.
4. docs/mvp.md (the coding scenario), docs/vision.md, docs/architecture/overview.md,
   docs/security.md, and the relevant ADRs. Findings M1.3–M1.7 (the node-side workspace
   catalog, session lifecycle adapter, dynamic coding preset, and restart/offline
   tests — the seams a worktree lifecycle builds on) and M5.1 (the coding read
   contracts and the optional coding seam the worktree state may later feed).
5. The seams M5.2 builds on: the M1.3 @paios/workspace-catalog (strict explicit Git
   roots, stable path-independent IDs, local-only LocalWorkspaceRecord that is never
   relayed), the M1.4 session-lifecycle adapter (owned create/dispose/resume,
   conflicts, deterministic recovery), the M1.5 dynamic coding preset (workspace-scoped
   filesystem/shell/git policy), and the M5.1 coding read contracts. Decide the
   worktree lifecycle as DETERMINISTIC, OFFLINE contracts in the M1.x/M4.x discipline —
   isolated per-task worktrees with cleanup and collision rules — WITHOUT a real git
   process, filesystem mutation, socket, timer, or toolchain bump, and WITHOUT inventing
   execution authority in the UI (worktree creation/cleanup is node-owned). Prefer
   folding into the node-side packages over a new package (rule 9); add a package only
   if a genuinely new datum/boundary justifies it, with the rationale recorded.

FIRST ACTION: create plans/m5.2-worktree-lifecycle.md following plans/README.md's
template and the M1.x/M5.1 plan style. Decide the worktree contracts (a stable,
path-independent worktree identity per task; collision rules when two tasks target one
repo; cleanup on dispose/failure; how worktree state stays node-owned and rebuildable),
where each lands (a node-side @paios/* addition vs a bounded view-model — prefer no new
package), and the deterministic offline acceptance (creation/collision/cleanup contracts,
rebuildable + fail-closed + node-autonomous, no real git/filesystem/socket/timer).

NON-GOALS (do not implement): a real git process or filesystem mutation; live command
execution; commit/push/PR gating (M5.3); structured tool output (M5.4); remote execution,
delegation, a scheduler, or an event bus; any file content, secret, or credential in a
projection; stock dsh HTTP exposure; forking/patching/vendoring dsh; a toolchain bump.
Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 3, 8, 10, 11): write
reference/findings/M5.2-worktree-lifecycle.md; update ROADMAP.md (M5.2 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 28 files / 321 tests), link checks, git diff
--check, and the active-change credential/private-key/runtime/path scan. Commit with a
conventional prefix (node:/docs:). M5.2 does NOT complete the Milestone 5 gate, so rule
13 does not apply yet — keep working through M5 tasks per the roadmap. DO NOT rewrite
existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M5.1 commits are the
only unpushed commits above it.

Work only on M5.2 this session.
```
