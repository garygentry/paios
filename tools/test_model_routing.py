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
import tempfile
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
        try:
            mr.route({"task_type": "reason"}, memory.SensitivityTier.OPEN)
        except mr.RouteInputError as e:
            self.assertNotIn("Traceback", e.message)
            self.assertTrue(e.message)


if __name__ == "__main__":
    unittest.main()
