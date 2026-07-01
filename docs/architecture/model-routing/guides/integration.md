# Model Routing — Integration Guide

How to use the router in practice: calling `route()`, authoring and validating
`routing_policy.json`, handling the three outcomes, running the approval re-call loop, using
`exclude` for fallback, and troubleshooting. No install, no daemon, no dependencies — stdlib
Python 3 only, and no network call anywhere in the module.

## Calling `route()`

`tools/model_routing.py` resolves its policy relative to its own location, so importing it works
from anywhere the module is on the path:

```python
from model_routing import route, RouteTask, TaskType, SensitivityTier, Outcome

decision = route(
    RouteTask(
        task_type=TaskType.CODEGEN,
        requires_tools=frozenset({"vault_recall"}),
        context_budget=8000,
    ),
    SensitivityTier.SENSITIVE,
)
```

The router **decides**; it does not call the model. Branch on `decision.outcome` and do the
execution yourself:

```python
if decision.outcome is Outcome.ROUTED:
    result = invoke(decision.chosen_model, prompt)     # your model client
elif decision.outcome is Outcome.NEEDS_APPROVAL:
    request_human_approval(decision.candidate_model)   # see "the approval loop" below
else:  # Outcome.REFUSED
    log.warning("routing refused: %s", decision.refusal_reason)
```

### When to use `route()`

- You have work of a known **task type** and a known **sensitivity tier**, and you need a
  single, auditable decision about which model may handle it.
- You need the **egress guarantee**: secret work must stay local, and any hosted egress for
  sensitive work must pass an explicit approval.
- You want a **deterministic, reproducible** choice — the same task + tier + policy always
  routes the same way — and a content-free audit trail of every decision.

### When *not* to use it

- To **execute** a model. `route()` never invokes anything; it returns a recommendation.
- As a **general model registry or load balancer**. There is no scoring, health-checking, or
  cost optimization on the decision path (budget fields are recorded but not yet enforced).
- When you **don't know the tier**. You *can* pass an uncertain value — it will fail closed to
  `secret` — but that is a safety net, not the intended interface. Classify the task's
  sensitivity first (the vault's `SensitivityTier` is the same enum) and pass it explicitly.

## Authoring the routing policy

Routing behavior is entirely policy-driven. The default file is `tools/routing_policy.json`;
override the path with `PAIOS_ROUTING_POLICY` (absolute path). The shipped default:

```json
{
  "models": [
    {"id": "frontier-sonnet", "hosted": true,  "trusted": true,  "tools": true, "enabled": true},
    {"id": "frontier-flash",  "hosted": true,  "trusted": false, "tools": true, "enabled": true},
    {"id": "local-llama",     "hosted": false, "trusted": true,  "tools": true, "enabled": true}
  ],
  "defaults": {
    "open":      {"primary": "frontier-sonnet", "fallback": ["frontier-flash", "local-llama"]},
    "sensitive": {"primary": "local-llama",     "frontier_candidate": "frontier-sonnet"},
    "secret":    {"primary": "local-llama",     "fallback": []}
  },
  "by_task_type": {
    "codegen": {"open": {"primary": "frontier-sonnet", "fallback": ["local-llama"]}}
  }
}
```

### `models` — the catalog

An array of entries, each with four booleans. Order is significant: it is the deterministic
tie-break for candidate resolution.

| Field | Meaning |
|-------|---------|
| `id` | Unique, non-empty model id. Referenced by the routes below. |
| `hosted` | `true` = the model is off-machine (egress). `false` = local. This flag is what the secret/sensitive floor enforces on. |
| `trusted` | `true` = trusted / no-retention. A `sensitive` `frontier_candidate` **must** be `hosted` and `trusted`. |
| `tools` | `true` = tool-capable. A task with non-empty `requires_tools` only considers `tools: true` models. |
| `enabled` | `false` disables the model everywhere without deleting the entry. |

### `defaults` — per-tier routes

Every tier (`open`, `sensitive`, `secret`) must be present, each a **tier-route**:

| Key | Type | Meaning |
|-----|------|---------|
| `primary` | string (required) | First candidate. |
| `fallback` | list of strings | Ordered further candidates. |
| `frontier_candidate` | string | Only meaningful for `sensitive`: the trusted hosted model offered behind approval when no local route exists. |

Candidate order is `primary → fallback → frontier_candidate`, de-duplicated (first wins),
enabled-only.

### `by_task_type` — overrides

Optional, keyed by task-type value, then by tier. An override is **shallow-merged** over the
default for that tier: its `primary`/`fallback` replace the default's, but if it omits
`frontier_candidate` the default's falls through. In the example above, `codegen` at `open`
routes `frontier-sonnet → local-llama`, while every other task type at `open` uses the default
`frontier-sonnet → frontier-flash → local-llama`.

### Validation rules (enforced on load)

The policy is validated in full the first time `route()` (or `get_policy()`) runs. **Any**
violation raises `PolicyConfigError` — routing never proceeds on a half-valid table. Beyond the
structural checks (types, required tiers, unique ids, resolvable references), three consistency
rules encode the safety invariants:

1. **At least one enabled local model** (`hosted: false`, `enabled: true`) must exist — else
   secret work would be unsatisfiable by construction.
2. **A `sensitive` `frontier_candidate` must be `hosted` and `trusted`** — an untrusted frontier
   is never offerable.
3. **A `secret` route may name no `frontier_candidate` and no hosted `primary`/`fallback`** —
   the config itself cannot describe a secret→hosted path.

So a misconfiguration that *could* leak is rejected at setup time, not caught at run time.

### Reloading

The policy is loaded and validated **once per process** and then served from an immutable cache
— editing the file does not affect a running process until it restarts (or, in tests, calls
`get_policy(force_reload=True)` / `_reset_policy_cache()`). For a long-lived host, restart it to
pick up a policy change.

## The three outcomes

| `outcome` | What it means | What to do |
|-----------|---------------|------------|
| `ROUTED` | A usable model was chosen and egress is permitted. | Call `decision.chosen_model`. |
| `NEEDS_APPROVAL` | The best route is a trusted frontier model for sensitive work, pending human sign-off. | Show `decision.candidate_model` to a human; on approval, re-call (below). |
| `REFUSED` | No eligible model under the tier's floor. | Inspect `decision.refusal_reason`; surface it, don't silently upgrade the tier. |

## The approval re-call loop

Approval is **stateless in the router** — it holds no connection and remembers nothing. A
`needs_approval` decision hands you the candidate; you re-call once the human agrees:

```python
d = route(task, SensitivityTier.SENSITIVE)

if d.outcome is Outcome.NEEDS_APPROVAL:
    if human_approves(d.candidate_model):          # your UI / prompt
        d = route(task, SensitivityTier.SENSITIVE, approved_model=d.candidate_model)
        # d.outcome is now ROUTED, d.chosen_model == the approved frontier id
    else:
        # decline: treat as refused, keep it local or drop the task
        ...
```

`approved_model` is honored **only** when it matches the tier's eligible (hosted + trusted +
enabled) frontier candidate; any other value is ignored and the call re-evaluates normally. Note
each `route()` call — including the pre-approval one — writes its own audit line, so an approval
flow leaves a `needs_approval` record followed by a `routed` record, both sharing the same task
shape.

## Falling back with `exclude`

There is no automatic retry inside `route()`. To fail over after a model errors, re-call with
the failed id in `exclude`:

```python
tried = set()
while True:
    d = route(task, tier, exclude=frozenset(tried))
    if d.outcome is not Outcome.ROUTED:
        break                                   # refused / needs_approval — stop
    ok = try_invoke(d.chosen_model)
    if ok:
        break
    tried.add(d.chosen_model)                   # exclude it and let the next candidate surface
```

`exclude` is applied after dimension filtering and before the gate, so excluding every local
candidate under `secret` correctly yields a refusal rather than an escape to a hosted model.

## The audit trail

Every call appends one `op:"route"` JSONL line to the shared paios `audit.log` (the same log
the vault writes to, via the same rotation helpers). Each line carries the task type, effective
tier, chosen/candidate model, gate verdict, outcome, rationale, `corr_id`, and the fixed
five-key `dimensions` scalar projection — **never** raw task content or the free-form
`eval_history`. Writing is best-effort: an `OSError` warns to stderr and never fails the routing
decision. Correlate a decision to its record via `corr_id`.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|--------------|-----|
| `PolicyConfigError` on the first `route()` | Malformed or inconsistent policy file. The message names the path and the specific rule. | Fix the file per [validation rules](#validation-rules-enforced-on-load); the cache stays unset so the next call retries. |
| `RouteInputError` | `task` isn't a `RouteTask`, or `task_type` isn't a `TaskType` member. | Construct a proper `RouteTask` with a `TaskType` value. This is a caller bug, not a routing outcome. |
| Always `REFUSED` with `fail_closed_no_local` | The tier you passed isn't an exact `SensitivityTier` value (e.g. `"Secret"`, `"sensitve"`, `None`), so it collapsed to secret. | Pass a `SensitivityTier` member or an exact lowercase value. |
| Always `REFUSED` with `no_eligible_local` under sensitive/secret | No enabled local, tool-capable (if `requires_tools`) candidate survived. | Add/enable a local model; check `requires_tools` vs the models' `tools` flag. |
| Frontier never offered for sensitive | The `frontier_candidate` isn't `hosted` + `trusted` + `enabled`, or a local route exists (which takes precedence). | Check the candidate's flags; remember local-default wins when a local model is eligible. |
| Policy edits don't take effect | The policy is cached for the process lifetime. | Restart the host process. |
| Audit lines missing | Best-effort write hit an `OSError` (permissions, full disk) — look for the stderr warning. | Fix the log path/permissions; routing itself is unaffected. |

## Related

- [README](../README.md) — overview, quick start, key concepts, exports
- [API Reference](../api-reference.md) — `route()`, every type, the outcome/refusal taxonomy,
  constants
- [Architecture](../architecture.md) — the egress gate, fail-closed resolution, the content-free
  audit, the security model
- [FTS5 recall docs](../../fts5-recall/README.md) — `SensitivityTier` and the shared `audit.log`
  live in `tools/memory.py`
