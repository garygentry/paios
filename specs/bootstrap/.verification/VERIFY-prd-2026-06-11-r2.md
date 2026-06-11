# Verification Report: bootstrap (prd) — round 2
Date: 2026-06-11
Pipeline Stage: forge-3-specs (re-verifying forge-1-prd v3 after the codex foundation additions)
Artifacts Reviewed: specs/bootstrap/PRD.md (v3), specs/bootstrap/.pipeline-state.json

## Check Tally
Executed 15 of 15 prd-mode checks (CHECK-P01..P15): **12 pass, 3 fail, 0 n-a**.
Primary scrutiny (CHECK-P09 scope discipline) PASSED: every v3 requirement is a
definition/contract/scaffold obligation with enforcement explicitly deferred — no smuggled
implementation, no §6/C-6 violation, no contradiction with existing requirements. Cross-references
resolve (REQ-MEM-05↔REQ-ROAD-03↔REQ-SEC-01; REQ-SPEC-01↔REQ-SEC-02/MAINT-03/ROAD-03↔OQ-5;
SC-7→its 5 artifacts).

## Summary
- Total findings: 3 — Errors: 1 (V-001), Improvements: 2 (V-002, V-003), Gaps: 0, Inconsistencies: 0

## Findings

### V-001: OQ-5 "callable out" should be "called out" (typo garbles the forge-independence clause)
- **Severity:** error
- **Location:** PRD.md §7 OQ-5 vs §3.7 REQ-SPEC-01
- **Issue:** REQ-SPEC-01 says the addendum's forge-independent content is "**called out** so it
  survives if OQ-5 resolves away from feature-forge." OQ-5's paired clause reads "must keep its
  forge-independent content **callable out**" — not a phrase, and it inverts the meaning. The two
  clauses are deliberately mirrored, so the typo is conspicuous and could mislead a forge-3 author.
- **Suggested fix:** In OQ-5 change "callable out" → "called out" to match REQ-SPEC-01 exactly.
- **References:** PRD.md REQ-SPEC-01, OQ-5
- **Checklist:** CHECK-P04, CHECK-P15

### V-002: SC-7 "structurally conformant" names no canonical home for the observability artifact
- **Severity:** improvement
- **Location:** PRD.md §8 SC-7, §4.3 REQ-OBS-02
- **Issue:** SC-7 is a good existence/structure check, but four of its five artifacts have a concrete
  home (operating-model section, `meta/spec-addendum.md`, `meta/glossary.md`, the security-posture
  doc) while the fifth — "the observability stance (REQ-OBS-02)" — names no path/section. REQ-OBS-02
  describes a *plan* but doesn't pin where it lives, so that limb of the existence check has no fixed
  target. (The tech-spec/pipeline notes imply `meta/observability.md`, but the PRD doesn't commit it.)
- **Suggested fix:** Name the observability stance's single canonical home in SC-7 (and/or REQ-OBS-02)
  the way the other four are named — e.g. "the observability stance (REQ-OBS-02) in its single
  canonical home (`meta/observability.md`)." Keep it an existence check, not a content bar.
- **References:** PRD.md SC-7, REQ-OBS-02, REQ-NFR-AGENT-01
- **Checklist:** CHECK-P05

### V-003: "define criteria" requirements (REQ-MEM-05, REQ-ROAD-03, REQ-UX-01) enumerate sub-dimensions without a per-dimension floor
- **Severity:** improvement
- **Location:** PRD.md §3.3 REQ-MEM-05, §3.5 REQ-ROAD-03, §4.7 REQ-UX-01
- **Issue:** Each enumerates sub-dimensions to address and is testable at the existence level (right
  bar for a define-not-build PRD), but none states a minimum substance per dimension, so a one-line
  gesture literally satisfies the requirement while producing a hollow artifact. Same testability-
  floor pattern fixed for SC-1 in round 1. It is an improvement, not a gap (the reqs ARE verifiable).
- **Suggested fix:** Either append a one-clause floor to each (REQ-MEM-05: "each criterion states a
  concrete observable signal and ≥1 failure example"; REQ-UX-01: "each workflow expressed as a
  Given/When/Then acceptance criterion"; REQ-ROAD-03 is already depth-gated by SC-5, optionally add
  "each gate field is a verifiable statement, not a placeholder"), OR deliberately accept the
  existence bar and add one sentence to §8 noting depth is reviewed at forge-3, not gated at bootstrap.
- **References:** PRD.md REQ-MEM-05, REQ-ROAD-03, REQ-UX-01, SC-5
- **Checklist:** CHECK-P08, CHECK-P05

## Fix Execution Plan

### User Decisions Required
- **V-002:** observability stance home = standalone `meta/observability.md` (implied by tech-spec) — confirm.
- **V-003:** tighten REQ-MEM-05/REQ-UX-01 with a per-dimension floor (recommended) vs accept existence
  bar + add a §8 deferral sentence. REQ-ROAD-03 already covered by SC-5.

### Execution Steps
#### Step 1: Fix OQ-5 typo (V-001) — no decision needed
- Files: PRD.md §7. Action: "callable out" → "called out". Depends on: none.
#### Step 2: Pin observability canonical home in SC-7/REQ-OBS-02 (V-002)
- Files: PRD.md §8 (and optionally §4.3). Action: name `meta/observability.md` per the V-002 decision.
#### Step 3: Add per-dimension floors or a §8 deferral sentence (V-003)
- Files: PRD.md §3.3/§3.5/§4.7 (and optionally §8). Action: apply the V-003 decision.

Non-defects: 3 reports untracked (forge-5 relocation); `meta/*.md` specified-but-authored-later.

## Fix Progress (applied 2026-06-11)
- V-001: [APPLIED] §7 OQ-5 "callable out" → "called out".
- V-002: [APPLIED] §8 SC-7 now names the observability stance's canonical home `meta/observability.md`.
- V-003: [APPLIED] Substance floors added — REQ-MEM-05 ("each criterion states a concrete observable
  signal and ≥1 failure example"), REQ-UX-01 ("each workflow expressed as Given/When/Then, not a
  narrative"), REQ-ROAD-03 ("each gate field is a verifiable statement, not a placeholder").
