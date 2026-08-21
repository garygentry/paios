# Handoff — Milestone 4 COMPLETE (M4.8 accessibility/mobile matrix); M5.1 next (new milestone)

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is FULLY COMPLETE on `codex/foundation`.**
All of M4.1 (dsh client-extension spike; ADR-0005), M4.2 (`@paios/ui-runtime`), M4.3
(`@paios/conversation` responsive conversation), M4.4 (device handoff), M4.5 (approval
surface), M4.6 (installable web app), M4.7 (notification adapter), and **M4.8 (accessibility
and mobile matrix)** are done. M0–M3 remain complete.

The **Milestone 4 gate is met**: the same active remote session is fully controllable on
mobile and desktop, including reconnect and an approval, without desktop-only steps — and
that controllability is now a **tested accessibility/mobile contract** (NFR-09).

**Per AGENTS.md rule 13 (milestone gate completed), continue in a NEW session.** The next
task is **M5.1 — Coding workspace plugin**, the first task of Milestone 5 (remote coding
vertical slice). The self-contained, paste-ready M5.1 prompt is at the bottom of this file.

## What M4.8 built

The accessibility and mobile matrix as **pure contracts and view-models** — a projection
of the *already-projected* `ConversationView` — tested deterministically offline (no real
DOM/jsdom, React harness, browser, screen reader, socket, or timer). No new package
(rule 9), beside the M4.5/M4.7 view-models.

- **`@paios/conversation`** `src/accessibility.ts` — `projectAccessibilityView(view, feed?)`
  → `AccessibilityView`. Its key decision is to consume the visible `ConversationView`
  (and optional M4.7 `NotificationFeed`) rather than the raw `UiRuntimeViews`, so each
  control's keyboard/touch `operable` state **is** the M4.3 `ControlState.enabled` gate —
  touch and keyboard share one gate, and the accessible surface cannot diverge from the
  dispatchable one (rule 8). It exposes: a responsive `focusOrder` (`[prompt, steer,
  interrupt, ...approval pairs]`, or under a phone/tablet approval composer-takeover the
  `approve`/`deny` pairs lead + the commandeered `prompt` drops out + `managedFocus =
  'approve'`); `Landmark` ARIA roles with conversation-primary reading order (`sidebar`/
  `details` `onPrimaryAxis` only when inline, off-axis as a compact drawer/sheet);
  redaction-safe accessible names (verb + M4.5 operation **tier** only); a disabled control
  that stays `focusable` and carries its `disabledReason` (aria-disabled hint);
  `MIN_TOUCH_TARGET_PX = 44`; and one priority-ordered screen-reader `announcement`
  (assertive for unknown-session/degraded/approval/failure; polite for reconnect/
  catching-up/completion/working; tier the only variable substring). It holds **no
  authority** — no grant, dispatch, caller, clock, or routing — and is fail-closed
  (`invalid-query` when a `feed` names a different session/node; unknown session ⇒
  conversation-only landmark + empty focus order + `unknown-session` announcement).

## Artifacts changed

- **Additions** (no new package, rule 9): `packages/conversation/src/accessibility.ts`.
- **Edits**: `@paios/conversation` barrel (`index.ts`).
- **Tests**: `tests/accessibility-matrix.test.ts` (13, offline M4.4/M4.5/M4.7-style).
- **Docs**: `reference/findings/M4.8-accessibility-mobile-matrix.md`;
  `plans/m4.8-accessibility-mobile-matrix.md`; `plans/README.md`, `ROADMAP.md` (M4.8 → done
  + Milestone 4 complete), this handoff. `packages/README.md` unchanged (no new package).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4 (`a9657d9`), M3.5 (`0258020`), M3.6 (`be78fac`), M4.1
(`6ee8dcb`), M4.2 (`15a1a56`), M4.3 (`4d255ba`), M4.4 (`64b38af`), M4.5 (`147cc85`), M4.6
(`cb917dc`), M4.7 (`19b4b88`), the M4.7 handoff note (`73372b8`), and M4.8 (this session).
M4.8 adds one module + one test file; no dsh dependency, no toolchain bump, no lockfile
change.

## Validation

- `pnpm test`: **27 files / 300 tests pass** (M4.7 baseline 26 / 287; +1 file / +13 tests,
  all in `accessibility-matrix`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all nineteen private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, portable
  path, runtime state, socket, or timer; the addition holds no dsh dependency and no
  network/DOM/screen-reader surface. (The accessibility view carries only ids, enums, the
  operation tier, fixed labels, and the touch constant; the no-leak test asserts no
  message/error body, credential, fingerprint, address, `requestId`, or `approvalId`.)

## Next task (paste-ready prompt for M5.1 — NEW milestone, NEW session)

```
Continue the paios roadmap on branch codex/foundation. Milestone 4 (mobile-first
application shell) is FULLY COMPLETE — all of M4.1–M4.8 are done, and the M4 gate is met
(the same active remote session is controllable on mobile and desktop, including reconnect
and an approval, with no desktop-only steps, now as a tested accessibility/mobile
contract). Begin Milestone 5 (remote coding vertical slice) with its FIRST task: M5.1 —
Coding workspace plugin.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M5.1 is the first user-visible *coding* workflow, so rule 7
   (mobile: narrow-screen, reconnect, suspension, device-handoff must be defined AND
   tested — reuse the M4.8 accessibility contract), rules 3/5 (node autonomy; security/
   approvals stay on — inspect/edit are one tier, commit/push/PR are separately gated,
   which M5.3 formalizes), rules 6/8 (no unauthenticated exposure; one source of truth —
   the node owns repos/sessions/diffs/test status, the UI projects them), and rule 9
   (prefer NO new package; fold into @paios/conversation / @paios/ui-runtime) all govern.
2. HANDOFF.md — current state; Milestone 4 complete, M5.1 next.
3. ROADMAP.md — the M5.1 row ("Repo/session selection, conversation, files/context, diff,
   test status") and the Milestone 5 Gate ("remote coding works as a coherent product
   flow, not a collection of manual dsh commands"). Read the whole M5 table (M5.2 worktree
   lifecycle, M5.3 tool policy, M5.4 structured activity, M5.5 mobile-to-desktop scenario,
   M5.6 failure recovery) so M5.1's contracts leave room for them.
4. docs/mvp.md (the coding scenario steps M5 must reproduce), docs/vision.md,
   docs/architecture/overview.md + mobile-ui.md, docs/security.md (redaction; approvals;
   no unauthenticated exposure), and ADR-0003/0004/0005. Findings M4.1–M4.8 (the reused
   composition kernel, the M3 read models, and the M4 view-models M5.1 builds the coding
   surface on top of).
5. The seams M5.1 builds on: @paios/ui-runtime (caller context, node/session nav,
   connection state, event projection, fail-closed planCommand), @paios/conversation
   (ConversationView, ApprovalSurface, NotificationFeed, AccessibilityView), the M1.3
   workspace catalog / M3.1 registry / M3.2 session-directory read models, and the M2.1
   protocol events. Decide what "coding workspace plugin" is as DETERMINISTIC, OFFLINE
   contracts/view-models in the M4.3–M4.8 discipline — repo/session selection, a
   files/context view, a diff summary, and a test-status view-model — WITHOUT a real DOM/
   jsdom, React harness, git process, test runner, socket, timer, or toolchain bump, and
   WITHOUT inventing execution authority (the UI projects and plans; the node inspects/
   edits/tests/commits). Prefer folding into @paios/conversation / @paios/ui-runtime over a
   new package (rule 9); add a package only if a genuinely new datum/boundary justifies it,
   with the rationale recorded.

FIRST ACTION: create plans/m5.1-coding-workspace-plugin.md following plans/README.md's
template and the M4.3–M4.8 plan style. Decide the coding-surface contracts (repo/session
selection over the workspace catalog + session directory; a redaction-safe files/context
and diff-summary view-model; a test-status view-model — all projections carrying ids/
enums/counts/paths-as-opaque-ids, never file contents or secrets unless the node already
exposes them redaction-safely), where each lands (a @paios/* addition vs a bounded
view-model in @paios/conversation or @paios/ui-runtime — prefer no new package), and the
deterministic offline acceptance (selection, files/diff/test-status projection,
rebuildable + fail-closed + no-leak, and the rule-7 mobile matrix via the M4.8
accessibility contract).

NON-GOALS (do not implement): a real DOM/jsdom, React component harness, browser, git
process, or test runner; live command execution, worktree creation (M5.2), commit/push/PR
gating (M5.3), or structured tool-output streaming (M5.4) beyond the read/plan contracts;
remote execution, delegation, a scheduler, or an event bus; any file content, secret, or
credential in a projection; stock dsh HTTP exposure or any unauthenticated surface;
forking/patching/vendoring dsh; a toolchain bump. Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 7, 10, 11): write
reference/findings/M5.1-coding-workspace-plugin.md; update ROADMAP.md (M5.1 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 27 files / 300 tests), link checks, git diff
--check, and the active-change credential/private-key/runtime/path scan. Commit with a
conventional prefix (ui:/docs:). M5.1 does NOT complete the Milestone 5 gate, so rule 13
does not apply yet — keep working through M5 tasks per the roadmap. DO NOT rewrite existing
history; origin/codex/foundation is at 80c1c6e and the M3.4–M3.6 and M4.1–M4.8 commits are
the only unpushed commits above it.

Work only on M5.1 this session.
```
