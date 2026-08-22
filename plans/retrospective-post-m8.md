# Plan — post-M8 retrospective

## 1. Objective

Milestones M0–M8 are **complete**; every gate is **MET**. Milestone 8 (ADR-0006)
turned the offline-proven `@paios/*` contracts into a **running pilot**: real
loopback mTLS handshakes, live enrollment, a bounded turn through the real dsh agent
loop against a **real model provider**, real restart recovery, and a real provider
failure surfaced as a bounded outcome. This session revisits the roadmap's "Beyond
the MVP" tracks **with that running-pilot evidence** and records, per track, the
updated abstraction finding.

This is a **decision/docs task, not a feature build** (the `docs/mvp-complete.md`
precedent). It answers one load-bearing question: **which abstraction, if any, does
the M8 running-pilot evidence now genuinely justify scheduling — and is any track
ready for its own ADR + milestone?** Per rule 10 a retrospective is complete only
when its finding changes a contract, ADR, or plan, so the deliverable ends by
updating `ROADMAP.md` and either drafting a proposed milestone shell **or** recording
explicitly why none is justified.

## 2. Evidence-to-finding method (per track)

For each "Beyond the MVP" track:

1. State the **prior finding** (`docs/mvp-complete.md` §3 — recorded when the only
   evidence was offline/deterministic).
2. Cite the **specific M8 evidence** (M8.1 handshake, M8.2 enrollment/reconnect,
   M8.3 restart, M8.4 real model cost/latency/failure) that bears on it — or state
   plainly that M8 exercised nothing relevant to it.
3. Record the **updated finding** in one of three categories:
   - **PROVEN-AGNOSTIC** — implementing contracts, no new abstraction (the success
     gate). Build when a concrete need appears.
   - **NOT-YET-JUSTIFIED** — no evidence yet demands it; rule 9 forbids building.
   - **ADR-GATED** — a concrete need would cross a durable boundary (a protocol
     event or the authority model) and must open an ADR + milestone first.
4. Note whether M8 **moved the category** and why.

## 3. Deliverable shape

- **`docs/post-m8-retrospective.md`** — the durable artifact. **Decision: a NEW
  doc that supersedes `docs/mvp-complete.md` §3 for the abstraction findings**, not a
  rewrite of it (AGENTS.md: "append history through supersession rather than rewriting
  it"; ADR-0006 and `HANDOFF.md` both frame `mvp-complete.md` as "the PRIOR
  retrospective this one UPDATES"). Contents:
  1. Status + the M8 running-pilot evidence base (what is now real vs. what stays
     offline/unbuilt — the honest boundary, updated from `mvp-complete.md` §2).
  2. Per-track updated findings (§2 method), with a summary table.
  3. The load-bearing recommendation: which abstraction (if any) M8 now justifies
     scheduling; each ADR-gated candidate named with the boundary it crosses.
- **`docs/mvp-complete.md`** — a short superseding pointer at §3 (do not rewrite the
  body; it is the historical offline-only finding).
- **`ROADMAP.md`** — "Beyond the MVP" findings refreshed to cite this retrospective;
  a proposed milestone shell **only if** the evidence justifies one, else an explicit
  "no new abstraction justified" note.
- **`HANDOFF.md`** + **`plans/README.md`** — new state + next-session prompt.

## 4. Non-goals (do not implement)

- **No feature track** from "Beyond the MVP" (richer IDE, semantic/graph knowledge,
  native mobile, multi-user, remote execution, additional workspaces, offline/local
  models, wider integrations). The retrospective decides IF and WHAT, not how.
- **No new `@paios/*` package/module or abstraction** (rule 9); **no new protocol
  event/surface**; **no new dsh dependency**; **no dsh pin move** (rule 2); **no
  fork/patch** (rule 1).
- **No internet/public exposure** (rule 6); **no toolchain change**; **no history
  rewrite**.
- **No new ADR unless the evidence demands one.** If it does, draft it `status:
  proposed` only (accepting it is a separate act).

## 5. Acceptance

- `docs/post-m8-retrospective.md` exists, is internally consistent with `ROADMAP.md`
  / `HANDOFF.md` / `docs/mvp-complete.md` / the M8 findings, and gives a defensible
  updated position for **every** "Beyond the MVP" track, each tied to specific M8
  evidence (or its explicit absence).
- The load-bearing recommendation is stated unambiguously: the abstraction (if any)
  to schedule, or an explicit rule-9 "none justified — record why" with the strongest
  next deployment move named.
- `ROADMAP.md` "Beyond the MVP" cites the retrospective; any proposed milestone is a
  clearly-marked shell (proposed), not a scheduled task.
- Validation unchanged (docs-only): `pnpm test` still green at the M8.4 baseline
  (**51 files / 559 tests pass, +1 key-gated skip**); `git diff --check` clean; no
  credential/runtime/scratch added.

## 6. Handoff checklist

- [ ] `docs/post-m8-retrospective.md` written (status + evidence base + per-track
      findings + load-bearing recommendation)
- [ ] `docs/mvp-complete.md` §3 carries a superseding pointer
- [ ] `ROADMAP.md` "Beyond the MVP" refreshed + (proposed milestone shell OR explicit
      "none justified")
- [ ] `HANDOFF.md` updated with new state + fresh paste-ready next-session prompt
- [ ] `plans/README.md` records this retrospective
- [ ] `pnpm test` still green at baseline; `git diff --check` clean
- [ ] Commit with a `docs:` prefix; do not rewrite history
