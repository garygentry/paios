# model-routing — Product Requirements Document

- **Feature:** model-routing
- **Epic:** paios-daily-driver
- **Stage:** forge-1-prd (v2 — verify findings applied 2026-06-27)
- **Charter source:** `specs/paios-daily-driver/epic-manifest.json` → `model-routing`
- **Grounding docs:** `architecture/pillars/4-model-routing.md`, `meta/security-posture.md` §3 (items 4 & 6)

## 1. Problem Statement

paios makes model-backed calls on behalf of the operator. Today there is no single place that
decides **which model a given unit of work runs on**, and — more critically — no enforcement
point that guarantees sensitive context never leaves the host. The model-routing feature is the
**"CPU / scheduler" pillar**: given a task and its declared sensitivity tier, it selects a model
per a policy over fixed dimensions, and it is the **one place** where the sensitivity-gated
egress floor (the negative-memory floor) is enforced at call time.

The governing bet is **pragmatic cloud-first** (C-1): the default route is the strongest frontier
hosted model that fits the task; routing local / cheaper / off-host is a deliberate,
dimension-driven exception. For non-`open` work the posture inverts to local-default. Because
routing is the last place a model is selected before context is sent, it is the natural and only
correct enforcement point for the `open` / `sensitive` / `secret` tiers owned by
`meta/security-posture.md`.

Every routing decision is **recorded auditably** so the system's egress behavior is observable
and revisitable (`meta/security-posture.md` §3 items 4 & 6).

This feature **is** the "future routing implementation feature" deferred by the pillar. V1 ships
a **real but minimal** default policy table plus the full enforcement and audit machinery; the
exhaustive per-task-class tuning remains easy to edit in external config (C-7).

## 2. User Stories

- **As a harness/orchestrator**, I call `route(task, sensitivity-tier)` and get back an audited
  decision telling me which model to use, so I never have to bake a model name into my code.
- **As the operator**, I am guaranteed that `secret`-tier work is never routed to a hosted model
  — it routes local-only or is refused — so my most sensitive context cannot leak.
- **As the operator**, when `sensitive` work would go to a frontier provider, the router tells me
  approval is required before that egress happens, so I stay in the loop on what leaves the host.
- **As an auditor (me, later)**, I can read the audit log and see every routing choice — what was
  routed where, why, and whether the egress gate allowed / blocked / required approval.
- **As a maintainer**, I update model choices by editing a config file, not source code, because
  the model market moves monthly (C-7).

## 3. Functional Requirements

### 3.1 Routing Decision (charter `route` / `RoutingDecision` contract)

- **REQ-ROUTE-01 (P0):** The system MUST expose a `route` function that accepts a **task**
  (carrying at least a **task type**) and a **sensitivity tier** and returns a single
  **`RoutingDecision`**. The chosen model is selected by a **policy over the fixed routing
  dimensions** (REQ-DIM-01), never a hardcoded model name.
- **REQ-ROUTE-02 (P0) (decide-only):** `route` MUST **only decide and record**; it MUST NOT
  invoke the chosen model or send context to any provider. The caller performs the actual model
  call. Routing is pure policy + enforcement (the "last place a model is selected before context
  is sent").
- **REQ-ROUTE-03 (P0) (caller-declared tier):** The sensitivity tier MUST be supplied **by the
  caller** as an input to `route`. The router trusts the declared tier and enforces against it;
  it does **not** infer the tier from content (see §6).
- **REQ-ROUTE-04 (P0) (cloud-first default):** For `open`-tier work, the default route MUST be
  the best-fit **frontier hosted model** per policy; stepping to a cheaper/local route is a
  dimension-driven exception (C-1).
- **REQ-ROUTE-05 (P0) (determinism):** Given identical inputs and policy config, `route` MUST
  return the same decision — no hidden randomness — for auditability and testability.
- **REQ-ROUTE-06 (P0) (sensitive local-default inversion):** For `sensitive`-tier work the policy
  default route MUST be the best-fit **trusted local** route; a frontier/hosted route is an opt-in
  exception, gated by human approval (REQ-GATE-03). This is the posture inversion mandated by C-1
  for non-`open` work — local-default / frontier-opt-in-and-audited.

### 3.2 Routing Policy Dimensions

- **REQ-DIM-01 (P0):** The policy MUST be able to inspect the **fixed dimension set** from the
  pillar (REQ-DEF-08): **task type**, **sensitivity tier**, **tool access required**,
  **context / cost / latency budget**, **reliability / eval-history**, **fallback**, and
  **human-approval-before-sensitive-egress**. This dimension set is the stable contract; the
  weighting/table is policy (REQ-CFG-01). *(Eval-history is accepted as an input the policy may
  read; the feedback loop that records it is out of scope — §6.)*
- **REQ-DIM-02 (P0) (task-type enum):** Task type MUST be a **fixed, closed enum** drawn from the
  pillar: `codegen`, `summarize`, `reason`, `classify`, `extract`, `converse`. A task type
  outside this enum MUST be rejected as malformed input (REQ-ERR-01) rather than silently routed.
- **REQ-DIM-03 (P1) (tool-access dimension):** When a task declares it **requires tool access**
  (e.g. the recall tool, REQ-RECALL-01), the policy MUST restrict the eligible models/routes to
  those that support tools.

### 3.3 Sensitivity-Gated Egress (the enforcement floor)

- **REQ-GATE-01 (P0) (secret never egresses):** For `secret`-tier work, `route` MUST select a
  **local-only** route. It MUST NOT, under any input or parameter, return a hosted-model
  decision for `secret`-tier context. This is a permanent floor, not a v1 deferral.
- **REQ-GATE-02 (P0) (secret + no eligible local → refusal):** If `secret`-tier work needs a
  model but **no eligible local model is available**, `route` MUST return an **audited refusal
  decision** — it MUST NEVER fall back to a hosted model. The caller MUST handle the refusal.
- **REQ-GATE-03 (P0) (sensitive → approval-required, trusted providers only):** For `sensitive`-tier
  work whose route is a frontier/hosted model, `route` MUST return a `RoutingDecision` flagged
  **`needsApproval = true`** with the candidate model identified, AND the candidate MUST be limited
  to providers marked **trusted / no-retention** in policy config (security-posture §1 — sensitive
  routes only to trusted providers, no retention/training). The decision is **not usable for egress**
  until the caller obtains human approval. `sensitive` work that fits a trusted local route routes
  without approval per policy (the REQ-ROUTE-06 default).
- **REQ-GATE-04 (P0) (open routes freely):** `open`-tier work routes per policy with no approval
  gate (REQ-ROUTE-04).
- **REQ-GATE-05 (P0) (fail closed):** On any condition that prevents a confident tier
  determination — unknown/missing tier, config error — the router MUST treat the work as the
  **most restrictive tier** (local-only / refuse), never default to egress.

### 3.4 Fallback

- **REQ-FALL-01 (P0) (downgrade within tier):** When the primary route fails, the policy MUST
  fall back to the **next eligible model that still respects the sensitivity gate** (e.g.
  frontier-A → frontier-B → local), **never crossing the egress boundary** the tier permits.
- **REQ-FALL-02 (P0) (exhausted fallback → surfaced):** If no eligible fallback remains within
  the permitted boundary, `route` MUST surface the failure as an audited refusal/failure
  decision rather than silently escalate egress.

### 3.5 Policy Configuration

- **REQ-CFG-01 (P0) (external editable table):** The dimension→model default table MUST live in
  an **external, editable config** (not hardcoded source), read by the router, so model choices
  update without code changes (C-7). The router MUST ship a **real but minimal** default policy
  (at least one frontier model and one local fallback per the gate).
- **REQ-CFG-02 (P1) (config validation):** Malformed or internally inconsistent policy config
  (e.g. a config with no eligible local route, making `secret` work unsatisfiable) MUST be
  detected and surfaced as a **setup/config error**, distinct from a per-call refusal
  (REQ-GATE-02 remains the per-call backstop).

### 3.6 Audit Record (`RoutingDecision`)

- **REQ-AUDIT-01 (P0) (one record per call):** **Every** `route` call MUST produce **exactly one**
  audit record — including refusals (REQ-GATE-02, REQ-FALL-02) and approval-required outcomes
  (REQ-GATE-03). There MUST be **no silent routing**.
- **REQ-AUDIT-02 (P0) (record contents):** Each `RoutingDecision` audit record MUST capture:
  - **Core decision** — task type, sensitivity tier, chosen model/route, and a human-readable
    rationale (the charter's named fields).
  - **Gate outcome** — whether the egress gate **allowed / blocked / required-approval**, plus the
    approval state when applicable.
  - **Dimensions considered** — the dimension values that drove the choice (budget, tool-access,
    eval-history snapshot) for explainability.
  - **Timestamp + correlation id** — when the decision was made and an id to correlate it with the
    downstream model call and other audit entries.
- **REQ-AUDIT-03 (P0) (reuse existing audit log):** Records MUST be written to the **same local
  audit log** the rest of paios (e.g. mcp-vault-server) writes to — one audit surface, not a new
  parallel one.
- **REQ-AUDIT-04 (P0) (no secret content in the log):** The audit record MUST capture only routing
  **metadata** — task type, sensitivity tier, chosen model/route, rationale, dimension values, gate
  outcome, timestamp, and correlation id — and MUST NOT persist the **raw task content / payload**.
  For `secret`-tier calls the record MUST contain **no context material** whatsoever. (Enforces
  security-posture §3 item 4 — secrets kept out of logs and persisted memory; ties the
  negative-memory floor.)

### 3.7 Recall-Tool Consume (charter `consumes`)

- **REQ-RECALL-01 (P1) (recall as routable tool capability):** The router MUST treat the
  mcp-vault-server **recall tool** as a known routable capability: a memory-backed task declares
  it requires the recall tool, and the tool-access dimension (REQ-DIM-03) constrains the chosen
  model accordingly. `route` itself does **not** invoke recall (decide-only, REQ-ROUTE-02).
- **REQ-RECALL-02 (P1) (demonstrated end-to-end path):** The feature MUST include a worked
  **example / integration test** that demonstrates a memory-backed task being routed and the
  recall tool then exercised by the test harness — proving the path end-to-end **without** placing
  execution inside `route`.

### 3.8 Exposed Surface

- **REQ-API-01 (P0):** `route` and the `RoutingDecision` type MUST be **importable** by harnesses
  and the MCP layer (the charter's `exposes`), as an on-host, library-style surface.

### 3.9 Error Handling

- **REQ-ERR-01 (P0):** Malformed input — missing/unknown task type, missing tier, or an
  out-of-enum task type — MUST yield a **structured error**, not a best-guess route.

## 4. Non-Functional Requirements

### 4.1 Security

- **REQ-SEC-01 (P0) (defense-in-depth, fail closed):** The egress gate is the enforcement point
  and MUST **fail closed**: the `secret`-tier no-egress floor (REQ-GATE-01/02) and the
  most-restrictive-on-uncertainty rule (REQ-GATE-05) hold even under config error or an unknown
  tier. The floor does not depend on any single non-defaulting code path.
- **REQ-SEC-02 (P0) (reuse sensitivity definitions):** The router MUST use the
  `open` / `sensitive` / `secret` tier taxonomy already owned by `meta/security-posture.md` — it
  MUST NOT define a parallel tier taxonomy. The trusted/no-retention provider property for the
  `sensitive` tier (REQ-GATE-03) likewise derives from that posture, not a router-local definition.

### 4.2 Observability

- **REQ-OBS-01 (P0) (audit completeness):** Audit completeness is a hard property: no `route` call,
  including refusals and approval-required outcomes, may complete without a corresponding record
  (formalizes REQ-AUDIT-01 as an observability guarantee).

### 4.3 Performance

- **REQ-PERF-01 (P1):** `route` is an in-process policy decision (table lookup over dimensions)
  and MUST add **negligible overhead** and **never block on the network**. The "never block on the
  network" property is a hard, testable requirement. The numeric overhead bound is **deliberately
  deferred to the tech-spec** (OQ-E) — a PRD-level millisecond figure for an in-memory lookup would
  be arbitrary.

### 4.4 Maintainability

- **REQ-MAINT-01 (P0) (dependency isolation):** Any provider/model-config dependency MUST be
  confined to a **thin boundary module**, mirroring the sibling MCP server's isolation. The core
  routing/enforcement logic MUST **minimize third-party dependencies** so the safety floor is
  auditable in isolation. (The concrete dependency bar is a tech-spec choice.)
- **REQ-MAINT-02 (P1):** The dimension set and the gate are the **stable contract**; the concrete
  table and model choices are **volatile policy** (C-7) and MUST be changeable via config without
  touching enforcement code.

## 5. Constraints

- **C-1 (pragmatic cloud-first frontier default):** The binding posture. Default route is the
  best-fit frontier hosted model; local / cheaper / off-host are deliberate exceptions; non-`open`
  work inverts to local-default / frontier-opt-in-and-audited. *(Pillar mandate,
  `architecture/pillars/4-model-routing.md`.)*
- **C-2 (single-machine now):** The local route is bounded by what a single Linux host can run
  today. Multi-machine / phone routing is directional, deferred to the deployment phases. *(Infra
  constraint.)*
- **C-3 (decide-only):** `route` selects and records but does not execute the model call. *(Scope
  decision.)*
- **C-4 (caller-declared tier):** Sensitivity tier is an input, not inferred. *(Scope decision;
  ties the pillar's open question on tier source.)*
- **C-5 (security posture):** Bound by `meta/security-posture.md` §3 (items 4 & 6) and the tier
  taxonomy / negative-memory floor it owns.
- **C-6 (consumes mcp-vault-server):** Depends on the completed mcp-vault-server recall tool as a
  routable capability; it does not redefine the recall contract.
- **C-7 (volatile model market):** Specific model names/prices/rankings are a snapshot and MUST
  live in editable config, re-checked whenever the routing layer is touched.

## 6. Out of Scope (v1)

- **Model invocation / dispatch** — `route` is decide-only; calling provider SDKs / executing the
  model is the caller's responsibility (C-3, REQ-ROUTE-02).
- **Automatic sensitivity-tier classification** — inferring a tier from content. Tier is
  caller-declared (C-4); inference is deferred (the pillar's open question).
- **Eval-history feedback loop** — recording per-task reliability and feeding it back into routing.
  The dimension is accepted as an **input** (REQ-DIM-01); the learning/recording loop is deferred.
- **Multi-machine / cross-host / phone routing** — single-host only for now (C-2); deferred to the
  deployment-interface phases.
- **Exhaustive per-task-class policy tuning** — V1 ships a real but minimal table (REQ-CFG-01);
  comprehensive per-class model selection evolves continuously in config, not as a v1 deliverable.
- **Local model inventory / capability bar** — which local models are worth routing to, and the
  eval bar at which local beats frontier, is deferred (the pillar's open question).

## 7. Success Criteria

- **SC-1:** A harness can `import` and call `route(task, tier)` and receive a `RoutingDecision`
  whose chosen model is determined by the policy config, not a hardcoded name.
- **SC-2:** `secret`-tier work **never** returns a hosted-model decision — it routes local-only,
  or returns an audited refusal when no local model is eligible (REQ-GATE-01/02), verified by test.
- **SC-3:** `sensitive`-tier work whose best route is a frontier model returns a decision with
  `needsApproval = true` and the candidate model named (REQ-GATE-03).
- **SC-4:** Fallback on a failed primary stays within the permitted egress boundary; an exhausted
  chain yields an audited failure, never an egress escalation (REQ-FALL-01/02).
- **SC-5:** Every `route` call — including refusals and approval-required outcomes — produces
  exactly one record in the existing audit log capturing core decision, gate outcome, dimensions
  considered, and timestamp + correlation id (REQ-AUDIT-01/02/03).
- **SC-6:** Editing the policy config changes the chosen model for a task class **without any code
  change** (REQ-CFG-01, REQ-MAINT-02).
- **SC-7:** With an invalid policy config (no eligible local route), startup/config validation
  surfaces a setup error, and per-call `secret` work still refuses (REQ-CFG-02, REQ-GATE-02).
- **SC-8:** An example/integration test demonstrates a memory-backed task routed end-to-end with
  the recall tool exercised by the harness, while `route` performs no invocation (REQ-RECALL-02).
- **SC-9:** Given identical inputs and config, `route` returns identical decisions across runs
  (REQ-ROUTE-05).
- **SC-10:** A call with a **missing/unknown** sensitivity tier (or a tier-determination error)
  returns a **local-only or refusal** decision — never a hosted route — and records it
  (REQ-GATE-05, REQ-SEC-01), verified by test.
- **SC-11:** `open`-tier work with no overriding budget/tool constraint routes to the policy's
  **best-fit frontier model** with no approval gate (REQ-ROUTE-04, REQ-GATE-04).
- **SC-12:** `sensitive`-tier work defaults to a **trusted local** route; when routed to a frontier
  model the candidate is a **trusted/no-retention** provider and the decision carries
  `needsApproval = true` (REQ-ROUTE-06, REQ-GATE-03).
- **SC-13:** A routing audit record for a `secret`-tier call contains **no raw task content / context
  material** — only routing metadata (REQ-AUDIT-04), verified by test.

## 8. Open Questions

- **OQ-A (tech-spec):** The concrete shape of `task` (free struct vs. typed) and `RoutingDecision`
  (fields, refusal vs. normal-decision representation) — resolved at tech-spec time; the audit
  field set (REQ-AUDIT-02) is the floor.
- **OQ-B (tech-spec):** The policy config **format and location** (file type, path) and how the
  minimal default table is expressed — REQ-CFG-01 fixes that it is external and editable.
- **OQ-C (tech-spec):** The exact representation of the `needsApproval` outcome and how a caller
  signals approval back (out-of-band vs. a re-call) — REQ-GATE-03 fixes the floor that egress is
  blocked until approved.
- **OQ-D (tech-spec):** How "no eligible local model" and "model invocation failure" are detected
  by a decide-only router (the caller reports failure back, vs. policy-declared availability) —
  REQ-FALL-01/02 and REQ-GATE-02 fix the required behavior, not the mechanism.
- **OQ-E (tech-spec):** The numeric overhead bound for `route` (a pass/fail latency assertion for the
  in-memory decision) — deliberately deferred from REQ-PERF-01; the "never block on network" property
  is the PRD-level floor.
