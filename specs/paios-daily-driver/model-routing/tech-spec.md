# model-routing — Technical Specification

- **Feature:** model-routing
- **Epic:** paios-daily-driver
- **Stage:** forge-2-tech (v1)
- **Based on:** PRD.md v2 (verify findings applied 2026-06-27)
- **Grounding:** `architecture/pillars/4-model-routing.md`, `meta/security-posture.md` §1/§3, sibling spec `specs/paios-daily-driver/mcp-vault-server/tech-spec.md`

## 1. Overview

model-routing ships `tools/model_routing.py` — a single, stdlib-only Python module exposing a
**decide-only** `route()` function and a frozen `RoutingDecision` type. Given a typed `RouteTask`
and a caller-declared `SensitivityTier`, `route()` selects a model by a **policy over fixed
dimensions** loaded from an external JSON file, **enforces the sensitivity-gated egress floor**,
and emits **exactly one audit record per call** to the existing paios audit log.

Key architectural decisions:

1. **Single-file module** `tools/model_routing.py` + `tools/test_model_routing.py`, matching the
   flat `tools/` convention (`memory.py`, `semantic.py`, `mcp_vault_server.py`). The router has
   **no provider SDK dependency** in v1 (decide-only), so the REQ-MAINT-01 "thin boundary" is an
   internal section — the only external surface is the JSON policy loader.
2. **Audit written directly by model-routing — `memory.py` is not modified.** `model_routing.py`
   imports the existing `_audit_path()` and `_rotate_audit()` helpers from `memory.py` and appends
   its own routing-shaped JSONL record (`op:"route"`) to the **same** `audit.log` file that
   recall/index/eval already use — one physical audit surface (REQ-AUDIT-03). Rotation policy
   stays single-sourced in `memory.py` (we reuse its helper); only the *record shape* is owned by
   the routing writer, consistent with `audit.log` already being an `op`-discriminated JSONL with
   a distinct shape per op. This keeps the completed, heavily-tested `memory.py` untouched.
3. **One `RoutingDecision` dataclass** with an `outcome` discriminator (`routed` / `refused` /
   `needs_approval`). Every code path returns the same shape, making "exactly one record, no
   silent routing" structurally enforceable.
4. **Reuse `SensitivityTier`** from `memory.py` — no parallel tier taxonomy (REQ-SEC-02).
5. **Policy in external JSON** at `tools/routing_policy.json`, overridable via
   `$PAIOS_ROUTING_POLICY` (mirrors the established `$PAIOS_REPO_ROOT` pattern).
6. **Stateless approval & fallback by re-call.** `needs_approval` and post-failure fallback are
   resolved by re-calling `route()` with an `approved_model` / `exclude` input, each producing its
   own audit record. Availability is policy-declared; `route()` never blocks on the network.

## 2. Module Structure

```
tools/
  model_routing.py        # route(), RoutingDecision, RouteTask, enums, policy load + egress gate
  test_model_routing.py   # unittest; core lane + gated recall-integration lane
  routing_policy.json      # external, editable policy table (REQ-CFG-01)
  memory.py               # UNCHANGED — routing imports its _audit_path()/_rotate_audit() helpers
```

No packages / no `__init__.py` (flat convention). Test files resolve siblings via
`sys.path.insert(0, str(Path(__file__).resolve().parent))` and `import model_routing`.

### Public API surface (REQ-API-01, charter `exposes`)

Importable as `from model_routing import route, RoutingDecision, RouteTask, TaskType, Outcome,
GateOutcome`:

- `route(task, tier, *, approved_model=None, exclude=frozenset()) -> RoutingDecision`
- `RoutingDecision` (frozen dataclass), `RouteTask` (frozen dataclass)
- `TaskType`, `Outcome`, `GateOutcome` enums
- `SensitivityTier` is re-exported transitively from `memory.py` (the canonical owner).

`forge.config.json` `typeCheckCommand` is extended with
`tools/model_routing.py tools/test_model_routing.py`; `testCommand` is unchanged (the
`test_*.py` glob already discovers the new test file).

## 3. Technical Decisions

### 3.1 Decide-only `route()` (REQ-ROUTE-01/02/03, C-3, C-4)

`route()` is a pure policy + enforcement function: it inspects dimensions, applies the egress
gate, writes one audit record, and returns a `RoutingDecision`. It **never** invokes a model,
imports a provider SDK, opens a socket, or sends context. The caller performs the actual model
call. The `tier` is a required caller-supplied argument; the router trusts and enforces against
it and never infers it from content.

### 3.2 Typed task input (OQ-A, REQ-DIM-01/02)

```python
@dataclass(frozen=True)
class RouteTask:
    task_type: TaskType                         # closed enum (REQ-DIM-02)
    requires_tools: frozenset[str] = frozenset()  # e.g. {"vault_recall"} (REQ-DIM-03)
    context_budget: int | None = None
    cost_budget: float | None = None
    latency_budget_ms: int | None = None
    eval_history: dict | None = None            # read-only input snapshot (REQ-DIM-01)
```

`task_type` outside the enum is rejected as malformed input at `route()` entry (REQ-ERR-01),
not at dataclass construction, so a dict-built or deserialized task fails the same structured
path. `eval_history` is accepted as an input the policy *may* read; the recording loop is out of
scope (§6 PRD).

### 3.3 Task-type enum (REQ-DIM-02)

```python
class TaskType(str, Enum):
    CODEGEN = "codegen"; SUMMARIZE = "summarize"; REASON = "reason"
    CLASSIFY = "classify"; EXTRACT = "extract"; CONVERSE = "converse"
```

Closed, drawn verbatim from the pillar. Any other value → `RouteInputError` (REQ-ERR-01).

### 3.4 Sensitivity tier reuse (REQ-SEC-02)

`from memory import SensitivityTier` — `OPEN` / `SENSITIVE` / `SECRET`. `memory.py` is stdlib-only
and unconditionally importable, so no guard is needed. The router defines **no** parallel
taxonomy. The "trusted/no-retention provider" property for the `sensitive` tier
(security-posture §1) is expressed in policy config (§4.2), not as a router-local constant.

### 3.5 Egress gate / enforcement floor (REQ-GATE-01..05, REQ-SEC-01)

The gate is a single function applied to the candidate set **after** dimension filtering and
**before** a decision is returned. It is the defense-in-depth choke point and **fails closed**:

| Tier | Gate behavior |
|------|---------------|
| `open` | Routes freely per policy; no approval gate (REQ-GATE-04, REQ-ROUTE-04). Default = best-fit frontier hosted. |
| `sensitive` | Policy default = best-fit **trusted local** route, routes without approval (REQ-ROUTE-06). If the best route is a frontier model, it MUST be a **trusted / no-retention** provider AND the decision is `needs_approval` with the candidate named (REQ-GATE-03). |
| `secret` | **Local-only floor.** Never returns a hosted-model decision under any input/parameter (REQ-GATE-01). If no eligible local model → `refused` (REQ-GATE-02), never a hosted fallback. |
| unknown / missing / config error | Treated as **most restrictive** (local-only / refuse) (REQ-GATE-05). |

The floor does not depend on any single non-defaulting code path: an unknown tier, a `None`
tier, or a policy-config load failure all collapse to the `secret`-equivalent local-only/refuse
branch before any hosted candidate can be considered.

### 3.6 Policy configuration (OQ-B, REQ-CFG-01/02, REQ-MAINT-02)

External JSON at `tools/routing_policy.json`, override via `$PAIOS_ROUTING_POLICY`. Loaded once
and cached per process; `route()` reads the in-memory table (no per-call file I/O on the hot
path → REQ-PERF-01). The **dimension set and gate are the stable contract**; the table and model
choices are volatile policy editable without touching enforcement code (C-7). Ships a **real but
minimal** default: at least one frontier model and one local fallback per the gate.

**Config validation (REQ-CFG-02):** on load, the policy is validated for internal consistency —
notably that at least one `enabled` local model exists (otherwise `secret` work is unsatisfiable
by construction). A malformed or inconsistent config raises `PolicyConfigError` (a setup error),
distinct from a per-call `refused` outcome. Per-call `secret` refusal (REQ-GATE-02) remains the
runtime backstop even if validation is bypassed.

### 3.7 Determinism (REQ-ROUTE-05, SC-9)

Given identical `RouteTask`, `tier`, `approved_model`, `exclude`, and policy config, `route()`
returns an identical decision. No randomness, no wall-clock-dependent selection. (The audit
record's `ts`/`corr_id` vary, but the *decision* — chosen model, outcome, gate — does not.)
Candidate ordering is a deterministic, total order over the configured model list.

### 3.8 Approval hand-back by re-call (OQ-C, REQ-GATE-03)

A `needs_approval` decision is **not usable for egress**. The caller obtains human approval
out-of-band, then **re-calls** `route(task, tier, approved_model=<candidate>)`. With a matching
approved candidate that still passes the gate (trusted/no-retention, tier-permitted), `route()`
returns `outcome=routed` and emits its **own** audit record — the approval transition is itself
observable. An `approved_model` that does not match the gate-eligible candidate is ignored (the
gate re-evaluates from scratch; approval cannot widen the egress boundary).

### 3.9 Fallback & availability by re-call (OQ-D, REQ-FALL-01/02)

`route()` never probes the network, so model availability is **policy-declared** (each model has
`enabled: true|false`). On a **runtime** failure of the chosen model, the caller re-calls
`route(task, tier, exclude={failed_model_id, ...})`. `route()` selects the **next eligible model
that still respects the sensitivity gate** — never crossing the tier's egress boundary
(REQ-FALL-01). If the exclude set exhausts all gate-eligible candidates, `route()` returns an
**audited `refused`** decision, never an egress escalation (REQ-FALL-02).

### 3.10 Performance (OQ-E, REQ-PERF-01)

Two assertions: (1) **structural** — `route()` performs **no network I/O** and imports no
provider SDK on the decision path (hard, testable floor); (2) **loose wall-clock** — a single
`route()` call completes well under **5 ms** excluding the best-effort audit append, asserted via
a bulk loop to avoid flaky tight per-call bounds. The audit append is best-effort and off the
critical decision (it cannot block routing and its failure is swallowed — §3.11).

### 3.11 Error handling (REQ-ERR-01, REQ-CFG-02)

Exception hierarchy mirroring `mcp_vault_server.py` (stable `.code` attrs):

```python
class RoutingError(Exception):           code = "ROUTING_ERROR"
class RouteInputError(RoutingError):     code = "ROUTE_INPUT_INVALID"   # malformed task/tier (REQ-ERR-01)
class PolicyConfigError(RoutingError):   code = "POLICY_CONFIG_INVALID" # setup-time (REQ-CFG-02)
```

Malformed input (missing/unknown task type, missing tier, out-of-enum task type) raises
`RouteInputError` — a structured error, never a best-guess route. Note: a **missing/unknown
tier** that reaches the gate (vs. a programming-type error) is handled by REQ-GATE-05 as a
local-only/refuse decision + audit record, not an exception — the distinction is "malformed
call shape" (raise) vs. "uncertain tier" (fail closed + record). Audit-write failure is
best-effort: caught and warned to stderr, never propagated (matches `_audit`).

## 4. Data Model

### 4.1 `RoutingDecision` (OQ-A, REQ-AUDIT-02)

```python
class Outcome(str, Enum):     ROUTED = "routed"; REFUSED = "refused"; NEEDS_APPROVAL = "needs_approval"
class GateOutcome(str, Enum): ALLOWED = "allowed"; BLOCKED = "blocked"; NEEDS_APPROVAL = "needs_approval"

@dataclass(frozen=True)
class RoutingDecision:
    outcome: Outcome
    chosen_model: str | None        # set when routed; None for refused/needs_approval
    candidate_model: str | None     # set for needs_approval (the gated frontier candidate)
    tier: SensitivityTier
    task_type: TaskType
    gate: GateOutcome
    rationale: str                  # human-readable why
    dimensions: dict                # dimension values that drove the choice (budgets, tool-access, eval snapshot)
    corr_id: str                    # correlates with the downstream model call + audit entry
    ts: str                         # ISO-8601 UTC
    refusal_reason: str | None = None  # e.g. "no_eligible_local", "fallback_exhausted"
```

`corr_id` is a uuid4 hex string generated per call (the one permitted non-determinism, isolated
to identity, not the decision).

### 4.2 Policy config schema (`routing_policy.json`)

```json
{
  "models": [
    {"id": "frontier-a", "hosted": true,  "trusted": true,  "tools": true,  "enabled": true},
    {"id": "frontier-b", "hosted": true,  "trusted": false, "tools": true,  "enabled": true},
    {"id": "local-x",    "hosted": false, "trusted": true,  "tools": true,  "enabled": true}
  ],
  "defaults": {
    "open":      {"primary": "frontier-a", "fallback": ["frontier-b", "local-x"]},
    "sensitive": {"primary": "local-x",    "frontier_candidate": "frontier-a"},
    "secret":    {"primary": "local-x",    "fallback": []}
  },
  "by_task_type": { "codegen": {"open": {"primary": "frontier-a"}} }
}
```

- `hosted` — true = egress (hosted/frontier); false = local/on-host.
- `trusted` — provider is trusted/no-retention (required for any `sensitive` frontier route).
- `tools` — model supports tool calling (gates the `requires_tools` dimension).
- `enabled` — policy-declared availability (no network probe).
- `by_task_type` overrides `defaults` per task type (volatile tuning lives here, C-7).

### 4.3 `RouteAuditRecord` (in `model_routing.py`, REQ-AUDIT-02/04)

```python
@dataclass(frozen=True)
class RouteAuditRecord:
    ts: str
    op: str = "route"
    task_type: str = ""
    tier: str = ""
    chosen_model: str | None = None
    candidate_model: str | None = None
    gate: str = ""                 # allowed | blocked | needs_approval
    outcome: str = ""              # routed | refused | needs_approval
    rationale: str = ""
    dimensions: dict | None = None
    corr_id: str = ""
```

**REQ-AUDIT-04 (no secret content):** the record carries only routing **metadata** — never raw
task content / payload. `dimensions` is restricted to non-content values (budgets, tool-access
flag, eval-history snapshot). For `secret`-tier calls the record contains no context material
whatsoever (verified by SC-13 test).

## 5. API Design

```python
def route(
    task: RouteTask,
    tier: SensitivityTier,
    *,
    approved_model: str | None = None,
    exclude: frozenset[str] = frozenset(),
) -> RoutingDecision: ...
```

Contract: pure decide-only; raises `RouteInputError` on malformed call shape; otherwise always
returns a `RoutingDecision` **and** writes exactly one audit record (REQ-AUDIT-01) — including
`refused` and `needs_approval` outcomes. No network, no model invocation.

## 6. Integration Points

### 6.1 `memory.py` — audit log (REQ-AUDIT-03) — **READ-ONLY import seam; memory.py UNCHANGED**

- **Imports:** `from memory import _audit_path, _rotate_audit, SensitivityTier` — all existing
  symbols (`_audit_path` and `_rotate_audit` at `tools/memory.py:542`/`1652`; `SensitivityTier` at
  `tools/memory.py:56`). **No edits to `memory.py`.**
- **New in `model_routing.py`:** `RouteAuditRecord` dataclass + a private `def _audit_route(rec:
  RouteAuditRecord) -> None` that calls `_rotate_audit()` then appends one `op:"route"` JSONL line
  to `_audit_path()` (`<repo>/.cache/fts5/audit.log`, honors `$PAIOS_REPO_ROOT`). It reuses
  `memory.py`'s rotation helper, so the `AUDIT_MAX_BYTES`/`AUDIT_KEEP_LINES` policy
  (`tools/memory.py:143-144`) stays single-sourced — one bounded file, one rotation policy.
- **Data flow:** `route()` builds a `RouteAuditRecord` from the `RoutingDecision` and calls
  `_audit_route(rec)`. Best-effort: an `OSError` is caught and warned to stderr, never propagated
  (mirrors the existing `_audit` contract, `tools/memory.py:1608`).
- **Pattern followed:** `_audit_path`/`_rotate_audit` are single-underscore names already imported
  across modules (`mcp_vault_server.py` imports `memory.py` privates) — a sanctioned cross-module
  seam. The routing writer appends to the existing `op`-discriminated JSONL rather than forking a
  parallel log.
- **Tradeoff (explicit):** two modules now append to `audit.log` (recall/index/eval from
  `memory.py`, route from `model_routing.py`). Rotation is shared via `_rotate_audit`; only the
  per-`op` record *shape* differs, which the log format already accommodates. A test asserts a
  `recall`-op line and a `route`-op line coexist in one file and both parse (§8).

### 6.2 `mcp_vault_server.py` — recall tool capability (REQ-RECALL-01, charter `consumes`)

- **Import:** `from mcp_vault_server import RECALL_TOOL_NAME` (`tools/mcp_vault_server.py:113`,
  value `"vault_recall"`). Safe to import without the MCP SDK (that module guards its SDK import
  under try/except).
- **Usage:** the router treats `"vault_recall"` as a **tool-access capability token**. A task with
  `requires_tools={"vault_recall"}` constrains eligible models to those with `tools: true` in
  policy (REQ-DIM-03). `route()` **does not** call `handle_recall` / invoke the tool (decide-only,
  REQ-ROUTE-02).
- **Note on coupling:** importing the constant pulls `mcp_vault_server` (and transitively its
  guarded SDK probe). To keep the core router import-light and SDK-independent, the spec
  references the literal capability via `RECALL_TOOL_NAME` but the router may define a local
  constant mirroring it with a drift-guard test asserting equality — avoiding a hard import of the
  MCP module into the safety-floor module. (Decision deferred to specs stage; both satisfy
  REQ-RECALL-01.)

### 6.3 `route` / `RoutingDecision` consumers (REQ-API-01, charter `exposes`)

Harnesses and the MCP layer import `route` + `RoutingDecision` as an on-host library surface.
`deployment-interface` (downstream epic member, depends on model-routing) will consume this API.

### 6.4 Conflict scan

No in-progress feature writes the routing or audit surface. **No source file is modified by this
feature** — `model_routing.py` is new, and both `memory.py` and `mcp_vault_server.py` are
import-only (read) dependencies. The only shared *runtime* artifact is the `audit.log` file,
which model-routing appends to via `memory.py`'s rotation helper.

> **WARNING (verify at specs/impl time):** confirm `_rotate_audit` and `_audit_path` remain
> importable from `memory.py` (private-but-imported precedent: `mcp_vault_server.py`). Confirm an
> `op:"route"` line does not disturb existing `audit.log` readers — the `op` field already varies
> across `recall`/`index`/`eval`/`mcp-recall`, so a `route` line is additive, but any reader that
> assumes the recall-shaped field set must tolerate the extra routing fields.

## 7. Error Handling

| Condition | Handling | Req |
|-----------|----------|-----|
| Out-of-enum / missing task type | raise `RouteInputError` | REQ-ERR-01 |
| Missing/unknown tier (call-shape error) | raise `RouteInputError` | REQ-ERR-01 |
| Uncertain tier reaching the gate | fail closed: local-only/refuse + audit | REQ-GATE-05 |
| Malformed/inconsistent policy config | raise `PolicyConfigError` (setup) | REQ-CFG-02 |
| `secret` + no eligible local | `RoutingDecision(outcome=refused)` + audit | REQ-GATE-02 |
| Fallback exhausted within boundary | `RoutingDecision(outcome=refused)` + audit | REQ-FALL-02 |
| Audit write `OSError` | caught, warned to stderr, not propagated | REQ-AUDIT (best-effort) |

## 8. Testing Approach

Stdlib `unittest`, `tools/test_model_routing.py`, discovered by the existing `test_*.py` glob.
Two lanes (the established `test_mcp_vault_server.py` pattern):

- **Core lane (runs everywhere):** maps to success criteria —
  - SC-2 `secret` never hosted / refuses (REQ-GATE-01/02)
  - SC-3 `sensitive`→frontier yields `needs_approval` + named candidate
  - SC-4 fallback stays in boundary; exhausted → audited refusal
  - SC-5 every call (incl. refusal/approval) → exactly one audit record (assert against a
    temp-vault `audit.log` via `PAIOS_REPO_ROOT` isolation); plus a coexistence test asserting a
    `memory.py` `recall`-op line and a routing `route`-op line live in one file and both parse
  - SC-6 editing policy JSON changes chosen model with no code change
  - SC-7 invalid config → `PolicyConfigError`; per-call `secret` still refuses
  - SC-9 determinism (identical inputs → identical decision across runs)
  - SC-10 missing/unknown tier → local-only/refuse + record (REQ-GATE-05)
  - SC-11 `open` → best-fit frontier, no approval gate
  - SC-12 `sensitive` default trusted-local; frontier candidate is trusted/no-retention
  - SC-13 `secret` audit record contains no raw task content (REQ-AUDIT-04)
  - REQ-PERF-01 structural no-network + loose wall-clock bound
  - REQ-ERR-01 out-of-enum task type → `RouteInputError`
- **Gated recall-integration lane (SC-8, REQ-RECALL-02):** an end-to-end test that routes a
  memory-backed task (`requires_tools={"vault_recall"}`) and then the **test harness** exercises
  the recall tool, proving the path end-to-end while `route()` performs no invocation. Gated with
  `@unittest.skipUnless(...)` on recall-tool availability (mirrors the MCP-lane gating), so the
  core lane stays green without optional deps.

Temp-vault isolation: `setUp` sets `PAIOS_REPO_ROOT` to a `tempfile.mkdtemp()` path so audit
assertions read a fresh `audit.log`; `addCleanup` removes it.

## 9. Dependencies

- **External:** none. Core router is stdlib-only (`dataclasses`, `enum`, `json`, `uuid`,
  `pathlib`, `hashlib`) — the REQ-MAINT-01 minimal-dependency bar that keeps the safety floor
  auditable in isolation. No provider SDK in v1 (decide-only).
- **Internal (import-only, no mutation):** `memory.py` (`SensitivityTier`, `_audit_path`,
  `_rotate_audit`); `mcp_vault_server.py` (`RECALL_TOOL_NAME` capability token, possibly mirrored
  to avoid a hard import — §6.2). `RouteAuditRecord` lives in `model_routing.py`.
- **Config:** `tools/routing_policy.json` (shipped default), `$PAIOS_ROUTING_POLICY` override.

## 10. Open Technical Questions

- **TQ-1 (specs stage):** Whether to hard-import `RECALL_TOOL_NAME` from `mcp_vault_server` or
  mirror it as a local constant guarded by a drift-test (§6.2). Trade-off: single source of truth
  vs. keeping the safety-floor module free of the MCP module's transitive SDK probe.
- **TQ-2 (specs stage):** Exact `dimensions` dict key set persisted in the audit record — must be
  enumerated and asserted content-free (REQ-AUDIT-04). The PRD field set (budget, tool-access,
  eval-history snapshot) is the floor.
- **TQ-3 (specs stage):** Whether `_audit_route` (in `model_routing.py`) serializes via
  `dataclasses.asdict` or an explicit field map (the existing `memory.py` `_audit` uses an
  explicit payload dict) — consistency-with-precedent vs. brevity.
- **TQ-4 (specs stage):** Policy-cache invalidation semantics — whether a long-lived process
  re-reads `routing_policy.json` on mtime change or caches for process lifetime (v1 leans
  process-lifetime cache; SC-6 is satisfied across process restarts).
