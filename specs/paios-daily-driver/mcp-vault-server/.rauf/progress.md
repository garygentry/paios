# Progress Log — mcp-vault-server

## Item 002 — core module, lock, requirements, seed tests

- **MCP SDK absent in baseline** (`pip show mcp` → not found). The guarded seam
  (`try: from mcp.server.fastmcp import FastMCP`) keeps `MCP_AVAILABLE=False` and the
  module imports cleanly. Pinned `mcp==1.9.4` in `tools/requirements-mcp.txt`.
- **Descriptor lock value**: `1c142e29c25e0bdc45a448e8dede77ce51618d66d6a43fe478c1c97b7126c7fb`
  (generated from the live `DESCRIPTOR_HASH`, written to `tools/mcp_descriptors.lock`
  with a trailing newline). Any descriptor builder edit will drift this — regenerate.
- **`_note(...)` is NOT on `test_memory.VaultTestCase`** — it lives on
  `test_recall.RecallTestCase` (which subclasses VaultTestCase). Spec 05 §5.1 says
  `MCPVaultTestCase(test_memory.VaultTestCase)`, but the §4 seam tests call `self._note(...)`,
  so `MCPVaultTestCase` subclasses `test_recall.RecallTestCase` instead (matching how
  `test_semantic.SemanticTestCase` does it). Imported `test_recall` for this.
- **Deferred to item 003**: `assert_descriptors_pinned()`, the mutated-builder drift test,
  the scope guard, path re-check, and `isolated_handler`. DescriptorPinTest here is the
  foundation subset (hash==lock + stability only).
- Verification: `python3 -m py_compile tools/mcp_vault_server.py tools/test_mcp_vault_server.py`
  and `python3 -m unittest discover -s tools -p 'test_*.py'` both green (128 tests).

## Item 003 — security boundary

- Added `assert_descriptors_pinned`, `validate_scope`, `filter_hits_to_scope`,
  `_log_scope_drop`, `isolated_handler`, and the error-result trio
  (`_error_result`/`_is_error_result`/`_error_code`) to `mcp_vault_server.py`.
  Error-result shape pinned (OQ-T3): `{"isError": True, "code": ..., "message": ...}`.
- `from memory import IndexError_, IndexUnavailableError` placed after the constants
  (guarded `# noqa: E402,F811` since IndexUnavailableError is also in the top import block).
- **Mutated-builder drift test gotcha**: `DESCRIPTOR_HASH` is a module constant computed
  at import — patching only `build_recall_descriptor` does NOT change it. The drift test
  must also patch `mvs.DESCRIPTOR_HASH = mvs._recompute_descriptor_hash()` (which re-reads
  the patched builder via module globals) so the live-vs-lock comparison sees the drift.
  The spec 05 §3.1 sketch's `_tampered` body calling `mvs.build_recall_descriptor()` after
  reassignment would infinitely recurse — capture `_orig_builder` first.
- Verification: 148 tests green; py_compile clean (SDK absent).

## Item 004 — vault_recall handler pipeline

- Added `_validate_recall_input` + `handle_recall` to `mcp_vault_server.py` after
  `isolated_handler`. Order: validate → validate_scope → recall_with_meta (try/except
  mapping IndexUnavailableError/IndexError_ → ToolUnavailableError) → slice → degraded →
  filter_hits_to_scope → envelope → `_audit("mcp-recall", query, len(served), scope_tuple)`.
- `_fake_hit` uses repo-relative paths (`notes/n.md`, not `knowledge/notes/...`) — the
  path re-check splits on the FIRST segment and matches INDEX_SCOPE_DEFAULT (inbox/notes/
  archive). Spec 05's verbatim `knowledge/notes/...` would be dropped by filter_hits_to_scope.
  Used bare `notes/...` so count assertions hold.
- 165 tests green; py_compile clean (SDK absent).

## Item 005 — vault_status handler

- Added `_derive_fresh` + `handle_status` after `handle_recall`. Body is the three signal
  derivations only: `index_status()` (read-only), `_derive_fresh(stats)`, and
  `not semantic.is_available()`. No try/except, no inputs.
- **StatusSideEffectTest spies on the mvs-bound names**, not memory's. `handle_status` calls
  `index_status` and `recall_with_meta` imported by name into mvs, so `_spy(self, mvs, ...)`.
  The degraded test spies `mvs.semantic.is_available` (semantic imported as a module).
- 171 tests green; py_compile clean (SDK absent).

## Item 006 — serve() stdio entry point + forge.config.json

- Added `serve()` at end of `mcp_vault_server.py`: MCP_AVAILABLE guard (RuntimeError),
  `assert_descriptors_pinned()` FIRST, `FastMCP("paios-vault")`, two `server.add_tool(...)`
  calls (`isolated_handler(handle_recall)` / `isolated_handler(handle_status)`, name+description
  from `build_*_descriptor()`), then `server.run()` (stdio; no host/port/socket). Module ends
  with `if __name__ == "__main__": serve()`.
- Used `server.add_tool(fn, name=, description=)` — FastMCP 1.9.4 derives inputSchema from the
  wrapped fn signature; isolated_handler uses functools.wraps so the signature survives. SDK
  touch-points confined to serve() + the import seam (py_compile passes SDK-absent).
- forge.config.json typeCheckCommand appended `tools/mcp_vault_server.py tools/test_mcp_vault_server.py`;
  testCommand unchanged. 171 tests green; py_compile clean.

## Item 007 — SDK-gated protocol test lane

- Added `_in_process_server()` (a `@contextlib.contextmanager`) plus `ProtocolRecallParityTest`,
  `ProtocolSecretFloorTest`, `ProtocolDegradedTest` to `test_mcp_vault_server.py`. All SDK
  touch-points confined to the helper: it rebuilds the server exactly as `serve()` does
  (assert_descriptors_pinned → FastMCP → two add_tool wrapped by isolated_handler) but drives
  it via `mcp.shared.memory.create_connected_server_and_client_session(server._mcp_server)`
  instead of `server.run()`. A sync `_Client` adapter wraps the async ClientSession on a
  dedicated event loop so the test methods stay plain synchronous unittest.
- `_extract_envelope` reads `call_result.structuredContent` (FastMCP returns the handler dict
  as structured content), falling back to JSON-parsing the first text content block.
- Decorators source `MCP_AVAILABLE` from `mvs` (module under test), not a re-probe — gate ==
  production gate. Core lane: 175 tests, OK (skipped=4 — the 3 Protocol classes' 4 methods).
- These are NOT runnable in the SDK-absent baseline; full green is the operator step
  `pip install -r tools/requirements-mcp.txt`. The in-process client API / FastMCP ctor are
  the OQ-T3 verify-before-implement points to confirm against mcp==1.9.4 when the SDK lands.
