# Verification Report: model-routing (specs)

Date: 2026-06-28
Feature: model-routing (epic member of `paios-daily-driver`, dependsOn `mcp-vault-server`)
Pipeline Stage: forge-3-specs (verify)
Mode: specs
Method: parallel dimensioned fan-out — 5 `forge-verifier` instances over disjoint
CHECK-ID slices: (1) types/contracts, (2) architecture/layout, (3) cross-reference &
traceability, (4) testing strategy, (5) integration. Findings merged, renumbered, and
deduped by the parent session. Deterministic traceability validator also run (33
requirements, 0 uncovered, 0 orphaned).

Artifacts Reviewed: PRD.md, tech-spec.md, 00-core-definitions.md, 01-architecture-layout.md,
02-policy-config.md, 03-routing-engine.md, 04-egress-gate.md, 05-audit-and-integration.md,
06-testing-strategy.md, TRACEABILITY.md; cross-checked against tools/memory.py,
tools/mcp_vault_server.py, forge.config.json, specs/paios-daily-driver/epic-manifest.json,
and sibling mcp-vault-server specs.

## Summary
- Total findings: 15
- Errors: 4 (V-001, V-004, V-008, V-010)
- Inconsistencies: 4 (V-002, V-003, V-005, V-007)
- Gaps: 4 (V-006, V-011, V-012, V-013)
- Improvements: 3 (V-009, V-014, V-015)

**Headline:** The engine↔gate contract seam (V-001–V-006) is the critical cluster — six
mutually-entangled signature/type/field mismatches between `03-routing-engine.md` (the
caller) and `02-policy-config.md` / `04-egress-gate.md` (the definitions). Coded as
written, candidate resolution mis-routes, the gate call raises `AttributeError`, and
`_build_decision` reads non-existent fields. One design decision (engine-resolves vs.
gate-resolves) governs V-002/V-003/V-005/V-006 and must be made first. Separately, one
gated test (V-010) does not pass in the target environment, and three behavioral test
gaps (V-011/V-012/V-013) leave core requirements unverified outside the gated lane.

---

## Findings

### V-001: `resolve_candidates` parameter order contradicts between 02 and 03 (mis-routes every call)
- **Severity:** error
- **Location:** 02-policy-config.md §6 (definition) vs 03-routing-engine.md §2 step (d), §8 body, control-flow diagram, §Dependencies
- **Issue:** 02 defines `resolve_candidates(policy, task_type, tier)`. 03 calls it `resolve_candidates(policy, rtier, task.task_type)` — second/third args swapped. Both types are `(str, Enum)` so typing won't catch it, but it indexes `by_task_type` with a tier and `defaults[...]` with a task type, breaking candidate resolution for every call. §Dependencies entrenches the wrong order.
- **Suggested fix:** Pick one canonical order and align all sites. Recommended: keep 02's `(policy, task_type, tier)` and change every 03 site to `resolve_candidates(policy, task.task_type, rtier)`.
- **References:** 02 §6; 03 §2/§8/§Dependencies
- **Checklist:** CHECK-S (API/function signatures; contract consistency)

### V-002: `_apply_egress_gate` signature contradictory between 03 (caller) and 04 (definition)
- **Severity:** inconsistency
- **Location:** 04-egress-gate.md §6 (definition) vs 03-routing-engine.md §2 step (f), §8 body
- **Issue:** 04 defines `_apply_egress_gate(tier, candidates, *, frontier_candidate=None, approved_model=None)`. 03 calls `_apply_egress_gate(candidates, rtier, policy, approved_model=..., exclude=exclude)`. They disagree on positional order, on `policy` (03 passes, 04 has none), on `exclude` (03 passes, 04 has none), and on `frontier_candidate` (04 expects, 03 never passes). No single function satisfies both.
- **Suggested fix:** Reconcile to one signature. Prefer 04's (gate owns the gate); update 03 to resolve `defaults[tier].frontier_candidate` to a `ModelEntry` and pass it, and drop `policy`/`exclude`. Resolve jointly with V-003/V-005.
- **References:** 03 §2/§8; 04 §6/§9
- **Checklist:** CHECK-S (API/function signatures; contract consistency)

### V-003: `candidates` element type mismatch — `list[str]` (engine) vs `list[ModelEntry]` (gate)
- **Severity:** inconsistency
- **Location:** 03-routing-engine.md §5 (`_filter_by_dimensions`/`resolve_candidates` → `list[str]`) vs 04-egress-gate.md §3/§6 (`candidates: list[ModelEntry]`, reads `m.enabled/.hosted/.id/.trusted`)
- **Issue:** Engine hands the gate model-id strings; gate dereferences dataclass attributes → `AttributeError` at runtime.
- **Suggested fix:** Decide where str-id → `ModelEntry` resolution happens and state it once. Recommended: engine resolves filtered ids via `policy.model_index` before the gate call, so 04's `list[ModelEntry]` precondition holds; update 03 §5 return types and §8 body. (Alt: keep `list[str]` end-to-end and change 04 to take ids + `policy`.)
- **References:** 02 §6/§1.4; 03 §5/§8; 04 §3/§6
- **Checklist:** CHECK-S (data structures/contracts; type consistency across files)

### V-004: `GateResult` has no `verdict` field, but `_build_decision` (03) reads `gate.verdict` and undefined `_OUTCOME_FOR`
- **Severity:** error
- **Location:** 03-routing-engine.md §9 (`_build_decision`) vs 04-egress-gate.md §2 (`GateResult`)
- **Issue:** `GateResult` fields are `gate: GateOutcome`, `outcome: Outcome`, ... — no `verdict`. 03 §9 references `gate.verdict` twice and an `_OUTCOME_FOR` mapping defined nowhere; both fail, and `_OUTCOME_FOR` is redundant since `outcome` is already carried.
- **Suggested fix:** In 03 §9 replace `outcome=_OUTCOME_FOR[gate.verdict]` → `outcome=gate.outcome` and `gate=gate.verdict` → `gate=gate.gate`; delete the `_OUTCOME_FOR` reference; fix the docstring mapping.
- **References:** 03 §9; 04 §2/§6
- **Checklist:** CHECK-S (no contradictory type definitions; field/contract consistency)

### V-005: `exclude` ownership contradiction — engine passes it to gate (03) vs gate has no `exclude` and engine pre-filters (04)
- **Severity:** inconsistency
- **Location:** 03-routing-engine.md §7.1 + §8 vs 04-egress-gate.md §9 + §6
- **Issue:** 03 says the gate receives and applies `exclude`; 04 says the engine strips excluded ids before the gate and the gate has no `exclude` param. Both can't be implemented.
- **Suggested fix:** Choose one owner. Recommended (matches 04's gate purity / §3 precondition): engine applies `exclude` during/after `_filter_by_dimensions` and does not pass it to the gate; update 03 §7.1/§8 to remove `exclude=`.
- **References:** 03 §7.1/§8; 04 §6/§9
- **Checklist:** CHECK-S (contract consistency; API/function signatures)

### V-006: `policy.model(id)` accessor referenced by 03 but not defined on `Policy` in 02
- **Severity:** gap
- **Location:** 03-routing-engine.md §5 (`policy.model(m).tools`), §Dependencies vs 02-policy-config.md §1.4 (`Policy` dataclass)
- **Issue:** `Policy` defines `model_index`/`model_order` only — no `model()` method (02's own helper uses `policy.model_index.get(mid)`). The accessor 03 depends on is undefined.
- **Suggested fix:** Either add `Policy.model(self, id) -> ModelEntry | None` in 02 §1.4 (document missing-id behavior) and use it in 03, or change 03 §5/§Dependencies to `policy.model_index[m]` / `.get(m)`. Align with the V-003 ids-vs-ModelEntry decision.
- **References:** 02 §1.4/§6; 03 §5/§Dependencies
- **Checklist:** CHECK-S (referenced types/accessors are defined; contract consistency)

### V-007: stdlib dependency list in tech-spec §9 contradicts canonical lists in 00/01
- **Severity:** inconsistency
- **Location:** tech-spec.md §9 (lines ~443-445) vs 00-core-definitions.md §1 (imports, lines ~47-54) and 01-architecture-layout.md §5 (lines ~124-126)
- **Issue:** 00 and 01 agree on `dataclasses, enum, json, os, sys, uuid, pathlib, datetime`. tech-spec §9 lists `dataclasses, enum, json, uuid, pathlib, hashlib` — adds `hashlib` (used nowhere) and omits `os`, `sys`, `datetime` (all actually required: env/path/`sys.path` seam, ISO-8601 `ts`). tech-spec §9 is the stale outlier.
- **Suggested fix:** Replace tech-spec §9's list with `dataclasses, enum, json, os, sys, uuid, pathlib, datetime`. Drop `hashlib` unless a concrete use exists (e.g. `eval_score` derivation, tech-spec §4.3) — if so, add it to 00/01 with the use stated. (See User Decision below.)
- **References:** 00 §1; 01 §5; tech-spec §9, §4.3
- **Checklist:** CHECK-S (architecture/dependency-graph consistency)

### V-008: TRACEABILITY matrix mis-references REQ-API-01 ("Also in" 05 §7 should be 05 §8)
- **Severity:** error
- **Location:** TRACEABILITY.md line ~37 (REQ-API-01 row, "Also in" column)
- **Issue:** Cites `05 §7` (which is the TQ-1 / `RECALL_TOOL_NAME` mirror, covering REQ-RECALL-01/REQ-MAINT-01), not REQ-API-01. The actual coverage is `05 §8` ("Consumers of the public surface (REQ-API-01)"); 05's own coverage table maps REQ-API-01 → §8. Looks copied from the adjacent REQ-MAINT-01 row.
- **Suggested fix:** Change the REQ-API-01 "Also in" entry from `00 §6, 05 §7` to `00 §6, 05 §8`.
- **References:** 05 §8 + its internal coverage table; TRACEABILITY.md lines ~37, ~43
- **Checklist:** CHECK-S (internal cross-references resolve; TRACEABILITY accuracy)

### V-009: REQ-DEF-08 inherited-requirement row lacks a resolvable spec-section pointer
- **Severity:** improvement
- **Location:** TRACEABILITY.md line ~50 (Inherited/external requirements table, REQ-DEF-08 row)
- **Issue:** REQ-DEF-08 (the pillar's fixed 7-dimension set) is genuinely covered — realized in 00-core-definitions.md §3 (`RouteTask` + the "REQ-DIM-01 dimension coverage" note, lines ~172-178), inherited via REQ-DIM-01 — so it is **NOT a coverage gap** (this resolves the validator's "TRACEABILITY-only" flag). But the literal token appears only in TRACEABILITY.md, so a section-by-section reader can't resolve it. Navigability nit only.
- **Suggested fix:** Append an explicit "realized in 00 §3 dimension-coverage note" pointer to the REQ-DEF-08 row; optionally add a parenthetical "(REQ-DEF-08 inherited dimension set)" to the 00 §3 note so the ID resolves to a numbered spec section.
- **References:** 00 §3 (lines ~135-178); PRD REQ-DIM-01; TRACEABILITY.md lines ~19, ~50
- **Checklist:** CHECK-S (no requirement covered only by a TRACEABILITY mention)

### V-010: Gated `RecallIntegrationTest` will fail — `handle_recall` returns no hits for the spec's fixture
- **Severity:** error
- **Location:** 06-testing-strategy.md §5.3 (`RecallIntegrationTest`, `_harness_recall`, `write_note`)
- **Issue:** Reproduced empirically: `_harness_recall` prefers `mcp_vault_server.handle_recall` when present (it is). `handle_recall` applies a defense-in-depth scope re-check that drops the freshly-written `knowledge/notes/routing.md` note → `{"results": []}`, so the assertion fails. `memory.recall(...)` (the fallback) DOES return the hit, but is only reached when `handle_recall` is absent. As written, the SC-8 / REQ-RECALL-02 end-to-end test does not pass in the target environment.
- **Suggested fix:** Drive `_harness_recall` through `memory.recall(query)` (verified to return the note; also matches §5.1's SDK-free guidance), or align the note fixture to the `mcp_vault_server` scope layout. Reserve `handle_recall` for an explicitly SDK-gated variant. Re-run to confirm.
- **References:** tools/mcp_vault_server.py:407 (`handle_recall` scope re-check); tools/memory.py:938 (`recall`); PRD SC-8 / REQ-RECALL-02; tech-spec §8
- **Checklist:** CHECK-S (edge/error paths covered; acceptance approach runnable)

### V-011: Tool-access dimension (REQ-DIM-03) has behavioral coverage ONLY in the gated lane
- **Severity:** gap
- **Location:** 06-testing-strategy.md §5.3 (`test_tools_constraint_excludes_non_tool_models`, under `@skipUnless(_RECALL_AVAILABLE)`)
- **Issue:** REQ-DIM-03 is pure routing logic independent of recall availability, yet its only behavioral test lives in the gated `RecallIntegrationTest`. Where the recall seam is unimportable, the whole tool-access dimension goes unverified while the core lane reports green — contradicting the §2 lane table's claim that the core lane covers all routing logic.
- **Suggested fix:** Add a core-lane test (e.g. `ToolAccessDimensionTest`) using a generic required-tool token with `make_policy(local_tools=False)`, asserting a tools-requiring task never selects the non-tools model — independent of recall. Keep the recall-specific end-to-end assertion gated.
- **References:** PRD REQ-DIM-03; 06 §2 lane table, §3.4
- **Checklist:** CHECK-S (each requirement has a verifiable test approach; core-lane completeness)

### V-012: No test loads/validates the SHIPPED default policy `tools/routing_policy.json`
- **Severity:** gap
- **Location:** 06-testing-strategy.md (whole suite uses per-test temp `make_policy()` via `$PAIOS_ROUTING_POLICY`)
- **Issue:** REQ-CFG-01 mandates shipping a real minimal default policy (≥1 frontier + ≥1 local fallback); tech-spec §9 names `tools/routing_policy.json`. Nothing loads/validates the actual shipped file — a broken or fallback-less default would pass the whole suite. SC-1 is only proven against synthetic tables.
- **Suggested fix:** Add a core-lane `ShippedDefaultPolicyTest` that points `$PAIOS_ROUTING_POLICY` at (or loads) `tools/routing_policy.json`, asserts no `PolicyConfigError`, and asserts ≥1 enabled hosted/frontier model and ≥1 enabled trusted local model. This is the one test that must not use `make_policy()`.
- **References:** PRD REQ-CFG-01; tech-spec §9; 06 §3.4
- **Checklist:** CHECK-S (each requirement has a verifiable test approach)

### V-013: Budget/latency/eval-history dimensions (REQ-DIM-01) have no behavioral coverage
- **Severity:** gap
- **Location:** 06-testing-strategy.md §4.12 (`SecretNoContentTest`) — only structural key-presence, no behavioral test
- **Issue:** REQ-DIM-01 (P0) requires inspecting context/cost/latency budget and reliability/eval-history. The suite only asserts these keys appear in the serialized `dimensions` projection, never that any influence the decision; `make_policy()` can't even encode budget/eval-based selection.
- **Suggested fix:** Check 03-routing-engine.md whether v1 actually branches on these. If yes, add a core-lane test that varies one budget dimension and asserts the chosen model changes. If they're accepted-but-pass-through in v1 (plausible — §6 defers the eval-history loop), state that explicitly in §6 "Coverage targets" so the absent behavioral test is recorded as intentional. (See User Decision below.)
- **References:** PRD REQ-DIM-01 (+ §6 out-of-scope eval loop); 03-routing-engine.md; 06 §3.4
- **Checklist:** CHECK-S (each requirement has a verifiable test approach)

### V-014: `test_decision_path_imports_no_provider_sdk` asserts on process-global `sys.modules`
- **Severity:** improvement
- **Location:** 06-testing-strategy.md §4.13 (`PerformanceTest.test_decision_path_imports_no_provider_sdk`)
- **Issue:** Asserts `openai/anthropic/httpx/requests` absent from `sys.modules` to prove the router imports no SDK. But `sys.modules` is process-global and §5.1 imports `mcp_vault_server` unconditionally at module load; `mcp_vault_server` guards an MCP SDK import whose tree pulls in `httpx`. Passes today (SDK not installed), but if the MCP SDK is ever installed the §5.1 probe seeds `httpx` and this assertion false-fails despite `model_routing` itself being clean.
- **Suggested fix:** Scope the check to the router's own import graph — spawn a fresh interpreter importing only `model_routing` (`subprocess` + `python3 -c "..."`), or inspect `model_routing`'s direct import graph rather than global `sys.modules`.
- **References:** 06 §5.1; tools/mcp_vault_server.py:31-37 (guarded SDK seam); PRD REQ-MAINT-01
- **Checklist:** CHECK-S (test approach robust / non-flaky)

### V-015: Shared audit.log gains a second cross-process writer; rotate/append concurrency posture not made explicit
- **Severity:** improvement
- **Location:** 05-audit-and-integration.md §9 (conflict scan) and §4 (failure mode)
- **Issue:** `_audit_route` appends to the same `audit.log` and calls the same `_rotate_audit()` as `memory._audit`. `memory._rotate_audit` (tools/memory.py:1652) scopes the concurrent read-modify-write race OUT (C-5: "a lost line is non-fatal"), an assumption made when `memory.py` was the sole producer. model-routing adds a second, possibly-different-process producer, so one process can `os.replace`-rotate while another appends. §9 only addresses field-shape/op-discrimination coexistence and §4 only single-call `OSError` — neither acknowledges the inherited cross-producer race. Not a contradiction (best-effort posture is consistent), but an implementer could assume coexistence is fully safe.
- **Suggested fix:** Add a sentence to 05 §9 (or its WARNING) stating the route writer inherits memory.py's C-5 posture (concurrent append/rotate across producers out of scope; lost line non-fatal, acceptable because `route()` performs no egress per §4; no new locking added).
- **References:** tools/memory.py:1652-1672, 1644-1649; 05 §2/§4/§9
- **Checklist:** CHECK-S (integration — shared-surface / coexistence correctness)

---

## Fix Execution Plan

### User Decisions Required (resolved 2026-06-28 — user chose "Run forge-fix now", applying plan-recommended defaults)
1. **[RESOLVED → engine-resolves]** **Engine↔gate hand-off direction (governs V-002, V-003, V-005, V-006).** Does the
   **engine** resolve candidate ids → `ModelEntry` and apply `exclude` before the gate
   (gate stays pure over `list[ModelEntry]`, no `policy`/`exclude` params — matches 04's
   stated design)? Or does the **gate** take `list[str]` + `policy` + `exclude` and
   resolve/filter internally? **Recommended: engine-resolves** — preserves 04's
   gate-purity claims with the least rewriting and keeps the safety floor unit-testable.
   Steps 2 below assume engine-resolves.
2. **[RESOLVED → drop `hashlib`]** **`hashlib` use (V-007).** Is `hashlib` actually needed (e.g. hash-derived
   `eval_score`, tech-spec §4.3)? If yes → add to 00/01 import lists with the use stated;
   if no → remove from tech-spec §9.
3. **[RESOLVED → document as pass-through]** **Budget/eval-history branching in v1 (V-013).** Confirmed against 03 §5.2: the budget hook is an explicit named pass-through in v1; document the absent behavioral test as intentional in 06 §6. Does the v1 routing engine branch on
   budget/latency/eval-history (→ add behavioral test) or treat them as
   accepted-but-pass-through metadata (→ document as intentional in §6)?

### Execution Steps

#### Step 1: Fix `resolve_candidates` argument order — V-001
- **Files:** 03-routing-engine.md (§2 step d, §2 diagram, §8 body, §Dependencies)
- **Action:** Change all `resolve_candidates(policy, rtier, task.task_type)` → `resolve_candidates(policy, task.task_type, rtier)`; fix §Dependencies prose to `(policy, task_type, tier)` to match 02 §6.
- **Depends on:** none

#### Step 2: Reconcile the engine↔gate hand-off — V-002, V-003, V-005, V-006 (engine-resolves direction)
- **Files:** 03-routing-engine.md (§2, §5, §7.1, §8, §Dependencies); 02-policy-config.md (§1.4 if adding accessor); 04-egress-gate.md (§6 docstring only if needed)
- **Action:** (a) In 03 §5 apply `exclude` filtering and resolve surviving ids → `ModelEntry` via `policy.model_index`; update `_filter_by_dimensions` return type; change `policy.model(m)` to `policy.model_index[m]` (or add `Policy.model()` in 02 §1.4 and use it consistently). (b) In 03 §2 step (f) and §8 change the gate call to `_apply_egress_gate(rtier, candidates, frontier_candidate=<resolved ModelEntry>, approved_model=approved_model)` — drop `policy=`/`exclude=`. (c) Add an engine step resolving `defaults[rtier].frontier_candidate` (with any `by_task_type` override) → `ModelEntry`. (d) Update 03 §7.1 to state `exclude` is applied by the engine before the gate (consistent with 04 §9).
- **Depends on:** Step 1 (same call sites); User Decision 1

#### Step 3: Fix `GateResult` field references in `_build_decision` — V-004
- **Files:** 03-routing-engine.md §9
- **Action:** `outcome=_OUTCOME_FOR[gate.verdict]` → `outcome=gate.outcome`; `gate=gate.verdict` → `gate=gate.gate`; remove `_OUTCOME_FOR`; fix docstring mapping.
- **Depends on:** none

#### Step 4: Reconcile stdlib dependency lists — V-007
- **Files:** tech-spec.md §9 (and 00 §1 / 01 §5 only if `hashlib` confirmed)
- **Action:** Replace tech-spec §9 list with `dataclasses, enum, json, os, sys, uuid, pathlib, datetime`; remove `hashlib` unless User Decision 2 confirms it (then add to 00/01 with stated use).
- **Depends on:** User Decision 2

#### Step 5: Correct TRACEABILITY cross-references — V-008, V-009
- **Files:** TRACEABILITY.md (and optionally 00-core-definitions.md §3)
- **Action:** Line ~37: REQ-API-01 "Also in" `00 §6, 05 §7` → `00 §6, 05 §8`. Line ~50: append "realized in 00 §3 dimension-coverage note" to the REQ-DEF-08 row; optionally add "(REQ-DEF-08 inherited dimension set)" to the 00 §3 note.
- **Depends on:** none

#### Step 6: Fix and harden the testing strategy — V-010, V-011, V-012, V-013, V-014
- **Files:** 06-testing-strategy.md (§5.3, §5.1, §4 new subsections, §4.13, §6)
- **Action:** (V-010) Route `_harness_recall` through `memory.recall(query)` instead of preferring `handle_recall`; update §5.1. (V-011) Add an ungated core-lane tool-access test with `make_policy(local_tools=False)`. (V-012) Add `ShippedDefaultPolicyTest` loading `tools/routing_policy.json` and asserting the REQ-CFG-01 floor. (V-013) Per User Decision 3, add a budget-dimension behavioral test OR document the pass-through in §6. (V-014) Rewrite `test_decision_path_imports_no_provider_sdk` to check the router's own import graph in isolation (subprocess importing only `model_routing`).
- **Depends on:** User Decision 3 (for the V-013 portion)

#### Step 7: Make the inherited audit-log concurrency posture explicit — V-015
- **Files:** 05-audit-and-integration.md §9
- **Action:** Add a sentence noting the route writer inherits memory.py's C-5 posture (concurrent append/rotate across producers out of scope; lost line non-fatal, acceptable because `route()` performs no egress; no new locking).
- **Depends on:** none

---

## Checks That Passed (for the record)
- Deterministic traceability validator: 33 requirements, 0 uncovered, 0 orphaned.
- Enum definitions (`TaskType`, `Outcome`, `GateOutcome`), `SensitivityTier` reuse, the
  `RouteTask`/`RoutingDecision`/`RouteAuditRecord` field sets, and the error hierarchy are
  internally consistent across 00 / tech-spec / 04 / 05 and match the PRD verbatim.
- File layout is faithful to the flat `tools/` paios convention (no packages, single-module
  decomposition, additive-only `forge.config.json` change); repo-fact line citations
  (memory.py / mcp_vault_server.py symbols) all resolved.
- Integration interfaces all resolve against shipped code: `_audit_route` mirrors
  `memory._audit`; `handle_recall`/`RECALL_TOOL_NAME` citations correct; epic-manifest
  `dependsOn`/`exposes`/`consumes` for model-routing and downstream `deployment-interface`
  all match the specs.
- ~20 TRACEABILITY matrix section references spot-checked and resolve (only V-008 wrong);
  SC-1..SC-13 and TQ resolution references resolve.

---

## Fix Progress

- Step 1: [APPLIED] 2026-06-28 — V-001: aligned `resolve_candidates` to canonical `(policy, task_type, tier)` in 03 §2 diagram, §8 body, and §Dependencies.
- Step 2: [APPLIED] 2026-06-28 — V-002/V-003/V-005/V-006 (engine-resolves direction, matching 04's existing contract): 03 now applies `exclude` and resolves candidate ids → `list[ModelEntry]` via `policy.model_index` before the gate, resolves `frontier_candidate` via `_resolve_frontier`, and calls `_apply_egress_gate(rtier, entries, frontier_candidate=…, approved_model=…)` (no `policy`/`exclude` params). Updated §2 prose+diagram, §5 (`policy.model` → `policy.model_index`), §7.1 (engine pre-filters exclude), §8 body+notes, §Dependencies. 04 unchanged (already canonical).
- Step 3: [APPLIED] 2026-06-28 — V-004: 03 §9 `_build_decision` now uses `gate.outcome`/`gate.gate`; removed undefined `_OUTCOME_FOR`/`gate.verdict`.
- Step 4: [APPLIED] 2026-06-28 — V-007: tech-spec §9 stdlib list reconciled to `dataclasses, enum, json, os, sys, uuid, pathlib, datetime`; dropped `hashlib`; added canonical cross-ref.
- Step 5: [APPLIED] 2026-06-28 — V-008: TRACEABILITY REQ-API-01 "Also in" `05 §7`→`05 §8`. V-009: REQ-DEF-08 row points to 00 §3 dimension-coverage note; added "(inherited REQ-DEF-08 dimension set)" to that note in 00 §3.
- Step 6: [APPLIED] 2026-06-28 — V-010: 06 `_harness_recall` now uses `memory.recall` (not `handle_recall`); §5.1 WARNING replaced with the resolved decision. V-011: added core-lane `ToolAccessDimensionTest` (§4.15). V-012: added `ShippedDefaultPolicyTest` (§4.16). V-013: documented budget/eval as intentional v1 pass-through in §6. V-014: rewrote `test_decision_path_imports_no_provider_sdk` to probe a fresh subprocess importing only `model_routing`.
- Step 7: [APPLIED] 2026-06-28 — V-015: added an "Inherited concurrency posture (explicit)" note to 05 §9 stating the route writer inherits memory.py's C-5 out-of-scope/lost-line-non-fatal stance, acceptable because route() performs no egress, with no new locking.

All 15 findings addressed.
