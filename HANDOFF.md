# Handoff — M7.5 COMPLETE (upgrade drill); MILESTONE 7 underway; M7.6 next

**Last updated:** 2026-08-21

## Current state

**Milestone 7 (pilot hardening) is underway on `codex/foundation` — M7.1 (service
management), M7.2 (observability), M7.3 (resource governance), M7.4 (security review), and
M7.5 (upgrade drill) are COMPLETE.** Milestones 0–6 remain complete (the M6 gate is MET). The
next task, **M7.6 (third-node test)**, continues Milestone 7. Rule 13 does **not** apply until
the M7 gate (M7.7) completes — continue in the **same session/branch** across M7.x.

## What M7.5 did

**A newer pin existed, so M7.5 LANDED a real deliberate dsh upgrade (AGENTS.md rule 2) —
`0.1.0-rc.6` → the latest `0.1.1-rc.2`** (a minor bump), through the full compatibility +
vertical gate, not the doc-only fallback the previous handoff anticipated for an rc.6-terminal
case.

- **The upgrade is clean.** Every `@paios/*` package builds and typechecks on `0.1.1-rc.2`
  with **no source change**. The **only** paios accommodation was `tests/dsh-seams.contract.test.ts`
  absorbing **one** real dsh API change (below) — fixed in paios code, **never** a dsh patch
  (rule 1).
- **The one API delta:** `@deepseek-ai/dsh-session-projection` `register()`/`ProjectionDefinition`
  was restructured — the one projection table split into a host `SessionProjectionStateMap` +
  a client `SessionProjectionMap`, `schema` → `stateSchema`, and the client `view` moved into an
  optional `wire: { viewSchema, view }` sub-object (two register overloads). The M1.1 contract
  test now declares its key in both maps and registers with `stateSchema` + `wire`; assertions
  unchanged (watermark, whole-value feed, snapshot). The other 7 M1.1 upgrade-contract items are
  unchanged on the new pin.
- **Compatibility gate re-verified on `0.1.1-rc.2`:** the M1.1 seam contract set (all 8 items),
  the M2.7 conformance runner (`tests/protocol-test-kit.test.ts`), and the dsh-coupled vertical
  suites (node-core, session-lifecycle, session-stream, resident-lifecycle, restart-offline,
  dynamic-coding-preset, session-commands, workspace-catalog).
- **No side-effect bump (rule 2):** `@deepseek-ai/cordis` stays `4.0.1`; Node/pnpm/TypeScript/
  vitest/zod unmoved; `paios-node-protocol@1` unchanged (rule 6).
- **`DSH_VERSION` → `0.1.1-rc.2`** and a new **version-pin guard** `tests/dsh-version-guard.test.ts`
  fails loudly on un-deliberate drift across the root + six consuming manifests — catching the
  **root-only-bump pitfall**: each dsh-consuming `@paios/*` package pins dsh in its OWN
  `package.json`, and a root-only bump leaves them pulling a **parallel rc.6 subtree** (~50
  "two copies of the same type" errors). Fix: bump every manifest, then `pnpm install`.
- **Two benign, documented install side effects:** (1) 15 lower-level dsh **leaf** packages
  (`dsh-invariants`, `dsh-timeout`, `dsh-compaction`, `dsh-fs`, `dsh-sandbox`, …) remain
  transitively at `0.1.0-rc.6` — dsh-internal, not paios-imported seams; consistent resolution
  proven by clean typecheck/build. (2) `pnpm-workspace.yaml` gained an auto-populated
  `minimumReleaseAgeExclude` (the supply-chain age-gate admitting the fresh pins).

## Artifacts changed

- **Pins:** root `package.json` + `packages/{node-core,dynamic-coding-preset,resident-lifecycle,
  session-stream,session-lifecycle,session-commands}/package.json` — all dsh seams `0.1.0-rc.6`
  → `0.1.1-rc.2`; `pnpm-lock.yaml` regenerated; `pnpm-workspace.yaml` age-gate exclude.
- **Constant:** `packages/node-core/src/index.ts` `DSH_VERSION` → `0.1.1-rc.2`.
- **Tests:** `tests/dsh-version-guard.test.ts` (new, 5 tests); `tests/dsh-seams.contract.test.ts`
  (register API + version labels); `tests/node-core.test.ts` (expected `dshVersion`).
- **Docs:** `plans/m7.5-upgrade-drill.md`; `reference/findings/M7.5-upgrade-drill.md` (the
  observed delta, the repeatable procedure, the compatibility gate); `ROADMAP.md` (M7.5 → done);
  `plans/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M6.7, M7.1, M7.2, M7.3, M7.4, plus the new M7.5 commit.

## Validation

- `pnpm test`: **45 files / 530 tests pass** (M7.4 baseline 44 / 525; +1 file / +5 tests, all in
  `dsh-version-guard`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all 28 private packages on `0.1.1-rc.2`.
- `git diff --check`: clean. Active-change credential/private-key/runtime/path scan: clean
  (only false positive is the `dsh-token-meter` package name). No real network/TLS/OIDC/socket/
  clock; the seam contract test drives the in-memory dsh session/persistence/projection/agent/
  approval/subagent seams offline.

## Next task (paste-ready prompt for M7.6 — CONTINUE in the SAME session on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 7 (pilot hardening) is
underway — M7.1 (service management), M7.2 (observability), M7.3 (resource governance), M7.4
(security review), and M7.5 (upgrade drill) are COMPLETE. Milestones 0–6 are complete. 45 files
/ 530 tests pass; the dsh pin is now 0.1.1-rc.2 (deliberately upgraded in M7.5). Continue with
M7.6 — THIRD-NODE TEST: "Add a node without UI rebuild or topology change." Rule 13 does NOT
apply until the M7 gate (M7.7) — continue in the same session/branch.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M7.6 is governed by rule 8 (one source of truth per datum;
   control-plane/UI projections are rebuildable from the node that owns the data), rule 3 (node
   autonomy — a new node must not depend on the UI/control plane), and rule 9 (keep the system
   small — NO new package, cluster scheduler, or topology change; adding a node must be pure
   registration/projection over the shipped seams). Rule 10 (evidence completes work).
2. HANDOFF.md — current state; M7.1–M7.5 complete, M7.6 next.
3. ROADMAP.md — the Milestone 7 rows and the M7 gate ("...no architecture change required for a
   third node or second UI workspace"). M7.6 is the "third node, no topology change" clause; read
   M7.7 (second workspace type) so M7.6's evidence points at it.
4. The M3.6/M5.5/M5.6/M6.7 integrated-scenario tests (the two-node fixtures) — M7.6 GENERALIZES
   them to THREE nodes: tests/control-plane-loss.test.ts (registry/directory/projection rebuild
   from node data), tests/mvp-integration-scenario.test.ts (two nodes A coding + B knowledge, two
   devices). The M3.1 node-registry, M3.2 session-directory, M3.5 routing, and M6.1
   shared-entities catalog are the seams a third node must slot into with no schema/topology
   change.
5. The likely SHAPE (confirm against the precedent): M7.6 is an EVIDENCE task (the M5.5/M6.7
   composition-proof precedent — NO new package, rule 9), a deterministic offline scenario adding
   a THIRD node C to a two-node fixture and proving: (a) C enrolls + registers via M2.2/M3.1 with
   no change to the registry/directory/routing schema or the UI read models (no "topology" — no
   central node list the UI must be rebuilt for; C is just another projected record); (b) routing
   resolves C's sessions/workspaces via M3.5 with no new mapping; (c) C participates in the M6
   knowledge/coordination plane (publish/search/delegate) as a peer with no coordinator authority;
   (d) control-plane loss + rebuild stays byte-identical with three nodes (M3.6 generalized);
   (e) node autonomy holds for C independent of the other nodes and the control plane (rule 3).

FIRST ACTION: create plans/m7.6-third-node-test.md following plans/README.md's template and the
M7.x plan style. Decide FIRST whether M7.6 is an evidence-only scenario (strongly preferred — the
M5.5/M5.6/M6.7 precedent) or whether a genuine gap forces minimal surface; the roadmap's "no
architecture change required for a third node" is itself the thing to PROVE, so a passing
three-node scenario that reuses the shipped registry/directory/routing/shared-catalog seams
unchanged IS the deliverable. Decide: which existing two-node fixture to generalize; the exact
"no topology change" assertion (the UI read models + registry/directory/routing schema are
identical with 2 vs 3 nodes); and the three-node control-plane-loss rebuild assertion.

NON-GOALS (do not implement): a cluster scheduler, replicated log, general event bus, or new
agent hierarchy (rule 9); any UI rebuild or central node-list topology (the whole point is that a
third node needs none); M7.7 second-workspace-type; a real network/multi-host deployment; a dsh
pin move (M7.5 already landed 0.1.1-rc.2 — do NOT bump further); stock dsh HTTP exposure;
forking/patching/vendoring dsh (rule 1).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 3, 8, 9, 10, 11): write
reference/findings/M7.6-third-node-test.md; update ROADMAP.md (M7.6 → done), plans/README.md, and
HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test (baseline 45 files / 530 tests), git diff
--check, and the active-change credential/private-key/runtime/path scan. Commit with a control:
or node: prefix. Rule 13 does NOT apply (M7.6 is not the M7 gate) — continue in the same session
toward M7.7. DO NOT rewrite existing history; origin/codex/foundation is at 80c1c6e and the
M3.4–M7.5 commits are the only unpushed commits above it.

Work only on M7.6 this session.
```
