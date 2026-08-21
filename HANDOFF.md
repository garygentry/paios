# Handoff — M5.3 COMPLETE (coding tool policy); M5.4 next (structured activity)

**Last updated:** 2026-08-21

## Current state

**Milestone 5 (remote coding vertical slice) is in progress on `codex/foundation`.**
M5.1 (coding workspace plugin), M5.2 (worktree lifecycle), and M5.3 (coding tool policy)
are **done**. Milestones 0–4 remain complete (the M4 gate is met: the same active remote
session is controllable on mobile and desktop, including reconnect and an approval, as a
tested accessibility/mobile contract).

M5.3 delivered the **coding tool policy** — which coding tools a node authorizes inside
an isolated worktree, and how commit/push/PR are separately gated — as a **pure,
deterministic, offline, node-local contract**, as a **new package**
`@paios/coding-tool-policy` (rule 9 justified). No real git process, filesystem, or tool
execution; no dsh dependency, no protocol event, no toolchain bump; weakens no existing
enforcement (rule 5).

**M5.3 does NOT complete the Milestone 5 gate, so AGENTS.md rule 13 does not apply.**
The next task is **M5.4 — Structured activity**. The paste-ready M5.4 prompt is at the
bottom of this file; continuing in the same or a new session is fine.

## What M5.3 built

M5.3 is a **distinct enforcement point** — node-local coding-tool gating — separate from
`@paios/capability` (remote-command authorization) and `@paios/dynamic-coding-preset`
(dsh-coupled live tool composition), so it is its own pure package that **composes** the
capability tier vocabulary (types only) × the M5.2 worktree state (a structural seam).
Both existing charters stay intact.

- **`@paios/coding-tool-policy` `src/index.ts`** — the whole contract:
  - `CODING_TOOL_KINDS` + the frozen `POLICY` taxonomy: `read`/`git-inspect` (`observe`,
    node-authorized); `write`/`edit` (`workspace.write`, `workspace`, node-authorized);
    `test` (`workspace`, node-authorized — a bounded sandboxed check, so no
    `process.execute` operation); `commit`/`push`/`open-pull-request`
    (`repository.publish`, `publish`, approval-required, consequential). Every tool is
    `worktreeBound`.
  - `classifyCodingTool(tool)` (fail-closed `undefined` on unknown).
  - The `CodingPolicyDeps` seams (`worktreeStateOf`, `publishApprovalStatus`) and
    `authorizeCodingTool(request, deps)` → the frozen `CodingAuthorization`:
    **active-worktree gate first** (isolation, rule 4 — a non-active/unknown worktree
    denies `worktree-inactive`), then a node-authorized allow with no approval consulted,
    or an approval-required freshness check (`fresh` ⇒ allowed; `stale` ⇒
    `approval-stale`; `absent` ⇒ `approval-required`). Malformed input throws
    `invalid-input`; the approval seam is consulted **only** for gated tools.

The decision executes nothing, grants nothing, and weakens no enforcement — the M1.5
preset guard/sandbox and the M2.6 approval flow remain the enforcers; M5.3 selects the
policy they consult. It is a pure function of `(tool, worktree state, approval freshness)`,
rebuildable (rule 8) and node-autonomous (rule 3).

## Artifacts changed

- **New package** (rule 9 justified): `packages/coding-tool-policy/` (`package.json`,
  `tsconfig.json`, `src/index.ts`).
- **Tests:** `tests/coding-tool-policy.test.ts` (15, offline; wires a real
  `WorktreeManager` into the worktree seam).
- **Docs:** `reference/findings/M5.3-coding-tool-policy.md`;
  `plans/m5.3-coding-tool-policy.md`; `plans/README.md`; `packages/README.md` (new
  package); `ROADMAP.md` (M5.3 → done); this handoff.
- **Lockfile:** `pnpm-lock.yaml` gains only the new workspace importer (no new external
  dependency).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M3.6, M4.1–M4.8 (through `6ae9771`), the M4.8 handoff
note (`219f20f`), M5.1 (`973c1df`), the M5.1 handoff note (`f8a6121`), M5.2 (`ec4163a`),
the M5.2 handoff note (`c3a1bef`), and M5.3 (`deb5f06`).

## Validation

- `pnpm test`: **30 files / 361 tests pass** (M5.2 baseline 29 / 346; +1 file / +15
  tests, all in `coding-tool-policy`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, path,
  runtime state, socket, or timer; the package holds no dsh, network, DOM, git,
  filesystem, or tool-execution surface. The no-leak test asserts the decision carries
  only the tool kind, tier, operation enum, gate, flags, worktree id, and code — no path,
  git command, file content, secret, message, or approval payload.

## Next task (paste-ready prompt for M5.4)

```
Continue the paios roadmap on branch codex/foundation. Milestone 5 (remote coding
vertical slice) is in progress: M5.1 (coding workspace plugin), M5.2 (worktree
lifecycle), and M5.3 (coding tool policy) are DONE. M5.3 shipped @paios/coding-tool-policy
— a pure, node-local contract classifying coding tools onto the M2.6 privilege tiers:
inspect/edit/test node-authorized inside an ACTIVE M5.2 worktree; commit/push/PR gated as
repository.publish behind a fresh, worktree-bound approval; every tool worktree-bound
(authorizeCodingTool is a pure, fail-closed decision composing capability's tiers ×
worktree state via seams). It executes nothing and weakens no enforcement. Do the NEXT
task: M5.4 — Structured activity.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M5.4 projects tool progress/outputs into mobile/desktop nodes,
   so rule 8 (one source of truth — the node owns tool activity; every projection is
   rebuildable), rule 7 (mobile is an acceptance target — the projected nodes must be
   useful and tested at phone width, reconnect, suspension, device-handoff), rule 3 (node
   autonomy — projections survive control-plane/UI loss), rule 6 (no unauthenticated
   exposure), and rule 9 (prefer folding; do not add a general event bus) all govern.
2. HANDOFF.md — current state; M5.1 + M5.2 + M5.3 done, M5.4 next.
3. ROADMAP.md — the M5.4 row ("Tool progress and outputs project into useful mobile/
   desktop nodes") and the Milestone 5 Gate. Read M5.5 (mobile-to-desktop scenario) and
   M5.6 (failure recovery) so M5.4's projections leave room for them.
4. docs/mvp.md (the coding scenario steps), docs/architecture/overview.md, docs/vision.md,
   and the relevant ADRs. Findings M2.1 (the protocol — NOTE: it has NO diff/file/test/
   tool-output event; inventing one is protocol work, so M5.1 modeled coding state as
   node-owned SNAPSHOTS rather than events — decide deliberately whether M5.4 streams via
   snapshots or needs a bounded, redaction-safe structured-activity event), M2.4 (durable
   replay/live tail — the bounded, backpressured event stream any streaming projection
   rides), M3.4 (@paios/projection-store — the rebuildable fold-from-node-events pattern,
   keyed by source revision), M4.3 (the responsive ConversationView the activity nodes
   compose into), M4.7 (the notification sibling-projection pattern), M5.1 (the coding read
   contracts + the OPTIONAL coding seam a streamed projection can fill), and M5.3 (the gate
   state — e.g. "commit needs approval" — that can project alongside tool activity).
5. Decide M5.4 as DETERMINISTIC, OFFLINE contracts in the M3.4/M4.7/M5.1 discipline:
   structured tool progress and outputs (start/progress/result/error, bounded and
   redaction-safe — NO file content, hunk, raw output text, secret, or path; counts/enums/
   ids/opaque pathIds only, like M5.1) projected into useful mobile/desktop activity nodes
   that compose with the M4.3 conversation and the M5.1 panels, WITHOUT a real tool
   process, socket, timer, or toolchain bump, and WITHOUT a general event bus (rule 9).
   Prefer folding into @paios/projection-store (a redacted sibling fold) and/or
   @paios/ui-runtime + @paios/conversation (the M5.1 coding seam / presentation) over a new
   package; add a package only if a genuinely new datum/boundary justifies it, with the
   rationale recorded. If M5.4 needs a new bounded structured-activity event, define it as
   a versioned, redaction-safe, fail-closed protocol schema (M2.1 discipline) — that is the
   deliberate protocol step M5.1 deferred here.

FIRST ACTION: create plans/m5.4-structured-activity.md following plans/README.md's template
and the M5.1/M5.3 plan style. Decide the structured-activity contracts (the tool-activity
shape and its redaction invariants; snapshot vs new bounded event; how it folds
rebuildably from node-owned state keyed by source revision; how the activity nodes compose
into the M4.3 conversation + M5.1 panels + M5.3 gate state at phone/desktop), where each
lands (prefer folding — projection-store sibling + ui-runtime/conversation seam), and the
deterministic offline acceptance (each activity kind projects; bounded/redaction-safe;
rebuildable + order-independent + fail-closed; the mobile matrix via the M4.8 accessibility
contract; no leak).

NON-GOALS (do not implement): a real tool process or tool execution; live command
execution; a general event bus, cluster scheduler, or replicated log (rule 9); the
mobile-to-desktop scenario (M5.5) or failure recovery (M5.6); any file content, hunk, raw
output, secret, or credential in a projection; stock dsh HTTP exposure; forking/patching/
vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 3, 7, 8, 10, 11): write
reference/findings/M5.4-structured-activity.md; update ROADMAP.md (M5.4 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 30 files / 361 tests), link checks, git diff
--check, and the active-change credential/private-key/runtime/path scan. Commit with a
conventional prefix (protocol:/control:/ui:/docs: as fits). M5.4 does NOT complete the
Milestone 5 gate, so rule 13 does not apply yet — keep working through M5 tasks per the
roadmap. DO NOT rewrite existing history; origin/codex/foundation is at 80c1c6e and the
M3.4–M5.3 commits are the only unpushed commits above it.

Work only on M5.4 this session.
```
