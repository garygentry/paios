# Verification Report: deployment-interface (tech)

Date: 2026-07-01
Pipeline Stage: forge-verify-tech
Artifacts Reviewed: PRD.md, tech-spec.md; source seams in tools/memory.py, tools/model_routing.py, tools/mcp_vault_server.py

Executed 17 of 17 checks (CHECK-T01..T17). Results: 13 pass, 4 fail, 0 n/a.

Seam verification: every import path, function, and type named in the tech-spec was
checked against the actual source and confirmed present and importable —
`mcp_vault_server.handle_recall`, `RecallEnvelope`, `VaultServerError` subclasses;
`model_routing.route`/`get_policy`/`Policy.model_index`/`ModelEntry{hosted,trusted,enabled}`/`Outcome`/`TaskType`/`RECALL_TOOL_NAME`;
`memory.SensitivityTier`/`RecallResult`/`_audit_path`/`_rotate_audit`/`_render_note`/`slug`/`vault_root`/`build_parser`.
No `error`-severity "phantom seam" findings.

## Summary
- Total findings: 5
- Gaps: 2
- Inconsistencies: 1
- Improvements: 2
- Errors: 0

## Findings

### V-001: Approval-denied / needs_approval egress produces no `op:"invoke"` audit record
- **Severity:** inconsistency
- **Location:** tech-spec.md §3.1 (pipeline steps 4–5) vs §3.8 (per-invocation audit) and §3.4 (approval boundary)
- **Issue:** REQ-INV-06 (PRD §4.3) requires that *every* invocation attempt "including refusals and approval-required outcomes MUST produce an audit record," and §3.8 declares the `op:"invoke"` record's `outcome` ∈ `{sent, refused, needs_approval}`. But the orchestration in §3.1 resolves approval in `operator_flow` at **step 4 (before** step 5's `invoke()` call), and §3.8 states the `op:"invoke"` record is written **by `model_invocation.invoke()`**. When the approver **denies** a sensitive-egress approval at step 4, `invoke()` is never called, so no `op:"invoke"` record is written for that egress-stage refusal — contradicting REQ-INV-06 and Success Criterion 4 ("every invocation attempt, including refusals, produces exactly one audit record"). Correspondingly, the `needs_approval` outcome value in §3.8's record is **unreachable**: since approval is resolved in `operator_flow` before `invoke()`, `invoke()` never itself observes a `needs_approval` state. §7 hedges this as "recorded as an `op:"invoke"` audit record (for egress-stage refusals)" without resolving which component writes it.
- **Suggested fix:** Specify explicitly which component writes the audit record for an approval-denied sensitive egress. Either (a) have `operator_flow` write the `op:"invoke"` record with `outcome:"refused"` / `"needs_approval"` on the denied/pending-approval path (reusing the same `_rotate_audit`/`_audit_path` writer and `corr_id`), or (b) route the approval decision *through* `invoke()` (pass the `approver`/`approved` state in and let `invoke` emit the single record for all three outcomes). Update §3.1, §3.4, and §3.8 so exactly one `op:"invoke"` record is guaranteed for approval-required and approval-denied outcomes, not just for the fail-closed re-check inside `invoke()`.
- **References:** PRD REQ-INV-06, REQ-ERR-02, Success Criterion 4; tech-spec §3.1, §3.4, §3.8, §7
- **Checklist:** CHECK-T03, CHECK-T10, CHECK-T16

### V-002: Importable seam (`drive_task`) input validation for REQ-ERR-01/REQ-OP-06 is under-specified
- **Severity:** gap
- **Location:** tech-spec.md §2.3 (CLI surface & importable seam), §7 (error handling)
- **Issue:** REQ-OP-06 requires a missing/unknown tier to be rejected (REQ-ERR-01), and REQ-OP-02 requires the agent-harness seam to exercise the **same** path as the CLI. The spec enforces tier/task_type validity via **argparse `choices=`** (§2.3), but argparse only guards the CLI. `drive_task(task, tier, task_type, ...)` is called directly by agents (REQ-OP-02) and bypasses argparse entirely. §7 mentions "explicit guards for empties" but does not specify that the seam itself validates: empty/blank `task`, a `tier`/`task_type` not a member of the canonical enums, or an empty `recall_query`. Nothing guarantees an agent passing a malformed tier is rejected before recall/route (REQ-ERR-01, REQ-OP-06 "caller-declared, never inferred").
- **Suggested fix:** Add to §2.3/§7 that `drive_task` performs up-front validation independent of argparse: reject a blank `task` and coerce/validate `tier`/`task_type` against `SensitivityTier`/`TaskType` membership (raising `OperatorFlowError`/`RecallStageError`-family with `.code`), so both the CLI and agent seam reject malformed input identically before any recall or route call.
- **References:** PRD REQ-OP-02, REQ-OP-06, REQ-ERR-01; tech-spec §2.3, §7
- **Checklist:** CHECK-T03, CHECK-T10

### V-003: `api_key` sourcing in `invoke()`/`Transport.send` is unspecified — hermetic-suite tension with REQ-TEST-01
- **Severity:** improvement
- **Location:** tech-spec.md §3.7 (Transport protocol + `invoke` signature), §3.8, §9
- **Issue:** `Transport.send(*, model, prompt, api_key: str)` requires an `api_key` argument, but the spec never states **where `invoke()` obtains it** or that it is skipped for the fake/non-egress path. If `invoke()` reads `ANTHROPIC_API_KEY` from env unconditionally to satisfy the `send` signature, the default hermetic suite (REQ-TEST-01, "zero network access") would either require the env var to be set or hit a missing-key error even when using the injected fake transport — the fake transport needs no key. REQ-SEC-03 also demands the key never reach an error message; an unset-key error path is a leak-adjacent risk if not designed.
- **Suggested fix:** State in §3.7 that `invoke()` reads the credential (env-only) **lazily, only when egress is actually permitted and about to occur** (after the §3.5 re-check passes and only for a `hosted`/egress transport), and that for a non-egress verdict or an injected fake transport no key is read. Clarify that `api_key` may be `""`/unused for the fake transport in the default suite so REQ-TEST-01 holds without `ANTHROPIC_API_KEY`.
- **References:** PRD REQ-TEST-01, REQ-SEC-03, REQ-INV-04; tech-spec §3.7, §3.8
- **Checklist:** CHECK-T14, CHECK-T16

### V-004: Minor source-citation imprecisions in seam references
- **Severity:** improvement
- **Location:** tech-spec.md §3.5 ("verified public in `model_routing.py:144`") and §6 integration table (`memory._audit_path` `memory.py:544`)
- **Issue:** The seams exist and are public, but two line citations point slightly off: §3.5 cites `model_routing.py:144` for `Policy.model_index[id].{hosted,trusted,enabled}` — line 144 is the start of `class ModelEntry` (which defines `hosted`/`trusted`/`enabled` at 148–151); the `model_index` dict itself lives on `class Policy` at line 172. §6 cites `memory._audit_path` at `memory.py:544` but the `def _audit_path` is at line 543. These are cosmetic but the tech-spec presents them as "verified" line anchors, so drift is worth correcting to keep the citations trustworthy for the implementer.
- **Suggested fix:** Update §3.5 to cite `Policy` (`model_routing.py:172`) for `model_index` and `ModelEntry` (`:144`, fields `:148–151`) for the boolean flags; correct `_audit_path` to `memory.py:543`.
- **References:** tools/model_routing.py:144/172, tools/memory.py:543
- **Checklist:** CHECK-T05

### V-005: Re-routed decision after approval hand-back has no non-`ROUTED` handling
- **Severity:** gap
- **Location:** tech-spec.md §3.3 (routing outcomes table, `NEEDS_APPROVAL` row) and §3.1 step 4
- **Issue:** On approval the flow re-calls `route(task, tier, approved_model=decision.candidate_model)` and "expect ROUTED." The spec does not describe what happens if that re-call returns `REFUSED` or `NEEDS_APPROVAL` again (e.g., the approved model became disabled between calls, or policy reloaded). "Expect ROUTED" is an assumption, not a handled branch. While the §3.5 fail-closed re-check inside `invoke()` would ultimately prevent unsafe egress, the operator-facing refusal surfacing and audit (REQ-ERR-02) for this post-approval non-ROUTED case is unspecified.
- **Suggested fix:** Add a branch to §3.3/§3.1: if the post-approval `route()` re-call does not return `ROUTED`, treat it as a surfaced refusal (`RouteRefusedError` with the `refusal_reason`), record it per REQ-ERR-02, and do not invoke.
- **References:** PRD REQ-ERR-02, REQ-INV-03; tech-spec §3.1, §3.3, §3.5
- **Checklist:** CHECK-T10, CHECK-T16

## Fix Execution Plan

### User Decisions Required
- **V-001 — RESOLVED (2026-07-01):** the user chose option **(a) `operator_flow` writes it**. On the approval-denied / pending path, `operator_flow` writes the `op:"invoke"` record with `outcome:"refused"` / `"needs_approval"`, reusing `memory._rotate_audit`/`_audit_path` and the same `corr_id`; `invoke()` stays egress-only and writes the record only for the paths it actually reaches (`sent`, and `refused` for its own fail-closed re-check). Apply Step 1 with this locus.

### Execution Steps

#### Step 1: Resolve the invocation-audit locus (V-001)
- **Files:** specs/paios-daily-driver/deployment-interface/tech-spec.md (§3.1, §3.4, §3.8, §7)
- **Addresses:** V-001
- **Checklist:** CHECK-T03, CHECK-T10, CHECK-T16
- **Action:** Per the user's decision, rewrite §3.8 (and reconcile §3.1 step 4/5 + §3.4) so exactly one `op:"invoke"` record is guaranteed for `sent`, `refused` (including approval-denied egress), and `needs_approval`. Make the `needs_approval` outcome value reachable by the component that actually writes the record. Update §7's parenthetical so egress-stage AND approval-stage refusals are both covered.
- **Depends on:** User decision above
- **Rationale:** This is the highest-severity correctness gap and it reshapes the audit/approval prose the other steps sit near.

#### Step 2: Specify seam-level input validation and post-approval refusal handling (V-002, V-005)
- **Files:** tech-spec.md (§2.3, §3.1, §3.3, §7)
- **Addresses:** V-002, V-005
- **Checklist:** CHECK-T03, CHECK-T10, CHECK-T16
- **Action:** Add explicit `drive_task` validation of `task`/`tier`/`task_type` independent of argparse (V-002); add the non-`ROUTED`-after-approval refusal branch (V-005).
- **Depends on:** none

#### Step 3: Clarify credential sourcing (V-003)
- **Files:** tech-spec.md (§3.7, §3.8)
- **Addresses:** V-003
- **Checklist:** CHECK-T14, CHECK-T16
- **Action:** State that `invoke()` reads `ANTHROPIC_API_KEY` lazily only on the actual-egress path and that the fake transport needs no key, preserving REQ-TEST-01 hermeticity.
- **Depends on:** none

#### Step 4: Correct source-line citations (V-004)
- **Files:** tech-spec.md (§3.5, §6)
- **Addresses:** V-004
- **Checklist:** CHECK-T05
- **Action:** Fix the `model_index`/`ModelEntry` and `_audit_path` line references.
- **Depends on:** none

## Fix Progress
- Step 1: [APPLIED] 2026-07-01 — V-001: §3.8 write-locus table (operator_flow writes op:"invoke" for approval-denied/needs_approval; invoke() for sent/re-check-refused); reconciled §3.1 step 4, §3.4, §7.
- Step 2: [APPLIED] 2026-07-01 — V-002: added drive_task seam-level validation (blank task/recall_query, non-member tier/task_type) in §2.3 + §7. V-005: §3.3 NEEDS_APPROVAL row + §3.1 now handle non-ROUTED post-approval re-route as surfaced RouteRefusedError.
- Step 3: [APPLIED] 2026-07-01 — V-003: §3.7 now specifies lazy, egress-only credential sourcing; fake transport needs no key (REQ-TEST-01 hermetic).
- Step 4: [APPLIED] 2026-07-01 — V-004: corrected citations — Policy.model_index :172, ModelEntry :144/:148–151 (§3.5, §6); _audit_path :543 (§6).
