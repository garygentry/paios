# Verification Report — model-routing (impl)

- **Feature:** model-routing (epic: paios-daily-driver)
- **Mode:** impl
- **Date:** 2026-06-30
- **Method:** parallel dimensioned fan-out — 4 `forge-verifier` instances (requirement coverage, integration correctness, testing, code quality) + deterministic traceability validator.
- **Artifacts reviewed:** `tools/model_routing.py`, `tools/routing_policy.json`, `tools/test_model_routing.py`, integration target `tools/memory.py`, specs `00`–`06` + `PRD.md` + `TRACEABILITY.md`.

## Summary

The implementation is **high quality and safe to ship**. All 44 feature tests pass (full suite: 219 OK / 4 skipped), the review pass found no issues, requirement coverage is complete (every REQ-* and SC-1..13 has satisfiable code + a dedicated test), the `memory.py` integration seam is correct, and no shipped code references `specs/`.

**5 findings: 1 `inconsistency` (substantive), 3 `improvement`, 1 informational.** None block the epic handoff; V-001 is the only one worth fixing before docs.

| ID | Severity | Location | One-line |
|----|----------|----------|----------|
| V-001 | inconsistency | `model_routing.py:619,830,838` | `REFUSAL_FAIL_CLOSED` branch is dead code via `route()` (gate gets pre-resolved tier) → distinct fail-closed audit label/rationale can never be emitted, and is therefore untested. |
| V-002 | improvement | `model_routing.py:12,13,18` | Unused imports (`dataclasses`, `enum`, `field`). |
| V-003 | improvement | `test_model_routing.py:190-204` | Public `route()` secret-refusal floor (SC-2/REQ-GATE-02) only covered via a private-function whitebox call; no black-box + audit co-assertion. |
| V-004 | improvement | `test_model_routing.py:398-404` | `test_error_message_is_leak_free` passes vacuously if `route()` stops raising (assertions live only in `except`). |
| V-005 | informational | `model_routing.py:759` | Budget/eval dimensions carried + audited but not policy-actionable — **intentional v1 deferral, do not "fix".** |

---

## V-001 — `REFUSAL_FAIL_CLOSED` is unreachable via `route()` (and thus untested)

- **Severity:** inconsistency
- **Location:** `tools/model_routing.py:619` (`_apply_egress_gate`, `failed_closed = ...`), reached from `:830` (`rtier = _resolve_tier(tier)`) and `:838` (gate called with the already-resolved `rtier`). Test surface: `test_model_routing.py` `FailClosedTierTest` (§4.9).
- **What's wrong:** `_apply_egress_gate` is written to receive a **raw** tier (`tier: object`; it re-resolves internally) and derives its fail-closed label from that raw value: `failed_closed = not isinstance(tier, SensitivityTier) or tier is not SensitivityTier.SECRET`. But `route()` pre-resolves the tier and passes the resolved `rtier` in. For any uncertain tier (`None` / wrong-type / out-of-enum) that collapses to `SECRET`, `rtier is SensitivityTier.SECRET`, so inside the gate `failed_closed == False`. The `failed_closed == True` branch — rationale `"fail-closed (unknown/uncertain tier): ..."` and `refusal_reason = REFUSAL_FAIL_CLOSED` (`:190`, REQ-GATE-05) — is **dead on the `route()` path**. An uncertain tier with no eligible local is instead audited as a genuine `"secret-tier:"` refusal with `REFUSAL_NO_ELIGIBLE_LOCAL`. This defeats the explainability distinction the gate docstring and the dedicated constant promise, and is the reason no test asserts `REFUSAL_FAIL_CLOSED` (the testing verifier independently flagged the missing assertion; same root cause).
- **Suggested fix:** Thread the rawness signal into the gate instead of pre-collapsing it. Smaller option: pass the **raw** `tier` into `_apply_egress_gate(...)` at `:838` (the gate already re-resolves internally; `_build_decision`/`_resolve_tier` still record the resolved `rtier`). Alternative: add an explicit `was_uncertain: bool` param computed in `route()` and use it in place of the `failed_closed` derivation. Then add a whitebox assertion in `FailClosedTierTest` mirroring `SecretFloorTest.test_secret_with_no_eligible_local_refuses_via_gate_backstop`: drive the gate with a fail-closed (non-`SensitivityTier`) tier + hosted-only candidates and assert `outcome == REFUSED`, `gate == BLOCKED`, `chosen_model is None`, `refusal_reason == REFUSAL_FAIL_CLOSED`.
- **Decision required:** Spec `03-routing-engine.md §3` is internally self-contradictory here (line 171/pseudocode mandate passing the *resolved* tier; lines 174-178 say "the gate chooses between them"). Confirm the fail-closed vs. genuine-secret audit distinction is worth preserving. **If the team accepts collapsing both to `REFUSAL_NO_ELIGIBLE_LOCAL`,** downgrade the fix to "remove the dead branch + the `REFUSAL_FAIL_CLOSED` constant" instead of restoring reachability.
- **References:** `model_routing.py:190,619,628-629,830,838`; `03-routing-engine.md §3`; `04-egress-gate.md §5`; `06-testing-strategy.md §4.9, §6`; REQ-GATE-05, SC-10.
- **Checklist:** impl code-quality (audit-labeling soundness) + testing (REFUSAL enum coverage).

## V-002 — Unused imports

- **Severity:** improvement
- **Location:** `tools/model_routing.py:12` (`import dataclasses`), `:13` (`import enum`), `:18` (`from dataclasses import dataclass, field`).
- **What's wrong:** `import dataclasses` is unused (`dataclasses.` appears only in a docstring at `:687`); `import enum` is unused (only `Enum` from `from enum import Enum` is referenced); `field` is never called. A `pyflakes`/`ruff` pass flags all three; the reference modules keep import blocks tight.
- **Suggested fix:** Remove `:12` and `:13`; change `:18` to `from dataclasses import dataclass`. Re-run `python3 -m py_compile tools/model_routing.py`.
- **References:** import hygiene in `tools/mcp_vault_server.py`, `tools/memory.py`.
- **Checklist:** impl code-quality/conventions.

## V-003 — Public `route()` secret-refusal floor only whitebox-covered

- **Severity:** improvement
- **Location:** `tools/test_model_routing.py:190-204` (`SecretFloorTest.test_secret_with_no_eligible_local_refuses_via_gate_backstop`).
- **What's wrong:** The P0 "secret + no eligible local → audited refusal, never hosted" property is the most safety-critical behavior. The positive secret floor is tested through public `route()`, but the **refusal** backstop is asserted only by calling private `mr._apply_egress_gate(...)` directly — which bypasses `_audit_route`, so the "refusal is still audited" guarantee is not co-asserted on the public path. (Defensible under C1-strict: a no-eligible-local table is rejected at load, so the refusal is unreachable through `route()` with a validly-loaded policy. Hence `improvement`, not `gap`.)
- **Suggested fix:** Add a black-box `route()`-level secret-refusal case reachable under C1-strict — a valid policy with an eligible local plus an `exclude` that removes it at call time (pattern already at `FallbackBoundaryTest.test_secret_fallback_never_crosses_to_hosted:445-451`) — and assert `refusal_reason == REFUSAL_NO_ELIGIBLE_LOCAL` and `len(read_audit_records("route")) == 1`.
- **References:** `test_model_routing.py:183-204,445-451,453-460`; `06-testing-strategy.md §4.2`; SC-2, REQ-GATE-02.
- **Checklist:** impl testing (safety-floor black-box coverage).

## V-004 — `test_error_message_is_leak_free` can pass vacuously

- **Severity:** improvement
- **Location:** `tools/test_model_routing.py:398-404` (`InputValidationTest.test_error_message_is_leak_free`).
- **What's wrong:** All assertions live inside `try/except mr.RouteInputError` with no `else`/`self.fail()`. If a regression made `route()` stop raising, the test passes silently. (The raise itself is covered by `test_non_route_task_raises_route_input_error_no_record`, so not a coverage gap — just structurally weak.)
- **Suggested fix:** Wrap in `with self.assertRaises(mr.RouteInputError) as ctx:` and assert on `ctx.exception.message` after the block, or add `else: self.fail("expected RouteInputError")`.
- **References:** `test_model_routing.py:392-396`; REQ-ERR-01.
- **Checklist:** impl testing (no-tautological-assertions).

## V-005 — Budget/eval dimensions not yet policy-actionable (informational)

- **Severity:** informational (no fix)
- **Location:** `tools/model_routing.py:759` (`_apply_budget_hooks`).
- **What's wrong (context only):** REQ-DIM-01 lists `context_budget`/`cost_budget`/`latency_budget_ms`/`eval_history` as dimensions the policy "MUST be able to inspect." They are carried on `RouteTask` and projected into the audit record, but `_apply_budget_hooks` is an explicit v1 pass-through — no policy config expresses budget thresholds, so they cannot yet steer selection. This is an **intentional deferral** per `03-routing-engine.md §5` and the PRD (`policy MAY read`; eval-history feedback loop out of scope, PRD §6). **Do not "fix" the code to match a stricter reading.** Recorded so a future reviewer does not mistake the seam for an omission.
- **References:** PRD REQ-DIM-01, §6; `00-core-definitions.md §3`; `03-routing-engine.md §5`.

---

## Fix Execution Plan

A fresh agent with zero prior context can apply the below. Only V-001 requires a decision.

### Step 1 — (decision-gated) Restore or retire the fail-closed audit label — V-001
- **File:** `tools/model_routing.py`
- **Decision first:** keep the fail-closed vs. genuine-secret audit distinction, or collapse it?
  - **Keep:** pass raw `tier` into `_apply_egress_gate` at `:838` (gate re-resolves internally; `_build_decision` still records `rtier`). Then add the `FailClosedTierTest` whitebox assertion for `REFUSAL_FAIL_CLOSED` (see V-001).
  - **Collapse:** remove the dead `failed_closed == True` branch (`:619`, `:628-629`) and the `REFUSAL_FAIL_CLOSED` constant (`:190`); update the gate docstring.
- **Verify:** an out-of-enum/`None` tier with no eligible local emits the intended reason; `python3 -m unittest tools.test_model_routing`.

### Step 2 — Drop unused imports — V-002
- **File:** `tools/model_routing.py`
- **Action:** remove `:12` and `:13`; change `:18` to `from dataclasses import dataclass`. Re-run `python3 -m py_compile tools/model_routing.py`.
- **Depends on:** none.

### Step 3 — Harden two tests — V-003, V-004
- **File:** `tools/test_model_routing.py`
- **Action:** add the black-box secret-refusal `route()` case (V-003); convert the leak-free test to `assertRaises`-with-context (V-004).
- **Depends on:** none.

### Not actioned
- **V-005** — informational; no change (intentional v1 deferral).
