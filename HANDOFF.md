# Handoff — M5.4 COMPLETE (structured activity); M5.5 next (mobile-to-desktop scenario)

**Last updated:** 2026-08-21

## Current state

**Milestone 5 (remote coding vertical slice) is in progress on `codex/foundation`.**
M5.1 (coding workspace plugin), M5.2 (worktree lifecycle), M5.3 (coding tool policy), and
M5.4 (structured activity) are **done**. Milestones 0–4 remain complete (the M4 gate is
met: the same active remote session is controllable on mobile and desktop, including
reconnect and an approval, as a tested accessibility/mobile contract).

M5.4 delivered the **structured tool-activity feed** — a session's tool progress and
outputs projected into bounded, redaction-safe mobile/desktop activity nodes that compose
with the M4.3 conversation and the M5.1 panels — as **pure, offline view-models** with
**no new package** (rule 9), **no new protocol event**, no dsh dependency, and no
toolchain bump.

**M5.4 does NOT complete the Milestone 5 gate, so AGENTS.md rule 13 does not apply.**
The next task is **M5.5 — Mobile-to-desktop scenario**. The paste-ready M5.5 prompt is at
the bottom of this file; continuing in the same or a new session is fine.

## What M5.4 built

**Key decision — node-owned snapshot, not a new protocol event** (the M5.1-deferred
choice): M2.1's event family deliberately excludes tool arguments/results, and M5.1
already models coding state as node-owned snapshots, so M5.4 projects a bounded
tool-activity snapshot whose per-node `phase` advances as the `network-only` read
refreshes at a new revision (keyed by `sourceSeq`). This satisfies "project tool progress
into useful nodes" without widening the closed wire event family; a genuine sub-second
streaming event stays future protocol work, and the snapshot shape leaves room for it.

- **`@paios/ui-runtime` `src/coding.ts`** — `projectToolActivity(snapshot)` → frozen
  `ToolActivityView`: `ToolActivityNode`s with an opaque `activityId`, a `kind` enum
  (mirroring the M5.3 tools), a `phase` enum
  (`pending`/`running`/`succeeded`/`failed`/`skipped`/`awaiting-approval` — the last
  surfaces the M5.3 gate), a monotonic `seq`, timestamps, and an optional opaque `pathId`
  + node `label`. Strict `zod`, fail-closed `invalid-source`; sorted by `seq` so a
  shuffled snapshot is byte-identical (order-independent, rule 8); bounded
  (`CODING_LIMITS.activities`) with the M5.1 truncation invariant; single source of truth.
  Added the **optional** `CodingContextView.getActivity?` seam (absent ⇒ no feed) and
  `projectSessionToolActivity`.
- **`@paios/conversation` `src/coding.ts`** — `projectCodingWorkspace` embeds the
  `activity` feed for a known, selected session, only when the node projected it, dropping
  a snapshot naming a different session/node. It occupies the M4.3 `details` region
  (phone `sheet` / desktop `panel`), conversation primary — so the rule-7 mobile matrix is
  the same M4.8 contract.

Strict redaction: an activity node carries only ids/enums/`seq`/timestamps/opaque
`pathId`/label — never a tool argument, output, file content, hunk, raw path, or approval
payload. Result detail lives in the M5.1 `TestStatus`/`DiffSummary` panels; the feed is
the temporal progress log.

## Artifacts changed

- **Additions** (no new package, rule 9): the tool-activity contract in
  `@paios/ui-runtime` `src/coding.ts` and the composition in `@paios/conversation`
  `src/coding.ts`.
- **Edits**: `@paios/ui-runtime` `src/index.ts` (exports).
- **Tests:** `tests/structured-activity.test.ts` (11, offline).
- **Docs:** `reference/findings/M5.4-structured-activity.md`;
  `plans/m5.4-structured-activity.md`; `plans/README.md`; `ROADMAP.md` (M5.4 → done);
  this handoff. `packages/README.md` unchanged (no new package). No lockfile change.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M3.6, M4.1–M4.8 (through `6ae9771`), the M4.8 handoff
note (`219f20f`), M5.1 (`973c1df`), the M5.1 handoff note (`f8a6121`), M5.2 (`ec4163a`),
the M5.2 handoff note (`c3a1bef`), M5.3 (`deb5f06`), the M5.3 handoff note (`31d7cb8`),
and M5.4 (`02c2a7f`).

## Validation

- `pnpm test`: **31 files / 372 tests pass** (M5.3 baseline 30 / 361; +1 file / +11
  tests, all in `structured-activity`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean; no lockfile change (no new package). Active-change scan: no
  credential, private key, portable path, runtime state, socket, or timer; the additions
  carry only ids, enums, counts, opaque pathIds, and timestamps. The no-leak test asserts
  no tool argument, output, content, hunk, raw path, message/error body, credential,
  fingerprint, address, requestId, or approvalId.

## Next task (paste-ready prompt for M5.5)

```
Continue the paios roadmap on branch codex/foundation. Milestone 5 (remote coding vertical
slice) is in progress: M5.1 (coding workspace plugin), M5.2 (worktree lifecycle), M5.3
(coding tool policy), and M5.4 (structured activity) are DONE. The coding read/plan
surface now exists end to end as pure offline contracts: repo/session selection + the
responsive conversation + files/diff/tests + the tool-activity feed (@paios/ui-runtime,
@paios/conversation), the worktree lifecycle (@paios/worktree-lifecycle), and the coding
tool policy (@paios/coding-tool-policy) — all node-owned, holding no execution authority.
Do the NEXT task: M5.5 — Mobile-to-desktop scenario.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M5.5 is an integrated scenario, so rule 7 (mobile is an
   acceptance target — narrow-screen, reconnect, suspension, device-handoff must be
   tested), rule 3 (node autonomy — node A continues during the mobile disconnect), rule 8
   (one source of truth — desktop rebuilds from node data; no duplicated commands/messages),
   rule 6 (no unauthenticated exposure), and rule 9 (keep the system small — prefer an
   integrated test over new packages) all govern.
2. HANDOFF.md — current state; M5.1–M5.4 done, M5.5 next.
3. ROADMAP.md — the M5.5 row ("Execute the first six steps of docs/mvp.md reproducibly")
   and the Milestone 5 Gate. Read M5.6 (failure recovery) so M5.5 leaves room for it.
4. docs/mvp.md — THE SIX STEPS M5.5 must reproduce: (1) enroll both nodes over an
   authenticated transport; (2) from mobile, discover a Git repo advertised by node A;
   (3) open a coding session — node A creates the durable session + a workspace-scoped
   coding agent; (4) ask the agent to inspect/modify a small fixture, run its tests, and
   present the diff, with NO host-wide privilege; (5) disconnect the mobile UI mid-turn —
   node A continues and records the result; (6) open the same session on desktop — replay
   catches up, then follows live with no duplicated commands or messages. Steps 7–10 are
   Milestone 6 / M5.6 and are OUT OF SCOPE.
5. The seams M5.5 composes (reuse, do not rebuild): M2.2/M2.3 enrollment + authenticated
   transport (@paios/identity, @paios/transport), M3.1 @paios/node-registry, M3.2
   @paios/session-directory, M3.3 @paios/connection-manager, M3.4 @paios/projection-store,
   M2.4 durable replay/live tail (@paios/session-stream), M4.2 @paios/ui-runtime, M4.3
   ConversationView + M4.4 device handoff (deriveHandoff/parseHandoffTicket) +
   M4.8 accessibility (@paios/conversation), M5.1 projectCodingWorkspace + the panels,
   M5.2 WorktreeManager, M5.3 authorizeCodingTool, and M5.4 projectToolActivity. Study the
   M3.6 control-plane-loss integrated test (tests/control-plane-loss.test.ts) and the
   M4.4 device-handoff test as the STYLE model: a single deterministic, offline scenario
   test over a small node fixture that drives the six steps and asserts each acceptance.
   Decide M5.5 as a DETERMINISTIC, OFFLINE, integrated scenario — a fixture node A (and a
   second enrolled node) whose node-owned event order + coding snapshots drive the whole
   flow — WITHOUT a real dsh runtime, git process, filesystem, network, socket, timer, or
   toolchain bump. Prefer an integrated test (like M3.6) over any new package (rule 9); add
   a package or a small helper only if a genuinely new reusable contract emerges, with the
   rationale recorded.

FIRST ACTION: create plans/m5.5-mobile-to-desktop-scenario.md following plans/README.md's
template and the M3.6 plan style. Decide the scenario contract (how the six steps map onto
the existing seams; the deterministic node/event/snapshot fixture; the acceptance
assertion per step — especially step 4 "no host-wide privilege" via M5.3, step 5 "node
continues during disconnect" via node autonomy + M2.4, and step 6 "replay then live with
no gap/duplicate" via M2.4 + M3.4 + M4.4 byte-identical projection on both devices), where
it lands (an integrated tests/ file, prefer no new package), and the offline acceptance
(each step reproducible, mobile matrix via M4.8, no real dsh/git/fs/socket/timer).

NON-GOALS (do not implement): steps 7–10 of docs/mvp.md (shared knowledge, cross-node
delegation, provenance, publish-approval-with-expiry, control-plane restart — Milestone 6
and, for restart, note M3.6 already proves control-plane loss); a real dsh runtime, git
process, filesystem, or network; live command execution; failure recovery (M5.6); a
general event bus/scheduler/replicated log; any file content, hunk, output, secret, or
credential in a projection; stock dsh HTTP exposure; forking/patching/vendoring dsh; a
toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 3, 7, 8, 10, 11): write
reference/findings/M5.5-mobile-to-desktop-scenario.md; update ROADMAP.md (M5.5 → done),
plans/README.md, packages/README.md (only if a package/helper lands), and HANDOFF.md; run
pnpm typecheck, pnpm build, pnpm test (baseline 31 files / 372 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan. Commit with a
conventional prefix (ui:/control:/docs: as fits). NOTE: M5.5 is the penultimate M5 task;
M5.6 (failure recovery) is the LAST — so M5.5 still does NOT complete the Milestone 5 gate
and rule 13 does not apply yet. DO NOT rewrite existing history; origin/codex/foundation is
at 80c1c6e and the M3.4–M5.4 commits are the only unpushed commits above it.

Work only on M5.5 this session.
```
