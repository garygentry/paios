# mcp-vault-server — Technical Specification

- **Epic:** paios-daily-driver
- **Based on:** PRD.md v1 (forge-1-prd)
- **Depends on:** semantic-recall (consumes `recall` + `RecallResult`)
- **Status:** technical design (forge-2-tech)
- **Version:** 1

## 1. Overview

`mcp-vault-server` is a thin, **stdio-only** MCP server that wraps the already-shipped
vault recall pipeline (`tools/memory.py`) and exposes it as a harness-callable MCP tool.
It adds **no recall logic** of its own (REQ-TOOL-05, REQ-MAINT-02): it is a protocol
adapter plus a security boundary.

Key architectural decisions:

- **New isolated module `tools/mcp_vault_server.py`** holds all MCP-SDK code; `memory.py`
  stays Python-stdlib-only (REQ-MAINT-01, C-2). The MCP SDK is pinned in a new
  `tools/requirements-mcp.txt`, mirroring `requirements-semantic.txt`.
- **One small public seam added to `memory.py`:** `recall_with_meta()` is promoted from
  the existing internal `_recall_with_meta()` so the server can read the `semantic_used`
  flag (REQ-TOOL-04) through a supported API rather than an underscore-private one.
- **Two tools:** `vault_recall` (the recall tool) and `vault_status` (read-only
  operational status). Their descriptors are **content-hash-pinned** and asserted both at
  startup and in a unit test (REQ-SEC-03, SC-4).
- **The server is an independent security boundary:** it pins scope, refuses
  exempt-folder scopes, and path-re-checks every returned hit (REQ-SEC-01).

## 2. Module Structure

Flat `tools/` layout (no packages), consistent with the existing project. New files:

```
tools/
  mcp_vault_server.py      # MCP server entry point — all MCP-SDK code lives here
  mcp_descriptors.lock     # pinned SHA-256 of the canonical tool-descriptor JSON
  requirements-mcp.txt     # pins the official MCP Python SDK (isolated optional dep)
  test_mcp_vault_server.py # two-lane tests (core logic everywhere; protocol gated)
```

Modified file:

```
tools/memory.py            # + public recall_with_meta() wrapper and index_status() helper
                           #   (no behavioral change to existing functions)
```

**Public API surface (module `mcp_vault_server`):**

- `build_recall_descriptor() -> dict` / `build_status_descriptor() -> dict` — canonical
  descriptor builders (name, description, JSON input schema).
- `DESCRIPTOR_HASH` / `assert_descriptors_pinned()` — drift check (raises on mismatch).
- `serve()` — constructs the FastMCP server, registers tools, runs stdio transport.
- `MCP_AVAILABLE: bool` — set by the SDK import seam; gates the protocol test lane.

(`vault_status` reads its signals via the new read-only `memory.index_status()` helper +
a `semantic.is_available()` probe — see §3.10 — never via a recall.)

The MCP-SDK import seam is acceptable to fail **hard** at server start (the server is an
entry point, not a library), but `MCP_AVAILABLE` lets tests import the module without the
SDK present.

`memory.py` additions (the only edits to the stdlib-pure module — both are thin, additive
wrappers with no behavioral change to existing functions):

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
    """Public form of recall() that also returns (stats, semantic_used)."""
    return _recall_with_meta(
        query, tag=tag, type=type, status=status,
        scope=scope, include_aged=include_aged,
    )


def index_status() -> "IndexStats | None":
    """Read-only index status WITHOUT building, refreshing, or running a query.

    Returns current IndexStats if an index exists, else None (no index built).
    Does not call _refresh_index() — vault_status must not cause side effects.
    """
    ...  # open existing index read-only and read IndexStats; see §3.10
```

`recall()` is unchanged and remains the CLI/back-compat entry point. `index_status()`
backs the read-only `vault_status` tool (§3.10).

## 3. Technical Decisions

### 3.1 Module isolation & MCP SDK (REQ-MAINT-01, C-1, C-2)

All protocol code lives in `tools/mcp_vault_server.py`; the SDK (`mcp`) is pinned in
`tools/requirements-mcp.txt` and added to neither `memory.py` nor the default test
baseline. **Alternatives considered:** embedding MCP handlers in `memory.py` — rejected,
breaks stdlib purity (C-2).

### 3.2 Recall coupling via `recall_with_meta()` (REQ-TOOL-01, REQ-TOOL-04, REQ-TOOL-05)

The server calls the new public `memory.recall_with_meta(...)`, getting
`(results, stats, semantic_used)`. `semantic_used` populates the degraded-mode envelope
flag (§5). The server does **not** re-implement ranking, fusion, citation, or filtering.
**Alternatives considered:** call `_recall_with_meta()` directly — rejected, couples the
server to a private API with no stability guarantee.

### 3.3 Result limit applied in the server layer (REQ-TOOL-02, REQ-TOOL-05)

`recall()`/`recall_with_meta()` have no `limit` parameter. The server applies
`results[:limit]` after recall returns, only when `limit` is provided and > 0. This keeps
the shared recall layer untouched and preserves CLI parity. **Alternatives considered:**
threading `limit` through the recall ranking — rejected as invasive to a shared layer for
a presentation concern.

### 3.4 Tool-descriptor pinning (REQ-SEC-03, SC-4)

Descriptors are produced by pure builder functions, serialized to **canonical JSON**
(`json.dumps(..., sort_keys=True, separators=(",", ":"))`), and SHA-256-hashed. The
expected hash is checked into `tools/mcp_descriptors.lock`. Drift is caught **twice**:

1. **At startup** — `serve()` calls `assert_descriptors_pinned()` before registering
   tools; a mismatch raises and the server refuses to start.
2. **In CI** — `test_mcp_vault_server.py` asserts the live descriptors hash equals the
   lock file, so a descriptor edit that forgets to re-pin fails the test loudly.

Re-pinning is a deliberate, reviewable act (update `.lock` when the descriptor changes).
**Alternatives considered:** test-only assertion — rejected, a tampered descriptor could
still launch un-tested (REQ-SEC-03 wants the floor at server boundary too).

### 3.5 Independent secret-tier / exempt floor at the boundary (REQ-SEC-01, REQ-SEC-02, REQ-SEC-04)

`RecallResult` carries no `sensitivity` field — upstream index-time and query-time
chokepoints already exclude secret-tier rows. The server re-asserts the floor
**independently** without widening the shared contract:

- **Scope is pinned to `INDEX_SCOPE_DEFAULT`** (`inbox`, `notes`, `archive`). The tool's
  optional `scope` argument may only narrow to a subset of those three folders.
- **Exempt folders are refused at the boundary:** any `scope` value containing `sources`
  or `maps` (i.e. anything in `memory.EXEMPT_FOLDERS`, or outside `INDEX_SCOPE_DEFAULT`)
  is rejected with a structured error — the server never passes `INDEX_SCOPE_SOURCES`.
- **Path re-check:** every returned hit's `path` is validated to live under an allowed
  scope folder before it is serialized into the response; a hit outside the allowed set
  is dropped and logged (defense-in-depth — should never occur if upstream holds).
- **No writes, on-host only:** the server only reads what recall reads and performs no
  vault writes (REQ-SEC-04).

**Alternatives considered:** adding `sensitivity` to `RecallResult` so the server can
assert `!= "secret"` — rejected, widens the epic-exposed contract consumed by
`model-routing`/`deployment-interface` for a check the scope/path guard already covers.

### 3.6 Audit marker via new op value (REQ-OBS-01)

The server calls `memory._audit("mcp-recall", query, served_hits, scope)` after each
recall, where `served_hits` is the post-slice count actually returned. `_audit()` already
hashes the query (SHA-256, never verbatim) and logs `ts`/`op`/`q_sha256`/`hits`/`scope`;
the `"mcp-recall"` op string is the MCP-source marker, distinct from CLI `"recall"`. No
signature or record-schema change. **Alternatives considered:** add a `source=` kwarg —
rejected, edits the shared audit signature for no added information. `_audit` is
"semi-public" within the project (already called across CLI commands); the server
importing it is consistent with that.

### 3.7 Graceful degradation & auto-build (REQ-DEGRADE-01, REQ-DEGRADE-02)

`recall_with_meta()` already calls `_open_index_or_rebuild()` + `_refresh_index()` on
every call, so the index self-builds/refreshes when missing or stale (REQ-DEGRADE-02 —
no separate build step). When the embedding runtime is unavailable, the recall layer
returns lexical-only results with `semantic_used=False`; the server sets the degraded
flag accordingly and never hard-fails the call (REQ-DEGRADE-01).

### 3.8 MCP SDK API style — FastMCP (C-1)

The server uses the official SDK's high-level **FastMCP** decorator API over **stdio**
transport (REQ-MCP-02), registering `vault_recall` and `vault_status` as tools. Descriptor
metadata (name/description/schema) is sourced from the pinned builder functions so the
hashed descriptor is the single source of truth even though FastMCP is high-level.
**Alternatives considered:** low-level `Server` API — rejected, more boilerplate; the pin
mechanism removes FastMCP's only real downside (descriptor visibility).

### 3.9 Performance / wrapper-overhead bound (REQ-PERF-01, SC-6)

The PRD delegates the quantified "negligible" bound to this spec. **The MCP wrapper MUST
add ≤ 50 ms (p50) over a direct `memory.recall_with_meta()` call for the same
query+filters**, measured as `(MCP-path time − direct-call time)` and **excluding** any
index build/refresh time (that cost belongs to the recall layer and to the cold-start
auto-build, not the wrapper). The absolute end-to-end latency budget is inherited from
semantic-recall REQ-PERF-01; this 50 ms is the *additional* overhead the protocol adapter
is allowed to introduce (stdio framing + JSON marshalling + the scope guard / path
re-check / limit slice). A core-lane test (§8) measures both paths against the same warm
index and asserts the delta, satisfying SC-6. **Alternatives considered:** a relative
bound (≤ 10% of recall time) — rejected, flaky to assert on sub-millisecond fast queries.

### 3.10 Status-tool data seam (REQ-STAT-01, REQ-STAT-02, OQ-T2)

`vault_status` MUST report `index_available`/`fresh`/`degraded` **without running a
recall query** — a status ping must not do query work, must not return recalled material
(REQ-STAT-02), and must not trigger the auto-build/refresh side effect that
`recall_with_meta()` performs. The server obtains the signals through a dedicated
read-only seam rather than `recall_with_meta()`:

- A small **public helper `memory.index_status() -> IndexStats | None`** is added (a thin
  wrapper that opens the existing index read-only and reads current `IndexStats` without
  calling `_refresh_index()`), returning `None` when no index exists yet
  (`index_available=False`). This avoids the recall side effects and the query path.
- `degraded` is derived from a **semantic-availability probe** (`semantic.is_available()`
  via the same import seam, with no query), so it reflects current degraded state without
  retrieval.
- `vault_status` is **report-only**: it does NOT build or refresh the index (unlike the
  recall path) — it reflects current state, leaving (re)build to the recall auto-build or
  the explicit CLI `index` command.

`fresh` representation (boolean vs. last-build timestamp) remains OQ-T2; the REQ-STAT-02
floor (no contents/paths) holds either way. **Alternatives considered:** populate status
by running a real recall — rejected, does query work and risks the build side effect on a
status ping.

## 4. Data Model

No new persistent storage. Types involved:

- **Consumed:** `memory.RecallResult` (TypedDict, 9 keys: `path`, `title`, `snippet`,
  `type`, `status`, `created`, `score`, `markers`, `origin`) — `tools/memory.py:377`.
- **Server response envelope (new, MCP-layer only):**

```jsonc
{
  "results": [ /* list of the 9-key RecallResult projection, cited by path */ ],
  "degraded": false,        // true == lexical-only (semantic_used == False) — REQ-TOOL-04
  "count": 7                // number of results actually returned (post-limit)
}
```

- **Status tool response (operational only — REQ-STAT-01/02):**

```jsonc
{
  "index_available": true,  // index present/usable
  "fresh": true,            // index reconciled with vault (from IndexStats)
  "degraded": false         // semantic available vs lexical-only
}
```

The status tool returns **no** note contents, bodies, paths, or recalled material
(REQ-STAT-02). It is populated from the read-only `memory.index_status()` seam +
`semantic.is_available()` probe and runs **no recall and no index build/refresh** (§3.10).
Exact freshness representation (boolean vs last-build timestamp) is deferred to
implementation per PRD OQ-B/OQ-T2; the REQ-STAT-02 floor holds either way.

## 5. API Design

### Tool `vault_recall` (charter `recall-tool` — REQ-TOOL-01..05)

Input schema (JSON):

| Field    | Type            | Required | Notes |
|----------|-----------------|----------|-------|
| `query`  | string          | no¹      | Free-text query; empty/absent ⇒ filter-only recall |
| `tag`    | string          | no       | Exact tag membership |
| `type`   | string          | no       | Frontmatter `type` |
| `status` | string          | no       | Bare (`seed`) or prefixed (`status/seed`) — normalized upstream |
| `scope`  | array[string]   | no       | Subset of `["inbox","notes","archive"]`; any other value ⇒ structured error (§3.5) |
| `limit`  | integer (>0)    | no       | Post-recall slice (§3.3) |

¹ At least one of `query` or a filter should be present; an entirely empty input yields a
structured error (REQ-ERR-01).

Output: the response envelope (§4). Every hit is cited via its `path` (REQ-TOOL-03).

### Tool `vault_status` (REQ-STAT-01/02)

No inputs. Returns the operational status object (§4), sourced from the read-only
`memory.index_status()` helper + `semantic.is_available()` probe — it executes no recall
and triggers no index build/refresh (§3.10).

### Transport (REQ-MCP-02, REQ-MCP-03)

Local **stdio** only; no network listener. A single tool-call error is caught and returned
as a structured MCP error — it never crashes the process (REQ-MCP-03); the server stays
available for subsequent calls.

## 6. Integration Points

**Depends on `tools/memory.py` (semantic-recall layer):**

| Symbol | Kind | Import | Verified at |
|--------|------|--------|-------------|
| `recall_with_meta(...)` | function (NEW public wrapper) | `from memory import recall_with_meta` | added by this feature (wraps `_recall_with_meta`, `memory.py:1127`) |
| `index_status()` | function (NEW read-only helper) | `from memory import index_status` | added by this feature (reads `IndexStats@443` w/o `_refresh_index@1793`; §3.10) |
| `RecallResult` | TypedDict | `from memory import RecallResult` | `memory.py:377` |
| `INDEX_SCOPE_DEFAULT` | constant `("inbox","notes","archive")` | `from memory import INDEX_SCOPE_DEFAULT` | `memory.py:118` |
| `EXEMPT_FOLDERS` | frozenset `{"sources","maps"}` | `from memory import EXEMPT_FOLDERS` | `memory.py:86` |
| `_audit(op, query, hits, scope)` | function | `from memory import _audit` | `memory.py:1569` |

**Consumed by (downstream epic members):** `model-routing` and `deployment-interface`
both consume the `recall-tool` endpoint. The **tool name (`vault_recall`), input schema,
and response envelope are load-bearing, pinned, and review-gated** (REQ-SEC-03) — changes
require re-pinning the descriptor and ripple to those consumers.

**Data flow:** harness → MCP stdio → `vault_recall` handler → scope guard → `memory.recall_with_meta()`
→ (index auto-refresh, FTS5 + optional semantic fusion, secret/exempt filtering) → path
re-check + limit slice → response envelope → harness; `_audit("mcp-recall", …)` written
on the way out.

**WARNING / verify-before-implement:** the official MCP Python SDK (`mcp`) is **not yet a
dependency** anywhere in the repo (no `requirements*.txt` references it). The exact
FastMCP import path and stdio-runner call must be confirmed against the installed SDK
version when `requirements-mcp.txt` is first resolved.

## 7. Error Handling

- **Empty/malformed input** → structured MCP error, no stack-trace leak (REQ-ERR-01).
- **Invalid `scope`** (exempt or out-of-range folder) → structured MCP error (§3.5).
- **Index cannot be built** (`IndexUnavailableError` from the recall layer) → structured
  MCP error with an actionable message (REQ-ERR-02).
- **Embedding runtime unavailable** → NOT an error; degraded lexical-only result with
  `degraded=true` (REQ-DEGRADE-01).
- **Per-call isolation (mechanism)** → REQ-MCP-03 (P0) is guaranteed by a **shared
  handler wrapper**: each FastMCP tool body (`vault_recall`, `vault_status`) is wrapped by
  one common helper/decorator whose `try/except` catches **any** exception, converts it to
  a structured MCP error result, and returns — so no exception can propagate out of a
  handler to FastMCP and on to process exit. The wrapper is applied identically to both
  tools (and any future tool), so robustness is not per-handler boilerplate that can be
  forgotten. **This must be validated against FastMCP's actual error-propagation semantics
  (tie to OQ-T3)** — if FastMCP already converts handler exceptions to error results
  without crashing, the wrapper is belt-and-suspenders; if it propagates, the wrapper is
  load-bearing. A core-lane test (§8) asserts a handler that raises yields a structured
  error rather than propagating.
- **Audit best-effort** → `_audit()` already swallows `OSError`; an audit failure never
  fails the recall call.

## 8. Testing Approach

Framework: stdlib `unittest`, discovered by the existing
`python3 -m unittest discover -s tools -p 'test_*.py'`. New file
`tools/test_mcp_vault_server.py`, **two-lane** like `test_semantic.py`:

- **Core lane (runs everywhere, SDK absent):**
  - descriptor hash equals `mcp_descriptors.lock` (SC-4); a mutated descriptor fails.
  - scope guard rejects `sources`/`maps` and out-of-range folders (REQ-SEC-01).
  - path re-check drops a hit outside allowed scope.
  - limit slice returns ≤ `limit` results; full count still audited intent (§3.6).
  - degraded flag mirrors `semantic_used` (inject a fake `recall_with_meta`).
  - empty/malformed input → structured error (REQ-ERR-01).
  - `_audit` invoked with op `"mcp-recall"` (spy/monkeypatch).
  - **handler isolation** → a tool body that raises returns a structured MCP error rather
    than propagating, via the shared wrapper (REQ-MCP-03, §7).
  - **wrapper-overhead bound** → measure the `vault_recall` path vs. a direct
    `recall_with_meta()` call against the same warm index and assert the delta ≤ 50 ms p50
    (SC-6, §3.9). Excludes index build; uses an injected fast recall to keep the
    measurement about wrapper overhead, not retrieval cost.
  - **`vault_status` is side-effect-free** → calling it does not trigger an index
    build/refresh (assert `index_status()` is used, not `recall_with_meta()`) (§3.10).
- **Protocol lane (`@unittest.skipUnless(MCP_AVAILABLE, …)`):**
  - server constructs, tools register, `vault_recall` over an in-process stdio session
    returns the cited envelope matching the CLI for the same query+filters (SC-1).
  - secret-tier query returns zero secret content (SC-2).
  - embedding-runtime-removed path returns lexical-only with `degraded=true` (SC-3).

Plus a `memory.py` unit test that `recall_with_meta()` returns the same results list as
`recall()` for identical args (parity, REQ-TOOL-05), and that `index_status()` reads
current state without refreshing/building the index (§3.10).

**`forge.config.json` command updates:**
- `testCommand` already auto-discovers `test_*.py` via `unittest discover` — **no change
  needed**; `tools/test_mcp_vault_server.py` is picked up automatically.
- `typeCheckCommand` is an explicit `py_compile` file list and **MUST be extended** to
  append `tools/mcp_vault_server.py tools/test_mcp_vault_server.py`. `py_compile` *compiles*
  (does not *import*) the module, so the absent `mcp` SDK at type-check time does not break
  it — provided all SDK import side-effects stay behind the `MCP_AVAILABLE` seam (§2).

## 9. Dependencies

- **External (new, isolated):** official MCP Python SDK (`mcp`), pinned in
  `tools/requirements-mcp.txt` (exact version pinned at implementation, mirroring
  `requirements-semantic.txt`). Not added to the stdlib-only test baseline.
- **Internal:** `tools/memory.py` (`recall_with_meta`, `index_status`, `RecallResult`,
  `INDEX_SCOPE_DEFAULT`, `EXEMPT_FOLDERS`, `_audit`). Transitively the semantic stack via
  the recall layer; the server imports `semantic` only for the `is_available()` degraded
  probe used by `vault_status` (§3.10).
- **Stdlib:** `json`, `hashlib` (descriptor hashing), `sys` (stdio).

## 10. Open Technical Questions

- **OQ-T1 (descriptor names):** final tool names (`vault_recall`, `vault_status`) and
  parameter names are proposed here; once chosen they are pinned (PRD OQ-A). Confirm
  naming against any harness conventions before pinning the `.lock`.
- **OQ-T2 (status freshness shape):** boolean `fresh` vs. exposing a last-build timestamp
  (PRD OQ-B) — decided at implementation; REQ-STAT-02 floor holds either way.
- **OQ-T3 (SDK API surface):** exact FastMCP import path / stdio-runner entry point pending
  the pinned SDK version (see §6 WARNING).
- **OQ-T4 (audit count semantics):** audit logs the post-slice served count; confirm this
  is preferred over the pre-slice retrieved count for observability.
