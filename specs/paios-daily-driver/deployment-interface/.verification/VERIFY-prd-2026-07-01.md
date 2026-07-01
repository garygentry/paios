# Verification Report: deployment-interface (prd)

- **Date:** 2026-07-01
- **Pipeline stage:** forge-1-prd complete → forge-verify-prd
- **Mode:** prd (single verifier)
- **Checks executed:** 15 of 15 — 9 pass, 6 fail, 0 n/a

## Artifacts Reviewed
- specs/paios-daily-driver/deployment-interface/PRD.md
- specs/paios-daily-driver/epic-manifest.json (deployment-interface member charter)
- architecture/pillars/5-deployment-interface.md
- meta/security-posture.md §3 (items 1, 3, 4, 6)
- specs/paios-daily-driver/model-routing/PRD.md, specs/paios-daily-driver/mcp-vault-server/PRD.md (convention cross-check)

## Per-check results
| CHECK | Result |
|---|---|
| P01 problem statement clear | pass |
| P02 users/stories present | pass |
| P03 functional requirements testable | pass |
| P04 requirement ID uniqueness & category numbering | pass (see V-005) |
| P05 no TBD/placeholder gaps | pass |
| P06 charter exposes/consumes coverage (§9 table accuracy) | pass |
| P07 NFRs present | pass |
| P08 out-of-scope bounded | pass |
| P09 constraints captured | pass |
| P10 success criteria measurable/complete | fail (V-004) |
| P11 WHAT-not-HOW (no leaked tech) | pass |
| P12 grounding-doc alignment (pillar-5 REQ-UX-01) | pass |
| P13 security-posture §3 coverage (items 1,3,4,6) | fail (V-001) |
| P14 cross-feature convention consistency | fail (V-002, V-003) |
| P15 deferrals / open-questions handling | fail (V-003, V-006) |

## Summary
- **Total findings:** 6 — gaps: 2, inconsistencies: 1, improvements: 3, errors: 0

**Positive confirmations (checked, no issue):**
- Charter contract coverage is accurate, not just present. The member's only obligations — `exposes: operator-interface`, `consumes: route`, `consumes: recall-tool` — each map to a live requirement (REQ-OP-01/02; REQ-OP-05/REQ-INV-02; REQ-OP-04), and the §9 table rows match the requirement text.
- All five REQ-UX-01 Given/When/Then criteria are captured (REQ-UX-A..E), each with an automated-verification clause faithfully tracking the pillar-5 table.
- Requirement IDs are unique and category-prefixed; no numbering gaps; no TBD/placeholder text.
- Indirect prompt injection (§3 item 1) is properly handled by REQ-SEC-05 with the minimal data-not-instructions control and an explicit out-of-scope note for the semantic firewall.

## Findings

### V-001: Confused-deputy / authority-scoping (security-posture §3 item 3) is cited but unanswered
- **Severity:** gap
- **Location:** PRD.md header (lines 6-8), §9 coverage table row "Within approval boundaries (security §3 items 3,4,6)"
- **Issue:** The header and §9 claim coverage of §3 items **3, 4, 6**. Item 4 (secret handling) → REQ-SEC-03; item 6 (approval boundaries) → REQ-SEC-04/REQ-INV-05/REQ-OP-07. **Item 3 (confused-deputy + token/authorization misuse — "how does the spec scope authority and prevent a tool from acting beyond the user's intent?") is answered by no requirement.** This is the epic's highest-exposure surface for item 3: REQ-OP-02 makes the entry point importable by the agent harness (an agent acting with the operator's authority — the confused-deputy scenario). HITL gates mitigate egress/writes but nothing scopes the invocation client's authority. Citing item 3 without answering it is an unsatisfied claim.
- **Suggested fix:** Add REQ-SEC-06 under §5.1 answering item 3: the operator entry point acts only within the operator's declared task intent; the agent-driven seam (REQ-OP-02) confers no authority beyond the human-approval boundaries (REQ-INV-05, REQ-OP-07); provider credentials (REQ-SEC-03) are used only to fulfill the routed decision and are never re-delegated. Update the §9 row so item 3 points to it. Alternatively, if confused-deputy is judged fully subsumed by the approval boundary, state that explicitly and drop the standalone item-3 citation.
- **References:** meta/security-posture.md §3 item 3; PRD REQ-OP-02, REQ-INV-02, REQ-SEC-03/04
- **Checklist:** CHECK-P13, CHECK-P06

### V-002: REQ-OP-06 "declared by the caller or derived" contradicts model-routing's caller-declared-tier contract
- **Severity:** inconsistency
- **Location:** PRD.md §4.2, REQ-OP-06
- **Issue:** REQ-OP-06 says the task "MUST carry a sensitivity tier (declared by the caller **or derived**)". The consumed sibling model-routing is explicit that the tier is **caller-declared only** (REQ-ROUTE-03: does not infer tier from content) and that **automatic sensitivity-tier classification is out of scope** (model-routing §6). deployment-interface is the caller of `route`. Allowing the interface to "derive" a tier either reintroduces the tier inference the epic put out of scope, or is undefined wording with no mechanism/criteria/fail-closed behavior. Either way it is an unresolved cross-member contradiction on the tier contract.
- **Suggested fix:** Make the tier caller-declared to match REQ-ROUTE-03 — e.g. "The task MUST carry a caller-declared sensitivity tier; the interface does not infer the tier from content (tier inference is out of scope per model-routing §6). A missing/unknown tier is rejected (REQ-ERR-01) or treated as most-restrictive (REQ-SEC-01)." If a defaulting behavior (absent tier ⇒ secret/local-only) is intended, state it explicitly instead of "or derived."
- **References:** model-routing PRD REQ-ROUTE-03, §6 Out of Scope; PRD REQ-ERR-01, REQ-SEC-01
- **Checklist:** CHECK-P14, CHECK-P03

### V-003: No "Open Questions" section — deferred/directional items lack the acceptance-question home the sibling PRDs give them
- **Severity:** gap
- **Location:** PRD.md document structure (would follow §9)
- **Issue:** Both sibling PRDs carry an explicit Open Questions section (model-routing OQ-A..E; mcp-vault-server OQ-A..B) parking tech-spec-deferred decisions with a floor. This PRD has none, yet defers real decisions: how operator approve/reject is surfaced at the CLI, how a "derived" tier (V-002) would work if kept, and the directional Windows/phone transports. Without the section a downstream tech-spec agent cannot distinguish an intentional deferral from an omission (the verifier convention relies on this section to avoid flagging intentional gaps).
- **Suggested fix:** Add §10 "Open Questions" matching the sibling format: (OQ-A) concrete approve/reject surface for CLI and agent-driven modes, deferred to tech-spec with REQ-OP-07/REQ-INV-05 as floor; (OQ-B) directional Windows/phone transport (deferred per REQ-DIR-01 / pillar-5 Open Questions); and, if "or derived" retained, (OQ-C) the tier-derivation mechanism.
- **References:** model-routing PRD §8; mcp-vault-server PRD §8; architecture/pillars/5-deployment-interface.md "Open Questions"
- **Checklist:** CHECK-P15, CHECK-P14

### V-004: Success Criteria (§6) omit fail-closed egress, per-invocation audit, and injection control that carry P0 requirements
- **Severity:** improvement
- **Location:** PRD.md §6 Success Criteria
- **Issue:** §6 lists three criteria (driven-task flow, five REQ-UX criteria, directional surfaces) but gives no measurable "done" signal for three load-bearing P0 requirements: REQ-SEC-01 (end-to-end fail-closed), REQ-INV-06 (one audit record per invocation, incl. refusals — no silent egress), REQ-SEC-05 (recalled content delimited as data-not-instructions). Sibling model-routing pins each major security/audit requirement to a dedicated SC. The gap weakens acceptance testability for the safety-critical behaviors.
- **Suggested fix:** Add success criteria: (a) with an injected forbidden-egress condition (config error / unknown tier / secret task), the flow refuses and no bytes leave the host (REQ-SEC-01, REQ-INV-03); (b) every invocation attempt including a refusal produces one audit record, no silent egress (REQ-INV-06, REQ-ERR-02); (c) recalled content appears provenance-labeled/delimited in the assembled prompt (REQ-SEC-05).
- **References:** PRD REQ-SEC-01, REQ-INV-03/06, REQ-SEC-05, REQ-ERR-02; model-routing PRD §7
- **Checklist:** CHECK-P10

### V-005: REQ-UX-A..E letter-suffixed IDs deviate from the category-numeric ID convention
- **Severity:** improvement
- **Location:** PRD.md §4.4 (REQ-UX-A..E), §9 row
- **Issue:** Every other requirement family uses zero-padded numeric suffixes (REQ-OP-01, REQ-INV-06, …). REQ-UX-A..E uses letters. Intentional (five criteria ↔ five letters) and unambiguous, so cosmetic, but it is the one convention break and slightly complicates tooling assuming `REQ-<CAT>-<NN>`.
- **Suggested fix:** Optional — renumber to REQ-UX-01..05 for uniformity, or add a one-line note in §4.4 that the letters map to the five pillar-5 REQ-UX-01 criteria.
- **References:** sibling PRDs' numeric ID scheme
- **Checklist:** CHECK-P04

### V-006: REQ-DIR-02 is not measurably testable as written
- **Severity:** improvement
- **Location:** PRD.md §4.5, REQ-DIR-02
- **Issue:** REQ-DIR-02 requires the path "MUST NOT bake in assumptions that would be expensive to unwind" — a subjective, non-verifiable predicate with no acceptance signal. The parenthetical points at intent but isn't a checkable property.
- **Suggested fix:** Restate as a checkable structural property, e.g. "The operator integration path MUST target the vault + conventions (not a host-local-only construct); verified by an automated check that the entry point's inputs/outputs are expressed against vault paths + `tools/memory.py` surfaces and hold no single-machine-only precondition a later multi-surface client could not reuse." Or demote to a design principle / Open Question.
- **References:** PRD REQ-CON-01, REQ-DIR-01; architecture/pillars/5-deployment-interface.md
- **Checklist:** CHECK-P03, CHECK-P10

## Fix Execution Plan

### User decisions required before fixing
- **V-002 (tier "or derived"):** pure caller-declared (align to model-routing — recommended) vs. a defined default-to-most-restrictive on absent tier. Fix wording depends on this.
- **V-001 (item 3):** add a standalone confused-deputy/authority-scoping requirement (recommended) vs. drop the item-3 citation as subsumed by the approval boundary.
- **V-005:** cosmetic — renumber vs. annotate.

### Execution steps

**Step 1 — Resolve the tier contract (REQ-OP-06).** [V-002]
Files: PRD.md §4.2. Rewrite "declared by the caller or derived" per the V-002 decision — either caller-declared-only (cross-ref model-routing REQ-ROUTE-03/§6) or an explicit most-restrictive default. Remove ambiguous "or derived." *Depends on: user decision.*

**Step 2 — Answer confused-deputy (item 3).** [V-001]
Files: PRD.md §5.1 and §9 table. Add REQ-SEC-06 scoping the invocation client / agent-seam authority to the operator's task intent within the approval boundary; update §9 item-3 row to point at it. (Or drop the item-3 citation.) *Depends on: user decision.*

**Step 3 — Add Open Questions section.** [V-003]
Files: PRD.md new §10. Add OQ-A (approve/reject surface, floor REQ-OP-07/REQ-INV-05), OQ-B (directional transport, REQ-DIR-01), and — if "or derived" retained — OQ-C (tier-derivation mechanism). *Depends on: Step 1.*

**Step 4 — Complete Success Criteria.** [V-004]
Files: PRD.md §6. Add measurable SCs for fail-closed egress (REQ-SEC-01/INV-03), one-audit-record-per-invocation / no-silent-egress (REQ-INV-06), and data-not-instructions prompt labeling (REQ-SEC-05). *Depends on: none.*

**Step 5 — Make REQ-DIR-02 checkable.** [V-006]
Files: PRD.md §4.5. Restate as a structural, verifiable property, or demote to design principle / Open Question. *Depends on: none.*

**Step 6 — (Optional) Normalize REQ-UX IDs.** [V-005]
Files: PRD.md §4.4, §6, §9. Renumber REQ-UX-A..E → REQ-UX-01..05 (update refs) or add the mapping note. *Depends on: user decision.*
