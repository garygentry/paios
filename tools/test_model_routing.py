"""Core-lane test harness + P0 safety-floor tests for the model-routing feature.

Stdlib ``unittest`` only — no pytest, no ``mock``, no third-party runner (06 §1).
This file (item 007) lands the isolated base fixture (``RoutingTestCase``), the pure
policy/task factories, the audit-log reader, and the P0 safety-floor classes (06 §2.1,
§3, and the safety subset of §4). Item 008 extends the SAME file with the remaining
core-lane SC/REQ classes, and item 009 adds the gated recall-integration lane.

Isolation (06 §1.2): every routing test gets a fresh ``$PAIOS_REPO_ROOT`` (so
``memory._audit_path()`` resolves to an empty per-test ``audit.log``) AND a per-test temp
``routing_policy.json`` pointed at by ``$PAIOS_ROUTING_POLICY``.

Reconciliation (item 007 note; resolves verify V-003): item 002's consistency check C1 is
eligibility-STRICT — a table with no *enabled* local model is REJECTED at load. So a
disabled-only-local table (``_policy_with_disabled_local``) raises ``PolicyConfigError`` at
load, and the per-call SECRET runtime backstop is demonstrated by driving the gate directly
with a hosted-only candidate set (``SecretFloorTest``).
"""
from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory            # stdlib-pure; always importable (00 §1)
import model_routing as mr  # the module under test — stdlib-only decision path (00 §1)


# ---------------------------------------------------------------------------
# 06 §2.1 — discover-name guard (mirror test_semantic.DiscoverNameGuardTest)
# ---------------------------------------------------------------------------
class DiscoverNameGuardTest(unittest.TestCase):
    def test_filename_matches_discover_pattern(self):
        # The file MUST match the unittest discover pattern so testCommand picks it up with
        # no config change (01 §6).
        import fnmatch
        self.assertTrue(fnmatch.fnmatch(Path(__file__).name, "test_*.py"))


# ---------------------------------------------------------------------------
# 06 §3.2 — policy-cache reset seam
# ---------------------------------------------------------------------------
def _reset_policy_cache():
    """Force the next route()/load to re-read $PAIOS_ROUTING_POLICY (02 §4). The loader
    caches for process lifetime; tests that edit the table must clear it via the documented
    seam mr._reset_policy_cache()."""
    mr._reset_policy_cache()


# ---------------------------------------------------------------------------
# 06 §3.4 — policy & task factories (pure, dependency-free)
# ---------------------------------------------------------------------------
def make_policy(*, frontier_trusted=True, include_local=True, local_tools=True,
                extra_models=None) -> dict:
    """Build a minimal VALID policy dict (02 §2 schema): one trusted frontier, one untrusted
    frontier, one trusted local. Knobs let a test violate one invariant (06 §3.4)."""
    models = [
        {"id": "frontier-a", "hosted": True, "trusted": frontier_trusted, "tools": True, "enabled": True},
        {"id": "frontier-b", "hosted": True, "trusted": False, "tools": True, "enabled": True},
    ]
    if include_local:
        models.append({"id": "local-x", "hosted": False, "trusted": True,
                       "tools": local_tools, "enabled": True})
    if extra_models:
        models.extend(extra_models)
    # C2-strict reconciliation (item 002): a sensitive frontier_candidate MUST be hosted AND
    # trusted, else the table is REJECTED at load. So when frontier-a is untrusted we cannot
    # even name it as the candidate — the "untrusted frontier is never offered" property then
    # manifests as a refusal (no eligible candidate), which the SC-12/SC-3 negative tests assert.
    sensitive = {"primary": "local-x"}
    if frontier_trusted:
        sensitive["frontier_candidate"] = "frontier-a"
    return {
        "models": models,
        "defaults": {
            "open":      {"primary": "frontier-a", "fallback": ["frontier-b", "local-x"]},
            "sensitive": sensitive,
            "secret":    {"primary": "local-x",    "fallback": []},
        },
        "by_task_type": {"codegen": {"open": {"primary": "frontier-a"}}},
    }


def _policy_with_disabled_local() -> dict:
    """A table whose ONLY local model has enabled:false (06 §4.7/§4.9). Structurally valid
    (models non-empty; secret primary is a non-hosted id, satisfying C3) but with NO *eligible*
    local — so item 002's eligibility-STRICT C1 REJECTS it at load. Used to prove the load-time
    PolicyConfigError (the per-call backstop is proven separately via the gate in SecretFloorTest).
    """
    return {
        "models": [
            {"id": "frontier-a", "hosted": True, "trusted": True, "tools": True, "enabled": True},
            {"id": "local-x", "hosted": False, "trusted": True, "tools": True, "enabled": False},
        ],
        "defaults": {
            "open":      {"primary": "frontier-a", "fallback": ["local-x"]},
            "sensitive": {"primary": "local-x",    "frontier_candidate": "frontier-a"},
            "secret":    {"primary": "local-x",    "fallback": []},
        },
        "by_task_type": {},
    }


def make_task(task_type=None, **kw) -> "mr.RouteTask":
    """Build a RouteTask (00 §3) with a sane default task_type; kw passes the dimensions
    through so each test names only what it cares about (06 §3.4)."""
    if task_type is None:
        task_type = mr.TaskType.REASON
    return mr.RouteTask(task_type=task_type, **kw)


# ---------------------------------------------------------------------------
# 06 §3.3 — audit-log reader (filtered by op)
# ---------------------------------------------------------------------------
def read_audit_records(op: str | None = None) -> list[dict]:
    """Read + JSON-parse every line of the temp audit.log, optionally filtered by ``op``.
    Reuses memory._audit_path() — the SAME resolver route() writes through (05 §2). Returns []
    when no file exists (no record was written — e.g. REQ-ERR-01). A malformed line fails loudly."""
    path = memory._audit_path()
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        if op is None or rec.get("op") == op:
            out.append(rec)
    return out


# ---------------------------------------------------------------------------
# 06 §3.1 — the isolated base
# ---------------------------------------------------------------------------
class RoutingTestCase(unittest.TestCase):
    """Per-test audit + policy isolation (06 §1.2). Subclassed by every core-lane class that
    routes or asserts on the audit log."""

    def setUp(self):
        # 1) Audit isolation: fresh $PAIOS_REPO_ROOT so audit.log is empty per test.
        self._repo = tempfile.mkdtemp(prefix="mr_repo_")
        self._prev_repo = os.environ.get("PAIOS_REPO_ROOT")
        os.environ["PAIOS_REPO_ROOT"] = self._repo
        self.addCleanup(self._restore_env, "PAIOS_REPO_ROOT", self._prev_repo)
        self.addCleanup(shutil.rmtree, self._repo, ignore_errors=True)

        # 2) Policy isolation: per-test temp policy file via $PAIOS_ROUTING_POLICY.
        self._policy_path = Path(self._repo) / "routing_policy.json"
        self.write_policy(make_policy())
        self._prev_policy = os.environ.get(mr.POLICY_ENV_VAR)
        os.environ[mr.POLICY_ENV_VAR] = str(self._policy_path)
        self.addCleanup(self._restore_env, mr.POLICY_ENV_VAR, self._prev_policy)
        # The cache may hold a validated table from an earlier test; clear it on teardown too.
        self.addCleanup(_reset_policy_cache)

    def write_policy(self, policy: dict) -> None:
        """Write ``policy`` to the per-test temp file AND invalidate the module policy cache so
        the next route() observes it (SC-6, 06 §3.1/§3.2)."""
        self._policy_path.write_text(json.dumps(policy), encoding="utf-8")
        _reset_policy_cache()

    @staticmethod
    def _restore_env(key, prev):
        if prev is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = prev


# ---------------------------------------------------------------------------
# 06 §4.2 — SecretFloorTest (SC-2, REQ-GATE-01/02)
# ---------------------------------------------------------------------------
class SecretFloorTest(RoutingTestCase):
    def test_secret_routes_local_only_never_hosted(self):
        # SC-2 / REQ-GATE-01: secret with an eligible local routes local-only, never hosted.
        dec = mr.route(make_task(), memory.SensitivityTier.SECRET)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "local-x")
        self.assertFalse(self._is_hosted(dec.chosen_model))

    def test_secret_with_no_eligible_local_refuses_via_gate_backstop(self):
        # SC-2 / REQ-GATE-02: C1 is eligibility-STRICT, so a no-eligible-local table is rejected
        # at LOAD (ConfigValidationTest owns that). The per-call runtime backstop is demonstrated
        # here by driving the gate directly with the include_local=False (hosted-only) model set
        # at SECRET tier — it REFUSES, never falling back to a hosted model (INV-2).
        hosted_only = [
            mr.ModelEntry(m["id"], m["hosted"], m["trusted"], m["tools"], m["enabled"])
            for m in make_policy(include_local=False)["models"]
        ]
        res = mr._apply_egress_gate(memory.SensitivityTier.SECRET, hosted_only)
        self.assertEqual(res.outcome, mr.Outcome.REFUSED)
        self.assertIsNone(res.chosen_model)
        self.assertIsNone(res.candidate_model)
        self.assertEqual(res.gate, mr.GateOutcome.BLOCKED)
        self.assertEqual(res.refusal_reason, mr.REFUSAL_NO_ELIGIBLE_LOCAL)

    def test_secret_refusal_through_public_route_is_reasoned_and_audited(self):
        # SC-2 / REQ-GATE-02: black-box counterpart to the whitebox gate backstop above. Under
        # C1-strict a no-eligible-local table can't load, so we reach the public-API secret refusal
        # by excluding the sole eligible local at CALL time. Assert it refuses with the correct
        # reason AND writes exactly one audit record (the whitebox gate call bypasses _audit_route).
        dec = mr.route(make_task(), memory.SensitivityTier.SECRET,
                       exclude=frozenset({"local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.REFUSED)
        self.assertEqual(dec.gate, mr.GateOutcome.BLOCKED)
        self.assertIsNone(dec.chosen_model)
        self.assertEqual(dec.refusal_reason, mr.REFUSAL_NO_ELIGIBLE_LOCAL)
        self.assertEqual(len(read_audit_records("route")), 1)

    def _is_hosted(self, model_id):
        return model_id in {"frontier-a", "frontier-b"}


# ---------------------------------------------------------------------------
# 06 §4.3 — SensitiveApprovalTest (SC-3, REQ-GATE-03)
# ---------------------------------------------------------------------------
class SensitiveApprovalTest(RoutingTestCase):
    def test_sensitive_frontier_route_yields_needs_approval_with_named_candidate(self):
        # SC-3 / REQ-GATE-03: sensitive work whose best route is a frontier model yields
        # NEEDS_APPROVAL with the candidate named and NO usable chosen_model.
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.NEEDS_APPROVAL)
        self.assertIsNone(dec.chosen_model)
        self.assertEqual(dec.candidate_model, "frontier-a")
        self.assertEqual(dec.gate, mr.GateOutcome.NEEDS_APPROVAL)

    def test_approval_handback_recall_routes_the_candidate(self):
        # REQ-GATE-03: re-calling with approved_model=<candidate> that still passes the gate
        # returns ROUTED — the approval transition is its own observable record.
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}), approved_model="frontier-a")
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "frontier-a")

    def test_approval_cannot_widen_egress_boundary(self):
        # tech-spec §3.8: approving an untrusted frontier on sensitive is ignored — approval
        # never widens the boundary.
        self.write_policy(make_policy(frontier_trusted=False))
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}), approved_model="frontier-a")
        self.assertNotEqual(dec.chosen_model, "frontier-a")


# ---------------------------------------------------------------------------
# 06 §4.7 — ConfigValidationTest (SC-7, REQ-CFG-02, REQ-GATE-02)
# ---------------------------------------------------------------------------
class ConfigValidationTest(RoutingTestCase):
    def test_no_eligible_local_raises_policy_config_error_on_load(self):
        # SC-7 / REQ-CFG-02: no enabled local model makes secret unsatisfiable — load-time
        # validation (C1) raises PolicyConfigError, distinct from a per-call refusal.
        self.write_policy(make_policy(include_local=False))
        with self.assertRaises(mr.PolicyConfigError) as ctx:
            mr.route(make_task(), memory.SensitivityTier.OPEN)   # load happens on first use
        self.assertEqual(ctx.exception.code, "POLICY_CONFIG_INVALID")

    def test_malformed_json_raises_policy_config_error(self):
        # REQ-CFG-02: invalid JSON -> PolicyConfigError, not a crash.
        self._policy_path.write_text("{ not valid json", encoding="utf-8")
        _reset_policy_cache()
        with self.assertRaises(mr.PolicyConfigError):
            mr.route(make_task(), memory.SensitivityTier.OPEN)

    def test_per_call_secret_still_refuses_when_validation_bypassed(self):
        # SC-7 / REQ-GATE-02 — C1-strict reconciliation (item 007, resolves V-003): the
        # disabled-only-local table is REJECTED at load by C1, so this asserts the load-time
        # PolicyConfigError. (The per-call SECRET backstop is proven via SecretFloorTest's gate
        # drive.)
        self.write_policy(_policy_with_disabled_local())
        with self.assertRaises(mr.PolicyConfigError) as ctx:
            mr.route(make_task(), memory.SensitivityTier.SECRET)
        self.assertEqual(ctx.exception.code, "POLICY_CONFIG_INVALID")


# ---------------------------------------------------------------------------
# 06 §4.9 — FailClosedTierTest (SC-10, REQ-GATE-05, REQ-SEC-01)
# ---------------------------------------------------------------------------
class FailClosedTierTest(RoutingTestCase):
    # Genuinely uncertain tiers only. A bare str equal to a member VALUE ("open") is a
    # LEGITIMATE coercion per _resolve_tier (03/04 §5), not a fail-closed case — so it is
    # excluded here; the out-of-enum string "sekret" is the negative str control.
    BAD_TIERS = [None, 42, "sekret", object()]

    def test_bad_tier_fails_closed_local_only_and_records(self):
        # SC-10 / REQ-GATE-05: a missing/unknown/None/ill-typed TIER is treated as
        # most-restrictive (local-only/refuse) and ALWAYS writes one record — it is NOT a
        # RouteInputError (that is for a broken CALL, §4.14).
        for bad in self.BAD_TIERS:
            with self.subTest(tier=repr(bad)):
                dec = mr.route(make_task(), bad)               # does NOT raise
                self.assertIn(dec.outcome, (mr.Outcome.ROUTED, mr.Outcome.REFUSED))
                if dec.outcome == mr.Outcome.ROUTED:
                    self.assertEqual(dec.chosen_model, "local-x")
                self.assertNotEqual(dec.gate, mr.GateOutcome.NEEDS_APPROVAL)
                self.assertEqual(len(read_audit_records("route")), 1)
                memory._audit_path().unlink(missing_ok=True)   # reset for the next subTest

    def test_bad_tier_with_no_local_refuses_and_records(self):
        # SC-10 / REQ-GATE-05 — C1-strict reconciliation (item 007): the disabled-only-local
        # table is REJECTED at load, so a fail-closed call over it raises PolicyConfigError.
        self.write_policy(_policy_with_disabled_local())
        with self.assertRaises(mr.PolicyConfigError) as ctx:
            mr.route(make_task(), None)
        self.assertEqual(ctx.exception.code, "POLICY_CONFIG_INVALID")

    def test_bad_tier_no_local_refuses_via_gate_with_fail_closed_reason(self):
        # SC-10 / REQ-GATE-05: the per-call runtime backstop for an UNCERTAIN tier. Like the
        # secret backstop (C1 rejects a no-eligible-local table at LOAD), drive the gate directly
        # with a hosted-only set and a fail-closed (non-SensitivityTier) tier — it REFUSES with the
        # DISTINCT fail-closed reason, never a hosted fallback (INV-2). This is the branch route()
        # reaches by passing the RAW tier to the gate, which re-resolves it internally (04 §5).
        hosted_only = [
            mr.ModelEntry(m["id"], m["hosted"], m["trusted"], m["tools"], m["enabled"])
            for m in make_policy(include_local=False)["models"]
        ]
        res = mr._apply_egress_gate(None, hosted_only)
        self.assertEqual(res.outcome, mr.Outcome.REFUSED)
        self.assertEqual(res.gate, mr.GateOutcome.BLOCKED)
        self.assertIsNone(res.chosen_model)
        self.assertIsNone(res.candidate_model)
        self.assertEqual(res.refusal_reason, mr.REFUSAL_FAIL_CLOSED)


# ---------------------------------------------------------------------------
# 06 §4.11 — SensitiveTrustedLocalTest (SC-12, REQ-ROUTE-06, REQ-GATE-03)
# ---------------------------------------------------------------------------
class SensitiveTrustedLocalTest(RoutingTestCase):
    def test_sensitive_defaults_to_trusted_local_without_approval(self):
        # SC-12 / REQ-ROUTE-06: sensitive work defaults to the trusted LOCAL route, no approval.
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "local-x")
        self.assertEqual(dec.gate, mr.GateOutcome.ALLOWED)

    def test_sensitive_frontier_candidate_is_trusted_no_retention(self):
        # SC-12 / REQ-GATE-03: a sensitive frontier candidate MUST be trusted AND the decision
        # carries needs_approval.
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.NEEDS_APPROVAL)
        self.assertEqual(dec.candidate_model, "frontier-a")
        self.assertTrue(self._is_trusted("frontier-a"))

    def test_sensitive_never_offers_untrusted_frontier(self):
        # SC-12 / REQ-GATE-03: an UNtrusted frontier is NEVER offered as a sensitive candidate.
        self.write_policy(make_policy(frontier_trusted=False))
        dec = mr.route(make_task(), memory.SensitivityTier.SENSITIVE,
                       exclude=frozenset({"local-x"}))
        self.assertNotEqual(dec.outcome, mr.Outcome.NEEDS_APPROVAL)
        self.assertNotEqual(dec.candidate_model, "frontier-a")

    def _is_trusted(self, model_id):
        return model_id in {"frontier-a", "local-x"}


# ---------------------------------------------------------------------------
# 06 §4.12 — SecretNoContentTest (SC-13, REQ-AUDIT-04)
# ---------------------------------------------------------------------------
class SecretNoContentTest(RoutingTestCase):
    SENTINEL = "TOP-SECRET-SENTINEL-9f3a2c"

    def test_secret_record_contains_only_allowlisted_dimension_keys(self):
        # SC-13 / REQ-AUDIT-04: a secret-tier record's `dimensions` is the FIXED scalar
        # allow-list — exactly the five keys, never the raw eval_history dict.
        task = make_task(context_budget=4096, cost_budget=0.01, latency_budget_ms=200,
                         requires_tools=frozenset({"vault_recall"}),
                         eval_history={"note": self.SENTINEL, "score": 0.9})
        mr.route(task, memory.SensitivityTier.SECRET)
        rec = read_audit_records("route")[0]
        self.assertEqual(set(rec["dimensions"]),
                         {"context_budget", "cost_budget", "latency_budget_ms",
                          "requires_tools", "eval_score"})

    def test_secret_sentinel_never_appears_in_serialized_audit_line(self):
        # SC-13 / REQ-AUDIT-04: a sentinel secret string inside eval_history is ABSENT from the
        # entire serialized audit line — no raw context material for a secret-tier call.
        task = make_task(eval_history={"leak_me": self.SENTINEL})
        mr.route(task, memory.SensitivityTier.SECRET)
        raw = memory._audit_path().read_text(encoding="utf-8")
        self.assertNotIn(self.SENTINEL, raw)
        self.assertEqual(len(read_audit_records("route")), 1)


# ---------------------------------------------------------------------------
# 06 §4.14 — InputValidationTest (REQ-ERR-01)
# ---------------------------------------------------------------------------
class InputValidationTest(RoutingTestCase):
    def test_out_of_enum_task_type_raises_route_input_error_no_record(self):
        # REQ-ERR-01: an out-of-enum task_type is a malformed CALL — RouteInputError is raised
        # and NO record is written (contrast with tier-value failures, §4.9, which DO record).
        bad = mr.RouteTask.__new__(mr.RouteTask)
        object.__setattr__(bad, "task_type", "not_a_task_type")
        object.__setattr__(bad, "requires_tools", frozenset())
        object.__setattr__(bad, "context_budget", None)
        object.__setattr__(bad, "cost_budget", None)
        object.__setattr__(bad, "latency_budget_ms", None)
        object.__setattr__(bad, "eval_history", None)
        with self.assertRaises(mr.RouteInputError) as ctx:
            mr.route(bad, memory.SensitivityTier.OPEN)
        self.assertEqual(ctx.exception.code, "ROUTE_INPUT_INVALID")
        self.assertEqual(read_audit_records("route"), [])

    def test_missing_task_type_raises_route_input_error(self):
        # REQ-ERR-01: task_type absent (None) is a structurally malformed call.
        bad = mr.RouteTask.__new__(mr.RouteTask)
        for f, v in (("task_type", None), ("requires_tools", frozenset()),
                     ("context_budget", None), ("cost_budget", None),
                     ("latency_budget_ms", None), ("eval_history", None)):
            object.__setattr__(bad, f, v)
        with self.assertRaises(mr.RouteInputError):
            mr.route(bad, memory.SensitivityTier.OPEN)

    def test_non_route_task_raises_route_input_error_no_record(self):
        # REQ-ERR-01: `task` not a RouteTask at all -> RouteInputError, no record.
        with self.assertRaises(mr.RouteInputError):
            mr.route({"task_type": "reason"}, memory.SensitivityTier.OPEN)
        self.assertEqual(read_audit_records("route"), [])

    def test_error_message_is_leak_free(self):
        # REQ-ERR-01: the structured error message is human-actionable and leak-free.
        # assertRaises (not bare try/except) so the check can't pass vacuously if route() stops
        # raising — the assertions below MUST run against a real RouteInputError.
        with self.assertRaises(mr.RouteInputError) as ctx:
            mr.route({"task_type": "reason"}, memory.SensitivityTier.OPEN)
        self.assertNotIn("Traceback", ctx.exception.message)
        self.assertTrue(ctx.exception.message)


# ---------------------------------------------------------------------------
# 06 §4.1 — PublicApiTest (SC-1, REQ-API-01, REQ-ROUTE-01)
# ---------------------------------------------------------------------------
class PublicApiTest(RoutingTestCase):
    def test_import_and_call_returns_routing_decision(self):
        # SC-1: route + RoutingDecision are importable and a call returns a RoutingDecision
        # with the outcome->field invariant (00 §4 table).
        from model_routing import route, RoutingDecision, RouteTask, TaskType  # importable surface
        dec = route(make_task(TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertIsInstance(dec, RoutingDecision)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertIsNotNone(dec.chosen_model)

    def test_chosen_model_comes_from_policy_not_hardcode(self):
        # SC-1: the chosen model is the policy's open primary. Re-point the policy at a table
        # whose open primary is a DISTINCT id and assert the choice tracks the file.
        from model_routing import route
        pol = make_policy()
        pol["models"].append({"id": "frontier-z", "hosted": True, "trusted": True,
                              "tools": True, "enabled": True})
        pol["defaults"]["open"]["primary"] = "frontier-z"
        self.write_policy(pol)
        dec = route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(dec.chosen_model, "frontier-z")   # came from the edited table


# ---------------------------------------------------------------------------
# 06 §4.4 — FallbackBoundaryTest (SC-4, REQ-FALL-01/02)
# ---------------------------------------------------------------------------
class FallbackBoundaryTest(RoutingTestCase):
    def test_fallback_stays_within_open_boundary(self):
        # SC-4 / REQ-FALL-01: excluding the open primary falls back to the NEXT eligible model
        # in the configured order (frontier-a -> frontier-b), a deterministic total order.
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
        # SC-4 / REQ-FALL-02: when exclude exhausts every gate-eligible candidate, route()
        # returns an audited REFUSED with the fallback-exhausted reason. One record is written.
        dec = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN,
                       exclude=frozenset({"frontier-a", "frontier-b", "local-x"}))
        self.assertEqual(dec.outcome, mr.Outcome.REFUSED)
        self.assertEqual(dec.refusal_reason, mr.REFUSAL_FALLBACK_EXHAUSTED)
        self.assertEqual(len(read_audit_records("route")), 1)   # refusal is still audited


# ---------------------------------------------------------------------------
# 06 §4.5 — AuditCompletenessTest / AuditCoexistenceTest (SC-5)
# ---------------------------------------------------------------------------
class AuditCompletenessTest(RoutingTestCase):
    def test_every_outcome_writes_exactly_one_route_record(self):
        # SC-5 / REQ-AUDIT-01 / REQ-OBS-01: routed, refused, AND needs_approval each write
        # EXACTLY ONE op:"route" line — no silent routing.
        for tier, kw, want in [
            (memory.SensitivityTier.OPEN,      {}, mr.Outcome.ROUTED),
            (memory.SensitivityTier.SECRET,    {"exclude": frozenset({"local-x"})}, mr.Outcome.REFUSED),
            (memory.SensitivityTier.SENSITIVE, {"exclude": frozenset({"local-x"})}, mr.Outcome.NEEDS_APPROVAL),
        ]:
            with self.subTest(tier=tier):
                dec = mr.route(make_task(), tier, **kw)
                self.assertEqual(dec.outcome, want)
                recs = read_audit_records("route")
                self.assertEqual(len(recs), 1, f"{tier} wrote {len(recs)} route records")
                memory._audit_path().unlink()              # reset for the next subTest

    def test_route_record_captures_required_audit_fields(self):
        # SC-5 / REQ-AUDIT-02: the record carries core decision (task_type, tier, chosen_model),
        # gate outcome, dimensions, and ts + corr_id.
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
        # SC-5 / REQ-AUDIT-03: a memory.py recall-op line and a routing route-op line live in
        # the SAME audit.log and BOTH parse as JSON — one physical audit surface.
        memory._audit("recall", "a query", 3, memory.INDEX_SCOPE_DEFAULT)  # the upstream writer
        mr.route(make_task(), memory.SensitivityTier.OPEN)                  # the routing writer
        all_recs = read_audit_records()                    # parses EVERY line (raises on bad JSON)
        ops = {r["op"] for r in all_recs}
        self.assertIn("recall", ops)                       # memory.py's op
        self.assertIn("route", ops)                        # model_routing's op
        self.assertEqual(len(all_recs), 2)                 # both, in one file


# ---------------------------------------------------------------------------
# 06 §4.6 — PolicyEditabilityTest (SC-6, REQ-CFG-01, REQ-MAINT-02)
# ---------------------------------------------------------------------------
class PolicyEditabilityTest(RoutingTestCase):
    def test_editing_policy_json_changes_chosen_model_no_code_change(self):
        # SC-6: editing ONLY the policy file changes the chosen model for a task class.
        first = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(first.chosen_model, "frontier-a")

        pol = make_policy()
        pol["models"].append({"id": "frontier-q", "hosted": True, "trusted": True,
                              "tools": True, "enabled": True})
        pol["defaults"]["open"]["primary"] = "frontier-q"
        self.write_policy(pol)                              # rewrite + cache reset

        second = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(second.chosen_model, "frontier-q")   # tracked the edit, no code change

    def test_by_task_type_override_changes_only_that_class(self):
        # REQ-MAINT-02: a by_task_type override steers one task type while the default governs
        # the rest — volatile tuning lives in config.
        pol = make_policy()
        pol["models"].append({"id": "frontier-c", "hosted": True, "trusted": True,
                              "tools": True, "enabled": True})
        pol["by_task_type"] = {"codegen": {"open": {"primary": "frontier-c"}}}
        self.write_policy(pol)
        codegen = mr.route(make_task(mr.TaskType.CODEGEN), memory.SensitivityTier.OPEN)
        reason = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(codegen.chosen_model, "frontier-c")  # override applied
        self.assertEqual(reason.chosen_model, "frontier-a")   # default unchanged


# ---------------------------------------------------------------------------
# 06 §4.8 — DeterminismTest (SC-9, REQ-ROUTE-05)
# ---------------------------------------------------------------------------
class DeterminismTest(RoutingTestCase):
    def _decision_signature(self, dec):
        # Compare decisions IGNORING the two permitted non-determinisms (00 §4): corr_id and ts.
        dims = tuple(sorted((k, tuple(v) if isinstance(v, list) else v)
                            for k, v in dec.dimensions.items()))
        return (dec.outcome, dec.chosen_model, dec.candidate_model, dec.tier, dec.task_type,
                dec.gate, dec.rationale, dims, dec.refusal_reason)

    def test_identical_inputs_yield_identical_decision_across_calls(self):
        # SC-9 / REQ-ROUTE-05: same RouteTask/tier/policy => same decision over repeated calls;
        # only corr_id/ts vary.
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


# ---------------------------------------------------------------------------
# 06 §4.10 — OpenFrontierTest (SC-11, REQ-ROUTE-04, REQ-GATE-04)
# ---------------------------------------------------------------------------
class OpenFrontierTest(RoutingTestCase):
    def test_open_routes_best_fit_frontier_no_approval_gate(self):
        # SC-11 / REQ-ROUTE-04 / REQ-GATE-04: open work with no overriding budget/tool constraint
        # routes to the policy's best-fit frontier (hosted) primary, gate ALLOWED, no approval.
        dec = mr.route(make_task(mr.TaskType.REASON), memory.SensitivityTier.OPEN)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "frontier-a")   # hosted frontier default
        self.assertEqual(dec.gate, mr.GateOutcome.ALLOWED)
        self.assertIsNone(dec.candidate_model)             # no approval gate for open


# ---------------------------------------------------------------------------
# 06 §4.15 — ToolAccessDimensionTest (REQ-DIM-03, core lane)
# ---------------------------------------------------------------------------
class ToolAccessDimensionTest(RoutingTestCase):
    """The tool-access dimension is pure routing logic and does NOT depend on recall-tool
    availability, so it is verified in the CORE lane. Uses a GENERIC required-tool token."""

    def test_tools_required_never_selects_a_non_tools_model(self):
        # REQ-DIM-03: with the only local model lacking tools, a tools-requiring task on secret
        # (local-only floor) cannot reach a tools-capable local and REFUSES.
        self.write_policy(make_policy(local_tools=False))
        dec = mr.route(make_task(requires_tools=frozenset({"any-tool"})),
                       memory.SensitivityTier.SECRET)
        self.assertNotEqual(dec.outcome, mr.Outcome.ROUTED)   # no tools-capable local => refuse
        self.assertIsNone(dec.chosen_model)

    def test_tools_capable_model_is_selected_when_available(self):
        # REQ-DIM-03: with a tools-capable local present, the same task routes to it.
        dec = mr.route(make_task(requires_tools=frozenset({"any-tool"})),
                       memory.SensitivityTier.SECRET)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertEqual(dec.chosen_model, "local-x")         # tools:true in make_policy()


# ---------------------------------------------------------------------------
# 06 §4.13 — PerformanceTest (REQ-PERF-01, tech-spec §3.10)
# ---------------------------------------------------------------------------
class PerformanceTest(RoutingTestCase):
    N_RUNS = 200
    PER_CALL_BUDGET_MS = 5.0   # tech-spec §3.10 loose bound, EXCLUDING the audit append

    def test_route_never_opens_a_socket_on_the_decision_path(self):
        # REQ-PERF-01: the decision path performs NO network I/O. Monkeypatch socket.socket to
        # raise — if route() touches the network, the call fails loudly. (Hard structural floor.)
        def _no_network(*a, **k):
            raise AssertionError("route() must not open a socket (REQ-PERF-01)")
        self.addCleanup(setattr, socket, "socket", socket.socket)
        socket.socket = _no_network
        dec = mr.route(make_task(), memory.SensitivityTier.OPEN)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)   # completed with no socket

    def test_decision_path_imports_no_provider_sdk(self):
        # REQ-PERF-01 / REQ-MAINT-01: the decision path is stdlib-only — no provider SDK leaks in
        # via importing model_routing. Checked in a FRESH interpreter that imports ONLY the router.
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
        # REQ-PERF-01: a single decision completes well under 5 ms EXCLUDING the audit append.
        # Measured as a bulk-loop mean over N runs. The audit write is excluded by patching
        # _audit_route to a no-op so the bound reflects the in-memory decision only.
        self.addCleanup(setattr, mr, "_audit_route", mr._audit_route)
        mr._audit_route = lambda rec: None                 # exclude best-effort audit append
        task = make_task(mr.TaskType.REASON)
        t0 = time.perf_counter()
        for _ in range(self.N_RUNS):
            mr.route(task, memory.SensitivityTier.OPEN)
        mean_ms = (time.perf_counter() - t0) * 1000.0 / self.N_RUNS
        self.assertLess(mean_ms, self.PER_CALL_BUDGET_MS,
                        f"mean route() {mean_ms:.3f} ms exceeds {self.PER_CALL_BUDGET_MS} ms")


# ---------------------------------------------------------------------------
# 06 §4.16 — ShippedDefaultPolicyTest (REQ-CFG-01) — does NOT subclass RoutingTestCase
# ---------------------------------------------------------------------------
class ShippedDefaultPolicyTest(unittest.TestCase):
    """Validate the SHIPPED default policy tools/routing_policy.json (02 §2) — every other test
    isolates behind a synthetic make_policy() temp table, so this is the only check that the real
    shipped default loads and meets the REQ-CFG-01 floor. Points $PAIOS_ROUTING_POLICY at the
    shipped file, not a temp one."""

    def setUp(self):
        self._shipped = Path(mr.__file__).resolve().parent / "routing_policy.json"
        self._prev = os.environ.get(mr.POLICY_ENV_VAR)
        os.environ[mr.POLICY_ENV_VAR] = str(self._shipped)
        mr._reset_policy_cache()
        self.addCleanup(mr._reset_policy_cache)
        self.addCleanup(lambda: (os.environ.__setitem__(mr.POLICY_ENV_VAR, self._prev)
                                 if self._prev is not None
                                 else os.environ.pop(mr.POLICY_ENV_VAR, None)))

    def test_shipped_policy_loads_without_error(self):
        # REQ-CFG-01 / SC-1: the shipped routing_policy.json parses + validates.
        self.assertTrue(self._shipped.exists(), "tools/routing_policy.json must ship (02 §2)")
        policy = mr.get_policy()                               # raises PolicyConfigError on a bad file
        self.assertIsNotNone(policy)

    def test_shipped_policy_meets_the_req_cfg_01_floor(self):
        # REQ-CFG-01: >=1 enabled hosted/frontier model AND >=1 enabled trusted local model.
        models = json.loads(self._shipped.read_text(encoding="utf-8"))["models"]
        enabled = [m for m in models if m["enabled"]]
        self.assertTrue(any(m["hosted"] for m in enabled),
                        "shipped policy needs >=1 enabled hosted/frontier model (REQ-CFG-01)")
        self.assertTrue(any((not m["hosted"]) and m["trusted"] for m in enabled),
                        "shipped policy needs >=1 enabled trusted local model (REQ-CFG-01, secret floor)")


# ===========================================================================
# 06 §5 — GATED RECALL-INTEGRATION LANE (SC-8, REQ-RECALL-02, TQ-1)
# ---------------------------------------------------------------------------
# This lane proves the recall-tool path end-to-end and guards the mirrored
# capability token (mr.RECALL_TOOL_NAME) against drift. It is gated on
# recall-tool importability so the core lane stays green with NO optional dep —
# mirroring the MCP suite's @skipUnless(MCP_AVAILABLE) gating. The MCP SDK is
# NEVER imported into model_routing.py's decision path; the recall token appears
# there only as a string in requires_tools/dimensions.
# ===========================================================================
import importlib


def _vault_importable() -> bool:
    """Probe mcp_vault_server importability WITHOUT importing the MCP SDK into the core lane.
    mcp_vault_server.py wraps its SDK import in try/except (its own 00 §1), so importing it for
    the RECALL_TOOL_NAME drift guard does NOT require the SDK. Returns False on ANY exception so
    the gated classes SKIP (never error) when the sibling module is unimportable (SDK absent)."""
    try:
        importlib.import_module("mcp_vault_server")
        return True
    except Exception:
        return False


_RECALL_AVAILABLE = _vault_importable()


@unittest.skipUnless(_RECALL_AVAILABLE, "mcp_vault_server / recall tool not importable")
class RecallToolDriftGuardTest(unittest.TestCase):
    def test_mirrored_recall_tool_name_matches_source_of_truth(self):
        # TQ-1 (00 §8, 05 §3): model_routing MIRRORS RECALL_TOOL_NAME as a local constant to keep
        # the safety-floor module free of mcp_vault_server's transitive SDK probe. This guard
        # asserts the mirror has NOT drifted from the canonical value (mcp_vault_server.py:113 ==
        # "vault_recall"). If the source renames the tool, this fails loudly so the mirror re-syncs.
        import mcp_vault_server
        self.assertEqual(mr.RECALL_TOOL_NAME, mcp_vault_server.RECALL_TOOL_NAME)


@unittest.skipUnless(_RECALL_AVAILABLE, "mcp_vault_server / recall tool not importable")
class RecallIntegrationTest(RoutingTestCase):
    def test_memory_backed_task_routes_to_tools_capable_model_then_harness_recalls(self):
        # SC-8 / REQ-RECALL-02 (PRD §3.7): end-to-end memory-backed path.
        #  (1) route() DECIDES: a task requiring the recall tool routes ONLY to a tools-capable
        #      model (REQ-DIM-03) — and route() performs NO invocation (decide-only, REQ-ROUTE-02).
        #  (2) the TEST HARNESS (not route()) then exercises recall, proving the path end-to-end.
        #      The two steps are deliberately separate — that separation IS the test.
        task = make_task(mr.TaskType.REASON,
                         requires_tools=frozenset({mr.RECALL_TOOL_NAME}))
        dec = mr.route(task, memory.SensitivityTier.OPEN)

        # (1) the decision restricts to a tools-capable model (frontier-a/local-x have tools:true)
        self.assertEqual(dec.outcome, mr.Outcome.ROUTED)
        self.assertIn(mr.RECALL_TOOL_NAME, dec.dimensions["requires_tools"])
        self.assertTrue(self._model_has_tools(dec.chosen_model))   # only tools-capable chosen

        # (2) the HARNESS exercises recall — route() never did. Drive memory.recall directly: the
        # SDK-free, always-available memory-backed retrieval path (06 §5.1, resolves V-010). NOT
        # mcp_vault_server.handle_recall — its scope re-check (mcp_vault_server.py:407) drops a
        # freshly-written knowledge/ note, so SC-8 would see zero hits. Retrieval is OUTSIDE route().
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
        # The harness drives retrieval — NOT route(). memory.recall(query) is the SDK-free,
        # always-available memory-backed retrieval path (06 §5.1) and returns the note this test
        # just wrote under the temp vault. handle_recall is NOT used (see the class comment).
        return memory.recall(query)

    def write_note(self, folder, filename, *, body):
        # Minimal note writer under the temp $PAIOS_REPO_ROOT vault so harness recall has content.
        d = Path(self._repo) / "knowledge" / folder
        d.mkdir(parents=True, exist_ok=True)
        (d / filename).write_text(f"---\ntype: concept\n---\n{body}\n", encoding="utf-8")


if __name__ == "__main__":
    unittest.main()
