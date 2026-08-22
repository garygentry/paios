# Handoff — post-M8 retrospective **COMPLETE**; roadmap M0–M8 done; **no task is scheduled** (Milestone 9 is a proposed shell)

**Last updated:** 2026-08-22

## Current state

**Milestones M0–M8 are COMPLETE** (all gates MET), and the **post-M8 retrospective is DONE.**
Milestone 8 (real-deployment foundation, ADR-0006) turned the offline-proven `@paios/*`
contracts into a **running pilot** — real loopback mTLS handshakes (M8.1), live enrollment +
a bounded turn (M8.2), real restart recovery (M8.3), and a bounded turn through a **real model
provider** with real cost/latency/failure (M8.4, the M8 gate). This session was the
**decision/docs retrospective** that revisits the "Beyond the MVP" tracks with that
running-pilot evidence.

**The load-bearing finding: no new abstraction is justified by the M8 evidence, and no
feature-track ADR is opened (rule 9).** Of the eight tracks, only **offline/local models**
moved — from not-yet-justified to **proven-agnostic** — because M8.4 proved the `LlmAdapter`
seam **hot-swappable** and **`baseURL`-portable** (a local model is config + a pinned adapter,
principle 10 against real I/O). Every other track is unchanged: more nodes / additional UI
workspaces stay **proven-agnostic** (M8.1's two *real* node processes strengthen the former);
semantic-graph knowledge / native mobile / wider integrations stay **not-yet-justified**;
richer IDE / multi-user / remote execution stay **ADR-gated** — M8 handed none of them
demanding evidence.

**The genuine remaining gaps are deployment gaps, not abstraction gaps.** M8's slices are
ephemeral (spawn → assert → teardown in seconds) and built only the **server half** of the
pilot. The two real gaps — **continuous operation** and the **client half** (a real gateway
relay process + web-shell renderer + real OIDC/device sessions) — are *implementing
already-decided contracts* (ADR-0003/0004/0005/0006), not new abstractions. They are held in a
**proposed Milestone 9 shell** (real-deployment continuation, **no new ADR**). The strongest
move may be to simply **run the M8 pilot longer** before building the client renderer.

Baseline: **51 files / 559 tests pass** (+1 key-gated skip); dsh `0.1.1-rc.2`; cordis `4.0.1`;
28 `@paios/*` packages; toolchain unmoved. Docs-only session — baseline unchanged.

## What this session did

A rule-10 evidence/decision pass (no code, no surface):

1. **Wrote `plans/retrospective-post-m8.md`** (first action): objective, the per-track
   evidence-to-finding method, deliverable shape, non-goals.
2. **Wrote `docs/post-m8-retrospective.md`** — the deliverable. **Decision: a new doc that
   supersedes `docs/mvp-complete.md` §3** (append-history, not rewrite; AGENTS.md). It records
   the M8 running-pilot evidence base + the updated honest boundary (what stays offline/
   unbuilt), a per-track findings table tying each updated finding to specific M8 evidence,
   and the load-bearing recommendation.
3. **Refreshed `ROADMAP.md`** — a **proposed Milestone 9 shell** (continuous pilot + client
   half, under ADR-0006, no new ADR) and a rewritten "Beyond the MVP" section with the updated
   per-track findings, citing the retrospective.
4. **Added a superseding pointer** to `docs/mvp-complete.md` §3.
5. **Updated `plans/README.md`** and this handoff.

**No new ADR was drafted** — the evidence justifies no new abstraction, so none is warranted
(rule 9). The proposed M9 shell needs no ADR (it continues ADR-0006).

## Artifacts changed

- **New:** `plans/retrospective-post-m8.md`; `docs/post-m8-retrospective.md`.
- **Updated:** `ROADMAP.md` (proposed M9 shell + refreshed "Beyond the MVP");
  `docs/mvp-complete.md` (§3 superseding pointer); `plans/README.md`; this handoff.
- **No `packages/` source, protocol, dsh dependency, pin, or toolchain change** (docs-only).

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M8.4) are on
`codex/foundation`. This session's docs commit lands on top.

## Validation

- `pnpm test`: **51 files / 559 tests pass** (+1 key-gated skip) — unchanged (docs-only).
  (A first concurrent run showed 6 timeout flakes under load; a clean re-run was fully green.)
- `git diff --check` clean; no credential/runtime/scratch/`$DSH_HOME` added.

## Next task — there is **no scheduled task**

The roadmap is complete through M8 and the post-M8 decision is made. A future session has two
honest options, and should **choose deliberately** rather than default into building:

- **(Preferred first) Run the M8 pilot continuously** and gather operational evidence, OR
- **Pick up the proposed Milestone 9** (real-deployment continuation — continuous standing
  pilot, then the client half), defining its slices at that point.

**No "Beyond the MVP" feature track is scheduled** (rule 9 — none is justified by evidence).
Should a concrete need later force an ADR-gated track, `docs/post-m8-retrospective.md` §3 names
the boundary each crosses.

### Paste-ready prompt for a FRESH session (only if picking up Milestone 9)

```
The paios M0–M8 roadmap on branch codex/foundation is COMPLETE and the post-M8 retrospective
(docs/post-m8-retrospective.md) is DONE. Its conclusion: NO new abstraction is justified by the
M8 running-pilot evidence (rule 9) — the remaining gaps are DEPLOYMENT gaps, not abstraction
gaps. M8's real-I/O slices are ephemeral (spawn → assert → teardown) and built only the SERVER
half of the pilot. Milestone 9 (ROADMAP.md — a PROPOSED SHELL, real-deployment continuation
under the existing ADR-0006, NO new ADR) holds the two real gaps: continuous operation (a
standing node + gateway under a real supervisor) and the CLIENT half (a real gateway relay
process + web-shell renderer + real OIDC/device sessions — all implementing already-decided
contracts, ADR-0003/0004/0005). Baseline: 51 files / 559 tests pass (+1 key-gated skip); dsh
0.1.1-rc.2; cordis 4.0.1; toolchain unmoved.

FIRST, DECIDE (do not default into building): is the highest-value next step to RUN the M8
pilot continuously and gather operational evidence FIRST, or to build a Milestone 9 slice now?
The retrospective's recommendation is to prefer continuous-operation evidence before building
the client renderer. Confirm the choice with the user, then proceed.

If picking up an M9 slice: ORIENT FIRST — (1) AGENTS.md hard rules (esp. rule 9 keep-it-small,
rule 6 no unauthenticated exposure, rule 2 pins, rule 3 node autonomy, rule 7 mobile is an
acceptance target, rule 11/13); (2) HANDOFF.md; (3) docs/post-m8-retrospective.md +
docs/decisions/0006-real-deployment-foundation.md (the deployment boundary this continues);
(4) the M8 findings reference/findings/M8.1..M8.4-* (the real-I/O spine you extend) and the M8
harness under tests/m8-harness/; (5) docs/architecture/overview.md + ADR-0003/0004/0005 (the
client transport/identity boundaries any client-half slice must respect). THEN write
plans/m9.x-<slug>.md BEFORE implementation. Deliver one independently-verifiable slice with
real-I/O acceptance evidence recorded under reference/findings/M9.x-*.

HARD BOUNDARIES (unchanged from M8): loopback/private only, no unauthenticated exposure
(rule 6); no new @paios/* abstraction or protocol surface without a measured need + ADR
(rule 9); no dsh fork/patch (rule 1); no side-effect dsh pin move (rule 2 — dsh stays
0.1.1-rc.2); single-user (multi-user stays ADR-gated); security stays on (rule 5); throwaway
key/cert/DB material only, nothing tracked (rules 4, 12).
```
