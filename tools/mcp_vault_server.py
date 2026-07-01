"""MCP vault server — a thin stdio protocol adapter over the semantic-recall layer.

Epic member of paios-daily-driver. This module is the ONLY place in the repo that
imports the MCP SDK; the import is a guarded seam (optional at test time) so the
core logic (descriptor builders, scope guard, path re-check, envelope shaping, the
error model, the audit call) is exercisable with the SDK absent. It introduces NO
recall logic — it consumes the shipped contract in tools/memory.py (REQ-TOOL-05,
REQ-MAINT-02). See specs 00-core-definitions / 01-architecture-layout.
"""

from __future__ import annotations

import hashlib
import json
import sys
from collections.abc import Callable
from functools import wraps
from pathlib import Path
from typing import Any, TypedDict, TypeVar

# Upstream recall layer — stdlib-pure, always importable (flat tools/ run dir).
from memory import (
    EXEMPT_FOLDERS,
    INDEX_SCOPE_DEFAULT,
    IndexError_,            # base recall-layer error; central mapping to RECALL_UNAVAILABLE (§7)
    IndexStats,             # status seam return type (03) — _derive_fresh annotation
    IndexUnavailableError,  # raised by the recall layer; mapped to ToolUnavailableError (§7)
    RecallResult,
    _audit,
    index_status,           # NEW read-only seam — 01-architecture-layout.md §3
    recall_with_meta,       # NEW public wrapper — 01-architecture-layout.md §3
    vault_root,             # to strip the vault-root prefix in the scope re-check (04 §4)
)
import semantic              # for is_available() degraded probe (vault_status only)

# MCP SDK import seam — present at runtime, optional at test time.
try:
    from mcp.server.fastmcp import FastMCP   # exact path pending pinned SDK — OQ-T3
    MCP_AVAILABLE: bool = True
except Exception:                            # SDK absent (test baseline) OR broken install
    FastMCP = None                           # type: ignore[assignment]
    MCP_AVAILABLE = False


# ---------------------------------------------------------------------------
# 7. Error model (REQ-ERR-01, REQ-ERR-02, REQ-MCP-03)
# ---------------------------------------------------------------------------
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
    ALLOWED_SCOPE (REQ-SEC-01, REQ-SEC-02). The secret/exempt floor at the boundary."""
    code = "SCOPE_REJECTED"


class ToolUnavailableError(VaultServerError):
    """The recall layer cannot satisfy the call — e.g. the index cannot be built
    (`IndexUnavailableError`, mapped here). Surfaced as a structured error with an
    actionable message (REQ-ERR-02). A missing embedding runtime is NOT this error —
    it degrades to lexical-only (REQ-DEGRADE-01)."""
    code = "RECALL_UNAVAILABLE"


# ---------------------------------------------------------------------------
# 5. Response envelopes (MCP-layer only — new)
# ---------------------------------------------------------------------------
class RecallEnvelope(TypedDict):
    """The `vault_recall` response. Every hit is cited via its `path`."""
    results: list[RecallResult]   # the 9-key projection, unchanged (REQ-TOOL-03)
    degraded: bool                # True == lexical-only (semantic_used == False) — REQ-TOOL-04
    count: int                    # number of results actually returned (post-limit slice)


class StatusEnvelope(TypedDict):
    """The `vault_status` response. Operational metadata ONLY (REQ-STAT-02)."""
    index_available: bool         # an index exists and is usable
    fresh: bool                   # index reconciled with the vault (from IndexStats) — OQ-T2
    degraded: bool                # semantic available (False) vs. lexical-only (True)


# ---------------------------------------------------------------------------
# 6. Constants & input model
# ---------------------------------------------------------------------------
# The allowed scope universe — the secret/exempt floor's positive set (REQ-SEC-02).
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


# ---------------------------------------------------------------------------
# 3. Recall-tool descriptor (REQ-TOOL-01, REQ-TOOL-02)
# ---------------------------------------------------------------------------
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


# ---------------------------------------------------------------------------
# 4. Status-tool descriptor (REQ-STAT-01, REQ-STAT-02)
# ---------------------------------------------------------------------------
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


# ---------------------------------------------------------------------------
# 8. Descriptor pinning constants (REQ-SEC-03, SC-4)
# ---------------------------------------------------------------------------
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
    demand so tests can assert stability across calls and re-check after mutating a builder.
    """
    return hashlib.sha256(_canonical_descriptor_bytes()).hexdigest()


class DescriptorDriftError(VaultServerError):
    """The live descriptor hash != the pinned hash in mcp_descriptors.lock (REQ-SEC-03, SC-4).
    Raised by assert_descriptors_pinned() at server start AND asserted in CI. A descriptor
    edit that forgets to re-pin the .lock fails loudly — no silent descriptor change."""
    code = "DESCRIPTOR_DRIFT"


# ---------------------------------------------------------------------------
# Security boundary (spec 04) — descriptor drift, scope guard, path re-check,
# handler isolation. All read-only; the server's independent secret/exempt floor.
# ---------------------------------------------------------------------------

# Recall-layer error types IndexError_ / IndexUnavailableError (imported at top) are caught
# and mapped to the structured RECALL_UNAVAILABLE error (04 §7). IndexUnavailableError
# subclasses IndexError_, so catching the base already covers IndexUnavailableError.


def assert_descriptors_pinned() -> None:
    """Assert the live tool-descriptor hash matches the pinned hash on disk (04 §2).

    Reads the pinned SHA-256 hex from DESCRIPTOR_LOCK_PATH and compares it, after
    .strip()-normalization, to the live DESCRIPTOR_HASH. A missing/unreadable lock is treated
    as drift (fail-closed): an un-pinned server must not start. Leak-free messages, no stack
    trace. (REQ-SEC-03, SC-4)
    """
    try:
        pinned = DESCRIPTOR_LOCK_PATH.read_text(encoding="utf-8").strip()
    except OSError as exc:
        raise DescriptorDriftError(
            f"descriptor lock unreadable at {DESCRIPTOR_LOCK_PATH.name}: {exc.strerror}; "
            f"re-pin with the procedure in 04-security-boundary.md §2"
        ) from None
    if pinned != DESCRIPTOR_HASH:
        raise DescriptorDriftError(
            f"tool-descriptor drift: pinned={pinned!r} != live={DESCRIPTOR_HASH!r}; "
            f"a descriptor changed without re-pinning. If intentional, re-pin the .lock "
            f"as a reviewed change (04-security-boundary.md §2)."
        )


def _schema_structural_core(schema: "dict[str, Any] | None") -> "dict[str, Any]":
    """Reduce a JSON input schema to the structural contract that governs client input (V-006).

    Keeps the constraints that actually bind callers — top-level `type`, `additionalProperties`,
    the sorted `required` set, and per-property `type` plus the enforcing keys we pin
    (`minimum`, `items.type`, `enum`) — and DROPS presentation-only keys (`title`,
    `description`, `default`) that FastMCP may add or omit when deriving the schema from the
    handler signature. Comparing the cores (not raw bytes) lets the pin assert the enforced
    contract without coupling to SDK presentation quirks.
    """
    schema = schema or {}
    props = schema.get("properties", {}) or {}
    core_props: dict[str, Any] = {}
    for name, spec in sorted(props.items()):
        spec = spec or {}
        kept = {k: spec[k] for k in ("type", "minimum", "maximum", "enum") if k in spec}
        items = spec.get("items")
        if isinstance(items, dict) and "type" in items:
            kept["items"] = {"type": items["type"]}
        core_props[name] = kept
    return {
        "type": schema.get("type", "object"),
        "additionalProperties": schema.get("additionalProperties", True),
        "required": sorted(schema.get("required", []) or []),
        "properties": core_props,
    }


def assert_recall_input_schema_pinned(recall_tool: Any) -> None:
    """Assert FastMCP's derived vault_recall input schema matches the pinned inputSchema (V-006).

    add_tool() derives the advertised wire schema from handle_recall's signature; the descriptor
    pin (assert_descriptors_pinned) only covers name+description. This closes that gap: the
    STRUCTURAL core (properties/type/required/additionalProperties + enforcing keys) advertised
    to clients must equal build_recall_descriptor()["inputSchema"], else startup fails closed —
    the same discipline as descriptor drift. Presentation-only keys (title/description) are
    normalized out via _schema_structural_core so this couples to the enforced contract, not SDK
    quirks. `recall_tool` is the Tool returned by FastMCP.add_tool; its derived schema is read
    from `.parameters` (FastMCP) with a `.inputSchema` fallback for other SDK shapes.
    """
    pinned = build_recall_descriptor()["inputSchema"]
    derived = getattr(recall_tool, "parameters", None)
    if derived is None:
        derived = getattr(recall_tool, "inputSchema", None)
    if not isinstance(derived, dict):
        # The SDK version did not expose the derived schema on the returned tool (or add_tool
        # returned None). We cannot compare, so we do NOT fail closed on a value we never read —
        # warn to stderr instead. ProtocolSchemaPinTest validates this path against the real SDK.
        print(
            "WARNING: mcp-vault could not read the derived vault_recall input schema from the "
            "FastMCP tool; pinned-schema assertion skipped (V-006). Verify SDK compatibility.",
            file=sys.stderr,
        )
        return
    if _schema_structural_core(derived) != _schema_structural_core(pinned):
        raise DescriptorDriftError(
            "advertised vault_recall input schema drifted from the pinned inputSchema: the "
            "FastMCP-derived schema no longer matches build_recall_descriptor() (V-006). "
            "Re-align handle_recall's signature with the pinned descriptor, or re-pin as a "
            "reviewed change (04-security-boundary.md §2)."
        )


def validate_scope(scope: "list[str] | None") -> tuple[str, ...]:
    """Validate and normalize a requested recall scope to a safe, allowed tuple (04 §3).

    None/absent ⇒ INDEX_SCOPE_DEFAULT. A provided scope MUST be a non-empty list of strings,
    every element a member of ALLOWED_SCOPE. Any exempt folder ("sources"/"maps") or
    out-of-range value is rejected — the single allow-list decision (requested - ALLOWED_SCOPE)
    covers both. Never returns a tuple containing an exempt folder. (REQ-SEC-01, REQ-SEC-02)

    Raises:
        ToolInputError: scope present but not a list of strings, or an empty list.
        ScopeRejectedError: any element names an exempt folder or a value outside ALLOWED_SCOPE.
    """
    if scope is None:
        return INDEX_SCOPE_DEFAULT
    if not isinstance(scope, list) or not all(isinstance(s, str) for s in scope):
        raise ToolInputError("scope must be an array of strings")
    if not scope:
        raise ToolInputError("scope, if provided, must be a non-empty array")
    requested = {s.strip() for s in scope}
    rejected = requested - ALLOWED_SCOPE          # catches "sources"/"maps" AND anything else
    if rejected:
        raise ScopeRejectedError(
            f"scope value(s) {sorted(rejected)!r} not permitted; "
            f"allowed scope is {sorted(ALLOWED_SCOPE)!r} "
            f"(exempt folders {sorted(EXEMPT_FOLDERS)!r} are never served)"
        )
    return tuple(sorted(requested))


def _log_scope_drop(count: int, folders: list[str]) -> None:
    """Write ONE leak-free stderr warning line for a defense-in-depth scope drop (04 §4).

    Carries ONLY the drop count and the offending top-level folder name(s) — never a full
    path, snippet, title, or any note-derived field (00 §7 leak-free rule). A drop firing in
    practice is a defect signal: the recall layer returned an out-of-scope hit.
    """
    print(
        f"WARNING: mcp-vault scope re-check dropped {count} out-of-scope hit(s) "
        f"from folder(s) {folders!r} (defense-in-depth; upstream invariant violated)",
        file=sys.stderr,
    )


def filter_hits_to_scope(
    hits: "list[RecallResult]",
    allowed_scope: tuple[str, ...],
) -> "list[RecallResult]":
    """Drop any hit whose path is not under an allowed scope folder (04 §4, defense-in-depth).

    A hit is KEPT only if its lifecycle folder is a member of allowed_scope. RecallResult.path
    is repo-relative and rooted at the vault dir (e.g. "knowledge/notes/x.md", memory.py:316),
    so the vault-root prefix ("knowledge/") is stripped before the lifecycle folder is compared
    — the prefix is derived from vault_root().name (honors PAIOS_REPO_ROOT), never hardcoded.
    Out-of-scope hits are DROPPED (order of kept hits preserved — no re-rank), and the drop is
    logged leak-free. Never raises — dropping is the safe action. RecallResult has no
    sensitivity field (memory.py:377); the floor is enforced structurally by path containment.
    """
    allowed = set(allowed_scope)
    vault_prefix = vault_root().name
    kept: "list[RecallResult]" = []
    dropped: list[str] = []
    for hit in hits:
        parts = hit["path"].split("/") if hit.get("path") else []
        if parts and parts[0] == vault_prefix:   # strip the "knowledge/" vault-root prefix
            parts = parts[1:]
        top = parts[0] if parts else ""
        if top in allowed:
            kept.append(hit)
        else:
            dropped.append(top or "<no-path>")
    if dropped:
        _log_scope_drop(count=len(dropped), folders=sorted(set(dropped)))
    return kept


# ---------------------------------------------------------------------------
# Structured MCP error result shape (OQ-T3) — _error_result / _is_error_result /
# _error_code share ONE shape. Pinned here: a dict {isError, code, message}.
# ---------------------------------------------------------------------------
def _error_result(code: str, message: str) -> "dict[str, Any]":
    """Construct the structured MCP error result carrying a stable code + leak-free message."""
    return {"isError": True, "code": code, "message": message}


def _is_error_result(result: "dict[str, Any]") -> bool:
    """True iff result is a structured error result (not a success envelope)."""
    return isinstance(result, dict) and result.get("isError") is True and "code" in result


def _error_code(result: "dict[str, Any]") -> str:
    """Return the stable machine-readable code carried by an error result."""
    return result["code"]


_F = TypeVar("_F", bound="Callable[..., dict[str, Any]]")


def isolated_handler(fn: _F) -> _F:
    """Wrap a tool handler so NO exception ever propagates out to FastMCP / the process (04 §7).

    Converts a raising handler into a STRUCTURED error result so the server stays available
    (REQ-MCP-03). VaultServerError subclasses surface their own .code; IndexUnavailableError /
    IndexError_ map to RECALL_UNAVAILABLE; anything else maps to the generic VAULT_SERVER_ERROR.
    Never catches BaseException (KeyboardInterrupt/SystemExit propagate). Never re-raises.
    """
    @wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> "dict[str, Any]":
        try:
            return fn(*args, **kwargs)
        except VaultServerError as exc:                       # already-structured (00 §7)
            return _error_result(exc.code, exc.message)
        except (IndexUnavailableError, IndexError_):          # central recall-layer mapping
            return _error_result(
                ToolUnavailableError.code,                    # "RECALL_UNAVAILABLE"
                "recall is unavailable: the index could not be built or opened",
            )
        except Exception:                                     # anything else — never propagate
            return _error_result(
                VaultServerError.code,                        # "VAULT_SERVER_ERROR"
                "an internal server error occurred handling the tool call",
            )
    return wrapper  # type: ignore[return-value]


# ---------------------------------------------------------------------------
# vault_recall handler pipeline (spec 02) — validate → scope-guard → recall →
# slice → degraded flag → path re-check → envelope → audit. No retrieval logic.
# ---------------------------------------------------------------------------
def _validate_recall_input(
    *,
    query: "str | None",
    tag: "str | None",
    type: "str | None",
    status: "str | None",
    scope: "list[str] | None",
    limit: "int | None",
) -> RecallToolInput:
    """Normalize + validate the raw tool arguments into a RecallToolInput (02 §2.1).

    `query` is normalized via .strip(); an empty/whitespace-only string is treated as ABSENT.
    At least one of {query, tag, type, status} must be present, else ToolInputError. Note the
    "after normalization" rule scopes to `query` only: tag/type/status are opaque match tokens
    passed through verbatim (02 §2.1), so a non-empty-but-whitespace filter counts as present. `scope`, if present, must be a list[str] (values validated by the scope
    guard, not here); `limit`, if present, must be a positive int. The status string is passed
    through verbatim — normalization happens downstream in _recall_with_meta (REQ-TOOL-05).
    Messages are actionable and leak-free (00 §7).
    """
    q = query.strip() if isinstance(query, str) else None
    q = q or None  # whitespace-only ⇒ None
    has_filter = any(v for v in (tag, type, status))
    if q is None and not has_filter:
        raise ToolInputError(
            "provide a query or at least one filter (tag/type/status)"
        )
    if scope is not None and not (
        isinstance(scope, list) and all(isinstance(s, str) for s in scope)
    ):
        raise ToolInputError("scope must be an array of strings")
    if limit is not None and (not isinstance(limit, int) or limit <= 0):
        raise ToolInputError("limit must be a positive integer")
    out: RecallToolInput = {}
    if q is not None:
        out["query"] = q
    if tag:
        out["tag"] = tag
    if type:
        out["type"] = type
    if status:
        out["status"] = status
    if scope is not None:
        out["scope"] = scope
    if limit is not None:
        out["limit"] = limit
    return out


def handle_recall(
    *,
    query: "str | None" = None,
    tag: "str | None" = None,
    type: "str | None" = None,
    status: "str | None" = None,
    scope: "list[str] | None" = None,
    limit: "int | None" = None,
) -> RecallEnvelope:
    """Run the `vault_recall` tool: validate → scope-guard → recall → slice → re-check →
    envelope → audit (spec 02 §2–§8). Returns the RecallEnvelope (00 §5).

    Registered with FastMCP wrapped by isolated_handler (04 §7), so it raises the typed
    errors of 00 §7 freely and does NOT catch-all itself (REQ-MCP-03).

    Raises:
        ToolInputError: entirely empty input or a malformed field (REQ-ERR-01).
        ScopeRejectedError: `scope` names an exempt/out-of-range folder (04 §3).
        ToolUnavailableError: the recall layer cannot build the index (REQ-ERR-02).
    """
    parsed = _validate_recall_input(
        query=query, tag=tag, type=type, status=status, scope=scope, limit=limit
    )
    scope_tuple = validate_scope(parsed.get("scope"))   # 04 §3 — may raise ScopeRejectedError
    try:
        results, _stats, semantic_used = recall_with_meta(
            parsed.get("query"),
            tag=parsed.get("tag"),
            type=parsed.get("type"),
            status=parsed.get("status"),
            scope=scope_tuple,           # the validated tuple — never the raw list
        )
    except (IndexUnavailableError, IndexError_) as exc:   # index cannot be built/opened
        raise ToolUnavailableError(
            "vault index is unavailable and could not be built; "
            "run `python3 tools/memory.py index` and retry"
        ) from exc
    limit = parsed.get("limit")
    degraded = not semantic_used                          # §5 — REQ-TOOL-04
    # 04 §4: the defense-in-depth re-check runs BEFORE the limit slice, so a legitimate drop
    # cannot under-serve — filter the full result set first, THEN take the head slice.
    filtered = filter_hits_to_scope(results, scope_tuple)  # §6 path re-check (pre-slice)
    served = filtered[:limit] if limit else filtered       # §4 head slice, order preserved
    envelope: RecallEnvelope = {
        "results": served,
        "degraded": degraded,
        "count": len(served),
    }
    _audit("mcp-recall", parsed.get("query"), len(served), scope_tuple)  # §8 best-effort
    return envelope


# ---------------------------------------------------------------------------
# vault_status handler (spec 03) — read-only operational signals, NO side
# effects, NO note-derived content. Reads only index_status() + is_available().
# ---------------------------------------------------------------------------
def _derive_fresh(stats: "IndexStats | None") -> bool:
    """Derive the `fresh` boolean from IndexStats WITHOUT refreshing (tech-spec §3.10, OQ-T2).

    `fresh` means: an index actually exists AND has been built (reconciled with the vault) —
    fresh == (stats is not None and stats.built_at > 0.0). A never-built index
    (built_at == 0.0) or an absent index (stats is None) is reported as fresh=False.
    `refreshed`/`deleted` are always 0 on the read-only index_status() path (memory.py:2482),
    so freshness is anchored on `built_at`, not this-run counters (03 §3.2).
    """
    return stats is not None and stats.built_at > 0.0


def handle_status() -> StatusEnvelope:
    """Build the read-only vault status envelope (REQ-STAT-01, REQ-STAT-02; spec 03 §2).

    Reports ONLY operational metadata: whether an index exists, whether it has been built, and
    whether recall is degraded to lexical-only. Runs NO recall query and triggers NO index
    build/refresh (tech-spec §3.10) — it reads signals exclusively through the read-only
    index_status() seam (01 §3.2) and a semantic.is_available() probe. Returns NO note
    contents, bodies, paths, or recalled material (REQ-STAT-02, 03 §6). Takes NO inputs.

    Registered with FastMCP wrapped by isolated_handler (04 §7); it carries no try/except of
    its own. A missing index is NOT an error — it is reported as index_available=False (03 §5).
    """
    stats = index_status()                            # read-only, no build/refresh (01 §3.2)
    index_available = stats is not None
    fresh = _derive_fresh(stats)                       # 03 §3.2
    degraded = not semantic.is_available()             # 03 §3.3 — probe, no query
    return StatusEnvelope(
        index_available=index_available,
        fresh=fresh,
        degraded=degraded,
    )


# ---------------------------------------------------------------------------
# stdio entry point (spec 01 §5) — the ONLY SDK touch-point besides the import
# seam. Constructs the FastMCP server, registers the two read-only tools (each
# wrapped by isolated_handler), and runs the stdio transport. NO network
# listener is ever opened (REQ-MCP-02): no host, port, or socket is configured.
# ---------------------------------------------------------------------------
def serve() -> None:
    """Construct the FastMCP server, register the two tools, run the stdio transport.

    Order (spec 01 §5, tech-spec §3.4 #1): assert_descriptors_pinned() FIRST — a descriptor
    drift refuses to start the server (REQ-SEC-03, SC-4) — THEN register vault_recall /
    vault_status (each wrapped by the shared handler-isolation decorator, 04 §7) using
    metadata sourced from the pinned builders (00 §3/§4) so the pinned hash governs the
    advertised surface, THEN run the stdio transport. NO network listener is ever opened
    (REQ-MCP-02): no host, port, or socket is configured anywhere. Fails hard if the MCP SDK
    is absent (MCP_AVAILABLE is False) — serve() is an entry point, not a library path.
    """
    if not MCP_AVAILABLE:
        raise RuntimeError("MCP SDK not installed; see tools/requirements-mcp.txt")
    assert_descriptors_pinned()                      # 04 §2 — drift refuses startup
    server = FastMCP("paios-vault")
    recall_descriptor = build_recall_descriptor()    # 00 §3 — pinned metadata
    status_descriptor = build_status_descriptor()    # 00 §4 — pinned metadata
    recall_tool = server.add_tool(
        isolated_handler(handle_recall),             # 02 + 04 §7 isolation
        name=recall_descriptor["name"],
        description=recall_descriptor["description"],
    )
    server.add_tool(
        isolated_handler(handle_status),             # 03 + 04 §7 isolation
        name=status_descriptor["name"],
        description=status_descriptor["description"],
    )
    # V-006: add_tool derives the advertised input schema from handle_recall's signature;
    # the descriptor pin only governs name+description. Assert the derived schema matches the
    # pinned inputSchema so the served input contract cannot silently drift from the pin.
    assert_recall_input_schema_pinned(recall_tool)
    server.run()                                     # stdio transport — no host/port/socket


if __name__ == "__main__":
    serve()
