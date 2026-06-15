# Verification Report: fts5-recall (prd)
Date: 2026-06-15
Pipeline Stage: forge-2-tech (forge-1-prd complete, version 1)
Artifacts Reviewed: specs/fts5-recall/PRD.md

Checks executed: 15 of 15 (prd mode). Results: 11 pass, 3 fail, 1 judged-pass (template absent).
Grounding files read (consistency checks only, not under review): roadmap/roadmap.md (Phase 1),
meta/security-posture.md §2, knowledge/CONVENTIONS.md, architecture/pillars/1-memory.md, tools/memory.py.

## Summary
- Total findings: 6
- Gaps: 1
- Inconsistencies: 2
- Improvements: 2
- Errors: 1

## Findings

### V-001: Dangling constraint reference "(C-7)" — no C-7 is defined
- **Severity:** error
- **Location:** PRD.md, §4.4 REQ-MAINT-01 (line 196)
- **Issue:** REQ-MAINT-01 states "Provider/engine-specific claims MUST cite current official docs (C-7), not only the mid-2026 research reports." The Constraints section (§5) defines only C-1 through C-6. There is no C-7. A downstream tech-spec author following the "MUST cite … (C-7)" instruction has no constraint to resolve the pointer against.
- **Suggested fix:** Either (a) add a constraint **C-7 (currency of cited docs):** "Engine/provider-specific claims must cite current official documentation, not only the mid-2026 deep-research reports" to §5, and keep the REQ-MAINT-01 pointer; or (b) if the rule is meant to live inside REQ-MAINT-01 itself, drop the "(C-7)" token and inline the obligation. Option (a) is preferred since REQ-MAINT-01 references it as an external constraint label.
- **References:** PRD.md §5 (C-1..C-6), §4.4 REQ-MAINT-01
- **Checklist:** CHECK-P15

### V-002: SC-2 "passes all seven criteria" lacks a per-criterion pass/fail definition in the PRD
- **Severity:** improvement
- **Location:** PRD.md, §8 SC-2 (lines 274–277); relates to §3.4 REQ-EVAL-01/02
- **Issue:** SC-2 is the load-bearing Phase-2 gate ("the eval set … passes across all seven criteria"). REQ-EVAL-02 requires a harness reporting "pass/fail per criterion," but neither SC-2 nor REQ-EVAL-01/02 states what makes a criterion pass. For deterministic FTS criteria (usefulness, precision/noise, provenance) a pass bar is implied by "expected results," but for the active/fuzzy criteria (freshness ordering, conflict-both-flagged, retention demotion) "pass" is undefined. Because SC-2 gates the entire next roadmap phase, an undefined bar means the gate can be declared passed subjectively.
- **Suggested fix:** Add one clause to REQ-EVAL-02 (or a Notes line under SC-2): "Each criterion's pass condition is defined by its eval cases — a criterion passes iff every `expected` case returns its expected note(s)/ordering and every `failure example` case is correctly avoided/flagged. The harness reports per-criterion pass/fail on that basis." This keeps the bar an existence/structure check without demanding subjective scoring.
- **References:** architecture/pillars/1-memory.md §"Recall Evaluation Criteria" (the seven criteria + failure examples), PRD.md §3.4, §8 SC-2
- **Checklist:** CHECK-P05, CHECK-P08

### V-003: REQ-IDX-05/REQ-SEC-02 ("never index secret-tier") sit in unresolved tension with the upstream "secret never enters the vault" invariant
- **Severity:** inconsistency
- **Location:** PRD.md §3.1 REQ-IDX-05 (lines 83–88) and §4.2 REQ-SEC-02 (lines 166–168); vs meta/security-posture.md §2 and knowledge/CONVENTIONS.md "Sensitivity & negative memory"
- **Issue:** REQ-IDX-05 requires secret-tier material "MUST NEVER be indexed or recalled, regardless of folder or configuration," and OQ-2 correctly defers the mechanism. But the canonical posture says secret-tier data is "out of bounds for the vault entirely" and "must never be written into the vault." If that upstream invariant holds, a vault-only indexer can never encounter secret-tier content — so it's unclear what REQ-IDX-05's enforcement defends against. The requirement and OQ-2 don't state the threat scenario, making the "regardless of folder or configuration" enforcement hard to scope or test. SC-3 demands a "negative-memory eval case" but the PRD never says what secret-shaped content that case contains given nothing secret should be in the vault.
- **Suggested fix:** Add a Notes line to REQ-IDX-05 (or expand OQ-2) stating the defended scenario explicitly, e.g.: "The vault SHOULD contain no secret-tier material by posture (security-posture.md §2); REQ-IDX-05 is a defense-in-depth backstop for content that is mis-captured or later marked secret. The negative-memory eval case (SC-3) seeds a deliberately-planted secret-shaped note (e.g. a fake credential under a sensitivity marker) and asserts it is excluded from both index and output." This makes SC-3 constructible and clarifies REQ-IDX-05's purpose without changing scope.
- **References:** meta/security-posture.md §2 (negative-memory floor), knowledge/CONVENTIONS.md "Sensitivity & negative memory", PRD.md §3.1 REQ-IDX-05, §7 OQ-2, §8 SC-3
- **Checklist:** CHECK-P14, CHECK-P15, CHECK-P12

### V-004: Audit-log content/retention floor is implied but not made an explicit requirement
- **Severity:** gap
- **Location:** PRD.md, §4.3 REQ-OBS-01 (lines 179–184)
- **Issue:** REQ-OBS-01 requires "a basic local audit log of recall queries and index rebuilds (timestamps, operation, result counts)" and its Notes say "what is logged MUST avoid recording secret-tier content." Two implicit requirements aren't stated: (1) the audit log records query strings — a recall query itself could contain sensitive terms, yet the requirement only forbids logging secret content, not sensitive query text; whether query text is logged verbatim is unspecified. (2) No retention/growth bound is required even at the requirement level (REQ-OBS-01 defers "rotation" to tech-spec but doesn't require that a bound exist), in mild tension with the retention/decay philosophy the feature otherwise champions (REQ-QUAL-03).
- **Suggested fix:** Extend REQ-OBS-01's outcome clause: "The audit log MUST NOT record secret-tier content and MUST treat query text as potentially sensitive (log it only in a form consistent with the negative-memory posture; the exact treatment — verbatim, hashed, or omitted — is a tech-spec decision). The log MUST have a bounded growth/retention story (mechanism deferred to tech-spec)." Keeps mechanism deferred while making the obligation explicit.
- **References:** meta/security-posture.md §2, PRD.md §4.3 REQ-OBS-01, §3.3 REQ-QUAL-03
- **Checklist:** CHECK-P14, CHECK-P12

### V-005: REQ-RECALL-03 metadata-filter "parity" is P1 but dropping it would be a regression from the existing tool
- **Severity:** improvement
- **Location:** PRD.md, §3.2 REQ-RECALL-03 (lines 98–99)
- **Issue:** REQ-RECALL-03 ("combinable structured metadata filters … at least at parity with today's recall: by `tag`, `type`, `status`") is marked P1. The existing `tools/memory.py recall` already implements `--tag`, `--type`, `--status` filters (verified in source: `p_rec.add_argument("--tag"…)`, `_passes_filters`). If fts5-recall replaces or extends that surface (C-4/OQ-4 undecided), shipping without these filters would be a visible regression — arguing this is closer to P0 (no-regression) than P1. At minimum the "parity" claim should reference the concrete existing flags so a downstream author knows the exact baseline.
- **Suggested fix:** Either (a) raise REQ-RECALL-03 to P0 with rationale "no regression from existing `memory.py recall --tag/--type/--status`," or (b) keep P1 but add a Notes line: "Baseline = the existing `tools/memory.py recall` flags `--tag`/`--type`/`--status`; dropping any of these is a regression if fts5-recall supersedes that surface (see C-4/OQ-4)." Tie resolution to OQ-4.
- **References:** tools/memory.py (recall subparser `--tag/--type/--status`, `_passes_filters`), PRD.md §3.2 REQ-RECALL-03, §5 C-4, §7 OQ-4
- **Checklist:** CHECK-P07, CHECK-P14

### V-006: REQ-QUAL-02 (conflict flagging) is a designated drop-candidate but SC-5 hard-requires it
- **Severity:** inconsistency
- **Location:** PRD.md, §3.3 REQ-QUAL-02 Notes (lines 124–125) vs §8 SC-5 (lines 282–284)
- **Issue:** REQ-QUAL-02's Notes explicitly mark it the "first candidate to drop to a fast-follow" if the eval shows it can't be met in v1 (OQ-3). But SC-5 conjunctively requires that recall "returns both conflicting notes flagged (REQ-QUAL-02)" as a v1 success criterion. If OQ-3 resolves to drop conflict-flagging from v1, SC-5 as written becomes unsatisfiable and v1 cannot be declared successful — a latent contradiction between the requirement's own escape hatch and the success criterion that depends on it.
- **Suggested fix:** Make SC-5 conditional on the OQ-3 outcome: split SC-5 into SC-5a (freshness — REQ-QUAL-01, unconditional) and SC-5b (conflict — REQ-QUAL-02), and annotate SC-5b: "Applies if OQ-3 resolves to keep conflict-flagging in v1; if conflict-flagging drops to fast-follow, SC-5b is deferred and the eval set still measures it (informational) per REQ-QUAL-02 Notes." This preserves the gate's integrity under either OQ-3 outcome.
- **References:** PRD.md §3.3 REQ-QUAL-02, §7 OQ-3, §8 SC-5
- **Checklist:** CHECK-P15, CHECK-P05

## Fix Execution Plan

### User Decisions Required
- **V-001:** [RESOLVED 2026-06-15] Add a new constraint **C-7** (currency of cited docs). The existing REQ-MAINT-01 "(C-7)" pointer now resolves.
- **V-005:** [RESOLVED 2026-06-15] **Keep REQ-RECALL-03 at P1** and add a baseline note naming the existing `--tag`/`--type`/`--status` flags, tying the priority-vs-regression tension to OQ-4.
- All other findings (V-002, V-003, V-004, V-006) are additive clarifications and were applied directly.

### Execution Steps

#### Step 1: Resolve the dangling C-7 constraint reference
- **Files:** specs/fts5-recall/PRD.md
- **Addresses:** V-001
- **Checklist:** CHECK-P15
- **Action:** Add a new constraint to §5 after C-6: **C-7 (currency of cited docs):** "Engine/provider-specific claims MUST cite current official documentation, not only the mid-2026 deep-research reports." Leave the existing "(C-7)" pointer in REQ-MAINT-01 intact so it now resolves.
- **Depends on:** none
- **Rationale:** Pure cross-ref fix; do first since it's an unambiguous error and other edits touch nearby sections.

#### Step 2: Tighten the eval-pass and conflict-gate success criteria
- **Files:** specs/fts5-recall/PRD.md
- **Addresses:** V-002, V-006
- **Checklist:** CHECK-P05, CHECK-P08, CHECK-P15
- **Action:** (a) Add a clause to REQ-EVAL-02 defining per-criterion pass as "every `expected` case returns its expected note(s)/ordering and every `failure example` is correctly avoided/flagged; the harness reports per-criterion pass/fail on that basis" (V-002). (b) Split SC-5 into SC-5a (freshness, unconditional) and SC-5b (conflict, conditional on OQ-3), annotating SC-5b as deferred-but-still-measured if conflict-flagging drops to fast-follow (V-006).
- **Depends on:** none
- **Rationale:** Both edits harden the Phase-2 gate; grouped because they touch §8 SC block and §3.4 together.

#### Step 3: Clarify negative-memory scope and audit-log obligations
- **Files:** specs/fts5-recall/PRD.md
- **Addresses:** V-003, V-004
- **Checklist:** CHECK-P14, CHECK-P15, CHECK-P12
- **Action:** (a) Add a Notes line to REQ-IDX-05 (and/or OQ-2) stating the defended scenario (defense-in-depth backstop for mis-captured/later-marked-secret content) and define the SC-3 negative-memory eval case as a deliberately-planted secret-shaped note asserted absent from index+output (V-003). (b) Extend REQ-OBS-01 to treat query text as potentially sensitive and to require that a bounded retention story exist (mechanism deferred) (V-004).
- **Depends on:** none
- **Rationale:** Both are security-posture clarifications grounded in meta/security-posture.md §2; applied together for posture coherence.

#### Step 4: Resolve metadata-filter priority / parity baseline
- **Files:** specs/fts5-recall/PRD.md
- **Addresses:** V-005
- **Checklist:** CHECK-P07, CHECK-P14
- **Action:** Per the user decision: either raise REQ-RECALL-03 to P0 ("no regression from existing `memory.py recall --tag/--type/--status`") or keep P1 and add a Notes line naming the concrete existing flags as the parity baseline and tying resolution to OQ-4.
- **Depends on:** User decision (see User Decisions Required)
- **Rationale:** Last because it is the only step gated on a user decision; nothing else depends on it.

## Fix Progress

- Step 1: [APPLIED] 2026-06-15 — Added constraint C-7 (currency of cited docs) to §5 after C-6; REQ-MAINT-01 "(C-7)" pointer now resolves. (V-001)
- Step 2: [APPLIED] 2026-06-15 — Added per-criterion pass definition to REQ-EVAL-02 Notes (V-002); split SC-5 into SC-5a (freshness, unconditional) and SC-5b (conflict, conditional on OQ-3) (V-006).
- Step 3: [APPLIED] 2026-06-15 — Added defended-scenario + SC-3-construction note to REQ-IDX-05 (V-003); extended REQ-OBS-01 to treat query text as sensitive and require a bounded retention story (V-004).
- Step 4: [APPLIED] 2026-06-15 — Kept REQ-RECALL-03 at P1, added baseline note naming existing --tag/--type/--status flags and tying to OQ-4 (V-005).
