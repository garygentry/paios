# Handoff — M4.5 complete (approval surface; M4 gate demonstrable); M4.6 next

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is in progress on
`codex/foundation`.** M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI
services; `@paios/ui-runtime`), M4.3 (responsive conversation; `@paios/conversation`),
M4.4 (device handoff), and **M4.5 (approval surface)** are done. M3 remains complete.

M4.5 delivers the **approval surface** — the Milestone 4 gate's approval clause.
**With it the M4 gate is now demonstrable**: the same active session is controllable
on mobile and desktop, including reconnect (M4.3/M4.4) and an approval (M4.5), with no
desktop-only step. Three M4 tasks remain (M4.6 installable app, M4.7 notifications,
M4.8 accessibility matrix), so the milestone is not fully complete. M4.6 can continue
in this session; the paste-ready prompt is at the bottom.

## What M4.5 built

An in-flight, node-owned approval is projected into a bounded, redaction-safe,
touch-friendly view-model, with approve/deny driven through the **existing**
`approval.respond` planner. It stays a **projection consumer**: the node issues,
decides, dedupes (`requestId`), and enforces the grant; the UI displays and plans —
it never self-approves, widens scope, or invents a resource the event lacks
(`operation` **is** the scope tier; there is no finer node-owned resource field).

The projected approval events already carry operation/expiry/requested-at, but
`@paios/projection-store` folds approvals to **counts only** (its `ActivitySummary`
keeps a tested "no approval id" invariant), so M4.5 adds a **distinct sibling
projection** there rather than widening the summary:

- **`@paios/projection-store`** `src/approvals.ts` — `OpenApproval`
  (`{ approvalId, operation, requestedSeq, requestedAt, expiresAt }`),
  `OpenApprovalsProjection`, a pure order-independent bounded `foldOpenApprovals` /
  `projectOpenApprovals`; `PROJECTION_STORE_LIMITS.openApprovals`; a parallel store
  map behind `getOpenApprovals`, cleared on `rebuild` (repopulates from node ingest).
  `ActivitySummary` is unchanged.
- **`@paios/ui-runtime`** — `ActivityView.getOpenApprovals` seam,
  `projectSessionApprovals`, `UiRuntime.sessionApprovals`.
- **`@paios/conversation`** — `projectApprovalSurface` → `ApprovalSurface`
  (`open`/`presentation`/`pending`) of `ApprovalCard`s (tier, requested-at,
  `expiresAt`, `expiresInMs` **horizon**, `expired`, and approve/deny gated by the
  shared `routingBase` → `planCommand(approval.respond)`); `presentation` is
  `composer-takeover` at phone/tablet and `inline-panel` at desktop; embedded on
  `ConversationView.approvals`. `ControlReason` gains `expired`; shared gating moved
  to `src/gate.ts`. `@paios/protocol` exports `ApprovalOperation`.

## Artifacts changed

- **Additions** (no new package, rule 9): `packages/projection-store/src/approvals.ts`,
  `packages/conversation/src/approval.ts`, `packages/conversation/src/gate.ts`.
- **Edits**: `@paios/protocol` (export `ApprovalOperation`), `@paios/projection-store`
  (`record.ts` limit, `store.ts` map/getter/ingest/rebuild, barrel), `@paios/ui-runtime`
  (`views.ts` seam, `snapshot.ts`/`runtime.ts` helpers, barrel), `@paios/conversation`
  (`view.ts` embed + gate extraction, `errors.ts` unchanged, barrel).
- **Tests**: `tests/approval-surface.test.ts` (10, offline M3.6-style); +3
  open-approvals cases in `tests/projection-store.test.ts`;
  `tests/device-handoff.test.ts` updated for the now-surfaced approval detail.
- **Docs**: `reference/findings/M4.5-approval-surface.md`; `plans/m4.5-approval-surface.md`;
  `plans/README.md`, `ROADMAP.md` (M4.5 → done), this handoff. `packages/README.md`
  unchanged (no new package).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e`
(M3.3); the unpushed commits above it are M3.4 (`a9657d9`), M3.5 (`0258020`),
M3.6 (`be78fac`), M4.1 (`6ee8dcb`), M4.2 (`15a1a56`), M4.3 (`4d255ba`), M4.4
(`64b38af`), and this M4.5 commit (run `git log --oneline` for its hash). M4.5 adds
three modules + one test file; no dsh dependency, no toolchain bump, no lockfile
change.

## Validation

- `pnpm test`: **24 files / 264 tests pass** (M4.4 baseline 23 / 251; +1 file /
  +13 tests).
- `pnpm typecheck` / `pnpm build`: pass for the root and all nineteen private
  packages.
- `git diff --check`: clean. Active-change scan: no credential, private key,
  portable path, runtime state, socket, or timer; the additions hold no dsh
  dependency and no network/DOM surface. (Test body sentinels are deliberate
  no-leak fixtures; the surfaced `approvalId`/`operation` are redaction-safe, the
  same class as the session/node ids.)

## Next task (paste-ready prompt for M4.6)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 is COMPLETE and
M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI services;
@paios/ui-runtime), M4.3 (responsive conversation; @paios/conversation), M4.4 (device
handoff), and M4.5 (approval surface) are DONE — the Milestone 4 GATE is now
demonstrable (same active session controllable on mobile and desktop, including
reconnect and an approval, no desktop-only steps). Execute the next task: M4.6 —
Installable web app.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4.6 is a user-visible mobile workflow, so rule 7
   (narrow-screen, reconnect, suspension, device-handoff behavior) governs the
   install/lifecycle UX, with rules 3 (node autonomy: admitted work survives the
   UI/control plane being offline — an installed shell must NOT cache node authority
   or session logs), 6 (no unauthenticated exposure — cached assets/deep links must
   not widen the loopback/authenticated-transport boundary), and 8 (projection
   consumer; one source of truth — nothing durable in the app that isn't rebuildable
   from the node/control plane). Also execution and commit conventions.
2. HANDOFF.md — current state; M4.5 done, M4.6 next.
3. ROADMAP.md — the M4.6 row ("Manifest, icons, safe caching, deep links, and
   lifecycle behavior") and the Milestone 4 Gate.
4. ADR-0005 (composition boundary — the reused dsh-client-web boot kernel and the
   __DSH_BOOT__/BootSeams.loadBundle transport are where install/caching attach) and
   ADR-0003 (gateway relay; loopback/authenticated-transport boundary). Findings
   M4.5, M4.4, M4.3, M4.2, and reference/findings/M4.1-dsh-client-extension-spike.md.
   docs/security.md (redaction; no unauthenticated exposure; lost-device recovery)
   and docs/architecture/overview.md.
5. The seams this builds on: @paios/ui-runtime SnapshotSource renderer seam and the
   projection-consumer read models; @paios/conversation ConversationView (layout /
   resume / approvals) and deriveHandoff/parseHandoffTicket (deep-link/handoff
   targets). Decide precisely what "installable" means WITHOUT a live wire/service
   worker network surface (rule 6) and WITHOUT caching node-owned authority/logs
   (rules 3, 8) — a manifest/icons/lifecycle contract and a SAFE caching policy
   (shell/static only; projections always re-derived from the node), plus deep links
   that resolve to a session/handoff through the same routing/handoff seams, tested
   deterministically offline in the M4.3/M4.4/M4.5 discipline (pure view-model + the
   SnapshotSource seam) — NO React/DOM/jsdom harness and NO toolchain bump unless a
   later task deliberately introduces and records one.

FIRST ACTION: create plans/m4.6-installable-web-app.md following plans/README.md's
template and the M4.3/M4.4/M4.5 plan style. Decide the manifest/lifecycle/deep-link
contract, the safe-caching boundary (what may be cached vs what must always come from
the node), where it lands (a @paios/* addition vs a bounded manifest/lifecycle
view-model in @paios/conversation or @paios/ui-runtime — prefer no new package,
rule 9), and the deterministic offline + mobile acceptance (install/lifecycle,
deep-link resolution to a session/handoff, reconnect/suspension, and fail-closed
refusal to cache authority or expose an unauthenticated surface).

NON-GOALS (do not implement): notifications (M4.7), the accessibility matrix (M4.8); a
live gateway/socket/timer/service-worker network transport, remote execution,
delegation, scheduler, or event bus; caching node credentials, canonical session
logs, or any node-owned authority; stock dsh HTTP exposure or any unauthenticated
surface; forking/patching/vendoring dsh; a toolchain bump. Keep the system small
(rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 10, 11): write
reference/findings/M4.6-installable-web-app.md; update ROADMAP.md (M4.6 -> done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 24 files / 264 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan.
Commit with a conventional prefix (ui:/docs:). DO NOT rewrite existing history;
origin/codex/foundation is at 80c1c6e and the M3.4-M3.6, M4.1, M4.2, M4.3, M4.4, and
M4.5 commits are the only unpushed commits above it.

Work only on M4.6 this session.
```
