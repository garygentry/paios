# Verification Report: bootstrap (backlog)
Date: 2026-06-11
Pipeline Stage: forge-4-backlog complete (verifying backlog before forge-5-loop)
Artifacts Reviewed:
- specs/bootstrap/backlog.json (23 items)
- specs/bootstrap/PRD.md
- specs/bootstrap/tech-spec.md
- specs/bootstrap/00-core-definitions.md … 06-testing-strategy.md (7 implementation specs)
- specs/bootstrap/TRACEABILITY.md

Method: 4 parallel `forge-verifier` agents over disjoint CHECK-ID slices
(scoping/AC+completeness B11–B14,B20–B25; dependency/ordering B15–B19;
spec-coverage/traceability B07–B10; schema/enum B01–B06). 25 of 25 checks executed.
Plus deterministic `rauf backlog validate` (v0.3.0) → `{"valid": true, "findings": []}`, exit 0.

## Summary
- Total findings: 7
- Gaps: 2
- Inconsistencies: 2
- Improvements: 3
- Errors: 0

Overall: the backlog is strong. Schema is fully clean (6/6), the dependency graph is a
valid DAG with a single root (001) and single sink (023), every spec file (00–06) is
referenced, every P0 PRD requirement and SC-1/3/4/5/6/7 are covered. The findings are
one real coverage gap (SC-2), one priority-ordering inconsistency needing a user
decision, and minor scoping/notes cleanups.

Check tallies by dimension:
- Schema/enum (B01–B06): 6 pass, 0 fail
- Dependency/ordering (B15–B19): 4 pass (B15,B16,B17,B18), 1 fail (B19)
- Spec coverage (B07–B10): 3 pass (B07,B09,B10), 1 fail (B08)
- Scoping/AC+completeness (B11–B14,B20–B25): 8 pass, 2 fail (B13,B14); B20/B21 PASS-in-context

## Findings

### V-001: SC-2 (memory conventions usable by hand) has no verifying acceptance criterion
- **Severity:** gap
- **Location:** backlog.json item 023 (final-acceptance gate) acceptanceCriteria; absence also in item 004 AC
- **Issue:** Six of the seven PRD Success Criteria are asserted as acceptance criteria somewhere in the backlog (SC-1 in 008–012; SC-3/SC-4/SC-7 in item 023; SC-5 in 021; SC-6 in 001/013). SC-2 ("the memory/knowledge conventions are usable by hand today — capture and recall a real note following only the written conventions") is the only SC with no *verifying* acceptance criterion. Item 004 requires the worked capture→recall example to *exist in the doc* ("A worked capture→recall example is present and reproducible by hand following only this doc"), but no AC verifies the convention set is hand-usable end-to-end, and the final gate (023) runs SC-3/SC-4/SC-7 but omits SC-2. SC-2 is distinct from SC-3 (SC-3 = agent-actionable check via `memory.py verify`; SC-2 = human-by-hand using only CONVENTIONS.md). The token `SC-2` appears in no acceptanceCriteria array.
- **Suggested fix:** Append an SC-2 acceptance criterion to item 023, parallel to its existing SC gates, e.g.: "SC-2 hand-usability: following only knowledge/CONVENTIONS.md (no tooling), manually author one note into the correct lifecycle folder with conformant frontmatter/H1/slug, then locate it by hand (Obsidian tag/text search or MOC traversal); the resulting note passes `tools/memory.py verify` with zero violations as an independent cross-check." If the new AC cites spec 03, add `specs/bootstrap/03-knowledge-conventions.md` to item 023's specReferences.
- **References:** PRD.md §8 (SC-2), backlog.json item 004 AC #4, item 023 AC, TRACEABILITY.md §3 (SC-2 → 03 §1.7/§1.8), spec 03-knowledge-conventions.md §1.7–§1.8
- **Checklist:** CHECK-B08

### V-002: Six dependency edges invert the priority-vs-dependency rule (P1 gate depends on P2 items)
- **Severity:** inconsistency
- **Location:** backlog.json item 023 (priority 1), field dependsOn — edges to 005, 006, 013, 016, 017, 018 (each priority 2)
- **Issue:** Under the rauf convention (lower priority number = higher priority), B19 requires that for any edge `A dependsOn B`, `priority(B) <= priority(A)`. Item 023 (final-acceptance, P1) depends on six P2 items: 005 (normalize templates), 006 (folder READMEs), 013 (Sources MOC), 016 (glossary), 017 (observability), 018 (spec-addendum). Each is a dependency *lower* in priority than the item depending on it (2 > 1). Semantically this is defensible — 023's SC-7 existence check requires every artifact (including the P2 ones) to exist, so a P1 aggregating gate legitimately pulls in P2 work — but it is a genuine B19 violation, and it means those P2 items effectively gate a P1 deliverable, so their P2 label understates their true blocking priority for the final gate. (No other priority inversions exist among the remaining edges.)
- **Suggested fix:** User decision among: **(a) Accept + annotate** — leave priorities as-is, add a note on item 023 stating its P2 dependencies are required for the SC-7 existence check and the inversion is intentional (recommended; preserves the priority signal). **(b) Promote** items 005, 006, 013, 016, 017, 018 to priority 1 (makes 23 P1 / 0 P2, flattening the deliberate tiering). **(c) Split** item 023 into a P1 core-acceptance gate (P1 deps only) + a P2 full-inventory check (P2 deps).
- **References:** backlog.json item 023 acceptanceCriteria (SC-7 existence check), spec 01-architecture-layout.md §2.4 step 6d, TRACEABILITY.md SC-7 row
- **Checklist:** CHECK-B19

### V-003: Item 001 does not address the now-empty legacy `templates/` directory
- **Severity:** gap
- **Location:** backlog.json item 001 (description step 7 / acceptanceCriteria) vs spec 01 §2.1/§2.3
- **Issue:** Item 001 step 3 `git mv`s the three templates (Source/Concept/Question Note.md) out of legacy `templates/` into `knowledge/templates/`. After the move, legacy `templates/` is empty, but spec 01 §2.3 (directory removals) does not list it, and item 001's step 7 / acceptance criteria neither remove it nor assert it is gone. Git does not track empty directories, so it will disappear from version control automatically once its files move — but on the working filesystem an empty `templates/` may linger with no owner, and a fresh loop agent running item 001's existence checks has no explicit instruction either way.
- **Suggested fix:** Pick one: (a) add legacy `templates/` to item 001's removal step and add an acceptance criterion "Legacy templates/ dir no longer exists (its 3 files moved to knowledge/templates/)"; or (b) if §2.3 intentionally omits it because git drops empty dirs automatically, add a one-line note to item 001 stating this so the loop agent does not flag the empty dir as incomplete work. Confirm intended behavior against spec 01 §2.3.
- **References:** spec 01 §2.1 (migration map), §2.3 (directory removals — omits templates/), backlog item 001 step 7, item 005
- **Checklist:** CHECK-B14, CHECK-B11

### V-004: Item 005 lacks a machine-checkable "derived note passes verify" acceptance criterion
- **Severity:** improvement
- **Location:** backlog.json item 005 (acceptanceCriteria)
- **Issue:** Item 005 ("Normalize the 3 templates + author Capture Note.md") states in its description that notes derived from the templates "pass `tools/memory.py verify`" — the objectively-verifiable success condition — but its acceptance criteria only assert file existence, structural match to spec §2.1–§2.4, and "conformant frontmatter core," which is softer than the available concrete check (B13 prefers objectively verifiable criteria).
- **Suggested fix:** Add an acceptance criterion to item 005: "A note instantiated from Capture Note.md (with {{title}} resolved) passes `python3 tools/memory.py verify <path>` with zero violations (exit 0)." For the Source/Concept/Question templates (which carry {{title}} placeholders and may live outside lifecycle folders), state explicitly whether they are expected to pass verify or are template scaffold exempt from it.
- **References:** spec 03 §2.1–§2.4, backlog item 002 (verify), item 005 description
- **Checklist:** CHECK-B13, CHECK-B24

### V-005: forge-4-backlog notes mis-state type/priority distribution
- **Severity:** inconsistency
- **Location:** .pipeline-state.json forge-4-backlog `notes` (and any dispatch summary that repeats it) — NOT backlog.json
- **Issue:** The notes claim "18 P1 / 5 P2" and "types chore/docs/feature/test." The actual artifact is **17 P1 / 6 P2** (P2 = 005, 006, 013, 016, 017, 018) and types are **20 chore / 1 feature / 2 test** — there is no `docs` type used (and `docs` is not in the rauf type enum). The backlog.json itself is correct; only the descriptive notes are inaccurate. This matters because downstream agents may trust the notes, and the off-by-one P-count obscures that all six (not five) P2 items are item 023's lower-priority dependencies (see V-002).
- **Suggested fix:** Correct the forge-4-backlog notes to "types chore/feature/test (20/1/2); 17 P1 / 6 P2; no docs type." No change to backlog.json.
- **References:** backlog.json (all type/priority fields), .pipeline-state.json forge-4-backlog.notes, rauf schema type enum (bug, bugfix, refactor, feature, chore, test)
- **Checklist:** CHECK-B04, CHECK-B05, CHECK-B19

### V-006: Multi-iteration items (002, 003) should note why the estimate is >1
- **Severity:** improvement
- **Location:** backlog.json items 002, 003 (estimatedIterations: 2)
- **Issue:** Items 002 (tools/memory.py) and 003 (test_memory.py) are the two substantive code artifacts, each marked `estimatedIterations: 2`. They are single-file deliverables with full reference content in specs 02/06, so they are genuinely cohesive and splitting them along subcommand/test-class lines would create same-file contention — correctly kept whole (B25 pass). But a fresh loop agent could misread the 2-iteration estimate as "this item should be split."
- **Suggested fix:** No structural change (splitting would create same-file conflicts). Optionally add a note to items 002/003 that the 2-iteration estimate reflects the volume of reference code in specs 02/06, not multiple independent sub-deliverables. Confirm the loop runner treats `estimatedIterations > 1` as non-fatal.
- **References:** spec 02 (full reference impl), spec 06 §2 (test method table), backlog items 002/003
- **Checklist:** CHECK-B11, CHECK-B25

### V-007: dependsOn / specReferences are schema-optional but project-mandatory — document the convention
- **Severity:** improvement
- **Location:** Project backlog convention vs rauf schema (`/home/gary/workspace/rauf/schemas/backlog.schema.json`)
- **Issue:** The rauf schema marks only 7 fields required (id, type, priority, title, description, acceptanceCriteria, status); `dependsOn` and `specReferences` are optional. Every item in this backlog populates both, but a future item omitting them would be schema-valid while violating the forge convention that every item carries dependency and spec-traceability info. This is not a defect in the current artifact — all 23 items are complete — but the convention is currently enforced only by review, not by the schema.
- **Suggested fix:** No change to backlog.json. Optionally document in the forge backlog conventions that `dependsOn` and `specReferences` are project-mandatory even though schema-optional, so the convention is enforced intentionally.
- **References:** rauf schema `required` array, all 23 items in backlog.json
- **Checklist:** CHECK-B02

## Fix Execution Plan

### User Decisions Required
- **V-002 (priority inversion):** RESOLVED — user chose **(a) accept + annotate** (2026-06-11). Priorities unchanged; note added to item 023.
- **V-003 (empty templates/ dir):** RESOLVED — user chose **(b) clarifying note only** (2026-06-11). Relies on git not tracking empty dirs; note added to item 001.

### Execution Steps

Apply in order. Each step is self-contained.

#### Step 1: Add the SC-2 hand-usability acceptance criterion
- **Files:** specs/bootstrap/backlog.json
- **Addresses:** V-001
- **Checklist:** CHECK-B08
- **Action:** Append a new entry to item 023's `acceptanceCriteria` array verifying SC-2 (manually capture + recall one note using only knowledge/CONVENTIONS.md, confirm correct folder/frontmatter/H1/slug, cross-check with `tools/memory.py verify` → zero violations). Keep wording parallel to the existing SC-3/SC-4/SC-7 criteria. If the AC cites spec 03, add `specs/bootstrap/03-knowledge-conventions.md` to item 023's specReferences.
- **Depends on:** none
- **Rationale:** Closes the only Success-Criterion coverage hole; item 023 is already the consolidated SC gate.

#### Step 2: Resolve the B19 priority inversion on item 023
- **Files:** specs/bootstrap/backlog.json
- **Addresses:** V-002
- **Checklist:** CHECK-B19
- **Action:** Per the user's choice. (a) Add a note to item 023 stating its P2 dependencies (005,006,013,016,017,018) are required for the SC-7 existence check and the priority inversion is intentional. (b) Set `priority: 1` on items 005,006,013,016,017,018. (c) Split item 023 into two priority-matched gate items.
- **Depends on:** user decision

#### Step 3: Address the empty legacy `templates/` directory in item 001
- **Files:** specs/bootstrap/backlog.json
- **Addresses:** V-003
- **Checklist:** CHECK-B14, CHECK-B11
- **Action:** Per the user's choice — either add legacy `templates/` to item 001's removal step plus an acceptance criterion that it no longer exists, or add a clarifying note that git drops the empty dir automatically after the moves.
- **Depends on:** user decision (default: add clarifying note)

#### Step 4: Strengthen item 005 acceptance criteria with a verify check
- **Files:** specs/bootstrap/backlog.json
- **Addresses:** V-004
- **Checklist:** CHECK-B13, CHECK-B24
- **Action:** Add an acceptance criterion to item 005 that a note instantiated from Capture Note.md passes `python3 tools/memory.py verify <path>` with zero violations, and state whether the Source/Concept/Question templates are verify-expected or scaffold-exempt.
- **Depends on:** none

#### Step 5: Correct notes and document conventions
- **Files:** specs/bootstrap/.pipeline-state.json (forge-4-backlog.notes); optionally forge backlog convention docs; backlog.json items 002/003 notes
- **Addresses:** V-005, V-006, V-007
- **Checklist:** CHECK-B02, CHECK-B04, CHECK-B05, CHECK-B11, CHECK-B25
- **Action:** (V-005) Correct the forge-4-backlog notes to "types chore/feature/test (20/1/2); 17 P1 / 6 P2; no docs type." (V-006) Optionally add a note to items 002/003 explaining the 2-iteration estimate. (V-007) Optionally document that dependsOn/specReferences are project-mandatory though schema-optional.
- **Depends on:** none
- **Rationale:** Grouped as low-risk documentation/metadata cleanup, no effect on the build graph.

## Fix Progress
- Step 1: [APPLIED] 2026-06-11 — V-001: added SC-2 hand-usability acceptance criterion to item 023 + added 03-knowledge-conventions.md to its specReferences.
- Step 2: [APPLIED] 2026-06-11 — V-002: user chose accept+annotate; added priority note to item 023 explaining the intentional P1-gate-on-P2-deps ordering. Priorities unchanged.
- Step 3: [APPLIED] 2026-06-11 — V-003: user chose clarifying-note-only; added note to item 001 that the emptied legacy templates/ dir disappears via git (no explicit rm, not incomplete work).
- Step 4: [APPLIED] 2026-06-11 — V-004: added a "Capture Note.md derived note passes verify" acceptance criterion to item 005; clarified Source/Concept/Question templates are scaffold (not verify-required).
- Step 5: [APPLIED] 2026-06-11 — V-005: corrected forge-4-backlog notes in .pipeline-state.json (17 P1 / 6 P2; 20 chore/1 feature/2 test; no docs type). V-006: added estimatedIterations rationale notes to items 002/003. V-007: no-op — convention already followed by all 23 items; no project conventions file exists to host it (finding was explicitly optional, "no change to backlog.json").

Post-fix validation: `python3 -m json.tool` OK on both files; `rauf backlog validate` → valid=true, 0 findings; type/priority counts confirmed 20 chore / 1 feature / 2 test, 17 P1 / 6 P2.
