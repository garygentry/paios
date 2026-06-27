"""MCP vault server — a thin stdio protocol adapter over the semantic-recall layer.

Epic member of paios-daily-driver. This module is the ONLY place in the repo that
imports the MCP SDK; the import is a guarded seam (optional at test time) so the
core logic (descriptor builders, scope guard, path re-check, envelope shaping, the
error model, the audit call) is exercisable with the SDK absent. It introduces NO
recall logic — it consumes the shipped contract in tools/memory.py (REQ-TOOL-05,
REQ-MAINT-02). See specs 00-core-definitions / 01-architecture-layout.
"""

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
    Origin,                 # Literal["lexical","semantic","both"] — RecallResult.origin
    RecallResult,
    _audit,
    index_status,           # NEW read-only seam — 01-architecture-layout.md §3
    recall_with_meta,       # NEW public wrapper — 01-architecture-layout.md §3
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
