# Handoff — **post-M9 review DONE**; next: **M9.4 — second workspace surface over the real client half**

**Last updated:** 2026-08-22

## Current state

**Milestones M0–M9 are COMPLETE** (M9's gate MET at M9.3), and the **post-M9 review is DONE**.
The pilot **runs continuously** (M9.1), its **client half exists** folding real node events
over a real ADR-0003 gateway relay (M9.2), and it is **authenticated end to end** with real
OIDC/PKCE users + revocable device sessions validated by the shipped `CapabilityAuthorizer`
(M9.3) — ADR-0006's outcome ("the contracts run, observed over time, end to end") met with
**zero product-code change** across all three slices (rule 9).

The **post-M9 review** ([`docs/post-m9-review.md`](./docs/post-m9-review.md)) revisited "Beyond
the MVP" against the *authenticated, client-connected* pilot and reached the honest rule-9
answer: **M9 moved no track.** All three slices implemented *already-decided* contracts
(ADR-0003/0004/0005), which by definition justifies no new abstraction. Every ADR-gated track
(richer IDE, multi-user, remote execution) was handed **no** demanding evidence and stays
gated; **no feature-track ADR is opened.** The remaining gaps are **deployment gaps, not
abstraction gaps**. The recommendation — **confirmed with the user** — is to **deepen the
pilot** with **M9.4: a second workspace surface over the real client half** (an additive
real-deployment-continuation slice under ADR-0006, **no new ADR**).

Baseline (unchanged — this was a docs-only review): **54 files / 568 tests pass** (+3
env-gated skips); dsh `0.1.1-rc.2`; cordis `4.0.1`; 28 `@paios/*` packages; toolchain unmoved.

## What this session did

1. Oriented on the full M9 record (HANDOFF, ROADMAP, the post-M8 retrospective, ADR-0006, and
   the three M9 findings M9.1/M9.2/M9.3).
2. Confirmed **M9 moved no "Beyond the MVP" track** (each slice implemented a decided
   contract) and named the genuine remaining **deployment gaps** M9 surfaced (the soak/cost
   window never actually run; the renderer still headless; grant binding minimal; only *coding*
   driven over real I/O; cross-node/multi-user unchanged).
3. **Confirmed the deepening direction with the user:** a **second workspace surface over the
   real client half** (M9.4) — the strongest rule-9-clean build deepening (M7.7 proved the
   platform kind-agnostic; M9.2 proved only coding over real I/O; the M6 plane is shipped).
4. Wrote the durable review [`docs/post-m9-review.md`](./docs/post-m9-review.md) (supersedes
   `docs/post-m8-retrospective.md` §2 for the per-track findings) and the plan
   [`plans/retrospective-post-m9.md`](./plans/retrospective-post-m9.md); recorded **M9.4
   (pending)** in `ROADMAP.md` and refreshed "Beyond the MVP" to cite the review; updated
   `plans/README.md` and this handoff.

**No new ADR, `@paios/*` package, export, protocol event, dsh dependency, pin, or toolchain
change** (rules 1, 2, 9). Docs-only.

## Artifacts changed

- **New:** `docs/post-m9-review.md`; `plans/retrospective-post-m9.md`.
- **Modified:** `ROADMAP.md` (M9.4 pending row + "Beyond the MVP" refreshed to cite the
  review); `plans/README.md`; this handoff.
- **No `packages/` source, protocol, dsh dependency, pin, or toolchain change.**

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M9.3, `7d5fe9c`) are on
`codex/foundation`. This session's post-M9-review commit lands on top.

## Validation

- Docs-only change: baseline unchanged at **54 files / 568 tests pass, 3 skipped** (env-gated).
- `git diff --check` clean; no credential/runtime/scratch/DB/key/cert added.

## Next — M9.4 (rule 13: start a FRESH session)

M9's gate was met at M9.3, so **rule 13 already fired** — continue in a **new session**. The
post-M9 review recommends and the user confirmed **M9.4: a second workspace surface over the
real client half**. Its first action is `plans/m9.4-*.md`.

### Paste-ready prompt for a FRESH session (M9.4)

```
The paios roadmap on branch codex/foundation is COMPLETE through Milestone 9 (gate MET at
M9.3) and the POST-M9 REVIEW is DONE (docs/post-m9-review.md). The pilot runs continuously
(M9.1), its client half exists folding real node events over a real ADR-0003 gateway relay
(M9.2), and it is authenticated end to end with real OIDC/PKCE users + revocable device
sessions validated by the shipped CapabilityAuthorizer (M9.3) — ADR-0006's outcome met, zero
product-code change. The review found M9 moved NO "Beyond the MVP" track (each slice
implemented an already-decided contract), so no abstraction is justified and no feature-track
ADR is opened (rule 9). Baseline: 54 files / 568 tests pass (+3 env-gated skips); dsh
0.1.1-rc.2; cordis 4.0.1; 28 @paios/* packages; toolchain unmoved.

YOUR TASK is M9.4 — a SECOND WORKSPACE SURFACE OVER THE REAL CLIENT HALF (the deepening the
post-M9 review recommends and the user confirmed): an additive real-deployment-continuation
slice past the met M9 gate, under ADR-0006 — NO new ADR. Drive a KNOWLEDGE (or operations)
session END TO END through the real ADR-0003 gateway relay + the shipped client half (M9.2/M9.3
proved only CODING over real I/O), re-proving the M7.7 kind-agnostic UI platform AND the M6
shared-knowledge plane (publish/search/provenance, proven offline in M6.7) over REAL I/O. This
is EVIDENCE/HARNESS work reusing shipped contracts — expect ZERO product-code change (rule 9):
M7.7 proved the conversation/approval/notification/accessibility/routing/snapshot projections
read `kind` as DATA and branch on none of it, and the coding-only panels hang off OPTIONAL
seams (views.coding/views.workspaces), so a knowledge session gets them cleanly omitted. The
knowledge workspace's context is the shipped M6 plane (the analogue of coding's diff/test).

ORIENT FIRST — (1) AGENTS.md hard rules (esp. rule 9 keep-it-small; rules 1, 2 pins; rule 13);
(2) HANDOFF.md; (3) docs/post-m9-review.md (the recommendation + why no track moved) and
plans/retrospective-post-m9.md; (4) the M9 harness the slice extends: tests/m9-harness/
(gateway-relay.ts, web-client.ts, gateway-auth.ts, oidc-issuer.ts, supervisor.ts, snapshots.ts)
and tests/m8-harness/turn-node-process.ts (the real node process); (5) the shipped seams to
drive: M7.7 (tests/second-workspace-type.test.ts — the offline kind-agnostic proof to make
real), @paios/conversation projectCodingWorkspace/projectConversationView + the kind field,
@paios/ui-runtime M4.2, and the M6 plane (@paios/shared-entities publish/search,
@paios/knowledge-publication); (6) reference/findings/M9.2-* and M9.3-* (the real client-half +
enforcement the knowledge session runs under). THEN write plans/m9.4-*.md before implementing.

WHAT TO PROVE (real-I/O analogue of M7.7, the M9.2/M9.3 evidence-slice pattern): a knowledge
(or operations) session created + driven over the real relay under M9.3 OIDC/device/assertion
enforcement; the client folds its real node events into @paios/projection-store; the coding-only
panels are cleanly OMITTED (not forced); the M6 shared-knowledge plane is the workspace context.
Re-run the MOBILE ACCEPTANCE MATRIX (rule 7) for a NON-CODING workspace over real I/O:
narrow-screen, a real socket-drop reconnect (no gap/duplicate), node-autonomous suspension (a
detached turn completes with the client gone — rule 3), a byte-identical device-handoff (M4.4),
and a NON-CODING approval tier (e.g. an external.effect knowledge-publish) through the real
relay's approval surface. Record a reference/findings/M9.4-*.md with any real-vs-offline
divergence, and update ROADMAP.md (M9.4 → done)/plans/README.md/HANDOFF.md.

HARD BOUNDARIES (unchanged): loopback/private only, no unauthenticated exposure (rule 6); local
authority stays local (rule 4); NO new @paios/* abstraction or protocol surface without a
measured need + ADR (rule 9 — M9.4 is expected to need NONE); no dsh fork/patch (rule 1); no
side-effect dsh pin move (rule 2 — dsh stays 0.1.1-rc.2); single-user; security stays on
(rule 5); throwaway key/cert/DB/token material only, nothing tracked (rules 4, 12); skip
cleanly on EPERM/missing openssl (the M8/M9 real-I/O precedent). If — unexpectedly — driving a
second workspace type over real I/O reveals a genuine need that crosses a durable boundary (a
protocol event or the authority model), STOP and write an ADR before implementing; do not widen
the system to make the slice pass.
```
