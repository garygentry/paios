# Verification Findings — mcp-vault-server (specs)

- **Feature:** mcp-vault-server (epic `paios-daily-driver`)
- **Mode:** specs
- **Date:** 2026-06-26
- **Pipeline stage:** forge-3-specs complete → forge-verify-specs
- **Artifacts verified:** PRD.md, tech-spec.md, 00-core-definitions.md, 01-architecture-layout.md,
  02-recall-tool.md, 03-status-tool.md, 04-security-boundary.md, 05-testing-strategy.md, TRACEABILITY.md
  — validated against real source `tools/memory.py`, `tools/semantic.py`, `forge.config.json`,
  `tools/test_semantic.py`, `tools/test_memory.py`.
- **Dispatch:** 5 parallel `forge-verifier` instances (types/contracts, architecture/layout,
  cross-reference/traceability, testing-strategy, integration) + the deterministic
  `validate-traceability.py` validator.

## Check Summary

- Deterministic traceability validator: **PASS** — 22/22 requirements covered, 0 orphaned references, `valid: true`.
- Agent checks executed: **54** across the 5 dimensions — 44 pass, 9 fail, 1 n/a (pre-dedup; 9 fails collapse to 9 unique findings below after merging 3 cross-dimension overlaps).
- Dimensions: types/contracts (3 findings), architecture/layout (**clean, 0**), cross-reference (4), testing (4), integration (1). Overlaps deduped: the `04 §5`→`§7` reference, the `handle_recall` signature, and the missing test helpers were each flagged by two dimensions.

## Severity Tally

- **error:** 1 (V-004)
- **gap:** 4 (V-001, V-002, V-006, V-009)
- **inconsistency:** 2 (V-003, V-005)
- **improvement:** 2 (V-007, V-008)

---

## Findings

### V-001: `IndexUnavailableError` used by consumers but absent from the canonical import seam in 00 §1
- **Severity:** gap
- **Location:** `00-core-definitions.md` §1 (import block, ~lines 54–61)
- **What's wrong:** The `from memory import (...)` block in 00 §1 is the canonical module import seam, but it omits `IndexUnavailableError`. `02-recall-tool.md` (§6, ~line 327) says the error types are "imported from `memory.py` alongside the symbols in `00` §1" — yet they are not there; 02 §6 and 04 §7 import them separately. A zero-context implementer following 00 §1 verbatim would not import the error types, contradicting 02's cross-reference. (`IndexUnavailableError`@memory.py:221 and `IndexError_`@memory.py:214 both exist.)
- **Suggested fix:** Add `IndexUnavailableError` to the 00 §1 `from memory import (...)` block, with a comment that `IndexError_` is import-guarded separately (04 §7). Either add `IndexError_` there too, or change 02 §6's wording to point at 04 §7 as the authoritative import site.
- **References:** 02-recall-tool.md §6; 04-security-boundary.md §7; memory.py:214, 221.
- **Checklist:** CHECK-S01.

### V-002: `Origin` type annotated in 00 §2 `RecallResult` but never imported / listed
- **Severity:** gap
- **Location:** `00-core-definitions.md` §2 (`RecallResult`, `origin: Origin`)
- **What's wrong:** 00 §2 reproduces the `RecallResult` TypedDict with `origin: Origin`, but `Origin` is not in the §1 import block nor the §2 "Other consumed symbols" table, leaving the name unresolved in the spec's own namespace. Source fact: `Origin = Literal["lexical","semantic","both"]` is defined in **memory.py:373** (not semantic.py); the value triple in the spec comment is correct.
- **Suggested fix:** In 00 §2, add a note that `Origin` is `memory.Origin` (`Literal["lexical","semantic","both"]`, memory.py:373) re-exported transitively with `RecallResult`, and add it to the consumed-symbols table — or inline the annotation as `origin: Literal["lexical","semantic","both"]`.
- **References:** memory.py:373; 00-core-definitions.md §1, §2.
- **Checklist:** CHECK-S01, CHECK-S09.

### V-003: `IndexError_` import-guard fallback and TRACEABILITY "confirm at impl" note are stale
- **Severity:** inconsistency
- **Location:** `04-security-boundary.md` §7 (the `try/except ImportError` guard); `TRACEABILITY.md` (Notes, `IndexError_ export` open item)
- **What's wrong:** 04 §7 wraps `from memory import IndexError_` in a guard commented "name may not be exported," with a fallback `IndexError_ = IndexUnavailableError`; TRACEABILITY lists confirming the export as an open item. But `IndexError_` is a real top-level export (memory.py:214) and `IndexUnavailableError` subclasses it (memory.py:221). The doubt is resolved and the fallback branch is dead (and would silently narrow the caught set if it ever fired).
- **Suggested fix:** Reword the 04 §7 comment to "defensive only — confirmed exported as of memory.py:214 (base of `IndexUnavailableError`@221)"; mark the TRACEABILITY `IndexError_ export` open item resolved. Optionally simplify `except (IndexUnavailableError, IndexError_)` to `except IndexError_` since the subclass relationship makes it sufficient (keeping both is harmless).
- **References:** memory.py:214, 221; 02-recall-tool.md `except` tuples.
- **Checklist:** CHECK-S08.

### V-004: Handler-isolation wrapper consistently cited as `04 §5` but it lives in `04 §7`
- **Severity:** error
- **Location:** `00-core-definitions.md` (~line 261); `01-architecture-layout.md` (~lines 204, 213); `02-recall-tool.md` (~lines 73, 300, 310, 335, 396); `03-status-tool.md` (~lines 11, 20, 44, 52, 72, 202, 241, 266); `05-testing-strategy.md` (~lines 138, 353, 362, 367, 386, 388)
- **What's wrong:** `isolated_handler` is defined in **04 §7** ("Shared handler-isolation wrapper"). Every cross-reference in the other five docs points at **04 §5**, which is "Secret-tier floor rationale." ~20 broken section references; only TRACEABILITY.md cites §7 correctly. Likely a renumber (the wrapper moved to §7) that updated only TRACEABILITY. A fresh agent following any `04 §5` pointer lands on the wrong section.
- **Suggested fix:** Replace every reference to the handler-isolation wrapper that reads `04 §5` / `04-security-boundary.md §5` with `04 §7`, across 00, 01, 02, 03, 05. **Do NOT** touch 02's correct `04 §3` (scope guard) and `04 §4` (path re-check) refs, nor the genuine `00 §5` / `02 §5` envelope refs. In 03 §line-20 the cell `5 (refs 04 §5)` → `5 (refs 04 §7)`.
- **References:** 04-security-boundary.md §5 vs §7 headers; TRACEABILITY.md (correct exemplar); tech-spec §8 (correctly §7).
- **Checklist:** CHECK-S (cross-reference accuracy).

### V-005: `handle_recall` calling convention inconsistent — keyword-only (02/04) vs single positional dict (05)
- **Severity:** inconsistency
- **Location:** `02-recall-tool.md` §2 (~lines 60–83) and §10 (~line 335); `04-security-boundary.md` §7 (wrapper examples + `vault_recall(**kwargs)` registration); `05-testing-strategy.md` §3.1 (all recall tests) and §3.0 narrative (~line 135)
- **What's wrong:** 02 defines `def handle_recall(*, query=None, tag=None, type=None, status=None, scope=None, limit=None) -> RecallEnvelope` (keyword-only) and invokes `handle_recall(**args)`; 04 §7 registers `vault_recall(**kwargs)`. But every core-lane test in 05 calls it as `mvs.handle_recall({"query": "q", "limit": 3})` — a single positional dict — which raises `TypeError` against 02's signature. The 05 line-135 narrative also codifies the wrong contract (`handle_recall(args) -> RecallEnvelope`). The `@isolated_handler` test bodies (`def _boom(args)`) and the `_inject_fake_recall` stub compound it. An implementer cannot satisfy both docs.
- **Suggested fix (needs the user decision below):** **Recommended — kwargs everywhere** (matches FastMCP unmarshalling `inputSchema` into kwargs): keep 02's keyword-only signature; change 05's calls to `mvs.handle_recall(query="q", limit=3)` etc., make `@isolated_handler` bodies `def _boom(**kwargs)`, and fix the line-135 narrative to `mvs.handle_recall(**args) -> RecallEnvelope`. **Alternative — args-dict seam:** change 02 §2/§10 and 04 §7 to `def handle_recall(args: RecallToolInput)` and have `vault_recall(**kwargs)` forward `handle_recall(kwargs)`; leave 05 as-is. `handle_status()` (no args) is already consistent.
- **References:** 02 §2/§10; 04 §7; 05 §3.1/§3.0.
- **Checklist:** CHECK-S (function-signature consistency).

### V-006: Test-target helpers `_recompute_descriptor_hash`, `_is_error_result`, `_error_code` referenced but defined nowhere
- **Severity:** gap
- **Location:** `05-testing-strategy.md` §3.1 (`DescriptorPinTest` → `mvs._recompute_descriptor_hash()`; `HandlerIsolationTest` → `mvs._is_error_result(result)`, `mvs._error_code(result)`); owning sections `00-core-definitions.md` §8 and `04-security-boundary.md` §7
- **What's wrong:** Three helpers the core-lane tests call have no contract in any owning spec. 04 §7 defines only `_error_result(code, message) -> dict` (the constructor) — no inspectors `_is_error_result` / `_error_code` for reading a structured error result back. 00 §8 defines `DESCRIPTOR_HASH` as a computed constant but no re-hash helper `_recompute_descriptor_hash`. 05 hand-waves these as belonging to "04 §5/§2." A fresh implementer has no signature for these names.
- **Suggested fix:** In 04 §7, define `_is_error_result(result) -> bool` and `_error_code(result) -> str` alongside `_error_result` (note they share the same OQ-T3 / SDK-dependent error-result shape — the read side of the same contract). In 00 §8 (or 04 §2), define `_recompute_descriptor_hash() -> str` as the pure re-hash of the live descriptors (or change the 05 test to recompute inline via `mvs._canonical_descriptor_bytes()` / `DESCRIPTOR_HASH`). Update 05's citations to the corrected sections (folds into V-004's §5→§7 renumber).
- **References:** 04 §7 (`_error_result` only); 00 §8 (`DESCRIPTOR_HASH`, `_canonical_descriptor_bytes`); 05 §3.1.
- **Checklist:** CHECK-S (test target defined in an owning spec), CHECK-S (no orphaned references).

### V-007: `01` Requirement-Coverage over-claims REQ-TOOL-01 against the seam section
- **Severity:** improvement
- **Location:** `01-architecture-layout.md` Requirement Coverage table (~line 20: `REQ-TOOL-01 / REQ-TOOL-04 | … | 3`)
- **What's wrong:** 01 §3 (the `recall_with_meta` seam) genuinely addresses REQ-TOOL-04 (exposes `semantic_used`) but **not** REQ-TOOL-01 ("expose exactly one recall tool wrapping recall"), which is owned by 00 §3 / 02. The row is a token attribution; TRACEABILITY.md correctly assigns REQ-TOOL-01 primary to 02 §2–3.
- **Suggested fix:** Drop REQ-TOOL-01 from that 01 row (keep REQ-TOOL-04), or relabel to "Recall tool reads `semantic_used` via the seam" with a note that REQ-TOOL-01 is owned by 00 §3 / 02.
- **References:** 01 §3; 00 §3; 02 §2–3; TRACEABILITY.md REQ-TOOL-01 row.
- **Checklist:** CHECK-S (coverage-table entries are real, not token mentions).

### V-008: `WrapperOverheadTest` direct path omits `scope=`, an argument-shape asymmetry vs the wrapper path
- **Severity:** improvement
- **Location:** `05-testing-strategy.md` §3.1 `WrapperOverheadTest` (~lines 418–421)
- **What's wrong:** The direct path calls `memory.recall_with_meta(args["query"], tag=args["tag"])` while the wrapper path additionally resolves `validate_scope(None)` → default scope and passes `scope=scope_tuple`. Both hit the same O(1) stub so the subtraction still isolates wrapper overhead correctly today — **not a defect** — but if the stub were later made scope-sensitive the delta would silently include a divergence. A clarity/robustness improvement.
- **Suggested fix:** Compute `scope_tuple = mvs.validate_scope(None)` once outside the loop and pass `scope=scope_tuple` to the direct `recall_with_meta` call too, so the only measured difference is the wrapper's own guard/re-check/slice/marshalling. (Apply alongside V-005's chosen call form.)
- **References:** 04 §3 `validate_scope`; 02 §3; tech-spec §3.9.
- **Checklist:** CHECK-S (wrapper-overhead methodology isolates wrapper from retrieval).

### V-009: `index_status()` read-only-without-build path relies on a `memory.py` primitive that does not exist — underspecified/infeasible as written
- **Severity:** gap
- **Location:** `01-architecture-layout.md` §3.2 (and tech-spec §2/§3.10, 03-status-tool.md §3/§3.1, which defer to it)
- **What's wrong:** The seam is specified as "opens the EXISTING index read-only and reads current IndexStats via the same read path `index --status` uses (`_read_stats`) … returns None when no index exists." But `memory.py` has **no read-only / non-creating open helper**. The only open primitives are `_open_index()`@1313 and `_open_index_or_rebuild()`@2456 — both create/rebuild: `_open_index()` does `sqlite3.connect(path)` (creates the file if absent) then `_create_schema()` with `CREATE … IF NOT EXISTS`, so "opening" an absent index **materializes an empty db on disk** (a write side effect) and `_read_stats` then returns a populated `IndexStats` rather than `None` → `index_available` would wrongly read `True`. The CLI `index --status` itself uses `_open_index_or_rebuild()`@2545, confirming there is no non-creating open to "reuse." `_read_stats`@2479 is reusable, but the read-only/None-if-absent open is **net-new** and is currently only a `...` placeholder.
- **Suggested fix:** In 01 §3.2 make the new open primitive explicit instead of implying reuse: (a) guard on `memory._index_path().exists()`@537 — return `None` when the db file is absent (this yields `index_available=False`); (b) when present, open **non-creating, read-only** via `sqlite3.connect(f"file:{path}?mode=ro", uri=True)` (NOT `_open_index()`), set `row_factory = sqlite3.Row`, call `_read_stats(conn, INDEX_SCOPE_DEFAULT)`, close. State explicitly that `_open_index()` / `_open_index_or_rebuild()` MUST NOT be used (both create/rebuild). Add a 05 test assertion: `index_status()` on a fresh tree with no db returns `None` **and does not create the db file** (filesystem check), in addition to the existing no-refresh/no-build assertions.
- **References:** memory.py:537 (`_index_path`), 1313–1351 (`_open_index` creates file+schema), 2456 (`_open_index_or_rebuild`), 2479–2499 (`_read_stats`), 2545 (CLI `--status` uses building open); 03-status-tool.md §3.1/§3.2; tech-spec §2/§3.10.
- **Checklist:** CHECK-S (integration points / import paths verified against real source / adapter correctness).

---

## Fix Execution Plan

A fresh agent can apply these in order. Steps 1–4 are mechanical; Step 5 needs one user decision (V-005 calling convention) before its dependent edits.

### User Decisions Required
- **V-005:** [RESOLVED 2026-06-26 — **kwargs everywhere**] Keep 02's keyword-only signature; 05's tests call `handle_recall(query=..., limit=...)`. Matches FastMCP `**kwargs` unmarshalling; smallest edit.

### Execution Steps

#### Step 1 — Renumber the handler-isolation wrapper references `04 §5` → `04 §7`
- **Files:** 00-core-definitions.md, 01-architecture-layout.md, 02-recall-tool.md, 03-status-tool.md, 05-testing-strategy.md
- **Addresses:** V-004 (and the citation half of V-006)
- **Action:** Replace each handler-isolation-wrapper reference reading `04 §5` / `04-security-boundary.md §5` with `§7`. Leave 02's `04 §3`/`04 §4` and all `00 §5`/`02 §5` references untouched.

#### Step 2 — Complete the 00 §1 import seam (error types + `Origin`)
- **Files:** 00-core-definitions.md (§1, §2), 02-recall-tool.md (§6)
- **Addresses:** V-001, V-002
- **Action:** Add `IndexUnavailableError` to the 00 §1 import block (note `IndexError_` is guarded in 04 §7); resolve the `Origin` annotation in 00 §2 (note/import `memory.Origin`@373 or inline the `Literal`, and add to the consumed-symbols table); reconcile 02 §6's "alongside 00 §1" wording with whatever 00 §1 now imports.

#### Step 3 — Mark `IndexError_` export confirmed
- **Files:** 04-security-boundary.md (§7), TRACEABILITY.md (Notes)
- **Addresses:** V-003
- **Action:** Reword the 04 §7 "may not be exported" comment to "confirmed exported, memory.py:214 (base of `IndexUnavailableError`@221)"; mark the TRACEABILITY `IndexError_ export` open item resolved. Optionally simplify the `except` tuple to `IndexError_`.

#### Step 4 — Define the missing test-target helpers
- **Files:** 04-security-boundary.md (§7: `_is_error_result`, `_error_code`), 00-core-definitions.md (§8: `_recompute_descriptor_hash`) or 05-testing-strategy.md (recompute inline)
- **Addresses:** V-006
- **Action:** Specify `_is_error_result(result) -> bool` and `_error_code(result) -> str` in 04 §7 (read side of the `_error_result` contract); add `_recompute_descriptor_hash() -> str` to 00 §8 or switch the 05 test to `mvs._canonical_descriptor_bytes()`/`DESCRIPTOR_HASH`. Point 05's citations at the corrected sections.

#### Step 5 — Reconcile `handle_recall` calling convention + symmetrize the overhead test
- **Files:** 05-testing-strategy.md (and 02/04 only if option (b) chosen)
- **Addresses:** V-005, V-008
- **Depends on:** the V-005 user decision.
- **Action:** Apply the chosen convention consistently across 02/04/05; fix the 05 line-135 narrative. In `WrapperOverheadTest`, pass the resolved default `scope=` to the direct `recall_with_meta` call so both measured paths take identical arguments.

#### Step 6 — Specify the non-creating read-only open in `index_status()` + strengthen its test
- **Files:** 01-architecture-layout.md (§3.2), 05-testing-strategy.md, 03-status-tool.md (Verification)
- **Addresses:** V-009
- **Action:** Replace the "reuses the read-only stats path" framing with an explicit body: `_index_path().exists()` absence guard → `None`; for the present case a non-creating `sqlite3.connect("file:...?mode=ro", uri=True)` feeding `_read_stats(conn, INDEX_SCOPE_DEFAULT)`; state `_open_index()`/`_open_index_or_rebuild()` are forbidden here. Add a test asserting no db file is created when none exists.

#### Step 7 — Tighten the `01` REQ-TOOL-01 coverage attribution
- **Files:** 01-architecture-layout.md (Requirement Coverage table)
- **Addresses:** V-007
- **Action:** Drop REQ-TOOL-01 from the §3 seam row (keep REQ-TOOL-04) or relabel to clarify the seam only supports REQ-TOOL-04.

---

### Notes
- Per `specs/CLAUDE.md`, these are pre-implementation design artifacts; every finding is an internal spec consistency/completeness issue (not spec↔code divergence), so all are in scope to fix.
- The architecture/layout dimension passed clean (11/11). The MCP-SDK verify-before-implement WARNING (OQ-T3) is correctly scoped and is **not** a finding.
- Intentionally-open items (OQ-T1..T4) are correctly carried forward and were not flagged.

## Fix Progress

- Step 1: [APPLIED] 2026-06-26 — Renumbered all handler-isolation-wrapper refs `04 §5` → `04 §7` across 00/01/02/03/05 (V-004); preserved `00 §5`/`01 §5`/`02 §5` envelope & serve refs.
- Step 2: [APPLIED] 2026-06-26 — Added `IndexUnavailableError` + `Origin` to 00 §1 import block and §2 consumed-symbols table + `Origin` note (V-001, V-002); reconciled 02 §6 import wording.
- Step 3: [APPLIED] 2026-06-26 — Reworded 04 §7 to import `IndexError_`/`IndexUnavailableError` directly (both confirmed exported, memory.py:214/221); marked TRACEABILITY `IndexError_` item resolved (V-003).
- Step 4: [APPLIED] 2026-06-26 — Defined `_is_error_result`/`_error_code` in 04 §7 and `_recompute_descriptor_hash()` in 00 §8 (V-006).
- Step 5: [APPLIED] 2026-06-26 — kwargs-everywhere: 05 tests call `handle_recall(query=...)`, isolated_handler bodies `def _x(**kwargs)`, narrative `handle_recall(**args)`; symmetrized WrapperOverheadTest direct call with `scope=scope_tuple` (V-005, V-008).
- Step 6: [APPLIED] 2026-06-26 — 01 §3.2 `index_status()` now specifies `_index_path().exists()` guard + non-creating `sqlite3.connect(...?mode=ro)` open, forbidding `_open_index*`; strengthened test note to assert no db file created (V-009).
- Step 7: [APPLIED] 2026-06-26 — 01 coverage table row split: REQ-TOOL-04 owned by the seam, REQ-TOOL-01 noted as owned by 00 §3 / 02 (V-007).
