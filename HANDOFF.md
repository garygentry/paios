# Handoff — MVP complete; **Milestone 8 (real-deployment foundation) SCHEDULED (ADR-0006)**; next task is M8.1

**Last updated:** 2026-08-21

## Current state

**The M0–M7 MVP roadmap on `codex/foundation` is COMPLETE** (all gates MET). The
decision session following the M7 gate produced the MVP-complete retrospective
([`docs/mvp-complete.md`](./docs/mvp-complete.md)) and then, on the user's decision,
**accepted [`docs/decisions/0006-real-deployment-foundation.md`](./docs/decisions/0006-real-deployment-foundation.md)
and scheduled Milestone 8 — Real-deployment foundation** in `ROADMAP.md`.

Milestone 8 runs the offline-proven `@paios/*` contracts as **real processes on the
loopback/authenticated boundary** — the running pilot the retrospective identified as
the largest gap (every M0–M7 proof is deterministic and offline). M8 introduces **no**
new architecture, package abstraction, or protocol surface (rule 9); loopback/private
only (rule 6); no dsh fork or side-effect pin move (rules 1, 2); single-user; security
on (rule 5).

Baseline: **47 files / 552 tests pass**; dsh `0.1.1-rc.2`; cordis `4.0.1`; 28 `@paios/*`
packages; toolchain unmoved.

## What this session did

1. **Retrospective (docs-only):** `docs/mvp-complete.md` — status & baseline, the honest
   offline-only evidence boundary, and per-track abstraction findings (additional UI
   workspaces + more nodes **proven-agnostic**; semantic/graph knowledge, native mobile
   clients, offline/local models, wider integrations **not-yet-justified** under rule 9;
   richer IDE features, multi-user separation, remote execution providers **ADR-gated**).
2. **Decision:** accepted **ADR-0006** and scheduled **Milestone 8** (M8.1–M8.4) with a
   gate, per the user's choice. No implementation started — M8 begins next session.

## Artifacts changed

- **New:** `docs/mvp-complete.md`; `docs/decisions/0006-real-deployment-foundation.md`
  (accepted); `plans/retrospective-mvp-complete.md`.
- **Updated:** `ROADMAP.md` (new Milestone 8 + reframed "Beyond the MVP"); `docs/decisions/README.md`
  (ADR-0006 row); `plans/README.md`; this handoff.
- **No `packages/` or `tests/` change** in this session.

## Repository state to preserve

Do not rewrite completed history. The retrospective commits are **pushed**;
`origin/codex/foundation` and `HEAD` are in sync (the earlier "80c1c6e" note was stale —
the real upstream had advanced). This session's ADR/roadmap commit is pushed on top.

## Validation

- `pnpm test`: **47 files / 552 tests pass** (unchanged — docs/decision only).
- `git diff --check` clean; no credential/runtime/scratch added.

## Next task (paste-ready prompt for a FRESH session — begin M8.1)

```
The paios M0–M7 MVP roadmap on branch codex/foundation is COMPLETE (all gates MET). The
MVP-complete retrospective landed (docs/mvp-complete.md), ADR-0006 (real-deployment foundation)
is ACCEPTED, and Milestone 8 is SCHEDULED in ROADMAP.md. Baseline: 47 files / 552 tests pass;
dsh 0.1.1-rc.2; cordis 4.0.1; toolchain unmoved. origin/codex/foundation and HEAD are in sync.

This session BEGINS M8.1 — Two-node loopback handshake (the first real-I/O slice). M8 runs the
already-decided contracts (ADR-0003 gateway relay, ADR-0004 mTLS/OIDC, ADR-0005 dsh composition)
as REAL processes on the loopback/authenticated boundary — it adds NO new architecture, package
abstraction, or protocol surface (rule 9).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. Especially rule 6 (loopback/private only — no unauthenticated exposure,
   no stock dsh HTTP surface), rule 1 (no dsh fork/patch/vendor), rule 2 (no side-effect pin move —
   stays 0.1.1-rc.2), rule 5 (security on), rule 10 (evidence completes work).
2. HANDOFF.md — current state.
3. docs/decisions/0006-real-deployment-foundation.md — the governing decision and M8 boundaries.
4. ROADMAP.md Milestone 8 — the M8.1–M8.4 tasks and the gate. docs/mvp-complete.md — the motivation.
5. reference/findings/M2.2-*, M2.3-*, and M1.1-* — the enrollment/transport/seam contracts M8.1
   now runs against real I/O; tests/security-review.test.ts (M7.4) for the fail-closed assertions
   to mirror against a real handshake.

M8.1 ACCEPTANCE: two REAL node processes stand up the @paios/node-* seams over an actual dsh
runtime and complete a mutually authenticated paios-node-protocol@1 handshake on LOOPBACK; a
wrong-profile/forged/expired peer is refused against real I/O (mirroring M2.3/M7.4). The smoke
harness generates/rotates its own THROWAWAY key material — never commit keys, $DSH_HOME, session
logs, or runtime state. Record a reference/findings/M8.1-* finding (real handshake behavior,
failure modes, any offline-vs-real-I/O divergence).

FIRST ACTION: write plans/m8.1-two-node-loopback-handshake.md (objective, non-goals, dependencies/
contracts, files expected to change, test/acceptance strategy, security/mobile implications,
completion checklist) BEFORE non-trivial implementation. Then implement the smallest real handshake
that satisfies the acceptance, and update ROADMAP.md (M8.1 → done) and HANDOFF.md.

NON-GOALS this session: internet/public exposure or stock dsh HTTP (rule 6); a real model provider
(that is M8.4 — M8.1/M8.2 stub the model); multi-user separation; any new rule-9 abstraction; a dsh
pin move (rule 2); forking/patching dsh (rule 1); rewriting completed history.
```
