# Handoff — MVP-complete retrospective landed; **the M0–M7 MVP roadmap is COMPLETE**; next is an ADR-backed decision

**Last updated:** 2026-08-21

## Current state

**The M0–M7 MVP roadmap on `codex/foundation` is COMPLETE** — every gate M0–M7 in
`ROADMAP.md` is **MET**, and the `docs/mvp.md` success gate is demonstrated (M7.6 third
node, M7.7 second UI workspace). This session was a **decision + scoping session** (rule
13, applied at the M7 gate). The user chose the **retrospective/consolidation** direction
(the lowest-risk, rule-10-native next step that turns the completed gates into the
evidence the "Beyond the MVP" section requires before new work is scheduled).

**No package/module/protocol/ADR/dsh/toolchain change was made** — this is a docs-only
evidence pass. Baseline unchanged: **47 files / 552 tests pass**; dsh `0.1.1-rc.2`; cordis
`4.0.1`; 28 `@paios/*` packages; toolchain unmoved.

## What this session did

Produced **`docs/mvp-complete.md`** — the durable, citable MVP-complete retrospective, in
three parts:

1. **Status & baseline** — gates MET; the 10-step `docs/mvp.md` demonstration mapped to
   the three integrated scenario suites (M5.5/M5.6, M6.7) plus the success-gate clauses
   (M7.6/M7.7); verified test/pin/package counts.
2. **Known gaps / evidence boundary** — the honest, load-bearing caveat: **every proof
   is deterministic and offline**. Lists what was deliberately *not* exercised (real
   transport/TLS/OIDC/socket/clock, a live dsh runtime, an LLM/model provider, a real
   sqlite multi-process, a DOM/React/screen-reader renderer, a real homelab deployment)
   and the documented benign install side effects (15 dsh leaf packages at `0.1.0-rc.6`).
3. **Abstraction findings** — a defensible position for **every** "Beyond the MVP" track:
   *additional UI workspaces* and *more nodes* are **proven-agnostic** (no new
   abstraction); *semantic/graph knowledge*, *native mobile clients*, *offline/local
   models*, *wider integrations* are **not-yet-justified** (rule 9); *richer IDE
   features*, *multi-user separation*, *remote execution providers* are **ADR-gated**
   (durable boundary). The conclusion: the largest gap is that the system is proven
   **offline**, so the highest-leverage next step is a real loopback/authenticated
   deployment scoped by its own ADR — not building any track prematurely.

## Artifacts changed

- **New docs:** `docs/mvp-complete.md` (the retrospective); `plans/retrospective-mvp-complete.md`
  (this pass's plan).
- **Updated:** `ROADMAP.md` "Beyond the MVP" (now cites the retrospective as the decision
  input); `plans/README.md`; this handoff.
- **No `packages/` or `tests/` change.**

## Repository state to preserve

Do not rewrite completed history. This docs commit is **pushed**:
`origin/codex/foundation` == `HEAD` == `06a7d96` (fully in sync, 0 ahead). The whole
M3.4–M7.7 + retrospective history is now on the remote. (Note: an earlier handoff
claimed origin was at `80c1c6e`; the real upstream had already advanced past that — the
current, verified position is `06a7d96`.)

## Validation

- `pnpm test`: **47 files / 552 tests pass** (unchanged — docs-only).
- `git diff --check` clean; no credential/runtime/scratch added.
- `git push`: clean fast-forward to `06a7d96`; origin and HEAD in sync.

## Next task (paste-ready prompt for a FRESH session — an ADR-backed decision)

```
The paios M0–M7 MVP roadmap on branch codex/foundation is COMPLETE (all gates MET) and the
MVP-complete retrospective has landed at docs/mvp-complete.md and is pushed. Baseline: 47 files /
552 tests pass; dsh 0.1.1-rc.2; cordis 4.0.1; toolchain unmoved. origin/codex/foundation == HEAD
== 06a7d96 (in sync); the full M3.4–M7.7 + retrospective history is on the remote.

This is a DECISION + SCOPING session. The retrospective is now the decision input the
"Beyond the MVP" section required. Its load-bearing finding: additional UI workspaces and more
nodes are PROVEN to need no new abstraction (M7.7/M7.6); semantic/graph knowledge, native mobile
clients, offline/local models, and wider integrations are NOT-YET-JUSTIFIED (rule 9 — do not
build without a measured need); richer IDE features, multi-user separation, and remote execution
providers are ADR-GATED. Above all: the largest gap is that the ENTIRE system is proven OFFLINE,
so the highest-leverage next step is a real (loopback, authenticated — rule 6) deployment of the
offline-proven contracts, scoped by its OWN ADR.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. Governing rules for choosing next: rule 9 (keep the system small — no
   event bus/scheduler/replicated log/vector platform/new agent hierarchy without a measured
   milestone + ADR), rule 2 (pins are deliberate), rule 6 (no unauthenticated network exposure),
   rule 10 (evidence completes work), rule 13 (fresh session after a gate — applied here).
2. HANDOFF.md — current state.
3. docs/mvp-complete.md — the retrospective (status, known gaps, abstraction findings).
4. ROADMAP.md "Beyond the MVP" — the candidate tracks and their per-track findings.

FIRST ACTION: do NOT write code. Decide with the user which direction to open, and note that the
retrospective RECOMMENDS the real-deployment direction because offline-only is the largest gap.
Candidate directions:
  - Real (non-offline) deployment hardening: an ADR scoping the first real thing to stand up
    (e.g. two actual dsh node processes over the authenticated transport on loopback, rule 6),
    then a single live enrollment smoke test. This is what a running pilot needs to reveal which
    abstractions are genuinely required — the retrospective's recommended next step.
  - Scope ONE ADR-gated track into an ADR + a new roadmap milestone (multi-user separation,
    remote execution providers, or richer IDE features via a new protocol event) — only with a
    concrete pilot-driven need.

Once chosen, write the ADR (docs/decisions/) and/or plan (plans/<id>-<slug>.md) BEFORE any
non-trivial implementation, and update ROADMAP.md/HANDOFF.md. NON-GOALS without an explicit
ADR-backed decision: a general event bus/scheduler/replicated log/vector platform (rule 9); a dsh
pin move (rule 2); forking/patching/vendoring dsh (rule 1); stock dsh HTTP exposure (rule 6);
building any NOT-YET-JUSTIFIED track (rule 9); rewriting completed history.
```
