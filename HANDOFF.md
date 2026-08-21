# Handoff — M7.7 COMPLETE (second workspace type); **MILESTONE 7 COMPLETE — the M7 gate is MET**; the M0–M7 MVP roadmap is COMPLETE

**Last updated:** 2026-08-21

## Current state

**Milestone 7 (pilot hardening) is COMPLETE on `codex/foundation`** — M7.1 (service management),
M7.2 (observability), M7.3 (resource governance), M7.4 (security review), M7.5 (upgrade drill),
M7.6 (third-node test), and **M7.7 (second workspace type)** are all done. **The M7 gate is MET.**
Milestones 0–6 remain complete. **With M7 complete, the entire M0–M7 MVP roadmap in `ROADMAP.md`
is complete.** Rule 13 **applies** (M7.7 is the M7 gate): **start the next work in a fresh
session** using the paste-ready prompt at the bottom of this file.

## What M7.7 did

**An evidence task (the M5.5/M5.6/M6.7/M7.6 composition-proof precedent, no new
package/module/surface, rule 9):** `tests/second-workspace-type.test.ts` drives a **knowledge**
session through the shipped **workspace-type-agnostic** UI platform and proves the M7-gate clause
"no architecture change required for a … second UI workspace" (M7.6 proved the "third node"
clause).

- **Decision: evidence-only — the platform is ALREADY agnostic, so a second workspace type needs
  ZERO new code** (the strongest proof of "no architecture change"). `ConversationView.kind`
  (M4.3), `SessionNavEntry.kind` (M4.2), and the directory `kind` already enumerate
  `coding/knowledge/operations/general`; the conversation, approval, notification, accessibility,
  routing, and UI-snapshot projections read `kind` as **data** and branch on none of it.
- **The coding-only panels hang off the OPTIONAL `views.coding`/`views.workspaces` seams**
  (M5.1/M5.4), so a knowledge node — providing neither — gets them **cleanly omitted, never
  forced**. `projectCodingWorkspace` on a knowledge session yields no `files`/`diff`/`tests`/
  `activity`.
- **Byte-identical except kind:** the same node/session/event fixture projected as `knowledge` vs
  `coding` yields a `ConversationView` (and the accessibility/nav views over it) differing in
  **exactly** the `kind` field; the routing decision is identical (workspace-type-independent).
- **The knowledge workspace's context is the shipped M6 shared-knowledge plane**
  (publish/search/provenance, M6.1–M6.3) — the analogue of coding's diff/test, composed with the
  **same** conversation surface (the session publishes its collection; search finds it
  provenance-stamped + `fresh`).
- **The mobile matrix (rule 7) is re-run for `knowledge`:** the same `Device` harness proves
  phone/desktop focus order/landmarks, an `external.effect` knowledge-publish approval (a
  non-coding privilege tier) through the same approval surface (inline-panel/composer-takeover),
  the notification feed, suspension (`connection-stale` inoperable), and a **byte-identical
  accessibility view on a device-handoff**.
- **Leaks nothing node-owned:** the local path/exact byte size never cross; the accessibility view
  drops the opaque `approvalId`; the shared context crosses only shell + coarse `sizeClass` +
  provenance.

## Artifacts changed

- **New test:** `tests/second-workspace-type.test.ts` — a 12-test offline scenario.
- **No `packages/` source change** — a pure composition/evidence proof.
- **Docs:** `plans/m7.7-second-workspace-type.md`; `reference/findings/M7.7-second-workspace-type.md`;
  `ROADMAP.md` (M7.7 → done AND the M7 gate → MET); `plans/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the unpushed
commits above it are M3.4–M6.7, M7.1–M7.6, plus the new M7.7 commit.

## Validation

- `pnpm test`: **47 files / 552 tests pass** (M7.6 baseline 46 / 540; +1 file / +12 tests, all in
  `second-workspace-type`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all 28 private packages on `0.1.1-rc.2`.
- `git diff --check`: clean. Active-change credential/private-key/runtime/path scan: clean (the
  synthetic `note-secret-body`/`path_notes_donotleak`/`.internal:8443`/`sha256:` sentinels are
  each proven never to cross the relevant boundary). No real network/TLS/OIDC/socket/clock.

## Next task (paste-ready prompt for a FRESH session — the M0–M7 MVP roadmap is COMPLETE)

```
The paios M0–M7 MVP roadmap on branch codex/foundation is COMPLETE — every milestone gate in
ROADMAP.md is MET (M4, M5, M6, and now M7). Milestone 7 (pilot hardening) completed with M7.7
(second workspace type); the M7 gate ("sustained pilot operation with documented SLOs, recovery
procedures, and no architecture change required for a third node or second UI workspace") is MET.
Current baseline: 47 files / 552 tests pass; the dsh pin is 0.1.1-rc.2; cordis 4.0.1; toolchain
unmoved.

This session is a DECISION + SCOPING session, not a milestone-execution session — because
ROADMAP.md's "Beyond the MVP" section deliberately schedules NO next task ("None is scheduled
until the MVP gates show which abstractions are genuinely needed"). Do NOT invent a Milestone 8
or start implementing a post-MVP track without an explicit, ADR-backed decision.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. The governing rules for choosing what's next are rule 9 (keep the
   system small — do NOT introduce a general event bus, cluster scheduler, replicated log, vector
   platform, or new agent hierarchy without a measured milestone requirement and ADR), rule 2
   (pins are deliberate), rule 10 (evidence completes work — a spike completes only when it
   changes a contract/ADR/plan), and rule 13 (fresh session after a gate — already applied here).
2. HANDOFF.md — current state: M0–M7 complete, the M7 gate MET.
3. ROADMAP.md — read the "Beyond the MVP" section: the candidate later tracks (richer IDE
   features, semantic/graph knowledge, native mobile clients, multi-user separation, remote
   execution providers, additional UI workspaces, offline/local models, wider integrations).
4. docs/vision.md and docs/mvp.md — confirm the MVP intent is fully delivered and identify which
   post-MVP abstraction (if any) the pilot has shown is genuinely needed.

FIRST ACTION: do NOT write code. Present the user a short menu of well-scoped next directions,
each with (a) which "Beyond the MVP" track it advances, (b) whether it needs a new ADR and/or a
new ROADMAP milestone under rule 9, and (c) a rough first executable slice. Recommend one, and ask
the user to choose. Candidate directions to weigh:
  - A pilot-operation retrospective/consolidation pass (docs: an MVP-complete status note, a
    known-gaps list, and a "what the pilot proved about which abstractions are needed" writeup) —
    the lowest-risk, rule-10-native next step that turns the completed gates into the evidence the
    "Beyond the MVP" section says must precede scheduling new work.
  - Scoping ONE post-MVP track into a new ADR + a new roadmap milestone (e.g. multi-user
    separation, remote execution providers, or semantic/graph knowledge) — only if the user has a
    concrete pilot-driven need for it.
  - A real (non-offline) integration/deployment hardening pass, IF the user wants to move from the
    offline composition proofs toward an actual homelab pilot deployment (this would need its own
    ADR for the transport/runtime it exercises — rule 6 stays in force).

NON-GOALS (do not implement without an explicit ADR-backed decision this session): a general event
bus, cluster scheduler, replicated log, or vector/graph platform (rule 9); a dsh pin move (rule 2
— M7.5 landed 0.1.1-rc.2); forking/patching/vendoring dsh (rule 1); stock dsh HTTP exposure
(rule 6); rewriting completed history (origin/codex/foundation is at 80c1c6e; M3.4–M7.7 are the
unpushed commits above it).

Once the user chooses a direction, create its plan (plans/<id>-<slug>.md) or ADR
(docs/decisions/) following the repo conventions BEFORE any non-trivial implementation, and update
ROADMAP.md/HANDOFF.md accordingly.
```
