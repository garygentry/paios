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

The gate is a single function applied **unconditionally** to the resolved candidate set **after**
dimension filtering (including any `by_task_type` override, §4.2) and **before** a decision is
returned. No policy table entry — `defaults` or per-task-type — can bypass it: the table only
*proposes* candidates; the gate is always the last word. It is the defense-in-depth choke point
and **fails closed**:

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
critical decision (it cannot block routing and its failure is handled per §4.4).

### 3.11 Error handling (REQ-ERR-01, REQ-CFG-02)

Exception hierarchy mirroring `mcp_vault_server.py` (stable `.code` attrs):

```python
class RoutingError(Exception):           code = "ROUTING_ERROR"
class RouteInputError(RoutingError):     code = "ROUTE_INPUT_INVALID"   # malformed call shape (REQ-ERR-01)
class PolicyConfigError(RoutingError):   code = "POLICY_CONFIG_INVALID" # setup-time (REQ-CFG-02)
```

**The malformed-call-shape vs. tier-value boundary is a hard predicate (resolves V-001):**

- **`RouteInputError` is raised only for a structurally malformed call** — `task` is not a
  `RouteTask`, or `task_type` is absent / not a member of the `TaskType` enum. This is a
  programming/contract error: no decision is produced and no record is written (there is nothing
  coherent to record). (REQ-ERR-01.)
- **Any tier-value problem fails closed with an audit record, never raised** — `tier is None`,
  `tier` of the wrong type, or an out-of-enum tier value is treated by REQ-GATE-05 as the
  **most-restrictive** tier (local-only / refuse) and **always produces exactly one audit
  record**. This is the only resolution consistent with SC-10 ("a call with a missing/unknown
  sensitivity tier returns a local-only or refusal decision … **and records it**") and with
  REQ-OBS-01 audit-completeness: if a missing tier raised, SC-10's required record would never be
  written.

In short: a broken *call* raises; an uncertain *tier* fails closed and records. Audit-write
failure is handled per §4.4 below (not the recall-style best-effort swallow).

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

**Gate universality (REQ-GATE-01, REQ-SEC-01):** `by_task_type` and `defaults` only *propose*
candidates; the egress gate (§3.5) is applied unconditionally to the resolved candidate set, so no
policy table entry — default or per-task-type — can route `secret` to a hosted model or bypass the
`sensitive` approval gate. A `by_task_type` entry that names a hosted model for `secret`-tier work
is overridden by the gate (and surfaced by config validation, §3.6, REQ-CFG-02), never honored.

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

**REQ-AUDIT-04 (no secret content) — `dimensions` is a fixed scalar allow-list (resolves V-004):**
the record carries only routing **metadata** — never raw task content / payload. The `dimensions`
field (on both `RoutingDecision` and `RouteAuditRecord`) MUST be built by projecting the
`RouteTask` onto a **fixed allow-list of scalar keys**, never by copying the caller-supplied
`eval_history` dict verbatim:

```
dimensions = {
    "context_budget":     task.context_budget,      # int | None
    "cost_budget":        task.cost_budget,          # float | None
    "latency_budget_ms":  task.latency_budget_ms,    # int | None
    "requires_tools":     sorted(task.requires_tools),  # list[str] of capability tokens
    "eval_score":         <bounded scalar from eval_history, e.g. a float/id>,  # never the raw dict
}
```

Because `eval_history` is a free-form caller dict (§3.2), it is an unbounded content surface; the
router MUST extract only a bounded scalar summary from it and MUST NOT persist the raw dict. This
projection applies to **all tiers** and is **mandatory for `secret`** — for a `secret`-tier call
the record contains no context material whatsoever (verified by SC-13 test). This promotes the
former TQ-2 from a deferred question to a **stated v1 constraint**, since it guards the P0
REQ-AUDIT-04 floor.

### 4.4 Audit completeness — failure mode (REQ-OBS-01, REQ-AUDIT-01; resolves V-002/V-003)

REQ-OBS-01 makes audit completeness a **hard property**: no `route()` call — including refusals
(REQ-GATE-02/FALL-02) and approval-required outcomes (REQ-GATE-03) — may complete without exactly
one corresponding record (REQ-AUDIT-01, "no silent routing"; SC-5). This is satisfied structurally
by the single-`outcome`-dataclass design (§4.1): every return path constructs one
`RouteAuditRecord` and calls `_audit_route` before returning.

**On audit-write failure (`OSError` appending to `audit.log`)** the write is **best-effort**:
caught, warned to stderr, and `route()` still returns its `RoutingDecision`. This relaxation of
the "hard property" is **justified by decide-only semantics (C-3)**: at decision time `route()`
has performed **no egress** — it has only selected a model. A lost audit *line* therefore never
corresponds to an unaudited *egress* (the property REQ-OBS-01 ultimately protects); the actual
hosted call, and its own auditing, happen later in the caller. The completeness guarantee that
matters — *the decision logic always emits a record on every path* — holds unconditionally; only
the durable persistence of that record is best-effort, exactly as the sibling `_audit`
(`tools/memory.py:1608`) treats it. (REQ-OBS-01's "hard property" wording is read as "the code
path always produces a record," not "the filesystem write can never fail"; if the PRD intends the
stricter reading, that is a PRD-level change, noted in §10.)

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
  `_audit_route(rec)`. Best-effort *persistence*: an `OSError` is caught and warned to stderr,
  never propagated (mirrors `tools/memory.py:1608`); the record is still *produced* on every path
  (the completeness guarantee — see §4.4 for the REQ-OBS-01 reconciliation).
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

No in-progress feature writes the routing or audit surface. **No existing source/runtime module is
modified by this feature** — `model_routing.py` is new, and both `memory.py` and
`mcp_vault_server.py` are import-only (read) dependencies. The only edits to existing tracked files
are: (1) the additive `forge.config.json` `typeCheckCommand` extension (§2), appending
`tools/model_routing.py tools/test_model_routing.py`; and (2) the appended `op:"route"` line to the
shared `audit.log` *runtime* artifact (via `memory.py`'s rotation helper). Both are additive and
non-breaking.

> **WARNING (verify at specs/impl time):** confirm `_rotate_audit` and `_audit_path` remain
> importable from `memory.py` (private-but-imported precedent: `mcp_vault_server.py`). Confirm an
> `op:"route"` line does not disturb existing `audit.log` readers — the `op` field already varies
> across `recall`/`index`/`eval`/`mcp-recall`, so a `route` line is additive, but any reader that
> assumes the recall-shaped field set must tolerate the extra routing fields.

## 7. Error Handling

| Condition | Handling | Req |
|-----------|----------|-----|
| Structurally malformed call (`task` not a `RouteTask`, or out-of-enum / missing task type) | raise `RouteInputError` (no record) | REQ-ERR-01 |
| Missing/unknown/ill-typed **tier** value (`None`, wrong type, out-of-enum) | fail closed: most-restrictive local-only/refuse **+ audit record** | REQ-GATE-05, SC-10, REQ-OBS-01 |
| Malformed/inconsistent policy config | raise `PolicyConfigError` (setup) | REQ-CFG-02 |
| `secret` + no eligible local | `RoutingDecision(outcome=refused)` + audit | REQ-GATE-02 |
| Fallback exhausted within boundary | `RoutingDecision(outcome=refused)` + audit | REQ-FALL-02 |
| Audit write `OSError` | caught, warned to stderr, not propagated (best-effort persistence; record always *produced* on every path) | REQ-OBS-01, REQ-AUDIT-01 (§4.4) |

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

- **External:** none. Core router is stdlib-only (`dataclasses`, `enum`, `json`, `os`, `sys`,
  `uuid`, `pathlib`, `datetime`) — the REQ-MAINT-01 minimal-dependency bar that keeps the safety
  floor auditable in isolation. No provider SDK in v1 (decide-only). (Canonical import set:
  `00-core-definitions.md` §1 / `01-architecture-layout.md` §5.)
- **Internal (import-only, no mutation):** `memory.py` (`SensitivityTier`, `_audit_path`,
  `_rotate_audit`); `mcp_vault_server.py` (`RECALL_TOOL_NAME` capability token, possibly mirrored
  to avoid a hard import — §6.2). `RouteAuditRecord` lives in `model_routing.py`.
- **Config:** `tools/routing_policy.json` (shipped default), `$PAIOS_ROUTING_POLICY` override.

## 10. Open Technical Questions

- **TQ-1 (specs stage):** Whether to hard-import `RECALL_TOOL_NAME` from `mcp_vault_server` or
  mirror it as a local constant guarded by a drift-test (§6.2). Trade-off: single source of truth
  vs. keeping the safety-floor module free of the MCP module's transitive SDK probe.
- **TQ-2 (RESOLVED at tech-spec, see §4.3):** The audit `dimensions` field is a fixed scalar
  allow-list (`context_budget`, `cost_budget`, `latency_budget_ms`, `requires_tools`, plus a
  bounded `eval_score` summary), never the raw `eval_history` dict — applied for all tiers,
  mandatory for `secret` (REQ-AUDIT-04). Specs stage only needs to fix the exact `eval_score`
  derivation, not whether the field set is bounded.
- **TQ-3 (specs stage):** Whether `_audit_route` (in `model_routing.py`) serializes via
  `dataclasses.asdict` or an explicit field map (the existing `memory.py` `_audit` uses an
  explicit payload dict) — consistency-with-precedent vs. brevity.
- **TQ-4 (specs stage):** Policy-cache invalidation semantics — whether a long-lived process
  re-reads `routing_policy.json` on mtime change or caches for process lifetime (v1 leans
  process-lifetime cache; SC-6 is satisfied across process restarts).
