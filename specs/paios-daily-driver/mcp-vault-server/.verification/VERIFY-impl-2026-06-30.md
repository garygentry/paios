# Verification Findings — mcp-vault-server (impl mode)

- **Feature:** mcp-vault-server (epic: paios-daily-driver)
- **Mode:** impl
- **Date:** 2026-06-30
- **Verified by:** forge-verify (4 parallel forge-verifier instances: requirement-coverage, integration, testing, code-quality)
- **Artifacts:** `tools/mcp_vault_server.py`, `tools/test_mcp_vault_server.py`, `tools/memory.py`, `tools/semantic.py`, `tools/requirements-mcp.txt`, `tools/mcp_descriptors.lock`, specs `specs/paios-daily-driver/mcp-vault-server/*`
- **Test baseline at verify time:** `python3 -m unittest tools.test_mcp_vault_server` → 55 pass, 4 skipped (MCP SDK not installed)

## Summary

Requirement coverage, integration wiring, and error-mapping are sound — every spec-assigned REQ/SC is implemented and the descriptor pin verifies live. **However, one CONFIRMED error-severity bug makes the recall tool return zero results on every real call**, hidden by unrealistic test fixtures. One gap (skipped protocol lane never executes the real server wiring) is why nothing caught it. The remaining findings are maintainability/correctness improvements.

Executed impl-mode checks across 4 dimensions (~20 checks). Results: **1 error, 1 gap, 7 improvements.**

---

## Findings

### V-001 — `filter_hits_to_scope` drops EVERY real hit (recall always returns count: 0)
- **Severity:** error  **Verdict:** CONFIRMED (reproduced empirically + independently flagged by two verifiers)  **Outcome:** ✅ FIXED 2026-06-30 — `filter_hits_to_scope` now strips the `vault_root().name` prefix before matching; `_fake_hit` test fixtures emit realistic `knowledge/`-prefixed paths; PathRecheck/LimitSlice assertions updated. Full suite green (55 pass), real-path hits kept & exempt folders dropped, verified end-to-end.
- **Location:** `tools/mcp_vault_server.py:300` (`top = hit["path"].split("/", 1)[0]`), called from `handle_recall` at `:447`.
- **What's wrong:** The defense-in-depth path re-check keeps a hit only if the **first** path segment is in `allowed_scope` (`{"inbox","notes","archive"}`). But real `RecallResult.path` is repo-relative and rooted at the vault dir `knowledge/` — documented at `memory.py:316` (`"knowledge/notes/routing-policy.md"`), produced by `_display_path` → `relative_to(repo_root())` (`memory.py:1279-1290`), and keyed on elsewhere as `hit.path.startswith("knowledge/notes/")` (`memory.py:2228`). So the first segment of every real hit is `"knowledge"`, which is never in `allowed_scope` → **all hits dropped**, `count == 0`, and the leak-free "upstream invariant violated" warning fires on every non-empty recall (inverted signal). Reproduced: `filter_hits_to_scope([{"path":"knowledge/notes/routing.md"}], ('inbox','notes','archive'))` → `[]`.
- **Why tests miss it:** `_fake_hit()` (test line 58-62) and `PathRecheckTest` (287-310) use prefix-less paths (`"notes/n0.md"`), which survive the buggy filter. The spec's own §3.1 fixtures used the correct `"knowledge/notes/ok.md"` format (04-security-boundary.md / 05 §3.1 lines 217-221); the implementation dropped the `knowledge/` prefix from the fixtures, which is exactly what makes the broken filter pass.
- **Spec corroboration:** `04-security-boundary.md` §4 "Path-segment convention" explicitly warns: *"If the actual on-disk layout nests these under a vault root prefix, the implementer MUST adjust the segment extraction to the segment that corresponds to the lifecycle folder and verify against a real recall() result path before shipping."* This warning was not heeded.
- **Suggested fix:** Strip the vault-root prefix before matching the lifecycle folder, deriving the prefix rather than hardcoding it:
  ```python
  parts = hit["path"].split("/") if hit.get("path") else []
  if parts and parts[0] == "knowledge":   # prefer memory.vault_root().name over the literal
      parts = parts[1:]
  top = parts[0] if parts else ""
  ```
- **References:** `tools/memory.py:316,1279-1290,2228`; `04-security-boundary.md` §4.
- **Checklist:** code-quality/security-boundary-correctness; testing/fixture-realism.

### V-002 — Protocol-lane tests (SC-1/SC-2/SC-3 + real `serve()` wiring) never execute
- **Severity:** gap
- **Location:** `tools/test_mcp_vault_server.py` — `ProtocolRecallParityTest`, `ProtocolSecretFloorTest`, `ProtocolDegradedTest` (669-727) + `_in_process_server()` helper (593-666); all gated `@skipUnless(MCP_AVAILABLE, ...)`.
- **What's wrong:** `mcp==1.9.4` (`tools/requirements-mcp.txt`) is intentionally not installed in the default env, so these 4 tests skip on every normal run. That means the **only** executed coverage of SC-1 (CLI/MCP parity), SC-2 (secret floor at the protocol boundary), SC-3 (degraded over MCP), tool registration, the pinned envelope over the wire, and the `serve()`/FastMCP `add_tool` wiring is skipped. This is the lane that runs real recall through the server and would have caught V-001. The two-lane design is intended; the verification hole is that the protocol lane has apparently never run green.
- **Suggested fix:** (a) Add a CI job / documented pre-merge step that runs `pip install -r tools/requirements-mcp.txt` then the suite, so the protocol lane executes at least once per change to this feature; (b) add a core-lane test that drives `handle_recall` through the exact `isolated_handler(handle_recall)` registration path `serve()` uses, with realistic `knowledge/`-prefixed recall output, so parity/path behavior is exercised even when the SDK is absent. Record whether the protocol lane has ever passed against `mcp==1.9.4`.
- **References:** `05-testing-strategy.md` §2, §3.2; `mcp_vault_server.py:502-529`.
- **Checklist:** testing/skipped-but-required.

### V-003 — Limit slice runs before the path re-check, so a real drop under-serves
- **Severity:** improvement
- **Location:** `tools/mcp_vault_server.py:445-447` — `served = results[:limit]` then `served = filter_hits_to_scope(served, scope_tuple)`.
- **What's wrong:** Slicing to `limit` before the defense-in-depth filter means that once the filter legitimately drops a hit (after V-001 is fixed), `count` can fall below `limit` even though additional in-scope hits existed just past the slice boundary — the server under-serves instead of back-filling. `04-security-boundary.md` §4 states the re-check runs "BEFORE the limit slice," contradicting the implemented order (the `:357` header comment matches the wrong order). Latent only because V-001 must be fixed first.
- **Suggested fix:** Filter the full result set first, then slice: `filtered = filter_hits_to_scope(results, scope_tuple); served = filtered[:limit] if limit else filtered`.
- **References:** `04-security-boundary.md` §4 (lines 264-266); `mcp_vault_server.py:357`.
- **Checklist:** code-quality/pipeline-correctness.

### V-004 — Filter fields not normalized before the "at least one present" check
- **Severity:** improvement
- **Location:** `tools/mcp_vault_server.py:380` (`_validate_recall_input`), vs `02-recall-tool.md` §2.1 ("at least one of {query,tag,type,status} present **after normalization**").
- **What's wrong:** `query` is `.strip()`-normalized (whitespace-only treated as absent), but `has_filter = any(v for v in (tag, type, status))` tests raw truthiness. A whitespace-only `tag=" "` satisfies the gate and is forwarded as a live filter — asymmetric with the spec's "after normalization" phrasing. No security/correctness break (downstream predicates absorb it).
- **Suggested fix:** Strip filter strings before the presence test: `tag = tag.strip() or None` (and `type`, `status`), mirroring `query`.
- **References:** `02-recall-tool.md` §2.1.
- **Checklist:** requirement-coverage (REQ-TOOL-02, REQ-ERR-01).

### V-005 — Pinned recall `inputSchema` is not actually advertised to MCP clients
- **Severity:** improvement
- **Location:** `tools/mcp_vault_server.py:519-528` (`serve()` → `server.add_tool(isolated_handler(handle_recall), name=..., description=...)`); descriptor machinery `:116-147`, `:178-239`.
- **What's wrong:** The descriptor-pinning apparatus hashes a full JSON `inputSchema` (`additionalProperties:false`, `scope.items`, `limit.minimum:1`, per-field descriptions), but `add_tool` does not receive it — FastMCP derives the wire schema by introspecting the handler signature. So the schema advertised to clients comes from `handle_recall`'s type hints, not the pinned descriptor, and the drift guard hashes a value never handed to the SDK. Not a crash (`functools.wraps` lets `inspect.signature` recover a usable schema), but the pin does not enforce the advertised input contract.
- **Suggested fix:** Either register via the lower-level `Tool`/`list_tools` API using `build_recall_descriptor()["inputSchema"]` so the pinned bytes are the served bytes; or add a startup assertion that FastMCP's derived schema equals the pinned `inputSchema` (fold into `assert_descriptors_pinned`); or document in `01-architecture-layout.md` §5 / `04 §2` that the pin covers name+description only and the input schema is SDK-derived by design.
- **References:** `04-security-boundary.md` §2; `tech-spec.md` §3.4; `mcp_vault_server.py:189,234,517-528`.
- **Checklist:** integration/SDK-usage-vs-pinned-contract.

### V-006 — Redundant mid-file re-import at line 216
- **Severity:** improvement
- **Location:** `tools/mcp_vault_server.py:216` — `from memory import IndexError_, IndexUnavailableError  # noqa: E402,F811`.
- **What's wrong:** Not a required late import and hides no circular-import (memory is a leaf module fully imported at `:19-28`; it does not import mcp_vault_server). It re-imports `IndexUnavailableError` (already at `:22`, hence `F811`) and newly imports `IndexError_`. The `noqa: E402` exists only because the line was copied verbatim from spec 04 §7's per-section code block. Dead ceremony that reads as load-bearing. Inconsistent with sibling house style (`memory.py`, `semantic.py` keep all imports at top).
- **Suggested fix:** Delete `:216`; add `IndexError_` to the top import block (`:19-28`). Removes both `noqa`s. Verify with `py_compile`.
- **References:** `mcp_vault_server.py:19-28`.
- **Checklist:** code-quality/conventions.

### V-007 — `isolated_handler` lost its type annotations
- **Severity:** improvement
- **Location:** `tools/mcp_vault_server.py:329` — `def isolated_handler(fn):`.
- **What's wrong:** Spec 04 §7 defines `def isolated_handler(fn: _F) -> _F:` with `_F = TypeVar("_F", bound="Callable[..., dict[str, Any]]")`, preserving the wrapped handler's type. The implementation drops the TypeVar and annotations, so `handle_recall`/`handle_status` lose their return types when wrapped in `serve()`. It is the one unannotated public function in an otherwise fully-annotated module.
- **Suggested fix:** Restore the typed signature: add `from collections.abc import Callable`, `from typing import TypeVar`, define `_F`, change to `def isolated_handler(fn: _F) -> _F:` with `return wrapper  # type: ignore[return-value]`.
- **References:** `04-security-boundary.md` §7 (lines 364-431).
- **Checklist:** code-quality/type-annotations.

### V-008 — `AuditMarkerTest.test_audit_does_not_receive_raw_query` asserts nothing about the raw query
- **Severity:** improvement
- **Location:** `tools/test_mcp_vault_server.py:463-469`.
- **What's wrong:** Name/comment imply it verifies the raw query is not exposed, but the audit spy records only `op`/`hits`/`scope` and the sole assertion is `spy.last["op"] == "mcp-recall"` — identical to `test_recall_calls_audit_with_mcp_recall_op` (:447). No additional coverage; would pass even if the server leaked the plaintext query. (Plaintext-vs-hash handling is `memory._audit`'s responsibility, covered elsewhere.)
- **Suggested fix:** Rename to reflect what it checks, or delete as redundant; if leak-free auditing is the intent, capture `query` in the spy and assert the forwarded value while documenting that hashing is `memory.py`'s covered responsibility.
- **References:** `05-testing-strategy.md` §3.1; test `_spy_audit` §5.3.
- **Checklist:** testing/assertion-meaningfulness.

### V-009 — `_audit` op string `"mcp-recall"` sits outside the layer's documented op enum
- **Severity:** improvement
- **Location:** `tools/mcp_vault_server.py:453` → `tools/memory.py:1608` `_audit`; `AuditRecord.op` documented as `"recall"|"index"|"eval"`.
- **What's wrong:** The distinct marker `"mcp-recall"` is intentional (satisfies REQ-OBS-01/SC-5) and works today (TypedDict, no runtime validation). But it is not in memory.py's documented op set, so a future tightening (e.g. a `Literal`/runtime check) in the recall layer would silently break the MCP marker. Forward-compat risk only.
- **Suggested fix:** Add `"mcp-recall"` to the documented op set / any `Literal` for `AuditRecord.op` in memory.py, or add a comment at `memory.py:1608` that mcp-vault-server relies on arbitrary op strings being accepted. (Owner: whoever owns the audit contract.)
- **References:** `memory.py:1608`; `02-recall-tool.md` §8.
- **Checklist:** requirement-coverage (REQ-OBS-01), cross-file.

---

## Fix Execution Plan

Ordered to avoid conflicts (correctness first, dependent ordering next, independent cleanups last).

1. **Fix V-001 (blocking) — path re-check prefix.** In `filter_hits_to_scope` (`mcp_vault_server.py:285-307`), strip the vault-root segment (`knowledge/`, derived from `memory.vault_root().name` not a literal) before comparing against `allowed_scope`. This is required before the filter behaves at all.
2. **Fix V-001 test fixtures.** Change `_fake_hit()` (test :58-62) and all synthetic hit paths (`PathRecheckTest`, LimitSlice, DegradedFlag, AuditMarker, RecallUnavailable, WrapperOverhead) to the real `knowledge/<folder>/...` format matching the spec. Confirm the corrected `PathRecheckTest` and `handle_recall` count assertions pass with the step-1 fix. Do **not** "fix" by keeping prefix-less fixtures.
3. **Fix V-003 — filter-then-slice order.** In `handle_recall` (`:445-447`), apply `filter_hits_to_scope` to the full `results`, then take `[:limit]`. Depends on V-001 being correct. Align the `:357` header comment with spec 04 §4.
4. **Fix V-004 — normalize filter fields** before the presence test in `_validate_recall_input` (`:380`).
5. **Close V-002 — protocol-lane execution.** Add a CI/pre-merge step that installs `tools/requirements-mcp.txt` and runs the suite so the 4 skipped protocol tests execute; add a core-lane test exercising the `isolated_handler(handle_recall)` registration path with realistic paths. **Requires user decision** on where the CI hook lives (see below).
6. **Decide + apply V-005 — pinned inputSchema.** Choose (a) serve the pinned schema via lower-level API, (b) assert-equal at startup, or (c) document the pin's scope. **Requires user decision** (design choice).
7. **Cleanup V-006** — collapse the `:216` re-import into the top block.
8. **Cleanup V-007** — restore `isolated_handler` typed signature.
9. **Cleanup V-008** — rename or remove the misleading audit test.
10. **Cleanup V-009** — document/allow `"mcp-recall"` in memory.py's audit op set.

**Verification after fixes:** `python3 -m py_compile tools/mcp_vault_server.py tools/test_mcp_vault_server.py` and `python3 -m unittest tools.test_mcp_vault_server` (with corrected fixtures the drop-everything path is now genuinely exercised). Ideally also run once with `pip install -r tools/requirements-mcp.txt` to execute the protocol lane.

**Findings needing user decisions before fixing:** V-002 (CI hook location/policy), V-005 (pin-enforcement design choice).
