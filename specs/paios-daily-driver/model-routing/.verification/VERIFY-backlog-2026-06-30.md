# Verification Report: model-routing (backlog)

- **Date:** 2026-06-30
- **Mode:** backlog
- **Pipeline stage:** forge-4-backlog complete
- **Method:** 4 parallel forge-verifier instances (dimensioned fan-out) + `rauf backlog validate`
- **Artifacts reviewed:** `backlog.json`, `PRD.md`, `tech-spec.md`, `00`–`06` implementation specs, `TRACEABILITY.md`, `forge.config.json`, `.rauf/backlog.schema.json`

## Structural validation

`rauf backlog validate . --backlog specs/paios-daily-driver/model-routing --specs-dir specs --json` → **exit 0**, `{ "valid": true, "findings": [] }`.

## Summary

- **Total findings:** 4
- By severity: 2 inconsistency, 1 gap, 1 improvement
- Dimension 2 (dependency/ordering) and dimension 4 (schema/enums) passed clean with zero findings.
- Dimension-1 F3 and dimension-3 V-001 flagged the same item-008 issue; merged into **V-002** below (checklist IDs unioned).

---

## Findings

### V-001 — item 001 wires `test_model_routing.py` into `typeCheckCommand` before it exists
- **Severity:** inconsistency
- **Location:** `backlog.json` item `001` (description "extend forge.config.json" step + `acceptanceCriteria[5]`); interacts with item `007`.
- **What's wrong:** Item 001 appends both `tools/model_routing.py` and `tools/test_model_routing.py` to `forge.config.json` `typeCheckCommand`, and AC6 asserts that as done-state. But `tools/test_model_routing.py` is not created until item **007**. Across items 002–006 the project's canonical `typeCheckCommand` references a non-existent path, so any loop/CI step that runs the *configured* command (rather than the direct `py_compile tools/model_routing.py` the per-item ACs use) fails with `py_compile: No such file` — a spurious failure that can trip the loop's verification gate mid-sequence.
- **Suggested fix:** In item 001, append **only** `tools/model_routing.py` to `typeCheckCommand`, and update AC6 to match. Move the `tools/test_model_routing.py` append into item **007**'s description + acceptance criteria, where the file is created.
- **References:** item 001 description + AC6; item 007 description; `forge.config.json` `typeCheckCommand`; spec `01-architecture-layout.md` §6.
- **Checklist:** CHECK-B (per-item verification command; self-contained ordering)

### V-002 — item 008 recall harness points at `handle_recall`, which the specs explicitly resolved against
- **Severity:** inconsistency
- **Location:** `backlog.json` item `008` description step 3 (and `notes`).
- **What's wrong:** Item 008 says the harness should exercise recall "e.g. via `mcp_vault_server.handle_recall` or its documented entry." The owning spec `06-testing-strategy.md` §5.1/§5.3 carries a resolved finding (VERIFY-specs V-010): the SC-8 harness MUST drive retrieval through **`memory.recall(query)`**, NOT `handle_recall` — `handle_recall` applies a defense-in-depth scope re-check (`mcp_vault_server.py:407`) that drops the freshly-written `knowledge/` note, so an SC-8 assertion built on it returns zero hits and fails. The spec's `_harness_recall` helper (06 §5.3) uses `memory.recall` for exactly this reason. A fresh implementer following item 008 verbatim would build a miscovered/failing SC-8 test. The "or its documented entry" phrasing is also under-specified (every other item names exact symbols).
- **Suggested fix:** In item 008 step 3 (and `notes` if repeated), replace "e.g. via `mcp_vault_server.handle_recall` or its documented entry" with: "via `memory.recall(query)` — the SDK-free, always-available memory-backed retrieval path (06 §5.1/§5.3, resolves V-010); do NOT use `mcp_vault_server.handle_recall`, whose scope re-check drops the freshly-written note." Keep the `@skipUnless(_RECALL_AVAILABLE)` gate and the TQ-1 drift guard (which genuinely needs `mcp_vault_server.RECALL_TOOL_NAME`) unchanged.
- **References:** `06-testing-strategy.md` §5.1, §5.3 (`_harness_recall`); PRD SC-8 / REQ-RECALL-02; `mcp_vault_server.py:407`.
- **Checklist:** CHECK-B (spec coverage & traceability — points at resolved spec behavior; AC objective-verifiability)

### V-003 — `_policy_with_disabled_local()` test seam unassigned; unreconciled with item 002's C1 invariant
- **Severity:** gap
- **Location:** `backlog.json` item `007` description (helpers list) & acceptance criteria; interacts with item `002` C1.
- **What's wrong:** Spec `06` §4.7 (`test_per_call_secret_still_refuses_when_validation_bypassed`) and §4.9 (`test_bad_tier_with_no_local_refuses_and_records`) both need a `_policy_with_disabled_local()` helper — a table whose only local model has `enabled: false` so structural load passes but no *eligible* local exists at call time (the REQ-GATE-02/REQ-GATE-05 runtime backstop, distinct from the REQ-CFG-02 load-time error). Item 007's helper list names only `make_policy`/`make_task`/`read_audit_records`; the disabled-local seam is not called out. Moreover item 002's C1 as written ("at least one **enabled** model with `hosted==false`") would **reject** a disabled-only-local table at load, so the "validation-bypass" the tests assume does not exist under item 002 as specified. Spec `06` §4.7 explicitly hedges this ("If `02`'s validator rejects this shape at load too, this test asserts the load-time `PolicyConfigError` instead… verify against `02` §3") but the backlog does not surface the hedge, leaving a fresh implementer without instruction.
- **Suggested fix:** Add `_policy_with_disabled_local()` to item 007's helper list and record the reconciliation with item 002 C1 (per the user decision below). **Requires a user decision** — see Fix Execution Plan.
- **References:** `06-testing-strategy.md` §4.2 note, §4.7, §4.9; `02-policy-config.md` §5 C1, §5.1; backlog item 002 `_validate_policy` C1.
- **Checklist:** CHECK-B (spec-named test seam with no backlog assignment)

### V-004 — item 007 is the heaviest item; single-iteration budget risk
- **Severity:** improvement
- **Location:** `backlog.json` item `007` (`estimatedIterations: 2`).
- **What's wrong:** Item 007 authors ~16 test classes plus the `RoutingTestCase` isolation base and four helpers in one file. It is correctly one physical file and honestly marked `estimatedIterations: 2`, so this is not a scoping error — but it is materially heavier than the others and is where a single loop iteration is most likely to exhaust budget mid-file, leaving a partial suite that fails `py_compile`.
- **Suggested fix (optional):** Either (a) split into `007a` (base harness + isolation + helpers + the P0/safety classes: `SecretFloorTest`, `SensitiveApprovalTest`, `FailClosedTierTest`, `SecretNoContentTest`) and `007b` (remaining SC/REQ classes + `PerformanceTest`), with `007b` depending on `007a`; or (b) keep as one item with `estimatedIterations: 2` and add an AC that the file `py_compile`s green even if a later class is stubbed, so a partial iteration lands recoverable.
- **References:** item 007 acceptance criteria.
- **Checklist:** CHECK-B (right-sized for a single loop iteration)

---

## Fix Execution Plan

### User decisions required

- **V-003:** choose the C1 reconciliation. **Recommended:** keep item 002's C1 as eligibility-strict (the stronger safety-floor invariant), and have §4.7/§4.9's runtime-backstop tests assert the **load-time `PolicyConfigError`**, relying on the existing `include_local=False` path (§4.2) to demonstrate the runtime backstop. The alternative — relax C1 to presence-not-eligibility — is weaker and not recommended.

### Execution steps

**Step 1 — Fix the `typeCheckCommand` phasing (V-001).**
- File: `backlog.json` items 001, 007.
- Item 001: append only `tools/model_routing.py` to `typeCheckCommand`; update AC6. Item 007: add the `tools/test_model_routing.py` append to its description + an AC.
- Depends on: none.

**Step 2 — Correct the recall-harness mechanism (V-002).**
- File: `backlog.json` item 008.
- Replace the `handle_recall` recommendation in description step 3 (and `notes`) with `memory.recall(query)` + the scope-recheck caution. Leave the gate and TQ-1 drift guard unchanged.
- Depends on: none.

**Step 3 — Surface the disabled-local seam + C1 reconciliation (V-003).**
- File: `backlog.json` item 007 (and item 002 only if C1 is relaxed).
- Add `_policy_with_disabled_local()` to item 007's helper list; record the chosen reconciliation (recommended: assert load-time `PolicyConfigError` in §4.7/§4.9).
- Depends on: the V-003 user decision.

**Step 4 (optional) — De-risk item 007's size (V-004).**
- File: `backlog.json` item 007 (± new 007a/007b).
- Apply option (a) split or option (b) recoverable-partial AC.
- Depends on: none.

All steps are edits to `backlog.json` only (Step 3 may also touch item 002's C1 wording). No source or spec-body change is required. Re-run `rauf backlog validate` after edits.
