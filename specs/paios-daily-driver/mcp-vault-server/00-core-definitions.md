# 00 — Core Definitions (mcp-vault-server)

> Feature: `mcp-vault-server` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> The shared type system, constants, response shapes, and error definitions for the MCP
> vault server. Every other spec document in this suite (`02`–`05`) binds to the
> definitions here and does **not** redefine them.
>
> This feature is a thin **protocol adapter** over the shipped semantic-recall layer
> (`tools/memory.py`). It introduces **no recall logic** (REQ-TOOL-05, REQ-MAINT-02). It
> **consumes** the established recall contract — `RecallResult` (the 9-key cited hit shape),
> `INDEX_SCOPE_DEFAULT`, `EXEMPT_FOLDERS`, `_audit`, and the two new public wrappers this
> feature adds to `memory.py` (`recall_with_meta`, `index_status` — defined in
> `01-architecture-layout.md`). Those upstream types are reused **as-is**; this document
> adds only what the MCP layer introduces: descriptor builders, the response envelopes, the
> server-local error model, and the pinning/availability constants. All MCP-SDK code is
> isolated in the new `tools/mcp_vault_server.py`; `memory.py` stays Python-3-stdlib-only
> (REQ-MAINT-01, C-2 — see `01-architecture-layout.md`).

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-TOOL-01 | Exactly one recall tool wrapping `recall` | 3 (`build_recall_descriptor`) |
| REQ-TOOL-02 | Recall inputs: query + filters + scope + limit | 3 (input schema), 6 (`RecallToolInput`) |
| REQ-TOOL-03 | Output is the cited 9-key `RecallResult` shape | 2 (consumed types), 5 (`RecallEnvelope`) |
| REQ-TOOL-04 | Degraded-mode flag in the response envelope | 5 (`RecallEnvelope.degraded`) |
| REQ-STAT-01 | Read-only status tool: freshness + degraded | 4 (`build_status_descriptor`), 5 (`StatusEnvelope`) |
| REQ-STAT-02 | Status returns operational metadata only | 5 (`StatusEnvelope` — no contents/paths) |
| REQ-ERR-01 | Empty/malformed input → structured error | 7 (`ToolInputError`) |
| REQ-ERR-02 | Unsatisfiable recall → structured error | 7 (`ToolUnavailableError`) |
| REQ-SEC-01 | Secret-tier floor re-asserted at the boundary | 7 (`ScopeRejectedError`), refs `04` |
| REQ-SEC-02 | Exempt-folder rule honored | 6 (`ALLOWED_SCOPE`), 7 (`ScopeRejectedError`) |
| REQ-SEC-03 | Pinned, content-hashed descriptors | 8 (`DESCRIPTOR_HASH`, `DescriptorDriftError`) |
| REQ-MCP-03 | A tool-call error never crashes the process | 7 (error model → structured results) |
| SC-4 | Descriptor drift fails loudly | 8 (`DescriptorDriftError`) |

## 1. Imports & module seam

`tools/mcp_vault_server.py` is the **only** module that imports the MCP SDK. The import is a
**hard** seam at server start (the module is an entry point, not a library) but is made
**optional for tests** through a guarded probe, mirroring the `semantic` seam in
`memory.py` (`semantic-recall/00` §1.1):

```python
import hashlib
import json
import sys
from pathlib import Path
from typing import Any, Literal, TypedDict

# Upstream recall layer — stdlib-pure, always importable (flat tools/ run dir).
from memory import (
    EXEMPT_FOLDERS,
    INDEX_SCOPE_DEFAULT,
    IndexUnavailableError,  # raised by the recall layer; mapped to ToolUnavailableError (§7)
    Origin,                 # Literal["lexical","semantic","both"] — RecallResult.origin (memory.py:373)
    RecallResult,
    _audit,
    index_status,           # NEW read-only seam — 01-architecture-layout.md §3
    recall_with_meta,       # NEW public wrapper — 01-architecture-layout.md §3
)
# NOTE: `IndexError_` (base of IndexUnavailableError) is import-guarded separately in
# `04-security-boundary.md` §7 — it is the central error-mapping site, not imported here.
import semantic              # for is_available() degraded probe (vault_status only, §3.10 tech-spec)

# MCP SDK import seam — present at runtime, optional at test time.
try:
    from mcp.server.fastmcp import FastMCP   # exact path pending pinned SDK — OQ-T3, see WARNING
    MCP_AVAILABLE: bool = True
except Exception:                            # SDK absent (test baseline) OR broken install
    FastMCP = None                           # type: ignore[assignment]
    MCP_AVAILABLE = False
```

> **`MCP_AVAILABLE` (bool):** `True` only when the MCP SDK imported cleanly. It gates the
> **protocol test lane** (`@unittest.skipUnless(MCP_AVAILABLE, …)` — `05-testing-strategy.md`)
> so the core lane runs with the SDK absent. The **core logic** (descriptor builders, scope
> guard, path re-check, envelope shaping, error model) MUST NOT touch `FastMCP`, so it is
> exercisable without the SDK installed.
>
> **WARNING / verify-before-implement (OQ-T3, tech-spec §6):** the official MCP Python SDK
> (`mcp`) is **not yet a dependency** anywhere in the repo. The `from mcp.server.fastmcp
> import FastMCP` path and the stdio-runner entry point (§ `01` §4) MUST be confirmed against
> the installed SDK version when `tools/requirements-mcp.txt` is first resolved. If the import
> path differs, fix it **only** inside this seam — nothing else imports the SDK.

## 2. Consumed upstream types (defined in `memory.py`, reused as-is)

These are **not** redefined here. The server binds to them by import; this section records
the exact shape it relies on so downstream docs can reference fields precisely.

### `RecallResult` (TypedDict — `memory.py:377`)

The stable 9-key cited-hit contract emitted per hit. Returned verbatim by the recall tool
(REQ-TOOL-03; v1 returns snippets verbatim, PRD §6). The server **projects every key
through unchanged** — it does not add, drop, or rewrite keys:

```python
class RecallResult(TypedDict):
    path: str               # repo-relative source note — the citation target, never absent
    title: str | None       # note H1, or None
    snippet: str            # displayed excerpt
    type: str | None        # frontmatter `type`, or None
    status: str | None      # first `status/*` tag, or None
    created: str | None     # frontmatter `created` (YYYY-MM-DD), or None
    score: float            # fused RRF score (ordering, not magnitude, is meaningful)
    markers: list[str]      # zero or more raw MARKER_* strings
    origin: Origin          # "lexical" | "semantic" | "both"
```

> **`Origin`** is `memory.Origin = Literal["lexical", "semantic", "both"]` (`memory.py:373`),
> imported in §1 alongside `RecallResult`. It is listed in the consumed-symbols table below;
> the server never constructs it — it flows through unchanged from the recall layer.

### `IndexStats` (frozen dataclass — `memory.py:443`)

Read (never constructed) by the server. `vault_status` derives `fresh` from it via the
read-only `index_status()` seam (`03-status-tool.md`). Relevant fields:

```python
@dataclass(frozen=True)
class IndexStats:
    indexed: int            # notes present after refresh
    refreshed: int          # notes re-indexed this run
    deleted: int            # notes removed this run
    skipped_exempt: int     # notes in sources/maps skipped
    skipped_secret: int     # notes excluded by sensitivity: secret
    built_at: float         # meta.built_at epoch seconds
    scope: tuple[str, ...]  # the indexed scope tuple
```

### Other consumed symbols

| Symbol | Kind | Used for |
|--------|------|----------|
| `Origin` | `Literal["lexical","semantic","both"]` (`memory.py:373`) | `RecallResult.origin` annotation |
| `IndexUnavailableError` | exception (`memory.py:221`) | mapped to `ToolUnavailableError` (§7) |
| `INDEX_SCOPE_DEFAULT` | `("inbox","notes","archive")` | the allowed scope universe (§6) |
| `EXEMPT_FOLDERS` | `frozenset({"sources","maps"})` | scope-guard rejection set (`04`) |
| `_audit(op, query, hits, scope)` | function | MCP-sourced audit marker (`02`) |
| `recall_with_meta(...)` | NEW public wrapper | the recall call (`02`) |
| `index_status()` | NEW read-only helper | status signal (`03`) |
| `semantic.is_available()` | function (`semantic.py:165`) | degraded probe (`03`) |

## 3. Recall-tool descriptor (REQ-TOOL-01, REQ-TOOL-02)

The descriptor is produced by a **pure builder function** so the hashed bytes (§8) are the
single source of truth even under FastMCP's high-level API (tech-spec §3.8). The builder
takes no I/O and is deterministic:

```python
RECALL_TOOL_NAME: str = "vault_recall"   # OQ-T1 — pinned name; changing it re-pins the .lock

def build_recall_descriptor() -> dict[str, Any]:
    """Return the canonical `vault_recall` tool descriptor.

    The descriptor is (name, description, JSON input schema). It is serialized to canonical
    JSON and SHA-256-pinned (§8). MUST be pure/deterministic — no env reads, no clock, no
    ordering nondeterminism — so the hash is stable. (REQ-TOOL-01, REQ-TOOL-02, REQ-SEC-03)
    """
    return {
        "name": RECALL_TOOL_NAME,
        "description": (
            "Recall cited notes from the local vault (semantic + lexical hybrid). "
            "Returns the same cited hits the `memory.py recall` CLI returns. "
            "Read-only; never serves secret-tier notes."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query":  {"type": "string",
                           "description": "Free-text query; empty/absent ⇒ filter-only recall."},
                "tag":    {"type": "string", "description": "Exact tag membership."},
                "type":   {"type": "string", "description": "Frontmatter `type`."},
                "status": {"type": "string",
                           "description": "Bare (`seed`) or prefixed (`status/seed`)."},
                "scope":  {"type": "array", "items": {"type": "string"},
                           "description": "Subset of [\"inbox\",\"notes\",\"archive\"]. "
                                          "Any other value is rejected."},
                "limit":  {"type": "integer", "minimum": 1,
                           "description": "Max results returned (post-recall slice)."},
            },
            "additionalProperties": False,
        },
    }
```

> **No `required` array.** At least one of `query` or a filter must be present, but that is a
> cross-field rule the JSON-Schema `required` keyword cannot express; it is enforced in the
> handler (`ToolInputError`, §7; `02-recall-tool.md` §3). Recording it in the schema as
> `required` would wrongly reject valid filter-only calls.

## 4. Status-tool descriptor (REQ-STAT-01, REQ-STAT-02)

```python
STATUS_TOOL_NAME: str = "vault_status"   # OQ-T1 — pinned name

def build_status_descriptor() -> dict[str, Any]:
    """Return the canonical `vault_status` tool descriptor (no inputs).

    Operational status only: index availability/freshness + degraded mode. Returns NO note
    contents, bodies, paths, or recalled material (REQ-STAT-02). Pure/deterministic (§8).
    """
    return {
        "name": STATUS_TOOL_NAME,
        "description": (
            "Report vault index operational status: availability, freshness, and whether "
            "recall is degraded to lexical-only. Returns no note contents or paths."
        ),
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    }
```

## 5. Response envelopes (MCP-layer only — new)

Both envelopes are plain `TypedDict`s serialized to JSON by the handler. They are the
**MCP-layer wire shape**; they are NOT part of the upstream `memory.py` contract.

```python
class RecallEnvelope(TypedDict):
    """The `vault_recall` response (tech-spec §4). Every hit is cited via its `path`."""
    results: list[RecallResult]   # the 9-key projection, unchanged (REQ-TOOL-03)
    degraded: bool                # True == lexical-only (semantic_used == False) — REQ-TOOL-04
    count: int                    # number of results actually returned (post-limit slice)


class StatusEnvelope(TypedDict):
    """The `vault_status` response (tech-spec §4). Operational metadata ONLY (REQ-STAT-02)."""
    index_available: bool         # an index exists and is usable
    fresh: bool                   # index reconciled with the vault (from IndexStats) — OQ-T2
    degraded: bool                # semantic available (False) vs. lexical-only (True)
```

> **REQ-STAT-02 floor:** `StatusEnvelope` carries **no** `results`, `path`, `snippet`, or any
> note-derived field. The status handler MUST construct it only from `index_status()` and
> `semantic.is_available()` — never from a recall (`03-status-tool.md` §3).
>
> **OQ-T2 (freshness shape):** `fresh` is modeled as a boolean here. Implementation MAY
> instead expose a last-build timestamp (PRD OQ-B); either way the REQ-STAT-02 floor holds
> and the field name `fresh` is part of the pinned descriptor only insofar as `vault_status`
> takes no inputs — the **output** envelope is not hashed, so this remains an open
> implementation choice that does not affect the descriptor lock.

## 6. Constants & input model

```python
# The allowed scope universe — the secret/exempt floor's positive set (REQ-SEC-02, tech-spec §3.5).
# A request `scope` may only be a SUBSET of this; anything else (incl. EXEMPT_FOLDERS members
# "sources"/"maps") is rejected by the scope guard (04-security-boundary.md §3).
ALLOWED_SCOPE: frozenset[str] = frozenset(INDEX_SCOPE_DEFAULT)   # {"inbox","notes","archive"}

WRAPPER_OVERHEAD_BUDGET_MS: float = 50.0   # SC-6 / tech-spec §3.9 — max p50 wrapper overhead


class RecallToolInput(TypedDict, total=False):
    """Parsed/validated `vault_recall` arguments (all optional at the schema level; the
    cross-field 'at least one of query|filter' rule is enforced in the handler — §7)."""
    query: str
    tag: str
    type: str
    status: str
    scope: list[str]
    limit: int
```

## 7. Error model (REQ-ERR-01, REQ-ERR-02, REQ-MCP-03)

The server defines a small exception hierarchy. **No exception ever propagates out of a
tool handler** — the shared handler-isolation wrapper (`04-security-boundary.md` §7) catches
**every** exception and converts it into a **structured MCP error result**, so a single bad
call never crashes the process (REQ-MCP-03, SC — `05` handler-isolation test). Structured
errors carry a stable `code` and an actionable, **leak-free** `message` (no stack trace, no
note content — REQ-ERR-01).

```python
class VaultServerError(Exception):
    """Base for all server-local errors. `code` is the stable machine-readable tag carried
    into the structured MCP error result; `message` is human-actionable and leak-free."""
    code: str = "VAULT_SERVER_ERROR"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class ToolInputError(VaultServerError):
    """Empty or malformed tool input (REQ-ERR-01). E.g. an entirely empty `vault_recall`
    call (no query and no filter), a non-array `scope`, or `limit <= 0`."""
    code = "TOOL_INPUT_INVALID"


class ScopeRejectedError(VaultServerError):
    """A `scope` value names an exempt folder ("sources"/"maps") or anything outside
    ALLOWED_SCOPE (REQ-SEC-01, REQ-SEC-02). The secret/exempt floor at the boundary —
    04-security-boundary.md §3. The server never passes such a scope downstream."""
    code = "SCOPE_REJECTED"


class ToolUnavailableError(VaultServerError):
    """The recall layer cannot satisfy the call — e.g. the index cannot be built
    (`IndexUnavailableError` from memory.py:221, mapped here). Surfaced as a structured
    error with an actionable message (REQ-ERR-02). NOTE: a missing embedding runtime is NOT
    this error — it degrades to lexical-only (REQ-DEGRADE-01), never an error."""
    code = "RECALL_UNAVAILABLE"
```

> **Mapping rule (`02-recall-tool.md` §6, `03-status-tool.md` §5):** `IndexUnavailableError`
> and `IndexError_` from the recall layer map to `ToolUnavailableError`. Everything else that
> the recall layer itself does not already degrade (it degrades embedding failures internally,
> tech-spec §3.7) is caught by the shared wrapper as a generic `VAULT_SERVER_ERROR` rather
> than propagating.

## 8. Descriptor pinning constants (REQ-SEC-03, SC-4)

The pinned hash is the trust anchor against tool-poisoning. Full mechanism (canonical JSON,
the `.lock` file, the startup + CI assertions) is in `04-security-boundary.md` §2; the
constants and the drift error live here so all docs reference one definition.

```python
DESCRIPTOR_LOCK_PATH: Path = Path(__file__).resolve().parent / "mcp_descriptors.lock"

def _canonical_descriptor_bytes() -> bytes:
    """Serialize BOTH descriptors to canonical JSON for hashing (tech-spec §3.4).

    Canonical form: a list [recall_descriptor, status_descriptor] dumped with
    sort_keys=True, separators=(",", ":"), ensure_ascii=True. Deterministic byte output —
    the SAME bytes every run for an unchanged descriptor."""
    payload = [build_recall_descriptor(), build_status_descriptor()]
    return json.dumps(payload, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=True).encode("utf-8")

DESCRIPTOR_HASH: str = hashlib.sha256(_canonical_descriptor_bytes()).hexdigest()


def _recompute_descriptor_hash() -> str:
    """Re-derive the canonical descriptor hash from the live builder functions.

    Identical computation to the module-level `DESCRIPTOR_HASH` constant, but callable on
    demand so tests can assert stability across calls and re-check after mutating a builder
    (`05-testing-strategy.md` §3.1, `DescriptorPinTest`). `DESCRIPTOR_HASH` captures this value
    once at import; this function recomputes it from the current `build_*_descriptor()` output.
    """
    return hashlib.sha256(_canonical_descriptor_bytes()).hexdigest()


class DescriptorDriftError(VaultServerError):
    """The live descriptor hash != the pinned hash in mcp_descriptors.lock (REQ-SEC-03, SC-4).
    Raised by assert_descriptors_pinned() at server start AND asserted in CI. A descriptor
    edit that forgets to re-pin the .lock fails loudly — no silent descriptor change."""
    code = "DESCRIPTOR_DRIFT"
```

## Dependencies

- Upstream, must already exist (semantic-recall, **complete**): `memory.RecallResult`,
  `IndexStats`, `INDEX_SCOPE_DEFAULT`, `EXEMPT_FOLDERS`, `_audit`, `IndexUnavailableError`,
  `semantic.is_available`. **Added by this feature** (see `01-architecture-layout.md` §3):
  `memory.recall_with_meta`, `memory.index_status`.
- The MCP Python SDK (`mcp`) — isolated, optional at test time (`01` §4).

## Verification

- [ ] `build_recall_descriptor()` / `build_status_descriptor()` are pure (no I/O, no clock)
      and return the schemas in §3 / §4.
- [ ] `DESCRIPTOR_HASH` is stable across repeated process runs for an unchanged descriptor.
- [ ] `RecallEnvelope` / `StatusEnvelope` carry exactly the keys in §5 (status carries no
      note-derived field — REQ-STAT-02).
- [ ] The error hierarchy in §7 each carries a stable `code` and a leak-free `message`.
- [ ] The module imports cleanly with the MCP SDK **absent** (`MCP_AVAILABLE == False`) so
      the core test lane runs (`05-testing-strategy.md`).
