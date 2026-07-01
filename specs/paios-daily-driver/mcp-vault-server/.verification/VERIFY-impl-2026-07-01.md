# Verification Findings — mcp-vault-server (impl mode, re-verification)

- **Feature:** mcp-vault-server (epic: paios-daily-driver)
- **Mode:** impl (re-verification after the prior blocking bug was fixed)
- **Date:** 2026-07-01
- **Verified by:** forge-verify (4 parallel forge-verifier instances: requirement-coverage, integration, testing, code-quality)
- **Artifacts:** `tools/mcp_vault_server.py`, `tools/test_mcp_vault_server.py`, `tools/memory.py`, `tools/semantic.py`, `tools/requirements-mcp.txt`, `tools/mcp_descriptors.lock`, `.github/workflows/ci.yml`, `forge.config.json`, specs `specs/paios-daily-driver/mcp-vault-server/*`
- **Supersedes:** `VERIFY-impl-2026-06-30.md` (prior pass, 9 findings)
- **Test baseline at verify time:** `python3 -m unittest tools.test_mcp_vault_server` → **55 pass, 4 skipped** (MCP SDK not installed)
- **Traceability validator:** 22 requirements, **0 uncovered, 0 orphaned references**
- **Lint baseline:** `ruff check tools/mcp_vault_server.py` → **3 errors**; siblings `tools/memory.py` / `tools/semantic.py` → clean

## Summary

**The prior blocking bug (V-001, `filter_hits_to_scope` dropping every real hit) is CONFIRMED RESOLVED** — the filter now strips the vault-root prefix derived from `vault_root().name` (honoring `PAIOS_REPO_ROOT`), the test fixtures emit realistic `knowledge/`-prefixed paths, and the suite empirically exercises the drop branch (the run emits real `dropped … from folder(s) ['sources']` warnings). Requirement coverage is intact across every REQ/SC assigned to the recall tool, status tool, and observability.

Re-verification surfaced **13 findings: 2 error, 2 gap, 9 improvement.** The two errors are **new** — introduced/left by the module never having been linted to sibling standard (the fix landed without a ruff pass): unused imports (F401) and an undefined-name type annotation (F821). Two prior findings remain open unchanged (filter-then-slice ordering, protocol-lane never executing), one prior finding exposed a **new** integration-test gap (no end-to-end scope-drop test through `handle_recall`), and the rest are maintainability/consistency cleanups. Prior V-009 is resolved in code (only a stale docstring remains).

Executed impl-mode checks across 4 dimensions (~38 checks total). Results: **2 error, 2 gap, 9 improvement.**

---

## Findings

### V-001 — Unused imports fail `ruff` (F401); module is out of sibling house style
- **Severity:** error  **Status:** NEW this pass
- **Location:** `tools/mcp_vault_server.py:16` (`typing.Literal`), `:23` (`memory.Origin`)
- **What's wrong:** `ruff check` reports F401 for `Literal` and `Origin` — both imported, neither used. Sibling modules `tools/memory.py` and `tools/semantic.py` pass ruff with zero errors, so this module diverges from house style. Confirmed empirically (`ruff check tools/mcp_vault_server.py` → 3 errors; siblings clean).
- **Suggested fix:** Remove `Literal` from the `from typing import ...` line (leave `Any, TypedDict`) and remove `Origin` from the `from memory import (...)` block. `ruff check --fix tools/mcp_vault_server.py` handles both.
- **References:** `tools/memory.py`, `tools/semantic.py` (clean ruff baseline).
- **Checklist:** code-quality/conventions (lint parity with siblings).

### V-002 — `_derive_fresh` annotation references undefined name `memory` (F821)
- **Severity:** error  **Status:** NEW this pass
- **Location:** `tools/mcp_vault_server.py:469` — `def _derive_fresh(stats: "memory.IndexStats | None") -> bool:`
- **What's wrong:** `ruff` reports F821 "Undefined name `memory`". The module does `from memory import (...)` but never `import memory`, and never imports `IndexStats`. The annotation is a string literal so it is not evaluated at runtime (the function works today), but the name is genuinely undefined: `typing.get_type_hints()` / any type-checker resolution fails, and it is factually wrong. Compounded by V-010 (no `from __future__ import annotations`, unlike siblings).
- **Suggested fix:** Add `IndexStats` to the `from memory import (...)` block and change the annotation to `"IndexStats | None"` (matches the existing `RecallResult` import style), OR add a plain `import memory`. First option is more consistent.
- **References:** `tools/memory.py` (`IndexStats` definition); `mcp_vault_server.py:493-495` (index_status usage).
- **Checklist:** code-quality/conventions (correctness of type references).

### V-003 — Protocol-lane tests (SC-1/SC-2/SC-3 + real `serve()` wiring) never execute, in CI or locally
- **Severity:** gap  **Status:** OPEN (prior V-002, unchanged)
- **Location:** `tools/test_mcp_vault_server.py:677-735` (`ProtocolRecallParityTest`, `ProtocolSecretFloorTest`, `ProtocolDegradedTest`, all `@skipUnless(MCP_AVAILABLE, ...)`); `_in_process_server()` helper (`:601`); `.github/workflows/ci.yml:31-32`.
- **What's wrong:** `mcp==1.9.4` (`tools/requirements-mcp.txt`) is intentionally not installed in the default env, so these 4 tests skip locally. CI (`ci.yml:32`) runs only `python3 -m unittest discover` and never installs `requirements-mcp.txt`, so `MCP_AVAILABLE` is `False` in **every** automated context too. Result: SC-1 (CLI/MCP parity), SC-2 (secret floor at the protocol boundary), SC-3 (degraded over MCP), tool registration, the pinned envelope over the wire, and the `serve()`/FastMCP `add_tool` wiring are **never executed by any gate**. `HandlerIsolationTest` wraps dummy bodies, never the real `handle_recall`/`handle_status`, so the production registration path has zero default-lane coverage. This is the lane that would have caught the original V-001.
- **Suggested fix:** Add a CI job / matrix leg to `ci.yml` that runs `pip install -r tools/requirements-mcp.txt` then re-runs the suite, so the protocol lane executes at least once per PR (the design's own stated contract, 05 §2/§6.2). Alternatively, if a full SDK install in CI is undesirable, add a core-lane smoke test that exercises `serve()`'s registration branch with a stubbed `FastMCP` to cover the `isolated_handler(handle_recall)` wiring. **Requires user decision** on CI-leg vs. stubbed-smoke approach.
- **References:** `05-testing-strategy.md` §2, §6.2; `requirements-mcp.txt`; `mcp_vault_server.py:510-533`.
- **Checklist:** testing/skipped-but-required.

### V-004 — No end-to-end scope-drop test through `handle_recall`
- **Severity:** gap  **Status:** NEW this pass (exposed by the V-001 fix)
- **Location:** `tools/test_mcp_vault_server.py` — core-lane recall tests (`LimitSliceTest`, `DegradedFlagTest`, `AuditMarkerTest` all inject only in-scope hits); `mcp_vault_server.py:455`.
- **What's wrong:** `filter_hits_to_scope` is tested only in isolation (`PathRecheckTest`). No core-lane test injects an **off-scope** hit via `_inject_fake_recall` and calls `handle_recall` to confirm the defense-in-depth drop fires in the full pipeline (validate → recall → slice → re-check → envelope → audit). This is exactly the integration the original V-001 bug lived in: the filter was broken *and* the fixtures were unrealistic, so nothing caught it. An end-to-end assertion would be the regression guard that certifies V-001 stays fixed.
- **Suggested fix:** Add `class HandleRecallScopeDropTest`: `_inject_fake_recall(self, results=[_fake_hit("notes/ok.md"), _fake_hit("sources/leak.md")], semantic_used=True)`, then `env = mvs.handle_recall(query="q")`; assert `"knowledge/sources/leak.md" not in [h["path"] for h in env["results"]]`, `env["count"] == 1`, and (via `_spy_audit`) `spy.last["hits"] == 1`. Add a second case pairing `limit` with an off-scope hit to pin the slice-vs-filter ordering (see V-005).
- **References:** `mcp_vault_server.py:452-461`; `04-security-boundary.md` §4/§6; `05-testing-strategy.md` §3.1.
- **Checklist:** testing/regression-coverage-for-fixed-bug.

### V-005 — Limit slice runs before the path re-check, so a real drop under-serves
- **Severity:** improvement  **Status:** OPEN (prior V-003, unchanged — NOT fixed by the V-001 patch)
- **Location:** `tools/mcp_vault_server.py:452-455` — `served = results[:limit]` (`:453`) then `served = filter_hits_to_scope(served, scope_tuple)` (`:455`).
- **What's wrong:** `04-security-boundary.md` §4 (lines 264-266) states the re-check runs "AFTER recall_with_meta returns and **BEFORE the limit slice**." The implementation does the reverse: slice first, then filter. Now that V-001 is fixed and the filter genuinely drops out-of-scope hits, a legitimate drop makes `count` fall below `limit` even when additional in-scope hits existed just past the slice boundary — the server silently under-serves instead of back-filling. In the normal case the re-check never fires, so behavior is identical today; the code contradicts the seam's documented contract.
- **Suggested fix:** Filter the full result set, then slice: `filtered = filter_hits_to_scope(results, scope_tuple); served = filtered[:limit] if limit else filtered`. The `_audit`/`count` calls already operate on the final `served`. Align the `§4`/`§6` inline comments with spec 04 §4.
- **References:** `04-security-boundary.md` §4 (lines 264-266); `mcp_vault_server.py:452-455`.
- **Checklist:** code-quality/pipeline-ordering-vs-seam-contract.

### V-006 — Pinned recall `inputSchema` is not actually advertised to MCP clients
- **Severity:** improvement  **Status:** OPEN (prior V-005, unchanged) — **requires user decision**
- **Location:** `tools/mcp_vault_server.py:527-536` (`serve()` → `server.add_tool(isolated_handler(handle_recall), name=..., description=...)`); pinned schema built `:117-148`, hashed `:179-190`.
- **What's wrong:** `add_tool` receives only `name` and `description`; it never receives `build_recall_descriptor()["inputSchema"]`. FastMCP derives the advertised wire schema by introspecting the `handle_recall` signature, so the constraints the pin hashes (`additionalProperties:false`, `scope.items.type:string`, `limit.minimum:1`, per-field descriptions) are NOT what clients see. The drift guard protects bytes never handed to the SDK: a descriptor edit re-pins the `.lock` without changing the served contract, and the served contract can change via a handler-signature edit without tripping the pin. Not a crash (`functools.wraps` lets `inspect.signature` recover the signature through `isolated_handler`), but the pinned input contract is unenforced at the boundary.
- **Suggested fix:** Pick one and record it: (a) register via the lower-level `Tool`/`list_tools` API passing `build_recall_descriptor()["inputSchema"]` so pinned bytes are served bytes; (b) fold a startup assertion into `assert_descriptors_pinned()` that FastMCP's derived schema equals the pinned `inputSchema`; or (c) document in `01-architecture-layout.md` §5 / `04 §2` that the pin governs name+description only and the input schema is SDK-derived by design. **(b) is the lightest guard that actually closes the gap.**
- **References:** `04-security-boundary.md` §2; `tech-spec.md` §3.4; `mcp_vault_server.py:190,527-536`.
- **Checklist:** integration/SDK-usage-vs-pinned-contract.

### V-007 — Redundant mid-file re-import at line 214-217
- **Severity:** improvement  **Status:** OPEN (prior V-006, unchanged)
- **Location:** `tools/mcp_vault_server.py:214-217` — `from memory import IndexError_, IndexUnavailableError  # noqa: E402,F811`.
- **What's wrong:** `memory` is a leaf module fully imported at `:19-29`; there is no circular-import forcing a late import (`memory` does not import `mcp_vault_server`). This line re-imports `IndexUnavailableError` (already at `:22`, hence `F811`) and newly imports `IndexError_`; the mid-file placement forces the `E402` suppression too. Dead ceremony that reads as load-bearing; inconsistent with sibling single-import-block style.
- **Suggested fix:** Delete `:214-217`; add `IndexError_` to the top `from memory import (...)` block. Both `noqa`s disappear. Verify with `python3 -m py_compile tools/mcp_vault_server.py`.
- **References:** `mcp_vault_server.py:19-29`; `tools/memory.py:214/221`.
- **Checklist:** code-quality/conventions.

### V-008 — `isolated_handler` lost its typed `_F` TypeVar signature
- **Severity:** improvement  **Status:** OPEN (prior V-007, unchanged)
- **Location:** `tools/mcp_vault_server.py:337` — `def isolated_handler(fn):`
- **What's wrong:** Spec 04 §7 defines `_F = TypeVar("_F", bound="Callable[..., dict[str, Any]]")` with `def isolated_handler(fn: _F) -> _F:`, preserving the wrapped handler's type. The implementation drops the TypeVar and annotations, so `handle_recall`/`handle_status` lose their return types when wrapped in `serve()`. It is the one unannotated public function in an otherwise fully-annotated module.
- **Suggested fix:** Add `Callable, TypeVar` to the `typing` import, declare `_F` above `isolated_handler`, change the signature to `def isolated_handler(fn: _F) -> _F:`, and `return wrapper  # type: ignore[return-value]` (spec 04 §7 line 431).
- **References:** `04-security-boundary.md` §7 (lines 363-431).
- **Checklist:** code-quality/type-annotations.

### V-009 — `AuditMarkerTest.test_audit_does_not_receive_raw_query` asserts nothing about the raw query
- **Severity:** improvement  **Status:** OPEN (prior V-008, unchanged) — minor decision
- **Location:** `tools/test_mcp_vault_server.py:471-477`.
- **What's wrong:** The name claims to verify the raw query is not received by `_audit`, but the body only asserts `spy.last["op"] == "mcp-recall"`. The spy (`_spy_audit`, `:95-97`) records only `op`/`hits`/`scope` and discards the `query` arg, so the test literally cannot make any claim about the query. Duplicates `test_recall_calls_audit_with_mcp_recall_op` (`:455`) and adds no coverage; would pass even if the server leaked the plaintext query. (Plaintext-vs-hash handling is `memory._audit`'s responsibility, covered elsewhere.)
- **Suggested fix:** Either (a) rename to reflect what it checks (e.g. `test_recall_audit_op_marker_on_secret_looking_query`) and drop the false pretense, or (b) extend `_spy_audit` to capture `query` and assert the forwarded value, documenting that hashing is `memory.py`'s covered responsibility. Option (a) is lower-risk.
- **References:** `05-testing-strategy.md` §3.1, §5.3.
- **Checklist:** testing/assertion-meaningfulness.

### V-010 — Module omits `from __future__ import annotations` used by both siblings
- **Severity:** improvement  **Status:** NEW this pass
- **Location:** `tools/mcp_vault_server.py:11-16` (import header).
- **What's wrong:** Both `tools/memory.py:13` and `tools/semantic.py:13` open with `from __future__ import annotations`; this module does not, and instead hand-quotes annotations as string literals throughout (`"list[str] | None"`, `"dict[str, Any]"`, `"memory.IndexStats | None"`). This is the direct enabler of the V-002 F821 and a consistency deviation from the two modules it mirrors.
- **Suggested fix:** Add `from __future__ import annotations` as the first import, then optionally drop the now-unnecessary quotes on internal annotations.
- **References:** `tools/memory.py:13`, `tools/semantic.py:13`.
- **Checklist:** code-quality/conventions.

### V-011 — CI type-check step is stale; does not type-check the feature's files
- **Severity:** improvement  **Status:** NEW this pass
- **Location:** `.github/workflows/ci.yml:27` vs `forge.config.json:6`.
- **What's wrong:** `forge.config.json` `typeCheckCommand` correctly lists `tools/mcp_vault_server.py tools/test_mcp_vault_server.py` (satisfying 05 §7). But CI's type-check step (`ci.yml:27`) hardcodes only `tools/memory.py tools/test_memory.py tools/test_recall.py` — it has drifted and does **not** compile the vault-server files. So the 05 §7 requirement ("typeCheckCommand passes with the SDK absent") is enforced locally but not in CI. `py_compile` on these files does pass, so this is drift, not a broken build.
- **Suggested fix:** Replace `ci.yml:27`'s hardcoded file list with the `forge.config.json` `typeCheckCommand` verbatim (or reference it), keeping the single source of truth in `forge.config.json`.
- **References:** `forge.config.json:6`; `05-testing-strategy.md` §7.
- **Checklist:** testing/forge-config-command-sync.

### V-012 — Stale `_audit` op-enum docstring in memory.py (prior V-009 resolved in code)
- **Severity:** improvement  **Status:** code RESOLVED; docstring stale (prior V-009)
- **Location:** `tools/memory.py:459-468` (`AuditRecord`), `:1608-1626` (`_audit` docstring/`Args`).
- **What's wrong:** Confirmed `_audit`/`AuditRecord` do NOT enforce an op enum — `op` is a plain `str` stored verbatim, so `"mcp-recall"` is written without rejection and REQ-OBS-01/SC-5 are fully satisfied. However the docstrings still assert `op` is "one of `recall` | `index` | `eval`" (`:468`, `:1611`, `:1622-1623`), which no longer enumerates the now-valid `"mcp-recall"` marker. Comment staleness, not a behavior gap — and a forward-compat trap if someone later tightens `op` to a `Literal` based on the docstring.
- **Suggested fix:** Update the two docstrings to read `"recall" | "index" | "eval" | "mcp-recall"` (or "…plus MCP-source markers such as `mcp-recall`"). No code change to `_audit` is required or desirable — the free-form `str` is what makes the marker work. (Owner: whoever owns the audit contract.)
- **References:** `02-recall-tool.md` §8; `mcp_vault_server.py:461`.
- **Checklist:** requirement-coverage (REQ-OBS-01), cross-file.

### V-013 — Whitespace-only filter value is not normalized before the "at least one present" check
- **Severity:** improvement  **Status:** OPEN (prior V-004) — spec-faithful; untested edge
- **Location:** `tools/mcp_vault_server.py:388` (`has_filter = any(v for v in (tag, type, status))`), vs `02-recall-tool.md` §2.1.
- **What's wrong:** The code matches spec §2.1 (only `query` is `.strip()`-normalized; `tag`/`type`/`status` pass through verbatim), so this is NOT a spec↔code divergence. But a whitespace-only filter such as `tag="   "` is truthy, so `handle_recall(tag="   ")` passes REQ-ERR-01 validation and forwards `"   "` downstream rather than being treated as absent. No crash and no leak — the recall layer just won't match — so REQ-ERR-01's structured-error guarantee still holds for genuinely empty input. No test asserts behavior for a whitespace-only filter value.
- **Suggested fix:** Either (a) leave as-is (matches spec intent — filters are opaque match tokens) and tighten the §2.1 docstring so "after normalization" clearly scopes to `query` only; or (b) normalize filter fields like `query` (`v.strip() or None`) before the `has_filter` check and add `test_whitespace_only_filter_is_treated_as_absent`. Recommend (a) unless stricter input hygiene is wanted.
- **References:** `02-recall-tool.md` §2.1; `00-core-definitions.md` §7 (REQ-ERR-01).
- **Checklist:** requirement-coverage (REQ-TOOL-02, REQ-ERR-01).

---

## Fix Execution Plan

Ordered to avoid conflicts (independent mechanical cleanups grouped by file; user-decision items flagged).

1. **Clean imports and type references (V-001, V-002, V-007, V-010) — one pass over the `mcp_vault_server.py` import header.** Add `from __future__ import annotations` as the first import. Remove `Literal` (typing) and `Origin` (memory). Add `IndexError_` and `IndexStats` to the `from memory import (...)` block; delete the mid-file re-import at `:214-217`. Change `_derive_fresh`'s annotation (`:469`) to `IndexStats | None`. Verify: `ruff check tools/mcp_vault_server.py` → clean.
2. **Restore typed `isolated_handler` (V-008).** Add `Callable, TypeVar` to the typing import (from step 1); declare `_F`; set `def isolated_handler(fn: _F) -> _F:`; `return wrapper  # type: ignore[return-value]`.
3. **Reorder filter-then-slice (V-005).** In `handle_recall` (`:452-455`) run `filter_hits_to_scope(results, scope_tuple)` first, then `[:limit]`. Align the `§4`/`§6` comments with spec 04 §4.
4. **Add end-to-end scope-drop regression test (V-004).** `HandleRecallScopeDropTest` feeding a mixed in-scope/off-scope set through `handle_recall`; assert the off-scope hit is dropped, `count`/audit reflect the post-filter total, plus a `limit`+off-scope case to pin step-3's ordering.
5. **Decide + apply protocol-lane execution (V-003).** Add a CI leg that installs `requirements-mcp.txt` and runs the suite, or a stubbed-`FastMCP` core-lane smoke test. **Requires user decision.**
6. **Decide + apply pinned-inputSchema enforcement (V-006).** Choose (a) serve pinned schema via lower-level API, (b) startup assert-equal, or (c) document the pin's scope. **Requires user decision** (design choice); (b) recommended.
7. **Fix the misleading audit test (V-009).** Rename (option a) or add a real assertion (option b). Minor decision.
8. **Sync CI type-check with forge.config.json (V-011).** Update `ci.yml:27` to match the `typeCheckCommand`.
9. **Docstring/edge cleanups (V-012, V-013).** Add `"mcp-recall"` to memory.py's audit-op docstrings; tighten the §2.1 "after normalization" wording (or normalize filter fields + add a test).

**Verification after fixes:** `ruff check tools/mcp_vault_server.py` (clean), `python3 -m py_compile tools/mcp_vault_server.py tools/test_mcp_vault_server.py`, and `python3 -m unittest tools.test_mcp_vault_server` (expect ≥55 pass / 4 skipped baseline held; +new tests). Ideally also run once with `pip install -r tools/requirements-mcp.txt` to execute the protocol lane.

**Findings needing user decisions before fixing:** V-003 (CI-leg vs. stubbed-smoke), V-006 (pin-enforcement design choice), V-009 (rename vs. real assertion — minor).

## Outcomes — all 13 applied 2026-07-01

Verified: `ruff check tools/mcp_vault_server.py tools/memory.py tools/semantic.py` → clean; `py_compile` OK; `python3 -m unittest discover -s tools` → **226 pass, 5 skipped** (+4 new default-lane tests executed, +1 protocol-lane test gated).

- **V-001** ✅ FIXED — removed unused `Literal`/`Origin`; ruff clean, at sibling parity.
- **V-002** ✅ FIXED — `_derive_fresh` annotation now `"IndexStats | None"`; `IndexStats` imported at top; F821 gone.
- **V-003** ✅ FIXED (Both) — added default-lane `ServeWiringSmokeTest` (stubbed FastMCP drives real `serve()` registration + isolation + V-006 assertion, no SDK) **and** a `mcp-protocol-lane` CI job that installs `requirements-mcp.txt` so SC-1/2/3 execute per PR.
- **V-004** ✅ FIXED — added `HandleRecallScopeDropTest` (end-to-end off-scope drop through `handle_recall` + slice/filter-ordering case).
- **V-005** ✅ FIXED — `handle_recall` now filters the full result set, then slices (04 §4 order); comments aligned.
- **V-006** ✅ FIXED (startup assert-equal) — `assert_recall_input_schema_pinned()` compares the FastMCP-derived schema's structural core to the pinned `inputSchema` in `serve()`, fail-closed on mismatch. **CAVEAT:** tolerant of an unreadable derived schema (warns, does not crash) because the exact SDK shape cannot be verified in an SDK-absent env; `ProtocolSchemaPinTest` (CI protocol leg) validates the normalization against `mcp==1.9.4`. Tune `_schema_structural_core` if that CI test fails before trusting the startup guard.
- **V-007** ✅ FIXED — mid-file re-import removed; `IndexError_` folded into the top block; both `noqa`s gone.
- **V-008** ✅ FIXED — `isolated_handler(fn: _F) -> _F` with `_F` TypeVar restored (spec 04 §7).
- **V-009** ✅ FIXED (rename) — `test_audit_op_marker_on_secret_looking_query`, comment states what it verifies and what it does not.
- **V-010** ✅ FIXED — `from __future__ import annotations` added (sibling parity); enables the V-002 lazy annotation.
- **V-011** ✅ FIXED — `ci.yml` type-check step now includes `tools/mcp_vault_server.py tools/test_mcp_vault_server.py` (matches `forge.config.json`).
- **V-012** ✅ FIXED — `AuditRecord`/`_audit` docstrings now enumerate `"mcp-recall"` and note `op` is free-form/unenforced.
- **V-013** ✅ FIXED (docs) — `_validate_recall_input` docstring clarifies "after normalization" scopes to `query` only; no behavior change.

## Decisions (recorded 2026-07-01)

- **V-003 → BOTH.** Add a stubbed-`FastMCP` smoke test in the default lane (always-on coverage of the `serve()` / `isolated_handler(handle_recall)` registration wiring, no SDK) **and** a CI leg that installs `tools/requirements-mcp.txt` and runs the suite so the real protocol lane (SC-1/2/3) executes per PR.
- **V-006 → STARTUP ASSERT-EQUAL.** Fold an assertion into the `serve()` startup path that FastMCP's derived `vault_recall` input schema matches the pinned `build_recall_descriptor()["inputSchema"]`; fail startup on mismatch. NOTE: the exact normalization (FastMCP emits `title`/omits descriptions vs. the hand-authored pinned schema) must be validated against `mcp==1.9.4` in the new CI leg before the assertion is relied upon — it cannot be finalized in an SDK-absent environment.
- **V-009 → rename (option a).**
- **V-013 → documentation (option a):** tighten the §2.1 "after normalization" wording; no behavior change.
