# Model Routing

**Model routing** decides *which* model a unit of work should go to, and — more importantly —
whether it is allowed to leave the machine at all. It is a **decide-only** router in one
stdlib-only file (`tools/model_routing.py`): given a task and a sensitivity tier, it returns a
`RoutingDecision` naming a chosen model, a needed approval, or a refusal — and writes exactly
one audit line. It never invokes a model, opens a socket, or imports a provider SDK. The
decision is the product; execution is somebody else's job.

The reason the feature exists is the **egress gate**: a sensitivity-aware floor that keeps
`secret` work local-only, offers a trusted frontier model for `sensitive` work only behind an
explicit human approval, and — critically — **fails closed**. Any uncertainty about the tier
(a `None`, a typo, a wrong type) collapses to `secret`, so an unknown tier can never leak to a
hosted model. Routing is deterministic and pure on the decision path: identical inputs always
produce the same decision.

Policy lives in a small JSON file (`tools/routing_policy.json`, overridable via
`$PAIOS_ROUTING_POLICY`). The router loads and validates it once per process, then answers
from an immutable in-memory cache.

## Quick Start

`tools/model_routing.py` needs no install — it is stdlib-only and resolves its policy relative
to its own location. Import it and call `route()`:

```python
from model_routing import route, RouteTask, TaskType, SensitivityTier

# A codegen task on non-sensitive material.
decision = route(
    RouteTask(task_type=TaskType.CODEGEN, requires_tools=frozenset({"vault_recall"})),
    SensitivityTier.OPEN,
)

if decision.outcome.value == "routed":
    call_model(decision.chosen_model, ...)      # you execute; the router only decided
elif decision.outcome.value == "needs_approval":
    prompt_human(decision.candidate_model)      # then re-call with approved_model=...
else:  # "refused"
    handle_refusal(decision.refusal_reason)     # e.g. no eligible local model
```

Every call — routed, refused, or needs-approval — appends one `op:"route"` JSONL line to the
shared paios `audit.log`. The decision object carries a `rationale` string explaining *why*
that outcome was reached, and a `corr_id` to correlate it with the audit record.

## Key Concepts

- **Decide-only.** `route()` selects a model and enforces the egress floor, then returns. It
  performs no network I/O and imports no provider SDK. The caller is responsible for actually
  invoking `chosen_model`. This keeps the router trivially testable and keeps the safety
  guarantee (no hosted egress for `secret`) a property of a pure function, not of runtime
  discipline.
- **Sensitivity tiers** (`open` / `sensitive` / `secret`) come from `memory.SensitivityTier` —
  the *same* enum the vault uses, imported, never re-declared. They order from least to most
  restrictive:
  - **`open`** — route freely to the best-fit model per policy, hosted or local; no approval.
  - **`sensitive`** — prefer a trusted-local model; if none is available, the designated
    *trusted* frontier candidate may be offered, but only with explicit human approval.
  - **`secret`** — local-only. A hosted model is **never** offered, and if no local model is
    eligible the router refuses rather than fall back.
- **The egress gate is the floor.** Candidate resolution *proposes*; the gate *disposes*. It is
  the single chokepoint (`_apply_egress_gate`) that decides `allowed` / `blocked` /
  `needs_approval`, and it re-resolves the tier itself so it can never be talked past.
- **Fail closed.** An uncertain tier — `None`, a wrong type, or a string that is not an exact
  enum value — resolves to `secret`. Uncertainty is treated as the most sensitive case, so the
  safe default is automatic, not something the caller has to remember.
- **Approval by re-call.** A `needs_approval` outcome is not a callback or a held connection.
  The router hands back the `candidate_model`; once a human approves, the caller simply calls
  `route()` again with `approved_model=<that id>`, and the gate honors it. Approval state lives
  with the caller, never in the router.
- **Deterministic candidate order.** For a `(task_type, tier)` pair, candidates are the merged
  `primary → fallback → frontier_candidate`, de-duplicated first-occurrence-wins, filtered to
  enabled models. Declared policy array order is the tie-break — there is no scoring, no
  randomness, no wall-clock on the decision path.
- **Content-free audit.** The audit record captures routing metadata only — task type, tier,
  chosen/candidate model, gate verdict, outcome, rationale, and a fixed scalar projection of
  the task's *dimensions*. Raw task content and the free-form `eval_history` are **never**
  written; at most one bounded numeric `eval_score` is extracted.

## Package Exports

`model_routing` is a single importable module. Its public surface (its `__all__`) is:

| Export | Kind | Description |
|--------|------|-------------|
| `route` | function | The one entry point. Takes a `RouteTask` + tier, returns a `RoutingDecision`, writes one audit line. |
| `RouteTask` | dataclass | The unit of work: `task_type` plus optional `requires_tools`, budgets, and `eval_history`. Frozen/hashable. |
| `RoutingDecision` | dataclass | The single result shape for every outcome. `chosen_model` is usable only when `outcome == ROUTED`. |
| `RouteAuditRecord` | dataclass | The `op:"route"` audit line built from a decision. |
| `TaskType` | enum | The closed task-type set (`codegen`, `summarize`, `reason`, `classify`, `extract`, `converse`). |
| `Outcome` | enum | `routed` / `refused` / `needs_approval`. |
| `GateOutcome` | enum | The gate verdict: `allowed` / `blocked` / `needs_approval`. |
| `SensitivityTier` | enum | Re-exported from `memory` — `open` / `sensitive` / `secret`. |
| `RoutingError` | exception | Base error. `code` is a stable machine-readable tag. |
| `RouteInputError` | exception | A structurally malformed call (bad `task`/`task_type`). No audit record. |
| `PolicyConfigError` | exception | The policy file is malformed or inconsistent. Raised on load. |
| `DEFAULT_POLICY_FILENAME`, `POLICY_ENV_VAR` | constants | Policy file name and the env override var. |
| `RECALL_TOOL_NAME` | constant | The recall capability token (`vault_recall`), mirrored from the vault server. |
| `REFUSAL_NO_ELIGIBLE_LOCAL`, `REFUSAL_FALLBACK_EXHAUSTED`, `REFUSAL_FAIL_CLOSED` | constants | The `refusal_reason` value space. |

See [api-reference.md](./api-reference.md) for exact signatures, the policy schema, and the
outcome taxonomy.

## Configuration

There is one config file and one env var:

- **`tools/routing_policy.json`** — the routing policy: the `models` catalog (each with
  `hosted` / `trusted` / `tools` / `enabled` flags), per-tier `defaults`, and optional
  `by_task_type` overrides. It is validated in full on first load; any structural or
  consistency problem raises `PolicyConfigError` rather than routing on a half-valid table.
- **`PAIOS_ROUTING_POLICY`** (env var, optional) — an absolute path that overrides the default
  policy location. Unset, the router reads `routing_policy.json` alongside the module. The test
  suite uses this to point at throwaway policies.

The policy is loaded and validated **once per process** and cached immutably (`Policy` is a
frozen dataclass). Later `route()` calls do no file I/O. See
[Authoring the policy](./guides/integration.md#authoring-the-routing-policy) for the schema and
the validation rules.

## Further Reading

- [Architecture](./architecture.md) — the decide-only pipeline, the egress gate, fail-closed
  tier resolution, the content-free audit, the security model, and data flow
- [API Reference](./api-reference.md) — `route()`, every public type, the policy schema, the
  outcome/refusal taxonomy, and constants
- [Integration Guide](./guides/integration.md) — calling `route()`, authoring the policy, the
  approval re-call loop, `exclude`, troubleshooting

**Canonical homes** (this doc set links to, and does not duplicate, these):

- [FTS5 recall docs](../fts5-recall/README.md) — the `SensitivityTier` enum and the shared
  `audit.log` this router imports and writes to live in `tools/memory.py`
