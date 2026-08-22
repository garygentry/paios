# Plan — post-M9 review

## 1. Objective

Milestones M0–M9 are **complete**; every gate is **MET**. Milestone 9 (real-deployment
continuation, ADR-0006 — **no new ADR**) turned the M8 server-half pilot into a **running,
authenticated, client-connected** pilot: a continuous supervised node (M9.1), the shipped
client half folding real node events over a real ADR-0003 gateway relay (M9.2), and real
OIDC/PKCE users + revocable device sessions validated by the shipped `CapabilityAuthorizer`
(M9.3). This session revisits the roadmap's "Beyond the MVP" tracks **with that evidence**
and records, per track, the updated abstraction finding.

This is a **decision/docs task, not a feature build** (the post-M8 retrospective precedent).
It answers one load-bearing question: **does the authenticated, client-connected pilot now
genuinely demand any "Beyond the MVP" track — or is the strongest next move to deepen the
pilot further?** Per rule 10 a review is complete only when its finding changes a contract,
ADR, or plan, so the deliverable ends by updating `ROADMAP.md` and recording the recommended
next slice (or, if none, why).

## 2. Evidence-to-finding method (per track)

For each "Beyond the MVP" track:

1. State the **prior finding** (`docs/post-m8-retrospective.md` §2 — recorded when the pilot
   was the server half only, ephemeral, single-user bearer).
2. Cite the **specific M9 evidence** (M9.1 continuous operation, M9.2 client half + real
   event fold + mobile matrix, M9.3 OIDC/device/assertion/revocation) that bears on it — or
   state plainly that M9 exercised nothing relevant to it.
3. Record the **updated finding** in one of three categories: **PROVEN-AGNOSTIC**,
   **NOT-YET-JUSTIFIED**, **ADR-GATED**.
4. Note whether M9 **moved the category** and why.

## 3. Deliverable shape

- **`docs/post-m9-review.md`** — the durable artifact. **Decision: a NEW doc that supersedes
  `docs/post-m8-retrospective.md` §2** for the per-track findings, not a rewrite of it
  (AGENTS.md: "append history through supersession rather than rewriting it"). Contents:
  1. Status + the M9 evidence base (what became real vs. the updated honest boundary — what
     M9 did **not** exercise).
  2. Per-track updated findings (§2 method), with a summary table.
  3. The load-bearing recommendation: which abstraction (if any) M9 now justifies (**none**);
     the strongest deepening move; each ADR-gated candidate named with the boundary it crosses.
- **`ROADMAP.md`** — "Beyond the MVP" findings refreshed to cite this review; the recommended
  next slice recorded as **M9.4 (pending)** — an additive real-deployment-continuation slice
  past the met M9 gate.
- **`HANDOFF.md`** + **`plans/README.md`** — new state + a fresh paste-ready next-session
  prompt for the recommended slice.

## 4. Decision (confirmed with the user)

The user confirmed the recommended deepening direction: **a second workspace surface over the
real client half** (proposed **M9.4**) — drive a **knowledge (or operations)** session
end-to-end through the real ADR-0003 relay and the shipped client half, re-proving the M7.7
kind-agnostic platform + the M6 shared-knowledge plane over **real I/O** (M9.2/M9.3 proved
only *coding*). Zero new abstraction (M7.7's `kind` is a field; the M6 plane is shipped), no
ADR (real-deployment continuation inside ADR-0006), within every hard boundary.

## 5. Non-goals (do not implement)

- **No feature track** from "Beyond the MVP". The review decides IF and WHAT; it does not
  build M9.4 (rule 13 fired at the M9 gate — M9.4 is a fresh session).
- **No new `@paios/*` package/module or abstraction** (rule 9); **no new protocol
  event/surface**; **no new dsh dependency**; **no dsh pin move** (rule 2); **no fork/patch**
  (rule 1).
- **No internet/public exposure** (rule 6); **no toolchain change**; **no history rewrite**.
- **No new ADR** — the M9 evidence demands none.

## 6. Acceptance

- `docs/post-m9-review.md` exists, is internally consistent with `ROADMAP.md` / `HANDOFF.md`
  / `docs/post-m8-retrospective.md` / the M9 findings, and gives a defensible updated position
  for **every** "Beyond the MVP" track, each tied to specific M9 evidence (or its explicit
  absence).
- The load-bearing recommendation is stated unambiguously: **no abstraction justified**
  (rule 9), with the recommended deepening slice (M9.4 — second workspace surface) named and
  the rule-9/ADR gate it clears stated.
- `ROADMAP.md` "Beyond the MVP" cites the review; M9.4 is a clearly-marked `pending`
  continuation slice, not a scheduled feature track.
- Validation unchanged (docs-only): `pnpm test` still green at the M9.3 baseline (**54 files
  / 568 tests pass, +3 env-gated skips**); `git diff --check` clean; no
  credential/runtime/scratch added.

## 7. Handoff checklist

- [x] `docs/post-m9-review.md` written (status + evidence base + per-track findings +
      load-bearing recommendation)
- [x] `ROADMAP.md` "Beyond the MVP" refreshed + M9.4 recorded as a pending continuation slice
- [x] `HANDOFF.md` updated with new state + a fresh paste-ready next-session prompt (M9.4)
- [x] `plans/README.md` records this review + points the next plan at M9.4
- [x] Docs-only change (5 markdown files); baseline unaffected (no code/test touched);
      `git diff --check` clean
- [ ] Commit with a `docs:` prefix; do not rewrite history (awaiting user go-ahead)
