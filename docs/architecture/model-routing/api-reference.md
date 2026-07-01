# Model Routing — API Reference

Complete reference for the router in `tools/model_routing.py`: the `route()` entry point, the
public data types, the policy schema, the outcome/refusal taxonomy, and the tunable constants.
Signatures and behavior are taken from the implementation. `SensitivityTier` and the audit-log
helpers are imported from `tools/memory.py` — see the
[FTS5 recall API reference](../fts5-recall/api-reference.md) for those.

## `route()`

```python
def route(
    task: RouteTask,
    tier: object,
    *,
    approved_model: str | None = None,
    exclude: frozenset[str] = frozenset(),
) -> RoutingDecision
```

The single public entry point. Decides which model `task` should go to at sensitivity `tier`,
enforces the egress floor, writes exactly one audit record, and returns the decision. It never
invokes a model, opens a socket, or imports a provider SDK.

| Parameter | Type | Description |
|-----------|------|-------------|
| `task` | `RouteTask` | The unit of work. Must be a `RouteTask` instance with a `TaskType` `task_type`, or `RouteInputError` is raised (no audit record). |
| `tier` | `object` | The sensitivity tier. A `SensitivityTier` member, or a bare string equal to a member value (`"open"`/`"sensitive"`/`"secret"`). **Anything else fails closed to `secret`.** Typed `object` precisely so malformed input is handled, not rejected by the type system. |
| `approved_model` | `str \| None` | Keyword-only. When a prior call returned `needs_approval`, re-call with this set to that `candidate_model` id to authorize the frontier egress. Ignored unless it matches the eligible frontier candidate. |
| `exclude` | `frozenset[str]` | Keyword-only. Model ids to remove from the candidate set (e.g. a model that just failed). Applied after dimension filtering, before the gate. |

**Returns** a `RoutingDecision` (see below). Consult `outcome` first:

- `ROUTED` → `chosen_model` is the model to call.
- `NEEDS_APPROVAL` → `candidate_model` is the frontier model awaiting approval; `chosen_model`
  is `None`.
- `REFUSED` → both are `None`; `refusal_reason` says why.

**Raises** `RouteInputError` only, and only for a structurally malformed call (bad `task` or
`task_type`). A bad *tier* never raises — it fails closed with a normal audited outcome.

**Pipeline** (all steps but the last two are pure): validate the call → resolve the effective
tier (fail closed) → load the cached policy → resolve candidates → filter by dimensions → drop
`exclude` → apply the egress gate → build the decision → finalize (write one audit line) →
return.

### Example: the three outcomes

```python
from model_routing import route, RouteTask, TaskType, SensitivityTier, Outcome

d = route(RouteTask(task_type=TaskType.SUMMARIZE), SensitivityTier.OPEN)
assert d.outcome is Outcome.ROUTED and d.chosen_model            # e.g. "frontier-sonnet"

d = route(RouteTask(task_type=TaskType.REASON), SensitivityTier.SENSITIVE)
# If no local model is eligible but a trusted frontier is:
#   d.outcome is Outcome.NEEDS_APPROVAL; d.candidate_model == "frontier-sonnet"
# Approve and re-call:
d2 = route(RouteTask(task_type=TaskType.REASON), SensitivityTier.SENSITIVE,
           approved_model="frontier-sonnet")
# d2.outcome is Outcome.ROUTED; d2.chosen_model == "frontier-sonnet"

d = route(RouteTask(task_type=TaskType.EXTRACT), SensitivityTier.SECRET)
# Local-only. If no enabled local model exists:
#   d.outcome is Outcome.REFUSED; d.refusal_reason == "no_eligible_local"
```

## Data types

### `RouteTask`

Frozen dataclass — the unit of work. Frozen/hashable so identical inputs compare equal for the
determinism guarantee.

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `task_type` | `TaskType` | — | Required. The closed-set task type. |
| `requires_tools` | `frozenset[str]` | `frozenset()` | Capability tokens the task needs. Non-empty → only tool-capable models are eligible. |
| `context_budget` | `int \| None` | `None` | Recorded in the audit dimensions; not yet used to prune (v1). |
| `cost_budget` | `float \| None` | `None` | Recorded; not yet used to prune (v1). |
| `latency_budget_ms` | `int \| None` | `None` | Recorded; not yet used to prune (v1). |
| `eval_history` | `dict \| None` | `None` | Free-form eval snapshot. **Never** copied into the audit; only a single scalar `eval_score` is extracted from it. |

### `RoutingDecision`

Frozen dataclass — the single result shape for every outcome.

| Field | Type | Description |
|-------|------|-------------|
| `outcome` | `Outcome` | `ROUTED` / `REFUSED` / `NEEDS_APPROVAL`. Read this first. |
| `chosen_model` | `str \| None` | The model to call. Non-`None` and usable **only** when `outcome == ROUTED`. |
| `candidate_model` | `str \| None` | The frontier model awaiting approval, set on `NEEDS_APPROVAL`. |
| `tier` | `SensitivityTier` | The **effective** tier the gate enforced (post fail-closed resolution). |
| `task_type` | `TaskType` | The task type routed. |
| `gate` | `GateOutcome` | The gate verdict: `ALLOWED` / `BLOCKED` / `NEEDS_APPROVAL`. |
| `rationale` | `str` | Human-readable explanation of why this outcome was reached. Leak-free. |
| `dimensions` | `dict` | The fixed five-key scalar projection of the task (see `_route_dimensions`). |
| `corr_id` | `str` | A fresh uuid hex, correlating this decision to its audit record. |
| `ts` | `str` | UTC ISO-8601 timestamp. |
| `refusal_reason` | `str \| None` | One of the refusal constants when `outcome == REFUSED`, else `None`. |

### `RouteAuditRecord`

Frozen dataclass — one `op:"route"` JSONL line built from a decision by `_finalize`. Captures
routing metadata only, never raw task content. Fields: `ts`, `op` (`"route"`), `task_type`,
`tier`, `chosen_model`, `candidate_model`, `gate`, `outcome`, `rationale`, `dimensions`,
`corr_id`. Serialized via an explicit field map (not `asdict`), so the on-disk schema is a
deliberate surface.

### Enums

| Enum | Values | Notes |
|------|--------|-------|
| `TaskType` | `codegen`, `summarize`, `reason`, `classify`, `extract`, `converse` | Closed set. A value outside it is a `RouteInputError`. Subclasses `str`. |
| `Outcome` | `routed`, `refused`, `needs_approval` | The `RoutingDecision.outcome` discriminator. |
| `GateOutcome` | `allowed`, `blocked`, `needs_approval` | The egress gate's verdict, recorded for explainability. |
| `SensitivityTier` | `open`, `sensitive`, `secret` | Imported from `memory.py`; not re-declared here. |

### Errors

| Exception | `code` | When | Audit record? |
|-----------|--------|------|---------------|
| `RoutingError` | `ROUTING_ERROR` | Base class. `message` is human-actionable and leak-free. | — |
| `RouteInputError` | `ROUTE_INPUT_INVALID` | `task` is not a `RouteTask`, or `task_type` is not a `TaskType` member. A caller bug. | No |
| `PolicyConfigError` | `POLICY_CONFIG_INVALID` | The policy file is malformed or internally inconsistent. Raised on load, before routing. | No |

A bad *tier value* is **not** an error — it fails closed to `secret` and produces a normal
audited outcome.

## The dimensions projection

`dimensions` on both `RoutingDecision` and the audit record is exactly this shape, and never
more:

```json
{
  "context_budget": 8000,
  "cost_budget": 0.02,
  "latency_budget_ms": 3000,
  "requires_tools": ["vault_recall"],
  "eval_score": 0.91
}
```

- `requires_tools` is `sorted(task.requires_tools)` — a deterministic list.
- `eval_score` is a single `float` extracted from `task.eval_history` by `_eval_score`: it reads
  `score` (preferred) or `reliability`, coercing an `int`/`float`/numeric string to `float`. A
  bool, a nested container, a non-numeric value, or a missing key all yield `None`. The rest of
  `eval_history` is never recorded.

## Outcome / gate / refusal taxonomy

How the effective tier maps to the gate verdict and outcome:

| Effective tier | Condition | `gate` | `outcome` | Model field | `refusal_reason` |
|----------------|-----------|--------|-----------|-------------|------------------|
| `open` | ≥1 enabled candidate | `allowed` | `routed` | `chosen_model` = first | — |
| `open` | no candidate | `blocked` | `refused` | — | `fallback_exhausted` |
| `sensitive` | enabled local candidate | `allowed` | `routed` | `chosen_model` = local | — |
| `sensitive` | no local, trusted frontier, `approved_model` matches | `allowed` | `routed` | `chosen_model` = frontier | — |
| `sensitive` | no local, trusted frontier, not approved | `needs_approval` | `needs_approval` | `candidate_model` = frontier | — |
| `sensitive` | no local, no trusted frontier | `blocked` | `refused` | — | `no_eligible_local` |
| `secret` (real) | enabled local candidate | `allowed` | `routed` | `chosen_model` = local | — |
| `secret` (real) | no local | `blocked` | `refused` | — | `no_eligible_local` |
| fail-closed (uncertain tier → secret) | enabled local candidate | `allowed` | `routed` | `chosen_model` = local | — |
| fail-closed (uncertain tier → secret) | no local | `blocked` | `refused` | — | `fail_closed_no_local` |

A hosted model is **never** the model field for `secret` or fail-closed rows.

## Constants

| Constant | Value | Description |
|----------|-------|-------------|
| `DEFAULT_POLICY_FILENAME` | `"routing_policy.json"` | Policy file name, resolved alongside `model_routing.py`. |
| `POLICY_ENV_VAR` | `"PAIOS_ROUTING_POLICY"` | Env var that overrides the policy path. |
| `RECALL_TOOL_NAME` | `"vault_recall"` | The recall capability token; a drift-guarded mirror of the vault server's constant. |
| `REFUSAL_NO_ELIGIBLE_LOCAL` | `"no_eligible_local"` | No eligible local model under sensitive/secret. |
| `REFUSAL_FALLBACK_EXHAUSTED` | `"fallback_exhausted"` | No candidate survived resolution under open. |
| `REFUSAL_FAIL_CLOSED` | `"fail_closed_no_local"` | An uncertain tier collapsed to secret and no local model was eligible. |

## Policy loading API

| Function | Signature | Description |
|----------|-----------|-------------|
| `get_policy` | `get_policy(*, force_reload: bool = False) -> Policy` | Return the validated policy, loading + validating once per process; cached thereafter with no file I/O. `force_reload` re-reads in place (tests). Raises `PolicyConfigError` on a bad file, leaving the cache unset. |
| `resolve_candidates` | `resolve_candidates(policy, task_type, tier) -> list[str]` | The deterministically-ordered eligible candidate ids for a `(task_type, tier)` pair. Pure. |
| `_reset_policy_cache` | `_reset_policy_cache() -> None` | Clear the process cache. Test seam; idempotent. |

`Policy`, `ModelEntry`, and `TierRoute` are internal frozen dataclasses (not in `__all__`); see
the [policy schema](./guides/integration.md#authoring-the-routing-policy) for their JSON shape.

## Related

- [README](./README.md) — overview, quick start, key concepts, exports
- [Architecture](./architecture.md) — the pipeline, the egress gate, fail-closed resolution, the
  content-free audit, the security model
- [Integration Guide](./guides/integration.md) — authoring the policy, the approval loop,
  troubleshooting
