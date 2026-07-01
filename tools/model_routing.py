"""Sensitivity-aware, decide-only model router for paios (model-routing feature).

Single physical module for the whole feature (specs 00 & 01). This item (001) lands
the foundation types: enums, error hierarchy, frozen dataclasses, and constants. The
policy loader (02), candidate resolution (03), egress gate (04), audit writer (05), and
the public ``route()`` entry point (06) are added in later items.

Stdlib-only on the decision path (REQ-MAINT-01): no MCP SDK, no provider SDK.
"""
from __future__ import annotations

import dataclasses
import enum
import json
import os
import sys
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path

# Sibling-path shim so this module runs under the flat tools/ layout.
sys.path.insert(0, str(Path(__file__).resolve().parent))

# Upstream — stdlib-pure, unconditionally importable. memory.py is NOT modified; these are
# read-only import seams (05-audit-and-integration.md §2, memory.py:56/542/1652).
from memory import (  # noqa: E402
    SensitivityTier,   # canonical tier taxonomy — REQ-SEC-02; NO parallel enum
    _audit_path,       # audit.log path resolver — honors $PAIOS_REPO_ROOT
    _rotate_audit,     # shared rotation helper — single-sourced policy
)


# ---------------------------------------------------------------------------
# Enums (00 §2)
# ---------------------------------------------------------------------------
class TaskType(str, Enum):
    """The fixed, closed task-type enum (REQ-DIM-02). Subclasses ``str`` so values serialize
    directly into the audit record and policy-table lookups. A task_type outside this set is a
    contract violation — ``route()`` raises ``RouteInputError`` (REQ-ERR-01), never routed."""
    CODEGEN = "codegen"
    SUMMARIZE = "summarize"
    REASON = "reason"
    CLASSIFY = "classify"
    EXTRACT = "extract"
    CONVERSE = "converse"


class Outcome(str, Enum):
    """The ``RoutingDecision.outcome`` discriminator (tech-spec §3.3)."""
    ROUTED = "routed"                  # a usable chosen_model was selected
    REFUSED = "refused"                # no gate-eligible model
    NEEDS_APPROVAL = "needs_approval"  # a gated frontier candidate awaits human approval


class GateOutcome(str, Enum):
    """The egress gate's verdict, recorded for explainability (REQ-AUDIT-02)."""
    ALLOWED = "allowed"                # egress permitted
    BLOCKED = "blocked"                # egress denied → refusal
    NEEDS_APPROVAL = "needs_approval"  # egress conditional on human approval


# ---------------------------------------------------------------------------
# Error hierarchy (00 §7) — mirrors mcp_vault_server.VaultServerError (mcp_vault_server.py:43)
# ---------------------------------------------------------------------------
class RoutingError(Exception):
    """Base for all model-routing errors. ``code`` is the stable machine-readable tag;
    ``message`` is human-actionable and leak-free (no task content, no stack trace)."""
    code: str = "ROUTING_ERROR"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class RouteInputError(RoutingError):
    """A structurally malformed CALL (REQ-ERR-01): ``task`` is not a ``RouteTask``, or
    ``task_type`` is absent / not a ``TaskType`` member. No audit record is written. A
    tier-value problem is NOT this error — it fails closed with a record."""
    code = "ROUTE_INPUT_INVALID"


class PolicyConfigError(RoutingError):
    """The policy config is malformed or internally inconsistent (REQ-CFG-02) — a SETUP-time
    error, distinct from a per-call ``refused`` outcome. Detected on policy load."""
    code = "POLICY_CONFIG_INVALID"


# ---------------------------------------------------------------------------
# Dataclasses (00 §3–§5)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class RouteTask:
    """A unit of work to be routed (OQ-A, REQ-DIM-01/02/03). Frozen/hashable so identical
    inputs are trivially comparable for the determinism guarantee (REQ-ROUTE-05)."""

    task_type: TaskType
    requires_tools: frozenset[str] = frozenset()
    context_budget: int | None = None
    cost_budget: float | None = None
    latency_budget_ms: int | None = None
    eval_history: dict | None = None


@dataclass(frozen=True)
class RoutingDecision:
    """The single result type of ``route()`` (REQ-ROUTE-01). One shape for every outcome
    (REQ-AUDIT-02). ``chosen_model`` is usable for egress ONLY when ``outcome == ROUTED``."""

    outcome: Outcome
    chosen_model: str | None
    candidate_model: str | None
    tier: SensitivityTier
    task_type: TaskType
    gate: GateOutcome
    rationale: str
    dimensions: dict
    corr_id: str
    ts: str
    refusal_reason: str | None = None


@dataclass(frozen=True)
class RouteAuditRecord:
    """One ``op:"route"`` JSONL line built from a ``RoutingDecision`` and appended to the
    shared ``audit.log`` (05-audit-and-integration.md §2). Captures ONLY routing metadata —
    never raw task content / payload (REQ-AUDIT-04)."""
    ts: str
    op: str = "route"
    task_type: str = ""
    tier: str = ""
    chosen_model: str | None = None
    candidate_model: str | None = None
    gate: str = ""
    outcome: str = ""
    rationale: str = ""
    dimensions: dict | None = None
    corr_id: str = ""


# ---------------------------------------------------------------------------
# Constants (00 §8)
# ---------------------------------------------------------------------------
DEFAULT_POLICY_FILENAME: str = "routing_policy.json"   # alongside model_routing.py in tools/
POLICY_ENV_VAR: str = "PAIOS_ROUTING_POLICY"

# Recall-tool capability token — mirror of mcp_vault_server.py:113 (drift-guarded in item 008).
RECALL_TOOL_NAME: str = "vault_recall"

# Refusal reason codes — the RoutingDecision.refusal_reason / audit value space (00 §4).
REFUSAL_NO_ELIGIBLE_LOCAL: str = "no_eligible_local"      # REQ-GATE-02
REFUSAL_FALLBACK_EXHAUSTED: str = "fallback_exhausted"    # REQ-FALL-02
REFUSAL_FAIL_CLOSED: str = "fail_closed_no_local"         # REQ-GATE-05


# Public surface. ``route`` is added in item 006; do not list undefined names.
__all__ = [
    "SensitivityTier",
    "TaskType",
    "Outcome",
    "GateOutcome",
    "RoutingError",
    "RouteInputError",
    "PolicyConfigError",
    "RouteTask",
    "RoutingDecision",
    "RouteAuditRecord",
    "DEFAULT_POLICY_FILENAME",
    "POLICY_ENV_VAR",
    "RECALL_TOOL_NAME",
    "REFUSAL_NO_ELIGIBLE_LOCAL",
    "REFUSAL_FALLBACK_EXHAUSTED",
    "REFUSAL_FAIL_CLOSED",
]
