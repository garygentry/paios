# Verification Findings: semantic-recall — backlog

- **Feature:** semantic-recall (epic: paios-daily-driver)
- **Mode:** backlog
- **Date:** 2026-06-26
- **Pipeline stage:** forge-4-backlog complete (commit 727d3c9, 11 items); forge-verify-backlog
- **Verifier dispatch:** 4 parallel `forge-verifier` instances (item-scoping/AC, dependency/ordering, spec-coverage/traceability, schema/enum)
- **Deterministic validators:** `rauf backlog validate` → exit 0, 0 findings

## Checks Executed

| Dimension | CHECK-IDs | Result |
|---|---|---|
| Item scoping & AC quality | B11–B14 (+ size/independence/runnable facets) | 4 pass, 0 fail |
| Dependency & ordering | B15–B19 | 5 pass, 0 fail |
| Spec coverage & traceability | B07–B10 (+ B22/B24 facets) | 4 pass, 2 partial |
| Schema & enum correctness | B01–B06 (+ field-convention) | 6 pass, 0 fail |

Coverage map (spec → items): all 7 implementation specs referenced by ≥1 item; 17 `specReferences` paths resolve; all P0 PRD requirements trace to item ACs; volatile pins captured (item 002 freeze, item 003 EMBED_* constants, item 001 `_models_dir`/RRF_K). Schema clean against authoritative `rauf/schemas/backlog.schema.json`.

## Summary

- **Total findings:** 5 (after dedup across instances)
- **Gaps:** 2
- **Inconsistencies:** 0
- **Improvements:** 3
- **Errors:** 0

The backlog is high quality: acyclic dependency graph that is a valid topological sort, no dangling/forward refs, schema-clean, ACs command-backed and runnable. Both gaps are missing-test-coverage gaps in item 010/009, each independently confirmed by two verifiers.

---

## Findings

### V-001: Item 010 omits `PerfTest` (06 §5.9) — only automated coverage for SC-5 / REQ-PERF-01
- **Severity:** gap
- **Location:** backlog.json item `010` (description step 3 class enumeration + acceptanceCriteria); spec `06-testing-strategy.md` §5.9
- **What's wrong:** Item 010's description step 3 is a *closed* enumeration of test classes to create — "EmbeddingPathTest, FusionTest, DegradationTest, NoEgressTest, SecretFloorTest, RebuildTest, PinGuardTest, StalenessTest, and an AuditAndFooterTest" — nine classes. Spec 06 §5 defines ten; the omitted `PerfTest` (§5.9, `@skipUnless(SEMANTIC_AVAILABLE)`, warm fused-recall latency tripwire) is, per the §1 coverage matrix, the **sole** automated coverage for `SC-5 / REQ-PERF-01`. A fresh agent following item 010 literally would not author it, shipping the warm-latency NFR with zero test coverage and no accountable item.
- **Suggested fix:** Add `PerfTest` to item 010 step 3's class list (after `StalenessTest`, before `AuditAndFooterTest`, matching §5.9). Add an acceptance criterion: "`PerfTest` (`@skipUnless(SEMANTIC_AVAILABLE)`) times a warm fused recall under the loose CI ceiling (06 §5.9, SC-5/REQ-PERF-01) and is reported *skipped* (not failed) in the lexical-only lane." Note the ceiling constant `WARM_CEILING_S` is VOLATILE per §5.9.
- **References:** 06-testing-strategy.md §5.9, §1 coverage matrix, §6(a); PRD REQ-PERF-01 / SC-5
- **Checklist:** CHECK-B07, CHECK-B12, CHECK-B13, CHECK-B24
- **Confirmation:** independently flagged by the scoping verifier and the spec-coverage verifier.

### V-002: `EvalVersionDecouplingTest` (06 §7 / §5.11) has no owning item
- **Severity:** gap
- **Location:** backlog.json items `009` and `010`; spec `06-testing-strategy.md` §7 (and §5.11), §9 verification line
- **What's wrong:** Spec 06 §7 defines `EvalVersionDecouplingTest.test_eval_dataset_v1_validates_after_db_schema_bump_to_2`, called "the single guard for the most error-prone edit in the feature" (the SCHEMA_VERSION 1→2 vs. EVAL_SCHEMA_VERSION decoupling, researcher conflict #4), to live in `test_recall.py` or `test_semantic.py`. Item 009 owns the production decoupling edits (4a–4d) but its ACs assert behavior without requiring authorship of this named regression test; item 010 enumerates only the §5 classes. The dedicated guard for the riskiest edit is therefore orphaned.
- **Suggested fix:** Assign authorship to item 009 (natural owner — it lands the edit the test guards, is dep-free for this test, and runs in both lanes). Add a description step and acceptance criterion: "Add `EvalVersionDecouplingTest` (06 §7) to tools/test_recall.py asserting that with SCHEMA_VERSION==2 and EVAL_SCHEMA_VERSION==1, `_run_eval` over a schema_version-1 eight-criteria dataset returns `len(EVAL_CRITERIA)` results without raising." Item 009 already `dependsOn [001, 008]`; no dependency change needed.
- **References:** 06-testing-strategy.md §7, §5.11, §9; 05-eval-and-seed-corpus.md §4b; 00-core-definitions.md §6; backlog items 009, 010
- **Checklist:** CHECK-B07, CHECK-B12, CHECK-B13, CHECK-B24
- **Confirmation:** flagged as a gap by the spec-coverage verifier and as an improvement by the scoping verifier; merged at the higher severity (gap).

### V-003: Item 010 ACs do not assert the §6(a) per-symbol coverage bar
- **Severity:** improvement
- **Location:** backlog.json item `010` acceptanceCriteria; spec `06-testing-strategy.md` §6(a)
- **What's wrong:** Spec 06 §6(a) sets a structural gate — "every new public/handler symbol in 00–05 has ≥1 direct unit test" — naming `_refresh_embeddings`, `_load_embedding_matrix`, `_rrf_fuse`, `_to_recall_results`, `_semantic_search`, `_synthesize_semantic_hits`, `vector_to_blob`/`blob_to_vector` round-trip, `cosine_topk`, etc. Item 010's ACs assert lane behavior (skips, import safety, NoEgress, typeCheckCommand) but not this per-symbol bar, so "done" is under-specified relative to the spec's own verification gate.
- **Suggested fix:** Add an AC to item 010 referencing 06 §6(a): "Each new public/handler symbol named in 06 §6(a) (`_refresh_embeddings`, `_load_embedding_matrix`, `_rrf_fuse`, `_semantic_search`, `_synthesize_semantic_hits`, `_to_recall_results`, `vector_to_blob`/`blob_to_vector` round-trip, `cosine_topk`) is exercised by name in ≥1 test class."
- **References:** 06-testing-strategy.md §6(a); backlog item 010
- **Checklist:** CHECK-B24

### V-004: Item 005 bundles six subsystems — upper bound of single-iteration scoping
- **Severity:** improvement
- **Location:** backlog.json item `005` (`estimatedIterations: 2`), description steps 1–6
- **What's wrong:** Item 005 bundles `_embed_text`, `_refresh_embeddings` (batch/degradation/upsert), the `_refresh_index` hook, `_embeddings_pin_ok` pin guard, the sha256 back-fill path, and `_load_embedding_matrix` — six numbered work-units with six ACs, the heaviest item in the backlog. The pieces share the secret/scope chokepoint (a defensible cohesion argument), but it is the item most at risk of overrunning one rauf iteration.
- **Suggested fix:** Optional / user-gated. If splitting: 005a = embeddings write-path (steps 1–5, all mutating `embeddings`); 005b = `_load_embedding_matrix` read-path (step 6) with `005b dependsOn 005a`; repoint item 007's `dependsOn` from `005` to `005b` (007 consumes `_load_embedding_matrix`). Default recommendation: keep as-is; split only if the loop overruns.
- **References:** 03-index-and-storage.md §3–§5; backlog item 007 `dependsOn ["003","005","006"]`
- **Checklist:** CHECK-B11

### V-005: Abbreviated `py_compile ...` in ACs of items 005/006/007/009
- **Severity:** improvement
- **Location:** backlog.json items `005`, `006`, `007`, `009` — final acceptanceCriteria entry ("python3 -m py_compile ... and python3 -m unittest discover ...")
- **What's wrong:** Four items abbreviate the type-check command with an ellipsis rather than the full file list. Not a schema/enum defect (ACs are free-text prose; the loop runner executes `forge.config.json` `typeCheckCommand`/`testCommand`, not these strings), but less self-contained than the fully-spelled form used in items 001/003.
- **Suggested fix:** Optional. Replace `python3 -m py_compile ...` with the explicit `forge.config.json` `typeCheckCommand`: `python3 -m py_compile tools/memory.py tools/test_memory.py tools/test_recall.py`. Leave as-is if the shorthand is intentional — no execution impact.
- **References:** forge.config.json (`typeCheckCommand`); items 001/003 (full-form examples); item 010 (extends typeCheckCommand with `tools/semantic.py tools/test_semantic.py`)
- **Checklist:** CHECK-B02

---

## Fix Execution Plan

### User Decisions Required
- **V-004** (item 005 split): user judgment — keep one cohesive 2-iteration item (recommended) or split into 005a/005b. Apply only if the loop overruns.
- **V-005**: cosmetic — apply for consistency or leave as intentional shorthand.

### Execution Steps

#### Step 1 — Add `PerfTest` and the §6(a) coverage AC to item 010 *(grouped: same item)*
- **Files:** specs/paios-daily-driver/semantic-recall/backlog.json
- **Addresses:** V-001, V-003
- **Checklist:** CHECK-B07, CHECK-B12, CHECK-B13, CHECK-B24
- **Action:** In item 010 description step 3, insert `PerfTest` into the class enumeration (after `StalenessTest`, before `AuditAndFooterTest`) with the 06 §5.9 note. Add two acceptance criteria: (a) `PerfTest` is `@skipUnless(SEMANTIC_AVAILABLE)`, times a warm fused recall under the loose ceiling (06 §5.9, SC-5/REQ-PERF-01), and is skipped (not failed) in the lexical-only lane; (b) each §6(a)-named symbol is exercised by name in ≥1 test class.

#### Step 2 — Assign `EvalVersionDecouplingTest` to item 009
- **Files:** specs/paios-daily-driver/semantic-recall/backlog.json
- **Addresses:** V-002
- **Checklist:** CHECK-B07, CHECK-B12, CHECK-B13, CHECK-B24
- **Action:** Add a description step + acceptance criterion to item 009 requiring authorship of `EvalVersionDecouplingTest` (06 §7) in tools/test_recall.py (SCHEMA_VERSION==2, EVAL_SCHEMA_VERSION==1, `_run_eval` over a schema_version-1 eight-criteria dataset returns `len(EVAL_CRITERIA)` without raising). No dependency change needed.

#### Step 3 (optional, user-gated) — Split item 005
- **Files:** specs/paios-daily-driver/semantic-recall/backlog.json
- **Addresses:** V-004
- **Checklist:** CHECK-B11
- **Action:** Only if user opts in: create 005a (steps 1–5) and 005b (step 6, `_load_embedding_matrix`), `005b dependsOn 005a`; repoint item 007's `dependsOn` from `005` to `005b`.

#### Step 4 (optional) — Expand abbreviated `py_compile` commands
- **Files:** specs/paios-daily-driver/semantic-recall/backlog.json
- **Addresses:** V-005
- **Checklist:** CHECK-B02
- **Action:** In items 005/006/007/009 replace `python3 -m py_compile ...` with the full `typeCheckCommand` file list.

### Post-fix validation
After applying any step, re-run `rauf backlog validate . --backlog specs/paios-daily-driver/semantic-recall --specs-dir specs/paios-daily-driver/semantic-recall --json` and confirm exit 0.

## Fix Progress
- Step 1: [APPLIED] 2026-06-26 — item 010: added `PerfTest` to step-3 class list + AC (V-001); added §6(a) per-symbol coverage AC (V-003).
- Step 2: [APPLIED] 2026-06-26 — item 009: added step 8 + AC for `EvalVersionDecouplingTest` (V-002).
- Step 3: [SKIPPED] — user opted to keep item 005 as one cohesive 2-iteration item (V-004).
- Step 4: [APPLIED] 2026-06-26 — items 005/006/007/009: expanded abbreviated `py_compile ...` to full typeCheckCommand file list (V-005).
- Post-fix: `rauf backlog validate` → exit 0, 0 findings.
