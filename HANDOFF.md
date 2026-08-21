# Handoff — M4.7 complete (notification adapter); M4.8 next (last M4 task)

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is in progress on
`codex/foundation`.** M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI
services; `@paios/ui-runtime`), M4.3 (responsive conversation; `@paios/conversation`),
M4.4 (device handoff), M4.5 (approval surface), M4.6 (installable web app), and
**M4.7 (notification adapter)** are done. M3 remains complete.

The **Milestone 4 gate has been demonstrable since M4.5** (the same active session is
controllable on mobile and desktop, including reconnect and an approval, with no
desktop-only step). **One M4 task remains — M4.8 (accessibility and mobile matrix) —
after which Milestone 4 is fully complete.** M4.8 can continue in this session; the
paste-ready prompt is at the bottom.

## What M4.7 built

The notification adapter as **pure contracts and view-models** — a redacted projection
over node-owned events and a per-session delivery feed — tested deterministically
offline (no service worker, Web Push wire, socket, timer, or DOM). The real OS/push
delivery is a later shell-assembly concern (M5) that *consumes* this redacted contract.
No new package (rule 9), mirroring M4.5.

A **notification** is the one paios datum designed to cross the authenticated boundary
into an out-of-band channel, so it carries **nothing actionable**: session + node id,
the source event `seq` (its stable, idempotent id), a kind
(`completion`/`approval`/`failure`), a timestamp, and — for an approval only — the
operation tier. No message/tool/error body, credential, fingerprint, address, or
`requestId`. Acting means opening the session, where the node re-authorizes every
command (rule 3; ADR-0003/0004), so a leaked/stale/forged notification grants nothing.

- **`@paios/projection-store`** `src/notifications.ts` — the source-of-truth fold, a
  sibling to `foldOpenApprovals`: `foldNotifications`/`projectNotifications` →
  `NotificationsProjection` of `Notification` signals. Event→kind mapping:
  `command.outcome` `completed` → completion; `rejected`/`conflict` → failure;
  `accepted` → none; `approval.requested` → approval (+ tier); `approval.outcome`
  `expired`/`unavailable` → failure, `approved`/`denied`/`cancelled` → none;
  `protocol.error` → failure; state/messages → none. A `failure` carries the kind
  only. Bounded most-recent-128 tray (drop-oldest = whole-stream fold since seqs
  strictly increase), order-independent, `stale-source` on a re-delivered prefix.
  Folded from the same fresh window as the summary; `getNotifications` exposes it;
  **cleared on `rebuild`** (repopulates from the next live ingest — fail-safe, M3.6).
  The count-only `ActivitySummary` is unchanged.
- **`@paios/ui-runtime`** — `ActivityView.getNotifications` seam,
  `projectSessionNotifications`, `UiRuntime.sessionNotifications` (mirrors the
  open-approvals triple).
- **`@paios/conversation`** `src/notification.ts` — the **adapter**
  `projectNotificationFeed` → `NotificationFeed`: `unseen` = notifications with
  `seq > acknowledgedSeq` (idempotent delivery across an M2.4 reconnect), per-kind
  counts, and `mustRederive` when the owning node's connection is not fresh (or the
  session is unknown). Holds no authority (no `planCommand`, no caller, no grant);
  fail-closed `invalid-query` on a malformed clock or a bad `acknowledgedSeq`.

## Artifacts changed

- **Additions** (no new package, rule 9): `packages/projection-store/src/notifications.ts`,
  `packages/conversation/src/notification.ts`.
- **Edits**: `@paios/projection-store` (`record.ts` `PROJECTION_STORE_LIMITS.notifications`;
  `store.ts` map + ingest fold + rebuild clear + `getNotifications`; barrel);
  `@paios/ui-runtime` (`views.ts` `ActivityView.getNotifications`; `snapshot.ts`
  `projectSessionNotifications`; `runtime.ts` `sessionNotifications`; barrel);
  `@paios/conversation` (barrel).
- **Tests**: `tests/notification-adapter.test.ts` (7, offline M4.5-style) +3
  notifications cases in `tests/projection-store.test.ts`.
- **Docs**: `reference/findings/M4.7-notification-adapter.md`;
  `plans/m4.7-notification-adapter.md`; `plans/README.md`, `ROADMAP.md` (M4.7 → done),
  this handoff. `packages/README.md` unchanged (no new package).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e`
(M3.3); the unpushed commits above it are M3.4 (`a9657d9`), M3.5 (`0258020`),
M3.6 (`be78fac`), M4.1 (`6ee8dcb`), M4.2 (`15a1a56`), M4.3 (`4d255ba`), M4.4
(`64b38af`), M4.5 (`147cc85`), M4.6 (`cb917dc`), and this M4.7 commit (run
`git log --oneline` for its hash). M4.7 adds two modules + one test file; no dsh
dependency, no toolchain bump, no lockfile change.

## Validation

- `pnpm test`: **26 files / 287 tests pass** (M4.6 baseline 25 / 277; +1 file /
  +10 tests — 7 in `notification-adapter`, 3 in `projection-store`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all nineteen private
  packages.
- `git diff --check`: clean. Active-change scan: no credential, private key,
  portable path, runtime state, socket, or timer; the additions hold no dsh
  dependency and no network/DOM/service-worker surface. (Test body payloads are
  deliberate no-leak fixtures; a notification/feed carries only opaque ids, enums,
  seqs, and timestamps.)

## Next task (paste-ready prompt for M4.8)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 is COMPLETE and
M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI services;
@paios/ui-runtime), M4.3 (responsive conversation; @paios/conversation), M4.4 (device
handoff), M4.5 (approval surface), M4.6 (installable web app), and M4.7 (notification
adapter) are DONE — the Milestone 4 GATE has been demonstrable since M4.5 (same active
session controllable on mobile and desktop, including reconnect and an approval, no
desktop-only steps). Execute the LAST Milestone 4 task: M4.8 — Accessibility and mobile
matrix. Completing it FULLY COMPLETES Milestone 4, so follow AGENTS.md rule 13 at the
end (recommend a fresh session and print + persist a paste-ready M5.1 prompt).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4.8 is the accessibility/mobile-matrix task for the
   user-visible workflows, so rule 7 governs directly (narrow-screen, reconnect,
   suspension, and device-handoff behavior must be defined AND tested — now including
   touch, keyboard, focus, and screen-reader basics). Keep rules 3/5/6/8 (projection
   consumer, no widened boundary, no leak, one source of truth) and rule 9 (prefer no
   new package). Rule 13 applies on completion (milestone gate).
2. HANDOFF.md — current state; M4.7 done, M4.8 next and last in M4.
3. ROADMAP.md — the M4.8 row ("Touch, keyboard, focus, screen reader basics,
   suspension/reconnect tests") and the Milestone 4 Gate.
4. docs/security.md (redaction; no unauthenticated exposure) and docs/architecture
   overview + ADR-0005 (the reused dsh-client composition kernel and the
   dsh-client-ui-primitives / renderer seam accessibility attaches to). Findings M4.7,
   M4.6, M4.5, M4.4, M4.3, M4.2, M4.1.
5. The seams M4.8 exercises: @paios/conversation's ConversationView (layout,
   controls, progress, notice), the M4.5 ApprovalSurface (composer-takeover vs
   inline-panel), the M4.6 install/lifecycle contracts, and the M4.7
   NotificationFeed. Decide what "accessibility and mobile matrix" is as
   DETERMINISTIC, OFFLINE contracts/view-models in the M4.3-M4.7 discipline — e.g. a
   focus-order / keyboard-operability / ARIA-role or accessible-name view-model and a
   suspension/reconnect acceptance matrix over the existing view-models — WITHOUT a
   real DOM/jsdom, React harness, screen reader, socket, timer, or toolchain bump, and
   WITHOUT inventing authority. Prefer folding it into @paios/conversation /
   @paios/ui-runtime over a new package (rule 9).

FIRST ACTION: create plans/m4.8-accessibility-mobile-matrix.md following
plans/README.md's template and the M4.3-M4.7 plan style. Decide the accessibility
contract (what focus/keyboard/role/name/announcement state each surface exposes as a
pure view-model), where it lands (a @paios/* addition vs a bounded view-model in
@paios/conversation or @paios/ui-runtime — prefer no new package), and the
deterministic offline acceptance (touch + keyboard operability of prompt/steer/
interrupt and approve/deny; focus order and accessible names at phone and desktop
widths; a screen-reader-facing status/announcement for progress/reconnect/approval/
notification; and the suspension/reconnect/device-handoff matrix), all rebuildable and
fail-closed with no leak.

NON-GOALS (do not implement): a real DOM/jsdom, React component harness, browser, or
screen reader; a live push/service-worker/socket/timer transport or OS notification
delivery; remote execution, delegation, a scheduler, or an event bus; any sensitive
payload in a projection/announcement; stock dsh HTTP exposure or any unauthenticated
surface; forking/patching/vendoring dsh; a toolchain bump. Keep the system small
(rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 10, 11, 13): write
reference/findings/M4.8-accessibility-mobile-matrix.md; update ROADMAP.md (M4.8 ->
done AND note Milestone 4 fully complete), plans/README.md, packages/README.md (if a
package lands), and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test (baseline 26
files / 287 tests), link checks, git diff --check, and the active-change
credential/private-key/runtime/path scan. Commit with a conventional prefix
(ui:/docs:). Because M4.8 completes the Milestone 4 gate, per rule 13 recommend the
user continue in a NEW session and print a self-contained, paste-ready M5.1 prompt,
preserving that same prompt in HANDOFF.md. DO NOT rewrite existing history;
origin/codex/foundation is at 80c1c6e and the M3.4-M3.6, M4.1, M4.2, M4.3, M4.4, M4.5,
M4.6, and M4.7 commits are the only unpushed commits above it.

Work only on M4.8 this session.
```
