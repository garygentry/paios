"""Sensitivity-aware, decide-only model router for paios (model-routing feature).

Single physical module for the whole feature (specs 00 & 01). This item (001) lands
the foundation types: enums, error hierarchy, frozen dataclasses, and constants. The
policy loader (02), candidate resolution (03), egress gate (04), audit writer (05), and
the public ``route()`` entry point (06) are added in later items.

Stdlib-only on the decision path (REQ-MAINT-01): no MCP SDK, no provider SDK.
"""
from __future__ import annotations

import json
import os
import sys
import uuid
from dataclasses import dataclass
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
# Policy dataclasses (02 §1.4) — internal, not part of the public surface
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class ModelEntry:
    """One entry of the policy ``models`` array (02 §1.1). Frozen/hashable so the cached
    ``Policy`` is immutable for the process lifetime and deterministic to iterate."""
    id: str
    hosted: bool
    trusted: bool
    tools: bool
    enabled: bool


@dataclass(frozen=True)
class TierRoute:
    """A per-tier route proposal (02 §1.2). ``fallback`` is a tuple preserving declared order.
    ``frontier_candidate`` is set only for the ``sensitive`` tier (REQ-GATE-03)."""
    primary: str
    fallback: tuple[str, ...] = ()
    frontier_candidate: str | None = None


@dataclass(frozen=True)
class Policy:
    """The fully-parsed, validated, immutable policy table (02 §5). Held in the
    process-lifetime cache (02 §4). ``models`` preserves declared array order — the
    deterministic tie-break for candidate resolution. ``model_index`` / ``model_order``
    are derived at load for O(1) lookup on the hot path (REQ-PERF-01)."""
    models: tuple[ModelEntry, ...]
    defaults: dict[str, TierRoute]
    by_task_type: dict[str, dict[str, TierRoute]]
    model_index: dict[str, ModelEntry]
    model_order: dict[str, int]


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


# ---------------------------------------------------------------------------
# Policy loader / validator / cache (02 §3–§5)
# ---------------------------------------------------------------------------
_TIER_VALUES: tuple[str, ...] = tuple(t.value for t in SensitivityTier)
_TASK_TYPE_VALUES: frozenset[str] = frozenset(t.value for t in TaskType)


def _policy_path() -> Path:
    """Resolve the policy file path (02 §3.1, REQ-CFG-01).

    Precedence: ``$PAIOS_ROUTING_POLICY`` (when set and non-empty) else
    ``DEFAULT_POLICY_FILENAME`` alongside this module. Does NOT read the file.
    """
    override = os.environ.get(POLICY_ENV_VAR)
    if override:
        return Path(override)
    return Path(__file__).resolve().parent / DEFAULT_POLICY_FILENAME


def _load_policy_file(path: Path) -> dict:
    """Read and JSON-parse the policy file (02 §3.2).

    EVERY failure — missing/unreadable file, bad encoding, malformed JSON, or a
    non-object top-level — raises ``PolicyConfigError`` with a leak-free message naming
    the path. Never returns a partial or defaulted policy.
    """
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise PolicyConfigError(f"routing policy not readable at {path}: {exc}") from exc
    try:
        raw = json.loads(text)
    except (json.JSONDecodeError, ValueError) as exc:
        raise PolicyConfigError(f"routing policy at {path} is not valid JSON: {exc}") from exc
    if not isinstance(raw, dict):
        raise PolicyConfigError(
            f"routing policy at {path} must be a JSON object, got {type(raw).__name__}"
        )
    return raw


def _parse_tier_route(obj: object, path: Path, where: str) -> TierRoute:
    """Parse+shape-check one tier-route object into a ``TierRoute`` (02 §1.2)."""
    if not isinstance(obj, dict):
        raise PolicyConfigError(f"routing policy at {path}: {where} must be an object")
    primary = obj.get("primary")
    if not isinstance(primary, str) or not primary:
        raise PolicyConfigError(
            f"routing policy at {path}: {where} must have a non-empty string 'primary'"
        )
    fallback_raw = obj.get("fallback", [])
    if not isinstance(fallback_raw, list) or not all(
        isinstance(x, str) and x for x in fallback_raw
    ):
        raise PolicyConfigError(
            f"routing policy at {path}: {where}.fallback must be a list of non-empty strings"
        )
    fc = obj.get("frontier_candidate")
    if fc is not None and (not isinstance(fc, str) or not fc):
        raise PolicyConfigError(
            f"routing policy at {path}: {where}.frontier_candidate must be a non-empty string"
        )
    return TierRoute(primary=primary, fallback=tuple(fallback_raw), frontier_candidate=fc)


def _validate_policy(raw: dict, path: Path) -> Policy:
    """Validate raw policy JSON (structure S1–S5 + consistency C1–C3) and return a frozen
    ``Policy`` (02 §5). All failures raise ``PolicyConfigError`` (code POLICY_CONFIG_INVALID)."""
    # S1: models is a non-empty list of well-typed entries.
    models_raw = raw.get("models")
    if not isinstance(models_raw, list) or not models_raw:
        raise PolicyConfigError(f"routing policy at {path}: 'models' must be a non-empty list")
    models: list[ModelEntry] = []
    for i, m in enumerate(models_raw):
        if not isinstance(m, dict):
            raise PolicyConfigError(f"routing policy at {path}: models[{i}] must be an object")
        mid = m.get("id")
        if not isinstance(mid, str) or not mid:
            raise PolicyConfigError(
                f"routing policy at {path}: models[{i}].id must be a non-empty string"
            )
        for flag in ("hosted", "trusted", "tools", "enabled"):
            if not isinstance(m.get(flag), bool):
                raise PolicyConfigError(
                    f"routing policy at {path}: models[{i}].{flag} must be a bool"
                )
        models.append(
            ModelEntry(
                id=mid,
                hosted=m["hosted"],
                trusted=m["trusted"],
                tools=m["tools"],
                enabled=m["enabled"],
            )
        )

    # S2: unique ids.
    model_index: dict[str, ModelEntry] = {}
    for m in models:
        if m.id in model_index:
            raise PolicyConfigError(
                f"routing policy at {path}: duplicate model id '{m.id}'"
            )
        model_index[m.id] = m
    model_order = {m.id: i for i, m in enumerate(models)}

    # S3: defaults has all three tiers, each a tier-route.
    defaults_raw = raw.get("defaults")
    if not isinstance(defaults_raw, dict):
        raise PolicyConfigError(f"routing policy at {path}: 'defaults' must be an object")
    defaults: dict[str, TierRoute] = {}
    for tier in _TIER_VALUES:
        if tier not in defaults_raw:
            raise PolicyConfigError(
                f"routing policy at {path}: defaults missing tier '{tier}'"
            )
        defaults[tier] = _parse_tier_route(defaults_raw[tier], path, f"defaults.{tier}")

    # S4: by_task_type keyed by TaskType values -> {tier -> tier-route}.
    by_task_type: dict[str, dict[str, TierRoute]] = {}
    btt_raw = raw.get("by_task_type", {})
    if not isinstance(btt_raw, dict):
        raise PolicyConfigError(f"routing policy at {path}: 'by_task_type' must be an object")
    for tt, tier_map in btt_raw.items():
        if tt not in _TASK_TYPE_VALUES:
            raise PolicyConfigError(
                f"routing policy at {path}: by_task_type has unknown task_type '{tt}'"
            )
        if not isinstance(tier_map, dict):
            raise PolicyConfigError(
                f"routing policy at {path}: by_task_type.{tt} must be an object"
            )
        parsed: dict[str, TierRoute] = {}
        for tier, route in tier_map.items():
            if tier not in _TIER_VALUES:
                raise PolicyConfigError(
                    f"routing policy at {path}: by_task_type.{tt} has unknown tier '{tier}'"
                )
            parsed[tier] = _parse_tier_route(route, path, f"by_task_type.{tt}.{tier}")
        by_task_type[tt] = parsed

    # S5: every referenced id exists in models.
    def _check_refs(route: TierRoute, where: str) -> None:
        ids = [route.primary, *route.fallback]
        if route.frontier_candidate is not None:
            ids.append(route.frontier_candidate)
        for mid in ids:
            if mid not in model_index:
                raise PolicyConfigError(
                    f"routing policy at {path}: {where} references unknown model id '{mid}'"
                )

    for tier, route in defaults.items():
        _check_refs(route, f"defaults.{tier}")
    for tt, tier_map in by_task_type.items():
        for tier, route in tier_map.items():
            _check_refs(route, f"by_task_type.{tt}.{tier}")

    # C1: >=1 enabled local (hosted==false) model, else secret is unsatisfiable.
    if not any((not m.hosted) and m.enabled for m in models):
        raise PolicyConfigError(
            f"routing policy at {path}: no enabled local (hosted=false) model — "
            f"secret-tier work is unsatisfiable"
        )

    # C2: a sensitive frontier_candidate must be hosted AND trusted (across defaults+overrides).
    def _check_sensitive_fc(route: TierRoute, where: str) -> None:
        if route.frontier_candidate is None:
            return
        entry = model_index[route.frontier_candidate]
        if not (entry.hosted and entry.trusted):
            raise PolicyConfigError(
                f"routing policy at {path}: {where}.frontier_candidate '{entry.id}' must be "
                f"hosted and trusted"
            )

    _check_sensitive_fc(defaults[SensitivityTier.SENSITIVE.value], "defaults.sensitive")
    for tt, tier_map in by_task_type.items():
        if SensitivityTier.SENSITIVE.value in tier_map:
            _check_sensitive_fc(
                tier_map[SensitivityTier.SENSITIVE.value],
                f"by_task_type.{tt}.sensitive",
            )

    # C3: no frontier_candidate and no hosted primary/fallback under secret.
    def _check_secret(route: TierRoute, where: str) -> None:
        if route.frontier_candidate is not None:
            raise PolicyConfigError(
                f"routing policy at {path}: {where} may not name a frontier_candidate under secret"
            )
        for mid in (route.primary, *route.fallback):
            if model_index[mid].hosted:
                raise PolicyConfigError(
                    f"routing policy at {path}: {where} names hosted model '{mid}' under secret"
                )

    _check_secret(defaults[SensitivityTier.SECRET.value], "defaults.secret")
    for tt, tier_map in by_task_type.items():
        if SensitivityTier.SECRET.value in tier_map:
            _check_secret(tier_map[SensitivityTier.SECRET.value], f"by_task_type.{tt}.secret")

    return Policy(
        models=tuple(models),
        defaults=defaults,
        by_task_type=by_task_type,
        model_index=model_index,
        model_order=model_order,
    )


# Process-lifetime cache (02 §4, TQ-4). Module-global; frozen Policy so readers see no tear.
_POLICY_CACHE: Policy | None = None


def get_policy(*, force_reload: bool = False) -> Policy:
    """Return the validated ``Policy``, loading + validating once per process (02 §4).

    Subsequent calls return the cached instance with no file I/O (REQ-PERF-01). A
    ``PolicyConfigError`` leaves the cache unset so a corrected reload can succeed.
    ``force_reload`` re-reads and re-validates in place (tests only).
    """
    global _POLICY_CACHE
    if _POLICY_CACHE is None or force_reload:
        path = _policy_path()
        _POLICY_CACHE = _validate_policy(_load_policy_file(path), path)
    return _POLICY_CACHE


def _reset_policy_cache() -> None:
    """Clear the process-lifetime policy cache (02 §4.1). Test seam; idempotent."""
    global _POLICY_CACHE
    _POLICY_CACHE = None


# ---------------------------------------------------------------------------
# Deterministic candidate resolution (02 §6, ordering per 03 §6.1)
# ---------------------------------------------------------------------------
def _merged_route(
    policy: Policy, task_type: TaskType, tier: SensitivityTier
) -> TierRoute:
    """Shallow-merge the ``by_task_type[task_type][tier]`` override over
    ``defaults[tier]`` key-by-key (02 §1.3/§6).

    A key present in the override replaces the same key from ``defaults``; an absent
    key falls through. ``primary`` is always present (required) so it comes from the
    override when one exists. ``frontier_candidate`` falls through to the default when
    the override does not name one. PURE — no I/O, no randomness, no wall-clock.
    """
    base = policy.defaults[tier.value]
    override = policy.by_task_type.get(task_type.value, {}).get(tier.value)
    if override is None:
        return base
    fc = override.frontier_candidate
    if fc is None:
        fc = base.frontier_candidate
    return TierRoute(
        primary=override.primary,
        fallback=override.fallback,
        frontier_candidate=fc,
    )


def resolve_candidates(
    policy: Policy, task_type: TaskType, tier: SensitivityTier
) -> list[str]:
    """Return the deterministically-ordered list of eligible candidate model ids
    for ``(task_type, tier)`` (02 §6, 03 §6.1).

    Order = merged ``primary`` -> merged ``fallback`` (declared order) -> merged
    ``frontier_candidate`` (if any). Duplicates are dropped preserving the FIRST
    occurrence. Only ids that exist in ``policy.model_index`` AND are ``enabled`` are
    emitted. This is a total order — ``policy.model_order`` is the tie-break implicit in
    the declared array order. PURE: no file I/O, no randomness, no wall-clock. The gate
    (item 004) is applied afterward by the engine; this layer only proposes.
    """
    route = _merged_route(policy, task_type, tier)
    ordered = [route.primary, *route.fallback]
    if route.frontier_candidate is not None:
        ordered.append(route.frontier_candidate)
    result: list[str] = []
    seen: set[str] = set()
    for mid in ordered:
        if mid in seen:
            continue
        seen.add(mid)
        entry = policy.model_index.get(mid)
        if entry is not None and entry.enabled:
            result.append(mid)
    return result


def _resolve_frontier(
    policy: Policy, task_type: TaskType, tier: SensitivityTier
) -> ModelEntry | None:
    """Resolve the EFFECTIVE ``frontier_candidate`` ModelEntry for ``(task_type, tier)``
    using the same shallow merge as ``resolve_candidates`` (02 §6).

    Returns the ``ModelEntry`` named by the merged route's ``frontier_candidate``, or
    ``None`` when the route names none (only the ``sensitive`` tier sets one). The gate
    (item 004) is the last word on whether it is offered. PURE — no I/O, no randomness.
    """
    route = _merged_route(policy, task_type, tier)
    if route.frontier_candidate is None:
        return None
    return policy.model_index.get(route.frontier_candidate)


# ---------------------------------------------------------------------------
# Egress gate — the P0 enforcement floor (04-egress-gate.md)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class GateResult:
    """The egress gate's verdict over a resolved candidate set (04 §2).

    A pure value object: the gate computes it from (effective tier, candidate set,
    frontier proposal, approved_model) with NO I/O and NO mutation. ``route()`` maps it
    onto the shared ``RoutingDecision`` (00 §4). Gate-local — NOT a public export."""
    gate: GateOutcome
    outcome: Outcome
    chosen_model: str | None
    candidate_model: str | None
    refusal_reason: str | None
    rationale: str


def _resolve_effective_tier(tier: object) -> SensitivityTier:
    """Resolve a caller-supplied tier to the tier the gate enforces, failing CLOSED (04 §5).

    A ``SensitivityTier`` member -> as-is; a bare str equal to a member VALUE -> that
    member; anything else (None, wrong type, out-of-enum string) -> ``SECRET`` (most
    restrictive — REQ-GATE-05, REQ-SEC-01). Run FIRST so hosted branches are unreachable
    for uncertain tiers."""
    if isinstance(tier, SensitivityTier):
        return tier
    if isinstance(tier, str):
        try:
            return SensitivityTier(tier)          # exact member VALUE match only
        except ValueError:
            return SensitivityTier.SECRET          # out-of-enum string -> fail closed
    return SensitivityTier.SECRET                  # None / wrong type -> fail closed


def _eligible_frontier(fc: ModelEntry | None) -> ModelEntry | None:
    """Return the frontier candidate IFF offerable for a sensitive-tier route, else None (04 §7).

    Offerable only when hosted AND trusted/no-retention AND enabled (REQ-GATE-03). The single
    point enforcing "a non-trusted frontier candidate for sensitive is NEVER offered"."""
    if fc is None:
        return None
    if fc.hosted and fc.trusted and fc.enabled:
        return fc
    return None


def _refuse(reason: str, rationale: str) -> GateResult:
    """Build a BLOCKED/REFUSED GateResult — the only refusal constructor (04 §6, INV-3)."""
    return GateResult(
        gate=GateOutcome.BLOCKED, outcome=Outcome.REFUSED,
        chosen_model=None, candidate_model=None,
        refusal_reason=reason, rationale=rationale,
    )


def _apply_egress_gate(
    tier: object,
    candidates: list[ModelEntry],
    *,
    frontier_candidate: ModelEntry | None = None,
    approved_model: str | None = None,
) -> GateResult:
    """Apply the sensitivity-gated egress floor to a resolved candidate set (04 §6).

    THE enforcement choke point (REQ-GATE-01..05, REQ-SEC-01). Pure: no I/O, no mutation,
    deterministic. Raises nothing — every no-eligible case is a ``GateResult`` refusal.
    NEVER returns a hosted chosen_model/candidate_model when the effective tier is SECRET or
    fail-closed (INV-2, REQ-GATE-01)."""
    effective = _resolve_effective_tier(tier)             # STEP 1 — fail closed FIRST (§5)
    enabled = [m for m in candidates if m.enabled]        # defense-in-depth re-check (§3)

    # ---- open: route freely per policy (REQ-GATE-04, REQ-ROUTE-04) -----------------------
    if effective is SensitivityTier.OPEN:
        if enabled:
            chosen = enabled[0]                            # best-fit per policy order
            return GateResult(
                gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
                chosen_model=chosen.id, candidate_model=None, refusal_reason=None,
                rationale=f"open-tier: routed to best-fit '{chosen.id}' per policy "
                          f"({'hosted' if chosen.hosted else 'local'}); no approval gate",
            )
        return _refuse(REFUSAL_FALLBACK_EXHAUSTED,
                       "open-tier: no eligible candidate within policy/exclude set")

    # ---- sensitive: trusted-local default; trusted-frontier opt-in via approval ----------
    if effective is SensitivityTier.SENSITIVE:
        local = next((m for m in enabled if not m.hosted), None)
        if local is not None:
            return GateResult(                            # REQ-ROUTE-06 default
                gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
                chosen_model=local.id, candidate_model=None, refusal_reason=None,
                rationale=f"sensitive-tier: routed to trusted-local '{local.id}'; "
                          f"no approval required (local-default)",
            )
        # No local route — consider the designated frontier candidate (REQ-GATE-03).
        fc = _eligible_frontier(frontier_candidate)       # None unless hosted∧trusted∧enabled
        if fc is None:
            return _refuse(REFUSAL_NO_ELIGIBLE_LOCAL,
                           "sensitive-tier: no eligible local route and no trusted "
                           "frontier candidate; a non-trusted frontier is never offered")
        if approved_model is not None and approved_model == fc.id:
            return GateResult(                            # approval hand-back honored
                gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
                chosen_model=fc.id, candidate_model=None, refusal_reason=None,
                rationale=f"sensitive-tier: approved trusted-frontier '{fc.id}' "
                          f"(human-approved egress)",
            )
        return GateResult(                                # REQ-GATE-03 verdict
            gate=GateOutcome.NEEDS_APPROVAL, outcome=Outcome.NEEDS_APPROVAL,
            chosen_model=None, candidate_model=fc.id, refusal_reason=None,
            rationale=f"sensitive-tier: best route is trusted-frontier '{fc.id}' — "
                      f"human approval required before egress",
        )

    # ---- secret (and EVERY fail-closed collapse): local-only floor (REQ-GATE-01/02) ------
    # `effective` is SECRET here — either a real secret tier, or a None/unknown/wrong-type
    # tier that `_resolve_effective_tier` collapsed to SECRET (§5). Hosted is NEVER reached.
    local = next((m for m in enabled if not m.hosted), None)
    failed_closed = not isinstance(tier, SensitivityTier) or tier is not SensitivityTier.SECRET
    if local is not None:
        return GateResult(
            gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
            chosen_model=local.id, candidate_model=None, refusal_reason=None,
            rationale=("fail-closed (unknown/uncertain tier): " if failed_closed
                       else "secret-tier: ")
                      + f"routed local-only to '{local.id}'",
        )
    return _refuse(
        REFUSAL_FAIL_CLOSED if failed_closed else REFUSAL_NO_ELIGIBLE_LOCAL,
        ("fail-closed (unknown/uncertain tier): " if failed_closed else "secret-tier: ")
        + "no eligible local model; refusing — never a hosted fallback",
    )


# ---------------------------------------------------------------------------
# Audit writer & dimensions projection (05-audit-and-integration.md §3–§5)
# ---------------------------------------------------------------------------
def _eval_score(eval_history: dict | None) -> float | None:
    """Extract ONE bounded numeric scalar from the free-form ``eval_history`` snapshot, or None.

    The only value from ``eval_history`` permitted into the audit record (REQ-AUDIT-04). Reads a
    single conventional scalar key — ``score`` preferred, else ``reliability`` — and coerces it
    to ``float``. Anything else (key absent, value a nested dict/list, value not number-coercible,
    or ``eval_history`` is None) yields ``None``. NEVER copies nested structure, NEVER returns a
    container, NEVER raises (a malformed snapshot degrades to None, it does not break routing).
    """
    if not isinstance(eval_history, dict):
        return None
    for key in ("score", "reliability"):
        if key in eval_history:
            value = eval_history[key]
            if isinstance(value, bool):          # bool is an int subclass — reject explicitly
                return None
            if isinstance(value, (int, float)):
                return float(value)
            if isinstance(value, str):
                try:
                    return float(value)          # tolerate a numeric string
                except ValueError:
                    return None
            return None                          # nested dict/list/other → no content leaks
    return None


def _route_dimensions(task: RouteTask) -> dict:
    """Project a ``RouteTask`` onto the FIXED scalar allow-list recorded in the audit
    (00-core-definitions.md §5, REQ-AUDIT-04). Pure (no I/O, no mutation of ``task``).

    Returns a NEW dict with exactly five keys — ``context_budget``, ``cost_budget``,
    ``latency_budget_ms``, ``requires_tools`` (sorted ``list[str]``), ``eval_score``
    (``float | None`` from ``_eval_score``). The free-form ``task.eval_history`` dict is NEVER
    copied in. Tier-independent by construction — mandatory for the secret no-content floor
    (SC-13)."""
    return {
        "context_budget": task.context_budget,
        "cost_budget": task.cost_budget,
        "latency_budget_ms": task.latency_budget_ms,
        "requires_tools": sorted(task.requires_tools),
        "eval_score": _eval_score(task.eval_history),
    }


def _audit_route(rec: RouteAuditRecord) -> None:
    """Append exactly one ``op:"route"`` JSONL line to the shared paios ``audit.log`` (05 §3).

    Mirrors ``memory._audit`` (tools/memory.py:1608) move-for-move: build an EXPLICIT field-map
    payload dict (TQ-3 — NOT ``dataclasses.asdict``, so the on-disk schema stays a deliberate
    REQ-AUDIT-04 surface), call ``_rotate_audit()`` first, append one JSONL line, swallow
    ``OSError`` with a stderr warning. Persistence is best-effort (REQ-OBS-01); no network call
    occurs. ``rec.dimensions`` MUST already be the ``_route_dimensions`` scalar allow-list."""
    payload = {
        "ts": rec.ts,
        "op": rec.op,                       # always "route" — the op discriminator
        "task_type": rec.task_type,
        "tier": rec.tier,
        "chosen_model": rec.chosen_model,
        "candidate_model": rec.candidate_model,
        "gate": rec.gate,                   # allowed | blocked | needs_approval
        "outcome": rec.outcome,             # routed | refused | needs_approval
        "rationale": rec.rationale,
        "dimensions": rec.dimensions,       # the §5 scalar allow-list, never raw eval_history
        "corr_id": rec.corr_id,
    }
    try:
        _rotate_audit()
        with _audit_path().open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
    except OSError as exc:                   # best-effort persistence — see 05 §4
        print(f"warning: could not write routing audit log: {exc}", file=sys.stderr)


def _finalize(decision: RoutingDecision) -> RoutingDecision:
    """Build the audit record from a completed ``RoutingDecision``, write it, return the decision
    unchanged. The SINGLE return funnel for ``route()`` (05 §4): exactly one ``RouteAuditRecord``
    per outcome is what makes REQ-AUDIT-01 / REQ-OBS-01 structural rather than convention."""
    rec = RouteAuditRecord(
        ts=decision.ts,
        task_type=decision.task_type.value,
        tier=decision.tier.value,
        chosen_model=decision.chosen_model,
        candidate_model=decision.candidate_model,
        gate=decision.gate.value,
        outcome=decision.outcome.value,
        rationale=decision.rationale,
        dimensions=decision.dimensions,   # already the §5 scalar allow-list
        corr_id=decision.corr_id,
    )
    _audit_route(rec)
    return decision


# ---------------------------------------------------------------------------
# Public entry point — decide-only orchestration (03-routing-engine.md)
# ---------------------------------------------------------------------------
def _validate_call(task: object) -> None:
    """Validate the structural shape of a ``route()`` CALL (03 §4, REQ-ERR-01).

    Raises ``RouteInputError`` (code ROUTE_INPUT_INVALID) with a leak-free message when
    ``task`` is not a ``RouteTask`` instance, or its ``task_type`` is not a ``TaskType``
    member (absent / wrong type / out-of-enum). No audit record is written on this path — a
    malformed CALL is a caller bug, distinct from a per-call ``refused`` outcome. A
    tier-value problem is NOT handled here; that fails closed with a record (``_resolve_tier``).
    """
    if not isinstance(task, RouteTask):
        raise RouteInputError("route(task) requires a RouteTask instance")
    if not isinstance(task.task_type, TaskType):
        raise RouteInputError("route(task) requires task.task_type to be a TaskType member")


def _resolve_tier(tier: object) -> SensitivityTier:
    """Resolve a caller-supplied tier for the engine, failing CLOSED (03 §4).

    Mirrors ``_resolve_effective_tier`` exactly so the tier recorded in the audit is the
    effective tier the gate enforced: a ``SensitivityTier`` member -> as-is; a bare str equal
    to a member VALUE -> that member; anything else -> ``SECRET``. Never raises."""
    return _resolve_effective_tier(tier)


def _apply_budget_hooks(
    candidates: list[str], task: RouteTask, policy: Policy
) -> list[str]:
    """Apply budget/latency/cost hooks to an ordered candidate list (03 §5).

    v1 pass-through: returns ``candidates`` unchanged, order preserved. The seam exists so
    later versions can prune by ``context_budget`` / ``cost_budget`` / ``latency_budget_ms``
    without touching the pipeline shape. Order-preserving and pure."""
    return candidates


def _filter_by_dimensions(
    candidates: list[str], task: RouteTask, policy: Policy
) -> list[str]:
    """Filter an ordered candidate list by the task's dimension requirements (03 §5).

    Order-preserving. When ``task.requires_tools`` is non-empty, keep only ids whose
    ``policy.model_index[id].tools`` is True (REQ-DIM-03) — a non-tool model is never offered
    for a tool-requiring task. Then apply the (v1 pass-through) budget hooks. Returns the
    still-ordered, possibly-empty list; an empty list makes the gate refuse rather than route
    to an ineligible model."""
    result = candidates
    if task.requires_tools:
        result = [c for c in result if policy.model_index[c].tools]
    return _apply_budget_hooks(result, task, policy)


def _build_decision(
    gate: GateResult, task: RouteTask, rtier: SensitivityTier
) -> RoutingDecision:
    """Map a ``GateResult`` onto the shared ``RoutingDecision`` (00 §4, 03 §7).

    The gate already pairs ``GateOutcome`` with ``Outcome`` per the 00 §4 table, so this
    copies them across verbatim. ``dimensions`` is the ``_route_dimensions`` scalar allow-list;
    ``corr_id`` / ``ts`` are the only impure fields (a fresh uuid + wall-clock timestamp)."""
    return RoutingDecision(
        outcome=gate.outcome,
        chosen_model=gate.chosen_model,
        candidate_model=gate.candidate_model,
        tier=rtier,
        task_type=task.task_type,
        gate=gate.gate,
        rationale=gate.rationale,
        dimensions=_route_dimensions(task),
        corr_id=uuid.uuid4().hex,
        ts=datetime.now(timezone.utc).isoformat(),
        refusal_reason=gate.refusal_reason,
    )


def route(
    task: RouteTask,
    tier: object,
    *,
    approved_model: str | None = None,
    exclude: frozenset[str] = frozenset(),
) -> RoutingDecision:
    """Route ``task`` at sensitivity ``tier`` to a model decision — the public entry point.

    Decide-only (REQ-ROUTE-01): selects a model, enforces the sensitivity-gated egress floor,
    and writes exactly one audit record. NEVER invokes a model, opens a socket, or imports a
    provider SDK. The pipeline is fixed and has a single build+finalize+return funnel so
    "exactly one record, no silent routing" is structural (REQ-AUDIT-01 / REQ-OBS-01):

    (a) validate the CALL (malformed -> RouteInputError, no record);
    (b) resolve the effective tier, failing closed on an uncertain tier;
    (c)-(e) resolve + dimension-filter + exclude candidates against the cached policy;
    (f) apply the egress gate — the last word on egress;
    (g)-(h) build the decision, finalize (write the audit record), return.
    """
    _validate_call(task)                                             # (a) may raise; no record
    rtier = _resolve_tier(tier)                                      # (b) fail closed
    policy = get_policy()                                            # (c) cached; no I/O on hit
    cands = resolve_candidates(policy, task.task_type, rtier)        # (d)
    cands = _filter_by_dimensions(cands, task, policy)               # (e)
    cands = [c for c in cands if c not in exclude]
    entries = [policy.model_index[c] for c in cands]
    fc = _resolve_frontier(policy, task.task_type, rtier)
    gate = _apply_egress_gate(                                       # (f) enforcement floor
        tier, entries, frontier_candidate=fc, approved_model=approved_model
    )  # pass RAW tier: the gate re-resolves internally (§5) and needs the raw value to
       # distinguish a fail-closed (uncertain-tier) refusal from a genuine secret one.
    decision = _build_decision(gate, task, rtier)                    # (g)
    _finalize(decision)                                             # write exactly one record
    return decision                                                 # (h) single return funnel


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
