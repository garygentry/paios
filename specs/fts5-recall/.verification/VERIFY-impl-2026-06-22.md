# Verification Report: fts5-recall (impl)

- **Date:** 2026-06-22
- **Mode:** impl
- **Pipeline stage:** forge-5-loop complete (16/16 items, eval 7/7, 77 tests pass, review clean)
- **Method:** 4 parallel `forge-verifier` instances — (1) requirement coverage, (2) integration correctness, (3) testing, (4) code quality/conventions — synthesized and deduped here.
- **Checks executed:** ~33 across the four dimensions (6 + 6 + 14 + 7). Coverage clean; findings are self-containedness, dead code, one error-UX inconsistency, and test-coverage gaps. **No requirement is silently dropped — all 24 traced requirements + SC-1..SC-8 are genuinely implemented, secret two-layer defense and sub-500ms perf verified in running code, eval gate 7/7.**

## Summary

- Total findings: 15
- Errors: 2 (V-001, V-003)
- Inconsistencies: 2 (V-002, V-004)
- Gaps: 7 (V-005..V-011 — all "required behavior with no test")
- Improvements: 4 (V-012..V-015)

The implementation is functionally complete and correct. The two `error`-severity items are hygiene (spec citations in shipped code; dead helpers) rather than behavioral defects. The one behavioral issue worth a code change is **V-004** (recall leaks a raw traceback where its sibling commands print a clean `error:`). The seven gaps are missing tests for behavior that already works — each new test should pass on first run; a failure would surface a real bug.

---

## Findings

### V-001: Shipped `tools/*.py` cite feature-forge spec files throughout (not self-contained)
- **Severity:** error
- **Location:** `tools/memory.py` (module docstring L5; ~30+ inline/docstring citations) and `tools/test_recall.py` (~15). Includes two **dangling** citations to a nonexistent file `02-memory-cli.md` at L387 and L2601 (the actual doc at index 02 is `02-index-store.md`), and two full-path `specs/bootstrap/00-core-definitions.md §…` comments added by this feature at L950 and L1093.
- **Issue:** The implementation artifact must be self-contained (forge convention: shipped code must not cite `specs/...`, `tech-spec §...`, `NN-<name>.md §...` — specs are pre-implementation inputs that may be archived/deleted). `memory.py` is saturated with full-path and section pointers into `specs/{bootstrap,fts5-recall}/`; the two `02-memory-cli.md` refs are dangling even on their own terms.
- **Suggested fix:** Strip spec-file/path citations from shipped comments and docstrings. Rephrase each to state the invariant directly (e.g. "secret notes are never written to `notes_fts`" instead of "(REQ-IDX-05; spec 02 §3)"). Delete the two `02-memory-cli.md` citations (don't rename — the surrounding docstrings already describe the behavior). Rewrite the L950/L1093 `specs/bootstrap/...` comments to state the rule without the path. Durable requirement IDs (`REQ-*`, `SC-*`) may be retained as rationale anchors. Update the module docstring (L5) to describe behavior without pointing at a spec file.
- **References:** CHECK-I07, CHECK-I14, CHECK-I19. Merged from dimension-1 V-001/V-002, dimension-2 V-001, dimension-4 V-002.

### V-002: Pervasive shorthand spec/finding-ID citations in docstrings (`(00 §3)`, `(spec 03 §5)`, `(V-006)`, `(Q-T1)`)
- **Severity:** inconsistency
- **Location:** `tools/memory.py` — dozens of occurrences (e.g. L92, L256, L1056, L1077, L1481, L1693, L1768, L2149, …).
- **Issue:** Beyond V-001's full-path citations, the file carries abbreviated cross-references to spec sections plus, notably, references to **prior verification finding IDs** (`(V-006)` at L1056/L1077) and **open-question tags** (`(Q-T1)`/`(Q-T2)`). The finding-ID and open-question references are ephemeral pipeline artifacts that should never ship. The `(00 §X)` shorthand matches the pre-existing `memory.py` house style (the bootstrap dataclasses already use it), so a blanket strip is a whole-file convention change, not an fts5-recall regression.
- **Suggested fix:** **User decision (scope).** Minimum: remove the non-durable references — `(V-006)` at L1056/L1077 and `(Q-T1)`/`(Q-T2)` at L92/L1693/L1768. Recommended-but-optional: fold the broader `(00 §X)`/`(spec 0N §Y)` shorthand into the V-001 self-containment sweep. Leave the whole-file shorthand decision to the user since it diverges from existing house style.
- **References:** CHECK-I14, CHECK-I19. From dimension-4 V-003.

### V-003: Dead code — five helpers defined but never called
- **Severity:** error
- **Location:** `tools/memory.py` — `_iter_recall_notes` (L826–850), `_passes_filters` (L853–877), `_resolve_conflict_target` (L945–972), `_make_snippet` (L1875–1920), `_leading_body_snippet` (L1923–1932).
- **Issue:** All five are unreachable in shipped code (grep-confirmed across `memory.py` + `test_recall.py`). `_iter_recall_notes`/`_passes_filters` are the retired pre-FTS5 substring-recall path; `_passes_filters` in particular is a second, divergent filter implementation (exact `tag in note.tags` vs. the live SQL `LIKE '%|tag|%'`) a maintainer could mistake for active. `_resolve_conflict_target` is referenced only in a docstring (`_note_conflicts_with` uses `_resolve_conflict_hit`). `_make_snippet` (+ its sole callee `_leading_body_snippet`) is dead because snippet rendering is inlined in `_fts_search` via `_FTS_SNIPPET_EXPR`. The requirements they once covered are correctly served by the live paths (eval 7/7).
- **Suggested fix:** Delete all five. Fix the now-dangling docstring references: `_indexable_notes` (L1091, "Mirrors `_iter_recall_notes`") → describe the walk directly; `_note_conflicts_with` (L928) → drop the `:func:_resolve_conflict_target` link. If `_make_snippet` is intended as a future path, either wire `_fts_search` to call it or remove it from the spec 01 §3 helper inventory to keep the inventory honest (default: delete). Re-run `py_compile` + suite.
- **References:** CHECK-I13, CHECK-I16. Merged from dimension-1 V-003 (2 helpers) and dimension-4 V-001 (5 helpers).

### V-004: `cmd_recall` lets `IndexUnavailableError`/`IndexError_` escape uncaught — raw traceback instead of clean `error:`
- **Severity:** inconsistency
- **Location:** `tools/memory.py`, `cmd_recall` (~L797, `conn = _open_index_or_rebuild()` is outside any `try`); no top-level handler in `main` (L2682).
- **Issue:** `cmd_index` (L2120–2127) and `cmd_eval` (L2382–2387) both wrap the shared open path and print `error: {exc}` → return 1 on `IndexUnavailableError`/`IndexError_`. `cmd_recall` does not: on an FTS5-missing host, or when corruption survives the single auto-rebuild, the exception propagates through `sys.exit(main())` and the interpreter dumps a full stack trace to stderr. Exit code is still 1 (literal exit-table contract satisfied), but the three commands sharing `_open_index_or_rebuild` are inconsistent and recall leaks an internal traceback to end users. (Dynamically confirmed: `cmd_recall PROPAGATED uncaught`.) Note: the handler **ordering** elsewhere — `IndexUnavailableError` before `IndexError_` — is correctly implemented in all four call sites; no finding there.
- **Suggested fix:** Wrap the open call in `cmd_recall` to match siblings (keep `IndexUnavailableError` before `IndexError_`):
  ```python
  try:
      conn = _open_index_or_rebuild()
  except IndexUnavailableError as exc:
      print(f"error: {exc}", file=sys.stderr); return 1
  except IndexError_ as exc:
      print(f"error: {exc}", file=sys.stderr); return 1
  ```
  If the spec's 03 §2 reference body is normative, update it to show the guarded form so spec and code agree.
- **References:** CHECK-I14. From dimension-2 V-002. **Most consequential behavioral finding.**

### V-005: No test for corrupt-index auto-rebuild-once recovery (REQ-SCALE-01)
- **Severity:** gap
- **Location:** `tools/test_recall.py`; untested branch `_open_index_or_rebuild` `except IndexError_:` → unlink + retry (~L2050).
- **Issue:** The load-bearing recovery path — write a corrupt `index.db`, confirm it's deleted and a fresh store is rebuilt exactly once without crashing — has no test. Most likely to regress silently (handler reorder, removing `missing_ok=True`).
- **Suggested fix:** Add a test that writes garbage bytes to `_index_path()`, drives a command through `_open_index_or_rebuild`, and asserts (a) success/usable connection, (b) rebuilt DB has current `schema_version`, (c) no raise. Companion: assert an FTS5-missing condition is **not** retried (file preserved).
- **References:** CHECK-I14/I17. From dimension-2 V-003.

### V-006: No-third-party-import grep guard is missing (SC-8 in-suite enforcement)
- **Severity:** gap
- **Location:** `tools/test_recall.py` (no such test).
- **Issue:** 06-testing-strategy §7 mandates an in-suite test that greps `memory.py` + `test_recall.py` for disallowed (non-stdlib) imports and fails if found — the in-suite half of SC-8 (the clean-checkout half is correctly delegated to CI). Absent: a stray `import requests` in `memory.py` would pass the suite.
- **Suggested fix:** Add `ImportHygieneTest` that `ast.parse`s both files, collects top-level import roots, and asserts each ∈ stdlib allow-list (00 §1, or `sys.stdlib_module_names`) plus locals `memory`/`test_memory`. Add `import ast`.
- **References:** CHECK-I10. From dimension-3 V-001.

### V-007: Audit-log rotation is untested (REQ-OBS-01 bounded growth)
- **Severity:** gap
- **Location:** `tools/test_recall.py`, `AuditTest`.
- **Issue:** `_rotate_audit` (L1343) truncates to `AUDIT_KEEP_LINES` once the log exceeds `AUDIT_MAX_BYTES`, but no test exercises overflow → truncation. An off-by-one on keep count or a never-triggering rotation would be invisible.
- **Suggested fix:** Add `AuditTest.test_rotation_bounds_log`: monkeypatch `AUDIT_MAX_BYTES`/`AUDIT_KEEP_LINES` to small values, drive `_audit` calls until overflow, assert post-rotation line count ≤ keep-lines and the newest record survives (tail preserved). Restore constants in `finally`.
- **References:** CHECK-I09. From dimension-3 V-002.

### V-008: `EvalDatasetError` tested only at `_run_eval`, never at the `cmd_eval` boundary
- **Severity:** gap
- **Location:** `tools/test_recall.py`, `EvalDatasetErrorTest` (all cases call `_run_eval` directly).
- **Issue:** 06 §6/§9 require the boundary form: `cmd_eval` catches the error, prints `eval dataset error: {detail}` to stderr, returns exit 1 (the only path mapping the domain error onto the operator-facing exit-code contract that CI gates on). The catch block (L2380) is untested — a regression letting the exception escape would pass the suite.
- **Suggested fix:** Monkeypatch `memory._run_eval` to raise `EvalDatasetError(...)`, run `run_cli(["eval"])`, assert exit == 1 and `"eval dataset error:"` in stderr (restore in `finally`). **Do not mutate** the shipped `tools/recall_eval.json`.
- **References:** CHECK-I11, CHECK-I02. From dimension-3 V-003.

### V-009: `--include-sources` scope reconciliation is untested (SC-4)
- **Severity:** gap
- **Location:** `tools/test_recall.py` (no test touches `--include-sources`/`INDEX_SCOPE_SOURCES`).
- **Issue:** Default excludes `sources/`/`maps/`; `--include-sources` adds them (SC-4). Implemented (L88/L796/L2119) but no behavioral guard — and the eval layer treats SC-4 as only informational, so the unit test is the real guard.
- **Suggested fix:** Add `test_include_sources_scope`: write a matching note under `sources/`, assert default `recall --json` excludes it and `recall --include-sources --json` includes it; optionally assert the footer's `skipped: N exempt` count moves.
- **References:** CHECK-I12. From dimension-3 V-004.

### V-010: README / unparseable-note skip is untested
- **Severity:** gap
- **Location:** `tools/test_recall.py` (no test for README skip or parse-error skip-with-warning).
- **Issue:** 06 §5.1: README files and unparseable notes are skipped (skip-with-warning), never indexed. Implemented (L1112 README skip; L830 parse-error skip) but untested — a regression that indexed README boilerplate (polluting recall) or crashed on a malformed note would pass.
- **Suggested fix:** Add `test_readme_and_unparseable_notes_skipped`: (a) `knowledge/notes/README.md` with a matchable term → no manifest/`notes_fts` row, never in recall; (b) a malformed-frontmatter note → build exits 0, note skipped, warning surfaced (stderr or `IndexStats` skip counter), not raised.
- **References:** CHECK-I13. From dimension-3 V-005.

### V-011: `schema_version` bump → full-rebuild path is untested
- **Severity:** gap
- **Location:** `tools/test_recall.py`, `IndexRefreshTest` (`test_rebuild_drops_and_recreates` covers only explicit `--rebuild`).
- **Issue:** A stored-vs-current `schema_version` mismatch drops+recreates (L1068–1070) — the durability mechanism for a VOLATILE schema (00 §6). Only the explicit `--rebuild` flag is tested, not the automatic mismatch trigger.
- **Suggested fix:** Add `test_schema_version_bump_forces_rebuild`: build an index, hand-write a stale `schema_version` into `meta` (`_meta_set(conn, "schema_version", "0")`, commit/close), then assert the next `_open_index_or_rebuild` drops+recreates (stored version back to `str(SCHEMA_VERSION)`, data rebuilt not silently kept).
- **References:** CHECK-I14. From dimension-3 V-006.

### V-012: Hollow assertion in `test_no_socket_on_recall_and_eval`
- **Severity:** improvement
- **Location:** `tools/test_recall.py:500-510`.
- **Issue:** The eval-run assertion is `assertIn(ecode, (0, 1))` — tautological for a CLI (every well-behaved exit is 0 or 1). The real guarantee is the `_NoSocketGuard` context manager; the hollow line reads like a gate check but tests nothing.
- **Suggested fix:** Drop the `assertIn(ecode, (0, 1))` line (the no-socket guard enforces the property regardless of exit code), or replace with a comment noting the exit code is intentionally not asserted (temp vault lacks the seed corpus, so `eval` legitimately fails there).
- **References:** From dimension-3 V-007.

### V-013: Conflict precision negative-case ("same claim → not flagged") only in eval, not unit suite
- **Severity:** improvement
- **Location:** `tools/test_recall.py`, `ConflictTest`.
- **Issue:** 06 §5.4's third conflict check — two durable notes sharing a theme tag with the **same** `claim:` are NOT flagged (precision guard, the near-miss from spec 05 §4) — exists at the eval layer (passes) but has no dedicated unit test. A regression loosening `_opposition_cue` to flag *agreeing* notes would pass the unit suite (caught only by eval).
- **Suggested fix:** Add `ConflictTest.test_same_claim_same_theme_not_flagged`: two durable `theme/routing` notes with identical `claim:`, no `conflicts-with` link → assert neither carries `MARKER_POSSIBLE_CONFLICT`.
- **References:** CHECK-I08. From dimension-3 V-008.

### V-014: `forge.config.json` typeCheckCommand omits `tools/test_memory.py` while CI compiles it
- **Severity:** improvement
- **Location:** `forge.config.json` L6 vs `.github/workflows/ci.yml` L27.
- **Issue:** `typeCheckCommand` compiles two files (`memory.py test_recall.py`); CI compiles three (adds `test_memory.py`). Both pass today, but the local gate is weaker than CI — a syntax error in `test_memory.py` passes local `typeCheck` and only fails in CI. The CI comment claims it mirrors `forge.config.json`.
- **Suggested fix:** Add `tools/test_memory.py` to `forge.config.json`'s `typeCheckCommand` (align to the broader set) — or trim CI to match. Pick one source of truth.
- **References:** CHECK-I11. From dimension-2 V-004.

### V-015: `build_parser` docstring omits the new `index`/`eval` subcommands
- **Severity:** improvement
- **Location:** `tools/memory.py`, `build_parser` docstring (L2604–2609).
- **Issue:** Docstring still says "capture/recall/verify subparsers" and lists only `cmd_capture/cmd_recall/cmd_verify`, though the body now adds `index` (`cmd_index`) and `eval` (`cmd_eval`).
- **Suggested fix:** Update to "capture/recall/index/eval/verify" and list all five `cmd_*` handlers.
- **References:** CHECK-I14. From dimension-4 V-004.

---

## Fix Execution Plan

### User decisions required
- **V-002 scope:** strip the file-wide `(00 §X)`/`(spec 0N §Y)` shorthand (full self-containment, but diverges from existing `memory.py` house style and touches hundreds of lines) **vs.** the narrow removal of only non-durable refs (`(V-006)`, `(Q-T1/Q-T2)`). *Recommended: narrow removal now; treat the house-style sweep separately.*
- **V-001/V-004 spec body:** V-001's sweep and V-004's guarded form may both touch the 03 §2 reference body. Decide whether that reference body is normative (update it to match) or illustrative (leave). *Recommended: update 03 §2 to the guarded form so spec and code agree.*
- **V-003 `_make_snippet`:** delete (snippet stays inlined via `_FTS_SNIPPET_EXPR`) vs. wire it up. *Recommended: delete.*

### Steps (ordered to avoid line-number churn collisions)

1. **Code fix — guard `cmd_recall` (V-004).** Wrap `_open_index_or_rebuild()` in `cmd_recall` with the two-except block (UnavailableError first), print `error:` → return 1. Update 03 §2 reference body if normative. *No deps.*
2. **Remove dead code (V-003).** Delete the five helpers; fix the dangling docstring refs in `_indexable_notes` (L1091) and `_note_conflicts_with` (L928). *Do before the citation sweep so both edits target a settled file.*
3. **Self-containment sweep (V-001, + narrow V-002).** Strip `specs/...` full-path + section citations from `memory.py` and `test_recall.py`; delete the two dangling `02-memory-cli.md` refs and the `specs/bootstrap/...` comments; remove `(V-006)`/`(Q-T1/Q-T2)`. Retain `REQ-*`/`SC-*` IDs. Re-run `py_compile` (comments/docstrings only — behavior unaffected). *Depends on Steps 1–2 (settled file).*
4. **Docstring + config (V-015, V-014).** Refresh `build_parser` docstring to five subcommands; add `tools/test_memory.py` to `forge.config.json` `typeCheckCommand`. *No deps.*
5. **Add missing tests (V-005..V-011).** New tests: corrupt-index rebuild-once; import-hygiene grep; audit rotation; `cmd_eval`-boundary `EvalDatasetError`; `--include-sources` scope; README/unparseable skip; `schema_version`-bump rebuild. All assert existing behavior — expect green; a failure is a real bug to escalate. *Depends on Steps 1–3 (so tests target final code).*
6. **Tighten test quality (V-012, V-013).** Remove the hollow `assertIn(ecode,(0,1))`; add the same-claim no-false-positive conflict unit test. *No deps.*
7. **Re-verify.** `python3 -m py_compile tools/memory.py tools/test_recall.py tools/test_memory.py`; `python3 -m unittest discover -s tools -p 'test_*.py'` (expect all green, > 77); `python3 tools/memory.py index --rebuild`; `python3 tools/memory.py eval` (expect GATE 7/7); `verify` over the seed corpus. *Depends on all.*

---

## User Decisions (resolved 2026-06-22)
- **V-001/V-002 scope:** RESOLVED → **narrow strip** (full-path + dangling + non-durable refs; keep `(00 §X)` house-style shorthand; retain `REQ-*`/`SC-*`).
- **V-001/V-004 spec body:** RESOLVED → **update 03 §2** reference body to the guarded form.
- **V-003 `_make_snippet`:** RESOLVED → **delete** `_make_snippet`/`_leading_body_snippet`; drop from spec 01 §3 inventory.

---

## Fix Progress
- Step 1: [APPLIED] 2026-06-22 — V-004: guarded `cmd_recall`'s index-open with `except IndexUnavailableError`/`IndexError_` → clean `error:` + exit 1; updated docstring; updated spec 03 §2 reference body to the guarded form.
- Step 2: [APPLIED] 2026-06-22 — V-003: deleted 5 dead helpers (`_iter_recall_notes`, `_passes_filters`, `_resolve_conflict_target`, `_make_snippet`, `_leading_body_snippet`); fixed dangling docstring refs; dropped `_make_snippet` from spec 01 §3 inventory (snippet noted as inline `_FTS_SNIPPET_EXPR`).
- Step 3: [APPLIED] 2026-06-22 — V-001/V-002 (narrow strip): removed full-path/filename citations, the two dangling `02-memory-cli.md` refs, the `specs/bootstrap/...` paths, and non-durable `(V-006)`/`(Q-T1/Q-T2)` tags; kept `(00 §X)` house-style shorthand + `REQ-*`/`SC-*`.
- Step 4: [APPLIED] 2026-06-22 — V-015: refreshed `build_parser` docstring to capture/recall/index/eval/verify. V-014: added `tools/test_memory.py` to forge.config `typeCheckCommand` (matches CI).
- Step 5: [APPLIED] 2026-06-22 — V-005..V-011: added 7 tests (corrupt-index rebuild, README/unparseable skip, schema-version-bump rebuild, `--include-sources` scope, audit rotation, `cmd_eval`-boundary `EvalDatasetError`, import-hygiene grep). All pass.
- Step 6: [APPLIED] 2026-06-22 — V-012: removed hollow `assertIn(ecode,(0,1))`. V-013: added same-claim/same-theme no-false-positive conflict test.
- Step 7: [APPLIED] 2026-06-22 — re-verify: py_compile OK (3 files); `unittest discover` 85 pass (was 77); `eval` GATE 7/7; `index --rebuild` clean (1 secret + 4 exempt skipped); 11 lifecycle seed notes verify PASS.
