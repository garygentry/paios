# Handoff — M6.6 COMPLETE (revocation/deletion); M6.7 next (the M6 gate)

**Last updated:** 2026-08-21

## Current state

**Milestone 6 (shared knowledge and bounded coordination) is IN PROGRESS on
`codex/foundation`.** Its first six tasks — **M6.1 (shared entity schema)**, **M6.2
(explicit publication)**, **M6.3 (search and freshness)**, **M6.4 (coordinator
tools)**, **M6.5 (destination authorization)**, and **M6.6 (revocation/deletion)** —
are **done**. Milestones 0–5 remain complete (the M5 gate is MET). **M6.6 is NOT a
milestone gate**, so AGENTS.md rule 13 does **not** apply — continue in this
session/branch on **M6.7 (MVP integration)**, which **is** the Milestone 6 gate (rule
13 **will** apply when M6.7 completes). The paste-ready M6.7 prompt is at the bottom of
this file.

## What M6.6 built

**Key decision — no new package (rule 9), the M6.3 same-datum precedent.** The
**write-side** of withdrawal is a new module `src/withdrawal.ts` in
`@paios/knowledge-publication` — the source-node publisher that emits `published`
records is exactly the owner that emits the `withdrawn` tombstone, the counterpart of
`publishCollection`. The **read-side** tombstone propagation **already existed and was
reserved for M6.6**: `SharedEntityCatalog` retains a `withdrawn` tombstone and
reconciles by max revision, M6.3 `searchSharedEntities` already excludes it, and M6.5's
`sharingCeiling` already lets a destination deny a withdrawn entity `entity-unavailable`.

**Key decision — withdraw from kept published snapshots, not the live inventory (rules
4, 8).** `withdrawCollection(published, selection)` takes the node's kept
`DocumentSnapshot`s (what crossed) — **not** the `LocalDocument` inventory — because
revocation must work even when the underlying document is **deleted** locally. The
tombstone **reuses the exact published shell** (title/digest/sizeClass), flipping only
`lifecycle` to `withdrawn` and stamping a **higher** revision, guarded by
`projectSharedEntity`. It is pure/deterministic and rebuildable.

**Key decision — supersede by revision, fail-closed (rule 8).** The withdraw revision
must **strictly exceed** each published record's revision, or `withdrawCollection`
throws `stale-withdrawal` — a tombstone that could not win in the catalog is refused at
the source, so **no resurrection** holds both at emission and at the catalog's monotonic
reconciliation. Fail-closed `unknown-document`/`collection-mismatch`/`invalid-selection`/
`invalid-source`. **No event bus, replicated log, or cache TTL** — invalidation is one
node-owned snapshot the existing catalog reconciles by revision (rule 9).

## Artifacts changed

- **`@paios/knowledge-publication`:** `src/withdrawal.ts` (new module —
  `withdrawCollection`, `withdrawalSelectionSchema`, `documentSnapshotSchema`, the
  `WithdrawalSelection`/`WithdrawalManifest`/`WithdrawalResult` types); `src/document.ts`
  (+`stale-withdrawal` code); `src/publication.ts` (`DocumentSnapshot.lifecycle` widened
  to `'published' | 'withdrawn'`); `src/index.ts` (exports).
- **`@paios/shared-entities`:** no source change (the catalog/search tombstone behavior
  was reserved for M6.6; M6.6 demonstrates it end-to-end).
- **Additions:** `tests/knowledge-withdrawal.test.ts` — a 7-test offline suite.
- **Docs:** `reference/findings/M6.6-revocation-deletion.md`;
  `plans/m6.6-revocation-deletion.md`; `plans/README.md`; `ROADMAP.md` (M6.6 → done);
  `packages/README.md` (module note); this handoff.
- **Lockfile:** no change (no new dependency).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3);
the unpushed commits above it are M3.4–M3.6, M4.1–M4.8, M5.1–M5.6, their handoff
notes, M6.1 (`2e01e34`), M6.2 (`3278510`), M6.3 (`a20b0f7`), M6.4 (`69b9a80`), and
M6.5 (`9b7a51a`), plus the new M6.6 commit.

## Validation

- `pnpm test`: **39 files / 457 tests pass** (M6.5 baseline 38 / 450; +1 file /
  +7 tests, all in `knowledge-withdrawal`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, host
  path, runtime state, socket, timer, `createHash`, `node:fs`, or `node:crypto`;
  the only secret literal is the synthetic sentinel the no-leak assertion proves
  absent.

## Next task (paste-ready prompt for M6.7 — continue on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 6 (shared knowledge
and bounded coordination) is IN PROGRESS — M6.1 (shared entity schema), M6.2 (explicit
publication), M6.3 (search and freshness), M6.4 (coordinator tools), M6.5 (destination
authorization), and M6.6 (revocation/deletion) are COMPLETE (@paios/shared-entities:
schema + catalog + search + tombstone propagation; @paios/knowledge-publication:
publishCollection + withdrawCollection; @paios/coordinator: planDelegation /
collectResult; @paios/delegation-authorization: authorizeDelegation + audit trail;
39 files / 457 tests). Milestones 0–5 are complete. Begin M6.7 — MVP integration
("Complete steps seven through ten of docs/mvp.md"). M6.7 IS THE MILESTONE 6 GATE.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M6.7 is an INTEGRATED SCENARIO composing shipped seams, so
   rule 10 (evidence completes work — the acceptance is a passing integrated scenario,
   not new product surface), rule 9 (keep it small — a composition proof, NO new
   package/event/engine — the M5.5/M5.6 precedent), rule 5 (security stays on — node B
   independently authorizes the delegation; step 9's publishing action needs a fresh,
   separately authorized, EXPIRING approval), rule 3/4 (node autonomy + local authority
   — step 10 rebuilds after control-plane restart from node data), rule 8 (one source
   of truth — the remote result carries provenance + effective policy; projections
   rebuild), and rule 1 (no dsh fork/patch/vendor) govern. RULE 13 APPLIES: M6.7 is the
   M6 gate — on completion, recommend a fresh session and print a paste-ready M7.1
   prompt, preserved in HANDOFF.md.
2. HANDOFF.md — current state; M6.1–M6.6 complete, M6.7 next.
3. ROADMAP.md — the Milestone 6 rows and the M6 Gate ("the complete MVP demonstration
   passes on two nodes and two devices"). Read Milestone 7 (M7.1 service management) so
   the gate close-out points at it.
4. docs/mvp.md — steps 7–10 are the acceptance:
   7. the session consults a small shared homelab knowledge collection and delegates
      one bounded read-only question to node B's local agent;
   8. display the remote result with node/session provenance and effective policy;
   9. require a mobile approval for one separately authorized publishing action (a local
      commit); the grant expires after use;
   10. restart the UI/control plane and verify both nodes and the session remain valid
       and reconstructible.
   docs/architecture/overview.md and knowledge.md are the durable boundaries.
5. The seams M6.7 composes (all shipped — M6.7 wires REAL instances, invents nothing):
   M6.1 SharedEntityCatalog + M6.2 publishCollection (seed the shared collection), M6.3
   searchSharedEntities (step 7 consult), M6.4 planDelegation/collectResult (step 7
   delegate + collect the provenance-stamped result), M6.5 authorizeDelegation +
   DelegationAuditTrail (node B INDEPENDENTLY authorizes the delegation and records the
   audit trail — step 7/8's "effective policy" is the M6.5 EffectivePolicy flowing into
   the M6.4 DelegationResult.effectivePolicy.tier), M5.3 authorizeCodingTool +
   publishApprovalStatus with M2.6 ApprovalFreshness (step 9's commit gated by a fresh,
   worktree-bound, EXPIRING approval — grant expires after use), the M4.2/M4.3/M5.1 UI
   read models (step 8 display), and the M3.6/M5.5/M5.6 control-plane-loss pattern (step
   10 restart-and-reconstruct). Deliver M6.7 as ONE deterministic, offline, integrated
   scenario test in the M5.5/M5.6 style (tests/mvp-integration-scenario.test.ts or
   similar) — NO real dsh runtime, network, socket, timer, or clock. Confirm no new
   package/event/toolchain bump is needed (the M5.5/M5.6 precedent); record the
   rationale.

FIRST ACTION: create plans/m6.7-mvp-integration.md following plans/README.md's template
and the M6.5/M6.6 plan style. Decide: how steps 7–10 map onto the shipped seams; the
two-node/two-device fixture (the M5.5 Device harness + a node B knowledge fixture); how
node B's independent authorization + audit trail (M6.5) produces the effective policy
the UI displays (step 8); how step 9's expiring publish approval is modeled through M5.3
+ M2.6 ApprovalFreshness (grant expires after use); how step 10 reconstructs both nodes
+ the session + the shared catalog after control-plane loss (M3.6/M5.6); and the offline
acceptance (the complete MVP flow, provenance + effective policy on the remote result,
the expiring approval, byte-identical reconstruction, deterministic, no leak).

NON-GOALS (do not implement): a new package/protocol event/engine (rule 9 — composition
only); real remote execution, a dsh runtime, network, socket, or timer; a real OIDC/mTLS
transport (identity is the M2.2/M2.3 fixture seam, as in M5.5); Milestone 7 hardening;
stock dsh HTTP exposure; forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 5, 8, 10, 11, 13): write
reference/findings/M6.7-mvp-integration.md; update ROADMAP.md (M6.7 → done, M6 gate →
MET), plans/README.md, and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test
(baseline 39 files / 457 tests), link checks, git diff --check, and the active-change
credential/private-key/runtime/path scan. Commit with a conventional prefix. NOTE: M6.7
IS the M6 gate, so rule 13 APPLIES — recommend a fresh session for Milestone 7 and print
a self-contained, paste-ready M7.1 prompt, preserving it in HANDOFF.md. DO NOT rewrite
existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M6.6 commits are
the only unpushed commits above it.

Work only on M6.7 this session.
```
