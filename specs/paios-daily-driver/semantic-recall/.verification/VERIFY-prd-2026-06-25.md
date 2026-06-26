# Verification Report — semantic-recall (prd mode)

- **Feature:** semantic-recall (epic member of `paios-daily-driver`)
- **Mode:** prd
- **Date:** 2026-06-25
- **Artifact verified:** `specs/paios-daily-driver/semantic-recall/PRD.md`
- **Checks executed:** 15 of 15 — 10 pass, 4 fail, 1 n/a
- **Findings:** 4 total — 1 gap, 1 inconsistency, 2 improvements, 0 errors

**Headline:** Charter contract coverage passes (`recall` → REQ-RECALL-02, `RecallResult` →
REQ-RECALL-04; `consumes` empty = n/a). The REQ-MEM-05 / Phase-2 acceptance gate is captured
unambiguously by REQ-EVAL-02 and surfaced in SC-2. The one blocking gap is the absence of
requirement priorities (V-001); V-003 is a charter↔PRD contradiction needing a user decision.

---

## V-001: No requirement carries a priority (P0/P1/P2)
- **Severity:** gap
- **Location:** `PRD.md` §3 Functional Requirements and §4 Non-Functional Requirements — all 21 REQ-* items
- **What's wrong:** No requirement carries a priority. The sibling Phase-1 PRD (`specs/fts5-recall/PRD.md`) assigns an explicit `Priority: P0/P1/P2` to every requirement, and downstream forge stages key off priority for must-have triage (CHECK-S02/S03, CHECK-B08, CHECK-T03). Without priorities, forge-3-specs and forge-4-backlog cannot distinguish must-have from nice-to-have, and the ship gate (REQ-EVAL-02) is not marked the P0 it clearly is.
- **Suggested fix:** Add a `- Priority: P0|P1|P2` line to every requirement, mirroring the fts5-recall convention. Suggested assignment: **P0** = REQ-IDX-01/02/03/05, REQ-RECALL-01/02/03/04, REQ-DEGRADE-01, REQ-EVAL-01/02, REQ-SEC-01/02/03; **P1** = REQ-IDX-04, REQ-RECALL-05/06, REQ-DEGRADE-02, REQ-EVAL-03, REQ-PERF-01, REQ-OBS-01, REQ-MAINT-01; **P2** = REQ-PERF-02, REQ-SCALE-01. (REQ-RECALL-02/04 are charter contracts and REQ-EVAL-02 is the ship gate — these MUST be P0.)
- **References:** `specs/fts5-recall/PRD.md`
- **Checklist:** CHECK-P07

## V-002: REQ-PERF-02 (index build time) has no measurable bound
- **Severity:** improvement
- **Location:** `PRD.md` §4.1, REQ-PERF-02
- **What's wrong:** REQ-PERF-02 says the initial build "MUST complete in a duration acceptable for a personal vault" — no number, so it is not testable, unlike REQ-PERF-01 (~1s warm) and the Phase-1 analogue (fts5 REQ-PERF-02: "within a few seconds").
- **Suggested fix:** State an order-of-magnitude budget for the REQ-SCALE-01 scale (hundreds–low-thousands of notes), e.g. "MUST complete a full embedding build of a low-thousands-note vault within a small number of minutes on the operator's Linux host." Keep the non-blocking clause (REQ-DEGRADE-01). Exact figure may defer to the tech spec, but a bound must exist.
- **References:** PRD.md REQ-PERF-01, REQ-SCALE-01; `specs/fts5-recall/PRD.md` REQ-PERF-02
- **Checklist:** CHECK-P08, CHECK-P11

## V-003: Charter/EPIC.md allow a hosted embedding model for OPEN-tier data; the PRD forbids hosted embeddings outright
- **Severity:** inconsistency
- **Location:** `PRD.md` §5 (C-LOCAL) and §6 Out of Scope vs. `specs/paios-daily-driver/epic-manifest.json` `features[0].charter` and `specs/paios-daily-driver/EPIC.md` §"semantic-recall"
- **What's wrong:** The epic charter (manifest + EPIC.md) permits "a hosted embedding model … only for OPEN-tier data, and the choice is recorded against C-1." The PRD removes this entirely: C-LOCAL is a **hard constraint** ("v1 MUST generate embeddings on-host with no network egress") and §6 lists "Hosted embedding models — explicitly excluded by C-LOCAL for v1." Genuine charter↔PRD contract drift.
- **Suggested fix:** Resolve deliberately and record. The PRD's local-only stance is the stronger, internally consistent posture (REQ-SEC-01), so the likely intent is that the PRD **tightened** the charter for v1. Add a one-line note to C-LOCAL (or §6) — "this narrows the epic charter, which permitted a hosted embedding model for OPEN-tier data; v1 defers any hosted-embedding path" — and **either** (a) update `EPIC.md` + `epic-manifest.json` charter prose to match (local-only for v1, hosted deferred), **or** (b) confirm with the user whether the OPEN-tier hosted path is wanted in v1. Do not silently leave manifest and PRD contradicting. **(Requires user decision — touches the epic manifest.)**
- **References:** `specs/paios-daily-driver/epic-manifest.json` features[0].charter; `specs/paios-daily-driver/EPIC.md`; PRD.md C-LOCAL, §6, REQ-SEC-01
- **Checklist:** CHECK-P13, CHECK-P15

## V-004: REQ-OBS-01 (audit log + transparency footer) has no success criterion
- **Severity:** improvement
- **Location:** `PRD.md` §4.3 REQ-OBS-01 vs. §8 Success Criteria
- **What's wrong:** REQ-OBS-01 requires extending the audit log to cover semantic recall/rebuilds (query hashed only) and a transparency footer indicating semantic-vs-degraded. No success criterion exercises it. SC-3 covers degradation behavior + operator notice but not the audit-log obligation (a security-relevant, observable requirement left with no acceptance hook).
- **Suggested fix:** Add **SC-8:** "The audit log records semantic recall queries (as hash only) and index/embedding rebuilds with no content egress, and the transparency footer states whether semantic recall was used or degraded to lexical-only (REQ-OBS-01)." Keep it an existence/structure check.
- **References:** PRD.md REQ-OBS-01, SC-3; `specs/fts5-recall/PRD.md` REQ-OBS-01/02
- **Checklist:** CHECK-P05, CHECK-P14

---

## Fix Execution Plan

A fresh agent can apply these in order. **Step 3 requires a user decision first (see V-003).**

1. **Add priorities to every requirement (V-001).** In `PRD.md` §3 and §4, add a
   `- Priority: P0|P1|P2` line to each of the 21 REQ-* items using the assignment in V-001.
   Ensure REQ-RECALL-02, REQ-RECALL-04, and REQ-EVAL-02 are P0.

2. **Quantify REQ-PERF-02 and add SC-8 (V-002, V-004).** In `PRD.md` §4.1, replace the vague
   "duration acceptable for a personal vault" in REQ-PERF-02 with an order-of-magnitude bound
   (e.g. "within a small number of minutes for a low-thousands-note vault"), keeping the
   non-blocking clause. In §8, add SC-8 covering REQ-OBS-01 per V-004.

3. **Resolve the hosted-embedding contradiction (V-003) — user decision gates this.** If the
   user confirms v1 is local-only: add the narrowing note to PRD §5/§6 **and** update
   `epic-manifest.json` `features[0].charter` + `EPIC.md` §"semantic-recall" so the charter
   reads local-only-for-v1 with hosted deferred; then re-run `epic-manifest.py validate`. If the
   user wants the OPEN-tier hosted path in v1: relax PRD C-LOCAL + §6 + REQ-SEC-01 to match the
   charter instead.
