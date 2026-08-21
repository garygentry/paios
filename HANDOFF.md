# Handoff — M7.6 COMPLETE (third-node test); MILESTONE 7 underway; M7.7 next (the M7 GATE)

**Last updated:** 2026-08-21

## Current state

**Milestone 7 (pilot hardening) is underway on `codex/foundation` — M7.1 (service
management), M7.2 (observability), M7.3 (resource governance), M7.4 (security review), M7.5
(upgrade drill), and M7.6 (third-node test) are COMPLETE.** Milestones 0–6 remain complete (the
M6 gate is MET). The next task, **M7.7 (second workspace type)**, is **the M7 gate** — Rule 13
**applies** when M7.7 completes (start a fresh session + print a paste-ready prompt). Continue
in the **same session/branch** through M7.6 → M7.7.

## What M7.6 did

**An evidence task (the M5.5/M5.6/M6.7 composition-proof precedent, no new package/surface,
rule 9):** `tests/third-node.test.ts` adds a **third node C (`node_charlie`)** to the shipped
two-node fixtures and proves "add a node without UI rebuild or topology change".

- **The control plane and UI are N-agnostic projections of node-owned records.** No central
  topology (no fixed node list, cluster membership, or hardcoded-2 structure); C enters through
  the **same** ingest path as A and B, and the existing A/B records + UI entries are
  **byte-identical** whether or not C exists.
- **No topology change:** the registry/directory record shape and the `resolveRoute` decision
  shape are invariant with 2 vs 3 nodes (only the count grows); C's session/workspace route to C
  with no invented mapping. The control-plane builder is parameterized by a **list** of node
  specs (the M3.6 shape generalized), so the invariance is structural.
- **No UI rebuild:** `projectUiSnapshot` (M4.2) maps over the registry/directory lists, so the
  2- and 3-node snapshots share the identical top-level + per-entry structure; C's nav/session
  entries only **append** (`nodes.length` 2 → 3), never a new field or re-render.
- **C is a first-class peer in every plane:** authenticated (M2.2/M2.3 `validateNodePeer`,
  impostor rejected — rule 5/6), registered + routable (M3.1/M3.2/M3.5), and a
  **knowledge/coordination peer** (M6.1–M6.5) — C publishes its own collection into the same
  shared catalog (search finds both B's and C's runbooks, provenance-stamped), and a coordinator
  on A delegates a bounded read-only request whose destination is **derived from node data** (no
  coordinator authority), with C **independently** authorizing on its OWN `DestinationPolicy`
  (allow narrows to exactly C's entity; deny `peer-unrecognized`).
- **Loss + autonomy generalize to three nodes:** the plane rebuilds byte-identically and routes
  identically after control-plane loss (M3.6 generalized); a **solo-C** plane still
  resolves/resumes/re-derives C's data independent of A/B and the control plane (rule 3).
- **Leaks nothing node-owned:** cross-node artifacts carry no local source/credential/address
  (M6.4 relays no endpoint); the UI nav carries only each node's own reachability endpoint
  (rules 4, 8).

## Artifacts changed

- **New test:** `tests/third-node.test.ts` — a 10-test offline three-node scenario.
- **No `packages/` source change** — a pure composition/evidence proof.
- **Docs:** `plans/m7.6-third-node-test.md`; `reference/findings/M7.6-third-node-test.md`;
  `ROADMAP.md` (M7.6 → done); `plans/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M6.7, M7.1–M7.5, plus the new M7.6 commit.

## Validation

- `pnpm test`: **46 files / 540 tests pass** (M7.5 baseline 45 / 530; +1 file / +10 tests, all
  in `third-node`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all 28 private packages on `0.1.1-rc.2`.
- `git diff --check`: clean. Active-change credential/private-key/runtime/path scan: clean (the
  synthetic `donotleak`/`path_charlie`/`.internal:8443`/`sha256:` sentinels are each proven
  never to cross the relevant boundary). No real network/TLS/OIDC/socket/clock.

## Next task (paste-ready prompt for M7.7 — the M7 GATE — CONTINUE in the SAME session on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 7 (pilot hardening) is
underway — M7.1 (service management), M7.2 (observability), M7.3 (resource governance), M7.4
(security review), M7.5 (upgrade drill), and M7.6 (third-node test) are COMPLETE. Milestones 0–6
are complete. 46 files / 540 tests pass; the dsh pin is 0.1.1-rc.2. Continue with M7.7 — SECOND
WORKSPACE TYPE: "Knowledge UI validates shared platform contracts beyond coding." M7.7 is THE M7
GATE — Rule 13 APPLIES on completion (recommend a fresh session + print a paste-ready prompt,
and mirror it in HANDOFF.md).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M7.7 is governed by rule 9 (keep the system small — the shared
   platform contracts must serve a SECOND workspace type with NO new UI framework, event bus, or
   per-workspace fork; a knowledge workspace REUSES the M4.x/M5.x seams), rule 8 (one source of
   truth; projections rebuildable from node data), rule 7 (mobile — the knowledge workflow must
   define/test narrow-screen/reconnect/suspension/handoff like coding did), and rule 10 (evidence
   completes work). Rule 13 APPLIES (M7.7 is the M7 gate).
2. HANDOFF.md — current state; M7.1–M7.6 complete, M7.7 next (the gate).
3. ROADMAP.md — the Milestone 7 rows and the M7 gate ("sustained pilot operation with documented
   SLOs, recovery procedures, and no architecture change required for a third node or second UI
   workspace"). M7.6 proved the "third node" clause; M7.7 proves the "second UI workspace" clause.
4. The SHARED platform contracts a second workspace type must validate WITHOUT change:
   - M4.2 @paios/ui-runtime (projectUiSnapshot — SessionNavEntry.kind ALREADY includes
     'knowledge'; parseCallerContext; planCommand);
   - M4.3 @paios/conversation projectConversation/ConversationView (the responsive view-model),
     M4.5 approvals, M4.7 notifications, M4.8 projectAccessibilityView (the mobile matrix);
   - M5.1 @paios/ui-runtime coding read models (projectWorkspaceContext/projectDiffSummary/
     projectTestStatus) + M5.4 projectToolActivity — these are CODING-SPECIFIC; M7.7 must show
     the knowledge workspace uses the workspace-type-AGNOSTIC surfaces (conversation, approvals,
     notifications, accessibility, routing) WITHOUT coding-only assumptions, and either reuses or
     cleanly omits the coding-only panels for a knowledge session (no coding diff/test panel
     forced onto a knowledge workspace).
   - The M6 knowledge plane (M6.1–M6.6) is the DATA the knowledge workspace surfaces
     (publish/search/withdraw shared entities) — M7.7 is the UI/workspace validation that the
     shared platform renders and operates a knowledge session as a first-class workspace.
5. The two-node knowledge fixture already in tests/mvp-integration-scenario.test.ts (node B is a
   'knowledge'-kind session in ws_homelab_notes) and tests/third-node.test.ts (node C has a
   'knowledge' session) — M7.7 GENERALIZES the UI/conversation surface to a knowledge session the
   way M5.1/M5.5 did for coding.

FIRST ACTION: create plans/m7.7-second-workspace-type.md following plans/README.md's template
and the M7.x plan style. Decide FIRST whether M7.7 is an evidence-only scenario (STRONGLY
preferred — the M5.5/M6.7 precedent: prove the shipped shared contracts already serve a knowledge
workspace) or whether a genuine, minimal knowledge-workspace read model is needed (if the
conversation surface needs a knowledge-specific panel analogous to M5.1's coding panels — keep it
minimal, node-owned, redaction-safe, mobile-matrix'd via M4.8, and justify any new module under
rule 9 with the M6.3/M6.6 same-datum or M5.1 no-new-package precedent — prefer NO new package).
Decide: which shared contracts the knowledge workspace validates unchanged (conversation,
approvals, notifications, accessibility, routing, UI snapshot); how a knowledge session's
workspace surface differs from coding (no diff/test panel; instead shared-knowledge
search/publish/provenance as the workspace context); and the mobile matrix (rule 7) + fail-closed
+ no-leak assertions.

NON-GOALS (do not implement): a new UI framework, event bus, per-workspace plugin hierarchy, or
cluster/scheduler (rule 9); a coding-only assumption forced onto the knowledge workspace; a dsh
pin move (M7.5 landed 0.1.1-rc.2 — do NOT bump); M7.6 is already done (do not redo the third
node); stock dsh HTTP exposure; forking/patching/vendoring dsh (rule 1); a real
network/multi-host deployment.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 8, 9, 10, 11, 13): write
reference/findings/M7.7-second-workspace-type.md; update ROADMAP.md (M7.7 → done AND the M7 gate
status → MET), plans/README.md, and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test
(baseline 46 files / 540 tests), git diff --check, and the active-change
credential/private-key/runtime/path scan. Commit with a ui: or knowledge: prefix. RULE 13
APPLIES: M7.7 completes the M7 gate — recommend the user continue in a NEW session and print a
self-contained, paste-ready prompt for that session (Milestone 8 or the post-MVP tracks), and
mirror that prompt in HANDOFF.md. DO NOT rewrite existing history; origin/codex/foundation is at
80c1c6e and the M3.4–M7.6 commits are the only unpushed commits above it.

Work only on M7.7 this session.
```
