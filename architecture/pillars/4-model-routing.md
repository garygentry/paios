# Model Routing

> The "CPU / scheduler" pillar. Where [[3-orchestration]] decides *what runs* over the
> substrate, this pillar decides *which model each unit of work runs on* — the policy that
> picks a model (and route) for a given call. The governing bet is **pragmatic cloud-first**:
> the frontier hosted model is the default brain, local models are a deliberate exception, and
> what may be sent off-host is bounded by the sensitivity tiers in [[security-posture]]. This
> pillar fixes the *decision and the dimensions a routing policy weighs*; the concrete
> deterministic routing table is deferred to the routing implementation feature.

## Decision

**Routing is policy-driven with a pragmatic cloud-first frontier default: by default a call
goes to the best available frontier hosted model, and routing elsewhere (local model, cheaper
model, or refusal-to-egress) is a deliberate, dimension-driven exception — never the other way
around.**

- **Cloud-first frontier default (C-1).** The default route for a unit of work is the strongest
  frontier hosted model that fits the task. PAI-OS does not start from "run everything locally
  and reach for the cloud only when forced"; it starts from the frontier and steps *down* or
  *off-host* only when a routing dimension demands it. Capability is the default optimization
  target; cost, latency, and locality are constraints applied on top.
- **Routing is a policy over named dimensions, not a hardcoded model name.** The harness does
  not bake in "always call model X." It inspects a fixed set of **routing policy dimensions**
  (below) for each call and selects a model/route accordingly. The dimension set is the stable
  contract; the weighting and the concrete model choices are policy that evolves.
- **Sensitivity gates egress, and the gate is the routing boundary.** The sensitivity tier of
  the context (`open` / `sensitive` / `secret`, owned by [[security-posture]]) is a first-class
  routing input: `secret` context never egresses and forces a local-only route (or refusal),
  `sensitive` context routes only to trusted providers under a human-approval gate, and `open`
  context routes freely. Routing is therefore where the negative-memory floor is enforced at
  call time.
- **Local-default / frontier-opt-in-and-audited for sensitive work.** For work touching
  non-`open` data the posture inverts: the safe local route is the default and sending context
  to a frontier provider is an opt-in, human-approved, audited action — the same HITL gate the
  [[3-orchestration]] pillar places before sensitive egress.
- **The dimensions a policy weighs are fixed here; the filled-in policy is deferred.** This
  pillar enumerates *what a routing decision is allowed to look at*. The concrete deterministic
  table that maps dimension values → a specific model is owned by the future routing feature
  (see `## Open Questions`).

## Routing policy dimensions (REQ-DEF-08)

The dimensions a routing policy may inspect for any given call. This set is the substance
floor — the policy that combines them is deferred, but the inputs are fixed:

| Dimension | Meaning |
|-----------|---------|
| **Task type** | What kind of work the call is — codegen, summarize, reason, classify, extract, converse… Different task classes justify different model tiers. |
| **Sensitivity tier** | `open` / `sensitive` / `secret` (ties [[security-posture]] and `00` §5). The hard gate on what may leave the host at all. |
| **Tool access required** | Whether the call needs tools / MCP access, which constrains the eligible models and routes. |
| **Context / cost / latency budget** | The size of context, the spend ceiling, and the speed requirement for this call. |
| **Reliability / eval history** | The candidate model's track record for this task class — routing prefers what has actually performed, not what is nominally strongest. |
| **Fallback** | The defined behavior when the primary model or route fails (retry, downgrade, switch provider, surface the failure). |
| **Human-approval before sensitive egress** | The approval gate that must clear before `sensitive` context is sent to a hosted model (ties the HITL boundaries in [[overview]] § Operating Model and [[security-posture]]). |

## Why

Routing is where capability, cost, and trust are traded off on every single call, so the bet
made here compounds across the whole system. Recorded so the decision is revisitable **without
re-running the research**:

- **Cloud-first maximizes the thing that is actually scarce: capability.** The frontier hosted
  models are, for most of PAI-OS's reasoning-heavy work, materially better than anything
  runnable on a single Linux host (C-2). Starting from the frontier and stepping down only when
  a dimension forces it keeps the default experience as capable as possible; starting from local
  and reaching up would cap quality on undifferentiated cost savings. The leverage is in the
  *substrate and the memory model*, not in proving a small local model can almost do the job.
- **Cost/latency/locality are real but are constraints, not the objective.** They enter through
  the budget and sensitivity dimensions rather than as a blanket "go local." This keeps the
  common case fast-to-the-best-answer while still letting a tight budget or a privacy
  requirement pull a specific call off the default route.
- **Sensitivity-as-a-routing-input is what makes cloud-first safe.** A pragmatic cloud-first
  default is only defensible because the sensitivity tier hard-gates egress before any model is
  chosen: `secret` never leaves, `sensitive` is approved-and-audited. Routing is the natural and
  only correct enforcement point — it is the last place a model is selected before context is
  sent — so the negative-memory floor lives here at call time, not as an afterthought.
- **Naming dimensions instead of models keeps the decision durable under a volatile market.**
  Specific frontier model names, prices, and rankings change on a monthly cadence (C-7). If this
  pillar hardcoded a model it would be stale immediately. Fixing the *dimensions a policy weighs*
  — and deferring the filled-in table — means the durable contract survives the churn the
  concrete choices cannot.

## Alternatives Considered

- **Local-first / on-device default (rejected).** Make a locally-runnable model the default
  brain and reach for the cloud only when the local model demonstrably fails. Rejected because
  it caps the default experience on what a single Linux host (C-2) can run, spends the project's
  effort proving a small model "almost" works rather than on the differentiated substrate, and
  inverts the capability-first bet. Locality is honored where it matters — non-`open` work
  inverts to local-default — but as a sensitivity-driven exception, not the blanket default.
- **Hardcode a single frontier model for all calls (rejected).** Skip a routing policy entirely
  and always call one named model. Rejected because it goes stale the moment the model market
  moves (C-7), provides no path to step down for cost/latency or off-host for sensitivity, and
  has no fallback when that one route fails — it collapses every routing dimension into a
  constant.
- **Pure cost/latency-optimizing router with no sensitivity gate (rejected).** Route purely to
  minimize spend and latency for a target quality. Rejected because it omits the sensitivity
  dimension that makes cloud-first defensible: without a hard egress gate, a cost-optimal route
  could send `secret` context to a hosted model, breaching the negative-memory floor. Sensitivity
  must be a first-class routing input, not an afterthought.

## Constraints Honored

- **C-1 — pragmatic cloud-first frontier default.** The governing constraint for this pillar.
  The default route is the best-fit frontier hosted model; local / cheaper / off-host routes are
  deliberate, dimension-driven exceptions. For non-`open` work the posture inverts to
  local-default / frontier-opt-in-and-audited. This is the binding posture every routing
  decision is measured against.
- **C-2 — single-machine now; multi-machine + phone directional.** Named because the local
  route is bounded by what a single Linux host can run today; richer local routing (or routing
  across machines) is directional, deferred to the deployment phases ([[5-deployment-interface]]).
- **Posture: sensitivity-gated egress (negative-memory floor).** The `secret` / `sensitive` /
  `open` tiers owned by [[security-posture]] are enforced at the routing boundary; routing is
  where the negative-memory floor (what must never reach a hosted model) is honored at call
  time. The human-approval gate before sensitive egress is shared with [[3-orchestration]].

## Stability

- **Stable principles** (durable bets, unlikely to change on a model cycle):
  - **Pragmatic cloud-first frontier default** — capability-first routing with cost/latency/
    locality as constraints, not the objective.
  - **Local-default / frontier-opt-in-and-audited for sensitive work** — the posture inverts the
    moment context is non-`open`.
  - **The routing policy dimension set** — task type, sensitivity, tool access, budget,
    reliability/eval history, fallback, and human-approval-before-egress are the fixed inputs a
    policy may weigh.
  - **Sensitivity-as-a-routing-input** — egress is gated by tier at the routing boundary.
- **Volatile details** (snapshots of the mid-2026 landscape — C-7):
  - Specific frontier model names, prices, context windows, and per-task rankings. These are a
    **snapshot**; **review cadence: re-check whenever the routing layer is touched by a roadmap
    phase** (and at minimum on each major model release). Future routing specs must cite
    **current official model docs/pricing**, not only the original reports.
  - The concrete deterministic routing table (the filled-in dimension → model mapping) — deferred
    and expected to change continuously as evals and the model market move.

## Sources

- [[aois-deep-research-gpt]] — the **routing / model-selection plane** among the five runtime
  planes (routing = CPU/scheduler), grounding routing-as-its-own-pillar and the dimension-driven
  policy framing.
- [[aois-deep-research-claude]] — the OS analogy that casts model routing as the **CPU /
  scheduler** allocating work to compute, and the cloud-first-with-local-fallback posture that
  motivates the pragmatic cloud-first default.

Indexed by the [[Sources]] map of content. These are vault-native deep-dives, not formal ADRs.

## Open Questions

- **The concrete deterministic routing table (deferred — REQ-DEF-08).** The filled-in policy
  that maps dimension values → a specific model/route is owned by the future routing
  implementation feature ([[roadmap]]); this pillar fixes only the dimensions a policy weighs,
  not the policy itself.
- **How sensitivity tier is determined per call.** Whether the `open` / `sensitive` / `secret`
  tier of a unit of context is inferred, declared, or carried as metadata (and by whom) is
  unresolved; until then the tier is treated as a routing input whose source is the
  [[security-posture]] contract.
- **Local model inventory and the capability bar for stepping off-cloud.** Which local models
  are worth routing to on a single host (C-2), and the eval bar at which a local route beats the
  frontier default for a task class, is deferred to the routing/eval phases.
- **Eval-history feedback loop.** How per-task reliability/eval history is recorded and fed back
  into routing (ties the audit stance in [[observability]]) is directional, deferred to a later
  phase.
