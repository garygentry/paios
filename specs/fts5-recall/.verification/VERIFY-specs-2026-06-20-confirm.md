# Verification Findings — fts5-recall — specs (confirmation pass)

- **Feature:** fts5-recall
- **Mode:** specs (confirmation re-run after forge-fix)
- **Date:** 2026-06-20
- **Prior findings file:** `.verification/VERIFY-specs-2026-06-20.md` (18 findings, all applied)
- **Method:** 5 parallel `forge-verifier` instances (same dimension slices), each (a) confirming its prior findings resolved and (b) re-running its CHECK slice for regressions
- **Deterministic traceability validator:** `valid: true` — 27 requirements, 0 uncovered, 0 orphaned.

## Summary

**All 18 prior findings are CONFIRMED-RESOLVED.** The confirmation sweep surfaced **6 new
findings** — **3 are a regression cluster** from the `_open_index_or_rebuild()` helper added
during the fix pass (V-001, V-002, V-003), plus 2 pre-existing/exposed issues (V-004 dangling
anchor, V-005 missing eval-error test) and 1 low-severity pre-existing improvement (V-006).

**V-001 is the priority:** a genuine control-flow defect in the reference body I introduced.
Severity: 1 near-error, 3 inconsistencies, 1 gap, 1 improvement.

---

## Findings

### V-001 — `_open_index_or_rebuild()` catches `IndexUnavailableError` and wrongly deletes the DB + retries
- **Severity:** inconsistency (borderline error — the reference body contradicts its own contract)
- **Location:** `02-index-store.md` §6.1 `_open_index_or_rebuild()` body; against `00-core-definitions.md` §7 (`class IndexUnavailableError(IndexError_)`)
- **What's wrong:** `IndexUnavailableError` **subclasses** `IndexError_` (00 §7). The helper does `try: return _open_index() / except IndexError_: _index_path().unlink(...); return _open_index()`. So when FTS5 is missing, `_open_index()` → `_assert_fts5()` raises `IndexUnavailableError`, which the bare `except IndexError_:` **catches** — the helper then deletes the user's index DB and retries, failing again. This directly contradicts the helper's own docstring ("`IndexUnavailableError` … is NOT corruption and is never retried — it propagates directly"), 02 §7, and 03 §2 (which both say the retry is corruption-only).
- **Suggested fix:** Narrow the handler so the FTS5-missing case bypasses the rebuild — re-raise `IndexUnavailableError` before the corruption branch:
  ```python
  try:
      return _open_index()
  except IndexUnavailableError:
      raise                                    # FTS5 missing — not corruption, never retried
  except IndexError_:
      _index_path().unlink(missing_ok=True)    # discard corrupt, disposable DB (REQ-IDX-02)
      return _open_index()                     # fresh empty store; IndexError_ here → exit 1
  ```
  Add a one-line note that the ordering is load-bearing **because `IndexUnavailableError` subclasses `IndexError_`**. Optionally add a 02 §10 verification bullet: "an FTS5-missing host raises `IndexUnavailableError` from `_open_index_or_rebuild` without unlinking the DB or retrying."
- **References:** 00 §7; 02 §6.1, §7; 03 §2; 05 §3 (step 3)
- **Checklist:** CHECK-S22, CHECK-S25, CHECK-S30

### V-002 — `cmd_recall` docstring/comment describes the recovery as `_rebuild_index`, contradicting 02 §6.1
- **Severity:** inconsistency
- **Location:** `03-recall-and-ranking.md` §2 — `cmd_recall` docstring and the reference-body inline comment
- **What's wrong:** The docstring/comment say `_open_index_or_rebuild()` "deletes the DB and runs a **single auto `_rebuild_index`**, then retries the open." The authoritative definition (02 §6.1) does NOT call `_rebuild_index` — it does `_index_path().unlink()` then re-`_open_index()` (an empty store; the caller's `_refresh_index` repopulates). The description also names a mechanically impossible order: `_rebuild_index(conn, scope)` needs an already-open connection, so it cannot "run, then retry the open." 03's own §1/§8/§10 already use the correct "auto-rebuild on corruption" paraphrase — only the §2 docstring/comment is stale.
- **Suggested fix:** In 03 §2, edit the docstring and inline comment to match 02 §6.1: "deletes the disposable DB file and retries `_open_index()` once (recreating an empty store; the subsequent `_refresh_index` repopulates it)." Do not mention `_rebuild_index` on the open path. Keep the existing "FTS5-missing `IndexUnavailableError` escapes / exit 1 only if the single retry still raises" clauses.
- **References:** 02 §6.1, §6 (`_rebuild_index` signature); 03 §1, §8, §10
- **Checklist:** CHECK-S10, CHECK-S11

### V-003 — 02 §9 "Consumed by" still says `cmd_recall` calls bare `_open_index`
- **Severity:** inconsistency
- **Location:** `02-index-store.md` §9 ("Consumed by" cross-reference list)
- **What's wrong:** The line reads "`cmd_recall` calls `_open_index` + `_refresh_index` before `_fts_search`" — a bare `_open_index()`, contradicting the V-003 fix applied everywhere else (02 §0/§6.1/§7, 03 §2/§10). Exactly the "stale bare `_open_index()` where the recovery was promised" hazard.
- **Suggested fix:** Change "`cmd_recall` calls `_open_index` + `_refresh_index`" to "`cmd_recall` calls `_open_index_or_rebuild` + `_refresh_index`".
- **References:** 02 §0, §6.1, §7; 03 §2, §10
- **Checklist:** CHECK-S05, CHECK-S08

### V-004 — dangling intra-doc section anchor `§3.9` in the `_sanitize_match` heading
- **Severity:** error
- **Location:** `03-recall-and-ranking.md` §4 heading — `## 4. _sanitize_match(query) … (REQ-RECALL-05, §3.9)`
- **What's wrong:** The bare `§3.9` reads as a self-reference, but 03 has no §3.9 (§3 has no subsections; the doc goes §3 → §4). The malformed/empty-input contract it points to lives in 03 §8 ("Empty / malformed / no-match handling") and/or tech-spec §3.9. The `§3.9` token was carried over from tech-spec without re-qualifying. (Pre-existing — not introduced by the fixes, but a genuine unresolved anchor.)
- **Suggested fix:** Change `(REQ-RECALL-05, §3.9)` to `(REQ-RECALL-05, §8)` (the in-doc handling section), or `(REQ-RECALL-05, tech-spec §3.9)` if the cross-doc reference was intended.
- **References:** 03 §8; tech-spec §3.9
- **Checklist:** CHECK-S15, CHECK-S38

### V-005 — no concrete test for the `EvalDatasetError` raise path despite the coverage floor naming it
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §6 / §4 "Fixtures"; cross-ref §"Coverage target" (c)
- **What's wrong:** The V-010 coverage floor (c) now requires a covering test for every exit-1 source in 00 §7 and explicitly names `EvalDatasetError`. But the only concrete eval-failure test described in 06 is the broken-fixture test whose fixture is "one criterion pointed at the wrong path / a value that cannot match" — a **gate-arithmetic** failure (criterion fails → <7/7 → exit 1), NOT an `EvalDatasetError` raise (bad `schema_version` / wrong `criteria` keys / case with no assertion field). An implementer following §5/§6 would cover the gate-fail exit-1 but miss all three `EvalDatasetError` modes that 05 §3.1/§3.3 call out.
- **Suggested fix:** In 06 §6 (or §4 Fixtures) add an explicit `EvalDatasetError` test bullet, driven the same in-memory way: pass `_run_eval`/`cmd_eval` a dict that (i) has an unsupported `schema_version`, (ii) has a `criteria` key set ≠ the seven `EVAL_CRITERIA`, and (iii) carries a case with no assertion field — asserting each raises `EvalDatasetError` (or, at the `cmd_eval` boundary, the `f"eval dataset error: {detail}"` stderr message + exit 1). Distinct from the existing gate-fail test.
- **References:** 00 §7, §9; 05 §3.1, §3.3, §7
- **Checklist:** CHECK-S36, CHECK-S37

### V-006 — `_open_index` leaks the connection on the `IndexUnavailableError` path
- **Severity:** improvement (low)
- **Location:** `02-index-store.md` §2.2 `_open_index()` body
- **What's wrong:** The inner `try:` wrapping `_assert_fts5(conn)` only catches `sqlite3.DatabaseError` (which closes `conn`). When `_assert_fts5` raises `IndexUnavailableError`, `conn` is not closed before it propagates — a leaked SQLite connection. Pre-existing, but the new `_open_index_or_rebuild` retry compounds it (after V-001's fix, one leak remains on the FTS5-missing path).
- **Suggested fix:** In `_open_index`, close the connection on the FTS5-unavailable path too — add `except IndexUnavailableError: conn.close(); raise` (and likewise ensure the `DatabaseError` branch closes before raising, which it already does).
- **References:** 02 §2.1 (`_assert_fts5`), §2.2; relates to V-001
- **Checklist:** CHECK-S30, CHECK-S25

---

## Prior findings — confirmation roll-up

All CONFIRMED-RESOLVED: V-001 (EvalDatasetError), V-002 (field docs), V-003 (`_open_index_or_rebuild` defined + routed — though its body/refs need V-001/V-002/V-003 here), V-004 (helper rosters agree), V-005 (`_body_of` contract), V-006 (`_print_index_status` parenthetical), V-007 (public surface), V-008 (`00 §1.1`→bootstrap, all 4), V-009 (`§4.1`→`§4.2`), V-010 (coverage target), V-011 (clean-checkout gate + eval no-socket), V-012 (fixtures + decay clock; 05 §4.7 aligned), V-013 (`RecallTestCase` subclass + `run_cli(argv)`), V-014 (`_count_exempt_on_disk` cost), V-015 (audit C-5 scope-out), V-016 (theme-only, `up:` arm removed), V-017 (null-tags note), V-018 (index-size posture).

---

## Fix Execution Plan

No user decisions required — all six are objective corrections.

### Step 1 — Fix the `_open_index_or_rebuild` regression cluster (V-001, V-002, V-003)
- **Files:** `02-index-store.md` (§6.1 body, §9 cross-ref), `03-recall-and-ranking.md` (§2 docstring + comment)
- **Action:** (V-001) Narrow the §6.1 `except` to re-raise `IndexUnavailableError` before the corruption branch, with the subclass-ordering note. (V-002) Rewrite the 03 §2 docstring/comment to describe unlink+reopen (not `_rebuild_index`). (V-003) Update 02 §9 "Consumed by" to `_open_index_or_rebuild`.
- **Do first** — V-001 is the only behavioral defect.

### Step 2 — Reference + coverage fixes (V-004, V-005)
- **Files:** `03-recall-and-ranking.md` (§4 heading), `06-testing-strategy.md` (§6/§4)
- **Action:** (V-004) Re-anchor `§3.9` → `§8`. (V-005) Add the explicit `EvalDatasetError` test bullet.

### Step 3 — Resource-hygiene note (V-006)
- **Files:** `02-index-store.md` (§2.2)
- **Action:** Close `conn` on the `IndexUnavailableError` path in `_open_index`.

## Fix Progress

- Step 1: [APPLIED] 2026-06-20 — V-001 (02 §6.1 `_open_index_or_rebuild` now re-raises `IndexUnavailableError` before the corruption branch, with a subclass-ordering note), V-002 (03 §2 docstring + inline comment rewritten to "delete DB + reopen once; `_refresh_index` repopulates" — no more `_rebuild_index` on the open path; cite §6.1), V-003 (02 §9 "Consumed by" now says `cmd_recall` calls `_open_index_or_rebuild`).
- Step 2: [APPLIED] 2026-06-20 — V-004 (03 §4 heading `§3.9` → `§8`, the in-doc malformed/empty handling section), V-005 (06 §6 adds an explicit three-mode `EvalDatasetError` test paragraph + §9 checklist bullet).
- Step 3: [APPLIED] 2026-06-20 — V-006 (02 §2.2 `_open_index` closes `conn` on the `IndexUnavailableError` path before re-raising).
- Post-fix checks: handler ordering correct (`IndexUnavailableError` caught before `IndexError_` in both `_open_index` and `_open_index_or_rebuild`); no `_rebuild_index` on any open path; no bare `_open_index` for `cmd_recall`; no remaining bare `§3.9`; `EvalDatasetError` test present; traceability validator `valid: true` (0 uncovered, 0 orphaned).
