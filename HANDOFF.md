# Handoff — M5.5 COMPLETE (mobile-to-desktop scenario); M5.6 next (failure recovery, M5 gate)

**Last updated:** 2026-08-21

## Current state

**Milestone 5 (remote coding vertical slice) is in progress on `codex/foundation`.**
M5.1 (coding workspace plugin), M5.2 (worktree lifecycle), M5.3 (coding tool policy),
M5.4 (structured activity), and M5.5 (mobile-to-desktop scenario) are **done**. Milestones
0–4 remain complete (the M4 gate is met: the same active remote session is controllable on
mobile and desktop, including reconnect and an approval, as a tested accessibility/mobile
contract).

M5.5 delivered the **first six steps of `docs/mvp.md`** reproduced as **one deterministic,
offline, integrated scenario test** — composing the shipped M2–M5.4 seams into one coherent
product flow (the Milestone 5 gate intent) with **no new package** (rule 9), event, ADR, dsh
dependency, or toolchain bump.

**M5.5 does NOT complete the Milestone 5 gate, so AGENTS.md rule 13 does not apply.** The
next and **last** M5 task is **M5.6 — Failure recovery**, which IS the M5 gate (rule 13
applies on its completion). The paste-ready M5.6 prompt is at the bottom of this file;
continuing in the same or a new session is fine.

## What M5.5 built

**Key decision — a composition proof, not a new contract (rule 9).** M5.5 is a
*demonstration that the built seams compose*, so — like M3.6 (control-plane loss) and M4.4
(device handoff) — it lands as one deterministic, offline `tests/` file wiring **real
instances** of every seam over a small node fixture. No source package changed.

**Key decision — one node-owned source of truth advances across the disconnect (rules 3,
8).** Following the M3.6 `bravoCodeAfterWork` precedent, node A's session is described once
and advances from revision 1 (mid-turn) to revision 2 (result recorded): the event stream,
the directory descriptor's `lastEventSeq`, and the coding snapshots' `sourceSeq` move
together. Both devices are independent projection consumers folding the same order and
converge byte-identically (M3.4/M4.4); the desktop rebuilds from node data, never the phone.

**Key decision — the "workspace-scoped coding agent" is an active M5.2 worktree.** Step 3
materializes the agent as a real `WorktreeManager.request` + `activate` for
`(workspaceId, taskId)`; step 4's "no host-wide privilege" then follows from M5.3
(`authorizeCodingTool` binds every tool to that active worktree and denies commit/push/PR
`approval-required`).

The six steps map onto the seams as:

1. **Enroll both nodes over an authenticated transport** — M2.2 `identityStateAt` + M2.3
   `validateNodePeer`/`TransportTrustState`; every endpoint is `paios-node-protocol@1`
   (never stock dsh HTTP/loopback — rule 6); impersonation/expiry fail closed.
2. **Discover a repo from mobile** — phone-viewport M4.2 `projectRepoSelection` lists node
   A's reachable repo + coding session count (knowledge session excluded).
3. **Open a durable session + scoped agent** — the session is owned by / routable to node A
   and resumable from its node-owned descriptor with the control plane discarded (rule 3);
   the agent is an active, isolated M5.2 worktree derived from `(workspace, task)`.
4. **Inspect/modify/test, present diff, NO host-wide privilege** — a planned `session.prompt`
   (dispatchable to node A's endpoints) + the M5.4 activity feed (read → edit → test) + the
   M5.1 diff/test panels; M5.3 allows inspect/edit/test in the active worktree and denies
   commit/push/PR `approval-required`; an unknown worktree denies `worktree-inactive`.
5. **Disconnect mobile mid-turn; node A continues and records the result** — the phone drops
   holding a stale cursor; node A's own events + snapshots advance with no device
   involvement; the result is re-derivable directly from node A's events (rule 8).
6. **Open on desktop; replay then live, no gap/duplicate** — a fresh desktop cold-replays to
   the result, its activity summary byte-identical to a one-shot consumer; the phone's M4.4
   handoff ticket `meetsHandoffFloor`; re-applying the range is discarded idempotently; both
   devices' coding panels are equal (viewport-independent) with identical controllability.

## Artifacts changed

- **Additions** (no new package, rule 9): `tests/mobile-to-desktop-scenario.test.ts` — the
  14-test integrated, deterministic, offline six-step scenario (a `Device` harness like M4.4,
  a node A fixture advancing across the disconnect like M3.6, a real `WorktreeManager`, and
  real transport enrollment validation for step 1).
- **Edits:** none to source/packages.
- **Docs:** `reference/findings/M5.5-mobile-to-desktop-scenario.md`;
  `plans/m5.5-mobile-to-desktop-scenario.md`; `plans/README.md`; `ROADMAP.md` (M5.5 → done);
  this handoff. `packages/README.md` unchanged (no new package). No lockfile change.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M3.6, M4.1–M4.8 (through `6ae9771`), the M4.8 handoff
note (`219f20f`), M5.1 (`973c1df`), the M5.1 handoff note (`f8a6121`), M5.2 (`ec4163a`),
the M5.2 handoff note (`c3a1bef`), M5.3 (`deb5f06`), the M5.3 handoff note (`31d7cb8`),
M5.4 (`02c2a7f`), the M5.4 handoff note (`74a9a0c`), and M5.5 (`60a7e19`).

## Validation

- `pnpm test`: **32 files / 386 tests pass** (M5.4 baseline 31 / 372; +1 file / +14 tests,
  all in `mobile-to-desktop-scenario`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages; root `tsc`
  (which includes `tests/**/*.ts`) is clean.
- `git diff --check`: clean; no source/package/lockfile change (rule 9 — no new package).
  Active-change scan: no credential, private key, portable path, runtime state, socket, or
  timer; the only `sha256:`/secret-shaped literals are synthetic sentinels the no-leak
  assertions prove **absent** from every projection and ticket.

## Next task (paste-ready prompt for M5.6)

```
Continue the paios roadmap on branch codex/foundation. Milestone 5 (remote coding vertical
slice) is in progress: M5.1 (coding workspace plugin), M5.2 (worktree lifecycle), M5.3
(coding tool policy), M5.4 (structured activity), and M5.5 (mobile-to-desktop scenario) are
DONE. The whole read/plan coding surface + the mobile-to-desktop scenario now exist as pure,
offline contracts and one integrated scenario test. Do the NEXT and LAST M5 task: M5.6 —
Failure recovery, which IS the Milestone 5 gate (AGENTS.md rule 13 applies on completion).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M5.6 is about explicit, recoverable outcomes under interruption,
   so rule 3 (node autonomy — admitted work survives loss of UI/control plane), rule 5
   (security stays on — recovery never weakens enforcement or leaks state), rule 8 (one
   source of truth — recovered state rebuilds from node/knowledge data, no duplicated
   commands/messages), rule 10 (evidence completes work), and rule 13 (start fresh after a
   milestone GATE — M5.6 completes the M5 gate, so on completion recommend a new session and
   print + persist a paste-ready prompt) all govern.
2. HANDOFF.md — current state; M5.1–M5.5 done, M5.6 next and last.
3. ROADMAP.md — the M5.6 row ("Node/UI/process interruption produces explicit, recoverable
   outcomes") and the Milestone 5 Gate ("remote coding works as a coherent product flow, not
   a collection of manual dsh commands"). Read the Milestone 6 rows so M5.6 leaves room for
   them (shared knowledge, cross-node delegation — OUT OF SCOPE for M5.6).
4. docs/mvp.md — M5.6 hardens the SAME six-step flow M5.5 proved; steps 7–10 stay Milestone
   6 and are OUT OF SCOPE. Study docs/security.md's failure/interruption expectations if
   present.
5. The seams M5.6 hardens (reuse, do not rebuild): M2.4 durable replay/live tail
   (@paios/session-stream) + M2.5 idempotent commands (@paios/session-commands) for
   command/turn recovery; M3.3 @paios/connection-manager (reconnect/backoff/stale-state) +
   M3.4 @paios/projection-store (rebuild) for control-plane/UI recovery; M3.6
   tests/control-plane-loss.test.ts and M5.5 tests/mobile-to-desktop-scenario.test.ts as the
   STYLE model (a single deterministic, offline scenario over a small node fixture); M5.2
   WorktreeManager (failed-state cleanup + terminal re-request as a fresh epoch) and M5.3
   for coding-specific interruption. Decide M5.6 as a DETERMINISTIC, OFFLINE contract/test
   over the existing seams — a fixture whose node-owned order + snapshots + worktree/command
   state drive interruption and recovery — WITHOUT a real dsh runtime, git, filesystem,
   network, socket, timer, or toolchain bump. Prefer an integrated test (like M3.6/M5.5)
   over any new package (rule 9); add a package/helper only if a genuinely new reusable
   recovery contract emerges, with the rationale recorded.

FIRST ACTION: create plans/m5.6-failure-recovery.md following plans/README.md's template and
the M3.6/M5.5 plan style. Decide the recovery contract: which interruptions (node crash/
restart mid-turn; UI/control-plane loss; process/command interruption; worktree teardown
failure) produce which EXPLICIT recoverable outcomes, how each is detected and recovered
without duplicated commands/messages (M2.4/M2.5 idempotency + M3.4 rebuild), how node
autonomy is preserved (rule 3), where it lands (prefer an integrated tests/ file, no new
package), and the offline acceptance (each interruption reproducible, mobile matrix via M4.8,
no real dsh/git/fs/socket/timer).

NON-GOALS (do not implement): steps 7–10 of docs/mvp.md (Milestone 6); a real dsh runtime,
git, filesystem, or network; live command execution; a general event bus/scheduler/
replicated log; any file content, hunk, output, secret, or credential in a projection; stock
dsh HTTP exposure; forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 3, 5, 8, 10, 11, 13): write
reference/findings/M5.6-failure-recovery.md; update ROADMAP.md (M5.6 → done AND mark the
Milestone 5 gate MET), plans/README.md, packages/README.md (only if a package/helper lands),
and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test (baseline 32 files / 386 tests),
link checks, git diff --check, and the active-change credential/private-key/runtime/path
scan. Commit with a conventional prefix (control:/node:/docs: as fits). NOTE: M5.6 COMPLETES
the Milestone 5 gate — so rule 13 DOES apply: on completion, recommend the user continue in a
new session and print a self-contained, paste-ready prompt for the next milestone (M6.1),
preserving that prompt in HANDOFF.md. DO NOT rewrite existing history; origin/codex/foundation
is at 80c1c6e and the M3.4–M5.5 commits are the only unpushed commits above it.

Work only on M5.6 this session.
```
