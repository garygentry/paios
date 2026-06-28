# Verification Report: model-routing (tech)

- **Date:** 2026-06-28
- **Pipeline Stage:** forge-2-tech (v1)
- **Artifacts Reviewed:** PRD.md (v2), tech-spec.md (v1), tools/memory.py, tools/mcp_vault_server.py, meta/security-posture.md, specs/paios-daily-driver/epic-manifest.json
- **Checks Executed:** 15 of 15 (CHECK-T01..T15) — 12 pass, 3 fail, 0 not-applicable

## Summary

- Total findings: 6
- Gaps: 2 · Inconsistencies: 2 · Improvements: 2 · Errors: 0

**Integration-accuracy (the #1 risk):** every verbatim-cited symbol, line number, and value
checked out against live source — `SensitivityTier` (memory.py:56), `_audit_path()` (542),
`_rotate_audit()` (1652), `_audit()` (1608), `AUDIT_MAX_BYTES`/`AUDIT_KEEP_LINES` (143-144),
`RECALL_TOOL_NAME="vault_recall"` (mcp_vault_server.py:113), VaultServerError `.code` pattern, and
security-posture §1 tier taxonomy + trusted/no-retention. **No leftover references** to the
abandoned "_audit_route in memory.py / RouteAuditRecord in memory.py" approach — §1.2/§4.3/§6.1/§9
consistently place them in `model_routing.py`. Epic contracts (exposes/consumes/dependsOn) honored.

## Findings

### V-001: "Missing/unknown tier" splits between raise and fail-closed with no operational predicate
- **Severity:** inconsistency
- **Location:** tech-spec.md §3.11 and §7 (Error Handling table), row "Missing/unknown tier (call-shape error) → raise `RouteInputError`"
- **Issue:** The spec routes a missing/unknown tier two contradictory ways. §7's table says raise `RouteInputError`; §3.11/§3.5 say a missing/unknown tier reaching the gate is REQ-GATE-05 fail-closed (local-only/refuse **+ audit record**), not an exception. The distinguishing criterion ("malformed call shape" vs "uncertain tier") is never operationalized — both cases are a missing/unknown tier, and no concrete predicate (`tier is None` vs `tier not in SensitivityTier` vs `not isinstance(...)`) is given. This threatens SC-10 (missing/unknown tier → local-only/refusal **and records it**): if the implementer raises on `tier=None`, no record is produced and REQ-OBS-01 audit-completeness is violated. REQ-ERR-01 and REQ-GATE-05/SC-10 are in genuine tension and unresolved.
- **Suggested fix:** Define the exact predicate in §3.11 and the §7 table. Recommended: only a **structurally malformed call** (`task` not a `RouteTask`, or `task_type` absent/out-of-enum) raises `RouteInputError`; **any** tier-value problem — `None`, wrong type, or out-of-enum — is REQ-GATE-05 fail-closed (most-restrictive local-only/refuse) **with an audit record**, never raised. If the team instead wants missing-tier to raise, that contradicts SC-10 and the PRD must be revisited — flag for user decision.
- **References:** REQ-ERR-01, REQ-GATE-05, REQ-OBS-01, SC-10; tech-spec §3.5, §3.11, §7
- **Checklist:** CHECK-T10, CHECK-T03

### V-002: Best-effort audit write contradicts "audit completeness is a hard property"
- **Severity:** inconsistency
- **Location:** tech-spec.md §3.10, §3.11, §6.1, §7 (last row)
- **Issue:** REQ-AUDIT-01 ("no silent routing"), REQ-OBS-01 ("audit completeness is a **hard property**: no route call may complete without a record"), and SC-5 make completeness a guarantee. The spec, mirroring `memory.py`'s `_audit`, makes the write best-effort: on `OSError` it warns to stderr and `route()` still returns a decision — so a call can complete with no record, exactly what REQ-OBS-01 forbids. The spec copies the recall-observability precedent without acknowledging that routing's requirement is deliberately stricter.
- **Suggested fix:** Reconcile explicitly. Either (a) justify the relaxation — "route() is decide-only; no egress has occurred at decision time, so a lost audit line never corresponds to an unaudited egress; the caller must not act on a decision whose audit failed" — and soften REQ-OBS-01's "hard property" wording via a PRD note; or (b) make audit-write failure **fail-closed** for `routed`/`needs_approval` outcomes (raise or downgrade to `refused`) so no actionable decision escapes unrecorded, keeping best-effort only for already-`refused` outcomes. Pick one and state it.
- **References:** REQ-AUDIT-01, REQ-OBS-01, SC-5; tech-spec §3.10, §3.11, §6.1, §7
- **Checklist:** CHECK-T03, CHECK-T10, CHECK-T02

### V-003: REQ-OBS-01 has no explicit tech-decision trace
- **Severity:** gap
- **Location:** tech-spec.md — throughout (no citation of REQ-OBS-01)
- **Issue:** Every other P0 requirement is cited by ID against a decision, but REQ-OBS-01 is never referenced. It is implicitly covered by the REQ-AUDIT-01 discussion, but with V-002 unresolved the strongest completeness guarantee has no owning decision. CHECK-T03 wants every P0 requirement to have a corresponding tech decision or explicit deferral.
- **Suggested fix:** Add a REQ-OBS-01 citation where audit completeness is decided (§4.3 or §5), tied to the V-002 resolution (the "exactly one record per call, including refusals/approval" structural guarantee plus the failure-mode policy).
- **References:** REQ-OBS-01; tech-spec §4.3, §5
- **Checklist:** CHECK-T01, CHECK-T03

### V-004: `eval_history` free dict is an unbounded REQ-AUDIT-04 secret-leak surface
- **Severity:** gap
- **Location:** tech-spec.md §3.2 (`RouteTask.eval_history: dict | None`), §4.1 (`RoutingDecision.dimensions: dict`), §4.3 (`RouteAuditRecord.dimensions`)
- **Issue:** `eval_history` is a caller-supplied free-form `dict` the policy "may read," and `dimensions` (persisted to the audit record) includes the "eval snapshot." REQ-AUDIT-04 mandates that a `secret`-tier record contains **no context material whatsoever** and that `dimensions` carry only non-content metadata. Nothing bounds what a caller may stuff into `eval_history`, so content could be persisted to `audit.log`, violating REQ-AUDIT-04 / SC-13. TQ-2 acknowledges the key set must be "enumerated and asserted content-free" but defers it, leaving a P0 floor un-enforced at tech-spec level.
- **Suggested fix:** State in §4.3 that the audit `dimensions` field is built from a **fixed allow-list of scalar keys** (`context_budget`, `cost_budget`, `latency_budget_ms`, `requires_tools`, plus a bounded eval-history summary such as a score/id), never the raw `eval_history` dict, and that this projection applies for all tiers (mandatory for `secret`). Promote TQ-2 from "deferred" to a stated v1 constraint.
- **References:** REQ-AUDIT-04, SC-13; tech-spec §3.2, §4.1, §4.3, §10 TQ-2
- **Checklist:** CHECK-T12, CHECK-T10

### V-005: `by_task_type` overrides not explicitly stated to pass through the egress gate
- **Severity:** improvement
- **Location:** tech-spec.md §4.2 (`by_task_type` overrides `defaults`)
- **Issue:** §3.5 applies the gate "after dimension filtering and before a decision is returned," which structurally covers `by_task_type`, but §4.2 introduces per-task-type overrides without stating that a `sensitive`/`secret` override entry is still gated. A future editor adding a `by_task_type` `secret` override pointing at a hosted model could believe it overrides the floor. REQ-SEC-01 defense-in-depth is only safe if the gate is unconditionally last.
- **Suggested fix:** Add to §4.2 (and/or §3.5): "`by_task_type` and `defaults` only propose candidates; the egress gate (§3.5) is applied unconditionally to the resolved candidate set, so no policy table entry — default or per-task-type — can route `secret` to a hosted model or bypass the `sensitive` approval gate."
- **References:** REQ-GATE-01, REQ-SEC-01; tech-spec §3.5, §4.2
- **Checklist:** CHECK-T02, CHECK-T08

### V-006: §6.4 "no source file is modified" understates the `forge.config.json` change
- **Severity:** improvement
- **Location:** tech-spec.md §6.4 vs §2 Public API (`forge.config.json` typeCheckCommand extension)
- **Issue:** §2 specifies a real edit to a tracked file (`forge.config.json`), but §6.4's blanket "no source file is modified" can read as if nothing existing changes — the kind of statement an impl-stage agent relies on for CHECK-T08. The two are reconcilable (config vs source) but the wording is loose.
- **Suggested fix:** Reword §6.4 to: "no existing **source/runtime** module is modified; the only edits to existing files are the additive `forge.config.json` `typeCheckCommand` extension (§2) and the appended `op:"route"` line to the shared `audit.log`."
- **References:** tech-spec §2, §6.4
- **Checklist:** CHECK-T08, CHECK-T15

## Fix Execution Plan

### User Decisions Required
- **V-001 [RESOLVED 2026-06-28]:** Adopted the recommended contract — only a structurally malformed
  call (`task` not a `RouteTask`, or out-of-enum/missing `task_type`) raises `RouteInputError`; any
  tier-value problem (`None`, wrong type, out-of-enum) fails closed (most-restrictive local-only/
  refuse) **with an audit record**, never raised. Satisfies SC-10/REQ-OBS-01.
- **V-002 [RESOLVED 2026-06-28]:** Adopted option (a) — best-effort audit *persistence* justified by
  decide-only semantics (no egress at decision time, so a lost line never corresponds to an
  unaudited egress); the record is still *produced* on every path. REQ-OBS-01 read as "the code
  path always produces a record." Added explicit §4.4 reconciliation + REQ-OBS-01/REQ-AUDIT-01
  citations.

### Execution Steps

#### Step 1: Resolve the tier-handling contract
- **Files:** tech-spec.md (§3.11, §7 table)
- **Addresses:** V-001 · **Checklist:** CHECK-T10, CHECK-T03
- **Action:** Replace the fuzzy "call-shape vs uncertain tier" distinction with a concrete predicate per the user decision. Default: raise `RouteInputError` only when `task`/`task_type` is structurally malformed; treat `tier is None`, wrong type, or out-of-enum tier as REQ-GATE-05 fail-closed (local-only/refuse) **with an audit record**. Update the §7 row so "missing/unknown tier" maps to "fail closed + record (REQ-GATE-05)", not "raise."
- **Depends on:** User decision on V-001

#### Step 2: Reconcile audit completeness with best-effort write, add REQ-OBS-01 trace
- **Files:** tech-spec.md (§3.10, §3.11, §4.3, §5, §6.1, §7)
- **Addresses:** V-002, V-003 · **Checklist:** CHECK-T03, CHECK-T10, CHECK-T01
- **Action:** Add a subsection (§4.3 or §5) deciding the audit-failure mode per the user decision and citing REQ-OBS-01 + REQ-AUDIT-01 by ID. If fail-closed (b), scope the "best-effort, never propagated" wording in §3.11/§6.1/§7 to already-`refused` outcomes only.
- **Depends on:** User decision on V-002

#### Step 3: Bound the audit `dimensions` projection
- **Files:** tech-spec.md (§4.3, §10 TQ-2)
- **Addresses:** V-004 · **Checklist:** CHECK-T12, CHECK-T10
- **Action:** State that the audit/`RoutingDecision` `dimensions` field is a fixed allow-list of scalar metadata keys, never the raw `eval_history` dict, applied for all tiers and mandatory for `secret`. Promote TQ-2 to a stated v1 constraint.
- **Depends on:** none

#### Step 4: Gate-universality and config-change wording clarifications
- **Files:** tech-spec.md (§3.5, §4.2, §6.4)
- **Addresses:** V-005, V-006 · **Checklist:** CHECK-T02, CHECK-T08, CHECK-T15
- **Action:** Add the "gate is applied unconditionally to the resolved candidate set; no policy entry can bypass it" sentence to §3.5/§4.2 (V-005). Reword §6.4 to acknowledge the additive `forge.config.json` edit and the `audit.log` append as the explicit changes to existing files (V-006).
- **Depends on:** none

## Fix Progress
- Step 1: [APPLIED] 2026-06-28 — V-001: §3.11 + §7 table now define the hard predicate (malformed call → raise `RouteInputError` no record; any tier-value problem → REQ-GATE-05 fail-closed + audit record).
- Step 2: [APPLIED] 2026-06-28 — V-002/V-003: added §4.4 "Audit completeness — failure mode" reconciling best-effort persistence with REQ-OBS-01 (decide-only/no-egress justification), cited REQ-OBS-01 + REQ-AUDIT-01; updated §3.10/§6.1/§7 wording to "best-effort persistence; record always produced".
- Step 3: [APPLIED] 2026-06-28 — V-004: §4.3 now specifies `dimensions` as a fixed scalar allow-list (never the raw `eval_history` dict), mandatory for `secret`; TQ-2 promoted to a resolved v1 constraint.
- Step 4: [APPLIED] 2026-06-28 — V-005: §3.5 + §4.2 state the egress gate is applied unconditionally to the resolved candidate set (no policy entry can bypass it). V-006: §6.4 reworded to acknowledge the additive `forge.config.json` + `audit.log` edits as the explicit changes to existing files.
