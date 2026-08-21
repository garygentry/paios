# Handoff — M4.3 complete (responsive conversation); M4.4 next

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is in progress on
`codex/foundation`.** M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI
services; `@paios/ui-runtime`), and **M4.3 (responsive conversation;
`@paios/conversation`)** are done. M3 remains complete.

M4.3 delivered `@paios/conversation` — the first **user-visible** UI workflow, and
the responsive conversation surface ADR-0005 named. It is a **pure, framework-free,
projection-consumer** view-model over the M4.2 runtime: no React/DOM/jsdom/CSS, no
socket/timer, no wire, no execution authority, no toolchain bump. M4.4 can continue
in this session; the paste-ready prompt is at the bottom.

## What M4.3 built

`@paios/conversation` composes the five M4.2 surfaces into **one per-session
`ConversationView`** at a given viewport and exposes it on the M4.2
`SnapshotSource<T>` seam (the `getSnapshot`/`subscribe` shape the reused
`dsh-client-web-react` renderer binds React hooks to). React binding stays a
renderer concern — the paios deliverable is the presentation-neutral, tested state
the renderer consumes:

- **Responsive layout** — `layoutFor(viewport)`: a total, fail-closed concession
  chain filling the `sidebar`/`conversation`/`details` topology `dsh-client-ui-layout`
  declares but never proved. At phone width sidebar → `drawer`, details → `sheet`,
  conversation primary, composer docked (breakpoints 640/1024px).
- **Stream / progress / errors** — redaction-safe from the `ActivitySummary` (counts,
  `activity`, `openApprovals` count, `errors`, `sourceSeq`); a single derived
  `progress` = `reconnecting` (link not fresh — the mobile reconnect state) /
  `catching-up` (cursor lags — the suspension/resume state) / `running` / `idle`.
- **Reconnect + suspension** — per-node connection `freshness` (via M3's
  `connectionFreshnessOf`) drives a `reconnecting` notice and disables dispatch even
  on a directory-`routable` session; the reconnect cursor (`lastAppliedSeq`/
  `caughtUp`) is surfaced as `resume` readiness.
- **Controls** — prompt/steer/interrupt gated by the **same M4.2 `planCommand`** the
  UI dispatches through (enabled ⇒ dispatchable), plus live-freshness and
  `activity === 'running'` gates. Disabled controls carry the exact reason
  (`no-caller`/`unknown-session`/`archived`/`stale`/`unreachable`/`connection-stale`/
  `not-running`). A reconnecting or mid-catch-up phone is never handed an enabled
  Send against a stale/wrong-owner node (rule 7, fail-closed).
- **Dispatch + seam** — `planConversationCommand` is a thin delegate to `planCommand`
  (no re-implemented routing, no added authority); `ConversationController` is an
  injected-clock `SnapshotSource` with a bare listener registry (no timer/socket).

## Artifacts changed

- **Package** `packages/conversation/` (`layout`, `view`, `command`, `controller`,
  `errors`, `index`; `package.json`/`tsconfig.json` mirroring `@paios/ui-runtime`).
- **Test** `tests/conversation.test.ts` (20 deterministic offline tests).
- **Finding** `reference/findings/M4.3-responsive-conversation.md`.
- **Plan** `plans/m4.3-responsive-conversation.md`; `plans/README.md`,
  `packages/README.md`, `ROADMAP.md` (M4.3 → done), this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e`
(M3.3); the unpushed commits above it are M3.4 (`a9657d9`), M3.5 (`0258020`),
M3.6 (`be78fac`), M4.1 (`6ee8dcb`), M4.2 (`15a1a56`), and this M4.3 commit (run
`git log --oneline` for its hash). M4.3 adds one package + one test; no dsh
dependency, no toolchain bump, no lockfile change beyond linking the new workspace
package.

## Validation

- `pnpm test`: **22 files / 244 tests pass** (M4.2 baseline 21 / 224; +1 file /
  +20 tests).
- `pnpm typecheck` / `pnpm build`: pass for the root and all nineteen private
  packages.
- `git diff --check`: clean. Active-change scan: no credential, private key,
  portable path, runtime state, socket, or timer (only the intentional no-leak
  `SECRET` fixture and a comment asserting the absence); the package holds no dsh
  dependency and no network/DOM surface.

## Next task (paste-ready prompt for M4.4)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 is COMPLETE and
M4.1 (dsh client-extension spike; ADR-0005), M4.2 (shared UI services;
@paios/ui-runtime), and M4.3 (responsive conversation; @paios/conversation) are
DONE. Execute the next task: M4.4 — Device handoff.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4.4 is a user-visible mobile workflow, so rule 7
   (define and test narrow-screen, reconnect, suspension, AND device-handoff
   behavior) is central — device handoff is the rule-7 behavior M4.3 explicitly
   deferred. Rules 3 (node autonomy: the node owns the one session event order),
   4 (local authority), 6 (no unauthenticated exposure), and 8 (projection
   consumer, one source of truth per datum) also bind. Also execution and commit
   conventions.
2. HANDOFF.md — current state; M4.3 done, M4.4 next.
3. ROADMAP.md — the M4.4 row ("Start on mobile and continue on desktop with one
   session event order") and the Milestone 4 Gate ("the same active remote session
   is fully controllable on mobile and desktop, including reconnect and an
   approval, without desktop-only steps").
4. ADR-0005 (composition boundary), Finding M4.3, Finding M4.2, and
   reference/findings/M4.1-dsh-client-extension-spike.md. docs/architecture/
   overview.md ("MVP transport path": reconnect presents the last node event
   sequence applied by the client; the node serves the durable gap + a live tail
   and reconciles overlap — this is the handoff mechanism at the protocol level).
5. The M4.3 surface this builds on: @paios/conversation's ConversationView.resume
   (lastAppliedSeq/caughtUp — the reconnect cursor surfaced as resume readiness),
   its SnapshotSource seam, and the M4.2 @paios/ui-runtime projectSubscription /
   SubscriptionState (M2.4 resume contract) and connection state. M3
   @paios/session-directory is the one owner mapping a session to its node.

WHAT M4.4 IS: prove that a session STARTED on one device (mobile) is CONTINUED on
another (desktop) under ONE node-owned session event order — a second client
resumes from the M2.4 cursor (afterSeq / lastAppliedSeq) with no gap or duplicate,
sees the same activity projection, and can dispatch, WITHOUT any desktop-only step.
Keep it a projection consumer: the node owns the canonical event order and the
session↔node mapping (M3.2); the UI/handoff holds no second source of truth and
invents no cross-device session state. Freshness stays a staleness horizon, never a
liveness claim. Prefer a tested seam + deterministic offline acceptance over UI
chrome, exactly as M4.3 did (pure view-model + SnapshotSource; NO React/DOM/jsdom
harness and NO toolchain bump unless a later task deliberately introduces and
records one).

FIRST ACTION: create plans/m4.4-device-handoff.md following plans/README.md's
template and the M4.3 plan's style. Decide precisely the handoff contract (how two
device clients share one node-owned event order via the M2.4 cursor; what
"continue without a desktop-only step" means as testable data), what — if anything
— is a new @paios package vs an addition to @paios/conversation or the M4.2
runtime, and the deterministic offline acceptance (start-on-mobile /
continue-on-desktop, resume-with-no-gap-or-duplicate, same event order, reconnect
during a turn, and an approval visible on both — the gate's cross-device
controllability).

NON-GOALS (do not implement): the approval SURFACE detail (M4.5 — M4.4 only proves
an in-flight approval is VISIBLE and actionable on both devices, not the composer-
takeover/duration panel); installable app (M4.6), notifications (M4.7), the
accessibility matrix (M4.8); a live gateway/socket/timer transport, remote
execution, delegation, scheduler, or event bus; stock dsh HTTP exposure or any
unauthenticated surface; forking/patching/vendoring dsh; a toolchain bump. Keep the
system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 10, 11): write
reference/findings/M4.4-device-handoff.md; update ROADMAP.md (M4.4 -> done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 22 files / 244 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan.
Commit with a conventional prefix (ui:/docs:). DO NOT rewrite existing history;
origin/codex/foundation is at 80c1c6e and the M3.4–M3.6, M4.1, M4.2, and M4.3
commits are the only unpushed commits above it.

Work only on M4.4 this session.
```
