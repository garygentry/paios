# Handoff — M4.4 complete (device handoff); M4.5 next

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is in progress on
`codex/foundation`.** M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI
services; `@paios/ui-runtime`), M4.3 (responsive conversation; `@paios/conversation`),
and **M4.4 (device handoff)** are done. M3 remains complete.

M4.4 added **device handoff** to `@paios/conversation` — a bounded, credential-free
`HandoffTicket` plus a two-device integrated acceptance — proving a session started
on mobile continues on desktop under one node-owned event order. No new package
(rule 9), no wire, no DOM, no toolchain bump. M4.5 can continue in this session; the
paste-ready prompt is at the bottom.

## What M4.4 built

Device handoff is **not a new authority, a second event order, or a copy of the log**:
the node owns one canonical event order (M2.4) and two devices folding it converge
(M3.4 order-independence), so handoff is the M2.4 reconnect cursor (surfaced as
`ConversationView.resume` in M4.3) carried across a device boundary as a bounded
ticket. Added to `@paios/conversation` (`src/handoff.ts`):

- **`HandoffTicket`** = `{ handoffVersion, sessionId, nodeId, lastAppliedSeq }` — the
  session to continue, its authoritative owner, and the revision the sender reached.
  No caller, credential, endpoint, or event body.
- **`deriveHandoff(view)`** — a device's portable ticket (`undefined` for an
  unresolved session); **`parseHandoffTicket`** — a `strictObject` fail-closed parse
  (`invalid-handoff`); **`meetsHandoffFloor(ticket, sourceSeq)`** — the cross-device
  continuity floor (the cursor is a floor to reach, **never** the receiver's
  `afterSeq`; a fresh device cold-replays the order from the start).

The receiver still routes through M3.2/M3.5 and the node still authorizes and
dedupes — a stale/stolen ticket cannot act.

## Artifacts changed

- **Package addition** `packages/conversation/src/handoff.ts` (+ `invalid-handoff`
  in `errors.ts`, exports in `index.ts`). No new package.
- **Test** `tests/device-handoff.test.ts` (7 integrated offline tests, M3.6 style:
  two device clients, own `ConnectionManager` + `ProjectionStore`, shared
  registry/directory, one node-owned event order ending on an in-flight approval).
- **Finding** `reference/findings/M4.4-device-handoff.md`.
- **Plan** `plans/m4.4-device-handoff.md`; `plans/README.md`, `ROADMAP.md` (M4.4 →
  done), this handoff. `packages/README.md` unchanged (no new package).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e`
(M3.3); the unpushed commits above it are M3.4 (`a9657d9`), M3.5 (`0258020`),
M3.6 (`be78fac`), M4.1 (`6ee8dcb`), M4.2 (`15a1a56`), M4.3 (`4d255ba`), and this
M4.4 commit (run `git log --oneline` for its hash). M4.4 adds one module + one test;
no dsh dependency, no toolchain bump, no lockfile change.

## Validation

- `pnpm test`: **23 files / 251 tests pass** (M4.3 baseline 22 / 244; +1 file /
  +7 tests).
- `pnpm typecheck` / `pnpm build`: pass for the root and all nineteen private
  packages.
- `git diff --check`: clean. Active-change scan: no credential, private key,
  portable path, runtime state, socket, or timer; the addition holds no dsh
  dependency and no network/DOM surface. (Test body sentinels are deliberate
  no-leak fixtures.)

## Next task (paste-ready prompt for M4.5)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 is COMPLETE and
M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI services;
@paios/ui-runtime), M4.3 (responsive conversation; @paios/conversation), and M4.4
(device handoff) are DONE. Execute the next task: M4.5 — Approval surface.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4.5 is a user-visible mobile workflow, so rule 7
   (touch/narrow-screen, reconnect, suspension behavior) applies to the approval
   UX, with rules 3 (node autonomy: the node owns approval issuance and outcome),
   4/5 (local authority; security stays on — the UI cannot widen or self-approve a
   grant), 6 (no unauthenticated exposure), and 8 (projection consumer, one source
   of truth — approvals are node-owned). Also execution and commit conventions.
2. HANDOFF.md — current state; M4.4 done, M4.5 next.
3. ROADMAP.md — the M4.5 row ("Operation/resource/grant duration visible and
   touch-friendly") and the Milestone 4 Gate (the same active session controllable
   on mobile and desktop INCLUDING AN APPROVAL, without desktop-only steps).
4. ADR-0005 (composition boundary — the stock dsh-client-ui-conversation approval
   composer-takeover is the reference/selective-adopt target), Findings M4.4, M4.3,
   M4.2, and reference/findings/M4.1-dsh-client-extension-spike.md. docs/security.md
   and ADR-0004 for the grant/approval model (node-issued grants, operation tiers,
   approval freshness). docs/architecture/overview.md.
5. The seams this builds on: @paios/conversation ConversationView.approvals (the
   open-approvals COUNT M4.3/M4.4 surfaced) and planConversationCommand /
   planCommand for approval.respond (approve|deny) — already proven dispatchable on
   both devices in M4.4. @paios/projection-store ActivitySummary
   (approvalsRequested/approvalsResolved/openApprovals) and the M2.1 approval event
   shape (approval.requested carries approvalId/operation/expiresAt; approval.outcome
   carries the decision). @paios/protocol approval.respond command.

WHAT M4.5 IS: the approval surface — project the node-owned in-flight approval(s)
for a session into a bounded, redaction-safe, TOUCH-FRIENDLY view-model (operation,
resource/scope, requested-at, and grant DURATION/expiry — an expiry horizon, never a
liveness claim), and drive approve/deny through the EXISTING fail-closed
approval.respond dispatch seam (M4.2 planCommand). Keep it a projection consumer:
the node ISSUES the approval, decides the outcome, and enforces the grant; the UI
only DISPLAYS the request and PLANS the response. The UI must not self-approve,
widen scope, or assert a grant the node did not issue (rules 4, 5, 8). Follow M4.3's
discipline: a pure, framework-free view-model + the SnapshotSource seam, tested
deterministically offline — NO React/DOM/jsdom harness and NO toolchain bump unless
a later task deliberately introduces and records one. Decide whether the projected
approval events currently carry enough (operation/resource/expiry) redaction-safely
via the projection store, or whether a bounded approval projection must be added
(and where — @paios/conversation vs @paios/ui-runtime vs @paios/projection-store);
prefer reusing existing redaction-safe projections over widening them.

FIRST ACTION: create plans/m4.5-approval-surface.md following plans/README.md's
template and the M4.3/M4.4 plan style. Decide precisely the approval view-model
contract (operation/resource/requested-at/expiry, and the touch-friendly
approve/deny affordance gated by planCommand), what — if anything — is new vs an
addition to @paios/conversation, and the deterministic offline + mobile acceptance
(touch target, narrow-screen, expiry horizon, reconnect while an approval is open,
and fail-closed refusal to self-approve/widen).

NON-GOALS (do not implement): installable app (M4.6), notifications (M4.7), the
accessibility matrix (M4.8 — M4.5 defines touch behavior but the full a11y matrix is
M4.8); a live gateway/socket/timer transport, remote execution, delegation,
scheduler, or event bus; issuing/widening a grant or any client-side authorization;
stock dsh HTTP exposure or any unauthenticated surface; forking/patching/vendoring
dsh; a toolchain bump. Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 10, 11): write
reference/findings/M4.5-approval-surface.md; update ROADMAP.md (M4.5 -> done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 23 files / 251 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan.
Commit with a conventional prefix (ui:/docs:). DO NOT rewrite existing history;
origin/codex/foundation is at 80c1c6e and the M3.4–M3.6, M4.1, M4.2, M4.3, and M4.4
commits are the only unpushed commits above it.

Work only on M4.5 this session.
```
