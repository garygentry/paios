# Verification Findings — semantic-recall (specs, re-verify)

- **Feature:** semantic-recall (epic member of paios-daily-driver)
- **Mode:** specs (re-verification after fix commit `3671c4a`)
- **Date:** 2026-06-25
- **Prior findings:** `.verification/VERIFY-specs-2026-06-25.md` (15 findings, all applied)
- **Method:** 4 parallel `forge-verifier` instances (types/contracts, architecture/layout, testing/eval, integration+cross-ref) + deterministic `validate-traceability.py`
- **Artifacts reviewed:** PRD.md, tech-spec.md, 00–06 spec docs, TRACEABILITY.md; ground truth `tools/memory.py`, `tools/test_recall.py`, `tools/recall_eval.json`

## Summary

- **All 15 prior findings confirmed correctly applied and regression-free.** The embedding-constant home-module relocation (V-001/V-002), the eval-validator bug (V-004), the two new SC tests (V-006/V-007), the architecture corrections, and all citation/wording fixes verify clean against ground truth. Architecture and integration+cross-ref dimensions are **fully clean (0 findings)**. Traceability: 26/26 covered, 0 orphans, `valid: true`. Code fences balanced in all docs (the stray-fence removal held).
- **3 new findings** surfaced by the deeper re-verify — **1 error, 1 inconsistency, 1 improvement.** Two are genuine code-correctness issues (a wrong return annotation and one missed constant-qualification call site, both narrow); one is test-assertion polish. All are small and mechanical.

---

## Findings

### V-016 — `_load_embedding_matrix` return annotation says `tuple["np.ndarray", list[str]]` but the body returns `None, []`
- **Severity:** error
- **Location:** `03-index-and-storage.md` §5 — signature (`-> tuple["np.ndarray", list[str]]`) vs body (`return None, []` in the `semantic is None` early-return) and the `Returns:` docstring block
- **What's wrong:** The V-001 fix made the `semantic is None` early-return explicit (`return None, []`) and made the `04` §2.2 caller handle `matrix is None`. But the return annotation still excludes `None`, and the `Returns:` docstring only describes the non-`None` case. The caller now *relies* on the `None`, so the contract should type it. (Surfaced by the None-handling fix itself.)
- **Suggested fix:** Change the annotation to `-> tuple["np.ndarray | None", list[str]]` and add a sentence to the `Returns:` block: "Returns `(None, [])` when `semantic is None` (defensive; the caller in `04` §2.2 treats a `None` matrix as no semantic candidates and degrades to lexical)."
- **References:** `04` §2.2 (caller handles `matrix is None`); `03` §5 early-return
- **Checklist:** CHECK-S (integration — signature/return-type correctness)

### V-017 — Bare `RRF_SEMANTIC_TOPK` on the memory.py side (one call site missed by the V-001/V-002 qualification fix)
- **Severity:** inconsistency (latent `NameError`)
- **Location:** `04-fusion-and-recall.md` §7 — `hits = semantic.cosine_topk(qvec, matrix, paths, RRF_SEMANTIC_TOPK)`
- **What's wrong:** `RRF_SEMANTIC_TOPK` is declared to live in `tools/semantic.py` (`00` §6, `02` §9), not in `memory.py`. The canonical rule (stated in `00` §6 / `02` §9 and demonstrated correctly in the `02` §12 example as `semantic.RRF_SEMANTIC_TOPK`) requires every memory.py-side use to be `semantic.`-qualified inside the `semantic is not None` branch. This `_semantic_search` body is memory.py-side code already inside that branch, yet uses the constant bare. Ground truth confirms `memory.py` defines no such name → a bare reference would be a `NameError`. Identical defect class to the V-001/V-002 fix; this one call site was missed.
- **Suggested fix:** In `04` §7, change `RRF_SEMANTIC_TOPK` → `semantic.RRF_SEMANTIC_TOPK` (matching the `02` §12 form). Confirm no other bare memory.py-side use of a `semantic.py`-homed constant remains.
- **References:** `00` §6, `02` §9 (constant home), `02` §12 (correct `semantic.RRF_SEMANTIC_TOPK` form); ground truth `tools/memory.py` (no such symbol)
- **Checklist:** CHECK-S (types/contracts — constant home / symbol-qualification consistency)

### V-018 — SC-8 audit test hashes the raw query (passes only because the chosen literal is already normalized); SC-7 missing from the coverage table
- **Severity:** improvement
- **Location:** `06-testing-strategy.md` §5.10 `AuditAndFooterTest.test_semantic_used_footer_and_hashed_query_audit` (the `qhash` computation); and §Requirement Coverage table (SC-7 omission)
- **What's wrong:** The test computes `qhash = hashlib.sha256(query.encode("utf-8")).hexdigest()` on the **raw** query, but `memory._audit` hashes the **normalized** query (`" ".join(query.split()).lower()`, `tools/memory.py` ~:1224). It passes only because the chosen literal `"which model runs a task"` is already lowercase/single-spaced/untrimmed (normalization is a no-op). A future edit giving the query capitals/punctuation/edge whitespace would silently break the assertion even though the audit behaves correctly. Separately, SC-7 *is* tested (`test_json_projection_has_nine_keys_including_origin`, §5.2) but is absent from the §Requirement Coverage table — a pre-existing table omission.
- **Suggested fix:** (a) hash the normalized form in the test — `qhash = hashlib.sha256(" ".join(query.split()).lower().encode("utf-8")).hexdigest()` — with a one-line comment binding to the audit normalization (`memory.py` query-hash helper); or add a comment that the chosen query MUST stay normalization-invariant. (b) Add an SC-7 row to the §Requirement Coverage table pointing at §5.2.
- **References:** `tools/memory.py` (~:1214–1225 query-hash normalization); `04` §8
- **Checklist:** CHECK-S (testing — test-assertion soundness / SC traceability)

---

## Fix Execution Plan

All three findings are mechanical; no user decisions required.

### Step 1 — Correct the `_load_embedding_matrix` return type (V-016)
- **Files:** `03-index-and-storage.md` §5
- **Action:** Annotation → `tuple["np.ndarray | None", list[str]]`; add the `(None, [])` case to the `Returns:` docstring.

### Step 2 — Qualify the missed `semantic.py`-homed constant (V-017)
- **Files:** `04-fusion-and-recall.md` §7
- **Action:** `RRF_SEMANTIC_TOPK` → `semantic.RRF_SEMANTIC_TOPK` in the `cosine_topk` call; grep for any other bare memory.py-side use of a `semantic.py`-homed constant.

### Step 3 — Harden the SC-8 query-hash assertion + add SC-7 coverage row (V-018)
- **Files:** `06-testing-strategy.md` §5.10, §Requirement Coverage
- **Action:** Hash the normalized query in the test (with a binding comment); add an SC-7 → §5.2 coverage row.

---

*Re-verify by 4 parallel `forge-verifier` instances + `validate-traceability.py`. The prior 15-finding fix pass is confirmed clean; these 3 residual findings are narrow follow-ons (two surfaced *by* the prior fixes). No adversarial confirmation pass run (standard verify).*

---

## Fix Progress

- Step 1: [APPLIED] 2026-06-26 — V-016: `_load_embedding_matrix` (03 §5) return annotation widened to `tuple["np.ndarray | None", list[str]]`; `Returns:` docstring documents the `(None, [])` defensive case.
- Step 2: [APPLIED] 2026-06-26 — V-017: `04` §7 `cosine_topk` call now uses `semantic.RRF_SEMANTIC_TOPK` (qualified); swept 03/04 for other bare `semantic.py`-homed constants — none remain (`RRF_K` is correctly a memory.py constant).
- Step 3: [APPLIED] 2026-06-26 — V-018: `06` §5.10 SC-8 test hashes the NORMALIZED query (`" ".join(query.split()).lower()`) with a binding comment; added SC-7/REQ-RECALL-04 row to the §Requirement Coverage table pointing at §5.2.
