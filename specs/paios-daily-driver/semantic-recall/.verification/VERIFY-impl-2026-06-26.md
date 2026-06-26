# Verification Findings: semantic-recall — impl

- **Feature:** semantic-recall (epic: paios-daily-driver)
- **Mode:** impl
- **Date:** 2026-06-26
- **Pipeline stage:** forge-5-loop complete (12/12 items, 8/8 eval ship gate on the embedding lane, 119 tests green)
- **Verifier dispatch:** 4 parallel `forge-verifier` instances (requirement-coverage, integration-correctness, testing, code-quality)

## Checks Executed

| Dimension | CHECK-IDs | Result |
|---|---|---|
| Requirement coverage vs specs | I01, I03, I04, I05, I07, I13, I14, I15 (+traceability) | 8 pass, 1 partial |
| Integration correctness | I08, I09, I10, I12, I14 | 5 pass, 0 fail |
| Testing | I05, I07, I16, I17 | 3 pass, 1 fail |
| Code quality & conventions | I11, I13, I14, I15, I19, I20 | 5 pass, 1 fail |

**Empirically verified (no defects):** every P0 PRD requirement maps to real (non-stub) code; the SCHEMA_VERSION 1→2 migration materializes the embeddings table; the degradation path never raises with `semantic=None`; secret-floor enforced at all three integration points (write-side, matrix-load, metadata-join); no-egress hardening (`local_files_only=True` + lazy fastembed); both CI lanes pass (embedding lane 119/0-skipped; simulated lexical-only lane 119 with 24 skipped, 0 failures); the review-created item-012 fix is sound and non-suppressing; `requirements-semantic.txt` carries genuinely frozen versions (fastembed==0.8.0, numpy==2.2.6, onnxruntime==1.23.2, tokenizers==0.23.1); memory.py stays stdlib-only; no `specs/` provenance leaks in shipped source.

## Summary

- **Total findings:** 4 (after dedup)
- **Gaps:** 1
- **Inconsistencies:** 1
- **Improvements:** 1
- **Errors:** 1

The implementation is sound and complete against the specs. All four findings are low-risk: a stale docstring, a test-coverage formality, an eval-gate reporting nuance, and a documentation note. None affect runtime behavior.

---

## Findings

### V-001: Stale "stub" docstring on public `recall()` contradicts the shipped fusion code
- **Severity:** error
- **Location:** tools/memory.py:950–952 (docstring of public `recall()`, defined ~:934)
- **What's wrong:** The docstring says *"In this refactor (item 006) semantic recall is a stub (`_semantic_search` returns `([], False)`), so the result set is byte-for-byte the Phase-1 lexical-only list; item 007 drops in real fusion."* This is factually wrong: `recall()` delegates to `_recall_with_meta` (:1158), which calls the fully-implemented `_semantic_search` (:960–997, embed + cosine scan) and `_rrf_fuse` (:1077). Real fused recall is live. The docstring describes a superseded mid-development state and misleads any agent reading the public contract — notably the downstream `mcp-vault-server` feature.
- **Suggested fix:** Replace the stale paragraph with the real contract: "Runs the fused semantic + lexical RRF pipeline via `_recall_with_meta` → `_semantic_search` + `_rrf_fuse`; degrades to the lexical-only list when the embedding runtime is unavailable (REQ-DEGRADE-01); never hard-fails on a missing model (exit 0, SC-3)." Remove the item-006/007/stub references. **Do NOT** touch the legitimate "Phase-1" mentions at :1138, :2085, :2120, :2616 — those correctly describe unchanged lexical-rank behavior. Re-run `py_compile` + full suite after (docstring-only; stays green).
- **References:** tools/memory.py:1125–1162, :960–997, :1077; PRD REQ-RECALL-01/02, REQ-DEGRADE-01, SC-3
- **Checklist:** CHECK-I13, CHECK-I19, CHECK-I07
- **Confirmation:** independently flagged by the requirement-coverage and code-quality verifiers.

### V-002: §6(a) "by name" coverage bar unmet for `_rank_hits` and `_detect_conflicts`
- **Severity:** gap
- **Location:** tools/test_semantic.py `SymbolCoverageTest` (~:663–726); spec 06 §6(a)
- **What's wrong:** 06 §6(a) requires every new public/handler symbol be "exercised by name in ≥1 test" and explicitly names `_rank_hits` and `_detect_conflicts`. `SymbolCoverageTest` calls the other named symbols directly but never invokes these two by name (they appear only in comments). Their *behavior* is covered indirectly via FusionTest (`test_freshness_marker_survives_fusion`, `test_conflict_markers_survive_fusion`), so this is a coverage-bar formality, not a behavioral hole.
- **Suggested fix:** Add a dep-free test to `SymbolCoverageTest` that builds a minimal merged hit set (a stable note + an archived note; a conflicts-with pair) and calls `memory._rank_hits(...)` and `memory._detect_conflicts(...)` directly, asserting the stable-outranks-archived ordering and both-members-flagged contracts. Mirror FusionTest's existing fixture shape; runs in both lanes.
- **References:** 06 §6(a); tools/memory.py `_rank_hits`/`_detect_conflicts`
- **Checklist:** CHECK-I17

### V-003: Eval gate flattens REQ-EVAL-02's two-part (a)+(b) condition into a single 8/8 count
- **Severity:** inconsistency
- **Location:** tools/memory.py:2820–2830 (`cmd_eval`), :2789 docstring (`GATE: n/8`)
- **What's wrong:** PRD REQ-EVAL-02 / SC-2 frame the gate as **(a)** no regression on the Phase-1 seven-criteria set **and** **(b)** the new `semantic` criterion meets/beats baseline, independently scored. The implementation flattens this to `passed == total` over all eight criteria. A clean 8/8 satisfies both (the gate passed), so this is not a coverage gap — but a Phase-1 regression and a semantic-set miss are reported identically, losing the (a)-vs-(b) signal the PRD calls out.
- **Suggested fix (user decision):** (a, recommended) accept the flattened gate and add a one-line note in the `cmd_eval` docstring that 8/8 subsumes REQ-EVAL-02 (a)+(b) since both sets are in `EVAL_CRITERIA`; or (b) partition the rendered summary into "Phase-1 set (7)" and "semantic set (1)" in `_render_eval_human`/`_render_eval_json`.
- **References:** PRD REQ-EVAL-02, SC-2; tech-spec §8; tools/memory.py:2789, :2820–2830
- **Checklist:** CHECK-I07, CHECK-I14

### V-004: RRF tuning knobs split across modules; OQ-B no-cosine-floor decision undocumented
- **Severity:** improvement
- **Location:** tools/semantic.py:34 (`RRF_SEMANTIC_TOPK = 50`) vs tools/memory.py:102 (`RRF_K = 60`)
- **What's wrong:** The two RRF tuning parameters an eval-driven tune may need (tech-spec §10 OQ-B) live in different modules, and no cosine score-floor is implemented — OQ-B floated one but the decision isn't recorded. Not wrong (semantic.py legitimately owns embedding-runtime constants; the 8/8 gate passed without a floor), but a future tune must reason across two files.
- **Suggested fix:** Add a cross-reference comment at memory.py:102 pointing to `semantic.RRF_SEMANTIC_TOPK`, and a one-line note recording OQ-B resolved as "no cosine floor needed — eval gate passed 8/8 without one." Doc-only.
- **References:** tech-spec §10 OQ-B, §3.3; tools/memory.py:102, tools/semantic.py:34
- **Checklist:** CHECK-I15, CHECK-I13

---

## Fix Execution Plan

### User Decisions Required
- **V-003:** choose doc-only note (recommended) vs. partitioned (a)/(b) reporting.

### Execution Steps

#### Step 1 — Correct the stale `recall()` docstring
- **Files:** tools/memory.py (~:950–952)
- **Addresses:** V-001
- **Checklist:** CHECK-I13, CHECK-I19
- **Action:** Replace the "item 006 stub / item 007 fusion" paragraph with the accurate fused-pipeline + degradation description. Leave the legitimate "Phase-1" mentions at :1138/:2085/:2120/:2616 untouched. Re-run `py_compile` + full suite.

#### Step 2 — Add by-name coverage for `_rank_hits` and `_detect_conflicts`
- **Files:** tools/test_semantic.py (`SymbolCoverageTest`)
- **Addresses:** V-002
- **Checklist:** CHECK-I17
- **Action:** Add a dep-free test invoking both symbols by name and asserting their post-fusion contracts (stable-outranks-archived; both conflict members flagged), using FusionTest's fixture pattern.

#### Step 3 (user-gated) — Clarify the eval-gate semantics
- **Files:** tools/memory.py (~:2789; optionally `_render_eval_*`)
- **Addresses:** V-003
- **Action:** Per the V-003 decision: add the one-line docstring note, or partition the summary into Phase-1(7)/semantic(1) sections.

#### Step 4 — Document the split RRF knobs and OQ-B resolution
- **Files:** tools/memory.py (~:102), tools/semantic.py (~:34)
- **Addresses:** V-004
- **Action:** Add cross-reference comments and record the no-cosine-floor decision (OQ-B closed against the 8/8 eval gate).

### Post-fix validation
Re-run `python3 -m unittest discover -s tools -p 'test_*.py'` (expect 119+ green) and `python3 -m py_compile tools/memory.py tools/semantic.py tools/test_semantic.py tools/test_recall.py tools/test_memory.py`.

## Fix Progress
- Step 1: [APPLIED] 2026-06-26 — corrected stale `recall()` docstring (tools/memory.py): removed item-006-stub/item-007 language, describes the live fused pipeline + degradation (V-001).
- Step 2: [APPLIED] 2026-06-26 — added `SymbolCoverageTest.test_rank_hits_and_detect_conflicts_by_name` invoking both symbols by name and asserting [stale]/[conflict] contracts (V-002).
- Step 3: [APPLIED] 2026-06-26 — doc-only (recommended option): `cmd_eval` docstring now notes 8/8 subsumes REQ-EVAL-02 (a)+(b) (V-003).
- Step 4: [APPLIED] 2026-06-26 — cross-reference comments linking `RRF_K` ↔ `RRF_SEMANTIC_TOPK` + recorded OQ-B no-cosine-floor decision (V-004).
- Post-fix: `py_compile` OK; full suite 120 tests green (was 119 + the new by-name test).
