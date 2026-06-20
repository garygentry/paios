# Verification Report: fts5-recall (tech)

- **Date:** 2026-06-20
- **Mode:** tech (`forge-verify-tech`)
- **Pipeline stage:** `forge-2-tech` complete (commit `d636ec0`); `forge-verify-tech` in progress
- **Artifacts reviewed:** `specs/fts5-recall/PRD.md`, `specs/fts5-recall/tech-spec.md`, `tools/memory.py`, `.github/workflows/ci.yml`, `forge.config.json`, `.gitignore`, `knowledge/CONVENTIONS.md`, `specs/bootstrap/00-core-definitions.md`, `meta/spec-addendum.md`, `meta/security-posture.md`, `architecture/pillars/1-memory.md`
- **Checks executed:** 17 of 17 (CHECK-T01..T17) — 14 pass, 0 hard-fail, 3 produced findings, 0 not-applicable
- **Dispatch:** single `forge-verifier` (tech mode, ~15 checks)

## Grounding results (integration claims verified against actual source)

All integration claims in tech-spec §6 are **confirmed accurate**:

- Every reused symbol exists in `tools/memory.py` with the claimed shape: `repo_root()` (L151), `vault_root()` (L166), `parse_note()→ParsedNote` (L216), `ParsedNote.tags` (L99-103) / `.note_type` (L105-109), `extract_h1()` (L340), `_normalize_status()` (L613, handles `seed`↔`status/seed` exactly as claimed), `_first_status()` (L627), `_display_path()` (L639), `build_parser()` (L857), `cmd_recall()` (L502). Constants `RECALL_FOLDERS` (L75 = `("inbox","notes","archive","sources","maps")`), `EXEMPT_FOLDERS` (L72 = `{"sources","maps"}`), `FOLDER_STATUS` (L65), enums `NoteType` (L29), `SensitivityTier` (L42, values `open|sensitive|secret` matching §3.5). The §6 derivation "lifecycle = `RECALL_FOLDERS` minus `EXEMPT_FOLDERS` = `(inbox,notes,archive)`" is arithmetically correct.
- `parse_note` preserves arbitrary scalar frontmatter keys as strings (L294-301), so the spec's claim that `sensitivity:`/`conflicts-with:` parse unchanged (as strings) is correct — no parser change needed.
- `.gitignore` does NOT contain `/.cache/` (spec's "must add" is accurate).
- `forge.config.json`: `typeCheckCommand = "python3 -m py_compile tools/memory.py"`, `testCommand = "python3 -m unittest tools.test_memory"` — exactly what §6 says it will change.
- `.github/workflows/ci.yml`: `py_compile tools/memory.py tools/test_memory.py` (L27), `unittest tools.test_memory` (L32), and the `verify-vault` SC-3 gate sweeps `knowledge/inbox knowledge/notes knowledge/archive` excluding `README.md` (L54) — all match §6.
- The two new fields are genuinely additive/optional: `verify_note` only checks required core (`type`/`tags`/`status/*`/`created`/H1/slug/folder↔status) and never rejects unknown keys, so seed-corpus notes carrying `sensitivity:`/`conflicts-with:` still pass the SC-3 gate (C-3 holds).
- All four spec-addendum additions are present and map correctly: §10 (threat model + approval boundaries → addition 1), §8 final para + §5 eval shape (eval/acceptance plan → addition 2), §1 "Stable vs. volatile" + per-decision markers (addition 3), §11 six-field roadmap gate block (addition 4).
- All four PRD open questions are genuinely *resolved* (not restated): OQ-1→§3.4 (exclude-default, with rationale), OQ-2→§3.5 (`sensitivity: secret`, two-layer), OQ-3→§3.7 (kept in v1 via floor+heuristic), OQ-4→§3.1 (replace engine behind existing `recall`).
- Traceability: every REQ-* (25/25), every SC (SC-1..SC-8 incl. 5a/5b), and C-1/2/3/4/6/7 are referenced. **C-5 is the only unreferenced constraint** (→ V-003).

**Deterministic traceability validator (`validate-traceability.py`): SKIPPED** — the script is not installed in this environment (no `forge-root.sh` and no script under `~/.claude`). The traceability matrix above was built manually by the verifier instead.

The spec is **strong and well-grounded.** The substantive findings are V-001 (internal-consistency gap) and V-002 (parity-regression gap); V-003/V-004 are doc-completeness improvements.

## Summary

| Severity | Count |
|---|---|
| gap | 1 |
| inconsistency | 1 |
| improvement | 2 |
| error | 0 |
| **Total** | **4** |

## Findings

### V-001: FTS↔manifest combination + secret query-time filter mechanism is unspecified
- **Severity:** inconsistency
- **Location:** tech-spec.md §3.1 (step 3), §3.2 (schema), §3.5 (query-time filter), §3.6 (ranking)
- **Issue:** The schema (§3.2) defines two tables: a regular `manifest` holding `type`/`status`/`tags`/`sensitivity`/`theme`/`created`, and `notes_fts(path UNINDEXED, title, tags, body)`. §3.1 step 3 applies `--tag/--type/--status` "as metadata predicates," and §3.5 says `_fts_search()` "filters any row whose `manifest.sensitivity == secret`." Both predicate sources live in `manifest`, but the relevance `MATCH` runs against `notes_fts`. The spec never states **how** the two tables are combined — no `JOIN … ON path`, subquery, or explicit "Python-side post-filter over the FTS candidate set." §3.6 ("ranking computed in Python over the FTS5 candidate set") only hints at post-filtering and never covers the metadata predicates or the secret filter. SQL-join vs. Python post-filter have different correctness/perf characteristics (a join lets FTS5 rank only surviving rows; a post-filter ranks-then-drops, which changes LIMIT semantics if a result cap is later added). A fresh implementer cannot tell which is intended.
- **Suggested fix:** Add 1–2 sentences to §3.1 (or after the §3.2 schema) stating the mechanism explicitly. Recommended: "`_fts_search()` issues `SELECT f.path, bm25(notes_fts) FROM notes_fts f JOIN manifest m ON m.path = f.path WHERE notes_fts MATCH ? AND m.excluded = 0 AND (m.sensitivity IS NULL OR m.sensitivity != 'secret') AND <metadata predicates>`; ranking (§3.6) is then computed in Python over this joined candidate set." If Python-side filtering is intended instead, say so and state the order (MATCH → fetch manifest rows → filter → rank). Either way make the `path` linkage between `notes_fts` and `manifest` explicit.
- **References:** tech-spec.md §3.2/§3.5/§3.6; tools/memory.py `_passes_filters` (L570)
- **Checklist:** CHECK-T12, CHECK-T16

### V-002: `--tag` exact-membership semantics over `manifest.tags TEXT` undefined → parity-regression risk
- **Severity:** gap
- **Location:** tech-spec.md §3.2 (schema: `manifest.tags TEXT` and `notes_fts(… tags …)`), §3.1 (`--tag` predicate, "identical semantics to today")
- **Issue:** Today's `--tag` is an **exact membership test** over a parsed `list[str]` (`_passes_filters` L588: `tag not in note.tags`). The new design stores tags two ways: flattened `manifest.tags TEXT` and FTS5-tokenized `notes_fts.tags`. The spec claims `--tag` keeps "identical semantics to today" but never says which representation backs it or how exact membership is reconstructed from a TEXT blob. A naive `manifest.tags LIKE '%theme/memory%'` is a substring match (so `theme/memory` spuriously matches `theme/memory-v2`), which is **not** identical to today's semantics — the most likely silent break of the "parity by construction" claim (REQ-RECALL-03 Notes call any changed flag a user-visible regression).
- **Suggested fix:** In §3.2/§3.1 specify the storage format and matching rule — e.g. store `manifest.tags` delimiter-bounded (`|theme/memory|status/stable|`) and match with `WHERE manifest.tags LIKE '%|' || ? || '|%'`, **or** keep `--tag` filtering in Python over re-parsed `ParsedNote.tags` for byte-for-byte parity. Add a §8 test asserting `--tag theme/memory` does NOT match `theme/memory-v2`.
- **References:** tech-spec.md §3.2/§3.1; tools/memory.py `_passes_filters` L570-594, `ParsedNote.tags` L99-103; PRD REQ-RECALL-03
- **Checklist:** CHECK-T12, CHECK-T05, CHECK-T16

### V-003: Constraint C-5 (single-user, single-host) is unreferenced; no concurrent-writer note
- **Severity:** improvement
- **Location:** tech-spec.md §3 (all decisions), §1 (key-decisions list)
- **Issue:** C-5 is the only constraint with **zero** references in the tech-spec (C-1/2/3/4/6/7 are all cited). It is satisfied implicitly (single-file local CLI, one derived SQLite DB), but the spec never makes satisfaction explicit, and there is **no statement about concurrent invocations** of `recall`/`index` writing the same `.cache/fts5/index.db` — safety that C-5's single-user assumption is precisely what provides, yet that assumption is unstated.
- **Suggested fix:** Add a one-line C-5 reference in §3.2 or §10, e.g. "C-5 (single-user, single-host): the derived index assumes a single local writer; no inter-process locking is provided because concurrent multi-process recall is out of scope (C-5). SQLite's default file locking suffices for rare overlapping reads."
- **References:** PRD.md C-5; tech-spec.md §3.2, §10
- **Checklist:** CHECK-T01, CHECK-T17

### V-004: New exit-1 sources (`eval` gate fail, `index` I/O error) extend 00 §7 without reconciliation
- **Severity:** improvement
- **Location:** tech-spec.md §5; cf. specs/bootstrap/00-core-definitions.md §7
- **Issue:** 00 §7's exit-code table lists exit `1`'s "Source" as only `capture`/`verify`. The tech-spec correctly extends the taxonomy (exit `1` domain error now also from `eval` gate failure and `index` I/O error) but presents it as already covered ("Exit codes follow the established taxonomy (00 §7)") when 00 §7 does not yet enumerate `eval`/`index`. A fresh agent cross-referencing the two docs sees a mismatch.
- **Suggested fix:** In §5 add a clause: "extends the 00 §7 taxonomy with two new exit-1 sources — `eval` gate failure and `index` I/O error — consistent with the existing 'domain error → 1' rule." Optionally flag for forge-6-docs that 00 §7's Source column should gain `eval`/`index` when this ships. No behavioral change.
- **References:** tech-spec.md §5; specs/bootstrap/00-core-definitions.md §7
- **Checklist:** CHECK-T02, CHECK-T10

## Fix Execution Plan

### User decisions required
- **V-001 / V-002:** one design choice — SQL-side join+filter vs. Python-side post-filter for metadata predicates and the secret filter, and the `--tag` storage/matching representation. Both are implementer-facing and either choice is acceptable; recommended: SQL-join (V-001) + Python-side or delimiter-bounded `--tag` (V-002). A fresh agent may apply the recommended fixes directly unless the author prefers the alternative. No PRD-level ambiguity.
  - **RESOLVED (2026-06-20):** operator approved the verifier's recommended design — **SQL-side join on `path`** for the metadata/secret predicates (V-001), and **delimiter-bounded `manifest.tags` with exact-membership `LIKE '%|tag|%'`** for `--tag` parity (V-002).

### Execution steps

#### Step 1 — Specify the FTS↔manifest combination and secret-filter mechanism
- **Files:** specs/fts5-recall/tech-spec.md (§3.1 step 3, and/or after the §3.2 schema; §3.5 query-time bullet)
- **Addresses:** V-001 — **Checklist:** CHECK-T12, CHECK-T16
- **Action:** Add explicit text describing how `notes_fts` and `manifest` join on `path`, where `--tag/--type/--status` and `sensitivity != 'secret'` / `excluded = 0` are applied (SQL `JOIN … WHERE` recommended), and confirm §3.6 ranking runs in Python over the joined candidate set. Use the SQL skeleton from V-001.
- **Depends on:** none — establishes the query shape Step 2 refines.

#### Step 2 — Define `--tag` exact-membership semantics + parity guard
- **Files:** specs/fts5-recall/tech-spec.md (§3.2 `manifest.tags` note, §3.1), §8 (add parity-test bullet)
- **Addresses:** V-002 — **Checklist:** CHECK-T12, CHECK-T05
- **Action:** State `manifest.tags` storage format and exact-membership matching rule (delimiter-bounded LIKE or Python-side over `ParsedNote.tags`); add a §8 test asserting `--tag theme/memory` does NOT match `theme/memory-v2`.
- **Depends on:** Step 1 (consistent with the chosen combination mechanism).

#### Step 3 — Add C-5 traceability/concurrency note + exit-code reconciliation
- **Files:** specs/fts5-recall/tech-spec.md (§3.2 or §10 for C-5; §5 for exit codes)
- **Addresses:** V-003, V-004 — **Checklist:** CHECK-T01, CHECK-T17, CHECK-T02
- **Action:** Add the one-line C-5 reference + single-writer/no-locking rationale (V-003); add the exit-code-extension clause noting `eval`/`index` as new exit-1 sources extending 00 §7 (V-004); optionally flag the 00 §7 Source-column update for forge-6-docs.
- **Depends on:** none — two small independent doc edits, safe to batch last.

## Fix Progress
- Step 1: [APPLIED] 2026-06-20 — V-001: added "Query combination (FTS ↔ manifest)" block to §3.2 (explicit `JOIN manifest ON path` SQL with `excluded`/`sensitivity`/`type`/`status`/`tag` predicates; ranking in Python over the joined set); referenced from §3.1 step (3).
- Step 2: [APPLIED] 2026-06-20 — V-002: specified delimiter-bounded `manifest.tags` (`|t1|t2|`) + exact-membership `LIKE '%|tag|%'` in §3.2 (schema comment + query block); added §8 `--tag` parity guard test (`theme/memory` ≠ `theme/memory-v2`).
- Step 3: [APPLIED] 2026-06-20 — V-003: added C-5 single-writer/no-locking note to §3.2. V-004: added exit-code-taxonomy extension clause to §5 (`eval`/`index` as new exit-1 sources; flagged 00 §7 Source-column update for forge-6-docs).

## Notes
- Zero `error`-severity findings; no false-positive-prone claims. The two substantive findings (V-001, V-002) are internal-consistency/parity gaps the downstream implementation specs (forge-3-specs) must resolve regardless; fixing them in the tech-spec now keeps the contract unambiguous.
- This is a deliberately small findings set on a strong spec — not a sign of skipped checks (17/17 executed, integration claims verified against source).
