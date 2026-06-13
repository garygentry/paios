# Spec Addendum — Future Implementation-Spec Contract

This is the project-level **future-spec contract**: a thin layer **on** the feature-forge pipeline, not a standalone spec template. It applies to **every future executable pillar feature** (REQ-SPEC-01). It is the single canonical home for the additions PAI-OS layers on top of forge.

This document **complements feature-forge — it does not replace it.** Future specs are still authored with the forge pipeline (`forge-1-prd → forge-2-tech → forge-3-specs → …`); this addendum names only the delta forge does not already cover.

---

## What feature-forge already mandates (do NOT duplicate)

Future specs inherit all of this from forge. State it, then build on it — do not re-mint any of it:

- **Fixed spec archetypes** — `00-core-definitions`, `01-architecture-layout`, `NN-testing-strategy`, plus conditional subsystem / integration / migration docs.
- **Per-doc `Dependencies` and `Verification` sections.**
- **Bidirectional REQ-ID traceability** — `TRACEABILITY.md`, per-doc Requirement Coverage tables, and `feature-forge/scripts/validate-traceability.py`.
- Public interfaces, tests, and error handling for executable code.

### Traceability: use forge's mechanism, do not invent a new one

Future specs **point at forge's existing traceability mechanism** — `TRACEABILITY.md` + per-doc Requirement Coverage tables + `validate-traceability.py` — and add **no parallel traceability format** (REQ-SPEC-01). The no-parallel-mechanism discipline that governed bootstrap (one authoritative home per rule) **persists past bootstrap**: a second tracking scheme is exactly the duplication this contract forbids.

---

## The four forge-complementary additions

These are the **only** four additions. Each future executable / tooling / MCP spec must address all four:

1. **Minimum threat model + trust/approval boundaries** (REQ-SEC-02). The spec must address the seven threat categories in `meta/security-posture.md` §5.2 and declare its approval boundaries — what the feature may do autonomously vs. what requires a human (see `meta/integration.md`).

2. **Eval / acceptance plan beyond unit tests** — the **REQ-MEM-05 pattern**. A named evaluation set with expected results *and* failure examples, asserting **usefulness** (not mere text-match): precision / noise, provenance, freshness, conflict handling, retention / decay, and negative memory. Unit tests alone are not an acceptance plan for a memory/retrieval capability.

3. **Stable-vs-volatile stability markers** (REQ-MAINT-03). Each decision is marked **stable principle** vs **volatile implementation detail** (per the pillar-doc `## Stability` section). Volatile claims note a review cadence; provider-specific specs cite **current official docs**, not only the mid-2026 research reports (C-7).

4. **Roadmap entry/exit gates** (REQ-ROAD-03). Each feature's spec carries the six-field gate block from `roadmap/roadmap.md` §9.2 (Entry prerequisites · Deliverable / runnable capability · Acceptance test · Security / trust review · Docs update required · Next phase unblocked when), so the roadmap stays executable rather than aspirational.

---

## Pipeline-agnosticism (OQ-5 survival clause)

Additions 1–4 are **pipeline-agnostic**. They are requirements on the **content** of any future spec, independent of feature-forge's mechanics, so they **survive if OQ-5 resolves away from feature-forge**. This addendum points future specs at forge's traceability mechanism (adding no parallel format), but the four additions themselves do not depend on forge — drop in a different pipeline and the four still bind.
