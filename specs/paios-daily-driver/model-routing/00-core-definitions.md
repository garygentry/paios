# 00 — Core Definitions (model-routing)

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> The shared type system, enums, constants, and error hierarchy for the sensitivity-aware
> model router. Every other spec document in this suite (`01`–`06`) binds to the definitions
> here and does **not** redefine them.
>
> model-routing ships a single, **stdlib-only** module `tools/model_routing.py` exposing a
> **decide-only** `route()` function and a frozen `RoutingDecision` type (tech-spec §1). Given
> a typed `RouteTask` and a caller-declared `SensitivityTier`, `route()` selects a model by a
> **policy over fixed dimensions** loaded from external JSON, **enforces the sensitivity-gated
> egress floor** (the negative-memory floor on model calls), and emits **exactly one audit
> record per call** to the existing paios `audit.log`. It **never** invokes a model, opens a
> socket, imports a provider SDK, or sends context (REQ-ROUTE-02, C-3).
>
> This document defines the **shapes**. The decision algorithm lives in `03-routing-engine.md`,
> the enforcement floor in `04-egress-gate.md`, the audit projection in
> `05-audit-and-integration.md`, and the policy schema in `02-policy-config.md`.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-ROUTE-01 | `route` returns a single `RoutingDecision` | 4 (`RoutingDecision`), 6 (`route` signature) |
| REQ-DIM-01 | Inspect the fixed dimension set | 3 (`RouteTask`), 5 (`dimensions` keys) |
| REQ-DIM-02 | Task type is a fixed closed enum | 2 (`TaskType`) |
| REQ-DIM-03 | Tool-access dimension | 3 (`RouteTask.requires_tools`) |
| REQ-API-01 | `route` + `RoutingDecision` importable | 6 (public surface) |
| REQ-AUDIT-02 | Audit record contents | 4 (`RoutingDecision`), 5 (`RouteAuditRecord`) |
| REQ-AUDIT-04 | No raw task content in the record | 5 (`dimensions` allow-list note) |
| REQ-SEC-02 | Reuse `SensitivityTier` taxonomy | 2 (reused enum) |
| REQ-ERR-01 | Malformed input → structured error | 7 (`RouteInputError`) |
| REQ-CFG-02 | Config error is a distinct setup error | 7 (`PolicyConfigError`) |
| OQ-A | Shape of `task` / `RoutingDecision` | 3, 4 |

## 1. Imports & module seam

`tools/model_routing.py` is **stdlib-only** on the decision path (REQ-MAINT-01, tech-spec §9).
It imports three existing symbols from the shipped, heavily-tested `memory.py` (which stays
**UNCHANGED** — `01-architecture-layout.md` §3, `05-audit-and-integration.md` §2):

```python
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

# Upstream — stdlib-pure, unconditionally importable (flat tools/ run dir). memory.py is
# NOT modified; these are read-only import seams (05-audit-and-integration.md §2).
from memory import (
    SensitivityTier,   # canonical tier taxonomy (memory.py:56) — REQ-SEC-02; NO parallel enum
    _audit_path,       # audit.log path resolver (memory.py:542) — honors $PAIOS_REPO_ROOT
    _rotate_audit,     # shared rotation helper (memory.py:1652) — single-sourced policy
)
```

> **No MCP SDK, no provider SDK, no `mcp_vault_server` hard import on the decision path.** The
> recall-tool capability token (`"vault_recall"`) is mirrored as a local constant with a
> drift-guard test rather than hard-imported, to keep the safety-floor module free of
> `mcp_vault_server`'s transitive guarded SDK probe (TQ-1, resolved in
> `05-audit-and-integration.md` §3). See `RECALL_TOOL_NAME` in §8.

## 2. Enums

### `TaskType` (REQ-DIM-02)

Closed, drawn verbatim from the pillar (`architecture/pillars/4-model-routing.md`). Any other
value is rejected as malformed input at `route()` entry (`RouteInputError`, §7; never silently
routed):

```python
class TaskType(str, Enum):
    """The fixed, closed task-type enum (REQ-DIM-02). Subclasses `str` so values serialize
    directly into the audit record and policy-table lookups. A task_type outside this set is
    a contract violation — `route()` raises `RouteInputError` (REQ-ERR-01), it is never routed."""
    CODEGEN = "codegen"
    SUMMARIZE = "summarize"
    REASON = "reason"
    CLASSIFY = "classify"
    EXTRACT = "extract"
    CONVERSE = "converse"
```

### `Outcome` — decision discriminator (tech-spec §3.3)

```python
class Outcome(str, Enum):
    """The `RoutingDecision.outcome` discriminator. Every `route()` path returns exactly one
    of these, making 'exactly one record, no silent routing' (REQ-AUDIT-01, REQ-OBS-01)
    structurally enforceable — one outcome value per return path."""
    ROUTED = "routed"                  # a usable chosen_model was selected
    REFUSED = "refused"                # no gate-eligible model (secret no-local / fallback exhausted)
    NEEDS_APPROVAL = "needs_approval"  # a gated frontier candidate awaits human approval
```

### `GateOutcome` — egress-gate verdict (REQ-AUDIT-02)

```python
class GateOutcome(str, Enum):
    """The egress gate's verdict, recorded for explainability (REQ-AUDIT-02 'gate outcome').
    Distinct from `Outcome`: `gate` describes what the enforcement floor decided about egress;
    `outcome` describes what the caller gets back. (See 04-egress-gate.md for the mapping.)"""
    ALLOWED = "allowed"                # egress permitted (open, or sensitive-local, or secret-local)
    BLOCKED = "blocked"                # egress denied → refusal (secret no-local, fallback exhausted)
    NEEDS_APPROVAL = "needs_approval"  # egress is conditional on human approval (sensitive→frontier)
```

### `SensitivityTier` — reused, NOT redefined (REQ-SEC-02)

`SensitivityTier` is imported from `memory.py` (`memory.py:56`) — `OPEN` / `SENSITIVE` /
`SECRET`. The router defines **no** parallel taxonomy. `memory.py` is stdlib-only and
unconditionally importable, so the import needs no guard.

```python
# from memory import SensitivityTier  (see §1)
#   SensitivityTier.OPEN      == "open"
#   SensitivityTier.SENSITIVE == "sensitive"
#   SensitivityTier.SECRET    == "secret"
```

> The "trusted / no-retention provider" property required for any `sensitive`-tier frontier
> route (REQ-GATE-03, security-posture §1) is expressed in **policy config** as the model
> `trusted` flag (`02-policy-config.md` §2) — it is **not** a router-local constant.

## 3. `RouteTask` — typed input (OQ-A, REQ-DIM-01/02/03)

```python
@dataclass(frozen=True)
class RouteTask:
    """A unit of work to be routed. Frozen/hashable so identical inputs are trivially
    comparable for the determinism guarantee (REQ-ROUTE-05). Carries the fixed routing
    dimensions the policy may inspect (REQ-DIM-01); `eval_history` is a read-only input
    snapshot the policy MAY read — the recording loop is out of scope (PRD §6).

    Validation note: `task_type` membership in `TaskType` is checked at `route()` ENTRY
    (REQ-ERR-01), not at construction, so a dict-built or deserialized task fails the same
    structured `RouteInputError` path (03-routing-engine.md §2)."""

    task_type: TaskType
    """The closed-enum task type (REQ-DIM-02). Drives the `by_task_type` policy override."""

    requires_tools: frozenset[str] = frozenset()
    """Tool-access capability tokens the task needs, e.g. {"vault_recall"} (REQ-DIM-03).
    When non-empty, eligible models are restricted to those with `tools: true` in policy
    (04-egress-gate.md candidate filtering). frozenset → hashable, order-independent."""

    context_budget: int | None = None
    """Max context window the task needs (tokens), or None for unconstrained. Dimension input."""

    cost_budget: float | None = None
    """Max acceptable cost for the call, or None. Dimension input (policy MAY use it)."""

    latency_budget_ms: int | None = None
    """Max acceptable latency in ms, or None. Dimension input (policy MAY use it)."""

    eval_history: dict | None = None
    """Read-only reliability/eval snapshot the policy MAY read (REQ-DIM-01). A free-form
    caller dict — an UNBOUNDED content surface; it is NEVER persisted verbatim. Only a bounded
    scalar summary (`eval_score`) is projected into the audit record (REQ-AUDIT-04, §5)."""
```

> **REQ-DIM-01 dimension coverage** (the inherited **REQ-DEF-08** dimension set). The fixed dimension set from the pillar maps to
> `RouteTask` fields plus the call context: **task type** (`task_type`), **sensitivity tier**
> (the `tier` argument to `route`), **tool access** (`requires_tools`), **context / cost /
> latency budget** (`context_budget` / `cost_budget` / `latency_budget_ms`), **reliability /
> eval-history** (`eval_history`), **fallback** (the `exclude` argument, §6), and
> **human-approval-before-sensitive-egress** (the gate + `approved_model` argument, §6 /
> `04-egress-gate.md`).

## 4. `RoutingDecision` — the result (OQ-A, REQ-ROUTE-01, REQ-AUDIT-02)

A **single** frozen dataclass with an `outcome` discriminator covers all three result kinds
(routed / refused / needs-approval), so every `route()` return path produces the same shape —
the structural basis for "exactly one record, no silent routing" (REQ-AUDIT-01, REQ-OBS-01).

```python
@dataclass(frozen=True)
class RoutingDecision:
    """The single result type of `route()` (REQ-ROUTE-01). One shape for every outcome
    (REQ-AUDIT-02). Importable by harnesses and the MCP layer (REQ-API-01, charter `exposes`).
    `chosen_model` is usable for egress ONLY when `outcome == ROUTED` — a `NEEDS_APPROVAL`
    decision is NOT usable until the caller re-calls with approval (03-routing-engine.md §5)."""

    outcome: Outcome
    """routed | refused | needs_approval — the result discriminator (§2)."""

    chosen_model: str | None
    """The selected model id when `outcome == ROUTED`; None for refused / needs_approval."""

    candidate_model: str | None
    """The gated frontier candidate when `outcome == NEEDS_APPROVAL`; None otherwise
    (REQ-GATE-03 — 'the candidate model identified')."""

    tier: SensitivityTier
    """The tier the decision was enforced against. For a fail-closed unknown/missing tier this
    is the most-restrictive resolved tier (SECRET-equivalent) — 04-egress-gate.md §4."""

    task_type: TaskType
    """The routed task's type (REQ-AUDIT-02 'core decision')."""

    gate: GateOutcome
    """The egress gate's verdict: allowed | blocked | needs_approval (REQ-AUDIT-02)."""

    rationale: str
    """Human-readable explanation of the choice (REQ-AUDIT-02 'rationale'; the charter's
    named field). E.g. "open-tier default frontier route" or "secret-tier: no eligible local"."""

    dimensions: dict
    """The dimension values that drove the choice — a FIXED scalar allow-list, never the raw
    `eval_history` dict (REQ-AUDIT-04; built per §5). For a secret-tier call it contains no
    context material whatsoever (SC-13)."""

    corr_id: str
    """uuid4 hex correlation id — ties this decision to the downstream model call and the audit
    entry (REQ-AUDIT-02 'correlation id'). The ONE permitted non-determinism, isolated to
    identity — it does NOT affect the decision (REQ-ROUTE-05, tech-spec §3.7)."""

    ts: str
    """ISO-8601 UTC timestamp of the decision (REQ-AUDIT-02 'timestamp')."""

    refusal_reason: str | None = None
    """Set when `outcome == REFUSED`: one of the `REFUSAL_*` constants (§8), e.g.
    "no_eligible_local" (REQ-GATE-02) or "fallback_exhausted" (REQ-FALL-02). None otherwise."""
```

### Outcome → field-population contract

| `outcome` | `chosen_model` | `candidate_model` | `gate` | `refusal_reason` |
|-----------|----------------|-------------------|--------|------------------|
| `ROUTED` | the model id | `None` | `ALLOWED` | `None` |
| `NEEDS_APPROVAL` | `None` | the frontier candidate | `NEEDS_APPROVAL` | `None` |
| `REFUSED` | `None` | `None` | `BLOCKED` | a `REFUSAL_*` constant |

This table is a hard invariant asserted in tests (`06-testing-strategy.md`).

## 5. `RouteAuditRecord` — the audit line (REQ-AUDIT-02/04)

The router owns its **own** routing-shaped JSONL record appended to the **shared** `audit.log`
(REQ-AUDIT-03). It reuses `memory.py`'s rotation helper but owns the record *shape* — consistent
with `audit.log` already being an `op`-discriminated JSONL with a distinct shape per op
(`05-audit-and-integration.md` §2). `memory.py` is **not** modified.

```python
@dataclass(frozen=True)
class RouteAuditRecord:
    """One `op:"route"` JSONL line. Built from a `RoutingDecision` and appended to the shared
    `audit.log` via `_audit_route` (05-audit-and-integration.md §2). Captures ONLY routing
    metadata — never raw task content / payload (REQ-AUDIT-04)."""
    ts: str
    op: str = "route"                       # the op discriminator — coexists with recall/index/eval
    task_type: str = ""
    tier: str = ""
    chosen_model: str | None = None
    candidate_model: str | None = None
    gate: str = ""                          # allowed | blocked | needs_approval
    outcome: str = ""                       # routed | refused | needs_approval
    rationale: str = ""
    dimensions: dict | None = None          # the §5 scalar allow-list, never raw eval_history
    corr_id: str = ""
```

### `dimensions` — fixed scalar allow-list (REQ-AUDIT-04, resolves TQ-2)

The `dimensions` field on **both** `RoutingDecision` and `RouteAuditRecord` MUST be built by
projecting `RouteTask` onto a **fixed allow-list of scalar keys**, never by copying the
caller-supplied `eval_history` dict verbatim. Because `eval_history` is a free-form caller dict
(§3), it is an unbounded content surface; the router extracts only a bounded scalar summary:

```python
# Built by a pure helper (05-audit-and-integration.md §4). Applies to ALL tiers; mandatory for
# secret (REQ-AUDIT-04, SC-13 — a secret-tier record carries no context material).
dimensions = {
    "context_budget":    task.context_budget,        # int | None
    "cost_budget":       task.cost_budget,            # float | None
    "latency_budget_ms": task.latency_budget_ms,      # int | None
    "requires_tools":    sorted(task.requires_tools), # list[str] of capability tokens
    "eval_score":        <bounded scalar>,            # float|str|None — NEVER the raw eval_history dict
}
```

> The exact `eval_score` derivation is fixed in `05-audit-and-integration.md` §4. The
> invariant here: `dimensions` contains only these five keys, each a scalar or list-of-scalar
> — no nested caller dict, no task payload.

## 6. Public surface — `route` signature (REQ-API-01)

```python
def route(
    task: RouteTask,
    tier: SensitivityTier,
    *,
    approved_model: str | None = None,
    exclude: frozenset[str] = frozenset(),
) -> RoutingDecision:
    """Decide-only model router (REQ-ROUTE-01/02). Selects a model by policy over fixed
    dimensions, enforces the sensitivity-gated egress floor, writes EXACTLY ONE audit record,
    and returns a RoutingDecision. NEVER invokes a model, opens a socket, or sends context.

    Args:
        task: The typed work item (§3). `task_type` membership is validated at entry.
        tier: Caller-declared sensitivity tier (REQ-ROUTE-03, C-4). Trusted and enforced
            against; NEVER inferred from content. A missing/unknown/ill-typed tier fails
            CLOSED to most-restrictive + records (REQ-GATE-05, 04-egress-gate.md §4).
        approved_model: For the approval hand-back (REQ-GATE-03): the human-approved frontier
            candidate from a prior `needs_approval` decision (03-routing-engine.md §5). An
            approved_model that does not match the gate-eligible candidate is ignored — approval
            cannot widen the egress boundary.
        exclude: Model ids to skip, used for fallback by re-call after a runtime failure
            (REQ-FALL-01, 03-routing-engine.md §4). Fallback stays within the tier's egress
            boundary; exhaustion → audited `refused` (REQ-FALL-02).

    Returns:
        A `RoutingDecision` (§4). Always — including refused / needs_approval — with exactly
        one audit record written (REQ-AUDIT-01, REQ-OBS-01).

    Raises:
        RouteInputError: the CALL is structurally malformed — `task` is not a `RouteTask`, or
            `task_type` is absent / not a `TaskType` member (REQ-ERR-01). No record is written
            (there is nothing coherent to record). A tier-VALUE problem does NOT raise — it
            fails closed and records (§7, 03-routing-engine.md §2).
        PolicyConfigError: the policy config is malformed / internally inconsistent
            (REQ-CFG-02) — a setup error distinct from a per-call refusal.
    """
```

Importable as:

```python
from model_routing import (
    route, RoutingDecision, RouteTask,
    TaskType, Outcome, GateOutcome,
    RoutingError, RouteInputError, PolicyConfigError,
)
# SensitivityTier is re-exported transitively from memory.py (the canonical owner).
```

## 7. Error hierarchy (REQ-ERR-01, REQ-CFG-02)

Mirrors the `mcp_vault_server.py` `VaultServerError` pattern (`mcp_vault_server.py:43`): a base
exception with a stable class-level `.code` attribute and a `message` set in `__init__`, so
each error carries a machine-readable tag and a leak-free, actionable message.

```python
class RoutingError(Exception):
    """Base for all model-routing errors. `code` is the stable machine-readable tag; `message`
    is human-actionable and leak-free (no task content, no stack trace)."""
    code: str = "ROUTING_ERROR"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class RouteInputError(RoutingError):
    """A structurally malformed CALL (REQ-ERR-01): `task` is not a `RouteTask`, or `task_type`
    is absent / not a member of the `TaskType` enum. A programming/contract error — no decision
    is produced and NO audit record is written (nothing coherent to record). NOTE: a tier-value
    problem is NOT this error — it fails closed with a record (03-routing-engine.md §2)."""
    code = "ROUTE_INPUT_INVALID"


class PolicyConfigError(RoutingError):
    """The policy config is malformed or internally inconsistent (REQ-CFG-02) — e.g. invalid
    JSON, missing `models`/`defaults`, or no `enabled` local model (making secret work
    unsatisfiable by construction). A SETUP-time error, distinct from a per-call `refused`
    outcome (REQ-GATE-02 remains the runtime backstop). Detected on policy load
    (02-policy-config.md §3)."""
    code = "POLICY_CONFIG_INVALID"
```

> **The malformed-call vs. tier-value boundary is a hard predicate** (tech-spec §3.11,
> resolves V-001): a broken **call** raises `RouteInputError` (no record); an uncertain
> **tier** fails closed to most-restrictive and **always writes one record** (REQ-GATE-05,
> SC-10, REQ-OBS-01). This is the only resolution consistent with SC-10's "missing/unknown
> tier … **and records it**" requirement. Enforced in `03-routing-engine.md` §2.

## 8. Constants

```python
# Policy config location (REQ-CFG-01, OQ-B). Override via $PAIOS_ROUTING_POLICY (mirrors the
# established $PAIOS_REPO_ROOT pattern). Resolved in 02-policy-config.md §3.
DEFAULT_POLICY_FILENAME: str = "routing_policy.json"   # alongside model_routing.py in tools/
POLICY_ENV_VAR: str = "PAIOS_ROUTING_POLICY"

# Recall-tool capability token (REQ-RECALL-01). Mirrored locally to keep the safety-floor
# module free of mcp_vault_server's transitive SDK probe; a drift-guard test asserts equality
# with mcp_vault_server.RECALL_TOOL_NAME (TQ-1 resolution — 05-audit-and-integration.md §3).
RECALL_TOOL_NAME: str = "vault_recall"

# Refusal reason codes — the `RoutingDecision.refusal_reason` / audit value space (§4).
REFUSAL_NO_ELIGIBLE_LOCAL: str = "no_eligible_local"      # REQ-GATE-02 (secret, no local)
REFUSAL_FALLBACK_EXHAUSTED: str = "fallback_exhausted"    # REQ-FALL-02 (exclude exhausts boundary)
REFUSAL_FAIL_CLOSED: str = "fail_closed_no_local"         # REQ-GATE-05 (unknown tier, no local)
```

## Dependencies

- Upstream, must already exist (shipped, **unchanged**): `memory.SensitivityTier`
  (`memory.py:56`), `memory._audit_path` (`memory.py:542`), `memory._rotate_audit`
  (`memory.py:1652`). Verified present at spec time.
- This is the foundation document — `01`–`06` depend on it; it depends on no other spec doc.

## Verification

- [ ] All enums (`TaskType`, `Outcome`, `GateOutcome`) carry exactly the members in §2;
      `TaskType` values match the pillar verbatim.
- [ ] `RouteTask` and `RoutingDecision` are `frozen=True` dataclasses with the fields in §3/§4.
- [ ] `SensitivityTier` is imported from `memory.py`, not redefined (REQ-SEC-02).
- [ ] The outcome→field-population table (§4) holds for every constructed `RoutingDecision`.
- [ ] `dimensions` contains only the five allow-listed scalar keys; no raw `eval_history`
      dict appears in any record (REQ-AUDIT-04).
- [ ] The error hierarchy (§7) each carries a stable `.code` and a leak-free `message`.
- [ ] The module imports cleanly with only the Python stdlib + `memory.py` available (no MCP
      SDK, no provider SDK).
