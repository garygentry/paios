# Handoff — M4.2 complete (shared UI services); M4.3 next

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is in progress on
`codex/foundation`.** M4.1 (dsh client-extension spike; ADR-0005) and **M4.2
(shared UI services)** are done. M3 remains complete.

M4.2 delivered `@paios/ui-runtime` — the paios-owned client runtime standard kit
ADR-0005 reserves beneath the reused dsh slot system and above the transport. It
is a **pure, framework-free, projection-consumer** package: no React/DOM, no
socket/timer, no wire, no execution authority. M4.3 can continue in this session;
the paste-ready prompt is at the bottom.

## What M4.2 built

`@paios/ui-runtime` binds the five M3 read models plus a caller context and
exposes the five M4.2 surfaces, then stops:

- **Auth** — `parseCallerContext`: a bounded, `strictObject`, credential-rejecting
  caller carrying only references the gateway relays (ADR-0003) — `userId`,
  `deviceId`, optional `sessionContextId`/`grantId`/`delegationId`/`requestId`/
  `traceId`. No credential material enters the runtime; it cannot widen a grant.
- **Node/session navigation + connection state** — `projectUiSnapshot`: one
  id-sorted, deterministic `UiSnapshot` reusing the M3 `reachabilityOf`,
  `routabilityOf`, and `connectionFreshnessOf` classifiers (freshness is a
  staleness horizon, never a liveness claim). Endpoints appear only when reachable.
- **Event projection** — `projectSessionActivity` (the store's redaction-safe
  `ActivitySummary`) and `projectSubscription` (the `lastAppliedSeq`/`caughtUp`
  reconnect cursor for mobile resume with no gap/duplicate).
- **Commands** — `planCommand`: locates a session command's destination via
  `resolveRoute`, checks the declared owner, and yields endpoints + caller **only**
  when `dispatchable`. Fail-closed outcomes as data (`no-caller`,
  `invalid-command`, `node-mismatch`, `unknown-session`, `archived`, `stale`,
  `unreachable`); only a bad clock throws. It never executes — the node authorizes
  and dedupes.

`UiRuntime` is the thin binding class; `SnapshotSource<T>` = `{ getSnapshot;
subscribe }` is the framework-free renderer seam the reused `dsh-client-web-react`
binds hooks to.

## Artifacts changed

- **Package** `packages/ui-runtime/` (`caller`, `views`, `snapshot`, `command`,
  `runtime`, `index`; `package.json`/`tsconfig.json` mirroring `@paios/routing`).
- **Test** `tests/ui-runtime.test.ts` (17 deterministic offline tests).
- **Finding** `reference/findings/M4.2-shared-ui-services.md`.
- **Plan** `plans/m4.2-shared-ui-services.md`; `plans/README.md`,
  `packages/README.md`, `ROADMAP.md` (M4.2 → done), this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e`
(M3.3); the unpushed commits above it are M3.4 (`a9657d9`), M3.5 (`0258020`),
M3.6 (`be78fac`), M4.1 (`6ee8dcb`), and this M4.2 commit (run `git log --oneline`
for its hash). M4.2 adds one package + one test; no dsh dependency, no toolchain
bump, no lockfile change beyond linking the new workspace package.

## Validation

- `pnpm test`: **21 files / 224 tests pass** (M4.1 baseline 20 / 207; +1 file /
  +17 tests).
- `pnpm typecheck` / `pnpm build`: pass for the root and all eighteen private
  packages.
- `git diff --check`: clean. Active-change scan: no credential, private key,
  portable path, runtime state, socket, or timer; the package holds no dsh
  dependency and no network surface.

## Next task (paste-ready prompt for M4.3)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 is COMPLETE and
M4.1 (dsh client-extension spike; ADR-0005) and M4.2 (shared UI services;
@paios/ui-runtime) are DONE. Execute the next task: M4.3 — Responsive conversation.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4.3 is the first user-visible UI workflow, so rule 7
   (mobile is an acceptance target: define and test narrow-screen, reconnect,
   suspension, and device-handoff behavior) is central, with rules 1 (reuse dsh
   client modules/UI slots over documented seams; never fork/patch/vendor), 3
   (node autonomy), 6 (no unauthenticated exposure), and 8 (projection consumer,
   not a second authority). Also execution and commit conventions.
2. HANDOFF.md — current state; M4.2 done, M4.3 next.
3. ROADMAP.md — the M4.3 row ("Stream, prompt, steer, interrupt, progress, and
   errors at phone widths") and the Milestone 4 Gate.
4. ADR-0005 (the composition boundary), Finding M4.2, and
   reference/findings/M4.1-dsh-client-extension-spike.md. docs/architecture/
   overview.md ("Purpose-built UI applications", "MVP transport path").
5. @paios/ui-runtime (the M4.2 standard kit this task renders): UiSnapshot,
   ActivitySummary, SubscriptionState (reconnect cursor), CommandPlan/planCommand,
   and the framework-free SnapshotSource seam. The reused dsh composition kernel
   is dsh-client-web/-modules/-ui-slots/-web-react/-ui-primitives.

WHAT M4.3 IS: the responsive conversation surface — bind the reused
dsh-client-web-react slot renderer's hooks to the @paios/ui-runtime SnapshotSource
seam and render stream/prompt/steer/interrupt/progress/errors at phone widths,
dispatching through the CommandPlan surface. dsh-client-ui-layout owns the
narrow-viewport concession chain but proves NO acceptance case (Finding M4.1), so
mobile acceptance (narrow-screen, reconnect, suspension) is paios-owned and MUST
be defined and tested here (rule 7). Keep the runtime a projection consumer; the
node stays the execution authority.

FIRST ACTION: create plans/m4.3-responsive-conversation.md following
plans/README.md's template and the M4.2 plan's style. Decide precisely which stock
conversation/layout pieces are adopted vs rebuilt for mobile (per ADR-0005's
"selective adopt"), the SnapshotSource wiring, and the narrow-screen/reconnect/
suspension acceptance. Prefer a tested seam + acceptance over UI chrome where the
test discipline allows; if real DOM/component testing is required, introduce the
minimal harness deliberately and record it.

NON-GOALS (do not implement): device handoff (M4.4), the approval surface (M4.5),
installable app (M4.6), notifications (M4.7), the accessibility matrix (M4.8); a
live gateway/socket transport, remote execution, delegation, scheduler, or event
bus; stock dsh HTTP exposure or any unauthenticated surface; forking/patching/
vendoring dsh; a toolchain bump. Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 10, 11): write
reference/findings/M4.3-responsive-conversation.md; update ROADMAP.md (M4.3 ->
done), plans/README.md, packages/README.md (if a package lands), and HANDOFF.md;
run pnpm typecheck, pnpm build, pnpm test (baseline 21 files / 224 tests), link
checks, git diff --check, and the active-change credential/private-key/runtime/
path scan. Commit with a conventional prefix (ui:/docs:). DO NOT rewrite existing
history; origin/codex/foundation is at 80c1c6e and the M3.4–M3.6, M4.1, and M4.2
commits are the only unpushed commits above it.

Work only on M4.3 this session.
```
