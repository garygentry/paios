# Verification Report: fts5-recall (backlog)
Date: 2026-06-21
Pipeline Stage: forge-4-backlog complete; forge-verify-backlog (this pass)
Artifacts Reviewed: backlog.json (16 items), PRD.md, tech-spec.md, TRACEABILITY.md, 00-core-definitions.md, 01-architecture-layout.md, 02-index-store.md, 03-recall-and-ranking.md, 04-conflict-detection.md, 05-eval-and-seed-corpus.md, 06-testing-strategy.md

Verification method: 4 parallel forge-verifier instances over disjoint CHECK-B slices
(scoping/AC: B11–B14,B25 · dependency/ordering: B15–B19 · spec-coverage/completeness: B07–B10,B20–B24 · schema/enum: B01–B06), plus the runner validator `rauf backlog validate` (valid, 0 findings). All 25 backlog checks executed.

## Summary
- Total findings: 5
- Gaps: 2
- Inconsistencies: 1
- Improvements: 2
- Errors: 0

Clean dimensions (no findings): dependency/ordering sanity (B15–B19 — graph is a well-formed DAG, foundation root 001 correct, all producer→consumer contracts reachable) and schema/enum correctness (B01–B06 — validates against `.rauf/backlog.schema.json` including `additionalProperties:false`).

## Findings

### V-001: Item 014 inline criteria list contradicts the normative EVAL_CRITERIA order
- **Severity:** inconsistency
- **Location:** backlog.json, item 014, `description` field
- **Issue:** The description enumerates the criteria as "(usefulness, precision, freshness, conflict, retention, negative-memory, and the seventh per 00 §6)" — listing six by name and deferring "the seventh" vaguely. The normative tuple in 00-core-definitions.md §6 (lines 334–337) is `("usefulness", "precision", "provenance", "freshness", "conflict", "retention", "negative-memory")`. The missing criterion is **provenance**, and it is the **3rd** element, not the 7th. A fresh agent following the inline list literally would author the dataset with the wrong criterion set/order and then fail item 014's own AC ("criteria in EVAL_CRITERIA order"). Item 001 handles the same tuple more safely by saying "EVAL_CRITERIA (the 7-tuple)" without re-ordering it.
- **Suggested fix:** Replace the parenthetical in item 014's description with the exact tuple from 00 §6: "the 7 EVAL_CRITERIA criteria in order (usefulness, precision, provenance, freshness, conflict, retention, negative-memory)". Remove the "and the seventh per 00 §6" phrasing.
- **References:** 00-core-definitions.md §6 (lines 334–337); backlog.json item 001 description; item 014 acceptanceCriteria
- **Checklist:** CHECK-B12

### V-002: Item 011 retires `_iter_recall_notes` with an undecided "may be removed or reused" instruction
- **Severity:** improvement
- **Location:** backlog.json, item 011, `description` field ("_iter_recall_notes may be removed or reused by the indexer per 02 §3")
- **Issue:** This is the one place in an otherwise highly-deterministic item that leaves a decision to the agent ("may be removed or reused"). Item 004's description already commits to a direction — `_indexable_notes` "mirrors the existing `_iter_recall_notes` rglob pattern", implying `_iter_recall_notes` is kept/reused. The ambiguity could lead a fresh agent on item 011 to delete a helper that item 004 relies on, or to leave dead code. No acceptance criterion gates this either way, so neither outcome is verifiable.
- **Suggested fix:** Resolve the decision in item 011's description to match item 004's assumption — e.g. "Retire only the old substring matcher `_matches_query`; leave `_iter_recall_notes` in place (the indexer in 004 mirrors its rglob pattern)." This makes item 011's existing AC ("old substring `_matches_query` recall path is removed") the sole, unambiguous deletion.
- **References:** backlog.json item 004 description; item 011 acceptanceCriteria; 02-index-store.md §3
- **Checklist:** CHECK-B12, CHECK-B13

### V-003: Seed-corpus "genuine distilled content" criteria are not objectively verifiable
- **Severity:** improvement
- **Location:** backlog.json, item 012 acceptanceCriteria (the "genuine distilled content" criterion); item 013 (implicit via descriptions/subtasks "bodies distilled from the reports")
- **Issue:** Item 012's AC "Bodies contain genuine distilled content (not lorem/placeholder) sourced from knowledge/sources/reports/" is subjective — "genuine"/"distilled" have no mechanical pass/fail check, and a self-grading agent will always mark its own prose as "genuine". Item 013 carries the same expectation in its description but has no equivalent AC at all. Acceptable for a `chore`, but as written it cannot gate the iteration objectively.
- **Suggested fix:** Make it checkable by anchoring to the source: e.g. "Each note body cites at least one wikilink slug present in knowledge/maps/Sources.md and contains no placeholder tokens (lorem/TODO/TBD/xxx)" — both grep-able. Add the same AC to item 013.
- **References:** backlog.json item 012 AC; item 013 acceptanceCriteria; 05-eval-and-seed-corpus.md §4.1
- **Checklist:** CHECK-B13

### V-004: Item 014 bundles three deliverables (dataset + harness + subcommand) on the critical path without a delegation/breakdown
- **Severity:** gap
- **Location:** backlog.json, item 014 (`description`, `estimatedIterations`, missing `agentDelegation`)
- **Issue:** Item 014 does three separable things: (1) author the `tools/recall_eval.json` dataset (7 criteria referencing real seed paths), (2) implement the `_run_eval` harness + `EvalDatasetError` validation, and (3) wire the `cmd_eval` / `eval` subparser into `build_parser`. It also carries the open-ended tuning work (Q-T1/Q-T2 — "tune weights + opposition-cue grammar against the real pair"), which can exceed 2 iterations. The two seed-authoring chores (012, 013) — arguably more uniform — both got `agentDelegation` breakdowns, while 014 (more heterogeneous, and on the critical path before 015/016) did not. Risk: a single loop iteration touching a data file, two layers of harness code, the CLI parser, AND tuning, exceeding what one iteration can land cleanly.
- **Suggested fix:** Either (a) split item 014 into "014a: author recall_eval.json + EvalDatasetError dataset-validation" and "014b: _run_eval harness + cmd_eval/eval wiring + tuning pass" with 014b dependsOn 014a (and repoint 015/016 `dependsOn` accordingly); or (b) add an `agentDelegation` block analogous to 012/013 splitting dataset-authoring from harness+CLI, and carve the Q-T1/Q-T2 tuning into a follow-up. If kept as one item, make the `estimatedIterations` rationale explicitly acknowledge the tuning loop. Re-run `rauf backlog validate` afterward.
- **References:** backlog.json item 014 description + notes; items 012/013 agentDelegation blocks (the in-project pattern for splitting large items); 05-eval-and-seed-corpus.md §2/§3; downstream items 015/016 (`dependsOn` 014)
- **Checklist:** CHECK-B25, CHECK-B11

### V-005: No backlog item covers REQ-PERF-01 / SC-6 performance smoke (spec 06 §5.6)
- **Severity:** gap
- **Location:** backlog.json — item 015 (test_recall.py suite) acceptanceCriteria; no other item
- **Issue:** REQ-PERF-01 ("recall MUST feel interactive, sub-second; target < 500 ms incl. staleness check") is **P0** and underpins SC-6. TRACEABILITY maps REQ-PERF-01 and SC-6 to `06 §5.6`, where spec 06 defines a concrete **performance smoke**: synthesize a few-thousand-note temp vault and assert a `recall` (including the staleness refresh) completes under a generous CI ceiling. Item 015 carries the **no-socket** half of §5.6 ("a no-socket smoke asserting both recall AND the eval path open no socket") but **not** the **timing/scale** half — no AC or description text in any item requires the few-thousand-note synthetic vault or the under-ceiling recall-latency assertion. A grep across the backlog for `500 | sub-second | interactive | latency | perf` returns zero hits. As written, item 015 could ship without the perf smoke and still pass every AC, leaving the only P0 performance requirement unverified.
- **Suggested fix:** Add an acceptanceCriteria entry to item 015 (and a description clause) covering §5.6's perf smoke, e.g.: "A performance smoke synthesizes a few-thousand-note temp vault and asserts `recall` (including the staleness refresh) completes under a generous CI ceiling (< 2 s in CI; the < 500 ms local target is not a hard CI assertion, to avoid timing flakiness), per 06 §5.6 / REQ-PERF-01 / SC-6." Item 015 is the correct home (it already owns the no-socket half of §5.6 and dependsOn the full recall pipeline 011). Do not change `dependsOn` or `estimatedIterations`.
- **References:** PRD.md §4.1 REQ-PERF-01 (P0), §8 SC-6; TRACEABILITY.md rows REQ-PERF-01 / SC-6 → `06 §5.6`; 06-testing-strategy.md §5.6; backlog item 015 (dependsOn 011, 014)
- **Checklist:** CHECK-B08

## Fix Execution Plan

### User Decisions Required
- **V-004:** [RESOLVED 2026-06-21] Decision: **add an in-place `agentDelegation` block** (lower churn; keeps item id 014 and the dependency graph intact). Split option declined.
- **V-002:** [RESOLVED 2026-06-21] Decision: **keep / reuse `_iter_recall_notes`** (matches item 004's mirror-the-rglob assumption). Item 011 now retires only `_matches_query`.

All other findings (V-001, V-003, V-005) were applied directly with no decision.

### Execution Steps

Apply in order. Each step is self-contained.

#### Step 1: Fix item 014 EVAL_CRITERIA enumeration
- **Files:** specs/fts5-recall/backlog.json (item 014 `description`)
- **Addresses:** V-001
- **Checklist:** CHECK-B12
- **Action:** Replace "(usefulness, precision, freshness, conflict, retention, negative-memory, and the seventh per 00 §6)" with the verbatim ordered 7-tuple "(usefulness, precision, provenance, freshness, conflict, retention, negative-memory)".
- **Depends on:** none
- **Rationale:** Pure text correction; do first so any later 014 edits build on the corrected list.

#### Step 2: Disambiguate `_iter_recall_notes` retirement in item 011
- **Files:** specs/fts5-recall/backlog.json (item 011 `description`)
- **Addresses:** V-002
- **Checklist:** CHECK-B12, CHECK-B13
- **Action:** Change "_iter_recall_notes may be removed or reused by the indexer per 02 §3" to commit to keeping it (per item 004's mirror-the-rglob assumption), retiring only `_matches_query`.
- **Depends on:** User decision on V-002
- **Rationale:** Removes the only undecided instruction; aligns 011 with 004's contract.

#### Step 3: Make seed-corpus content criteria verifiable
- **Files:** specs/fts5-recall/backlog.json (item 012 AC; item 013 acceptanceCriteria)
- **Addresses:** V-003
- **Checklist:** CHECK-B13
- **Action:** Reword item 012's "genuine distilled content" AC to a grep-able criterion (wikilink slug from knowledge/maps/Sources.md present + no lorem/TODO/TBD/xxx tokens); add the same AC to item 013.
- **Depends on:** none
- **Rationale:** Converts subjective gate to objective; grouped with the other seed-corpus edit.

#### Step 4: Add the REQ-PERF-01 / SC-6 perf-smoke coverage to item 015
- **Files:** specs/fts5-recall/backlog.json (item 015 `description` + acceptanceCriteria)
- **Addresses:** V-005
- **Checklist:** CHECK-B08
- **Action:** Extend item 015's description to also author the §5.6 perf smoke (synthesize a few-thousand-note temp vault; assert recall incl. staleness refresh under a generous CI ceiling) and add the acceptanceCriteria entry in the V-005 suggested fix. Do not change `dependsOn` or `estimatedIterations`.
- **Depends on:** none
- **Rationale:** Closes the only P0 coverage gap; item 015 already owns the sibling no-socket smoke.

#### Step 5: Reduce item 014 scope
- **Files:** specs/fts5-recall/backlog.json (item 014; if split, also items 015/016 `dependsOn`)
- **Addresses:** V-004
- **Checklist:** CHECK-B25, CHECK-B11
- **Action:** Per the V-004 user decision, either split 014 into 014a/014b (and repoint 015/016 `dependsOn`) or add an `agentDelegation` block splitting dataset-authoring from harness+CLI, carving out the Q-T1/Q-T2 tuning. Re-run `rauf backlog validate` afterward to confirm schema + dependency-graph validity.
- **Depends on:** User decision on V-004; do last (largest structural change) so Steps 1–4's smaller edits are not disturbed.
- **Rationale:** Structural; ordered last to minimize churn against the other edits.

#### Step 6: Re-validate
- **Files:** —
- **Addresses:** all
- **Action:** Run `rauf backlog validate . --backlog specs/fts5-recall --specs-dir specs/fts5-recall --json` and confirm `{ valid: true, findings: [] }`.
- **Depends on:** Steps 1–5
- **Rationale:** Guards against any JSON/dependency breakage introduced by the edits.

## Fix Progress
- Step 1: [APPLIED] 2026-06-21 — V-001: item 014 description now uses the verbatim ordered 7-tuple "(usefulness, precision, provenance, freshness, conflict, retention, negative-memory)".
- Step 2: [APPLIED] 2026-06-21 — V-002: item 011 description now keeps `_iter_recall_notes` (indexer in item 004 mirrors its rglob pattern), retiring only `_matches_query`.
- Step 3: [APPLIED] 2026-06-21 — V-003: item 012 AC reworded to grep-able (wikilink slug from Sources.md + no placeholder tokens); item 013 gained a scoped no-placeholder/wikilink AC.
- Step 4: [APPLIED] 2026-06-21 — V-005: item 015 description + AC now cover the 06 §5.6 perf smoke (few-thousand-note vault, recall under a generous CI ceiling, REQ-PERF-01 / SC-6).
- Step 5: [APPLIED] 2026-06-21 — V-004: item 014 gained an `agentDelegation` block (concurrency 2) splitting dataset-authoring / harness+CLI / tuning; dependency graph unchanged.
- Step 6: [APPLIED] 2026-06-21 — `rauf backlog validate` re-run: { valid: true, findings: [] }.
