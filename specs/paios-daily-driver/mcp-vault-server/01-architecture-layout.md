# 01 — Architecture & Layout (mcp-vault-server)

> Feature: `mcp-vault-server` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> How the MCP vault server is structured in the project: the new files and the single
> modified file, the isolated optional MCP-SDK dependency and its install path, the two
> additive `memory.py` seams, the module export surface, the stdio entry point, and the
> `forge.config.json` command updates. Binds to types/constants in `00-core-definitions.md`.
> All domain docs (`02`–`05`) assume this layout.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-MAINT-01 / C-2 | MCP dep confined to a new isolated module | 1, 2 (module split), 4 (deps) |
| C-1 | Official MCP Python SDK, isolated | 4 (deps), 5 (stdio entry) |
| REQ-MCP-01 | Local MCP server exposing recall | 5 (`serve()` entry point) |
| REQ-MCP-02 | Local stdio transport, no network listener | 5 (stdio runner) |
| REQ-TOOL-04 | Recall tool reads `semantic_used` via the seam (REQ-TOOL-01 tool itself owned by `00` §3 / `02`) | 3 (`recall_with_meta` seam) |
| REQ-STAT-01 / REQ-STAT-02 | Read-only status seam, no side effects | 3 (`index_status` seam) |
| REQ-SEC-04 | On-host only, read-only, no writes | 1 (trust boundary), 3 (seams are read-only) |
| REQ-SEC-03 | Pinned descriptor file checked into VCS | 2 (`mcp_descriptors.lock`) |
| REQ-MAINT-02 | No fork/duplicate of recall logic | 3 (thin wrappers only) |
| SC-1 | Harness invokes recall over stdio | 5 (`serve()` + stdio) |

## 1. Design constraints on the layout

Three hard constraints from the PRD/tech-spec shape every structural decision:

1. **`memory.py` stays stdlib-pure** (C-2, REQ-MAINT-01 — the same `ImportHygieneTest` floor
   that keeps `fastembed`/`numpy` out of it). The MCP SDK must NOT appear in `memory.py`. →
   All MCP-SDK code lives in a **separate module**, `tools/mcp_vault_server.py`.
2. **The server is an independent trust boundary** (REQ-SEC-04): on-host only, it reads only
   what recall already reads, and performs **no writes** to the vault. The two `memory.py`
   seams it adds (§3) are both **read-only** — neither writes vault content.
3. **No fork of recall logic** (REQ-MAINT-02): the server wraps `memory.recall_with_meta`; it
   does not re-implement ranking, fusion, citation, filtering, or degradation.

These force the **module split**: `memory.py` (recall + lexical + the new read-only seams,
stdlib-pure, always importable) + `mcp_vault_server.py` (all MCP-SDK code, optional). The
MCP-SDK import boundary is isolated exactly as the `semantic` import boundary is
(`semantic-recall/01` §1).

## 2. File layout

Single-project Python, flat `tools/` directory, **no packages** (the established single-file
convention — `semantic-recall/01` §2). New and modified files:

```
tools/
  memory.py                  # MODIFIED — + recall_with_meta() and index_status() (§3 below);
                             #   no behavioral change to any existing function. Stays stdlib-pure.
  semantic.py                # unchanged — imported only for is_available() (vault_status probe)
  mcp_vault_server.py        # NEW — MCP server entry point; ALL MCP-SDK code lives here.
                             #   Descriptor builders, scope guard, path re-check, handler
                             #   wrapper, serve(). (00 §1, 02, 03, 04)
  mcp_descriptors.lock       # NEW — pinned SHA-256 hex of the canonical tool-descriptor JSON
                             #   (00 §8). Checked into VCS; re-pinned only by a reviewed change.
  requirements-mcp.txt       # NEW — pins the official MCP Python SDK (isolated optional dep).
                             #   Mirrors requirements-semantic.txt; NOT in the test baseline.
  test_mcp_vault_server.py   # NEW — two-lane tests (core everywhere; protocol gated). (05)
```

`mcp_descriptors.lock` is a single line of lowercase SHA-256 hex (the value of
`DESCRIPTOR_HASH`, `00` §8) plus a trailing newline — no JSON, no comments — so the CI/startup
comparison is a trivial string equality.

## 3. The two `memory.py` seams (additive, read-only)

These are the **only** edits to `memory.py`. Both are thin, additive wrappers with **no
behavioral change** to any existing function (REQ-MAINT-02), and both are **read-only** with
respect to the vault (REQ-SEC-04). They give the server **supported public** entry points
instead of underscore-private ones.

### 3.1 `recall_with_meta()` — public form of recall + `semantic_used` (REQ-TOOL-04)

The existing `recall()` (`memory.py:938`) discards the `IndexStats` and `semantic_used`
values that the internal `_recall_with_meta()` (`memory.py:1127`) already computes. The
server needs `semantic_used` to set the degraded flag (`00` §5, REQ-TOOL-04). Rather than
couple the server to a private API, promote a public wrapper:

```python
def recall_with_meta(
    query: "str | None",
    *,
    tag: "str | None" = None,
    type: "str | None" = None,
    status: "str | None" = None,
    scope: tuple[str, ...] = INDEX_SCOPE_DEFAULT,
    include_aged: bool = False,
) -> tuple[list["RecallResult"], "IndexStats", bool]:
    """Public form of recall() that ALSO returns (stats, semantic_used).

    Identical pipeline to recall() — delegates straight to the existing internal
    _recall_with_meta() (memory.py:1127). recall() itself keeps returning only the results
    list (CLI/back-compat entry point, unchanged). semantic_used == False means the call
    degraded to lexical-only (REQ-DEGRADE-01); the server maps it to the envelope `degraded`
    flag (00 §5). Raises IndexUnavailableError / IndexError_ from the index-open/refresh step
    exactly as recall() does — the server maps those to ToolUnavailableError (00 §7).

    This is a thin re-export; it adds NO logic (REQ-MAINT-02).
    """
    return _recall_with_meta(
        query, tag=tag, type=type, status=status,
        scope=scope, include_aged=include_aged,
    )
```

> **Parity guarantee (REQ-TOOL-05, SC-1):** because `recall()` and `recall_with_meta()` both
> delegate to the same `_recall_with_meta()`, `recall_with_meta(...)[0]` is element-for-element
> identical to `recall(...)` for the same args. A `memory.py` unit test asserts this
> (`05-testing-strategy.md`).
>
> **Auto-build/degradation come for free:** `_recall_with_meta()` already calls
> `_open_index_or_rebuild()` + `_refresh_index()` (REQ-DEGRADE-02) and degrades embedding
> failures to lexical-only internally (REQ-DEGRADE-01). The server inherits both — it adds no
> degradation logic (covered in `02-recall-tool.md` §5).

### 3.2 `index_status()` — read-only status WITHOUT building (REQ-STAT-01/02)

`vault_status` must report freshness/availability **without** running a recall and **without**
triggering the auto-build/refresh side effect that `recall_with_meta()` performs (tech-spec
§3.10, REQ-STAT-02). A dedicated read-only seam:

```python
def index_status() -> "IndexStats | None":
    """Read-only index status WITHOUT building, refreshing, or running a query.

    Opens the EXISTING index read-only and reads current IndexStats via the same read path
    that `index --status` uses (_read_stats, memory.py:2479) — it does NOT call
    _open_index_or_rebuild() (memory.py:2456) or _refresh_index() (memory.py:1793), so it has
    NO side effects (no build, no refresh, no write). Returns None when no index exists yet
    (the cache db is absent) → the caller reports index_available=False (00 §5).

    Used only by vault_status (03-status-tool.md). MUST stay side-effect-free — a status ping
    must not do query work or mutate the index.
    """
    db_path = _index_path()                      # memory.py:537 — the cache db location
    if not db_path.exists():
        return None                              # no index built yet → index_available=False
    # NON-CREATING, read-only open. _open_index()/_open_index_or_rebuild() are FORBIDDEN here:
    # both create the db file and run CREATE ... IF NOT EXISTS (memory.py:1313/2456), which is a
    # write side effect and would make a never-built vault report index_available=True.
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        return _read_stats(conn, INDEX_SCOPE_DEFAULT)   # memory.py:2479 — pure read, no refresh
    finally:
        conn.close()
```

> **Implementation note (the net-new piece — V-009):** `_read_stats()` (`memory.py:2479`) is
> reusable as-is, but there is **no** existing read-only/non-creating *open* helper to reuse —
> both `_open_index()` (`memory.py:1313`) and `_open_index_or_rebuild()` (`memory.py:2456`)
> create the db file and apply the schema (`CREATE ... IF NOT EXISTS`), and the CLI
> `index --status` itself goes through `_open_index_or_rebuild()` (`memory.py:2545`). So
> `index_status()` introduces a genuinely new open: an `_index_path().exists()` guard returning
> `None` when absent, plus a non-creating `sqlite3.connect("file:...?mode=ro", uri=True)` for
> the present case. It MUST NOT call `_open_index()` / `_open_index_or_rebuild()`. A unit test
> asserts that calling `index_status()` on a tree with no index returns `None` **and does not
> create the db file**, and that it neither refreshes nor builds the index
> (`05-testing-strategy.md`).

## 4. Dependencies

### 4.1 External — new, isolated, optional

`tools/requirements-mcp.txt` pins the official MCP Python SDK, mirroring
`tools/requirements-semantic.txt`. It is **not** added to the default test baseline (the core
test lane runs without it — `00` §1, `05`).

```text
# tools/requirements-mcp.txt — official MCP Python SDK (isolated optional dependency).
# Exact version pinned at implementation time against the resolved SDK (OQ-T3, tech-spec §6).
mcp==<PINNED_VERSION>   # e.g. mcp>=1.0,<2.0 narrowed to an exact pin once resolved
```

> **WARNING / verify-before-implement (OQ-T3):** the `mcp` package is **not yet present** in
> the repo. When first resolved, confirm (a) the exact distribution name/version, (b) the
> `FastMCP` import path (`00` §1 assumes `mcp.server.fastmcp`), and (c) the stdio-runner entry
> point (§5). Pin the exact version in this file once confirmed.

### 4.2 Internal

- `tools/memory.py` — `recall_with_meta`, `index_status`, `RecallResult`, `IndexStats`,
  `INDEX_SCOPE_DEFAULT`, `EXEMPT_FOLDERS`, `_audit`, `IndexUnavailableError`. Transitively the
  semantic stack via the recall layer.
- `tools/semantic.py` — `is_available()` only, for the `vault_status` degraded probe (`03`).

### 4.3 Stdlib

`json`, `hashlib` (descriptor hashing), `sys`/`pathlib` (stdio + paths), `typing`.

## 5. Module export surface & stdio entry point

`mcp_vault_server.py` public surface (consumed by tests and the run command):

| Symbol | Kind | Purpose | Defined in |
|--------|------|---------|------------|
| `build_recall_descriptor()` | function | canonical recall descriptor | `00` §3 |
| `build_status_descriptor()` | function | canonical status descriptor | `00` §4 |
| `DESCRIPTOR_HASH` | str | live canonical-descriptor SHA-256 | `00` §8 |
| `assert_descriptors_pinned()` | function | drift check (raises `DescriptorDriftError`) | `04` §2 |
| `RECALL_TOOL_NAME` / `STATUS_TOOL_NAME` | str | pinned tool names | `00` §3/§4 |
| `MCP_AVAILABLE` | bool | gates the protocol test lane | `00` §1 |
| `serve()` | function | build the server, register tools, run stdio | below |

### `serve()` — the stdio entry point (REQ-MCP-01, REQ-MCP-02)

```python
def serve() -> None:
    """Construct the FastMCP server, register the two tools, run the stdio transport.

    Order (tech-spec §3.4 #1): assert_descriptors_pinned() FIRST — a descriptor drift refuses
    to start the server (REQ-SEC-03, SC-4) — THEN register vault_recall / vault_status (each
    wrapped by the shared handler-isolation decorator, 04 §7) using metadata from the pinned
    builders (00 §3/§4), THEN run the stdio transport. NO network listener is ever opened
    (REQ-MCP-02). Fails hard if the MCP SDK is absent (MCP_AVAILABLE is False) — serve() is an
    entry point, not a library path.
    """
    if not MCP_AVAILABLE:
        raise RuntimeError("MCP SDK not installed; see tools/requirements-mcp.txt")
    assert_descriptors_pinned()                      # 04 §2 — drift refuses startup
    server = FastMCP("paios-vault")                  # exact constructor pending OQ-T3
    # register vault_recall (02) and vault_status (03), each via the shared wrapper (04 §7),
    # sourcing name/description/schema from build_*_descriptor() so the pinned hash governs.
    ...
    server.run()                                     # stdio transport — exact call pending OQ-T3


if __name__ == "__main__":
    serve()
```

The harness launches the server as a subprocess: `python3 tools/mcp_vault_server.py` (or the
SDK's stdio launcher). No port, host, or socket is configured anywhere (REQ-MCP-02).

> **OQ-T3 surfaces here too:** the `FastMCP(...)` constructor signature, the tool-registration
> call, and `server.run()` (vs. an `asyncio.run(server.run_stdio())`-style call) MUST be
> confirmed against the pinned SDK. All such SDK touch-points are confined to this function and
> the `00` §1 import seam.

## 6. `forge.config.json` command updates

Per tech-spec §8 — these MUST be applied so the new files are checked by the project commands:

- **`testCommand`** — `python3 -m unittest discover -s tools -p 'test_*.py'` already
  auto-discovers `tools/test_mcp_vault_server.py`. **No change needed.**
- **`typeCheckCommand`** — currently an explicit `py_compile` file list. It **MUST be
  extended** to append `tools/mcp_vault_server.py tools/test_mcp_vault_server.py`:

  ```text
  python3 -m py_compile tools/memory.py tools/test_memory.py tools/test_recall.py \
      tools/semantic.py tools/test_semantic.py \
      tools/mcp_vault_server.py tools/test_mcp_vault_server.py
  ```

  `py_compile` *compiles* (does not *import*) the module, so the absent `mcp` SDK at
  type-check time does not break it — **provided** all SDK import side-effects stay behind the
  `MCP_AVAILABLE` seam (`00` §1). This is why the SDK import is wrapped in `try/except` rather
  than a bare top-level `import`.

## Dependencies

- `00-core-definitions.md` — the types, constants, descriptor builders, error model, and
  pinning constants this layout exports.
- Upstream semantic-recall (**complete**) — `memory.py` and `semantic.py` must exist with the
  symbols in §4.2.

## Verification

- [ ] `memory.py` gains exactly `recall_with_meta()` and `index_status()` and no third-party
      import (the `ImportHygieneTest`/stdlib-purity floor still passes — C-2).
- [ ] `recall_with_meta(...)[0] == recall(...)` for the same args (parity — `05`).
- [ ] `index_status()` returns `None` with no index and an `IndexStats` with one, and creates
      / refreshes **nothing** (side-effect-free — `05`).
- [ ] `tools/requirements-mcp.txt`, `tools/mcp_descriptors.lock`, `tools/mcp_vault_server.py`,
      `tools/test_mcp_vault_server.py` exist; the SDK is NOT in the test baseline.
- [ ] `python3 tools/mcp_vault_server.py` with the SDK present starts a stdio server and opens
      no network listener (REQ-MCP-02).
- [ ] `typeCheckCommand` includes the two new files and passes with the `mcp` SDK absent.
