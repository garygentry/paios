# Handoff — M4.6 complete (installable web app); M4.7 next

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is in progress on
`codex/foundation`.** M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI
services; `@paios/ui-runtime`), M4.3 (responsive conversation; `@paios/conversation`),
M4.4 (device handoff), M4.5 (approval surface), and **M4.6 (installable web app)** are
done. M3 remains complete.

The **Milestone 4 gate has been demonstrable since M4.5** (the same active session is
controllable on mobile and desktop, including reconnect and an approval, with no
desktop-only step). Two M4 tasks remain (M4.7 notification adapter, M4.8 accessibility
matrix), so the milestone is not fully complete. M4.7 can continue in this session;
the paste-ready prompt is at the bottom.

## What M4.6 built

Installability as **pure contracts and view-models** — a manifest + icon set, a
fail-closed caching policy, deep links, and an install/suspension/reconnect lifecycle
view-model — tested deterministically offline (no service worker, socket, timer, wire,
or DOM). The real service worker + browser install prompt are a later shell-assembly
concern (M5) that *consumes* these contracts; M4.6 fixes the contracts and their
fail-closed rules so that assembly cannot cache node authority or expose an
unauthenticated surface (rules 3, 6, 8). No new package (rule 9), mirroring M4.5.

- **`@paios/ui-runtime`** `src/install.ts` — three app-shell services:
  - `appManifest()` → a frozen, host-free `WebAppManifest` + icon set (192 + 512,
    `any` + `maskable`, relative paths); no session/node/endpoint/credential.
  - `cachePolicyFor`/`cachePolicyForResource` — fail-closed: `app-shell`/
    `static-asset` → `cache-shell`; `projection` → `network-only`; `session-log`/
    `node-authority`/`credential` and **any unrecognized input** → `never-store`. No
    node-owned resource is ever cached (the tested security invariant).
  - `projectAppLifecycle` → one phase from visibility + connection freshness +
    catch-up (`suspended`/`reconnecting`/`resuming`/`active`), with `mustRederive`
    true on every non-`active` phase and the M2.4 `resumeFromSeq` carried through.
- **`@paios/conversation`** `src/deeplink.ts` — a deep link is the **URL form of the
  M4.4 handoff ticket**: `deepLinkFor`/`parseDeepLink`
  (`paios://session/<sessionId>?node=<nodeId>[&seq=<n>]`), validated through the same
  `handoffTicketSchema` (fail-closed `invalid-deep-link`), resolving to a session
  through the same routing + `meetsHandoffFloor` seams. It moves no grant and no log;
  a lost/stale/forged link resolves to the same fail-closed routing outcome and the
  node re-authorizes. `ConversationFailureCode` gains `invalid-deep-link`.

## Artifacts changed

- **Additions** (no new package, rule 9): `packages/ui-runtime/src/install.ts`,
  `packages/conversation/src/deeplink.ts`.
- **Edits**: `@paios/ui-runtime` (barrel), `@paios/conversation` (`errors.ts`
  += `invalid-deep-link`, barrel).
- **Tests**: `tests/installable-app.test.ts` (13, offline M4.4-style).
- **Docs**: `reference/findings/M4.6-installable-web-app.md`;
  `plans/m4.6-installable-web-app.md`; `plans/README.md`, `ROADMAP.md` (M4.6 → done),
  this handoff. `packages/README.md` unchanged (no new package).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e`
(M3.3); the unpushed commits above it are M3.4 (`a9657d9`), M3.5 (`0258020`),
M3.6 (`be78fac`), M4.1 (`6ee8dcb`), M4.2 (`15a1a56`), M4.3 (`4d255ba`), M4.4
(`64b38af`), M4.5 (`147cc85`), and this M4.6 commit (run `git log --oneline` for its
hash). M4.6 adds two modules + one test file; no dsh dependency, no toolchain bump, no
lockfile change.

## Validation

- `pnpm test`: **25 files / 277 tests pass** (M4.5 baseline 24 / 264; +1 file /
  +13 tests).
- `pnpm typecheck` / `pnpm build`: pass for the root and all nineteen private
  packages.
- `git diff --check`: clean. Active-change scan: no credential, private key,
  portable path, runtime state, socket, or timer; the additions hold no dsh
  dependency and no network/DOM/service-worker surface. (Test body sentinels are
  deliberate no-leak fixtures; the manifest/deep-link/lifecycle carry only opaque
  ids, enums, relative paths, and timestamps.)

## Next task (paste-ready prompt for M4.7)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 is COMPLETE and
M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI services;
@paios/ui-runtime), M4.3 (responsive conversation; @paios/conversation), M4.4 (device
handoff), M4.5 (approval surface), and M4.6 (installable web app) are DONE — the
Milestone 4 GATE has been demonstrable since M4.5 (same active session controllable on
mobile and desktop, including reconnect and an approval, no desktop-only steps).
Execute the next task: M4.7 — Notification adapter.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4.7 is a user-visible mobile workflow, so rule 7
   (narrow-screen, reconnect, suspension, device-handoff behavior) governs the
   notification UX, with rules 3 (node autonomy: admitted work survives the UI/control
   plane being offline — notifications are a projection, never a source of authority),
   5/6 (no unauthenticated exposure; a notification transport must not widen the
   loopback/authenticated boundary), and especially the redaction rules: notifications
   carry NO sensitive payload — completion/approval/failure signals must be opaque
   ids, enums, counts, and timestamps only (docs/security.md: "session projections,
   logs, and notifications are redacted"). Also rule 8 (projection consumer; one
   source of truth) and rule 9 (keep the system small — prefer no new package).
2. HANDOFF.md — current state; M4.6 done, M4.7 next.
3. ROADMAP.md — the M4.7 row ("Completion/approval/failure notifications without
   sensitive payloads") and the Milestone 4 Gate.
4. docs/security.md (redaction of notifications; no unauthenticated exposure;
   lost-device recovery). Findings M4.6, M4.5, M4.4, M4.3, M4.2, and M4.1. ADR-0005
   (composition boundary — where notification surfaces attach) and ADR-0003 (relay
   boundary). ADR-0004 (grant/approval model — the approval notifications reference).
5. The seams this builds on: @paios/projection-store (the ActivitySummary + the M4.5
   open-approvals sibling projection — the source of completion/approval/failure
   SIGNALS); @paios/ui-runtime read models + the M4.6 install/lifecycle contracts;
   @paios/conversation ConversationView (progress/errors/approvals) and the M4.5
   ApprovalSurface. Decide precisely what a "notification" is as a REDACTED, bounded
   projection over node-owned events (a completion/approval/failure signal with NO
   message body, tool output, event payload, credential, fingerprint, or address —
   only opaque ids, enums, counts, timestamps), derived by the same
   projection-consumer discipline (pure view-model over the read models), tested
   deterministically offline (M4.3/M4.4/M4.5/M4.6 style) — NO live push transport,
   service worker, Web Push wire, socket, timer, React/DOM/jsdom, or toolchain bump.
   The real OS/push delivery is a later shell-assembly concern that consumes the
   redacted contract.

FIRST ACTION: create plans/m4.7-notification-adapter.md following plans/README.md's
template and the M4.3/M4.4/M4.5/M4.6 plan style. Decide the notification contract (the
completion/approval/failure signal shape and its redaction guarantees), where it lands
(a @paios/* addition vs a bounded view-model in @paios/conversation or
@paios/ui-runtime — prefer no new package, rule 9), and the deterministic offline +
mobile acceptance (a notification is produced for completion/approval/failure with no
sensitive payload; it is rebuildable from node events; it fails closed and leaks
nothing; reconnect/suspension behavior).

NON-GOALS (do not implement): the accessibility matrix (M4.8); a live push/Web Push/
service-worker/socket/timer transport, OS notification delivery, remote execution,
delegation, scheduler, or event bus; any sensitive payload (message body, tool output,
event payload, credential, fingerprint, address) in a notification; stock dsh HTTP
exposure or any unauthenticated surface; forking/patching/vendoring dsh; a toolchain
bump. Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 10, 11): write
reference/findings/M4.7-notification-adapter.md; update ROADMAP.md (M4.7 -> done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 25 files / 277 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan.
Commit with a conventional prefix (ui:/docs:). DO NOT rewrite existing history;
origin/codex/foundation is at 80c1c6e and the M3.4-M3.6, M4.1, M4.2, M4.3, M4.4, M4.5,
and M4.6 commits are the only unpushed commits above it.

Work only on M4.7 this session.
```
