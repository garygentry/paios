# Handoff — M5.2 COMPLETE (worktree lifecycle); M5.3 next (coding tool policy)

**Last updated:** 2026-08-21

## Current state

**Milestone 5 (remote coding vertical slice) is in progress on `codex/foundation`.**
M5.1 (coding workspace plugin) and M5.2 (worktree lifecycle) are **done**. Milestones
0–4 remain complete (the M4 gate is met: the same active remote session is controllable
on mobile and desktop, including reconnect and an approval, as a tested accessibility/
mobile contract).

M5.2 delivered the **worktree lifecycle** — isolated per-task Git worktrees with
collision rules and cleanup — as a **pure, deterministic, offline, node-owned contract**
in the M1.x/M4.x discipline, as a **new package** `@paios/worktree-lifecycle` (rule 9
justified). No real git process, filesystem, socket, timer, or clock; no real path; no
dsh dependency, no protocol event, no toolchain bump.

**M5.2 does NOT complete the Milestone 5 gate, so AGENTS.md rule 13 does not apply.**
The next task is **M5.3 — Coding tool policy**. The paste-ready M5.3 prompt is at the
bottom of this file; continuing in the same or a new session is fine.

## What M5.2 built

The worktree is an *ephemeral, per-task, isolated* checkout — a datum/boundary neither
the immutable `@paios/workspace-catalog` (M1.3, configured repo roots) nor the
dsh-runtime-coupled `@paios/session-lifecycle` (M1.4, dsh `AgentHandle`s) models — so
M5.2 is its own pure package following the M3/M4 pure-package precedent. It is
**path-free**: identity is derived from `(workspaceId, taskId)` and the node maps ids →
real path/branch **locally**, never relaying them (rules 4, 8). Worktree identity,
creation, and cleanup are **node-owned authority** that runs with no control plane/UI
present (rule 3).

- **`src/identity.ts`** — `deriveWorktreeId` / `deriveBranchId` / `derivePathId` (pure,
  length-prefixed FNV-1a → opaque, path-independent, domain-separated, collision-safe;
  no crypto/`Math.random`), so the **same task always maps to the same worktree**
  (idempotent create, deterministic recovery) and **distinct tasks map to distinct
  worktrees** (isolation). Shared `ID`-form token + `UTC_RFC3339` instant validators.
- **`src/registry.ts`** — the node-owned `WorktreeRecord` (strict `zod`, keyed by a
  per-worktree monotonic `seq`, `superRefine` fail-closes `identity-mismatch`) and
  `foldWorktreeRegistry` → frozen `WorktreeRegistry`: **order-independent** (grouped by
  worktree, applied in `seq` order) and **fail-closed** (`invalid-record` /
  `identity-mismatch` / `seq-gap` / `illegal-transition` / `too-many-records` /
  `too-many-worktrees`). `applyRecord` / `summarize` are shared with the manager so both
  agree exactly. The redaction-safe `WorktreeSummary` carries only opaque ids, the state,
  a `generation` epoch, the source `seq`, and first/last instants — no path/branch/git.
- **`src/manager.ts`** — `WorktreeManager`, the authority driving the state machine
  `planned → active → releasing → removed` (+ `failed`): `request` is **idempotent by
  identity** (active ⇒ `reuse` plan/no git, planned ⇒ re-drive the create plan/no new
  record, terminal ⇒ fresh epoch with `generation` bumped under the stable id,
  mid-teardown ⇒ `releasing-conflict`); `activate` / `release` / `remove` / `fail` drive
  cleanup with fail-closed `unknown-worktree` / `illegal-transition` / `invalid-input`;
  `WorktreePlan` (create/remove/reuse) carries only opaque ids and grants nothing; and
  `records` / `registry` / `WorktreeManager.fromRecords` make the state **rebuildable
  from node records after any loss** (`registry` is always byte-identical to
  `foldWorktreeRegistry(records)`).

## Artifacts changed

- **New package** (rule 9 justified): `packages/worktree-lifecycle/` (`package.json`,
  `tsconfig.json`, `src/identity.ts`, `src/registry.ts`, `src/manager.ts`, `src/index.ts`).
- **Tests:** `tests/worktree-lifecycle.test.ts` (25, offline).
- **Docs:** `reference/findings/M5.2-worktree-lifecycle.md`;
  `plans/m5.2-worktree-lifecycle.md`; `plans/README.md`; `packages/README.md` (new
  package); `ROADMAP.md` (M5.2 → done); this handoff.
- **Lockfile:** `pnpm-lock.yaml` gains only the new workspace importer (no new external
  dependency; `zod`/`typescript`/`@types/node` already present).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M3.6, M4.1–M4.8 (through `6ae9771`), the M4.8 handoff
note (`219f20f`), M5.1 (`973c1df`), the M5.1 handoff note (`f8a6121`), and M5.2
(`ec4163a`).

## Validation

- `pnpm test`: **29 files / 346 tests pass** (M5.1 baseline 28 / 321; +1 file / +25
  tests, all in `worktree-lifecycle`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, path,
  runtime state, socket, or timer; the package holds no dsh, network, DOM, git, or
  filesystem surface. The no-leak test asserts no path, branch name, git command string,
  message/error body, credential, fingerprint, address, or requestId — only opaque ids,
  enums, seqs, instants, and bounded reason codes.

## Next task (paste-ready prompt for M5.3)

```
Continue the paios roadmap on branch codex/foundation. Milestone 5 (remote coding
vertical slice) is in progress: M5.1 (coding workspace plugin) and M5.2 (worktree
lifecycle) are DONE. M5.2 shipped @paios/worktree-lifecycle — a pure, node-owned,
path-free contract for isolated per-task Git worktrees: deterministic identity from
(workspaceId, taskId) (src/identity.ts), a node-owned WorktreeRecord + rebuildable
foldWorktreeRegistry (src/registry.ts), and WorktreeManager driving planned → active →
releasing → removed (+ failed) with idempotent-by-identity request, collision rules, and
cleanup, emitting redaction-safe WorktreePlan intents (create/remove/reuse) the node
executes locally (src/manager.ts). It holds no execution authority. Do the NEXT task:
M5.3 — Coding tool policy.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M5.3 governs which coding tools are allowed and how
   commit/push/PR is separately gated, so rule 5 (security/sandbox stays ON — add policy
   layers, never weaken local enforcement), rule 4 (local authority stays local — the
   node decides and enforces tool policy; nothing is centralized), rule 3 (node autonomy
   — policy holds with the control plane/UI offline), rule 8 (one source of truth — any
   UI projection of policy is rebuildable), and rule 9 (prefer folding over a new package)
   all govern.
2. HANDOFF.md — current state; M5.1 + M5.2 done, M5.3 next.
3. ROADMAP.md — the M5.3 row ("Inspect/edit/test allowed; commit/push/PR separately
   gated") and the Milestone 5 Gate. Read the rest of the M5 table (M5.4 structured
   activity, M5.5 mobile-to-desktop scenario, M5.6 failure recovery) so M5.3's contracts
   leave room for them.
4. docs/security.md (the tiered-operation / approval model), docs/mvp.md (the coding
   scenario), docs/vision.md, docs/architecture/overview.md, and the relevant ADRs.
   Findings M1.5 (the dynamic coding preset — workspace-scoped filesystem/shell/git/
   budget policy, the enforcement seam M5.3 builds the tool tiers on), M2.6 (capability
   enforcement — operation/tier mapping, approval freshness, node-self-signed grants,
   audit-safe denials), and M5.2 (the WorktreePlan intents that are the natural
   commit/push/PR gate points).
5. The seams M5.3 builds on: the M1.5 @paios/dynamic-coding-preset (workspace-scoped
   tool/sandbox/approval/budget policy, independently enforced), the M2.6
   @paios/capability enforcement (tiered operations gated by fresh node-owned approvals),
   and the M5.2 @paios/worktree-lifecycle (the worktree the tools act inside; its
   create/remove plans are where git-authority gating lands). Decide the coding tool
   policy as DETERMINISTIC, OFFLINE contracts in the M1.x/M2.6/M5.2 discipline — inspect/
   edit/test allowed within the worktree; commit/push/PR gated as a distinct, approval-
   bearing tier — WITHOUT a real git process, filesystem mutation, tool execution,
   socket, timer, or toolchain bump, and WITHOUT weakening any existing local enforcement
   (rule 5). Prefer folding into the node-side packages (dynamic-coding-preset /
   capability / worktree-lifecycle) over a new package (rule 9); add a package only if a
   genuinely new datum/boundary justifies it, with the rationale recorded.

FIRST ACTION: create plans/m5.3-coding-tool-policy.md following plans/README.md's template
and the M1.x/M5.2 plan style. Decide the tool-policy contracts (the tool taxonomy and its
tiers — inspect/edit/test as node-authorized within the worktree vs commit/push/PR as a
separately gated tier bearing a fresh approval; how the tier maps onto the M2.6
operation/approval model and the M1.5 preset enforcement; how a git-authority operation
binds to a specific M5.2 worktree/plan), where each lands (folding into
dynamic-coding-preset / capability / worktree-lifecycle vs a bounded view-model — prefer
no new package), and the deterministic offline acceptance (allowed-vs-gated contracts,
fail-closed + rebuildable + node-autonomous, no real git/filesystem/tool/socket/timer).

NON-GOALS (do not implement): a real git process, filesystem mutation, or tool execution;
live command execution; structured tool output (M5.4); the mobile-to-desktop scenario
(M5.5); failure recovery (M5.6); remote execution, delegation, a scheduler, or an event
bus; any file content, secret, or credential in a projection; stock dsh HTTP exposure;
forking/patching/vendoring dsh; weakening the sandbox or approval mechanisms; a toolchain
bump. Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 3, 5, 8, 10, 11): write
reference/findings/M5.3-coding-tool-policy.md; update ROADMAP.md (M5.3 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 29 files / 346 tests), link checks, git diff
--check, and the active-change credential/private-key/runtime/path scan. Commit with a
conventional prefix (node:/security:/docs:). M5.3 does NOT complete the Milestone 5 gate,
so rule 13 does not apply yet — keep working through M5 tasks per the roadmap. DO NOT
rewrite existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M5.2 commits
are the only unpushed commits above it.

Work only on M5.3 this session.
```
