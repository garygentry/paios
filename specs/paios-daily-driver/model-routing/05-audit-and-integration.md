# 05 — Audit & Integration (model-routing)

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> The **audit-write subsystem** and the **integration seams** of the decide-only router. This
> document specifies how `route()` records exactly one `op:"route"` JSONL line to the shared
> paios `audit.log`, how the audit `dimensions` projection keeps secret content out of the log,
> how the recall-tool capability token is consumed without invoking the tool, and the
> import-only relationship to `memory.py` / `mcp_vault_server.py`. It resolves **TQ-1** (mirror
> vs. hard-import of `RECALL_TOOL_NAME`) and **TQ-3** (explicit field-map serialization vs.
> `dataclasses.asdict`).
>
> All shared types, enums, constants, and the error hierarchy are defined in
> `00-core-definitions.md` and are **bound, not redefined** here. The file layout and the
> import seam are established in `01-architecture-layout.md`. This doc covers tech-spec §4.3,
> §4.4, §6.1, §6.2, §6.3, §6.4.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-AUDIT-01 | Exactly one record per call (incl. refusal / approval) | 4 (completeness) |
| REQ-AUDIT-02 | Audit record contents (core decision, gate, dimensions, ts, corr_id) | 3 (`_audit_route` payload) |
| REQ-AUDIT-03 | Reuse the existing audit log (one surface, not a parallel log) | 2 (audit seam) |
| REQ-AUDIT-04 | No raw task content; secret-tier carries no context material | 5 (`_route_dimensions` projection) |
| REQ-OBS-01 | Audit completeness is a hard property; failure mode | 4 (completeness + best-effort persistence) |
| REQ-RECALL-01 | Recall tool as a routable capability token; `route` does not invoke it | 6 (consume contract), 7 (TQ-1) |
| REQ-RECALL-02 | Worked end-to-end consume contract (the test lives in 06) | 6 (contract; test cross-ref) |
| REQ-API-01 | `route` / `RoutingDecision` importable consumer surface | 8 (consumers) |
| REQ-MAINT-01 | Dependency isolation — import-light safety floor | 7 (TQ-1 trade-off), 9 (conflict scan) |
| TQ-1 | Mirror `RECALL_TOOL_NAME` locally vs. hard-import | 7 |
| TQ-3 | Explicit field-map serialization vs. `dataclasses.asdict` | 3 |

## 1. Scope & dependencies on the foundation

This document binds the following from `00-core-definitions.md` **verbatim** — it defines none
of them:

- `RouteAuditRecord` (00 §5) — the `op:"route"` line shape.
- `RoutingDecision`, `RouteTask`, `Outcome`, `GateOutcome`, `SensitivityTier` (00 §2–§4).
- `RECALL_TOOL_NAME = "vault_recall"` (00 §8) — the local mirror constant.
- The `dimensions` fixed scalar allow-list (00 §5, the five keys).
- The import seam `from memory import SensitivityTier, _audit_path, _rotate_audit` (00 §1).

All code below is real Python 3 (stdlib-only) and lands in the single module
`tools/model_routing.py` (`01-architecture-layout.md` §2, internal order §7 items 8–9).

## 2. The audit seam — `memory.py` is UNCHANGED (REQ-AUDIT-03, tech-spec §6.1)

The router writes to the **same physical audit log** the rest of paios writes to — one audit
surface, not a parallel one (REQ-AUDIT-03, PRD §3.6). It does this by **importing**, read-only,
two existing helpers from the shipped, heavily-tested `memory.py`:

```python
# In tools/model_routing.py (see 00-core-definitions.md §1 for the full import block).
from memory import (
    SensitivityTier,   # canonical tier taxonomy — memory.py:56 (verified)
    _audit_path,       # () -> Path  →  <repo>/.cache/fts5/audit.log  — memory.py:542 (verified)
    _rotate_audit,     # () -> None  shared rotation policy            — memory.py:1652 (verified)
)
```

**Verified source signatures** (read at spec time):

| Symbol | Location | Signature / value |
|--------|----------|-------------------|
| `_audit_path` | `tools/memory.py:542` | `def _audit_path() -> Path` → `_cache_dir() / "audit.log"`, i.e. `<repo>/.cache/fts5/audit.log` (honors `$PAIOS_REPO_ROOT` transitively via `_cache_dir()`). |
| `_rotate_audit` | `tools/memory.py:1652` | `def _rotate_audit() -> None` — bounds `audit.log` to the last `AUDIT_KEEP_LINES` when it exceeds `AUDIT_MAX_BYTES`; atomic temp-file rewrite; swallows `OSError` with a stderr warning. |
| `_audit` (precedent) | `tools/memory.py:1608` | `def _audit(op, query, hits, scope) -> None` — builds an **explicit payload dict**, calls `_rotate_audit()` then appends one JSONL line; on `OSError` it warns to stderr and returns (best-effort, at `tools/memory.py:1648`). |
| `AUDIT_MAX_BYTES` / `AUDIT_KEEP_LINES` | `tools/memory.py:143-144` | `1_000_000` / `5000` — the single-sourced rotation bounds. |
| `SensitivityTier` | `tools/memory.py:56` | `class SensitivityTier(str, Enum)` — `OPEN`/`SENSITIVE`/`SECRET`. |

> **`memory.py` is NOT modified by this feature.** The seam is import-only (read). All audit
> mechanics that already exist there stay there; the router adds **its own writer** in
> `model_routing.py`. This is a **sanctioned cross-module seam**: `mcp_vault_server.py` already
> imports `memory.py` single-underscore privates — verified at `tools/mcp_vault_server.py:19-25`
> (`from memory import ( … _audit … )`) and it actively writes a `"mcp-recall"`-op line via
> `_audit(...)` at `tools/mcp_vault_server.py:453`. The routing writer follows that exact
> precedent, one tier lower: it reuses `_audit_path`/`_rotate_audit` directly rather than
> `_audit` because the routing record has a different shape (an `op:"route"` line, not a hashed
> recall line).

**One physical surface, one rotation policy.** The router appends its `op:"route"` JSONL line to
the **same** `audit.log` and calls the **same** `_rotate_audit`, so the
`AUDIT_MAX_BYTES`/`AUDIT_KEEP_LINES` bounded-growth policy stays single-sourced
(`tools/memory.py:143-144`). `audit.log` is already an `op`-discriminated JSONL with a distinct
field set per op (`recall`/`index`/`eval`/`mcp-recall`), so a `route` line is additive — see the
coexistence guarantee in §9 and the test in `06-testing-strategy.md`.

## 3. `_audit_route` — the routing audit writer (REQ-AUDIT-02; resolves TQ-3)

`_audit_route` is the **only** place the router touches the filesystem on the decision path
output side. It mirrors `memory._audit` (`tools/memory.py:1608`) move-for-move: build an explicit
payload dict, `_rotate_audit()` first, append one JSONL line, swallow `OSError`.

```python
def _audit_route(rec: RouteAuditRecord) -> None:
    """Append exactly one ``op:"route"`` JSONL line to the shared paios ``audit.log``.

    The single audit-write seam for the router (REQ-AUDIT-02/03). Reuses ``memory.py``'s
    rotation + path helpers so the routing record lands on the SAME physical log surface as
    recall/index/eval lines, under the SAME bounded-growth policy
    (``AUDIT_MAX_BYTES``/``AUDIT_KEEP_LINES``, single-sourced in ``memory.py``). ``memory.py``
    is not modified — this is a read-only import seam (05 §2).

    Serialization (TQ-3, resolved): an EXPLICIT field-map dict is built from ``rec`` rather than
    ``dataclasses.asdict(rec)``. This matches the precedent ``memory._audit`` (memory.py:1637)
    which assembles an explicit payload, and it makes the on-disk schema a deliberate, reviewed
    contract — adding a field to ``RouteAuditRecord`` for in-memory use does NOT silently change
    the audit-log format (a security-relevant surface, REQ-AUDIT-04). The field set written here
    IS the audit schema.

    Persistence is best-effort (REQ-OBS-01, 05 §4): an ``OSError`` is caught and warned to
    stderr, never propagated — exactly as ``memory._audit`` (memory.py:1648). No network call
    occurs anywhere in this function (REQ-SEC-01, REQ-PERF-01).

    Args:
        rec: The fully-populated ``RouteAuditRecord`` (00 §5) built by ``route()`` from its
            ``RoutingDecision`` on the return path (05 §4). ``rec.dimensions`` MUST already be
            the bounded scalar allow-list from ``_route_dimensions`` (05 §5) — this function
            does no projection and trusts its caller to have stripped raw content.
    """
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
```

**Why explicit field-map over `dataclasses.asdict` (TQ-3 resolution).** Both produce equivalent
JSON for the current `RouteAuditRecord`. The explicit map is chosen because:

1. **Precedent / consistency.** `memory._audit` (`tools/memory.py:1637-1643`) builds an explicit
   payload dict; matching it keeps the two writers on the same audit log visually and
   behaviorally aligned.
2. **The audit schema is a deliberate contract.** `RouteAuditRecord` is a frozen dataclass that
   could gain in-memory helper fields later; `asdict` would leak any new field into the on-disk
   log automatically. Because the log is a REQ-AUDIT-04 security surface (no secrets), the
   serialized field set must be **what an engineer explicitly listed**, not whatever the
   dataclass happens to carry.
3. **No nested-recursion surprise.** `asdict` deep-copies nested containers; `rec.dimensions` is
   already a flat, pre-projected dict (§5), so a shallow explicit copy is sufficient and clearer.

> The payload key order above is the canonical on-disk field order. `json.dumps` preserves dict
> insertion order, so this ordering is stable and assertable in tests
> (`06-testing-strategy.md`).

## 4. Audit completeness & failure mode (REQ-OBS-01, REQ-AUDIT-01; tech-spec §4.4, resolves V-002/V-003)

**The hard property (REQ-OBS-01, PRD §4.2):** no `route()` call — including refusals
(REQ-GATE-02 / REQ-FALL-02) and `needs_approval` outcomes (REQ-GATE-03) — may complete without
**exactly one** corresponding audit record (REQ-AUDIT-01, "no silent routing").

**How completeness is structurally guaranteed.** Per `00-core-definitions.md` §4, every `route()`
result is the **single** `RoutingDecision` dataclass with an `outcome` discriminator. The
orchestration (`01-architecture-layout.md` §7 item 9) funnels every return path through one
finalizer that constructs exactly one `RouteAuditRecord` from the decision and calls
`_audit_route` **before** returning:

```python
def _finalize(decision: RoutingDecision) -> RoutingDecision:
    """Build the audit record from a completed ``RoutingDecision`` and write it, then return the
    decision unchanged. The SINGLE return funnel for ``route()`` (01 §7 item 9): routing exactly
    one ``RouteAuditRecord`` per outcome is what makes REQ-AUDIT-01 / REQ-OBS-01 ('exactly one
    record, no silent routing') structurally true rather than convention-dependent.

    Args:
        decision: The finished decision for this call (routed | refused | needs_approval).

    Returns:
        ``decision`` unchanged — the caller's ``route()`` return value.
    """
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
```

Because `decision.dimensions` was built once by `_route_dimensions` (§5) and stored on the
`RoutingDecision`, the record and the returned decision carry the **same** bounded projection —
no second, divergent projection exists.

> **Only `RouteInputError` produces no record**, and correctly so: a structurally malformed
> **call** (`task` not a `RouteTask`, or `task_type` absent/out-of-enum) raises before any
> coherent decision exists, so there is nothing to record (`00-core-definitions.md` §7, tech-spec
> §7). A tier-**value** problem is **not** this case — it fails closed to most-restrictive and
> still flows through `_finalize`, so it **does** write a record (REQ-GATE-05, SC-10,
> `03-routing-engine.md` §2).

**Failure mode — best-effort persistence (resolves V-002/V-003).** On an audit-write `OSError`,
`_audit_route` catches it, warns to stderr, and `route()` **still returns its `RoutingDecision`**.
This relaxes durable persistence to best-effort, justified by the **decide-only semantics (C-3)**:

- At decision time `route()` has performed **no egress** — it has only *selected* a model. The
  property REQ-OBS-01 ultimately protects is "no unaudited *egress*"; the actual hosted call and
  its own auditing happen **later, in the caller**, not inside `route()`.
- Therefore a lost audit *line* never corresponds to an unaudited *egress*. The completeness that
  matters — **the decision logic always *produces* a record on every path** — holds
  unconditionally (the `_finalize` funnel above). Only the **durable persistence** of that record
  is best-effort, mirroring `memory._audit` (`tools/memory.py:1608`, swallow at `:1648`).

**Precise reconciliation:** "audit completeness is a hard property" (REQ-OBS-01) is read as *the
code path always emits exactly one record per call*, which is unconditional; *the filesystem
write can never fail* is **not** claimed — a stricter reading would be a PRD-level change
(tech-spec §10 note). This is the only interpretation consistent with reusing the sibling
best-effort `memory._audit` behavior on the shared log.

## 5. `dimensions` projection — no secret content (REQ-AUDIT-04, SC-13; resolves TQ-2)

REQ-AUDIT-04 (PRD §3.6, P0) and SC-13 (PRD §272): the audit record captures **only routing
metadata** and **never** the raw task content / payload; for a `secret`-tier call it carries **no
context material whatsoever**. The single risk surface is `RouteTask.eval_history` — a free-form,
**unbounded** caller dict (`00-core-definitions.md` §3). It MUST NOT be persisted verbatim.

`dimensions` (on **both** `RoutingDecision` and `RouteAuditRecord`) is therefore built by a
**pure projection** onto the fixed five-key scalar allow-list from `00-core-definitions.md` §5 —
never by copying `eval_history`:

```python
def _route_dimensions(task: RouteTask) -> dict:
    """Project a ``RouteTask`` onto the FIXED scalar allow-list recorded in the audit
    (00-core-definitions.md §5, REQ-AUDIT-04). Pure (no I/O, no mutation of ``task``).

    Guarantees the no-secret-content floor: the result contains ONLY the five allow-listed keys,
    each a scalar or a list-of-scalar. The free-form ``task.eval_history`` dict is NEVER copied
    in; only a single bounded scalar (``eval_score``) is extracted from it (see
    ``_eval_score``). Applied for ALL tiers and mandatory for ``secret`` — a secret-tier record
    thereby carries no context material (SC-13, PRD §3.6 item 4).

    Args:
        task: The routed task. ``requires_tools`` is a ``frozenset[str]`` of capability tokens.

    Returns:
        A new dict with exactly these keys:
          ``context_budget`` (int | None), ``cost_budget`` (float | None),
          ``latency_budget_ms`` (int | None), ``requires_tools`` (sorted list[str]),
          ``eval_score`` (float | None). No nested caller structure, no task payload.
    """
    return {
        "context_budget": task.context_budget,
        "cost_budget": task.cost_budget,
        "latency_budget_ms": task.latency_budget_ms,
        "requires_tools": sorted(task.requires_tools),
        "eval_score": _eval_score(task.eval_history),
    }


def _eval_score(eval_history: dict | None) -> float | None:
    """Extract ONE bounded numeric scalar from the free-form ``eval_history`` snapshot, or None.

    The only value from ``eval_history`` permitted into the audit record (REQ-AUDIT-04). Reads a
    single conventional scalar key — ``score`` preferred, else ``reliability`` — and coerces it
    to ``float``. Anything else (key absent, value a nested dict/list, value not number-coercible,
    or ``eval_history`` is None) yields ``None``. NEVER copies nested structure, NEVER returns a
    container, NEVER raises (a malformed snapshot degrades to None, it does not break routing).

    Args:
        eval_history: The caller's read-only reliability/eval snapshot (00 §3), or None.

    Returns:
        A single ``float`` reliability/eval score, or ``None`` when no clean scalar is present.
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
```

**Invariants (asserted in `06-testing-strategy.md`):**

- `_route_dimensions(task).keys()` is exactly the five allow-list keys — no more, no less.
- No value in the result is a `dict` or a non-string-element list; `eval_score` is `float | None`.
- For a `secret`-tier call, the persisted record's `dimensions` contains no substring of any raw
  `eval_history` content beyond the single coerced numeric `eval_score` (SC-13).

> The projection is **tier-independent by construction** — there is no branch that lets richer
> content through for `open`/`sensitive`. This keeps the no-secret-content floor a property of one
> small pure function rather than of every call site (REQ-MAINT-01, defense-in-depth).

## 6. Recall-tool consume contract (REQ-RECALL-01 / REQ-RECALL-02, charter `consumes`)

The charter declares model-routing `consumes` the mcp-vault-server **recall tool**. The router
honors this as a **capability-token contract**, not an invocation:

1. **Capability token.** `"vault_recall"` is treated as a tool-access capability token. The
   verified source of truth for the literal is
   `RECALL_TOOL_NAME = "vault_recall"` at `tools/mcp_vault_server.py:113` (read at spec time).
2. **Constraint, not call.** A task declaring `requires_tools={RECALL_TOOL_NAME}` constrains
   eligible models to those with `tools: true` in policy (REQ-DIM-03; candidate filtering lives in
   `04-egress-gate.md`). The router decides *which model could run a recall-tool task*; it does
   **not** run recall.
3. **Decide-only (REQ-ROUTE-02, C-3).** `route()` MUST NOT import the MCP SDK, call
   `handle_recall`, open a socket, or otherwise invoke the tool. The capability appears **only**
   as a string in `RouteTask.requires_tools` and, projected, in `dimensions.requires_tools` (§5).

Example — the consume contract in code (the caller, not `route`, ever runs the tool):

```python
from model_routing import route, RouteTask, TaskType, RECALL_TOOL_NAME, Outcome
from memory import SensitivityTier

task = RouteTask(task_type=TaskType.REASON, requires_tools=frozenset({RECALL_TOOL_NAME}))
decision = route(task, SensitivityTier.OPEN)          # decide-only: selects a tools:true model

if decision.outcome is Outcome.ROUTED:
    # The HARNESS — never route() — exercises the recall tool here, end-to-end.
    # e.g. mcp_vault_server.handle_recall(...) in the integration test (06).
    ...
```

**REQ-RECALL-02** requires a *worked* end-to-end example that routes a memory-backed task and then
has the **test harness** exercise the recall tool while `route()` performs no invocation (SC-8).
This document specifies the **contract** above; the executable integration test (gated on
recall-tool availability, mirroring the MCP-lane gating) is specified in
`06-testing-strategy.md` §(recall-integration lane). The split keeps the behavioral contract here
and the test mechanics in the testing doc.

## 7. TQ-1 resolution — mirror `RECALL_TOOL_NAME` locally (REQ-RECALL-01, REQ-MAINT-01)

**Resolution: mirror, do not hard-import.** `model_routing.py` defines its **own** module-level
constant (`00-core-definitions.md` §8):

```python
RECALL_TOOL_NAME: str = "vault_recall"   # mirrors mcp_vault_server.py:113 — see drift guard below
```

It does **not** `from mcp_vault_server import RECALL_TOOL_NAME`.

**Why (trade-off).** Importing the constant would pull `mcp_vault_server` and, transitively, its
**guarded MCP SDK probe** into the safety-floor module's import graph. The router is the
sensitivity-gated egress floor (REQ-SEC-01) and is specified stdlib-only on the decision path
(REQ-MAINT-01, `01-architecture-layout.md` §5) precisely so it stays auditable and importable in
isolation, with no optional/heavy dependency. Mirroring a one-word string keeps that property.

The cost of mirroring is the usual one — **two definitions can drift**. That is bought back with a
**drift-guard test** (gated on `mcp_vault_server` being importable, since that module's import may
fail when the SDK is absent):

```python
# In tools/test_model_routing.py — full test specified in 06-testing-strategy.md.
import importlib, unittest

def _vault_importable() -> bool:
    try:
        importlib.import_module("mcp_vault_server")
        return True
    except Exception:
        return False

@unittest.skipUnless(_vault_importable(), "mcp_vault_server not importable (SDK absent)")
def test_recall_token_matches_source(self) -> None:
    import model_routing, mcp_vault_server
    self.assertEqual(model_routing.RECALL_TOOL_NAME, mcp_vault_server.RECALL_TOOL_NAME)
```

So the trade-off is **single source of truth (hard import)** vs. **import-light safety floor
(mirror + drift test)**, resolved in favor of the latter: the safety-floor isolation is a P0
property (REQ-MAINT-01, REQ-SEC-01), and the drift risk is fully mitigated by a cheap equality
test that runs whenever the source module is available. The test itself lives in
`06-testing-strategy.md`.

## 8. Consumers of the public surface (REQ-API-01, tech-spec §6.3)

`route` and `RoutingDecision` are an on-host, **library-style** import surface (PRD §3.8, charter
`exposes`), re-exported per `01-architecture-layout.md` §4. Known consumers:

- **Harnesses** — import `route` + `RoutingDecision` to make routing decisions in-process; the
  recall-integration harness (REQ-RECALL-02) is one such consumer.
- **The MCP layer** — imports the same surface to route work it dispatches.
- **`deployment-interface`** — the downstream epic member of `paios-daily-driver` that *depends
  on* model-routing; it consumes `route`/`RoutingDecision` as a library surface. No other
  in-progress feature writes this surface (§9).

All consumers use:

```python
from model_routing import route, RoutingDecision, RouteTask, TaskType, Outcome
from memory import SensitivityTier
```

These imports are read-only consumers of the surface defined in `00-core-definitions.md` §6 and
`01-architecture-layout.md` §4; this document adds no new public symbols beyond binding them.

## 9. Conflict scan (tech-spec §6.4)

**No existing source/runtime module is modified by this feature.**

- `tools/model_routing.py`, `tools/test_model_routing.py`, `tools/routing_policy.json` are
  **new** (`01-architecture-layout.md` §2).
- `tools/memory.py` and `tools/mcp_vault_server.py` are **import-only (read)** dependencies —
  unchanged. `memory.py` provides `_audit_path`/`_rotate_audit`/`SensitivityTier`;
  `mcp_vault_server.py` is only the *value source* for the mirrored `RECALL_TOOL_NAME` (and is
  not even imported on the decision path — §7).
- The **only** edits to existing tracked files are additive and non-breaking:
  1. `forge.config.json` `typeCheckCommand` extended with `tools/model_routing.py
     tools/test_model_routing.py` (`01-architecture-layout.md` §6); `testCommand` unchanged.
  2. At **runtime**, an appended `op:"route"` line to the shared `audit.log` artifact (via the
     reused `_rotate_audit`/`_audit_path`).

No in-progress feature writes the routing or audit surface; the audit log is append-only with
shared rotation, so two producers (recall/index/eval from `memory.py`, `route` from
`model_routing.py`) coexist by design.

> **Inherited concurrency posture (explicit).** With the router as a *second* producer, the
> append/rotate interleaving across processes inherits `memory.py`'s C-5 stance
> (`tools/memory.py:1652` `_rotate_audit`): the concurrent read-modify-write race is **out of
> scope** and a lost audit line is **non-fatal**. That was acceptable when `memory.py` was the
> sole producer and it remains acceptable here precisely because `route()` performs **no egress**
> (§4 — the audit line is an observability record, not a gate), so a dropped line never weakens
> the safety floor. No additional file locking is introduced; durable persistence stays
> best-effort and reconciliation handles gaps (REQ-OBS-01, tech-spec §4.4).

> **WARNING (verify before implementing):**
> 1. Confirm `_audit_path` (`tools/memory.py:542`) and `_rotate_audit` (`tools/memory.py:1652`)
>    remain importable from `memory.py` — they are single-underscore but already imported
>    cross-module (precedent: `tools/mcp_vault_server.py:19-25`). Verified present at spec time.
> 2. Confirm an `op:"route"` line does **not** disturb existing `audit.log` readers: the `op`
>    field already varies across `recall`/`index`/`eval`/`mcp-recall`, so a `route` line is
>    additive — but any reader assuming the recall-shaped field set must tolerate the extra
>    routing fields. No such strict reader is known in `memory.py` / `mcp_vault_server.py` at
>    spec time; re-verify if a log consumer is added.

## Dependencies

Must be implemented first:

- `00-core-definitions.md` — `RouteAuditRecord`, `RoutingDecision`, `RouteTask`, the enums,
  `RECALL_TOOL_NAME`, the `dimensions` allow-list, the import seam. **Hard dependency.**
- `01-architecture-layout.md` — the single-module layout, the public export surface, the
  `forge.config.json` `typeCheckCommand` edit, the dependency graph.

Consumed by:

- `03-routing-engine.md` — calls `_route_dimensions` and the `_finalize` funnel (this doc owns
  both); `route()`'s orchestration is specified there and invokes §3/§4/§5 here.
- `04-egress-gate.md` — uses `requires_tools` (the §6 capability token) for candidate filtering.
- `06-testing-strategy.md` — owns the executable tests this doc references: the SC-5 one-record
  assertion, the recall-op/route-op coexistence test, the SC-13 no-secret-content test, the
  TQ-1 drift-guard test, and the REQ-RECALL-02 end-to-end recall-integration lane.

Upstream shipped modules (unchanged): `memory.py`, `mcp_vault_server.py`.

## Verification

An implementation matches this document when:

- [ ] `model_routing.py` imports `_audit_path`, `_rotate_audit`, `SensitivityTier` from
      `memory.py` and `memory.py` is byte-for-byte unchanged (`git diff` clean) — REQ-AUDIT-03.
- [ ] `_audit_route` calls `_rotate_audit()` then appends one JSONL line to `_audit_path()`,
      builds the payload by **explicit field map** (not `dataclasses.asdict`), and the on-disk
      key set is exactly the eleven keys in §3 — REQ-AUDIT-02, TQ-3.
- [ ] An `OSError` from the audit write is caught and warned to stderr; `route()` still returns
      its `RoutingDecision` — REQ-OBS-01, §4.
- [ ] Every `route()` return path flows through the single `_finalize` funnel; every outcome
      (routed / refused / needs_approval) yields **exactly one** `route`-op line — REQ-AUDIT-01,
      REQ-OBS-01 (assert against a temp `audit.log` via `$PAIOS_REPO_ROOT` isolation).
- [ ] A `RouteInputError` produces **no** record; a bad tier-**value** produces **one** record —
      §4 boundary.
- [ ] `_route_dimensions` returns exactly the five allow-list keys; `eval_score` is `float | None`
      and is never a container; the raw `eval_history` dict never appears in any record. A
      `secret`-tier record carries no context material — REQ-AUDIT-04, SC-13.
- [ ] `model_routing.RECALL_TOOL_NAME == "vault_recall"`, equal to `mcp_vault_server.RECALL_TOOL_NAME`
      (drift-guard test passes when `mcp_vault_server` is importable); `route()` never invokes the
      recall tool — REQ-RECALL-01, TQ-1.
- [ ] `route` / `RoutingDecision` import cleanly with only the stdlib + `memory.py` present (no MCP
      SDK) — REQ-MAINT-01, REQ-API-01.
- [ ] A `memory.py` `recall`-op line and a routing `route`-op line coexist in one `audit.log` and
      both parse as JSON — §2, §9 (test in `06-testing-strategy.md`).
- [ ] `forge.config.json` `typeCheckCommand` includes the two new files; no other existing source
      module is modified — §9.
