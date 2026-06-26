# Verification Report: semantic-recall (tech)

- **Date:** 2026-06-25
- **Mode:** tech
- **Pipeline Stage:** forge-2-tech complete; forge-verify-tech in progress
- **Artifacts Reviewed:** `tech-spec.md`, `PRD.md`, `tools/memory.py`, `tools/test_recall.py`, `tools/recall_eval.json`, `epic-manifest.json` (charter contracts)
- **Checks Executed:** 17 of 17 (CHECK-T01..T17) — 14 pass, 3 fail, 0 n/a

## Summary

- **Total findings:** 5 — Errors: 2, Gaps: 1, Improvements: 2, Inconsistencies: 0

**Check tally** — Pass (14): T01, T02, T03, T04, T06, T07, T08, T09, T10, T11, T12, T13, T14, T17. Fail (3): T05 (line-number drift, V-004), T15 (EVAL_CRITERIA closed-set migration gap, V-001), T16 (closed-set integration surprise, V-001/V-002).

**Source confirmations (claims verified accurate):** `cmd_recall` :766, `_refresh_index` :1294, `_file_sha256` :1051, `_index_one` :1157 (sole `notes_fts` secret-exclusion chokepoint, as §4.1/§3.5 claim), `SCHEMA_VERSION` :84 (=1), `_cache_dir`/`_index_path` :427/:437, `_audit` :1227, `_print_footer` :1841. `ImportHygieneTest` (test_recall.py:102) does AST-walk + reject non-stdlib roots — the §3.5 exemption plan is sound. The eval `schema_version` ↔ DB `SCHEMA_VERSION` coupling (`_validate_eval_dataset` :2132) is real, so §4.1's decoupling requirement is genuinely necessary. Charter contracts `recall`/`RecallResult` are addressed (§5.1/§5.3) and additive/stable for `mcp-vault-server`. OQ-A..OQ-D map cleanly to PRD §7 OQ-1..OQ-4 and are genuinely deferrable.

## Findings

### V-001: Adding a semantic criterion block will be rejected by `_validate_eval_dataset`'s closed-set guard
- **Severity:** error
- **Location:** tech-spec.md §3.3 ("new criterion block"), §8 ("`recall_eval.json` gains a paraphrase/semantic block"), §2 file map (`recall_eval.json`)
- **What's wrong:** The spec extends the eval dataset by adding a **new criterion block**. But `_validate_eval_dataset` (memory.py:2132) enforces a **closed set**: `set(criteria) != set(EVAL_CRITERIA)` raises `EvalDatasetError`. `EVAL_CRITERIA` (memory.py:116) is frozen at exactly seven keys (`usefulness, precision, provenance, freshness, conflict, retention, negative-memory`) and `recall_eval.json` currently has exactly those. Adding an eighth key will **abort every `eval` run**. This is the same closed-set trap the spec caught for `schema_version` (conflict #4) but missed for criteria keys. The spec never decides whether semantic queries are a new criterion vs. cases folded into existing criteria.
- **Suggested fix:** Add an explicit decision to §3.3/§8 and the §6 integration table. **(a)** add the new key(s) to `EVAL_CRITERIA` (memory.py:116) and update the "exactly seven" messages/docstrings at :2136/:2146 and the `CriterionResult` comment :382; OR **(b)** keep seven criteria and add paraphrase/semantic queries as additional `expected`/`failure` cases inside `usefulness`/`precision`. REQ-EVAL-02's "meet-or-beat on the new semantic set" reads more naturally as (a); prefer (a) and list the `EVAL_CRITERIA` edit as a required `memory.py` change.
- **References:** memory.py:116, :2132-2160, :382; recall_eval.json; PRD REQ-EVAL-01/02
- **Checklist:** CHECK-T15, CHECK-T16, CHECK-T08

### V-002: `_validate_eval_dataset` decoupling specified as behavior change but not listed as a concrete `memory.py` edit
- **Severity:** gap
- **Location:** tech-spec.md §4.1 (4th bullet), §6 integration table (omits `_validate_eval_dataset`)
- **What's wrong:** §4.1 requires decoupling eval `schema_version` from DB `SCHEMA_VERSION`, but §2's `memory.py` EDIT inventory and §6's table do not enumerate the `_validate_eval_dataset` change (`if dataset.get("schema_version") != SCHEMA_VERSION`, memory.py:2138 region). Because the SCHEMA_VERSION bump is **required** to add the embeddings table, this decoupling is mandatory — without it, the existing `recall_eval.json` (schema_version: 1) fails validation the moment SCHEMA_VERSION becomes 2, breaking the REQ-EVAL gate. A fresh implementer reading §2's edit list could miss it.
- **Suggested fix:** Add `_validate_eval_dataset` (memory.py:2132) to §6's table: "introduce a separate `EVAL_SCHEMA_VERSION` constant and compare against it." Add a §2 `memory.py` EDIT bullet: "decouple eval schema_version (own constant) from DB SCHEMA_VERSION." Specify whether `recall_eval.json`'s `schema_version` value stays `1` or bumps when the semantic block is added.
- **References:** memory.py:2132-2143, recall_eval.json:2, tech-spec §4.1/§6; PRD REQ-EVAL-01
- **Checklist:** CHECK-T08, CHECK-T05, CHECK-T15

### V-003: Footer "semantic-used vs degraded" line requires state not present in `_print_footer`/`IndexStats`
- **Severity:** improvement
- **Location:** tech-spec.md §6 integration table (`_print_footer` :1841 — "add semantic-used vs degraded line"); cross-ref §7, REQ-OBS-01, REQ-DEGRADE-02
- **What's wrong:** The actual signature is `_print_footer(stats: IndexStats)` — it renders only index counters and takes no recall-time flag. The degradation notice (REQ-DEGRADE-02/SC-8) is a **recall-time** condition (did `semantic.is_available()` hold, did fusion run), which `IndexStats` does not carry. "Add a line" is under-specified: it doesn't say whether a field is added to `IndexStats`, a param to `_print_footer`, or a separate stderr emission on the recall path — it implies a trivial edit but is a small data-flow change.
- **Suggested fix:** In §6/§7 specify the mechanism, e.g. "add a recall-time `semantic_used: bool | None` (separate from `IndexStats`, since degradation is a query-time fact), emitted by the `recall()` pipeline after fusion; lexical-only/unavailable prints the REQ-DEGRADE-02 notice." Confirm whether this reuses `_print_footer` (new optional param) or is a distinct stderr line.
- **References:** memory.py:1841 (`_print_footer`), `IndexStats`; PRD REQ-OBS-01, REQ-DEGRADE-02, SC-8
- **Checklist:** CHECK-T07, CHECK-T10

### V-004: Several cited line numbers in §6 / §3.3 / §4.1 are stale relative to source
- **Severity:** improvement
- **Location:** tech-spec.md §6 integration table, §3.3/§4.1 inline cites
- **What's wrong:** All symbols exist and behavioral claims hold, but several line numbers are wrong: `_fts_search`/`_rank_hits` cited ":307 region" are actually :1444 / :1559 (:307/:285 are the `Hit`/`RankedHit` class defs); `_detect_conflicts` cited :1787 is :1736; `_validate_eval_dataset` cited :2138 is :2132; `Hit`/`RankedHit` cited :285/:307 are off-by-one (:286/:308). Stale line numbers mislead a zero-context implementer.
- **Suggested fix:** Update §6 `Loc` column: `_fts_search`→:1444, `_rank_hits`→:1559, `_detect_conflicts`→:1736, `Hit`→:286, `RankedHit`→:308; update §4.1's `_validate_eval_dataset`→:2132. Better: cite by symbol name only (line numbers drift; consistent with C-7 volatility posture).
- **References:** memory.py:286, :308, :1444, :1559, :1736, :2132
- **Checklist:** CHECK-T05

### V-005: REQ-IDX-04 (exempt-folder rule) is not explicitly carried onto the embedding path
- **Severity:** error
- **Location:** tech-spec.md §3.4/§3.6 (granularity + build trigger), §6 (`_indexable_notes` = "same note set to embed")
- **What's wrong:** REQ-IDX-04 (P1) requires `knowledge/sources/` and `knowledge/maps/` excluded by default, same as FTS5. The spec says embeddings use "the same note set" via `_indexable_notes(scope)` — the right hook — but `_indexable_notes` is **scope-driven**: with `INDEX_SCOPE_SOURCES`, exempt folders ARE walked. FTS5 honors REQ-IDX-04 by being invoked with `INDEX_SCOPE_DEFAULT`. The spec does not state the embedding refresh is scoped identically, nor that exempt-folder exclusion (in addition to secret-exclusion) gates the embeddings write. REQ-IDX-04 is the one PRD requirement with **no tech-decision trace**.
- **Suggested fix:** Add a sentence to §3.6 (or §4.1) tracing REQ-IDX-04: "embeddings are written for exactly the same scope-walked note set as `notes_fts` (default scope excludes `sources/`+`maps/`); when `--include-sources` widens scope, embeddings follow the same widening, preserving FTS5 parity." Add REQ-IDX-04 to the §1 trace table.
- **References:** memory.py:1015 (`_indexable_notes`, scope-driven), :1294 (`_refresh_index(conn, scope)`); PRD REQ-IDX-04
- **Checklist:** CHECK-T01, CHECK-T03, CHECK-T12

## Fix Execution Plan

### User Decisions Required
- **V-001 [RESOLVED 2026-06-25]:** Eval set is a **new `EVAL_CRITERIA` key** (`semantic`). The frozen tuple at memory.py:116 and the "exactly seven" validation messages/docstrings are amended; `recall_eval.json` gains a matching `semantic` criterion block. Chosen per REQ-EVAL-02's "meet-or-beat on the new semantic set" framing.

### Execution Steps

**Step 1 — Resolve eval-criteria closed-set strategy (V-001).** Files: tech-spec §3.3, §8, §6; downstream memory.py:116/:2136/:2146/:382 if option (a). After the user decision, document the chosen path. If new key: list the `EVAL_CRITERIA` edit + "exactly seven" message/docstring updates as required `memory.py` edits. If cases-in-existing: state `EVAL_CRITERIA` unchanged and semantic queries live under `usefulness`/`precision`. *Depends on: user decision. Blocks the eval gate — settle before §8 is implementable.* (CHECK-T15, T16)

**Step 2 — Enumerate the `_validate_eval_dataset` decoupling as a concrete edit (V-002).** Files: tech-spec §2, §4.1, §6. Add `_validate_eval_dataset` (memory.py:2132) to §6's table and a §2 edit bullet; specify a separate `EVAL_SCHEMA_VERSION` constant and whether `recall_eval.json`'s value bumps. *Depends on: none.* (CHECK-T08, T15)

**Step 3 — Trace REQ-IDX-04 onto the embedding path (V-005).** Files: tech-spec §3.6 (or §4.1), §1 trace table. Add the scope-parity sentence and add REQ-IDX-04 to the trace table. *Depends on: none.* (CHECK-T01, T03)

**Step 4 — Specify the degradation-footer data flow (V-003).** Files: tech-spec §6 (or §7). State how the semantic-used/degraded flag reaches the footer (recall-time field separate from `IndexStats`; `_print_footer` param vs distinct stderr line). *Depends on: none.* (CHECK-T07, T10)

**Step 5 — Correct stale line-number citations (V-004).** Files: tech-spec §6, §4.1. Update Loc column per V-004; optionally drop line numbers for symbol names. *Depends on: none. Pure doc accuracy.* (CHECK-T05)

## Fix Progress

- Step 1: [APPLIED] 2026-06-25 — V-001 resolved (new `semantic` EVAL_CRITERIA key). Documented in §2 file map (memory.py EDIT bullets: EVAL_CRITERIA edit + "exactly seven" message updates; recall_eval.json semantic block) and rewrote §8 eval-gate paragraph to specify the coordinated closed-set edit and independent semantic gate.
- Step 2: [APPLIED] 2026-06-25 — V-002: added `_validate_eval_dataset` to §6 integration table and a §2 EDIT bullet; §4.1 now spells out the `EVAL_SCHEMA_VERSION` decoupling and that recall_eval.json schema_version stays 1.
- Step 3: [APPLIED] 2026-06-25 — V-005: added REQ-IDX-04 trace row to §1 table and an "Exempt-folder parity" paragraph to §3.6 (embeddings scoped identically to FTS5; gated by both exempt-folder and secret exclusions).
- Step 4: [APPLIED] 2026-06-25 — V-003: §6 `_print_footer` row + note now specify the degraded flag is a recall-time `semantic_used: bool | None` threaded separately, not an `IndexStats` field.
- Step 5: [APPLIED] 2026-06-25 — V-004: replaced stale line-number `Loc` cites in §6 with symbol names (+ note on C-7 volatility); fixed the §4.1 `_validate_eval_dataset` cite.
