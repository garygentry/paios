# Handoff — Milestone 3 complete (thin control plane); Milestone 4 next

**Last updated:** 2026-08-21

## Current state

**Milestone 3 (thin control plane) is complete on `codex/foundation`.** M3.6
(control-plane-loss test) closed the M3 exit gate. All six M3 tasks are done:
M3.1 node registry, M3.2 session directory, M3.3 connection manager, M3.4
projection store, M3.5 routing API, and M3.6 the integrated control-plane-loss
gate proof.

**Per AGENTS.md rule 13, continue in a NEW session for Milestone 4.** The
self-contained, paste-ready prompt for the first M4 task (M4.1 — dsh
client-extension spike) is at the bottom of this file.

M3.6 added **no production code** (rule 9). It is one integrated, deterministic,
offline test — [`tests/control-plane-loss.test.ts`](./tests/control-plane-loss.test.ts)
— that derives all four M3 projections (registry, directory, projection store,
routing) plus the M3.3 connection cursor from a **single per-session node-owned
description** over a two-node / three-session fixture, so cross-projection
agreement is structural rather than coincidental. It proves the Milestone 3 gate:
register two nodes, list their workspaces and sessions, discard the whole control
plane, and reconstruct an accurate directory (and registry, store, and routing)
from node-owned data — plus M3.6's acceptance that nodes continue work during the
outage and the projections reconcile after recovery.

## What M3.6 demonstrated

- **Live control plane.** Two nodes registered; all sessions and workspaces
  listed; every session/workspace intent resolves `routable` to its owning node
  with that node's registry endpoints. The four projections agree on one
  node-owned revision per session (directory `lastEventSeq` === store `sourceSeq`
  === highest event `seq`; shared lifecycle/activation/activity/`lastActivityAt`).
- **Node autonomy during loss.** With the entire control plane discarded,
  `node_bravo` continues its session (events advance a revision). From node-owned
  data alone the session resumes directly from its own descriptor, its summary is
  re-derivable via `projectActivitySummary`/`foldActivitySummary`, and its
  destination is its own node snapshot's endpoints.
- **Byte-identical rebuild after total loss.** Registry, directory (rebuilt
  registry as resolver), and store rebuild `JSON.stringify`-identical to pre-loss,
  order-independent; routing over the rebuilt seams resolves identically; a fresh
  connection manager re-seeded from node-owned cursors reproduces identical resume
  requests.
- **Reconcile after recovery.** Ingesting the post-outage artifacts, the
  directory/store absorb the advanced node-owned revision/`sourceSeq` (max wins,
  order-independent) while untouched projections stay byte-identical and routing
  still resolves every target.
- **No leak.** The rebuilt plane serialises to IDs, counts, endpoints, and cached
  lifecycle only.

## Repository state to preserve

The completed history must not be rewritten. `origin/codex/foundation` is at
`80c1c6e` (M3.3); the unpushed commits above it from this line of work are:

- `control: add control-plane-loss test` (M3.6, this session — run
  `git log --oneline -1` for its hash)
- `0258020` `control: add routing api` (M3.5)
- `a9657d9` `control: add projection store` (M3.4)
- `80c1c6e` `control: add connection manager` (M3.3, `origin` head)
- `90c4922` `control: add rebuildable session directory` (M3.2)
- `9f935d7` `control: add rebuildable node registry` (M3.1)

## Validation

- `pnpm typecheck`: passes for root contracts and all seventeen private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 20 files, 207 tests pass (M3.5 baseline was 19 / 198)
- Targeted M3.6 evidence: 1 file, 9 tests pass
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path scan: passes; the M3.6 change
  is one test file plus its plan and finding — no production code, no new package,
  no dependency or lockfile change, no private material, portable path, runtime
  state, socket, or timer.

## Next milestone (paste-ready prompt for M4.1)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 (thin control
plane) is COMPLETE. Execute the next task: M4.1 — Dsh client-extension spike. This
is the FIRST task of Milestone 4 (mobile-first application shell).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4 engages the UI/client seams for the first time, so
   rules 1 ("never fork/patch/vendor dsh internals"; paios behavior lives in
   @paios/* over documented dsh client-module seams), 3 ("node autonomy is
   architectural"), 6 ("no unauthenticated network exposure"; stock dsh web
   endpoints stay on loopback), 7 ("mobile is an acceptance target"), and 9
   ("keep the system small") are central. Also execution and commit conventions.
2. HANDOFF.md — current state; M3 is complete, M4.1 is next.
3. ROADMAP.md — the M4.1 row AND the Milestone 4 "Outcome" and "Gate" paragraphs.
   M4.1 acceptance: "Decide precisely which stock shell/slots/modules are reused
   or replaced." M4 gate: "the same active remote session is fully controllable on
   mobile and desktop, including reconnect and an approval, without desktop-only
   steps."
4. docs/architecture/overview.md — "Purpose-built UI applications", "UI and
   control plane", "Protocol separation", "MVP transport path", and the "Dsh
   boundary" note ("Dsh client modules may be composed above a paios-owned
   connection/session abstraction, but no purpose-built UI speaks the stock node
   wire remotely"). Also docs/decisions/0003-ui-node-transport.md (gateway relay)
   and reference/findings/M0.7-dsh-transport-surfaces.md if present.
5. The M3 packages the UI will consume as read models: @paios/routing (M3.5),
   @paios/session-directory (M3.2), @paios/node-registry (M3.1),
   @paios/connection-manager (M3.3), @paios/projection-store (M3.4). The UI is a
   projection consumer; it must not become a second source of truth (rule 8).

WHAT M4.1 IS: a documented SPIKE (rule 10: a spike completes only when its finding
changes a contract, ADR, or implementation plan), NOT a shipped UI. It decides
precisely which stock dsh client shell pieces, UI slots, and client modules the
mobile-first paios shell REUSES vs REPLACES, and where the paios-owned multi-node
connection/session abstraction sits relative to the stock single-host dsh browser
Connection. The local dsh source at ~/workspace/deepseek-harness is read-only
reference; the installed pinned rc.6 packages are API truth. Inventory the actual
dsh client surfaces (shell, slots, client modules, the browser Connection) before
deciding, and record the reuse/replace decision with its rationale.

FIRST ACTION: create plans/m4.1-dsh-client-extension-spike.md following
plans/README.md's template and the style of plans/m3.5-routing-api.md /
plans/m3.6-control-plane-loss-test.md. Specify the spike's questions, the dsh
client surfaces to inventory, the decision criteria (mobile-first, reconnect,
node autonomy, no unauthenticated exposure, keep-it-small), and what artifact the
finding will change (a new ADR for the UI/client boundary and/or the architecture
doc). Prefer evidence and a decision record over new production code this task.

NON-GOALS (do not implement): a shipped UI, shared UI services (M4.2), the
responsive conversation (M4.3), or any later M4 task; remote execution,
delegation, scheduler, or event bus; stock dsh HTTP exposure or any
unauthenticated network surface; forking/patching/vendoring dsh internals; a
toolchain bump. Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 10 and 13):
- Write reference/findings/M4.1-dsh-client-extension-spike.md with the
  reuse/replace decision and its rationale.
- If the spike moves the UI/client boundary, add or amend an ADR under
  docs/decisions/ (append via supersession; do not rewrite history) and update
  docs/architecture/overview.md as needed.
- Update ROADMAP.md (M4.1 -> done), plans/README.md, and HANDOFF.md.
- Run: pnpm typecheck, pnpm build, pnpm test (baseline is currently green:
  20 files / 207 tests). Run link checks, `git diff --check`, and the
  active-change credential/private-key/runtime/path scan.
- Commit with a conventional prefix (docs:/ui:/reference:). DO NOT rewrite
  existing history; origin/codex/foundation is at 80c1c6e (M3.3) and the M3.4,
  M3.5, and M3.6 commits are the only unpushed commits above it.

Work only on M4.1 this session.
```
