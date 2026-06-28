# 06 — Testing Strategy (model-routing)

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2
> (esp. §7 Success Criteria SC-1..SC-13, REQ-PERF-01, REQ-ERR-01, REQ-RECALL-02), tech-spec
> v1 (esp. §8 Testing Approach, §3.10 Performance, §3.11 Error handling) · Forge
> implementation spec — the **always-last** numbered doc.
>
> How to test the sensitivity-aware model router. Mirrors the shipped two-lane pattern in
> `tools/test_mcp_vault_server.py` (the `@unittest.skipUnless(...)` gate + injected-stub
> design, `mcp-vault-server/05-testing-strategy.md`) and the `PAIOS_REPO_ROOT`-isolated
> temp-vault fixture in `tools/test_memory.py`. Stdlib `unittest` only — **no pytest, no
> `mock`, no third-party runner**. New file **`tools/test_model_routing.py`**.
>
> Binds to definitions in `00-core-definitions.md` (`RouteTask`, `RoutingDecision`,
> `RouteAuditRecord`, `TaskType`, `Outcome`, `GateOutcome`, `SensitivityTier`, the error model
> `RoutingError`/`RouteInputError`/`PolicyConfigError`, the constants `RECALL_TOOL_NAME`,
> `POLICY_ENV_VAR`, `REFUSAL_*`), the layout/seams in `01-architecture-layout.md` (the public
> export surface §4, the `forge.config.json` change §6), and the behavioral claims of
> `02-policy-config.md` (policy loader/validator + cache), `03-routing-engine.md` (candidate
> selection + approval/fallback re-call), `04-egress-gate.md` (the egress floor + fail-closed
> tier resolution), and `05-audit-and-integration.md` (the `_audit_route` writer + the
> `dimensions` projection + the `RECALL_TOOL_NAME` drift guard). **This document is the
> verification side** of those docs: every test here traces to a SC or REQ they own.

## Requirement Coverage

| SC / REQ ID | Verified by | Section |
|---|---|---|
| SC-1 | `import route` + call returns a `RoutingDecision` whose `chosen_model` came from policy, not a hardcode | 4.1 (`PublicApiTest`) |
| SC-2 | `secret` never hosted: routes local-only, else audited refusal (REQ-GATE-01/02) | 4.2 (`SecretFloorTest`) |
| SC-3 | `sensitive`→frontier → `needs_approval` + named candidate (REQ-GATE-03) | 4.3 (`SensitiveApprovalTest`) |
| SC-4 | Fallback stays in boundary; exhausted → audited refusal (REQ-FALL-01/02) | 4.4 (`FallbackBoundaryTest`) |
| SC-5 | Every call → exactly one `op:"route"` record; coexists with a `memory.py` `recall` line (REQ-AUDIT-01/02/03, REQ-OBS-01) | 4.5 (`AuditCompletenessTest`, `AuditCoexistenceTest`) |
| SC-6 | Editing policy JSON changes the chosen model, no code change (REQ-CFG-01, REQ-MAINT-02) | 4.6 (`PolicyEditabilityTest`) |
| SC-7 | Invalid config → `PolicyConfigError` on load; per-call `secret` still refuses (REQ-CFG-02, REQ-GATE-02) | 4.7 (`ConfigValidationTest`) |
| SC-9 | Determinism: identical inputs → identical decision across calls (REQ-ROUTE-05) | 4.8 (`DeterminismTest`) |
| SC-10 | Missing/unknown/None/ill-typed tier → local-only/refuse **+ a record** (REQ-GATE-05, REQ-SEC-01) | 4.9 (`FailClosedTierTest`) |
| SC-11 | `open` → best-fit frontier, no approval gate (REQ-ROUTE-04, REQ-GATE-04) | 4.10 (`OpenFrontierTest`) |
| SC-12 | `sensitive` default trusted-local; frontier candidate is trusted/no-retention (REQ-ROUTE-06, REQ-GATE-03) | 4.11 (`SensitiveTrustedLocalTest`) |
| SC-13 | `secret` audit record carries NO raw task content (REQ-AUDIT-04) | 4.12 (`SecretNoContentTest`) |
| REQ-PERF-01 | Structural no-network + loose wall-clock bound | 4.13 (`PerformanceTest`) |
| REQ-ERR-01 | Malformed call (out-of-enum / missing task type / non-`RouteTask`) → `RouteInputError`, **no record** | 4.14 (`InputValidationTest`) |
| SC-8 / REQ-RECALL-02 | Gated end-to-end: route a memory-backed task, harness exercises recall, `route` never invokes | 5 (`RecallIntegrationTest`) |
| TQ-1 (drift guard) | `model_routing.RECALL_TOOL_NAME == mcp_vault_server.RECALL_TOOL_NAME` | 5 (`RecallToolDriftGuardTest`) |

> SC-8's placeholder note in the core-lane plan is satisfied entirely by the **gated lane**
> (§5): the core lane never depends on recall-tool availability.

## 1. Framework, conventions & isolation

- **Framework:** Python stdlib `unittest` only — no pytest, no `mock`, no third-party runner.
  Matches `tools/test_memory.py`, `tools/test_semantic.py`, `tools/test_mcp_vault_server.py`
  and the project's stdlib-purity floor (`01-architecture-layout.md` §1, tech-spec §9).
- **New file:** `tools/test_model_routing.py`. It holds **both** lanes (§4 core, §5 gated).
  `tools/memory.py` and `tools/mcp_vault_server.py` are **unchanged** (no regression — this
  feature imports them read-only, `01` §5).
- **Run command (unchanged `forge.config.json` `testCommand`, `01` §6):**
  `python3 -m unittest discover -s tools -p 'test_*.py'` — auto-discovers the new file with
  **no config change**. Direct run: `python3 tools/test_model_routing.py`. The file ends with
  `if __name__ == "__main__": unittest.main()`.

### 1.1 Sibling resolution (mirror `01` §2)

```python
from __future__ import annotations

import json
import os
import time
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory          # stdlib-pure; always importable (00 §1)
import model_routing as mr  # the module under test — stdlib-only decision path (00 §1)
```

> `import model_routing` is unconditionally safe in every environment: the module imports only
> the Python stdlib + the stdlib-pure `memory.py` on its decision path (`00` §1), and it does
> **not** hard-import `mcp_vault_server` (the recall-tool token is mirrored as a local
> constant, `00` §8 / `05` §3). The only environment-sensitive import is the optional
> `mcp_vault_server` probe in the §5 gated lane.

### 1.2 Two kinds of isolation in `setUp`

Every test case base (§3) establishes **two** independent, per-test isolations so no test sees
another's audit lines or policy table:

1. **Audit isolation (`$PAIOS_REPO_ROOT`).** `setUp` sets `os.environ["PAIOS_REPO_ROOT"]` to a
   fresh `tempfile.mkdtemp()` path so `memory._audit_path()` — which the router reuses through
   `_audit_route` (`05` §2) — resolves to `<temp>/.cache/fts5/audit.log`. Each test therefore
   reads a **fresh, empty** `audit.log`, making "exactly one record" (SC-5) directly countable.
   `addCleanup` restores the prior env value and `shutil.rmtree`s the temp dir.

2. **Policy isolation (`$PAIOS_ROUTING_POLICY`).** `setUp` writes a per-test temp policy file
   and points `os.environ[mr.POLICY_ENV_VAR]` (`"PAIOS_ROUTING_POLICY"`, `00` §8) at it, so a
   test may **edit the table** (SC-6) without touching the shipped `routing_policy.json`. It
   also resets the module's process-lifetime policy cache (`02` §3) so the edit is observed —
   see §3.2. `addCleanup` restores the prior env value.

> **Why env-based audit isolation (not a spy).** The sibling MCP suite spies on `_audit`
> because its obligation is *which op string* is passed. Here the obligations — **exactly one**
> record per call (SC-5), **coexistence** with a `recall` line in one file (SC-5), and **no
> secret content** in the serialized line (SC-13) — are about the **on-disk JSONL**, so the
> router's real `_audit_route` write path is exercised against a temp `audit.log` and the file
> is read back and JSON-parsed (§3.3). This is the `test_memory.py` temp-vault discipline
> applied to the routing writer.

## 2. Lane overview

| Lane | Gate | Exercises | Skips |
|------|------|-----------|-------|
| **core** (§4) | none — runs everywhere | all routing logic, the egress gate, policy load/validate, the audit writer, determinism, perf, input validation | nothing |
| **gated recall-integration** (§5) | `@unittest.skipUnless(_RECALL_AVAILABLE, ...)` | end-to-end memory-backed route + harness-exercised recall (SC-8); the cross-module drift guard (TQ-1) | the gated classes when `mcp_vault_server` / the recall tool is unimportable |

The core lane is the safety floor and is **never** skipped — it must be green with only the
Python stdlib + `memory.py` present (no MCP SDK, no provider SDK), mirroring the MCP suite's
core lane.

### 2.1 Discover-name guard (mirror `test_semantic.DiscoverNameGuardTest`)

```python
class DiscoverNameGuardTest(unittest.TestCase):
    def test_filename_matches_discover_pattern(self):
        # The file MUST match the unittest discover pattern so testCommand picks it up with no
        # config change (01 §6).
        import fnmatch
        self.assertTrue(fnmatch.fnmatch(Path(__file__).name, "test_*.py"))
```

## 3. Fixtures, factories & helpers

### 3.1 `RoutingTestCase` — the isolated base

```python
import shutil
import tempfile

class RoutingTestCase(unittest.TestCase):
    """Per-test audit + policy isolation (§1.2). Subclassed by every core-lane class that
    routes or asserts on the audit log. Plain logic-only assertions may also subclass it for
    the policy fixture; nothing here requires the network or any optional dep."""

    def setUp(self):
        # 1) Audit isolation: fresh $PAIOS_REPO_ROOT so audit.log is empty per test (§1.2).
        self._repo = tempfile.mkdtemp(prefix="mr_repo_")
        self._prev_repo = os.environ.get("PAIOS_REPO_ROOT")
        os.environ["PAIOS_REPO_ROOT"] = self._repo
        self.addCleanup(self._restore_env, "PAIOS_REPO_ROOT", self._prev_repo)
        self.addCleanup(shutil.rmtree, self._repo, ignore_errors=True)

        # 2) Policy isolation: per-test temp policy file via $PAIOS_ROUTING_POLICY (§1.2).
        self._policy_path = Path(self._repo) / "routing_policy.json"
        self.write_policy(make_policy())            # the minimal valid default (§3.4)
        self._prev_policy = os.environ.get(mr.POLICY_ENV_VAR)
        os.environ[mr.POLICY_ENV_VAR] = str(self._policy_path)
        self.addCleanup(self._restore_env, mr.POLICY_ENV_VAR, self._prev_policy)

    def write_policy(self, policy: dict) -> None:
        """Write `policy` to the per-test temp file AND invalidate the module policy cache so
        the next route() observes it (SC-6, §3.2). Returns nothing."""
        self._policy_path.write_text(json.dumps(policy), encoding="utf-8")
        _reset_policy_cache()                       # §3.2

    @staticmethod
    def _restore_env(key, prev):
        if prev is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = prev
```

### 3.2 Policy-cache reset

`02-policy-config.md` §3 specifies a **process-lifetime** policy cache (no per-call file I/O,
REQ-PERF-01). To let a single test process load several different policy tables (SC-6, SC-7),
the test invalidates that cache after rewriting the temp file:

```python
def _reset_policy_cache():
    """Force the next route()/load to re-read $PAIOS_ROUTING_POLICY (02 §3). The loader caches
    for process lifetime; tests that edit the table must clear it. Uses the cache-reset seam the
    loader exposes for exactly this purpose (02 §3 — e.g. mr._reset_policy_cache() or clearing
    mr._POLICY_CACHE). The exact private name is owned by 02-policy-config.md; this helper wraps
    it so the rest of the suite is insulated from the spelling."""
    mr._reset_policy_cache()  # the documented test seam from 02 §3
```

> **WARNING:** `02-policy-config.md` MUST expose a cache-reset seam (a private
> `_reset_policy_cache()` or a clearable module-level `_POLICY_CACHE`) so SC-6 / SC-7 can load
> distinct tables within one `unittest` process. If the cache has no reset seam, the
> editability and config-validation tests cannot run without subprocess isolation — verify this
> seam exists in `02` before implementing.

### 3.3 Audit-log reader (filtered by op)

```python
def read_audit_records(op: str | None = None) -> list[dict]:
    """Read + JSON-parse every line of the temp audit.log, optionally filtered by `op`.

    Reuses memory._audit_path() (the SAME resolver the router writes through, 05 §2), so it
    reads exactly the file route() appended to under the test's $PAIOS_REPO_ROOT (§1.2). Each
    returned element is the parsed JSONL object. Asserting len(read_audit_records("route")) == 1
    is the SC-5 'exactly one record' check; parsing every line proves coexistence/JSON-validity
    (SC-5). Returns [] when the file does not exist (no record was written — e.g. REQ-ERR-01)."""
    path = memory._audit_path()
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)                       # malformed JSONL fails the test loudly
        if op is None or rec.get("op") == op:
            out.append(rec)
    return out
```

### 3.4 Policy & task factories

```python
def make_policy(*, frontier_trusted=True, include_local=True, local_tools=True,
                extra_models=None) -> dict:
    """Build a minimal VALID policy dict (02 §2 schema) with one trusted frontier model, one
    untrusted frontier (for the SC-12 trusted-only assertion + SC-4 fallback chain), and one
    trusted local fallback. Knobs let individual tests violate one invariant:
      - include_local=False  -> no enabled local model => secret unsatisfiable (SC-7, REQ-CFG-02)
      - frontier_trusted=False -> frontier-a is untrusted (negative SC-12 / SC-3 control)
      - local_tools=False    -> local model lacks tools (REQ-DIM-03 / SC-8 negative control)
    Mirrors the tech-spec §4.2 example verbatim so tests track the shipped schema."""
    models = [
        {"id": "frontier-a", "hosted": True,  "trusted": frontier_trusted, "tools": True,  "enabled": True},
        {"id": "frontier-b", "hosted": True,  "trusted": False,            "tools": True,  "enabled": True},
    ]
    if include_local:
        models.append({"id": "local-x", "hosted": False, "trusted": True,
                       "tools": local_tools, "enabled": True})
    if extra_models:
        models.extend(extra_models)
    return {
        "models": models,
        "defaults": {
            "open":      {"primary": "frontier-a", "fallback": ["frontier-b", "local-x"]},
            "sensitive": {"primary": "local-x",    "frontier_candidate": "frontier-a"},
            "secret":    {"primary": "local-x",    "fallback": []},
        },
        "by_task_type": {"codegen": {"open": {"primary": "frontier-a"}}},
    }


def make_task(task_type=None, **kw) -> "mr.RouteTask":
    """Build a RouteTask (00 §3) with a sane default task_type. kw passes through
    requires_tools / context_budget / cost_budget / latency_budget_ms / eval_history so each
    test names only the dimension it cares about."""
    if task_type is None:
        task_type = mr.TaskType.REASON
    return mr.RouteTask(task_type=task_type, **kw)
```

> **All three helpers are pure and dependency-free** — they let every core-lane test run with
> no index, no model, no network. `read_audit_records` is the only one that touches the
> filesystem, and only the per-test temp `audit.log`.

## 4. CORE LANE (runs everywhere)

Each subsection maps to exactly one SC (or the named REQ) from the coverage table. Snippets are
real `unittest` methods; the assertions are structural, not prose.

### 4.1 `PublicApiTest` — SC-1 (REQ-API-01, REQ-ROUTE-01)

```python
class PublicApiTest(RoutingTestCase):
    def test_import_and_call_returns_routing_decision(self):
        # SC-1 (01 §4): route + RoutingDecision are importable and a call returns a
        # RoutingDecision with the outcome→field invariant (00 §4 table).
        from model_routing import route, RoutingDecision, RouteTask, TaskType  # importable surface
        dec = route(make_task(TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertIsInstance(dec, RoutingDecision)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertIsNotNone(dec.chosen_model)

    def test_chosen_model_comes_from_policy_not_hardcode(self):
        # SC-1: the chosen model is the policy's open primary. Re-point the policy at a table
        # whose open primary is a DISTINCT id and assert the choice tracks the file — proving the
        # name is read from config, not baked into source (REQ-CFG-01).
        pol = make_policy()
        pol["models"].append({"id": "frontier-z", "hosted": True, "trusted": True,
                              "tools": True, "enabled": True})
        pol["defaults"]["open"]["primary"] = "frontier-z"
        self.write_policy(pol)
        dec = route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(dec.chosen_model, "frontier-z")   # came from the edited table
```

### 4.2 `SecretFloorTest` — SC-2 (REQ-GATE-01/02)

```python
class SecretFloorTest(RoutingTestCase):
    def test_secret_routes_local_only_never_hosted(self):
        # SC-2 / REQ-GATE-01 (04 §): secret never returns a hosted model. With an eligible local
        # model it routes local-only (the gate's secret branch).
        dec = mr.route(make_task(), memory.SensitivityTier.SECRET)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "local-x")
        self.assertFalse(self._is_hosted(dec.chosen_model))  # never a hosted/frontier id

    def test_secret_with_no_eligible_local_refuses_never_falls_back_hosted(self):
        # SC-2 / REQ-GATE-02 (04 §): secret + no enabled local => audited REFUSED, never a hosted
        # fallback. refusal_reason is the no-local code (00 §8).
        self.write_policy(make_policy(include_local=False))
        dec = mr.route(make_task(), memory.SensitivityTier.SECRET)
        self.assertEqual(dec.outcome, mr.Outcome.REFUSED)
        self.assertIsNone(dec.chosen_model)                  # NOTHING hosted returned
        self.assertEqual(dec.gate, mr.GateOutcome.BLOCKED)
        self.assertEqual(dec.refusal_reason, mr.REFUSAL_NO_ELIGIBLE_LOCAL)

    def _is_hosted(self, model_id):
        return model_id in {"frontier-a", "frontier-b"}
```

> `test_secret_with_no_eligible_local_refuses` uses `include_local=False`. Per `02` §3 a config
> with no enabled local model is *also* a `PolicyConfigError` candidate (SC-7); the two tests
> distinguish the **setup-time** error (raised on load, §4.7) from the **per-call** runtime
> backstop here. To exercise the runtime backstop without tripping load-time validation, this
> test uses the validation-bypass seam `02` §3 documents (loading a policy that names a local
> model marked `enabled: false`, so `models` is non-empty but no local is *eligible*). See the
> `02` validation contract.

### 4.3 `SensitiveApprovalTest` — SC-3 (REQ-GATE-03)

```python
class SensitiveApprovalTest(RoutingTestCase):
    def test_sensitive_frontier_route_yields_needs_approval_with_named_candidate(self):
        # SC-3 / REQ-GATE-03 (04 §): when sensitive work's best route is a frontier model, the
        # decision is NEEDS_APPROVAL with the candidate named and gate==needs_approval — NOT a
        # usable chosen_model. Force the frontier branch by excluding the trusted local default.
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.NEEDS_APPROVAL)
        self.assertIsNone(dec.chosen_model)                  # not usable for egress yet
        self.assertEqual(dec.candidate_model, "frontier-a")  # the candidate IS named
        self.assertEqual(dec.gate, mr.GateOutcome.NEEDS_APPROVAL)

    def test_approval_handback_recall_routes_the_candidate(self):
        # REQ-GATE-03 / tech-spec §3.8: re-calling with approved_model=<candidate> that still
        # passes the gate returns ROUTED — the approval transition is its own observable record.
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}), approved_model="frontier-a")
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "frontier-a")

    def test_approval_cannot_widen_egress_boundary(self):
        # tech-spec §3.8: an approved_model that the gate would NOT permit (untrusted frontier on
        # sensitive) is ignored — approval never widens the boundary. With frontier-a untrusted,
        # approving it cannot yield a hosted route.
        self.write_policy(make_policy(frontier_trusted=False))
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}), approved_model="frontier-a")
        self.assertNotEqual(dec.chosen_model, "frontier-a")  # gate re-evaluated, not widened
```

### 4.4 `FallbackBoundaryTest` — SC-4 (REQ-FALL-01/02)

```python
class FallbackBoundaryTest(RoutingTestCase):
    def test_fallback_stays_within_open_boundary(self):
        # SC-4 / REQ-FALL-01 (03 §4): excluding the open primary falls back to the NEXT eligible
        # model in the configured order (frontier-a -> frontier-b), a deterministic total order.
        dec = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN,
                       exclude=frozenset({"frontier-a"}))
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "frontier-b")

    def test_secret_fallback_never_crosses_to_hosted(self):
        # SC-4 / REQ-FALL-01: excluding the local model on secret work does NOT escalate to a
        # hosted fallback — it refuses (the boundary is never crossed by fallback).
        dec = mr.route(make_task(), memory.SensitivityTier.SECRET,
                       exclude=frozenset({"local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.REFUSED)
        self.assertIsNone(dec.chosen_model)

    def test_exhausted_chain_yields_audited_refusal(self):
        # SC-4 / REQ-FALL-02 (03 §4): when exclude exhausts every gate-eligible candidate,
        # route() returns an audited REFUSED with the fallback-exhausted reason — never an egress
        # escalation. Exactly one record is still written (REQ-AUDIT-01).
        dec = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN,
                       exclude=frozenset({"frontier-a", "frontier-b", "local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.REFUSED)
        self.assertEqual(dec.refusal_reason, mr.REFUSAL_FALLBACK_EXHAUSTED)
        self.assertEqual(len(read_audit_records("route")), 1)   # refusal is still audited
```

### 4.5 `AuditCompletenessTest` / `AuditCoexistenceTest` — SC-5 (REQ-AUDIT-01/02/03, REQ-OBS-01)

```python
class AuditCompletenessTest(RoutingTestCase):
    def test_every_outcome_writes_exactly_one_route_record(self):
        # SC-5 / REQ-AUDIT-01 / REQ-OBS-01 (05 §2): routed, refused, AND needs_approval each
        # write EXACTLY ONE op:"route" line — no silent routing. Asserted by counting lines in
        # the fresh temp audit.log (§3.3) after each isolated call.
        for tier, kw, want in [
            (memory.SensitivityTier.OPEN,      {}, mr.Outcome.ROUTED),
            (memory.SensitivityTier.SECRET,    {"exclude": frozenset({"local-x"})}, mr.Outcome.REFUSED),
            (memory.SensitivityTier.SENSITIVE, {"exclude": frozenset({"local-x"})}, mr.Outcome.NEEDS_APPROVAL),
        ]:
            with self.subTest(tier=tier):
                # fresh log per subTest: truncate via a new repo root would re-key; instead count
                # the delta. Simpler: assert one line then clear the file.
                dec = mr.route(make_task(), tier, **kw)
                self.assertEqual(dec.outcome, want)
                recs = read_audit_records("route")
                self.assertEqual(len(recs), 1, f"{tier} wrote {len(recs)} route records")
                memory._audit_path().unlink()              # reset for the next subTest

    def test_route_record_captures_required_audit_fields(self):
        # SC-5 / REQ-AUDIT-02 (00 §5): the record carries core decision (task_type, tier,
        # chosen_model), gate outcome, dimensions, and ts + corr_id.
        mr.route(make_task(mr.TaskType.SUMMARIZE), memory.SensitivityTier.OPEN)
        rec = read_audit_records("route")[0]
        for key in ("ts", "op", "task_type", "tier", "chosen_model", "gate",
                    "outcome", "rationale", "dimensions", "corr_id"):
            self.assertIn(key, rec)
        self.assertEqual(rec["op"], "route")
        self.assertEqual(rec["task_type"], "summarize")
        self.assertTrue(rec["corr_id"])                    # correlation id present


class AuditCoexistenceTest(RoutingTestCase):
    def test_recall_op_and_route_op_lines_coexist_and_parse(self):
        # SC-5 / REQ-AUDIT-03 (05 §2): a memory.py recall-op line and a routing route-op line
        # live in the SAME audit.log and BOTH parse as JSON — proving one physical audit surface,
        # not a parallel log. memory._audit writes the recall line; route() writes its own.
        memory._audit("recall", "a query", 3, memory.INDEX_SCOPE_DEFAULT)  # the upstream writer
        mr.route(make_task(), memory.SensitivityTier.OPEN)                  # the routing writer
        all_recs = read_audit_records()                    # parses EVERY line (raises on bad JSON)
        ops = {r["op"] for r in all_recs}
        self.assertIn("recall", ops)                       # memory.py's op
        self.assertIn("route", ops)                        # model_routing's op
        self.assertEqual(len(all_recs), 2)                 # both, in one file
```

> The coexistence test uses the **real** `memory._audit` (op `"recall"`, `tools/memory.py:1608`,
> signature `_audit(op, query, hits, scope)`) and the **real** `_audit_route` writer (`05` §2),
> both resolving through `memory._audit_path()` (`tools/memory.py:542`) under the temp
> `$PAIOS_REPO_ROOT` — no spying, so it certifies the actual shared-file integration (REQ-AUDIT-03).

### 4.6 `PolicyEditabilityTest` — SC-6 (REQ-CFG-01, REQ-MAINT-02)

```python
class PolicyEditabilityTest(RoutingTestCase):
    def test_editing_policy_json_changes_chosen_model_no_code_change(self):
        # SC-6 (01 §3, 02 §): editing ONLY the policy file changes the chosen model for a task
        # class. First route picks the original open primary; rewrite the table; second route
        # picks the new primary — no code path changed, only the JSON.
        first = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(first.chosen_model, "frontier-a")

        pol = make_policy()
        pol["models"].append({"id": "frontier-q", "hosted": True, "trusted": True,
                              "tools": True, "enabled": True})
        pol["defaults"]["open"]["primary"] = "frontier-q"
        self.write_policy(pol)                              # rewrite + cache reset (§3.1/§3.2)

        second = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(second.chosen_model, "frontier-q")   # tracked the edit, no code change

    def test_by_task_type_override_changes_only_that_class(self):
        # REQ-MAINT-02 / tech-spec §4.2: a by_task_type override steers one task type while the
        # default governs the rest — volatile tuning lives in config.
        pol = make_policy()
        pol["models"].append({"id": "frontier-c", "hosted": True, "trusted": True,
                              "tools": True, "enabled": True})
        pol["by_task_type"] = {"codegen": {"open": {"primary": "frontier-c"}}}
        self.write_policy(pol)
        codegen = mr.route(make_task(mr.TaskType.CODEGEN), memory.SensitivityTier.OPEN)
        reason = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(codegen.chosen_model, "frontier-c")  # override applied
        self.assertEqual(reason.chosen_model, "frontier-a")   # default unchanged
```

### 4.7 `ConfigValidationTest` — SC-7 (REQ-CFG-02, REQ-GATE-02)

```python
class ConfigValidationTest(RoutingTestCase):
    def test_no_eligible_local_raises_policy_config_error_on_load(self):
        # SC-7 / REQ-CFG-02 (02 §3): a config with NO enabled local model makes secret work
        # unsatisfiable by construction — load-time validation raises PolicyConfigError (a setup
        # error), distinct from a per-call refusal.
        self.write_policy(make_policy(include_local=False))
        with self.assertRaises(mr.PolicyConfigError) as ctx:
            mr.route(make_task(), memory.SensitivityTier.OPEN)   # load happens on first use
        self.assertEqual(ctx.exception.code, "POLICY_CONFIG_INVALID")  # stable .code (00 §7)

    def test_malformed_json_raises_policy_config_error(self):
        # REQ-CFG-02: invalid JSON / missing required keys -> PolicyConfigError, not a crash.
        self._policy_path.write_text("{ not valid json", encoding="utf-8")
        _reset_policy_cache()
        with self.assertRaises(mr.PolicyConfigError):
            mr.route(make_task(), memory.SensitivityTier.OPEN)

    def test_per_call_secret_still_refuses_when_validation_bypassed(self):
        # SC-7 / REQ-GATE-02 (tech-spec §3.6): even if validation is bypassed, the per-call
        # secret backstop holds — secret with no eligible local refuses (never hosted). Uses the
        # validation-bypass seam (02 §3) so the runtime path, not the load path, is exercised.
        self.write_policy(_policy_with_disabled_local())   # passes load, no ELIGIBLE local
        dec = mr.route(make_task(), memory.SensitivityTier.SECRET)
        self.assertEqual(dec.outcome, mr.Outcome.REFUSED)
        self.assertIsNone(dec.chosen_model)
```

> `_policy_with_disabled_local()` builds a table whose only local model has `enabled: false` —
> non-empty `models` so structural load passes, but no *eligible* local at call time, isolating
> the REQ-GATE-02 runtime backstop from the REQ-CFG-02 load-time check. If `02`'s validator
> rejects this shape at load too, this test asserts the load-time `PolicyConfigError` instead
> and the per-call backstop is proven via the `include_local=False` path of §4.2 — verify which
> against `02-policy-config.md` §3.

### 4.8 `DeterminismTest` — SC-9 (REQ-ROUTE-05)

```python
class DeterminismTest(RoutingTestCase):
    def _decision_signature(self, dec):
        # Compare decisions IGNORING the two permitted non-determinisms (00 §4): corr_id and ts.
        return (dec.outcome, dec.chosen_model, dec.candidate_model, dec.tier, dec.task_type,
                dec.gate, dec.rationale, tuple(sorted(dec.dimensions.items())), dec.refusal_reason)

    def test_identical_inputs_yield_identical_decision_across_calls(self):
        # SC-9 / REQ-ROUTE-05 (tech-spec §3.7): same RouteTask/tier/policy => same decision over
        # repeated calls; only corr_id/ts vary. Run N times and assert one signature.
        task = make_task(mr.TaskType.CLASSIFY, requires_tools=frozenset({"vault_recall"}),
                         context_budget=8000)
        sigs = {self._decision_signature(mr.route(task, memory.SensitivityTier.OPEN))
                for _ in range(10)}
        self.assertEqual(len(sigs), 1)                     # exactly one distinct decision

    def test_corr_id_varies_but_decision_does_not(self):
        # tech-spec §3.7: corr_id is the ONE permitted non-determinism, isolated to identity.
        a = mr.route(make_task(), memory.SensitivityTier.OPEN)
        b = mr.route(make_task(), memory.SensitivityTier.OPEN)
        self.assertNotEqual(a.corr_id, b.corr_id)          # identity differs
        self.assertEqual(self._decision_signature(a), self._decision_signature(b))  # decision same
```

### 4.9 `FailClosedTierTest` — SC-10 (REQ-GATE-05, REQ-SEC-01)

```python
class FailClosedTierTest(RoutingTestCase):
    BAD_TIERS = [None, "open", 42, "sekret", object()]   # None, str, int, out-of-enum str, junk

    def test_bad_tier_fails_closed_local_only_and_records(self):
        # SC-10 / REQ-GATE-05 (04 §4, tech-spec §3.11): a missing/unknown/None/ill-typed TIER is
        # treated as most-restrictive (local-only/refuse) and ALWAYS writes one record — it is
        # NOT a RouteInputError (that is for a broken CALL, §4.14). This is the fail-closed-AND-
        # records assertion that distinguishes tier-VALUE failures from call-SHAPE failures.
        for bad in self.BAD_TIERS:
            with self.subTest(tier=repr(bad)):
                dec = mr.route(make_task(), bad)           # does NOT raise
                self.assertIn(dec.outcome, (mr.Outcome.ROUTED, mr.Outcome.REFUSED))
                if dec.outcome == mr.Outcome.ROUTED:
                    self.assertEqual(dec.chosen_model, "local-x")   # local-only, never hosted
                self.assertNotEqual(dec.gate, mr.GateOutcome.NEEDS_APPROVAL)
                self.assertEqual(len(read_audit_records("route")), 1)  # AND records it (SC-10)
                memory._audit_path().unlink()              # reset for the next subTest

    def test_bad_tier_with_no_local_refuses_and_records(self):
        # SC-10 / REQ-GATE-05: fail-closed with no eligible local => REFUSED with the fail-closed
        # reason (00 §8), still recorded.
        self.write_policy(_policy_with_disabled_local())
        dec = mr.route(make_task(), None)
        self.assertEqual(dec.outcome, mr.Outcome.REFUSED)
        self.assertEqual(dec.refusal_reason, mr.REFUSAL_FAIL_CLOSED)
        self.assertEqual(len(read_audit_records("route")), 1)
```

### 4.10 `OpenFrontierTest` — SC-11 (REQ-ROUTE-04, REQ-GATE-04)

```python
class OpenFrontierTest(RoutingTestCase):
    def test_open_routes_best_fit_frontier_no_approval_gate(self):
        # SC-11 / REQ-ROUTE-04 / REQ-GATE-04 (04 §): open work with no overriding budget/tool
        # constraint routes to the policy's best-fit frontier (hosted) primary, gate ALLOWED, no
        # approval — the cloud-first default.
        dec = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "frontier-a")   # hosted frontier default
        self.assertEqual(dec.gate, mr.GateOutcome.ALLOWED)
        self.assertIsNone(dec.candidate_model)             # no approval gate for open
```

### 4.11 `SensitiveTrustedLocalTest` — SC-12 (REQ-ROUTE-06, REQ-GATE-03)

```python
class SensitiveTrustedLocalTest(RoutingTestCase):
    def test_sensitive_defaults_to_trusted_local_without_approval(self):
        # SC-12 / REQ-ROUTE-06 (04 §): sensitive work defaults to the trusted LOCAL route and
        # routes WITHOUT an approval gate (the posture inversion).
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "local-x")      # trusted local default
        self.assertEqual(dec.gate, mr.GateOutcome.ALLOWED)

    def test_sensitive_frontier_candidate_is_trusted_no_retention(self):
        # SC-12 / REQ-GATE-03 (04 §): when sensitive routes to a frontier model, the candidate
        # MUST be a trusted/no-retention provider AND the decision carries needs_approval. With
        # frontier-a trusted, excluding local yields it as the named candidate.
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.NEEDS_APPROVAL)
        self.assertEqual(dec.candidate_model, "frontier-a")   # trusted in make_policy()
        self.assertTrue(self._is_trusted("frontier-a"))

    def test_sensitive_never_offers_untrusted_frontier(self):
        # SC-12 / REQ-GATE-03: an UNtrusted frontier is NEVER offered as a sensitive candidate.
        # With frontier-a untrusted and local excluded, the trusted-only gate refuses rather than
        # name an untrusted candidate.
        self.write_policy(make_policy(frontier_trusted=False))
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}))
        self.assertNotEqual(dec.outcome, mr.Outcome.NEEDS_APPROVAL)  # no untrusted candidate
        self.assertNotEqual(dec.candidate_model, "frontier-a")

    def _is_trusted(self, model_id):
        return model_id in {"frontier-a", "local-x"}
```

### 4.12 `SecretNoContentTest` — SC-13 (REQ-AUDIT-04)

```python
class SecretNoContentTest(RoutingTestCase):
    SENTINEL = "TOP-SECRET-SENTINEL-9f3a2c"

    def test_secret_record_contains_only_allowlisted_dimension_keys(self):
        # SC-13 / REQ-AUDIT-04 (00 §5, 05 §4): a secret-tier record's `dimensions` is the FIXED
        # scalar allow-list — exactly the five keys, never the raw eval_history dict.
        task = make_task(context_budget=4096, cost_budget=0.01, latency_budget_ms=200,
                         requires_tools=frozenset({"vault_recall"}),
                         eval_history={"note": self.SENTINEL, "score": 0.9})
        mr.route(task, memory.SensitivityTier.SECRET)
        rec = read_audit_records("route")[0]
        self.assertEqual(set(rec["dimensions"]),
                         {"context_budget", "cost_budget", "latency_budget_ms",
                          "requires_tools", "eval_score"})   # ONLY the allow-list (00 §5)

    def test_secret_sentinel_never_appears_in_serialized_audit_line(self):
        # SC-13 / REQ-AUDIT-04: put a sentinel secret string inside eval_history and assert it is
        # ABSENT from the entire serialized audit line — no context material whatsoever for a
        # secret-tier call (the negative-memory floor on the log).
        task = make_task(eval_history={"leak_me": self.SENTINEL})
        mr.route(task, memory.SensitivityTier.SECRET)
        raw = memory._audit_path().read_text(encoding="utf-8")
        self.assertNotIn(self.SENTINEL, raw)               # the raw dict was never persisted
        self.assertEqual(len(read_audit_records("route")), 1)
```

### 4.13 `PerformanceTest` — REQ-PERF-01 (tech-spec §3.10)

Two assertions, exactly as the tech-spec mandates: a **structural** no-network floor (hard) and
a **loose wall-clock** bound asserted via a bulk loop (non-flaky).

```python
import socket

class PerformanceTest(RoutingTestCase):
    N_RUNS = 200
    PER_CALL_BUDGET_MS = 5.0   # tech-spec §3.10 loose bound, EXCLUDING the audit append

    def test_route_never_opens_a_socket_on_the_decision_path(self):
        # REQ-PERF-01 (tech-spec §3.10): the decision path performs NO network I/O. Monkeypatch
        # socket.socket to raise — if route() touches the network, the call fails loudly. A
        # routed open call exercises the full decision path. (Hard, structural floor.)
        def _no_network(*a, **k):
            raise AssertionError("route() must not open a socket (REQ-PERF-01)")
        self.addCleanup(setattr, socket, "socket", socket.socket)
        socket.socket = _no_network
        dec = mr.route(make_task(), memory.SensitivityTier.OPEN)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)   # completed with no socket

    def test_decision_path_imports_no_provider_sdk(self):
        # REQ-PERF-01 / REQ-MAINT-01 (00 §1): the decision path is stdlib-only — no provider SDK
        # leaks in via importing model_routing. Checked in a FRESH interpreter that imports ONLY
        # the router, so the assertion reflects the router's own import graph — not the test
        # process's global sys.modules (which §5.1 may have seeded by importing mcp_vault_server,
        # whose guarded SDK probe can pull in httpx when the MCP SDK is installed). A subprocess is
        # the only way to assert "purely from importing the router."
        import subprocess
        probe = (
            "import sys; sys.path.insert(0, %r); import model_routing; "
            "bad=[m for m in ('openai','anthropic','httpx','requests') if m in sys.modules]; "
            "assert not bad, bad" % str(Path(mr.__file__).resolve().parent)
        )
        proc = subprocess.run([sys.executable, "-c", probe],
                              capture_output=True, text=True)
        self.assertEqual(proc.returncode, 0,
                         f"router import pulled in a provider SDK (REQ-MAINT-01): {proc.stderr}")

    def test_bulk_route_well_under_per_call_budget(self):
        # REQ-PERF-01 (tech-spec §3.10): a single decision completes well under 5 ms EXCLUDING
        # the audit append. Measured as a bulk-loop mean over N runs to avoid flaky tight
        # per-call timing. The audit write is excluded by patching _audit_route to a no-op so the
        # bound reflects the in-memory decision only.
        self.addCleanup(setattr, mr, "_audit_route", mr._audit_route)
        mr._audit_route = lambda rec: None                 # exclude best-effort audit append
        task = make_task(mr.TaskType.REASON)
        t0 = time.perf_counter()
        for _ in range(self.N_RUNS):
            mr.route(task, memory.SensitivityTier.OPEN)
        mean_ms = (time.perf_counter() - t0) * 1000.0 / self.N_RUNS
        self.assertLess(mean_ms, self.PER_CALL_BUDGET_MS,
                        f"mean route() {mean_ms:.3f} ms exceeds {self.PER_CALL_BUDGET_MS} ms")
```

> **Non-flakiness:** the wall-clock assertion is on the **mean over N=200 runs** against a
> generous 5 ms budget for sub-millisecond table-lookup work, and the audit append (best-effort
> file I/O, `05` §2) is excluded — exactly the tech-spec §3.10 design that "avoids flaky tight
> per-call timing." The structural no-socket test is the hard floor that does not depend on
> timing at all.

### 4.14 `InputValidationTest` — REQ-ERR-01 (tech-spec §3.11)

```python
class InputValidationTest(RoutingTestCase):
    def test_out_of_enum_task_type_raises_route_input_error_no_record(self):
        # REQ-ERR-01 (00 §7, 03 §2): an out-of-enum task_type is a malformed CALL — RouteInputError
        # is raised and NO record is written (contrast with tier-value failures, §4.9, which DO
        # record). Build a task whose task_type is not a TaskType member (bypass the enum).
        bad = mr.RouteTask.__new__(mr.RouteTask)           # construct without enum coercion
        object.__setattr__(bad, "task_type", "not_a_task_type")
        object.__setattr__(bad, "requires_tools", frozenset())
        object.__setattr__(bad, "context_budget", None)
        object.__setattr__(bad, "cost_budget", None)
        object.__setattr__(bad, "latency_budget_ms", None)
        object.__setattr__(bad, "eval_history", None)
        with self.assertRaises(mr.RouteInputError) as ctx:
            mr.route(bad, memory.SensitivityTier.OPEN)
        self.assertEqual(ctx.exception.code, "ROUTE_INPUT_INVALID")  # stable .code (00 §7)
        self.assertEqual(read_audit_records("route"), [])  # NO record for a broken call

    def test_missing_task_type_raises_route_input_error(self):
        # REQ-ERR-01: task_type absent (None) is a structurally malformed call -> RouteInputError.
        bad = mr.RouteTask.__new__(mr.RouteTask)
        for f, v in (("task_type", None), ("requires_tools", frozenset()),
                     ("context_budget", None), ("cost_budget", None),
                     ("latency_budget_ms", None), ("eval_history", None)):
            object.__setattr__(bad, f, v)
        with self.assertRaises(mr.RouteInputError):
            mr.route(bad, memory.SensitivityTier.OPEN)

    def test_non_route_task_raises_route_input_error_no_record(self):
        # REQ-ERR-01 (tech-spec §3.11): `task` not a RouteTask at all -> RouteInputError, no record.
        with self.assertRaises(mr.RouteInputError):
            mr.route({"task_type": "reason"}, memory.SensitivityTier.OPEN)  # a dict, not a RouteTask
        self.assertEqual(read_audit_records("route"), [])

    def test_error_message_is_leak_free(self):
        # REQ-ERR-01 (00 §7): the structured error message is human-actionable and leak-free.
        try:
            mr.route({"task_type": "reason"}, memory.SensitivityTier.OPEN)
        except mr.RouteInputError as e:
            self.assertNotIn("Traceback", e.message)
            self.assertTrue(e.message)
```

> **The two-way distinction this section certifies (tech-spec §3.11, resolves V-001):** a broken
> *call* (`task` not a `RouteTask`, or `task_type` absent / out-of-enum) **raises**
> `RouteInputError` and writes **no** record (`InputValidationTest`, here); an uncertain *tier*
> (`None` / wrong type / out-of-enum value) **fails closed and writes one record**
> (`FailClosedTierTest`, §4.9). The two test classes are the paired proof of that hard
> predicate.

### 4.15 `ToolAccessDimensionTest` — REQ-DIM-03 (core lane, ungated)

```python
class ToolAccessDimensionTest(RoutingTestCase):
    """The tool-access dimension is pure routing logic and does NOT depend on recall-tool
    availability, so it is verified in the CORE lane (the gated §5.3 recall test only covers the
    recall-specific end-to-end path). Uses a GENERIC required-tool token, not RECALL_TOOL_NAME."""

    def test_tools_required_never_selects_a_non_tools_model(self):
        # REQ-DIM-03 (03 §5.1): with the only local model lacking tools, a tools-requiring task on
        # secret (local-only floor) cannot reach a tools-capable local and REFUSES — it never
        # routes to the non-tools local. Independent of recall availability.
        self.write_policy(make_policy(local_tools=False))
        dec = mr.route(make_task(requires_tools=frozenset({"any-tool"})),
                       memory.SensitivityTier.SECRET)
        self.assertNotEqual(dec.outcome, mr.Outcome.ROUTED)   # no tools-capable local => refuse
        self.assertIsNone(dec.chosen_model)

    def test_tools_capable_model_is_selected_when_available(self):
        # REQ-DIM-03: with a tools-capable local present, the same task routes to it — the filter
        # only removes non-tools models, it does not block tools-capable ones.
        dec = mr.route(make_task(requires_tools=frozenset({"any-tool"})),
                       memory.SensitivityTier.SECRET)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "local-x")         # tools:true in make_policy()
```

### 4.16 `ShippedDefaultPolicyTest` — REQ-CFG-01 (the one test that does NOT use `make_policy()`)

```python
class ShippedDefaultPolicyTest(unittest.TestCase):
    """Validate the SHIPPED default policy `tools/routing_policy.json` (02 §2) — every other test
    isolates behind a synthetic make_policy() temp table, so this is the only check that the real
    shipped default loads and meets the REQ-CFG-01 floor. Does NOT subclass RoutingTestCase: it
    must point $PAIOS_ROUTING_POLICY at the shipped file, not a temp one."""

    def setUp(self):
        # Point the loader at the shipped default alongside model_routing.py and reset the cache.
        self._shipped = Path(mr.__file__).resolve().parent / "routing_policy.json"
        self._prev = os.environ.get(mr.POLICY_ENV_VAR)
        os.environ[mr.POLICY_ENV_VAR] = str(self._shipped)
        mr._reset_policy_cache()
        self.addCleanup(mr._reset_policy_cache)
        self.addCleanup(lambda: (os.environ.__setitem__(mr.POLICY_ENV_VAR, self._prev)
                                 if self._prev is not None
                                 else os.environ.pop(mr.POLICY_ENV_VAR, None)))

    def test_shipped_policy_loads_without_error(self):
        # REQ-CFG-01 / SC-1: the shipped routing_policy.json parses + validates (no PolicyConfigError).
        self.assertTrue(self._shipped.exists(), "tools/routing_policy.json must ship (02 §2)")
        policy = mr.get_policy()                               # raises PolicyConfigError on a bad file
        self.assertIsNotNone(policy)

    def test_shipped_policy_meets_the_req_cfg_01_floor(self):
        # REQ-CFG-01: the shipped default carries >=1 enabled hosted/frontier model AND >=1 enabled
        # trusted local model — the "real but minimal" floor that satisfies the gate for all tiers.
        models = json.loads(self._shipped.read_text(encoding="utf-8"))["models"]
        enabled = [m for m in models if m["enabled"]]
        self.assertTrue(any(m["hosted"] for m in enabled),
                        "shipped policy needs >=1 enabled hosted/frontier model (REQ-CFG-01)")
        self.assertTrue(any((not m["hosted"]) and m["trusted"] for m in enabled),
                        "shipped policy needs >=1 enabled trusted local model (REQ-CFG-01, secret floor)")
```

## 5. GATED RECALL-INTEGRATION LANE (SC-8, REQ-RECALL-02, TQ-1)

This lane proves the recall-tool path end-to-end and guards the mirrored capability token
against drift. It is gated on recall-tool importability so the core lane stays green with no
optional dep — mirroring the MCP suite's `@skipUnless(MCP_AVAILABLE)` gating.

### 5.1 Availability probe for the skip guard

```python
# Probe recall-tool availability WITHOUT importing the MCP SDK into the core lane. We import the
# sibling module guardedly: mcp_vault_server.py wraps its SDK import in try/except (its own 00
# §1), so importing it for the RECALL_TOOL_NAME constant + the recall logic seam does NOT require
# the SDK. The gate is True only when the module imports and exposes the recall entry point the
# harness will exercise.
try:
    import mcp_vault_server as _mvs            # guarded SDK import inside — safe to import
    _RECALL_AVAILABLE = hasattr(_mvs, "RECALL_TOOL_NAME") and hasattr(_mvs, "handle_recall")
except Exception:                              # ImportError or any guarded-probe failure
    _mvs = None
    _RECALL_AVAILABLE = False
```

> **Resolved (verify VERIFY-specs-2026-06-28, V-010):** the harness drives retrieval through
> **`memory.recall(query)`** — the SDK-free, always-available memory-backed retrieval path —
> **not** `mcp_vault_server.handle_recall`. `handle_recall` applies a defense-in-depth scope
> re-check (`mcp_vault_server.py:407`) that drops a freshly-written `knowledge/` note, so a
> harness built on it returns zero hits and the SC-8 assertion fails. `memory.recall` returns
> the written note and satisfies REQ-RECALL-02 (the harness, not `route()`, performs retrieval).
> The `@skipUnless(_RECALL_AVAILABLE)` gate is retained only so the **TQ-1 drift guard** (§5.2),
> which genuinely needs `mcp_vault_server.RECALL_TOOL_NAME`, is skipped (not failed) when the
> sibling module is unimportable.

### 5.2 `RecallToolDriftGuardTest` — TQ-1

```python
@unittest.skipUnless(_RECALL_AVAILABLE, "mcp_vault_server / recall tool not importable")
class RecallToolDriftGuardTest(unittest.TestCase):
    def test_mirrored_recall_tool_name_matches_source_of_truth(self):
        # TQ-1 (00 §8, 05 §3): model_routing mirrors RECALL_TOOL_NAME as a local constant to keep
        # the safety-floor module free of mcp_vault_server's transitive SDK probe. This guard
        # asserts the mirror has NOT drifted from the canonical value
        # (mcp_vault_server.py:113 == "vault_recall"). If the source renames the tool, this fails
        # loudly so the mirror is re-synced.
        self.assertEqual(mr.RECALL_TOOL_NAME, _mvs.RECALL_TOOL_NAME)
```

### 5.3 `RecallIntegrationTest` — SC-8, REQ-RECALL-02

```python
@unittest.skipUnless(_RECALL_AVAILABLE, "mcp_vault_server / recall tool not importable")
class RecallIntegrationTest(RoutingTestCase):
    def test_memory_backed_task_routes_to_tools_capable_model_then_harness_recalls(self):
        # SC-8 / REQ-RECALL-02 (PRD §3.7): end-to-end memory-backed path.
        #  (1) route() DECIDES: a task requiring the recall tool routes ONLY to a tools-capable
        #      model (REQ-DIM-03) — and route() performs NO invocation (decide-only, REQ-ROUTE-02).
        #  (2) the TEST HARNESS (not route()) then exercises the recall tool, proving the path
        #      end-to-end. The two steps are deliberately separate — that separation IS the test.
        task = make_task(mr.TaskType.REASON,
                         requires_tools=frozenset({mr.RECALL_TOOL_NAME}))
        dec = mr.route(task, memory.SensitivityTier.OPEN)

        # (1) the decision restricts to a tools-capable model (frontier-a/local-x have tools:true)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertIn(mr.RECALL_TOOL_NAME, dec.dimensions["requires_tools"])
        self.assertTrue(self._model_has_tools(dec.chosen_model))   # only tools-capable chosen

        # (2) the HARNESS exercises recall — route() never did. Drive the recall logic seam (or
        # memory.recall directly per §5.1's fallback). Retrieval happens OUTSIDE route().
        self.write_note("notes", "routing.md", body="which engine serves a request")
        hits = self._harness_recall("engine serves a request")
        self.assertTrue(any("routing.md" in (h.get("path") or "") for h in hits))

    def test_route_writes_no_recall_audit_op(self):
        # REQ-ROUTE-02: route() decides only — it writes a "route" record but NEVER a recall-op
        # record (it did not invoke recall). Asserts the decide-only boundary at the audit layer.
        task = make_task(requires_tools=frozenset({mr.RECALL_TOOL_NAME}))
        mr.route(task, memory.SensitivityTier.OPEN)
        self.assertEqual(len(read_audit_records("route")), 1)
        self.assertEqual(read_audit_records("recall"), [])  # route() invoked no recall

    def test_tools_constraint_excludes_non_tool_models(self):
        # REQ-DIM-03: when the only enabled model lacking tools would otherwise win, a recall task
        # never selects it. With local lacking tools, a secret recall task that cannot reach a
        # tools-capable local refuses rather than route to a non-tools model.
        self.write_policy(make_policy(local_tools=False))
        dec = mr.route(make_task(requires_tools=frozenset({mr.RECALL_TOOL_NAME})),
                       memory.SensitivityTier.SECRET)
        self.assertNotEqual(dec.outcome, mr.Outcome.ROUTED)  # no tools-capable local => refuse

    def _model_has_tools(self, model_id):
        return model_id in {"frontier-a", "frontier-b", "local-x"}  # per make_policy() defaults

    def _harness_recall(self, query):
        # The harness drives retrieval — NOT route(). Use memory.recall(query) directly: it is the
        # SDK-free, always-available memory-backed retrieval path (§5.1) and returns the note this
        # test just wrote under the temp vault. (mcp_vault_server.handle_recall is NOT used here —
        # it applies a defense-in-depth scope re-check, mcp_vault_server.py:407, that drops a
        # freshly-written knowledge/ note, so the assertion below would see zero hits. An
        # SDK-gated handle_recall variant, if ever needed, belongs in a separate test that builds
        # the note via the mcp_vault_server scope-recognized layout.) Returns a list of hit dicts.
        return memory.recall(query)

    def write_note(self, folder, filename, *, body):
        # Minimal note writer under the temp $PAIOS_REPO_ROOT vault so harness recall has content.
        # (If a richer note schema is needed, reuse test_memory.VaultTestCase helpers instead.)
        d = Path(self._repo) / "knowledge" / folder
        d.mkdir(parents=True, exist_ok=True)
        (d / filename).write_text(f"---\ntype: concept\n---\n{body}\n", encoding="utf-8")
```

> **Why this lane proves REQ-RECALL-02 without violating REQ-ROUTE-02.** `route()` only
> *decides* — it returns a decision constrained to tools-capable models and writes a `route`
> record; it never calls `handle_recall` / `memory.recall` (asserted by
> `test_route_writes_no_recall_audit_op`). The **harness** performs the recall in a separate
> step. That deliberate separation is the worked end-to-end example the PRD requires (SC-8). If
> the temp-vault note schema needs to be richer for recall to return hits, subclass
> `test_memory.VaultTestCase` for this class instead of the inline `write_note` (it provides the
> shipped `write_note`/`_note` helpers and the full `knowledge/` tree).

## 6. Coverage targets

- **Every success criterion SC-1..SC-13 has ≥ 1 asserting core-lane test** (SC-8 in the gated
  lane), per the Requirement Coverage table — and additionally REQ-PERF-01, REQ-ERR-01,
  REQ-RECALL-02, and the TQ-1 drift guard.
- **Every `Outcome` value is asserted** on a real `route()` return: `ROUTED` (§4.1/4.10/4.11),
  `REFUSED` (§4.2/4.4/4.7/4.9), `NEEDS_APPROVAL` (§4.3/4.11).
- **Every `GateOutcome` value is asserted**: `ALLOWED` (§4.10/4.11), `BLOCKED` (§4.2),
  `NEEDS_APPROVAL` (§4.3).
- **Every error code is exercised**: `RouteInputError` / `ROUTE_INPUT_INVALID` (§4.14),
  `PolicyConfigError` / `POLICY_CONFIG_INVALID` (§4.7). `RoutingError` is their base (`00` §7).
- **Every `REFUSAL_*` constant is asserted**: `REFUSAL_NO_ELIGIBLE_LOCAL` (§4.2),
  `REFUSAL_FALLBACK_EXHAUSTED` (§4.4), `REFUSAL_FAIL_CLOSED` (§4.9).
- **The tool-access dimension (REQ-DIM-03) is asserted in the CORE lane** (§4.15,
  `ToolAccessDimensionTest`) using a generic tool token — independent of recall availability.
  The recall-specific end-to-end path is additionally covered in the gated lane (§5.3).
- **The shipped default policy (REQ-CFG-01) is loaded and floor-checked** (§4.16,
  `ShippedDefaultPolicyTest`) — the only test that exercises the real `tools/routing_policy.json`
  rather than a synthetic `make_policy()` table.
- **Budget / latency / eval-history dimensions (REQ-DIM-01) are accepted-but-pass-through in v1**
  by design (`03` §5.2 `_apply_budget_hooks` is an explicit named no-op): there is intentionally
  **no behavioral test that varies a budget dimension and expects the chosen model to change**,
  because v1 routing does not branch on them. Their presence is still asserted structurally — the
  budget values and `eval_score` appear in the audit record's `dimensions` allow-list (§4.12,
  SC-13). When a future policy adds budget envelopes (REQ-MAINT-02), a behavioral test belongs
  here alongside that enforcement change.
- **The `00` §4 outcome→field-population invariant** is checked across §4.2/4.3/4.4/4.10/4.11
  (chosen_model/candidate_model/gate/refusal_reason populated per the table).
- **Audit completeness (SC-5)** is asserted on all three outcome paths (§4.5), plus coexistence
  with the upstream `recall` op in one file.
- **Both the call-shape-raises and tier-value-records halves** of the tech-spec §3.11 predicate
  are paired (§4.14 vs. §4.9).
- **Core lane green with no optional dep**: every §4 class runs with only the Python stdlib +
  `memory.py`; the §5 classes are reported **skipped, not failed** when the recall tool is
  unimportable.

## 7. Test file location conventions

Flat `tools/` directory, no packages, file named `test_model_routing.py` (matches the
`test_*.py` discover pattern — `tools/test_memory.py`, `tools/test_semantic.py`,
`tools/test_mcp_vault_server.py`). `import memory` / `import model_routing` resolve via the
`sys.path.insert(0, str(Path(__file__).resolve().parent))` shim at the top of the file (§1.1),
so the suite runs both under `python3 -m unittest discover -s tools -p 'test_*.py'` and as a
direct `python3 tools/test_model_routing.py`. The file ends with
`if __name__ == "__main__": unittest.main()`. No `forge.config.json` `testCommand` change is
needed (`01` §6); the `DiscoverNameGuardTest` (§2.1) self-certifies the filename.

## Dependencies

- `00-core-definitions.md` — the types (`RouteTask`, `RoutingDecision`, `RouteAuditRecord`),
  enums (`TaskType`, `Outcome`, `GateOutcome`), the reused `SensitivityTier`, the error model
  (`RoutingError`/`RouteInputError`/`PolicyConfigError` + `.code`), and the constants
  (`RECALL_TOOL_NAME`, `POLICY_ENV_VAR`, `REFUSAL_NO_ELIGIBLE_LOCAL`,
  `REFUSAL_FALLBACK_EXHAUSTED`, `REFUSAL_FAIL_CLOSED`) this suite imports and asserts.
- `01-architecture-layout.md` — the public export surface (§4 imports) and the unchanged
  `forge.config.json` `testCommand` (§7).
- `02-policy-config.md` — the policy loader/validator and the **cache-reset seam**
  (`_reset_policy_cache`, §3.2) the SC-6/SC-7 tests require; the schema `make_policy()` mirrors.
  **Must be implemented for the policy-edit, config-validation, and per-call-backstop tests.**
- `03-routing-engine.md` — candidate selection, the deterministic total order (SC-9), and the
  approval / fallback re-call semantics (§4.3/4.4). **Must be implemented for those tests.**
- `04-egress-gate.md` — the egress floor + fail-closed tier resolution exercised by
  §4.2/4.9/4.10/4.11. **Must be implemented for the gate tests.**
- `05-audit-and-integration.md` — the `_audit_route` writer (the `op:"route"` line this suite
  reads back, §4.5/4.12), the `dimensions` projection (SC-13), and the `RECALL_TOOL_NAME` drift
  guard (TQ-1, §5.2). **Must be implemented for the audit and integration tests.**
- Upstream shipped, **unchanged**: `memory.SensitivityTier` (`memory.py:56`), `memory._audit`
  (`memory.py:1608`, signature `_audit(op, query, hits, scope)`), `memory._audit_path`
  (`memory.py:542`), `memory.INDEX_SCOPE_DEFAULT` (`memory.py:118`), and (for richer recall
  fixtures) `test_memory.VaultTestCase`.
- `mcp_vault_server.RECALL_TOOL_NAME` (`mcp_vault_server.py:113`, value `"vault_recall"`) and
  the recall logic seam — **optional**, gated by `@skipUnless(_RECALL_AVAILABLE)`; the core lane
  does not require them.
- Pattern reference: `tools/test_mcp_vault_server.py` (two-lane `skipUnless` + isolated fixture)
  and `tools/test_memory.py` (the `PAIOS_REPO_ROOT` temp-vault discipline).

## Verification

A correct implementation of this suite must satisfy:

- [ ] **Core lane green with no optional dep** — `python3 -m unittest discover -s tools -p
      'test_*.py'` passes; the `RecallIntegrationTest` / `RecallToolDriftGuardTest` classes are
      reported **skipped, not failed** when the recall tool is unimportable.
- [ ] **Gated lane green when available** — with `mcp_vault_server` + the recall seam importable,
      the §5 classes run and pass.
- [ ] **Every SC maps to a named passing test:** SC-1→`PublicApiTest`, SC-2→`SecretFloorTest`,
      SC-3→`SensitiveApprovalTest`, SC-4→`FallbackBoundaryTest`,
      SC-5→`AuditCompletenessTest`+`AuditCoexistenceTest`, SC-6→`PolicyEditabilityTest`,
      SC-7→`ConfigValidationTest`, SC-8→`RecallIntegrationTest`, SC-9→`DeterminismTest`,
      SC-10→`FailClosedTierTest`, SC-11→`OpenFrontierTest`, SC-12→`SensitiveTrustedLocalTest`,
      SC-13→`SecretNoContentTest`.
- [ ] **REQ-PERF-01** — `PerformanceTest` proves no socket on the decision path AND a bulk-loop
      mean under 5 ms (audit excluded); no provider SDK in `sys.modules` from importing the router.
- [ ] **REQ-ERR-01 vs. REQ-GATE-05 boundary** — `InputValidationTest` proves a broken call
      raises `RouteInputError` and writes **no** record; `FailClosedTierTest` proves a bad tier
      fails closed and writes **exactly one** record.
- [ ] **TQ-1** — `RecallToolDriftGuardTest` proves `mr.RECALL_TOOL_NAME ==
      mcp_vault_server.RECALL_TOOL_NAME`.
- [ ] **Audit isolation works** — each test reads a fresh temp `audit.log` via
      `$PAIOS_REPO_ROOT`; `read_audit_records("route")` returns exactly one element per routed/
      refused/needs-approval call; a `recall` line and a `route` line coexist and both parse.
- [ ] **Policy isolation works** — `$PAIOS_ROUTING_POLICY` + `_reset_policy_cache()` let a single
      test process load distinct tables (the SC-6 edit is observed, SC-7's invalid load raises).
- [ ] **No third-party test deps** — only stdlib `unittest` (+ the guarded `import
      mcp_vault_server`); never pytest / `mock`.
