# Verification Findings — semantic-recall (specs)

- **Feature:** semantic-recall (epic member of paios-daily-driver)
- **Mode:** specs
- **Date:** 2026-06-25
- **Pipeline stage verified:** forge-3-specs (complete) → forge-verify-specs
- **Method:** 5 parallel `forge-verifier` instances (types/contracts, architecture/layout, cross-reference/traceability, testing-strategy, integration) + deterministic `validate-traceability.py`
- **Artifacts reviewed:** PRD.md, tech-spec.md, 00–06 spec docs, TRACEABILITY.md; ground truth `tools/memory.py`, `tools/test_recall.py`, `tools/recall_eval.json`, `.gitignore`, `forge.config.json`

## Summary

- **Total findings: 15** — 1 error, 4 gaps, 8 inconsistencies, 2 improvements.
- Deterministic traceability: **clean** — 26/26 PRD requirements covered, 0 orphaned references.
- Integration accuracy against `tools/memory.py` is **exceptionally high** — every cited existing symbol exists and every "verified" function body matches the real source; the subtlest claim (04 §4.1 post-fusion `_rank_hits` interaction) is **correct**. Findings are concentrated in (a) the home module of the embedding constants/helpers crossing the guarded import seam, (b) one genuine eval-validator bug, (c) two Success Criteria with no verifying test, and (d) section-citation drift.
- Check tally across instances: types 9 (6 pass / 2 fail / 1 n/a), architecture 11 (8/3/0), cross-ref 9 (5/3/1), testing 11 (6/4/1), integration 14 (11/2/1). ~54 checks executed.

---

## Findings

### V-001 — `vector_to_blob`/`blob_to_vector`/`EMBED_DTYPE` home module is unresolved; one reading violates the stdlib-only floor
- **Severity:** inconsistency
- **Location:** `00-core-definitions.md` §4 (lines 227–250); `02-embedding-runtime.md` §9 (lines 520–521); `03-index-and-storage.md` §4 (lines 428–441, call site line 267); `06-testing-strategy.md` §4 (line 281)
- **What's wrong:** `00` §4 defines `EMBED_DTYPE`/`vector_to_blob`/`blob_to_vector` with a module-level `import numpy as np` but never states which module they live in. `02`/`03` call them **unqualified** (`vector_to_blob(vec)`, `EMBED_DTYPE`), implying they live in `memory.py`'s namespace — but `00` §1.1 mandates `memory.py` gains **no third-party import**, and `06` §4's `ImportHygieneTest` fails `memory.py` on any non-stdlib import. A module-level `import numpy` in `memory.py` fails import hygiene statically, regardless of runtime branch. `03` §4's justification ("numpy use permitted only in the semantic-available branch, per 00 §1.2") misreads §1.2 (which governs `semantic.py`'s roots, not `memory.py`'s) and conflates static import hygiene with a runtime branch.
- **Suggested fix:** Declare the canonical home explicitly. **Preferred:** move `EMBED_DTYPE`/`vector_to_blob`/`blob_to_vector` into `tools/semantic.py` (the only numpy-bearing module) and qualify all call sites as `semantic.vector_to_blob` / `semantic.EMBED_DTYPE`, reached only inside the `semantic is not None` guarded branch (exactly as `semantic.MODEL_ID`/`semantic.EMBED_DIM` already are). Update `00` §4 to state "defined in `tools/semantic.py`"; fix the bare call sites in `02` §3 (line 610), `03` §3/§4 (lines 267, 428, 433) and the `02` §9 / `03` §4 prose. (If instead kept in `memory.py`, `00` §4 must import numpy **lazily inside each helper body** and `06` §4 must exempt those lazy imports — but the `semantic.py` home is strongly preferred since `memory.py` short-circuits before any numpy use.)
- **References:** `00` §1.1, §1.2; `06` §4 (ImportHygieneTest); see V-002 (same defect family)
- **Checklist:** CHECK-S (types/contracts — home-module / import-contract consistency)

### V-002 — `06` claims `memory.MODEL_ID`/`memory.vector_to_blob` are memory.py constants, contradicting `00`/`02`/`03` and the `semantic = None` seam
- **Severity:** inconsistency
- **Location:** `06-testing-strategy.md` §5.5 (lines 664–667) vs `00-core-definitions.md` §5/§6 (lines 268–269, 354–355), `02-embedding-runtime.md` §9 (lines 505–511), `03-index-and-storage.md` §4 (lines 275, 309)
- **What's wrong:** `00`/`02` define `MODEL_ID`/`EMBED_DIM` in `tools/semantic.py`; `03`'s pin-guard accesses them as `semantic.MODEL_ID`/`semantic.EMBED_DIM` (consistent). But `06` §5.5 asserts these (and `vector_to_blob`) "are imported into `memory.py` from `semantic`" **and** that `memory.MODEL_ID` "is still defined (a memory.py constant)" even when `semantic is None`. This is self-contradictory: a name `from semantic import MODEL_ID` cannot survive `semantic is None`, and `00` §1.1 requires `import semantic` to be the *guarded optional* seam — so a top-level `from semantic import MODEL_ID` is illegal in `memory.py`. The §5.5 hand-insert test claims to "run in both lanes," which cannot hold.
- **Suggested fix:** Make `06` §5.5 consistent with `00`/`02`/`03`: reference `semantic.MODEL_ID`/`semantic.vector_to_blob`/`semantic.EMBED_DIM`/`semantic.EMBED_DTYPE` and gate the hand-insert test on `semantic is not None` (skip in the lexical-only lane), matching the `03` §4 pin-guard access pattern. Remove the claim that these are `memory.py` constants available when `semantic is None`.
- **References:** `00` §1.1, §5/§6; `03` §4; V-001
- **Checklist:** CHECK-S (types/contracts — constant home-module consistency)

> **Note (V-001 + V-002):** same underlying defect family — the `semantic.py`-vs-`memory.py` home of the embedding constants/helpers and how they cross the guarded import seam. Fix together: resolve the home module in `00` and propagate qualified, guarded access to `02`/`03`/`06`.

### V-003 — Conflicting chars-per-token multiplier for the same `EMBED_MAX_TOKENS` pre-trim guard
- **Severity:** inconsistency
- **Location:** `02-embedding-runtime.md` §3 (lines 342, 346, 349) vs `03-index-and-storage.md` §3 (line 189)
- **What's wrong:** Two pre-truncation guards bound the same whole-note text against the same `EMBED_MAX_TOKENS=512` using **different** chars/token constants: `semantic.py._truncate` uses `_CHARS_PER_TOKEN = 6` → 3072-char cap; `memory.py._embed_text` uses `EMBED_MAX_TOKENS * 8` → 4096-char cap. Both are called a "conservative upper bound," but `6 < 8` means `semantic._truncate` further cuts text `memory._embed_text` already deemed in-budget, and neither doc references the other's value.
- **Suggested fix:** Define one canonical chars/token constant once in `00` §6 (beside `EMBED_MAX_TOKENS`); have both `02` §3 and `03` §3 cite it. Recommended: make `semantic._truncate` (02 §3) the single binding cap and drop the `×8` literal in `03` §3 (reference the `00`-defined value), or explicitly document `03`'s pre-trim as intentionally looser and harmless because `semantic._truncate` is the binding cap.
- **References:** `00` §6 (`EMBED_MAX_TOKENS`); tech-spec §3.4 (OQ-C)
- **Checklist:** CHECK-S (types/contracts — constants consistency)

### V-004 — `_valid_eval_dataset()` test helper hardcodes `schema_version: SCHEMA_VERSION` and will break under the §4b decoupling (Phase-1 regression)
- **Severity:** error
- **Location:** `06-testing-strategy.md` §7 (lines 856–862, "no edit needed to that helper"); `05-eval-and-seed-corpus.md` §4b; ground truth `tools/test_recall.py:698–710`
- **What's wrong:** `tools/test_recall.py:698–710` builds eval-dataset fixtures with `{"schema_version": memory.SCHEMA_VERSION, ...}`. `05` §4b decouples the validator to compare against `EVAL_SCHEMA_VERSION` (=1) while `SCHEMA_VERSION` becomes 2. After that edit, every fixture this helper produces carries `schema_version: 2`, which `_validate_eval_dataset` now **rejects** with `EvalDatasetError`. This breaks `BrokenEvalGateTest.test_valid_dataset_with_failing_criterion_does_not_pass` (`test_recall.py:765`, now raises `EvalDatasetError` instead of returning `CriterionResult`s) — a Phase-1 regression violating SC-2 — and makes `EvalDatasetErrorTest` pass for the wrong reason (schema guard fires before the criteria/assertion guard it targets). `06` §7 wrongly states the helper needs no edit; `06`'s own `EvalVersionDecouplingTest` correctly uses `EVAL_SCHEMA_VERSION`, so the rule is known but not applied to the existing helper.
- **Suggested fix:** Correct `06` §7: `_valid_eval_dataset()` (`test_recall.py:707`) MUST change `"schema_version": memory.SCHEMA_VERSION` → `memory.EVAL_SCHEMA_VERSION` as part of the §4b decoupling; note that omitting it regresses `BrokenEvalGateTest` (SC-2). Add this edit to `05` §4b's atomic-edit set.
- **References:** `tools/test_recall.py:698–710, 754–770, 713–732`; `05` §4b; `06` §4 (line 232), §7
- **Checklist:** CHECK-S (testing — eval-gate spec vs ground truth)

### V-005 — `06` §4 "the only change to test_recall.py is the ImportHygieneTest amendment" is false
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §4 (line 232), §1 (lines 44–46), §6 (table line 844)
- **What's wrong:** At least two further `test_recall.py` edits are required: (1) the `_valid_eval_dataset()` schema_version fix (V-004); and (2) the `_valid_eval_dataset` docstring at `test_recall.py:699` ("all 7 criteria present") is a stale "7" once `EVAL_CRITERIA` has eight keys. (`BrokenEvalGateTest`'s `:757` "report < 7/7" comment is also stale but cosmetic — the assertion uses `len(EVAL_CRITERIA)`.) `05` §4a's "seven"→"eight" enumeration scopes only `memory.py`, missing these `test_recall.py` sites.
- **Suggested fix:** Reword `06` §4 line 232 to enumerate all `test_recall.py` edits: (a) ImportHygieneTest per-file amendment, (b) `_valid_eval_dataset()` `schema_version: EVAL_SCHEMA_VERSION` fix, (c) its docstring "all 7 criteria" → "all `EVAL_CRITERIA` criteria". Update the §6 file-table row (line 844). Extend the "seven"/"7" sweep to span `test_recall.py`, not only `memory.py`.
- **References:** `tools/test_recall.py:699, 757`; `05` §4a; `06` §4, §6
- **Checklist:** CHECK-S (testing — convention/no-regression accuracy)

### V-006 — SC-5 (~1s warm latency, REQ-PERF-01) has no verifying test
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §"Requirement Coverage" (lines 23–36), §6; PRD SC-5 / REQ-PERF-01
- **What's wrong:** SC-5 asserts a ~1s warm latency target, but `06` has no perf/latency test and SC-5 is absent from the coverage table. The shipped `PerfAndNetworkTest.test_recall_under_ci_ceiling` (`test_recall.py:676`) times *lexical* recall only and is never extended to the embedding (query-embed + fused-search) path.
- **Suggested fix:** Add an SC-5/REQ-PERF-01 coverage row and an embedding-lane (`@skipUnless(SEMANTIC_AVAILABLE)`) test in `test_semantic.py` (e.g. `test_warm_semantic_recall_under_ci_ceiling`) that warms the index then times a fused recall against a generous CI ceiling (mirror the shipped pattern; assert under a loose bound, not the literal 1s). **OR**, if SC-5 is intended as a manual operator-host check only, state that explicitly in §6 so the gap is acknowledged, not silent. *(User decision — see Fix Plan.)*
- **References:** PRD SC-5, REQ-PERF-01; `tools/test_recall.py:676`
- **Checklist:** CHECK-S (testing — SC-to-test coverage)

### V-007 — SC-8 / REQ-OBS-01 (audit log + positive "semantic used" footer) has no verifying test
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §"Requirement Coverage" (lines 23–36), §5.3, §6
- **What's wrong:** SC-8/REQ-OBS-01 requires the audit log to record semantic recall queries (hash only) + index/embedding rebuilds, and the footer to state when semantic was **used** vs degraded. `06` tests only the *degraded* footer (`DegradationTest`); there is no test for the positive "semantic recall used" footer and none for the audit-log half. SC-8/REQ-OBS-01 are absent from the coverage table, and the shipped `AuditTest` (`test_recall.py:585`) is declared "untouched."
- **Suggested fix:** Add SC-8 and REQ-OBS-01 coverage rows. Add to `FusionTest` (or a new both-lanes `AuditAndFooterTest` using the fake embedder) two assertions: (1) a successful fused recall prints the "semantic recall used" footer on stderr; (2) the temp-vault audit log gains a recall/rebuild entry recording the query as a hash with no plaintext — reusing the `AuditTest` inspection pattern for the embedding path.
- **References:** PRD SC-8, REQ-OBS-01; `tools/test_recall.py:585`; `06` §5.3
- **Checklist:** CHECK-S (testing — SC-to-test coverage)

### V-008 — `_models_dir()` helper specified in prose (§3) but missing from the `memory.py` edit map (§2.1)
- **Severity:** gap
- **Location:** `01-architecture-layout.md` §2.1 (edit-map table) vs §3 (the `_models_dir()` code block)
- **What's wrong:** §3 introduces a NEW `memory.py` helper `_models_dir()` (confirmed absent from real `tools/memory.py` — only `_cache_dir`/`_index_path`/`_audit_path` exist). The §2.1 "memory.py edit map (all additive)" enumerates every additive edit but does **not** list adding `_models_dir()`. A fresh implementer working the edit map as a checklist would miss creating the helper that §3 and the §9 verification checkbox depend on. The doc never states `_models_dir()` does not yet exist.
- **Suggested fix:** Add an edit-map row: `| Cache path | Add NEW helper _models_dir() → _cache_dir()/"models" (does not exist today; sibling of _index_path/_audit_path) | REQ-SEC-03, §3 |`. Add a clause in §3 noting the helper is new.
- **References:** `tools/memory.py:424–444`; `01` §3, §9
- **Checklist:** CHECK-S (architecture — every new symbol accounted for)

### V-009 — Importable `recall()` signature (`01` §6.2) drops `include_sources`, which the real `cmd_recall`/`RecallQuery` carry
- **Severity:** inconsistency
- **Location:** `01-architecture-layout.md` §6.2; cross-check `04-fusion-and-recall.md` §2.1 (identical signature)
- **What's wrong:** Exported `recall()` takes `scope=INDEX_SCOPE_DEFAULT` + `include_aged` but no `include_sources`. The shipped surface (`tools/memory.py` `RecallQuery` :324–340, `cmd_recall` :800/812–820) drives scope via `include_sources` (`scope = INDEX_SCOPE_SOURCES if args.include_sources else INDEX_SCOPE_DEFAULT`) and threads `include_sources` into `RecallQuery`; §6.1 lists `--include-sources` as a parity flag. The doc states neither how `cmd_recall` maps the flag to `scope=` nor adds an `include_sources` param, leaving the seam ambiguous for the §2.1 factoring.
- **Suggested fix:** Pick one and state it: (a) `cmd_recall` maps `--include-sources` → `scope=INDEX_SCOPE_SOURCES` before calling `recall()` (recommended — keeps `recall()` scope-explicit for `mcp-vault-server`), or (b) add `include_sources: bool = False` to the signature. Apply consistently to `01` §6.2 and `04` §2.1. *(User decision — see Fix Plan.)*
- **References:** `tools/memory.py:324–340, 800, 812–820`; `01` §6.1, §6.2; `04` §2.1
- **Checklist:** CHECK-S (architecture — export surface coherent with factored implementation)

### V-010 — `forge.config.json` `typeCheckCommand` will not cover the new modules; §2 "three edited files" undercounts
- **Severity:** improvement
- **Location:** `01-architecture-layout.md` §7 (Build/verify), §2
- **What's wrong:** §7 shows the configured `typeCheckCommand` plus a second `py_compile` line for the new files. The real `typeCheckCommand` is a fixed string listing only `memory.py test_memory.py test_recall.py`, so the configured command never type-checks `semantic.py`/`test_semantic.py`. (The `testCommand` uses `discover`, so it auto-picks `test_semantic.py` — that lane is fine.) §2 also says "additive edits to three existing files" but extending `forge.config.json` makes it four.
- **Suggested fix:** Add a §7 note: "Extend `forge.config.json` `typeCheckCommand` to append `tools/semantic.py tools/test_semantic.py`." Update §2's "three existing files" → four (add `forge.config.json` to the edited-files set).
- **References:** `forge.config.json` (typeCheckCommand); `01` §2, §7
- **Checklist:** CHECK-S (architecture — build/verify commands match config and include new files)

### V-011 — `_load_embedding_matrix` cross-referenced as "03 §4" throughout, but it lives in 03 §5 (some refs say §7)
- **Severity:** inconsistency
- **Location:** `02-embedding-runtime.md` lines 68, 457, 466, 617, 627; `04-fusion-and-recall.md` lines 40, 584, 602, 605, 745, 780–781; `00-core-definitions.md` lines 152, 321
- **What's wrong:** `_load_embedding_matrix` (the secret-filtered `embeddings ⋈ manifest` join) is defined in **03 §5 "Query-time matrix assembly."** 03 §4 is "Pin guard"; 03 §7 is "Error handling." The same symbol is pointed at §4, §5, and §7 by different references (03's own §1 note and 00 lines 223/244 correctly say §5). A "§4" citation lands an implementer on the pin guard.
- **Suggested fix:** Replace matrix-load citations reading `03 §4` (and the `§7` at 04 lines 780–781) with `03 §5` at: 02 lines 68, 457, 466, 617, 627; 04 lines 40, 584, 602, 605, 745, 780–781; 00 lines 152, 321. **Do NOT** change genuine pin-guard `03 §4` citations (00 §4 DDL/pin notes, 06 lines 710/716/743 `PinGuardTest`, TRACEABILITY line 47 REQ-MAINT-01).
- **References:** `03` §4 (pin guard), §5 (matrix load), §1 (correct "(§5)")
- **Checklist:** CHECK-S (cross-reference — §section accuracy; symbol cross-refs consistent)

### V-012 — `02` §12 example calls `_load_embedding_matrix(conn)` — missing the required `scope` arg
- **Severity:** inconsistency
- **Location:** `02-embedding-runtime.md` §12 (line 617)
- **What's wrong:** Canonical signature (03 §5 line 374) is `_load_embedding_matrix(conn, scope)` with no default for `scope`; the 04 recall path calls `_load_embedding_matrix(conn, scope)` (line 605). The 02 §12 example calls `_load_embedding_matrix(conn)` — a `TypeError` if copied literally, and inconsistent with 04.
- **Suggested fix:** Change 02 line 617 to `matrix, paths = _load_embedding_matrix(conn, scope)` (the surrounding snippet already has `scope` in context).
- **References:** `03` §5 (def); `04` line 605 (correct call)
- **Checklist:** CHECK-S (cross-reference — signature consistency across call sites)

### V-013 — `01` §6.2 `recall()` docstring cites "spec 04 §3", but the recall pipeline body is 04 §2.2 / `cmd_recall` is §2.3
- **Severity:** inconsistency
- **Location:** `01-architecture-layout.md` §6.2 (line 207, docstring "The factored recall pipeline cmd_recall calls (spec 04 §3)")
- **What's wrong:** In `04`, the `recall()` body is §2.2 and the `cmd_recall` shell is §2.3; §3 is "RRF fusion — `_rrf_fuse`." The docstring points at the fusion helper, not the recall pipeline it describes. (04 §2.1 correctly back-references "binds 01 §6.2".)
- **Suggested fix:** Change "(spec 04 §3)" → "(spec 04 §2)" in 01 line 207.
- **References:** `04` §2.2, §2.3, §2.1
- **Checklist:** CHECK-S (cross-reference — §section accuracy)

### V-014 — `_recall_with_meta` raises-contract wording is too narrow (`_refresh_index` can also raise `IndexError_`)
- **Severity:** improvement
- **Location:** `04-fusion-and-recall.md` §2.2 (`_recall_with_meta` docstring); ground truth `tools/memory.py:1294–1311`
- **What's wrong:** §2.2 says `_recall_with_meta` raises `IndexUnavailableError`/`IndexError_` "ONLY from the index-open step." But the real `_refresh_index` (:1310) is documented to raise `IndexError_` on a SQL-layer fault, which propagates through `_recall_with_meta` after a successful open. The exit-1 mapping in §2.3 already covers both (so the exit code is identical to Phase 1), but the "only from index-open" claim is inaccurate.
- **Suggested fix:** Widen the §2.2 docstring to "raises … from the index-open step, **and `IndexError_` from a SQL-layer fault inside `_refresh_index` (memory.py:1310)**; every other failure degrades." No code change.
- **References:** `tools/memory.py:801–833, 1294–1311, 1914–1920`
- **Checklist:** CHECK-S (integration — error-path fidelity)

### V-015 — `03` §4.1 back-fill embed uses `prior_title(conn, rel)`; NULL-title handling undocumented, risking a different vector for the same note
- **Severity:** inconsistency
- **Location:** `03-index-and-storage.md` §3.1 (line ~152) vs §4.1 (line ~344)
- **What's wrong:** Two paths feed the `changed` embed set with different title sources: §3.1 uses `_embed_text(row.title, note.body)` (title from freshly-built `IndexRow.title` = `extract_h1`); §4.1's missing-embedding back-fill uses `_embed_text(prior_title(conn, rel), note.body)` (title read back from `manifest.title`). They should be equal, but `prior_title` has no defined behavior for a NULL `manifest.title` (a note with no H1). `_embed_text` handles `title is None` (returns body alone), so `prior_title` must return `None`, not `""` — otherwise the back-filled vector embeds `"\n<body>"` while the original embedded `<body>`, producing **different vectors for the same note** depending on which branch embedded it.
- **Suggested fix:** In §4.1, document that `prior_title(conn, rel)` returns `manifest.title` **as-is including `None`** (never coerced to `''`), so `_embed_text` takes the identical title-or-None branch as §3.1 and the back-filled vector is byte-identical for the same body. Optionally note both title sources derive from `extract_h1` and are therefore equal.
- **References:** `tools/memory.py:1143` (`title=extract_h1`); `03` §3.2 (`_embed_text` None branch), §4.1
- **Checklist:** CHECK-S (integration — derived-state consistency across embed sites)

---

## Fix Execution Plan

Ordered to fix shared definitions before the documents that reference them. All findings are spec-text corrections — no source-code change is implied here (this is a pre-implementation artifact per `specs/CLAUDE.md`).

### User decisions required before fixing

1. **V-006 (SC-5 latency):** automate as an embedding-lane loose-ceiling CI test, **or** declare SC-5 a manual operator-host criterion in §6. *(Recommend: loose-ceiling CI test.)* — **RESOLVED 2026-06-25: loose-ceiling embedding-lane CI test.**
2. **V-009 (`recall()` scope seam):** (a) `cmd_recall` maps `--include-sources` → `scope=` and `recall()` takes resolved `scope` only, **or** (b) add `include_sources: bool` to `recall()`. *(Recommend (a).)* — **RESOLVED 2026-06-25: option (a) — `cmd_recall` maps `--include-sources` to `scope=`; `recall()` stays scope-explicit.**

### Step 1 — Resolve the embedding-constant/helper home module (V-001, V-002)
- **Files:** `00-core-definitions.md` §4/§5/§6, `02-embedding-runtime.md` §3/§9, `03-index-and-storage.md` §3/§4, `06-testing-strategy.md` §5.5
- **Action:** Declare `MODEL_ID`/`EMBED_DIM`/`EMBED_DTYPE`/`vector_to_blob`/`blob_to_vector` as living in `tools/semantic.py`; qualify all call sites as `semantic.*` inside the `semantic is not None` guarded branch; fix `06` §5.5 to use `semantic.*` and gate the hand-insert test on `semantic is not None`. Do this first — later steps reference these symbols.

### Step 2 — Fix the eval-validator + test-helper edits (V-004, V-005)
- **Files:** `05-eval-and-seed-corpus.md` §4b, `06-testing-strategy.md` §4/§6/§7
- **Action:** Add the `_valid_eval_dataset()` `schema_version: EVAL_SCHEMA_VERSION` fix to §4b's atomic-edit set; correct `06` §7's "no edit needed" claim; reword `06` §4's "only change to test_recall.py" to enumerate (a) ImportHygieneTest amendment, (b) the schema_version fix, (c) the `:699` docstring "7"→`EVAL_CRITERIA`; extend the "seven" sweep to `test_recall.py`.

### Step 3 — Add the missing SC tests (V-006, V-007) — gated on decision 1
- **Files:** `06-testing-strategy.md` §"Requirement Coverage", §5/§6
- **Action:** Add coverage rows + tests for SC-5 (per decision) and SC-8/REQ-OBS-01 (positive "semantic used" footer + audit-log hash assertion, both-lanes via fake embedder).

### Step 4 — Architecture corrections (V-008, V-009, V-010) — V-009 gated on decision 2
- **Files:** `01-architecture-layout.md` §2/§2.1/§3/§6.2/§7
- **Action:** Add `_models_dir()` to the edit map + note it's new; resolve the `recall()` scope seam per decision 2 (mirror in `04` §2.1); add the `typeCheckCommand` extension note and correct "three files"→four.

### Step 5 — Constant + citation cleanups (V-003, V-011, V-012, V-013, V-014, V-015)
- **Files:** `00`, `02`, `03`, `04` as located per each finding
- **Action:** Canonicalize the chars/token constant (V-003); fix `03 §4`→`03 §5` matrix-load citations leaving pin-guard refs intact (V-011); add `scope` to the 02 §12 call (V-012); `01` §6.2 "04 §3"→"04 §2" (V-013); widen the `_recall_with_meta` raises wording (V-014); document `prior_title` NULL-title handling (V-015).

---

*Findings produced by 5 parallel `forge-verifier` instances + `validate-traceability.py`. No adversarial confirmation pass was run (standard verify). The spec suite's integration fidelity against `tools/memory.py` is high; the error-severity finding (V-004) and the two test gaps (V-006/V-007) are the priority items.*

---

## Fix Progress

- Step 1: [APPLIED] 2026-06-25 — Resolved embedding-constant/helper home module (V-001, V-002). `EMBED_DTYPE`/`vector_to_blob`/`blob_to_vector`/`matrix_from_blobs` declared as living in `tools/semantic.py` (00 §4/§5, 02 §8.1); all `memory.py`-side call sites qualified as `semantic.*` inside the `semantic is not None` branch (02, 03, 06 §5.5/§5.7); `_load_embedding_matrix` (03 §5) refactored to delegate numpy assembly to `semantic.matrix_from_blobs`, keeping `memory.py` free of any numpy import; 06 §5.5/§5.7 gated on `semantic is not None`. Also folded in V-011 (00/02/04 `03 §4`→`§5` matrix-load citations) and the 02 §12 `scope` arg (V-012).
- Step 2: [APPLIED] 2026-06-25 — Eval-validator/test-helper edits (V-004, V-005). Added 05 §4d: `tools/test_recall.py:_valid_eval_dataset()` must build fixtures with `schema_version: EVAL_SCHEMA_VERSION` (not `SCHEMA_VERSION`) + the `:699`/`:757` "seven" sweep; made the atomic-edit set 4a–4d. Corrected 06 §4 ("only change" → three enumerated edits), §6 file-table, and §7 ("no edit needed" → the required schema_version fix, regression note).
- Step 3: [APPLIED] 2026-06-25 — Added missing SC tests (V-006, V-007). Decision V-006 = loose-ceiling CI test: new 06 §5.9 `PerfTest` (skipUnless real model, WARM_CEILING_S tripwire) and §5.10 `AuditAndFooterTest` (positive "semantic recall on" footer + hashed-query/rebuild audit via `memory._audit_path()`); coverage-table rows added for SC-5/REQ-PERF-01 and SC-8/REQ-OBS-01.
- Step 4: [APPLIED] 2026-06-25 — Architecture corrections (V-008, V-009, V-010). 01 §2.1 edit-map row + §3 prose mark `_models_dir()` as NEW; V-009 decision = option (a): 01 §6.2 (and confirmed 04 §2.3) — `cmd_recall` maps `--include-sources`→`scope=`, `recall()` stays scope-explicit; 01 §2 "three files"→four, §7 note to extend `forge.config.json` `typeCheckCommand`. Also V-013 (01 §6.2 + 00 docstring `04 §3`→`§2`).
- Step 5: [APPLIED] 2026-06-25 — Constant/citation/wording cleanups (V-003, V-014, V-015). 03 §3 char-budget documented as a coarse outer guard deferring to the single binding cap `semantic._truncate` (02 §3); 04 §2.2 `_recall_with_meta` raises-contract widened to include `_refresh_index` SQL-layer `IndexError_`; 03 §4.1 `prior_title` specified to return `manifest.title` as-is incl. `None` (byte-identical vectors), with a concrete helper body.
- Extra: [APPLIED] 2026-06-25 — Removed a pre-existing stray trailing ``` ``` ``` fence at the end of 06 §9 (markdown checklist), restoring balanced code fences across all seven docs.
