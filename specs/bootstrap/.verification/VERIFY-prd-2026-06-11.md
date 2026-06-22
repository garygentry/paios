# Verification Report: bootstrap (prd)
Date: 2026-06-11
Pipeline Stage: forge-verify-prd (forge-1-prd complete; verifying its PRD output)
Artifacts Reviewed: specs/bootstrap/PRD.md, specs/bootstrap/.pipeline-state.json
Checks Executed: 15 of 15 (10 pass, 4 fail, 1 not-applicable)

Check tally:
- CHECK-P01 pass (template absent from skill bundle; assessed against standard PRD structure — all standard sections present and populated)
- CHECK-P02 pass (no TBD/TODO; "open questions" are deliberate, not placeholders)
- CHECK-P03 pass (§6 Out-of-Scope is specific and enumerated)
- CHECK-P04 pass (OQ-1..OQ-5 are actionable, each routed to tech spec)
- CHECK-P05 **fail** (SC-3, SC-1, SC-5 not objectively verifiable as written → V-001, V-002)
- CHECK-P06 pass (all REQ IDs unique, REQ-XXX-NN form)
- CHECK-P07 pass (every requirement carries P0/P1/P2)
- CHECK-P08 **fail** (REQ-NFR-AGENT-01 has no defined pass/fail check → V-003)
- CHECK-P09 pass (tech mentions like wikilinks/MCP/Obsidian appear only as labeled constraints C-3/C-4/C-7 with justification, not as requirement-level mandates)
- CHECK-P10 pass (all three actors — the operator, AI agents, future collaborator — have stories)
- CHECK-P11 pass (NFRs that are N/A are explicitly marked non-applicable in REQ-NFR-NA-01)
- CHECK-P12 pass (REQ-SEC-01 makes posture explicit; enforcement correctly deferred in §6)
- CHECK-P13 **fail** (§5 constraints are all mandates; PRD mixes should/nice-to-have language into P1/P2 requirements without a clear mandate-vs-preference split → V-004)
- CHECK-P14 **fail** (implicit requirement: no acceptance check defined for the "agent-actionable" done-bar that the whole PRD hinges on; also git/branch state assumed → V-003, V-005)
- CHECK-P15 pass-with-note (the "no running software" framing vs reopened minimal-glue scope is a real tension but the PRD resolves it explicitly via C-6 and REQ-GLUE notes → captured as V-006 improvement, not a conflict)

Not-applicable: CHECK-P11's quantification sub-case for latency/throughput/uptime (REQ-NFR-NA-01 correctly declares these non-drivers).

## Summary
- Total findings: 6
- Gaps: 2 (V-001, V-003)
- Inconsistencies: 1 (V-005)
- Improvements: 3 (V-002, V-004, V-006)
- Errors: 0

> Note: the parent agent corrected the severity tally here to match the individual findings below (the verifier's inline summary mis-counted as 2 gaps / 1 inconsistency / 2 improvements / 1 error). No finding content changed.

## Findings

### V-001: SC-3 "agent can act on conventions" has no defined verification procedure
- **Severity:** gap
- **Location:** PRD.md §8 Success Criteria, SC-3 (and the parenthetical "verified by a concrete check, e.g., an agent adding a note in the right place with correct metadata")
- **Issue:** SC-3 is the load-bearing "done bar" for the entire feature (it recurs as REQ-SCAF-03 and REQ-NFR-AGENT-01), but it is not objectively verifiable as written. "Correctly act on its conventions" has no defined input, no pass/fail predicate, and no named artifact the check runs against. The parenthetical gives an *example* ("adding a note in the right place with correct metadata") but does not commit to it as *the* test, nor define what "right place" and "correct metadata" mean for the verification. Two reasonable people could disagree on whether SC-3 is met.
- **Suggested fix:** Promote the parenthetical to a concrete acceptance check with a fixed predicate, e.g.: "SC-3 is met when a fresh AI agent, given only the repo's root context document and a sample source, places a new note at the path the conventions dictate and populates all required metadata fields — verified by comparing the agent's output path + frontmatter against the convention doc's spec, with zero deviations." Note that the *exact* check procedure may be finalized in the tech spec, but the pass/fail predicate belongs in the PRD. Cross-reference REQ-SCAF-03 and REQ-NFR-AGENT-01.
- **References:** PRD.md REQ-SCAF-03, REQ-NFR-AGENT-01, SC-2
- **Checklist:** CHECK-P05, CHECK-P08, CHECK-P14

### V-002: SC-1 and SC-5 verifiability depend on undefined completeness predicates
- **Severity:** improvement
- **Location:** PRD.md §8, SC-1 ("every one of the five pillars has a documented decision (with alternatives)") and SC-5 ("the roadmap names the next forge feature")
- **Issue:** SC-1 is mostly verifiable (count = 5 pillar decisions each with alternatives) but does not state the minimum bar for "a documented decision" — e.g., is one sentence of rationale enough, or must each cite a research report (per REQ-DEF-05)? Without a floor, SC-1 can be trivially "met" with thin decisions. SC-5 says the roadmap "names the next forge feature" but does not require that next feature to be actionable (a name with no scope sketch satisfies the literal criterion while failing REQ-ROAD-01's "concrete next-action path").
- **Suggested fix:** Tighten SC-1 to "each of the five pillar decisions records (a) the chosen approach, (b) at least one credible rejected alternative with rationale, and (c) at least one citation/link to a source report (per REQ-DEF-05 for P1 grounding)." Tighten SC-5 to "the roadmap names the next forge feature *and* gives it a one-paragraph scope sketch sufficient to start its forge-1-prd."
- **References:** PRD.md REQ-DEF-01, REQ-DEF-05, REQ-ROAD-01
- **Checklist:** CHECK-P05, CHECK-P08

### V-003: REQ-NFR-AGENT-01 (the "agent-actionable done bar") states a quality goal but no testable acceptance condition
- **Severity:** gap
- **Location:** PRD.md §4.1, REQ-NFR-AGENT-01
- **Issue:** This P0 NFR is the conceptual spine of the feature, but as written ("structured, unambiguous, and parseable such that an AI agent can read the repo and act correctly") it cannot be turned into an acceptance test independently of SC-3. "Unambiguous" and "act correctly" are not measurable without the concrete check from V-001. As a P0, it must be testable on its own terms.
- **Suggested fix:** Either (a) make REQ-NFR-AGENT-01 explicitly inherit its acceptance check from SC-3 by reference ("Acceptance: satisfied by the SC-3 check"), or (b) add a measurable sub-clause, e.g., "every convention an agent must follow is stated as an explicit rule at a stable, documented path; verified by enumerating the convention rules and confirming each has a single canonical location with no contradictory statement elsewhere." Tie this NFR to the SC-3 fix in V-001 so they share one predicate.
- **References:** PRD.md SC-3, REQ-SCAF-02, REQ-SCAF-03
- **Checklist:** CHECK-P08, CHECK-P14

### V-004: Constraints vs. requirements blur the mandate/preference boundary
- **Severity:** improvement
- **Location:** PRD.md §5 Constraints (C-1..C-7) and §3/§4 priority labels
- **Issue:** CHECK-P13 expects the constraints section to distinguish mandates (must) from preferences (should/nice-to-have). §5 presents all of C-1..C-7 as hard "accepted constraints," yet several encode softness that lives elsewhere: C-1 says privacy/local is "secondary and handled case-by-case" (a preference, not a mandate), and C-2 mixes a hard mandate (v1 runs on one machine; host on Linux) with directional intent (phone/multi-machine "near-/medium-term"). Meanwhile the requirement priorities (P0/P1/P2) carry the real must/should/nice gradient. A reader cannot tell from §5 alone which constraints are inviolable now versus aspirational.
- **Suggested fix:** In §5, tag each constraint as `[mandate]` or `[directional/preference]`. Mark C-2's "one machine now, Linux host" as `[mandate]` and "phone/multi-machine" as `[directional]`; mark C-1's cloud-first default as `[mandate]` and the case-by-case privacy handling as `[preference]`. Leave C-3, C-4, C-5, C-6 as `[mandate]`; C-7 is a `[context]` note. Add one sentence stating that requirement-level must/should/nice is carried by the P0/P1/P2 labels.
- **References:** PRD.md C-1, C-2, REQ-SEC-01, REQ-DEF-04
- **Checklist:** CHECK-P13

### V-005: Pipeline-state file is internally inconsistent and missing the verify entry
- **Severity:** inconsistency
- **Location:** specs/bootstrap/.pipeline-state.json (`currentStage`, `stages.forge-2-tech`, missing `forge-verify-prd`)
- **Issue:** The state file sets `"currentStage": "forge-2-tech"` while `stages["forge-2-tech"].status` is `"pending"` and `forge-1-prd` is `"complete"`. There is no `forge-verify-prd` entry at all. The verify skill's mode-detection (Step 1) auto-selects prd mode based on "`forge-1-prd` complete but `forge-verify-prd` not passed/findings-applied" — with no such key present and currentStage already advanced to tech, the state does not reflect that a PRD verification is occurring, and a tooling consumer reading currentStage would skip the verify gate. The `updatedAt` also equals `createdAt` despite stage advancement, suggesting the advance was not recorded as an update.
- **Suggested fix:** This is the parent agent's Step 6 responsibility, but flagging for coherence: add a `forge-verify-prd` entry (status to be set to `findings-reported` after this pass) and either roll `currentStage` back to `forge-1-prd`/`forge-verify-prd` until verification passes, or document that currentStage may lead the verify gate. Set `updatedAt` to the current timestamp when writing. Do not mark `forge-2-tech` started until verify-prd reaches `passed` or `findings-applied`.
- **References:** verification-checklists/forge-verify skill Step 1 mode-detection, Step 6; .pipeline-state.json stages map
- **Checklist:** (process/state integrity — supports CHECK-P02 document-vs-state consistency)

### V-006: "Foundation problem / no running software" framing vs. the reopened minimal-glue scope is reconciled but not signposted at the top
- **Severity:** improvement
- **Location:** PRD.md §1 Problem Statement (esp. "no version-controlled home to hold those parts" / definition-and-scaffold framing) vs. §3.4 REQ-GLUE-01/02 and C-6
- **Issue:** The problem statement and the deliverable bullets lead heavily with definition + scaffold ("foundation," "on paper" contrasts), which primes a reader toward a docs-only feature. The minimal *runnable* glue is item 4 of the deliverable list and is reinforced by REQ-GLUE and C-6, so it is not a true contradiction — but a reader skimming §1 plus §6 ("Full implementations of any pillar… out of scope") could reasonably misread bootstrap as shipping zero running software, which conflicts with SC-4 ("the one minimal glue capability runs successfully"). The tension is resolved in the body but not signposted where the misread happens.
- **Suggested fix:** Add one clause to §1's deliverable framing making the running-software boundary explicit up front, e.g., after deliverable bullet 4: "Bootstrap therefore ships exactly one piece of running software — a minimal glue proof — and no other executable pillar implementation (see C-6, SC-4, §6)." This closes the skim-level ambiguity without changing scope.
- **References:** PRD.md §1, REQ-GLUE-01, REQ-GLUE-02, C-6, SC-4, §6
- **Checklist:** CHECK-P15

## Fix Execution Plan

### User Decisions Required
- **V-001 / V-003:** The concrete SC-3 acceptance predicate ("right place + correct metadata") leans on conventions not yet authored. The user should confirm whether the pass/fail predicate is fixed now in the PRD (recommended) or explicitly delegated to the tech spec via a named open question. If delegated, add it as OQ-6 rather than leaving SC-3 unverifiable. The fix below assumes "fix predicate in PRD"; switch to "add OQ-6" if the user prefers deferral.
- **V-005:** Whether `currentStage` should be rolled back to the verify gate or allowed to lead it is a workflow-convention call for the user/parent agent.

### Execution Steps

#### Step 1: Make the agent-actionable done-bar testable (SC-3 + REQ-NFR-AGENT-01)
- **Files:** specs/bootstrap/PRD.md (§8 SC-3, §4.1 REQ-NFR-AGENT-01)
- **Addresses:** V-001, V-003
- **Checklist:** CHECK-P05, CHECK-P08, CHECK-P14
- **Action:** Rewrite SC-3 to commit to a concrete pass/fail check per V-001's suggested wording (agent given root context doc + sample source produces a note at the convention-dictated path with all required frontmatter fields; verified by zero-deviation comparison against the convention spec). Then edit REQ-NFR-AGENT-01 to add "Acceptance: satisfied by the SC-3 check" (or the explicit enumerable-rules predicate from V-003). Keep both pointing at one shared predicate.
- **Depends on:** none (apply after the user decision in "User Decisions Required")

#### Step 2: Tighten the remaining success criteria predicates (SC-1, SC-5)
- **Files:** specs/bootstrap/PRD.md (§8 SC-1, SC-5)
- **Addresses:** V-002
- **Checklist:** CHECK-P05, CHECK-P08
- **Action:** Apply V-002's tightened wording: SC-1 requires chosen approach + ≥1 rejected alternative w/ rationale + ≥1 source citation per pillar; SC-5 requires the next feature name plus a one-paragraph scope sketch.
- **Depends on:** none

#### Step 3: Disambiguate mandates vs. preferences in §5
- **Files:** specs/bootstrap/PRD.md (§5 Constraints)
- **Addresses:** V-004
- **Checklist:** CHECK-P13
- **Action:** Add `[mandate]` / `[directional]` / `[preference]` / `[context]` tags to C-1..C-7 per V-004, splitting C-1 and C-2 internally, and add the sentence noting that requirement-level must/should/nice is carried by P0/P1/P2.
- **Depends on:** none

#### Step 4: Signpost the single-running-software boundary in §1
- **Files:** specs/bootstrap/PRD.md (§1 Problem Statement, deliverable list)
- **Addresses:** V-006
- **Checklist:** CHECK-P15
- **Action:** Append the V-006 clause after deliverable bullet 4 making explicit that bootstrap ships exactly one running glue proof and no other executable pillar code (cross-ref C-6, SC-4, §6).
- **Depends on:** none

#### Step 5: Reconcile pipeline state
- **Files:** specs/bootstrap/.pipeline-state.json
- **Addresses:** V-005
- **Checklist:** state integrity
- **Action:** Add a `forge-verify-prd` stage entry; set its status to `findings-reported` with `findingsFile`, `findingsCount: 6`, and `verifiedAt`. Refresh `updatedAt`. Per the user's workflow decision, either roll `currentStage` back to the verify gate or document that it may lead. Do not mark `forge-2-tech` started until verify-prd is `passed`/`findings-applied`. (This is the parent agent's Step 6 write — listed here for completeness.)
- **Depends on:** Steps 1–4 (so findingsCount/findingsFile reflect the applied set), and the user decision on currentStage.
- **Rationale:** State is written last so it records the post-fix verification outcome rather than a mid-flight snapshot.

---

## Skill maintenance note
CHECK-P01 references `references/prd-template.md`, which is absent from the installed forge-verify skill bundle. CHECK-P01 was assessed against the standard PRD section set instead (Problem, User Stories, Functional/Non-Functional Requirements, Constraints, Out-of-Scope, Open Questions, Success Criteria) — all present and populated, so it passes. Surfaced for the skill maintainer: the template path is unresolved.
