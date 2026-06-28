# 03 — The Routing Engine (`route()` orchestration) (model-routing)

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> The **decide-only orchestration** of `route()` — the end-to-end control flow that turns a
> `RouteTask` + `SensitivityTier` into exactly one `RoutingDecision` and exactly one audit
> record. This document owns: call-shape validation (the malformed-call-vs-tier-value
> predicate), tier resolution / fail-closed entry, the ordering of the policy load → candidate
> resolution → dimension filter → egress gate → decision-build → audit-write pipeline,
> determinism, the deterministic candidate order, fallback-by-re-call (`exclude`), and the
> approval hand-back by re-call (`approved_model`).
>
> It binds to `00-core-definitions.md` for **every** type, enum, constant, and error
> (`RouteTask`, `RoutingDecision`, `Outcome`, `GateOutcome`, `TaskType`, `RouteInputError`,
> the `REFUSAL_*` constants, the `route` signature) and does **not** redefine them. It
> **delegates** policy load/validate to `02-policy-config.md`, the egress-gate verdict to
> `04-egress-gate.md`, and the audit record build/write to `05-audit-and-integration.md`. It
> does **not** re-specify those internals — it specifies the **orchestration that calls them**
> and the order in which they run.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-ROUTE-01 | `route()` returns a single `RoutingDecision` on every path | 2 (control flow), 8 (body) |
| REQ-ROUTE-02 | Decide-only — no model invocation, no socket, no context send | 1 (scope), 2 (no I/O on the path) |
| REQ-ROUTE-03 | Caller-declared tier, enforced not inferred | 3 (tier resolution) |
| REQ-ROUTE-05 | Determinism — identical inputs → identical decision | 6 (determinism), 6.1 (candidate order) |
| REQ-DIM-01 | Inspect the fixed dimension set | 5 (dimension filtering) |
| REQ-DIM-02 | Task type is a fixed closed enum (validated at entry) | 4 (input predicate) |
| REQ-DIM-03 | Tool-access dimension restricts candidates | 5.1 (`requires_tools` filter) |
| REQ-FALL-01 | Fallback downgrades within the tier's egress boundary | 7 (`exclude` re-call) |
| REQ-FALL-02 | Exhausted fallback → audited refusal, never escalation | 7.2 (exhaustion → REFUSED) |
| REQ-GATE-03 | Approval hand-back: caller re-call mechanism (caller side) | 8.1 (`approved_model` re-call) |
| REQ-GATE-05 | Fail closed on missing/unknown/ill-typed tier + record | 3 (tier resolution), 4 (contrast) |
| REQ-ERR-01 | Malformed call → `RouteInputError`, no record | 4 (input predicate) |
| REQ-AUDIT-01 | Exactly one audit record per call, every path | 2 (step g), 9 (single-writer invariant) |
| REQ-OBS-01 | Audit completeness as a structural property | 2 (single return funnel), 9 |

> Gate **internals** (the per-tier verdict logic, the trusted/local predicates) are owned by
> `04-egress-gate.md`; policy **load/validate** and candidate **resolution from the table** are
> owned by `02-policy-config.md`; the audit **record build + write** is owned by
> `05-audit-and-integration.md`. This document owns only the *orchestration and ordering*.

## 1. Purpose & scope

`route()` is the single public entry point (`00` §6). This document specifies its **body** —
the fixed sequence of steps it runs and the contract each step satisfies — without
re-implementing the helpers it calls. Everything `route()` does is in-process and
**decide-only** (REQ-ROUTE-02, C-3): it reads the cached policy table, filters candidates,
asks the gate for a verdict, builds one `RoutingDecision`, writes one audit record, and
returns. It performs **no network I/O, opens no socket, imports no provider SDK, and sends no
context** — the only external touch on the path is the best-effort audit append
(`05-audit-and-integration.md` §2), which is off the decision (REQ-PERF-01, tech-spec §3.10).

**Owned here vs. delegated:**

| Owns (specified here) | Delegates to |
|---|---|
| Call-shape validation predicate (§4) | `RouteInputError` type → `00` §7 |
| Tier resolution / fail-closed entry (§3) | per-tier gate verdict → `04-egress-gate.md` |
| Pipeline ordering a→h (§2) | — |
| Dimension filtering order + `requires_tools` filter (§5) | policy table shape → `02-policy-config.md` §2 |
| Determinism + deterministic candidate order (§6) | — |
| `exclude` fallback re-call semantics (§7) | gate-eligibility of a candidate → `04-egress-gate.md` |
| `approved_model` hand-back re-call semantics (§8.1) | gate re-evaluation → `04-egress-gate.md` §5 |
| Single-record / single-return invariant (§9) | `_audit_route` body → `05-audit-and-integration.md` §2 |
| policy load + `get_policy()` cache | `02-policy-config.md` §3 |
| candidate-list resolution from `defaults`/`by_task_type` | `02-policy-config.md` §2 |

## 2. `route()` end-to-end control flow (REQ-ROUTE-01, REQ-AUDIT-01, REQ-OBS-01)

`route()` runs a **fixed, totally-ordered** pipeline. Each non-raising path converges on a
**single** "build decision + write one record + return" funnel (§9), which is the structural
guarantee behind "exactly one record, no silent routing" (REQ-AUDIT-01, REQ-OBS-01):

1. **(a) Validate call shape (§4).** If `task` is not a `RouteTask`, or `task.task_type` is not
   a `TaskType` member → raise `RouteInputError` (REQ-ERR-01). **No record is written** —
   there is nothing coherent to record. This is the *only* path that does not produce a
   `RoutingDecision`.
2. **(b) Resolve tier (§3).** Coerce `tier` to a `SensitivityTier`. A missing / unknown /
   ill-typed tier does **not** raise — it **fails closed** to the most-restrictive tier
   (`SECRET`) and the call continues so a record is still produced (REQ-GATE-05, SC-10). The
   resolved (possibly fail-closed) tier is what every later step and the record use.
3. **(c) Load policy.** Obtain the cached policy via `get_policy()` (`02-policy-config.md` §3).
   A malformed config raises `PolicyConfigError` at this step (a setup error, not a per-call
   refusal — `00` §7); a valid config returns the in-memory table (no per-call file I/O,
   REQ-PERF-01).
4. **(d) Resolve candidate list.** Ask the policy layer for the ordered candidate model ids for
   `(task.task_type, resolved_tier)` via `resolve_candidates(...)` (`02-policy-config.md` §6):
   the `by_task_type` override merged over `defaults`, expressed as a **deterministic total
   order** (§6.1). The table only *proposes* candidates — the gate is still the last word (step
   f).
5. **(e) Apply dimension filters (§5), then `exclude` and id→record resolution.** Restrict the
   candidate ids by the task's dimensions: drop models lacking a required tool capability
   (`requires_tools`, REQ-DIM-03) and apply the budget hooks (REQ-DIM-01). Then remove any id in
   the caller's `exclude` set (§7, fallback by re-call) and resolve each surviving id to its
   `ModelEntry` via `policy.model_index` — the gate consumes a `list[ModelEntry]`
   (`04-egress-gate.md` §3). Filtering and resolution both preserve the candidate order.
6. **(f) Apply the egress gate (§ `04-egress-gate.md`).** Hand the resolved, ordered
   `ModelEntry` list, the resolved tier, the resolved `frontier_candidate`
   (`defaults[tier].frontier_candidate` merged with any `by_task_type` override, resolved to a
   `ModelEntry`, or `None`), and `approved_model` to `_apply_egress_gate(...)`
   (`04-egress-gate.md` §6). The gate is applied **unconditionally** and is **the last word**:
   it returns a `GateResult` describing the verdict (`ALLOWED`/`BLOCKED`/`NEEDS_APPROVAL`), the
   `chosen_model` or `candidate_model`, and a `refusal_reason` when blocked. No table entry can
   bypass it (REQ-GATE-01, REQ-SEC-01 — gate internals in `04`).
7. **(g) Build `RoutingDecision` + write exactly one audit record.** Map the `GateResult` to a
   single `RoutingDecision` (the outcome→field-population table, `00` §4), project the
   `dimensions` scalar allow-list, stamp `corr_id`/`ts`, then call `_finalize(decision)` exactly
   once (`05-audit-and-integration.md` §2). This is the single convergence funnel (§9).
8. **(h) Return** the `RoutingDecision`.

> Steps (b)–(g) **always** produce a `RoutingDecision` and write **exactly one** record — refused,
> needs-approval, and routed alike (REQ-AUDIT-01, SC-5). Only step (a) — a broken *call* — exits
> without a record (REQ-ERR-01). The asymmetry is the hard predicate of §4.

```
route(task, tier, *, approved_model, exclude)
  (a) _validate_call(task)               §4   → RouteInputError (NO record) | continue
  (b) rtier = _resolve_tier(tier)        §3   → fail-closed SECRET on uncertainty (record continues)
  (c) policy = get_policy()              02§3 → PolicyConfigError on malformed config
  (d) cands  = resolve_candidates(policy, task.task_type, rtier)   02§6  (deterministic order §6.1)
  (e) cands  = _filter_by_dimensions(cands, task, policy)          §5   (REQ-DIM-01/03)
      cands  = [c for c in cands if c not in exclude]              §7   (fallback by re-call)
      entries = [policy.model_index[c] for c in cands]                  (id → ModelEntry for the gate)
      fc      = _resolve_frontier(policy, task.task_type, rtier)        (frontier_candidate → ModelEntry | None)
  (f) gate   = _apply_egress_gate(rtier, entries,
                                  frontier_candidate=fc,
                                  approved_model=approved_model)   04§6 (LAST WORD)
  (g) decision = _build_decision(gate, task, rtier)               §9
      _finalize(decision)                                          05§2 (EXACTLY ONE)
  (h) return decision
```

## 3. Tier resolution — fail closed, still record (REQ-ROUTE-03, REQ-GATE-05, SC-10)

The caller supplies `tier`; the router **trusts and enforces** it and never infers it from
content (REQ-ROUTE-03, C-4). But an *uncertain* tier value is not a malformed call — it is a
safety event that must **fail closed and be recorded** (REQ-GATE-05, SC-10). Tier resolution
collapses every uncertain tier to the most-restrictive tier so no later step can consider a
hosted candidate:

```python
def _resolve_tier(tier: "SensitivityTier | object") -> SensitivityTier:
    """Resolve the caller-supplied tier to an enforced SensitivityTier, FAILING CLOSED.

    A missing (None), wrong-typed, or out-of-enum tier value is NOT a malformed call — per
    REQ-GATE-05 / SC-10 it is treated as the MOST-RESTRICTIVE tier (SECRET-equivalent:
    local-only / refuse) so the egress gate (04) cannot consider any hosted candidate. The
    call then CONTINUES so exactly one audit record is still written (REQ-OBS-01) — contrast
    with _validate_call (§4), which raises with no record for a structurally broken call.

    Returns:
        The caller's tier when it is a valid SensitivityTier member; otherwise
        SensitivityTier.SECRET (the most-restrictive resolved tier — 00 §4 `RoutingDecision.tier`).
    """
    if isinstance(tier, SensitivityTier):
        return tier
    # Tolerate a bare string that names a valid tier (e.g. deserialized "secret"); anything
    # else — None, wrong type, unknown string — fails closed to the most-restrictive tier.
    if isinstance(tier, str):
        try:
            return SensitivityTier(tier)
        except ValueError:
            return SensitivityTier.SECRET
    return SensitivityTier.SECRET
```

- The **resolved** tier (never the raw argument) flows into candidate resolution (step d), the
  gate (step f), and the `RoutingDecision.tier` / audit record (`00` §4) — so a fail-closed
  call is auditable as having been enforced at `SECRET` (SC-10).
- When the resolved tier is `SECRET` **and no eligible local candidate survives**, the gate
  returns a refusal whose `refusal_reason` is `REFUSAL_FAIL_CLOSED` (`00` §8,
  `REFUSAL_FAIL_CLOSED = "fail_closed_no_local"`) when the trigger was an uncertain tier, vs.
  `REFUSAL_NO_ELIGIBLE_LOCAL` for a genuinely-declared `secret` with no local — the gate
  chooses between them (`04-egress-gate.md` §4). This document only guarantees the *resolved
  tier* it hands the gate.

> **Why not raise?** SC-10 requires a missing/unknown tier to "return a local-only or refusal
> decision … **and record it**." A raise would produce no record, violating REQ-OBS-01. The
> raise path is reserved exclusively for a broken *call* (§4). This is the V-001 resolution
> from tech-spec §3.11, asserted in `00` §7.

## 4. Input-validation predicate — the malformed-call boundary (REQ-ERR-01, REQ-DIM-02)

Step (a) is the **only** path that raises and writes **no** record. The predicate is exact and
narrow — it fires solely for a structurally malformed *call*, never for a tier *value*:

```python
def _validate_call(task: "object") -> None:
    """Reject a structurally malformed CALL with RouteInputError (REQ-ERR-01) BEFORE any
    decision work — so no incoherent record is written (00 §7).

    Raises RouteInputError if and only if:
      - `task` is not a RouteTask instance, OR
      - `task.task_type` is not a member of the TaskType enum (absent / wrong type /
        out-of-enum value — REQ-DIM-02: a task_type outside the closed enum is malformed
        input, never silently routed).

    Does NOT validate the tier — a tier-value problem fails closed WITH a record (§3), it does
    not raise. Does NOT validate budgets/eval_history (those are policy inputs, not call-shape).

    Returns None on a well-formed call (the common path).
    """
    if not isinstance(task, RouteTask):
        raise RouteInputError("task must be a RouteTask instance")
    if not isinstance(task.task_type, TaskType):
        raise RouteInputError(
            "task_type must be a member of the TaskType enum "
            "(codegen|summarize|reason|classify|extract|converse)"
        )
```

- `RouteTask` does not enforce `task_type` membership at construction (`00` §3) — a dict-built
  or deserialized task can carry a bogus `task_type`. The check here makes that failure take
  the **same** structured `RouteInputError` path (tech-spec §3.2/§3.11). `RouteInputError.code
  == "ROUTE_INPUT_INVALID"` (`00` §7); the message is actionable and leak-free (no task content).
- **Explicit contrast (the hard predicate, tech-spec §3.11):**

  | Failure | Kind | Outcome | Record? |
  |---|---|---|---|
  | `task` not a `RouteTask` / `task_type` out of enum | broken **call** | raise `RouteInputError` | **No** (REQ-ERR-01) |
  | `tier` `None` / wrong type / unknown | uncertain **tier value** | fail closed to `SECRET` (§3) | **Yes — exactly one** (REQ-GATE-05, SC-10, REQ-OBS-01) |

  A broken *call* raises; an uncertain *tier* records. These are the only two responses to
  invalid input, and they are mutually exclusive.

## 5. Dimension filtering (REQ-DIM-01, REQ-DIM-03)

After candidates are resolved from the table (step d), step (e) restricts them by the task's
dimensions. Filtering is **order-preserving** (it never reorders, only removes) so the
determinism guarantee (§6) holds, and it runs **before** the gate (the gate is the last word
over whatever survives):

```python
def _filter_by_dimensions(
    candidates: "list[str]",
    task: RouteTask,
    policy: "Policy",
) -> list[str]:
    """Remove candidate model ids that cannot satisfy the task's fixed dimensions (REQ-DIM-01),
    preserving candidate order (determinism — §6). Pure; reads only the cached policy model
    table (02 §2). Does NOT apply the egress gate (that is 04, run after this).

    Filters applied (v1):
      - tool access (REQ-DIM-03): if task.requires_tools is non-empty, keep only models whose
        policy entry has `tools: true` (§5.1).
      - budgets (REQ-DIM-01): the context/cost/latency budget HOOK (§5.2) — v1 minimal.

    Returns the filtered, still-ordered candidate id list (possibly empty — an empty list is a
    valid input to the gate, which then refuses).
    """
    out = candidates
    if task.requires_tools:
        out = [m for m in out if policy.model_index[m].tools]    # §5.1 — REQ-DIM-03
    out = _apply_budget_hooks(out, task, policy)                  # §5.2 — REQ-DIM-01 hook
    return out
```

> `policy.model_index` is the per-id `{id: ModelEntry}` map owned by `02-policy-config.md` §1.4
> (each `ModelEntry` carries `hosted`/`trusted`/`tools`/`enabled` — tech-spec §4.2). Every id in
> `candidates` is known and `enabled` (it came from `resolve_candidates`, `02` §6), so the
> `policy.model_index[m]` lookup is total here. This document references the map; it does not
> define the model record.

### 5.1 Tool-access filter (REQ-DIM-03)

When `task.requires_tools` is non-empty (e.g. `{RECALL_TOOL_NAME}` — `"vault_recall"`, `00`
§8), eligible candidates are restricted to models whose policy entry declares `tools: true`
(tech-spec §3.2/§4.2). The router treats `requires_tools` as **opaque capability tokens**: in
v1 the policy `tools` flag is a single boolean gate (a model either supports tool calling or
not), so *any* non-empty `requires_tools` requires `tools: true`. `route()` itself never
invokes a tool — it only constrains the candidate set (decide-only, REQ-ROUTE-02; REQ-RECALL-01).

```python
# Example: a memory-backed task that needs the recall tool only routes to tool-capable models.
task = RouteTask(task_type=TaskType.REASON, requires_tools=frozenset({RECALL_TOOL_NAME}))
# candidates are pre-filtered to policy models with tools == True before the gate runs.
```

### 5.2 Budget hooks (REQ-DIM-01) — v1 minimal

The PRD lists context / cost / latency budget as fixed dimensions the policy **MAY** read
(REQ-DIM-01; "the policy MAY use it", `00` §3). v1 keeps this minimal but specifies the seam so
later tuning needs no enforcement change (REQ-MAINT-02):

```python
def _apply_budget_hooks(
    candidates: "list[str]",
    task: RouteTask,
    policy: "Policy",
) -> list[str]:
    """Budget-dimension filter HOOK (REQ-DIM-01). v1 default: PASS-THROUGH — no candidate is
    dropped on budget, because the shipped minimal policy carries no per-model budget envelopes
    (tech-spec §4.2 model records have no max-context/cost/latency fields). The hook exists so a
    future policy can add budget envelopes WITHOUT touching the gate or route() ordering
    (REQ-MAINT-02). When task.context_budget / cost_budget / latency_budget_ms are None
    (unconstrained — 00 §3) this is unconditionally a no-op.

    Returns candidates unchanged in v1; order preserved.
    """
    return candidates
```

- The budget **values** still reach the audit record via the `dimensions` allow-list
  (`00` §5) regardless of whether the hook filters on them — explainability is preserved even
  when the hook is a no-op (REQ-AUDIT-02).
- Making this an explicit, named pass-through (rather than omitting it) keeps the dimension set
  the stable contract while the table stays volatile (REQ-MAINT-02, C-7).

## 6. Determinism (REQ-ROUTE-05, SC-9)

Given identical `(task, tier, approved_model, exclude, policy)`, `route()` returns an
**identical** `RoutingDecision` in every field **except** `corr_id` and `ts`:

- **No randomness, no wall-clock-dependent selection.** Candidate resolution (step d), dimension
  filtering (step e), and the gate (step f) are pure functions of their inputs. `RouteTask` is a
  frozen, hashable dataclass (`00` §3) and `exclude` is a frozenset, so "identical inputs" is
  well-defined by value equality.
- **`corr_id` and `ts` are the ONLY non-determinism, isolated to identity.** `corr_id =
  uuid.uuid4().hex` and `ts = datetime.now(timezone.utc).isoformat()` are stamped at decision
  build time (step g). They appear only on `RoutingDecision.corr_id` / `.ts` and the record —
  they **never** feed candidate selection, the dimension filter, or the gate. Stripping them, two
  decisions for identical inputs are field-for-field equal (`00` §4; tech-spec §3.7).
- **Verification:** call `route()` twice with identical inputs; assert the decisions are equal
  after blanking `corr_id`/`ts` (SC-9, `06-testing-strategy.md`).

### 6.1 The deterministic total candidate order

For determinism to hold across the gate and fallback, the candidate list (step d) MUST be a
**deterministic total order**, fixed as:

1. The `by_task_type[task_type][tier].primary` model (if present), then
2. the `defaults[tier].primary` model (if not already listed), then
3. the `defaults[tier].fallback` list **in declared array order** (and, when present, the
   `sensitive` tier's `frontier_candidate` appended as the approval-eligible frontier — its
   exact position in the order is owned by `04-egress-gate.md` §3, since it is gate-conditional),
4. with **duplicates removed keeping first occurrence**.

This order is produced by `resolve_candidates(...)` (`02-policy-config.md` §2) — JSON array
order is preserved by `json.load` (a Python `list`), so the order is stable across runs and
process restarts for a fixed config (SC-6/SC-9). The dimension filter (§5) and `exclude` (§7)
only **remove** from this order; they never reorder. The gate then walks the surviving order
and takes the **first** gate-eligible candidate (§7.1), making "the chosen model" a pure
function of the ordered list.

## 7. Fallback by re-call — the `exclude` argument (REQ-FALL-01, REQ-FALL-02)

`route()` is decide-only and **never probes the network**; model availability is
**policy-declared** via each model's `enabled` flag (tech-spec §3.9, OQ-D). A *runtime* failure
of the chosen model is reported by the **caller**, which re-calls `route()` with the failed id
added to `exclude`:

```python
# Caller pattern (REQ-FALL-01): the chosen model failed at call time → re-route, excluding it.
d1 = route(task, tier)                          # → ROUTED chosen_model="frontier-a"
# ... caller's actual frontier-a call fails at runtime ...
d2 = route(task, tier, exclude=frozenset({"frontier-a"}))   # → next gate-eligible candidate
```

### 7.1 Engine behavior under `exclude`

The engine removes the `exclude`d ids from the candidate set **before** calling the gate
(step e), so the gate never sees an excluded model (`04-egress-gate.md` §9). Within the gate's
per-tier egress boundary, the gate then walks the deterministic candidate order (§6.1) of the
surviving `ModelEntry` list and selects the **first** candidate that is (a) `enabled` in policy
(re-checked by the gate as defense-in-depth) and (b) gate-eligible for the resolved tier
(`04-egress-gate.md` §6). Crucially:

- Fallback **never crosses the tier's egress boundary** (REQ-FALL-01): for `secret` the
  candidate pool is local-only; for `sensitive` a frontier fallback still yields
  `needs_approval` (or is excluded if not trusted); `exclude` can only *narrow* the pool, never
  widen it. The boundary is the gate's, not `exclude`'s.
- `exclude` is part of the determinism tuple (§6): identical `(task, tier, approved_model,
  exclude, policy)` → identical decision.

### 7.2 Exhaustion → audited refusal (REQ-FALL-02, SC-4)

If `exclude` (plus `enabled:false` and gate-ineligibility) removes **every** gate-eligible
candidate within the boundary, the gate returns `BLOCKED` and `route()` builds:

```python
RoutingDecision(
    outcome=Outcome.REFUSED,
    chosen_model=None,
    candidate_model=None,
    gate=GateOutcome.BLOCKED,
    refusal_reason=REFUSAL_FALLBACK_EXHAUSTED,   # "fallback_exhausted" (00 §8)
    ...                                          # tier, task_type, rationale, dimensions, corr_id, ts
)
```

and writes its **own** audit record (step g) — never a silent escalation to a hosted model
(REQ-FALL-02). `REFUSAL_FALLBACK_EXHAUSTED` is the `00` §8 constant. (For a `secret`/fail-closed
call with no local candidate even before `exclude`, the refusal reason is
`REFUSAL_NO_ELIGIBLE_LOCAL` / `REFUSAL_FAIL_CLOSED` instead — the gate distinguishes them,
`04` §4; `exclude`-driven exhaustion is specifically `fallback_exhausted`.)

## 8. Full `route()` body (REQ-ROUTE-01, REQ-API-01)

The public signature and full contract live in `00` §6 (copied there verbatim from this
contract). Below is the **body structure** — the orchestration calling the §3–§7 helpers and
the delegated helpers from `02`/`04`/`05`. (Type/enum/error names are `00`'s, used verbatim.)

```python
def route(
    task: RouteTask,
    tier: SensitivityTier,
    *,
    approved_model: "str | None" = None,
    exclude: "frozenset[str]" = frozenset(),
) -> RoutingDecision:
    """Decide-only model router. See 00 §6 for the full Args/Returns/Raises contract. This is
    the orchestration body (03 §2): validate → resolve tier → load policy → resolve candidates
    → filter dimensions → egress gate → build decision + write ONE record → return. Never
    invokes a model, opens a socket, or sends context (REQ-ROUTE-02)."""
    # (a) Validate the CALL shape — raises RouteInputError, writes NO record (§4, REQ-ERR-01).
    _validate_call(task)

    # (b) Resolve the tier — fail closed to SECRET on any uncertainty, CONTINUE so a record is
    #     still written (§3, REQ-GATE-05, SC-10). Never raises.
    rtier = _resolve_tier(tier)

    # (c) Load the cached policy — raises PolicyConfigError on a malformed config (02 §3).
    policy = get_policy()

    # (d) Resolve the deterministic, ordered candidate id list (02 §6, §6.1).
    candidates = resolve_candidates(policy, task.task_type, rtier)

    # (e) Apply dimension filters (tool access + budget hook), order-preserving (§5); then drop
    #     excluded ids (§7) and resolve each surviving id to its ModelEntry — the gate consumes
    #     list[ModelEntry] (04 §3). Resolution preserves order.
    candidates = _filter_by_dimensions(candidates, task, policy)
    candidates = [c for c in candidates if c not in exclude]          # §7 — fallback by re-call
    entries = [policy.model_index[c] for c in candidates]            # id → ModelEntry (02 §1.4)
    frontier = _resolve_frontier(policy, task.task_type, rtier)      # frontier_candidate → ModelEntry | None

    # (f) Apply the egress gate — the unconditional LAST WORD over the surviving candidates
    #     (04 §6). Returns a GateResult (verdict, chosen/candidate model, refusal_reason).
    gate = _apply_egress_gate(
        rtier, entries,
        frontier_candidate=frontier,     # §6.1 step 3 — sensitive opt-in (REQ-GATE-03)
        approved_model=approved_model,   # §8.1 — approval hand-back (REQ-GATE-03 caller side)
    )

    # (g) Build EXACTLY ONE decision and write EXACTLY ONE audit record (§9, REQ-AUDIT-01).
    decision = _build_decision(gate, task, rtier)   # maps GateResult → RoutingDecision (00 §4)
    _finalize(decision)                             # 05 §2 — builds the RouteAuditRecord and appends it via _audit_route (best-effort)

    # (h) Return the single decision (REQ-ROUTE-01).
    return decision
```

- `get_policy()`, `resolve_candidates(...)`, `policy.model_index[...]` → `02-policy-config.md`.
- `_apply_egress_gate(...)` and the `GateResult` shape → `04-egress-gate.md` §6/§2.
- `_resolve_frontier(policy, task_type, tier)` resolves the effective `frontier_candidate` for
  the `(task_type, tier)` route — the `by_task_type` override merged over `defaults[tier]`, the
  same shallow merge as `resolve_candidates` (`02-policy-config.md` §6) — to its `ModelEntry`
  via `policy.model_index`, or `None` when the route names none (only the `sensitive` tier sets
  one). Pure; reads only the cached `Policy`.
- `_finalize(decision)` (builds the `RouteAuditRecord` incl. the `dimensions` allow-list and
  `eval_score` derivation, then appends it via the best-effort `_audit_route` `audit.log` write) →
  `05-audit-and-integration.md` §2/§4. `_build_decision(...)` is the local mapping in §9.

### 8.1 Approval hand-back by re-call — the `approved_model` argument (REQ-GATE-03, tech-spec §3.8)

A `NEEDS_APPROVAL` decision is **not usable for egress** (`00` §4 — `chosen_model is None` for
that outcome). The caller obtains human approval **out-of-band**, then **re-calls** `route()`
with `approved_model=<the named candidate>`:

```python
# Caller pattern (REQ-GATE-03): sensitive work → frontier candidate awaits approval.
d1 = route(task, SensitivityTier.SENSITIVE)
assert d1.outcome is Outcome.NEEDS_APPROVAL and d1.candidate_model == "frontier-a"
# ... operator approves frontier-a out of band ...
d2 = route(task, SensitivityTier.SENSITIVE, approved_model="frontier-a")
assert d2.outcome is Outcome.ROUTED and d2.chosen_model == "frontier-a"   # own audit record
```

Engine responsibilities for the hand-back (the **caller side** of REQ-GATE-03 — the gate
*verdict* itself is `04-egress-gate.md` §5):

1. `approved_model` is passed straight to the gate (step f). `route()` does **not** short-circuit
   on it — the gate **re-evaluates from scratch** over the freshly-resolved, dimension-filtered
   candidate list.
2. If `approved_model` **matches** a candidate that is still gate-eligible (the same trusted /
   no-retention frontier candidate the prior call named, tier-permitted), the gate returns
   `ALLOWED` with `chosen_model == approved_model`; `route()` builds an `outcome=ROUTED` decision
   and writes its **own** audit record — the approval transition is itself observable (SC-5).
3. If `approved_model` **does not match** a gate-eligible candidate, it is **ignored** — approval
   **cannot widen the egress boundary**. The gate re-evaluates as if no approval were given:
   - an `approved_model` naming a **non-trusted** frontier, a **`secret`-tier** hosted model, an
     **excluded** id, a `disabled` model, or a model **absent from the candidate list** has no
     effect; the call resolves to whatever the gate would otherwise return (`needs_approval`
     again for a still-pending sensitive frontier, or `refused`). This is the SC-2/SC-12 floor:
     approval is a *confirmation* of a gate-eligible candidate, never an override of the gate.
4. Every hand-back re-call produces its **own** single audit record (step g) — the `d1`
   needs-approval line and the `d2` routed line are two records, making the approval transition
   fully auditable (REQ-AUDIT-01, REQ-OBS-01).

## 9. Single-decision / single-record convergence (REQ-AUDIT-01, REQ-OBS-01)

Every non-raising path converges on **one** decision-build + **one** record-write. `route()`
has exactly **one** `_build_decision` call, **one** `_finalize` call, and **one** `return` —
there is no early-return that skips the record. `_build_decision` maps the gate verdict onto the
`00` §4 outcome→field-population table:

```python
def _build_decision(gate: "GateResult", task: RouteTask, rtier: SensitivityTier) -> RoutingDecision:
    """Map the egress-gate verdict (04 §2) to the single RoutingDecision shape (00 §4),
    honoring the outcome→field-population invariant exactly. Stamps corr_id/ts (the only
    non-determinism, §6). Pure except for those two identity fields.

    Mapping (00 §4 table):
      GateOutcome.ALLOWED        → Outcome.ROUTED         (chosen_model set, candidate=None, refusal=None)
      GateOutcome.NEEDS_APPROVAL → Outcome.NEEDS_APPROVAL (candidate_model set, chosen=None, refusal=None)
      GateOutcome.BLOCKED        → Outcome.REFUSED        (chosen/candidate=None, refusal_reason set)
    """
    dims = _route_dimensions(task)            # 05 §5 — fixed scalar allow-list (REQ-AUDIT-04)
    return RoutingDecision(
        outcome=gate.outcome,                 # gate already maps verdict→outcome (04 §2)
        chosen_model=gate.chosen_model,       # set iff ALLOWED
        candidate_model=gate.candidate_model, # set iff NEEDS_APPROVAL
        tier=rtier,
        task_type=task.task_type,
        gate=gate.gate,                       # the GateOutcome verdict (04 §2)
        rationale=gate.rationale,             # human-readable why (04 §2; REQ-AUDIT-02)
        dimensions=dims,
        corr_id=uuid.uuid4().hex,             # §6 — identity only, never feeds the decision
        ts=datetime.now(timezone.utc).isoformat(),
        refusal_reason=gate.refusal_reason,   # a REFUSAL_* constant iff BLOCKED (00 §8)
    )
```

- `_route_dimensions` and `_finalize` (which builds the `RouteAuditRecord` and appends it via
  `_audit_route`) are owned by `05-audit-and-integration.md` (§5/§2); this document only fixes
  that they are each called **once**, after the gate, before the single `return`.
- **Audit-write failure is best-effort** (`05` §2, tech-spec §4.4): the `_audit_route` append
  inside `_finalize` catches `OSError`, warns to stderr, and does not propagate — `route()` still
  returns its decision. The *record is always produced on every path*; only durable persistence is
  best-effort (REQ-OBS-01 reconciliation, tech-spec §4.4). The single-call structure here is what
  makes "exactly one record per call" hold by construction.

## Dependencies

Must be implemented / available before this document's `route()` body can be assembled:

- **`00-core-definitions.md`** — `RouteTask`, `RoutingDecision`, `Outcome`, `GateOutcome`,
  `TaskType`, `SensitivityTier` (imported), `RouteInputError`, `PolicyConfigError`, the
  `REFUSAL_*` constants (§8), `RECALL_TOOL_NAME`, and the `route()` signature (§6).
- **`01-architecture-layout.md`** — the single-module layout (`tools/model_routing.py`), the
  internal section ordering (§7), and the public export surface.
- **`02-policy-config.md`** — `get_policy()` (cached load + `PolicyConfigError`),
  `resolve_candidates(policy, task_type, tier)` (the deterministic ordered candidate list,
  §6.1), and the `policy.model_index[id]` record map (`ModelEntry` with
  `tools`/`enabled`/`hosted`/`trusted`).
- **`04-egress-gate.md`** — `_apply_egress_gate(tier, candidates, *, frontier_candidate,
  approved_model)` (where `candidates` is a `list[ModelEntry]`) and its `GateResult` shape (the
  `gate` verdict and paired `outcome`, `chosen_model`/`candidate_model`, `rationale`,
  `refusal_reason`); the per-tier eligibility, the trusted-frontier candidate handling (§6.1
  step 3), and the `REFUSAL_*` selection (§3, §7.2).
- **`05-audit-and-integration.md`** — `_route_dimensions(task)` (the scalar allow-list +
  `eval_score`) and `_finalize(decision)` (builds the `RouteAuditRecord` and appends it via
  `_audit_route`, best-effort).

This document depends on `00`–`02`, `04`, `05`; nothing depends on it except the `route()`
assembly itself (`01` §7 step 9).

## Verification

An implementation matches this spec when:

- [ ] A call where `task` is not a `RouteTask`, or `task.task_type` is not a `TaskType` member,
      raises `RouteInputError` (`ROUTE_INPUT_INVALID`) and writes **no** audit record (§4,
      REQ-ERR-01) — assert via a spy on `_audit_route`.
- [ ] A call with `tier=None` / a wrong-typed tier / an unknown tier-string returns a decision
      that is **never** `ROUTED` to a hosted model, is enforced at `SensitivityTier.SECRET`, and
      writes **exactly one** record (§3, REQ-GATE-05, SC-10).
- [ ] The malformed-call vs. tier-value boundary holds: broken call raises (no record); uncertain
      tier records (no raise) — the two §4 table rows are both asserted.
- [ ] A task with `requires_tools={RECALL_TOOL_NAME}` only ever yields a `chosen_model` whose
      policy entry has `tools == true`; a config with no tool-capable eligible model refuses
      rather than routing to a non-tool model (§5.1, REQ-DIM-03).
- [ ] The budget hook is a named pass-through in v1 and dropping it changes no decision, yet the
      budget values still appear in the record's `dimensions` (§5.2, REQ-DIM-01/AUDIT-02).
- [ ] Two `route()` calls with identical `(task, tier, approved_model, exclude, policy)` produce
      decisions equal in every field after blanking `corr_id`/`ts` (§6, REQ-ROUTE-05, SC-9).
- [ ] `corr_id`/`ts` differ between two identical-input calls and never affect `chosen_model` /
      `outcome` / `gate` (§6).
- [ ] Re-calling with `exclude={chosen_model}` selects the next gate-eligible candidate within the
      tier's egress boundary, never a hosted model for `secret` (§7.1, REQ-FALL-01, SC-4).
- [ ] Re-calling with an `exclude` that empties the boundary returns
      `outcome=REFUSED, gate=BLOCKED, refusal_reason=REFUSAL_FALLBACK_EXHAUSTED` plus one record
      (§7.2, REQ-FALL-02).
- [ ] A `sensitive`-tier frontier route returns `NEEDS_APPROVAL` with `candidate_model` named;
      re-calling with `approved_model=<that candidate>` returns `ROUTED` with `chosen_model ==`
      the candidate and writes its own record (§8.1, REQ-GATE-03, SC-3/SC-12).
- [ ] An `approved_model` that does not match a gate-eligible candidate (non-trusted, secret-tier,
      excluded, disabled, or absent) is ignored — the gate re-evaluates and approval never widens
      the boundary (§8.1, SC-2/SC-12).
- [ ] Every non-raising path (routed / refused / needs-approval) calls `_build_decision` once and
      `_finalize` once, with exactly one `return` and no record-skipping early exit (§9,
      REQ-AUDIT-01, REQ-OBS-01).
- [ ] `route()` performs no network I/O / opens no socket / imports no provider SDK on the path
      (REQ-ROUTE-02, REQ-PERF-01 structural floor).
