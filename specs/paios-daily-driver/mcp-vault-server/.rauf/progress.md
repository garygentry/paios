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
