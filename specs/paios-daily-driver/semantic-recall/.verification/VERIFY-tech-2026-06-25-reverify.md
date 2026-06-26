# Verification Findings — semantic-recall (tech, re-verify)

- **Feature:** semantic-recall (epic member of paios-daily-driver)
- **Mode:** tech
- **Date:** 2026-06-25
- **Verifier:** forge-verifier (single, tech ~17 checks)
- **Artifacts reviewed:** `tech-spec.md`, `PRD.md`, `epic-manifest.json`, `tools/memory.py`, `tools/test_recall.py`, `tools/recall_eval.json`, prior `VERIFY-tech-2026-06-25.md`
- **Checks executed:** 17 of 17 (CHECK-T01..T17) — 16 pass, 1 fail, 0 n/a
- **Findings:** 1 (0 gap, 0 inconsistency, 0 error, 1 improvement)

## Context

This is a **re-verification**. `forge-verify-tech` previously produced 5 findings, all
`findings-applied`. This pass confirmed all 5 were genuinely resolved (no regressions) and
re-validated every factual code claim, then searched for new issues.

## Prior-findings regression check — all 5 genuinely resolved

- **(prior) eval closed-set trap** — RESOLVED. §2/§6/§8 document the coordinated edit
  (add `"semantic"` to `EVAL_CRITERIA`, update "exactly seven" messages + `CriterionResult`
  comment, add matching `recall_eval.json` block). Confirmed: `EVAL_CRITERIA` (memory.py:116)
  is exactly seven keys; `_validate_eval_dataset` (memory.py:2144) raises on
  `set(criteria) != set(EVAL_CRITERIA)`.
- **(prior) eval/DB version decoupling** — RESOLVED. §4.1 specifies a separate
  `EVAL_SCHEMA_VERSION` constant; §6 + §2 list it; `recall_eval.json` stays `schema_version: 1`.
  Confirmed: `_validate_eval_dataset` (memory.py:2138) compares against `SCHEMA_VERSION` today.
- **(prior) footer data flow** — RESOLVED. §6 threads a recall-time `semantic_used: bool | None`
  separately, not as an `IndexStats` field. Confirmed: `_print_footer(stats: IndexStats)`
  (memory.py:1841) and `IndexStats` (memory.py:343) carry only index counters.
- **(prior) stale line numbers** — RESOLVED. §6 `Loc` now cites symbol names + C-7 note.
- **(prior) REQ-IDX-04 trace** — RESOLVED. §1 trace table + §3.6 parity paragraph. Confirmed:
  `_refresh_index(conn, scope)` (memory.py:1294), `_indexable_notes(scope)` (memory.py:1015),
  `INDEX_SCOPE_DEFAULT` excludes sources/maps (memory.py:87).

Re-verified code claims: `cmd_recall` (memory.py:766), `SCHEMA_VERSION = 1` (memory.py:84),
8-key `--json` shape `{path,title,snippet,type,status,created,score,markers}` at
`_render_hits_json` (memory.py:1864-1871), CLI flags (memory.py:2503-2534) match §5.2 verbatim.

## Findings

### V-001 — §3.5 "exempt `semantic.py`" framing misdescribes what `ImportHygieneTest` scans
- **Severity:** improvement
- **Location:** tech-spec.md §3.5 (last paragraph); cross-ref §2 file map (`test_recall.py`
  EDIT bullet) and §8 ("Edited `tools/test_recall.py`")
- **What's wrong:** The spec says `ImportHygieneTest` is "amended to keep enforcing stdlib-only
  on `memory.py` while **exempting** `semantic.py`, whose allowed non-stdlib import roots are
  explicitly `{fastembed, numpy}`," and §8 adds "documents the pinned deps in the test itself."
  The actual test (`tools/test_recall.py:101-122`) sets
  `allowed = set(sys.stdlib_module_names) | {"memory", "test_memory"}` and AST-walks **only**
  the tuple `("memory.py", "test_recall.py")` (line 108). `semantic.py` is **not scanned at
  all** — so there is nothing to "exempt," and the test would not "document fastembed/numpy"
  unless `semantic.py` is *added* to the scanned set with its own allowed roots. As written the
  spec implies a subtractive exemption when the security-meaningful change is **additive**:
  positively constrain `semantic.py`'s imports to `{fastembed, numpy}`. Without that,
  `semantic.py` could `import requests` and the hygiene suite would stay green — silently
  weakening the no-egress floor the test exists to guard.
- **Suggested fix:** Reword §3.5 (and the §2/§8 bullets) to specify the additive mechanism:
  "Add `semantic.py` to `ImportHygieneTest`'s scanned files with a per-file allowed set
  `stdlib | {fastembed, numpy, memory}`, so its imports are *positively constrained* to the two
  pinned deps (a stray `import requests` in `semantic.py` fails the suite) — while `memory.py`
  keeps the strict stdlib-only set." This makes §8's "documents the pinned deps in the test
  itself" claim true and preserves the no-egress guarantee on the new module.
- **References:** `tools/test_recall.py:101-122`; tech-spec §3.5, §2, §8; PRD REQ-SEC-01, SC-4
- **Checklist:** CHECK-T16, CHECK-T08, CHECK-T11

## Fix Execution Plan

### User Decisions Required
None — the additive-scan approach is the only one that satisfies §8's "documents the pinned
deps in the test itself" claim; apply directly.

### Step 1 — Reword the ImportHygieneTest exemption to an additive per-file constraint
- **Files:** `specs/paios-daily-driver/semantic-recall/tech-spec.md` (§3.5, §2 `test_recall.py`
  EDIT bullet, §8 "Edited `tools/test_recall.py`")
- **Addresses:** V-001
- **Action:** Replace "exempting `semantic.py`, whose allowed non-stdlib import roots are
  explicitly `{fastembed, numpy}`" with language stating that `semantic.py` is *added to the
  scanned file set* with a dedicated allowed set `stdlib | {fastembed, numpy, memory}`,
  positively constraining its third-party imports (a non-allowed import in `semantic.py` must
  fail the suite). Keep strict stdlib-only enforcement for `memory.py`/`test_recall.py`. Adjust
  the §8 sentence so "documents the pinned deps in the test itself" is accurate.
- **Depends on:** none

## Fix Progress

- Step 1: [APPLIED] 2026-06-25 — Reworded tech-spec §3.5, §2 file-map bullet, and §8 to describe
  the `ImportHygieneTest` change as additive (add `semantic.py` to the scanned set with allowed
  roots `{fastembed, numpy, memory}`, positively constraining its imports) rather than a
  subtractive exemption. V-001 resolved.
