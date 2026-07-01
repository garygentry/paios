# Model Routing — Architecture

This describes how the router in `tools/model_routing.py` is built and **why**. The design goal
is a single, auditable decision — *which model, and may it egress?* — computed by a pure
function with a sensitivity floor that fails closed. No dependency, no daemon, no network call
anywhere in the module. The router decides; it never executes.

## Shape of the module

The whole feature is one physical file, layered the way the vault's `memory.py` is:

1. **Data types & constants** — the enums (`TaskType`, `Outcome`, `GateOutcome`), the error
   hierarchy (`RoutingError` → `RouteInputError`, `PolicyConfigError`), the frozen dataclasses
   (`RouteTask`, `RoutingDecision`, `RouteAuditRecord`, and the internal `ModelEntry`,
   `TierRoute`, `Policy`, `GateResult`), and the refusal-reason / policy-path constants.
2. **Policy loader / validator / cache** — `_policy_path`, `_load_policy_file`,
   `_validate_policy`, and the process-lifetime cache behind `get_policy()`.
3. **Candidate resolution** — `_merged_route`, `resolve_candidates`, `_resolve_frontier`: pure
   functions that turn `(task_type, tier)` into an ordered candidate list.
4. **The egress gate** — `_resolve_effective_tier`, `_eligible_frontier`, `_apply_egress_gate`:
   the enforcement floor, a pure value transform producing a `GateResult`.
5. **Audit writer & dimensions projection** — `_eval_score`, `_route_dimensions`,
   `_audit_route`, `_finalize`: build and append exactly one content-free audit line.
6. **The public entry point** — `route()` and its private steps (`_validate_call`,
   `_resolve_tier`, `_filter_by_dimensions`, `_build_decision`).

The decision path is a **fixed chain of small pure functions** feeding one impure tail
(`route()` stamps a uuid + timestamp and appends the audit line). Everything upstream of that
tail is deterministic and I/O-free, which is what makes the safety guarantee testable as a
property rather than a runtime hope.

## The decide-only contract

`route()` returns a `RoutingDecision` and does nothing else observable except append one audit
line. It never:

- invokes a model or opens a socket,
- imports a provider SDK or the MCP SDK (stdlib-only on the decision path, REQ-MAINT-01),
- mutates the caller's `RouteTask` or the cached `Policy`.

`chosen_model` is a *recommendation*, usable for egress **only** when `outcome == ROUTED`. On
`NEEDS_APPROVAL` the model to consider is in `candidate_model` (not yet usable); on `REFUSED`
both are `None`. Keeping selection and execution separate means the entire egress guarantee
lives in one pure function that a test can exhaustively pin down.

## Design decisions

### 1. One tier taxonomy, imported not re-declared

`SensitivityTier` is imported from `memory.py`, the same enum the vault uses to decide what may
be indexed. The router deliberately does **not** define a parallel tier enum — a second
taxonomy that could drift out of sync with the vault's would be a security bug waiting to
happen. The audit `tier` value and the vault's `sensitivity:` frontmatter are guaranteed to
speak the same language because they are the same type.

### 2. The egress gate is the floor, and it re-resolves the tier itself

Candidate resolution proposes an ordered list; the gate (`_apply_egress_gate`) is the last word
on egress. Two things make it un-bypassable:

- It runs `_resolve_effective_tier` **first**, before any hosted branch is reachable, so it
  enforces the tier *it* computed — a caller cannot pre-compute a lenient tier and slip it past.
- It raises nothing. Every "no eligible model" case is a `GateResult` refusal, not an
  exception the caller might swallow. There is a single refusal constructor (`_refuse`) so a
  refusal always has a blocked gate, no chosen/candidate model, and a reason code.

The gate's per-tier logic:

- **`open`** — pick the first enabled candidate (best-fit per policy order); `allowed`/`routed`.
  Empty candidate set → `fallback_exhausted` refusal.
- **`sensitive`** — prefer the first enabled **local** (`hosted == false`) candidate and route
  to it with no approval. If there is no local route, consider the designated frontier
  candidate — but only via `_eligible_frontier`, which returns it *only* when it is
  hosted **and** trusted **and** enabled. A non-trusted frontier is never offered. If an
  eligible frontier exists and `approved_model` matches it → `routed`; otherwise
  `needs_approval` naming it as `candidate_model`. No eligible local and no trusted frontier →
  `no_eligible_local` refusal.
- **`secret` (and every fail-closed collapse)** — local-only. Route to the first enabled local
  model, or refuse. A hosted model is **never** reached in this branch.

### 3. Fail closed on any uncertain tier

`_resolve_effective_tier` maps caller input to the tier the gate enforces:

- a `SensitivityTier` member → itself,
- a bare `str` that exactly equals a member *value* → that member,
- **anything else** (`None`, wrong type, a near-miss string like `"Secret"` or `"sensitve"`) →
  `SensitivityTier.SECRET`.

Because the gate collapses uncertainty to the most restrictive tier and runs that check before
any hosted branch, an unknown or malformed tier can only ever route local-only or refuse — it
can never egress. The engine's `_resolve_tier` mirrors this exactly, so the tier written to the
audit is the *effective* tier the gate actually enforced, not the raw input.

The raw tier is still passed into the gate alongside the resolved one. That is deliberate: the
gate uses the raw value only to distinguish a **fail-closed** refusal/route (uncertain tier
collapsed to secret → `fail_closed_no_local` reason, "fail-closed" rationale) from a **genuine
secret** one (`no_eligible_local`, "secret-tier" rationale). The safety behavior is identical;
only the explanation differs, which matters for auditing why something was kept local.

### 4. Deterministic candidate resolution

`resolve_candidates` is a total, pure order:

```
merged = _merged_route(policy, task_type, tier)          # override shallow-merged over defaults
ordered = [merged.primary, *merged.fallback]             # declared order preserved
if merged.frontier_candidate: ordered.append(it)         # frontier last
→ drop duplicates (first occurrence wins)
→ keep only ids that exist in the policy AND are enabled
```

The merge (`_merged_route`) is key-by-key: an override's `primary`/`fallback` replaces the
default's, but an absent `frontier_candidate` in the override falls through to the default's.
There is no scoring and no randomness — declared policy array order (`model_order`) is the
implicit tie-break. This is what makes routing reproducible: identical `(task_type, tier)` plus
the same policy always yield the same ordered list, and therefore the same decision
(REQ-ROUTE-05).

Dimension filtering runs on top of this order and is also order-preserving: if
`task.requires_tools` is non-empty, only models whose policy entry has `tools == true` survive
(a non-tool model is never offered for a tool-requiring task). Budget/latency/cost hooks
(`_apply_budget_hooks`) are a v1 pass-through seam — the shape is in place so later versions can
prune by budget without touching the pipeline.

### 5. Policy loaded once, validated in full, cached immutably

`get_policy()` loads and validates the policy file exactly once per process and returns a frozen
`Policy` from a module-global cache thereafter — no file I/O on the hot path (REQ-PERF-01).
Validation is all-or-nothing: `_validate_policy` checks structure and cross-references before
any routing happens, and **every** failure raises `PolicyConfigError` (code
`POLICY_CONFIG_INVALID`), a setup-time error distinct from a per-call `refused` outcome. The
checks:

- **Structure** — `models` is a non-empty list of well-typed entries with unique non-empty ids
  and boolean flags; `defaults` names all three tiers, each a valid tier-route; `by_task_type`
  is keyed only by known task-type values and known tiers; every referenced model id exists in
  `models`.
- **Consistency** — at least one enabled **local** model exists (else `secret` work would be
  unsatisfiable by construction); a `sensitive` `frontier_candidate` must be hosted **and**
  trusted; a `secret` route may name **no** `frontier_candidate` and **no** hosted
  primary/fallback.

That last group encodes the safety invariants into the config contract: a policy that *could*
route secret work to a hosted model, or offer an untrusted frontier for sensitive work, is
rejected at load rather than trusted to behave at run time. A `PolicyConfigError` leaves the
cache unset, so a corrected file can be loaded on the next call. `_reset_policy_cache()` and
`get_policy(force_reload=True)` are test seams.

### 6. The audit is content-free by construction

Every outcome funnels through `_finalize`, which builds one `RouteAuditRecord` and appends it
via `_audit_route`. Two design choices keep task content out of the log:

- **A fixed scalar allow-list.** `_route_dimensions` projects a `RouteTask` onto exactly five
  keys: `context_budget`, `cost_budget`, `latency_budget_ms`, `requires_tools` (a sorted list),
  and `eval_score`. The free-form `eval_history` dict is **never** copied in; `_eval_score`
  extracts at most one bounded number from a single conventional key (`score`, else
  `reliability`), rejecting bools, nested containers, and non-coercible values — a malformed
  snapshot degrades to `None`, it never leaks or raises. This projection is tier-independent, so
  a secret task's record has the same content-free shape as any other.
- **An explicit field-map serializer.** `_audit_route` builds the payload dict by naming each
  field, not via `dataclasses.asdict`. The on-disk schema is therefore a deliberate surface
  that only changes when someone edits that map — a new field on the record can't silently start
  appearing in the log.

Writing mirrors the vault's `memory._audit` move-for-move: rotate first (`_rotate_audit`), then
append one JSONL line, and swallow `OSError` with a stderr warning. Persistence is best-effort
— a full disk warns but never breaks routing (REQ-OBS-01) — and there is no network call in the
path.

### 7. A single build-finalize-return funnel

`route()` has exactly one place that constructs the decision (`_build_decision`), one place that
writes the audit (`_finalize`), and one `return`. That structure is what makes "exactly one
record per call, no silent routing" a property of the code shape rather than a convention every
caller has to uphold (REQ-AUDIT-01). The only impure fields on the whole path are the
`corr_id` (a fresh uuid) and `ts` (wall-clock) stamped in `_build_decision`.

The one exception that writes **no** record is a structurally malformed call: `_validate_call`
raises `RouteInputError` when `task` is not a `RouteTask` or its `task_type` is not a `TaskType`
member. That is a caller bug caught before the pipeline starts — distinct from a per-call
refusal, which is a normal, audited outcome.

## Security model: no hosted egress without either open-tier or explicit approval

The egress guarantee is defended in layers, all inside one pure function:

1. **Fail-closed tier resolution runs first.** Before any branch that could pick a hosted
   model, the effective tier is resolved, and anything uncertain becomes `secret`. (Decision 3.)
2. **The secret / fail-closed branch never reaches hosted code.** It selects only from local
   (`hosted == false`) candidates and otherwise refuses. (Decision 2.)
3. **The sensitive frontier is gated twice.** `_eligible_frontier` offers a frontier candidate
   only when it is hosted **and** trusted **and** enabled, and even then egress requires
   `approved_model` to match — otherwise the outcome is `needs_approval`, which yields no usable
   `chosen_model`. (Decision 2.)
4. **The policy contract forbids unsafe tables.** Validation rejects any policy where secret
   could name a hosted model or sensitive could name an untrusted frontier. (Decision 5.)

Approval itself is stateless in the router: a `needs_approval` decision hands the
`candidate_model` back to the caller, and egress happens only if the caller re-calls with
`approved_model` set to that id. The router holds no connection open and remembers no approval.

## Data flow

```mermaid
graph TD
  A["route(task, tier, approved_model?, exclude?)"] --> B["_validate_call"]
  B -->|not a RouteTask / bad task_type| B1["raise RouteInputError<br/>(NO audit record)"]
  B -->|ok| C["_resolve_tier → effective tier<br/>(uncertain → SECRET)"]
  C --> D["get_policy() — cached, validated once"]
  D --> E["resolve_candidates<br/>primary → fallback → frontier, dedup, enabled"]
  E --> F["_filter_by_dimensions<br/>requires_tools → tools-capable only"]
  F --> G["drop ids in exclude"]
  G --> H["_apply_egress_gate (raw tier re-resolved inside)"]
  H --> H1{effective tier}
  H1 -->|open| O["first enabled → routed, else refused"]
  H1 -->|sensitive| S["local? → routed · else trusted frontier?<br/>approved → routed · else needs_approval · none → refused"]
  H1 -->|secret / fail-closed| K["local-only → routed, else refused<br/>(hosted NEVER reached)"]
  O --> I["_build_decision (+corr_id, ts)"]
  S --> I
  K --> I
  I --> J["_finalize → one op:\"route\" JSONL line to audit.log"]
  J --> R["return RoutingDecision"]
```

## Testing architecture

`tools/test_model_routing.py` (a stdlib `unittest` suite) covers the module without touching
the real policy or audit log: it points `$PAIOS_ROUTING_POLICY` at throwaway policies and uses
`_reset_policy_cache()` / `get_policy(force_reload=True)` between cases. It exercises the
enums and dataclasses, the full policy-validation matrix (each structural and consistency
failure), deterministic candidate resolution and the shallow merge, the egress gate across
every tier including the fail-closed collapses, the frontier approval hand-back, the
content-free dimensions projection and `eval_score` coercion, and the single-audit-record
guarantee. A **drift guard** asserts the locally-mirrored `RECALL_TOOL_NAME` still equals the
vault server's canonical token, so the two can't silently diverge. The suite runs under
`python3 -m unittest discover -s tools -p 'test_*.py'`.

## Related

- [API Reference](./api-reference.md) — `route()`, every public type, the policy schema, and the
  outcome/refusal taxonomy
- [Integration Guide](./guides/integration.md) — calling `route()`, authoring the policy, the
  approval re-call loop, and troubleshooting
- [FTS5 recall architecture](../fts5-recall/architecture.md) — `SensitivityTier`, the shared
  `audit.log`, and the rotation helpers this router imports from `tools/memory.py`
