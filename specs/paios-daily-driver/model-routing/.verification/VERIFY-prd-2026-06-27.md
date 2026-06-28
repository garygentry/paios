# Verification Report: model-routing (prd)

- **Date:** 2026-06-27
- **Pipeline Stage:** forge-1-prd complete (verify-prd pending)
- **Mode:** prd
- **Artifacts Reviewed:**
  - `specs/paios-daily-driver/model-routing/PRD.md`
  - `specs/paios-daily-driver/epic-manifest.json` (charter: model-routing)
  - `architecture/pillars/4-model-routing.md`
  - `meta/security-posture.md`

**Checks Executed:** 15 of 15 (10 pass, 5 fail, 0 n/a)

Per-check results:
- CHECK-P01 template sections populated — pass
- CHECK-P02 no TBD/TODO — pass
- CHECK-P03 out-of-scope specific — pass
- CHECK-P04 open questions actionable — pass
- CHECK-P05 success criteria measurable/verifiable — fail (V-004, V-006)
- CHECK-P06 unique REQ IDs — pass
- CHECK-P07 every REQ has priority — pass
- CHECK-P08 testable — pass
- CHECK-P09 no leaked tech decisions — pass (minor: V-008)
- CHECK-P10 user stories cover actors — pass (harness, operator, auditor, maintainer)
- CHECK-P11 NFRs quantified — fail (V-005)
- CHECK-P12 security explicit — fail (V-001, V-002, V-007)
- CHECK-P13 constraints distinguish mandate vs preference — pass
- CHECK-P14 implicit requirements surfaced — fail (V-001, V-002, V-003)
- CHECK-P15 requirement conflicts/tensions — pass

**Clean categories (verified, no findings):**
- **Charter contract coverage:** `route` (REQ-ROUTE-01, REQ-API-01), `RoutingDecision`
  (REQ-ROUTE-01, REQ-AUDIT-02, REQ-API-01), and the recall-tool consume (REQ-RECALL-01/02, C-6)
  are all represented. Charter's named `RoutingDecision` fields are a subset of REQ-AUDIT-02.
- **Dimension completeness:** REQ-DIM-01 reproduces the full REQ-DEF-08 fixed set (all seven
  dimensions, none added).
- **Egress-floor consistency:** secret-never-egresses, sensitive→approval, open-free, fail-closed
  are mutually consistent across §3.3, §4.1, Constraints. No contradictions.

## Summary
- Total findings: 8 — Gaps: 4, Inconsistencies: 0, Improvements: 3, Errors: 1

## Findings

### V-001: Audit log has no secret-redaction requirement (security-posture §3 item 4)
- **Severity:** gap
- **Location:** PRD.md §3.6 (REQ-AUDIT-02/03), §4.1
- **Issue:** The PRD header and C-5 bind the feature to security-posture §3 **items 4 & 6**. Item 6
  (approval boundaries) → REQ-GATE-03; item 7 (audit logging) → REQ-AUDIT. But **item 4 — secrets
  out of context windows, logs, and persisted memory** — is not operationalized. REQ-AUDIT-02
  mandates writing rationale + "dimensions considered" to the shared audit log; nothing requires
  excluding/redacting secret-tier task content. Since `route` accepts a `task` that may carry more
  than a task type (REQ-ROUTE-01), secret context could leak into the log — the exact failure
  item 4 forbids.
- **Suggested fix:** Add a P0 REQ (e.g. REQ-AUDIT-04): "The audit record MUST capture only routing
  metadata (task type, tier, chosen model/route, rationale, dimension values, gate outcome,
  timestamp, correlation id) and MUST NOT persist raw task content/payload; for secret-tier calls
  the record MUST contain no context material. (security-posture §3 item 4.)" Add a matching SC.
- **References:** security-posture §3 item 4, §2 negative-memory floor; REQ-AUDIT-02, REQ-ROUTE-01
- **Checklist:** CHECK-P12, CHECK-P14

### V-002: Sensitive-tier egress not constrained to trusted / no-retention providers
- **Severity:** gap
- **Location:** PRD.md §3.3 REQ-GATE-03; §4.1 REQ-SEC-02
- **Issue:** security-posture §1 defines `sensitive` as "trusted frontier providers only; no
  retention/training." REQ-GATE-03 enforces the human-approval gate but never constrains *which*
  providers are eligible. An approved sensitive route could select an untrusted/retaining provider
  and still satisfy every stated requirement.
- **Suggested fix:** Extend REQ-GATE-03 (or add a REQ) requiring that for sensitive-tier work the
  eligible hosted routes MUST be limited to providers marked trusted/no-retention in policy config,
  in addition to the approval gate.
- **References:** security-posture §1; pillar §Decision ("sensitive context routes only to trusted providers")
- **Checklist:** CHECK-P12, CHECK-P14

### V-003: No functional requirement for the sensitive-work "local-default" inversion (C-1)
- **Severity:** gap
- **Location:** PRD.md §3.1 / §3.3; cf. Problem Statement and C-1
- **Issue:** Both the pillar and this PRD's Problem Statement + C-1 state that "for non-`open` work
  the posture inverts to local-default / frontier-opt-in-and-audited." This inversion is asserted as
  a constraint but never lands as a functional requirement. REQ-GATE-03 only handles the case where
  the best route already *is* frontier; it never requires the policy to *prefer/default to* local
  for sensitive work. The binding posture for the non-open default is unenforced at the requirements
  level.
- **Suggested fix:** Add a P0 REQ, e.g. "REQ-ROUTE-06 (sensitive local-default): For `sensitive`-tier
  work the policy default MUST be the best-fit trusted **local** route; a frontier route is an opt-in
  exception gated by REQ-GATE-03." Mirror in an SC.
- **References:** pillar C-1 / Decision; PRD C-1, REQ-ROUTE-04, REQ-GATE-03
- **Checklist:** CHECK-P14, CHECK-P15

### V-004: Fail-closed floor (REQ-GATE-05) has no success criterion
- **Severity:** gap
- **Location:** PRD.md §7; REQ-GATE-05 / REQ-SEC-01
- **Issue:** REQ-GATE-05 (most-restrictive-tier on unknown/missing tier or config error) and
  REQ-SEC-01 (fail-closed) are P0 safety-floor requirements, but no SC verifies the
  "unknown/missing tier → treat as most restrictive, never egress" path. SC-2/SC-7 cover
  secret-no-egress and invalid-config, but not this path.
- **Suggested fix:** Add SC-10: "Given a call with a missing/unknown sensitivity tier or a
  tier-determination error, `route` returns a local-only/refusal decision (never a hosted route)
  and records it (REQ-GATE-05, REQ-SEC-01), verified by test."
- **References:** REQ-GATE-05, REQ-SEC-01
- **Checklist:** CHECK-P05

### V-005: REQ-PERF-01 is not quantified
- **Severity:** improvement
- **Location:** PRD.md §4.3 REQ-PERF-01
- **Issue:** "negligible overhead" is qualitative; CHECK-P11 wants NFRs quantified where applicable.
  "Never block on the network" is testable; "negligible overhead" is not a pass/fail bound at PRD level.
- **Suggested fix:** Either give an order-of-magnitude target (e.g. "<5 ms p99 for the in-memory
  table, excluding caller I/O") or explicitly record in Open Questions that the numeric bound is a
  deliberate tech-spec deferral.
- **References:** REQ-PERF-01, §8 Open Questions
- **Checklist:** CHECK-P11

### V-006: Cloud-first open-tier default (REQ-ROUTE-04) has no success criterion
- **Severity:** improvement
- **Location:** PRD.md §7; REQ-ROUTE-04 / REQ-GATE-04
- **Issue:** REQ-ROUTE-04 (open-tier defaults to best-fit frontier) is the governing bet, yet no SC
  confirms open-tier work routes to a frontier model by default. SC coverage skews to restrictive paths.
- **Suggested fix:** Add an SC: "`open`-tier work with no overriding budget/tool constraint routes to
  the policy's best-fit frontier model with no approval gate (REQ-ROUTE-04, REQ-GATE-04)."
- **References:** REQ-ROUTE-04, REQ-GATE-04, C-1
- **Checklist:** CHECK-P05

### V-007: REQ-SEC-02 attributes "exempt-folder rules" to security-posture.md, which does not define them
- **Severity:** error
- **Location:** PRD.md §4.1 REQ-SEC-02
- **Issue:** REQ-SEC-02 requires reusing the tier definitions "**and exempt-folder rules** already
  owned by `meta/security-posture.md`." security-posture.md defines the three tiers and the
  negative-memory floor but does **not** define exempt-folder rules — those live in
  `knowledge/CONVENTIONS.md` / the mcp-vault-server charter. Exempt-folder rules are also a
  filesystem-scoping concept of marginal relevance to a decide-only, tier-driven router
  (REQ-ROUTE-03). The attribution is factually incorrect and the obligation likely misplaced.
- **Suggested fix:** Drop "and exempt-folder rules" from REQ-SEC-02 (tier-taxonomy reuse is the
  relevant obligation). If intentional, correct the citation to the owning doc and justify relevance.
- **References:** security-posture §1–§2; mcp-vault-server charter (exempt-folder rule)
- **Checklist:** CHECK-P12

### V-008: "stdlib-level" implementation hint embedded in REQ-MAINT-01
- **Severity:** improvement
- **Location:** PRD.md §4.4 REQ-MAINT-01
- **Issue:** REQ-MAINT-01 says core logic should "stay dependency-light (ideally stdlib-level)" — an
  implementation-level steer inside a requirement. Justified (auditable safety floor) so CHECK-P09
  passes, but "stdlib-level" is a tech choice for the tech-spec.
- **Suggested fix:** Reword to requirement-level intent: "core routing/enforcement logic MUST
  minimize third-party dependencies so the safety floor is auditable in isolation," and let the
  tech-spec decide the stdlib bar.
- **References:** REQ-MAINT-01
- **Checklist:** CHECK-P09

## Fix Execution Plan

### User Decisions Required
- **V-002 / V-003:** Confirm sensitive-tier work should default to local and be restricted to
  trusted/no-retention providers at the requirements level (asserted in pillar + C-1, almost
  certainly intended; adds two P0 REQs).
- **V-005:** Decide whether to give REQ-PERF-01 a numeric bound now or formally defer to tech-spec.

### Execution Steps

#### Step 1: Close the security-floor requirement gaps
- **Files:** PRD.md §3.6 / §4.1
- **Addresses:** V-001, V-002
- **Action:** Add REQ for audit-record redaction (no raw/secret content; security-posture §3 item 4),
  and constrain sensitive-tier eligible providers (trusted/no-retention only). Strengthen
  REQ-SEC-02 / REQ-GATE-03 accordingly.

#### Step 2: Add the sensitive local-default functional requirement
- **Files:** PRD.md §3.1 (new REQ-ROUTE-06)
- **Addresses:** V-003
- **Action:** Add P0 requirement: sensitive-tier default route is best-fit trusted local; frontier is
  the gated exception.
- **Depends on:** Step 1 (provider-trust definition reused)

#### Step 3: Backfill missing success criteria
- **Files:** PRD.md §7
- **Addresses:** V-004, V-006 (+ SCs mirroring REQs added in Steps 1–2)
- **Action:** Add SC for fail-closed unknown-tier path; SC for open-tier frontier default; SCs for new REQs.
- **Depends on:** Steps 1, 2

#### Step 4: Requirement-quality cleanups
- **Files:** PRD.md §4.1 (REQ-SEC-02), §4.3 (REQ-PERF-01), §4.4 (REQ-MAINT-01)
- **Addresses:** V-005, V-007, V-008
- **Action:** Remove the incorrect exempt-folder attribution; quantify or explicitly defer
  REQ-PERF-01; reword "stdlib-level" to requirement-level intent.
