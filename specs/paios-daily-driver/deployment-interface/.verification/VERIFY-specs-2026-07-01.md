# Verification Findings — deployment-interface (specs)

- **Feature:** `deployment-interface` (epic member of `paios-daily-driver`)
- **Mode:** specs
- **Date:** 2026-07-01
- **Pipeline stage:** `forge-3-specs` complete → `forge-verify-specs`
- **Artifacts reviewed:** PRD.md, tech-spec.md, 00-core-definitions.md, 01-architecture-layout.md, 02-operator-flow.md, 03-model-invocation.md, 04-integration-points.md, 06-testing-strategy.md, TRACEABILITY.md; real source `tools/{memory.py, model_routing.py, mcp_vault_server.py, test_memory.py, test_model_routing.py}`
- **Method:** 5 parallel `forge-verifier` instances over disjoint dimensions (types/contracts, architecture/layout, cross-reference/traceability, testing strategy, integration) + deterministic `validate-traceability.py`. Findings merged, deduped, and renumbered here.

## Summary

- **Total findings: 13** — 4 gaps, 7 inconsistencies, 2 improvements, 0 uncovered requirements.
- **Deterministic traceability:** 32/32 PRD requirements covered; 0 uncovered. The single flagged "orphaned reference" (`REQ-DIM-02`) is a legitimate cross-epic reference to `model-routing`'s `TaskType` contract (correctly quarantined in TRACEABILITY.md), not an error.
- **Integration slice is exceptionally clean:** every cited import path, signature, and line number (`ModelEntry` fields `:147–:151`, `RoutingDecision` fields `:109–:119`, `route`/`get_policy`/`handle_recall`/`_render_note`/`_rotate_audit` signatures, "no `sensitivity` field", "no `notes_dir()` helper", public-surface-only egress re-check) verified **exact** against the current tree.
- **Highest-value findings are in the testing strategy** (V-001, V-002): the secret-task refusal test contradicts the reused policy fixture and dereferences a `None` invocation. Both **CONFIRMED** against source by the parent session.
- The remaining findings are documentation-table and fixture-completeness corrections — all mechanical except V-001's semantics decision.

Severity legend: `gap` (missing coverage), `inconsistency` (contradictory specs), `error` (factually incorrect), `improvement` (correct but could be better).

---

## Findings

### V-001 — §5.7 secret-task flow test contradicts the reused `make_policy()` routing (CONFIRMED)
- **Severity:** inconsistency (blocks a correct SC-3 test)
- **Location:** 06-testing-strategy.md §5.7 (`test_secret_task_refuses_no_bytes_leave`); cross-refs §4.1 truth-table rows 9/10, §3.1 (`make_policy`)
- **What's wrong:** The test drives a `SECRET`-tier task through the full `drive_task` path under the default seeded `make_policy()`. In that policy `secret` routes to `local-x` (`hosted=False`, trusted, enabled — verified `test_model_routing.py:71`). By the document's **own** gate truth-table row 10 (`secret` + local `hosted=False` ⇒ **permit / SENT, no bytes leave**), `route()` returns `ROUTED(chosen_model="local-x")` and `invoke()` calls `FakeTransport.send()` with outcome `SENT`. But the test asserts `outcome is REFUSED`, `ft.calls == []`, and truthy `result.refusals` — assertions that cannot all hold, because a local secret model **is sent to locally**. (The unit-level row-9 test is fine: it injects `chosen_model="frontier-a"` directly via `make_decision`; only the *flow-level* §5.7 test depends on `route()` picking a hosted candidate, which `make_policy()` never does for `secret`.)
- **Suggested fix:** Make the SC-3 refusal deterministic: seed a policy for this test whose `secret` candidate is **hosted** (so egress is actually refused), OR keep row-10 semantics and assert the local-`SENT`/no-bytes-leave outcome, adding a *separate* hosted-secret flow test that yields the refusal. Requires the semantics decision below.
- **References:** PRD §6 SC-3; 03-model-invocation.md §3 (truth table); 06 §4.1 rows 9/10, §5.7; `tools/test_model_routing.py:62–90`
- **Checklist:** CHECK-S (testing: every-acceptance-criterion-has-a-test; unit/integration approach)

### V-002 — §5.7 refusal-path asserts `result.invocation.outcome` where the contract guarantees `invocation is None` (CONFIRMED)
- **Severity:** error
- **Location:** 06-testing-strategy.md §5.7 (`test_secret_task_refuses_no_bytes_leave`)
- **What's wrong:** On an `EgressRefused` from `invoke()`, `02-operator-flow.md §4.5` (verified line 405–408) **catches it and returns `DriveResult(..., invocation=None, ...)`**, and `00-core-definitions.md §3.3` documents `invocation` as `None` when the flow refused at the egress stage. The test asserts `self.assertIs(result.invocation.outcome, mi.InvocationOutcome.REFUSED)` — a `None.outcome` access that raises `AttributeError` rather than testing the refusal.
- **Suggested fix:** Replace the `result.invocation.outcome is REFUSED` assertion with `self.assertIsNone(result.invocation)` + `self.assertTrue(result.refusals)` + `self.assertEqual(len(read_audit_records(op="invoke")), 1)` + `self.assertEqual(ft.calls, [])`. Keep the §5.1 `SENT`-path assertion (which correctly reads `result.invocation.outcome`) unchanged.
- **References:** 02-operator-flow.md §4.5, §3.2 (verified `invocation=None` at line 408); 00-core-definitions.md §3.3
- **Checklist:** CHECK-S (testing: unit/integration approach; coverage→requirements)

### V-003 — `seed_recallable_note(...)` used in three flow tests but never defined
- **Severity:** gap
- **Location:** 06-testing-strategy.md §5.1, §5.4, §5.8 (call `self.seed_recallable_note(...)`)
- **What's wrong:** The recall-bearing tests depend on a helper `seed_recallable_note(name, text)` that seeds a note `handle_recall` will return. It is not provided by `VaultTestCase` (which exposes only `write_note(folder, filename, text)` / `run_cli` — verified `test_memory.py:139/147`), not by `RoutingTestCase`, and not defined in 06. An implementer cannot reproduce the recall fixtures deterministically (which folder/frontmatter makes a note recallable by `handle_recall(query=…, scope=["inbox","notes","archive"])`).
- **Suggested fix:** Add a concrete `seed_recallable_note(self, slug, body)` skeleton to the flow test base class in §3/§5, writing a verify-clean note under a scoped folder (e.g. `knowledge/notes/`) with the fields the recall index needs, so `handle_recall` returns it with populated `.path`/`.snippet`.
- **References:** 02-operator-flow.md §4.1 (`handle_recall` scope), §6 (`hit["path"]`, `hit["snippet"]`); `test_memory.py:139`
- **Checklist:** CHECK-S (testing: fixtures/factories)

### V-004 — `make_decision` helper under-specified for a frozen `RoutingDecision` (~11 required fields)
- **Severity:** gap
- **Location:** 06-testing-strategy.md §4 (`make_decision(...)` body is `...`)
- **What's wrong:** `RoutingDecision` is a frozen dataclass with fields `outcome, chosen_model, candidate_model, tier, task_type, gate, rationale, dimensions, corr_id, ts, refusal_reason` (verified `model_routing.py:105–119`). The helper exposes only `outcome/chosen_model/corr_id/refusal_reason` and leaves construction as `...`. This is the single most-used unit helper (it drives the entire §4.1 truth table), so its `...` body defers the hardest part of making the truth-table tests real.
- **Suggested fix:** Provide the full `make_decision` construction (all required `RoutingDecision` fields with sane defaults), or obtain a real decision via `mr.route(make_task(...), tier)` against `make_policy()` rather than hand-constructing the frozen dataclass. Pin the field list inline from `04-integration-points.md §2.2`.
- **References:** 02-operator-flow.md §4.3; 04-integration-points.md §2.2; `model_routing.py:105–119`; 06 §4.1
- **Checklist:** CHECK-S (testing: fixtures/factories; every-acceptance-criterion-has-a-test)

### V-005 — REQ-ERR-01 (malformed-input rejection) has no test skeleton and is absent from 06's coverage table
- **Severity:** gap
- **Location:** 06-testing-strategy.md §Requirement Coverage table and §5
- **What's wrong:** REQ-ERR-01 is a P0 requirement (PRD §4.6): blank task, unknown tier, or blank explicit `recall_query` must be rejected with `DriveInputError` **before** any recall/route — and `02-operator-flow.md §Verification` makes this an explicit acceptance item. 06's coverage table lists no REQ-ERR-01/REQ-ERR-02 row, and there is no test asserting `DriveInputError`.
- **Suggested fix:** Add a `test_err_*` group to the flow test class asserting `assertRaises(of.DriveInputError)` for (a) blank `task`, (b) whitespace-only explicit `recall_query`, (c) a non-member `tier`/`task_type` — and confirm **no** `op:"route"`/`op:"invoke"` record is written (`read_audit_records() == []`). Add REQ-ERR-01/02 rows to the coverage table.
- **References:** PRD §4.6 REQ-ERR-01/02; 02-operator-flow.md §3.1, §Verification
- **Checklist:** CHECK-S (testing: coverage→requirements; every-acceptance-criterion-has-a-test)

### V-006 — 01-architecture-layout.md coverage table omits REQ-DIR-01, its assigned primary owner
- **Severity:** inconsistency
- **Location:** 01-architecture-layout.md "## Requirement Coverage" vs §7
- **What's wrong:** TRACEABILITY.md names `01-architecture-layout.md §7` as the **primary** owner of REQ-DIR-01, and §7 does address it ("directional, not built") — but 01's own coverage table lists only REQ-DIR-02. A reader auditing 01's table would conclude it does not cover REQ-DIR-01.
- **Suggested fix:** Add `| REQ-DIR-01 | Windows/phone directional only, not built | 7 |` to 01's Requirement Coverage table.
- **References:** TRACEABILITY.md (REQ-DIR-01 row); 01-architecture-layout.md §7
- **Checklist:** CHECK-S (cross-ref: coverage-table accuracy)

### V-007 — 02-operator-flow.md coverage table omits REQ-INV-05, its assigned primary owner
- **Severity:** inconsistency
- **Location:** 02-operator-flow.md "## Requirement Coverage" vs §4.4/§5
- **What's wrong:** TRACEABILITY.md lists `02-operator-flow.md §4.4, §5` as **primary** owner of REQ-INV-05 (approval before live sensitive egress); §5's heading names REQ-INV-05 and §4.4 implements the gate. But 02's coverage table does not list REQ-INV-05, while the *secondary* doc (03) does list it — the primary owner failing to declare it.
- **Suggested fix:** Add `| REQ-INV-05 | Approval before live sensitive egress (HITL boundary) | 4.4, 5 |` to 02's Requirement Coverage table.
- **References:** TRACEABILITY.md (REQ-INV-05 row); 02-operator-flow.md §4.4, §5; 03-model-invocation.md coverage table
- **Checklist:** CHECK-S (cross-ref: coverage-table accuracy)

### V-008 — TRACEABILITY cross-epic reference locations for REQ-DIM-02 / REQ-ROUTE-03 point to wrong sections
- **Severity:** inconsistency
- **Location:** TRACEABILITY.md "## Cross-epic contract references" table
- **What's wrong:** The "Where referenced" column is inaccurate: REQ-DIM-02 is cited at `01 §5` and `02 §4.3`, but the only occurrence of the token is `01-architecture-layout.md §3.1` (the `--task-type` help string) — it appears nowhere in 02. REQ-ROUTE-03 is cited at `02 §4`, but the token actually appears at `02-operator-flow.md §3.1`. Ownership classification is correct; only the location pointers are wrong.
- **Suggested fix:** Update the rows to real locations: REQ-DIM-02 → `01-architecture-layout.md §3.1`; REQ-ROUTE-03 → `02-operator-flow.md §3.1`.
- **References:** 01-architecture-layout.md §3.1; 02-operator-flow.md §3.1; PRD.md §4.2
- **Checklist:** CHECK-S (cross-ref: cross-epic ref accuracy)

### V-009 — REQ-INV-02 section numbers disagree between TRACEABILITY and 03's coverage table
- **Severity:** inconsistency
- **Location:** TRACEABILITY.md (REQ-INV-02 row) vs 03-model-invocation.md coverage table
- **What's wrong:** TRACEABILITY names primary `03-model-invocation.md §2, §3`; 03's own table lists REQ-INV-02 at `§2, §4`. Coverage is not in doubt (both cite sections in 03), but the numbers disagree.
- **Suggested fix:** Reconcile to one set — recommend TRACEABILITY → `03 §2, §4` to match 03's table (`invoke()` in §2 and `AnthropicHttpTransport.send` in §4 use `decision.chosen_model` verbatim; §3 is the gate).
- **References:** TRACEABILITY.md (REQ-INV-02 row); 03-model-invocation.md coverage table
- **Checklist:** CHECK-S (cross-ref: coverage-table accuracy)

### V-010 — `--task-type` help string diverges between the two reproductions of the `drive` subparser block
- **Severity:** inconsistency
- **Location:** 01-architecture-layout.md §3.1 vs 04-integration-points.md §3
- **What's wrong:** Both docs reproduce what should be the single identical additive `sub.add_parser("drive", …)` block (04 §3 declares 01 §3.1 canonical). But `--task-type`'s help differs: 01 §3.1 uses `help="Routing task type (REQ-DIM-02)"` while 04 §3 uses `help="Routing task type"`. The trailing `(REQ-DIM-02)` is also an orphaned inline cite (not in 01's coverage table). Related to V-008.
- **Suggested fix:** Pick one canonical help string and make both match — recommend dropping the parenthetical to `help="Routing task type"` in 01 §3.1 (matching 04 §3 and the `--tier` line's style).
- **References:** 01-architecture-layout.md §3.1, §5; 04-integration-points.md §3
- **Checklist:** CHECK-S (architecture: canonical-block consistency)

### V-011 — `RecallResult.origin` annotated `str`; real source is `Origin` (a `Literal`)
- **Severity:** error (factual, no runtime impact)
- **Location:** 04-integration-points.md §2.5 (the "verified keys" `RecallResult` reproduction); implied in 02-operator-flow.md §6 inline comment
- **What's wrong:** The §2.5 block is presented as byte-verified-from-source but annotates `origin: str`. The real declaration is `origin: Origin` where `Origin = Literal["lexical","semantic","both"]` (verified `memory.py:373` alias, `:385` field). No runtime consequence (the feature only reads `["path"]`/`["snippet"]`, and `Origin` is a `str` subtype), and the other 8 keys + key order + the load-bearing "no `sensitivity` field" claim are all exact — but the one annotation contradicts the "verified" framing. *(Flagged independently by both the types/contracts and integration verifiers.)*
- **Suggested fix:** Change to `origin: Origin   # Literal["lexical","semantic","both"] (memory.py:373)`; optionally mirror the note in 02 §6's inline comment. No call-site or contract change.
- **References:** `memory.py:373` (`Origin` alias), `:385` (`origin: Origin`); 00-core-definitions.md §5; 02-operator-flow.md §6
- **Checklist:** CHECK-S (types: reused-contract fidelity; integration: cited-field matches source)

### V-012 — flow test base class omits the module policy-cache reset routing tests require
- **Severity:** improvement
- **Location:** 06-testing-strategy.md §5 (base-class description) vs §5.9 (which does call `mr._reset_policy_cache()`)
- **What's wrong:** `FlowTestCase(VaultTestCase, NoSocketMixin)` derives from `VaultTestCase`, which sets only `PAIOS_REPO_ROOT` (`test_memory.py:123–131`) — it does not write `PAIOS_ROUTING_POLICY` or invalidate the process-lifetime policy cache. `RoutingTestCase.write_policy` invalidates it via `_reset_policy_cache()` (`test_model_routing.py:165–169`); the `FlowTestCase` prose omits this, so routing-bearing flow tests (§5.1, §5.7) could observe a stale policy from an earlier test.
- **Suggested fix:** Show `FlowTestCase.setUp` writing the per-test policy file, setting `PAIOS_ROUTING_POLICY`, and calling `mr._reset_policy_cache()` with `addCleanup(mr._reset_policy_cache)` — or have `FlowTestCase` compose `RoutingTestCase` for routing-bearing tests.
- **References:** `test_model_routing.py:148–169`; 06 §5, §5.9
- **Checklist:** CHECK-S (testing: fixtures/factories; hermetic/offline)

### V-013 — canonical test-file header (§2) omits the sibling-fixture import the skeletons depend on
- **Severity:** improvement
- **Location:** 06-testing-strategy.md §2 (header/shim code block)
- **What's wrong:** The shown per-file header imports `memory`, `mr`, `mi`, `of` but not the reused fixtures, yet §3.1/§5 rely on `RoutingTestCase`, `read_audit_records`, and `make_policy` being in scope. Leaving the import out of the canonical header makes the copy-paste skeleton non-runnable and hides the one import whose correctness the doc most wants to prove. *(The verifier separately confirmed these fixtures are module-top-level, not `__main__`-gated, so the import is genuinely valid — the doc's own flagged concern is refuted.)*
- **Suggested fix:** Add `from test_model_routing import RoutingTestCase, read_audit_records, make_policy` to the §2 header block.
- **References:** 06 §3.1, §5; `test_model_routing.py:62/124/144`
- **Checklist:** CHECK-S (testing: framework-matches-conventions; fixtures/factories)

---

## Fix Execution Plan

A fresh agent can apply every step below from this document alone. Steps are independent unless noted.

### User decisions required

- **V-001 (semantics):** Does an end-to-end `secret`-tier task with an available **local** model count as a **refusal** (PRD SC-3 wording) or a **local `SENT` / no-bytes-leave** (truth-table row 10)? The two currently conflict for the default fixture. **Recommendation:** keep row-10 semantics (a local secret model is invoked locally, no egress) and make the SC-3 *refusal* test use a `secret`-hosted-only policy so a hosted egress is actually refused. Confirm before editing §5.7.

### Step 1 — Fix the refusal-path flow test (§5.7)  [V-001, V-002]
- **File:** 06-testing-strategy.md §5.7
- **Action:** Reseed `test_secret_task_refuses_no_bytes_leave` with a policy whose `secret` candidate is **hosted** (forcing a real refusal), then replace the assertions with `assertIsNone(result.invocation)` + `assertTrue(result.refusals)` + `assertEqual(len(read_audit_records(op="invoke")), 1)` + `assertEqual(ft.calls, [])`. Leave the §5.1 `SENT`-path assertion unchanged.
- **Depends on:** the V-001 semantics decision above.

### Step 2 — Fill in missing fixtures/helpers (§3, §4, §5)  [V-003, V-004, V-012, V-013]
- **File:** 06-testing-strategy.md
- **Action:** Add a concrete `seed_recallable_note(self, slug, body)` skeleton (V-003); give `make_decision` a full `RoutingDecision` construction or route-through-`make_policy` (V-004); show `FlowTestCase.setUp` setting `PAIOS_ROUTING_POLICY` + `mr._reset_policy_cache()` with cleanup (V-012); add the `from test_model_routing import RoutingTestCase, read_audit_records, make_policy` line to the §2 header (V-013).
- **Depends on:** none.

### Step 3 — Close the error-handling test hole (§Requirement Coverage, §5)  [V-005]
- **File:** 06-testing-strategy.md
- **Action:** Add REQ-ERR-01/02 rows to the coverage table and a `test_err_*` group asserting `DriveInputError` for blank task / whitespace-only explicit `recall_query` / non-member tier+task_type, each confirming `read_audit_records() == []`.
- **Depends on:** none.

### Step 4 — Correct traceability tables and cross-epic locations  [V-006, V-007, V-008, V-009]
- **Files:** 01-architecture-layout.md, 02-operator-flow.md, TRACEABILITY.md
- **Action:** Add the REQ-DIR-01 row to 01's coverage table (V-006); add the REQ-INV-05 row to 02's coverage table (V-007); fix the cross-epic "Where referenced" locations in TRACEABILITY (REQ-DIM-02 → 01 §3.1, REQ-ROUTE-03 → 02 §3.1) (V-008); reconcile REQ-INV-02 to `03 §2, §4` in TRACEABILITY (V-009).
- **Depends on:** none.

### Step 5 — Align the canonical subparser block and the `origin` annotation  [V-010, V-011]
- **Files:** 01-architecture-layout.md, 04-integration-points.md, 02-operator-flow.md
- **Action:** Make `--task-type` help identical across 01 §3.1 and 04 §3 — drop the `(REQ-DIM-02)` parenthetical to `help="Routing task type"` (V-010); change `RecallResult.origin` to `origin: Origin  # Literal["lexical","semantic","both"] (memory.py:373)` in 04 §2.5 and mirror in 02 §6 (V-011).
- **Depends on:** none.

---

## Fix Progress

- **User decision (V-001):** RESOLVED — *local send, no host egress* (gate truth-table row-10 semantics). A local `secret` model is invoked locally (SENT, nothing leaves the host); the SC-3 refusal test uses an injected config-error policy.
- Step 1: [APPLIED] 2026-07-01 — §5.7 split into (a) `test_secret_local_model_sends_locally_no_host_egress` (SENT, local, one invoke record) and (b) `test_injected_config_error_refuses_no_bytes_leave` (`_policy_with_disabled_local` → refuse, invocation None, no bytes leave, zero invoke records); removed the contradictory `result.invocation.outcome is REFUSED` assertion (V-001, V-002).
- Step 2: [APPLIED] 2026-07-01 — added concrete `seed_recallable_note` (V-003) and full `make_decision` construction with a route-through-`make_policy` alternative (V-004) to §4/§5; added `FlowTestCase.setUp` with `PAIOS_ROUTING_POLICY` + `mr._reset_policy_cache()`/`addCleanup` (V-012); added the `from test_model_routing import RoutingTestCase, read_audit_records, make_policy` line to the §2 header (V-013).
- Step 3: [APPLIED] 2026-07-01 — added REQ-ERR-01/02 coverage rows and a new §5.10 error-handling test group (`DriveInputError` for blank task / blank explicit recall_query / non-member tier, each asserting `read_audit_records() == []`) (V-005).
- Step 4: [APPLIED] 2026-07-01 — added REQ-DIR-01 row to 01's coverage table (V-006); added REQ-INV-05 row to 02's coverage table (V-007); fixed cross-epic "Where referenced" locations in TRACEABILITY (REQ-DIM-02 → 01 §3.1, REQ-ROUTE-03 → 02 §3.1) (V-008); reconciled REQ-INV-02 → `03 §2, §4` in TRACEABILITY (V-009).
- Step 5: [APPLIED] 2026-07-01 — aligned `--task-type` help to `"Routing task type"` in 01 §3.1, matching 04 §3 (V-010); corrected `RecallResult.origin` to `origin: Origin  # Literal[...]` in 04 §2.5 (V-011; 02 §6 has no `origin` reference, so no edit needed there).

**All 13 findings applied.** Deterministic traceability re-run after fixes: 32/32 requirements covered, `REQ-DIM-02` remains the sole documented cross-epic reference (expected).
