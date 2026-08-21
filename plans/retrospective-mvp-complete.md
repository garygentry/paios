# Plan — MVP-complete retrospective / consolidation

## 1. Objective

The M0–M7 MVP roadmap is **complete**; every gate in `ROADMAP.md` is **MET**. The
"Beyond the MVP" section deliberately schedules **no** next task "until the MVP gates
show which abstractions are genuinely needed." This session produces exactly that
evidence: a durable, citable retrospective that (a) records the MVP-complete status
and validation baseline, (b) states the **honest boundary** of the evidence (every
proof is offline/deterministic composition over real seam instances — no real
network/TLS/OIDC/socket/clock/dsh-runtime/DOM), and (c) maps each candidate
"Beyond the MVP" track to **what the pilot already proved about whether it needs a
new abstraction** — the decision input a future ADR/milestone must cite.

This is **not** a roadmap-numbered task and adds **no** package, module, protocol
event, ADR, dsh dependency, or toolchain change. It is a rule-10 evidence pass: the
completed gates become the writeup the roadmap requires before new work is scheduled.

## 2. Non-goals (do not implement)

- **No Milestone 8, no post-MVP track, no ADR.** The retrospective *feeds* those; it
  does not start them. Selecting/scoping a track is a separate, ADR-backed decision.
- **No new package, module, protocol event, dsh dependency, or toolchain bump.**
- **No dsh pin move** (rule 2 — M7.5 landed `0.1.1-rc.2`); **no** fork/patch/vendor
  of dsh (rule 1); **no** stock dsh HTTP exposure (rule 6).
- **No history rewrite** (origin/codex/foundation at `80c1c6e`; M3.4–M7.7 unpushed).
- **No new abstraction** (rule 9) — the point of the doc is to say which are *not yet
  justified by evidence*.

## 3. Deliverables

- **`docs/mvp-complete.md`** — the single durable artifact, three parts:
  1. **Status & baseline** — gates MET; 47 files / 552 tests green on `0.1.1-rc.2`
     (cordis `4.0.1`); 28 `@paios/*` packages; node `^22.19 || >=24`; toolchain
     unmoved; the 10-step `docs/mvp.md` demonstration mapped to the gate that proves it.
  2. **Known gaps / evidence boundary** — everything proven is **offline**; the list of
     what was deliberately *not* exercised (real transport/TLS/OIDC/socket/timer/clock,
     a live dsh runtime process, an LLM/model provider, a real sqlite multi-process, a
     DOM/React/screen-reader renderer, a real homelab deployment), plus the documented
     benign install side effects (15 dsh leaf packages transitively at `0.1.0-rc.6`).
  3. **Abstraction findings** — per candidate track (additional UI workspaces, more
     nodes, multi-user separation, remote execution providers, semantic/graph
     knowledge, native mobile clients, offline/local models, richer IDE features,
     wider integrations): **proven-needs-no-new-abstraction** vs **not-yet-justified**
     vs **would-need-an-ADR-when-a-concrete-need-appears**, each tied to the gate/rule.
- **Pointer updates:** `ROADMAP.md` "Beyond the MVP" (cite the retrospective as the
  decision input); `HANDOFF.md` (new current state + a fresh paste-ready prompt for the
  *next* decision session); `plans/README.md` (record this consolidation).

## 4. Acceptance

- `docs/mvp-complete.md` exists and is internally consistent with `ROADMAP.md` /
  `HANDOFF.md` / `docs/mvp.md`; every quantitative claim (test count, pins, package
  count) matches a verified command in this session.
- The abstraction-findings section gives a defensible position for **every** track the
  "Beyond the MVP" list names, so a future ADR can cite it rather than re-derive it.
- Validation unchanged: `pnpm test` still **47 files / 552 tests**; `pnpm typecheck` /
  `pnpm build` green (docs-only change touches no source).
- `git diff --check` clean; no credential/runtime/scratch added.

## 5. Security / mobile considerations

Docs-only; no runtime, surface, or authority change. The doc itself repeats the
security posture (offline proofs, rules 4/5/6 held) as part of the honest boundary,
and names the mobile evidence as view-model-level (renderer-independent), flagging a
real DOM/native client as future, deployment-gated work.

## 6. Handoff checklist

- [ ] `docs/mvp-complete.md` written (status + known-gaps + abstraction findings)
- [ ] `ROADMAP.md` "Beyond the MVP" cites the retrospective
- [ ] `HANDOFF.md` updated with new state + fresh paste-ready decision-session prompt
- [ ] `plans/README.md` records the consolidation
- [ ] `pnpm test` still 47/552 green; `git diff --check` clean
- [ ] Commit with a `docs:` prefix; do not rewrite history (origin at `80c1c6e`)
