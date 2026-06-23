# Verification Report: bootstrap (specs) — Round 2
Date: 2026-06-11
Pipeline Stage: forge-verify-specs (re-verify after findings-applied)
Artifacts Reviewed:
- specs/bootstrap/PRD.md
- specs/bootstrap/tech-spec.md
- specs/bootstrap/00-core-definitions.md
- specs/bootstrap/01-architecture-layout.md
- specs/bootstrap/02-memory-cli.md
- specs/bootstrap/03-knowledge-conventions.md
- specs/bootstrap/04-architecture-definition.md
- specs/bootstrap/05-meta-foundation-roadmap.md
- specs/bootstrap/06-testing-strategy.md
- specs/bootstrap/TRACEABILITY.md

Method: 5 parallel forge-verifier agents, each assigned a disjoint dimension slice.
Traceability script: valid=true, 0 uncovered requirements, 0 orphaned references (38 requirements, 7 spec files).

## Summary
- Total checks executed: 38 of 38 (CHECK-S01–S38)
- Check results: 28 pass, 10 fail, 0 not-applicable (before dedup)
- Total findings (after dedup): 8
- Errors: 2 (V-002, V-004)
- Gaps: 2 (V-006, V-008)
- Inconsistencies: 1 (V-001)
- Improvements: 3 (V-003, V-005, V-007)

Dimension results:
- types/contracts (CHECK-S09–S13): 5/5 pass, 0 findings
- architecture/layout (CHECK-S05–S08, S32): 2 pass, 3 fail → 4 raw findings
- cross-reference & traceability (CHECK-S01–S04, S14–S17, S38): 6 pass, 3 fail → 3 raw findings
- testing strategy (CHECK-S33–S37): 4 pass, 1 fail → 1 finding
- integration & edge cases (CHECK-S18–S31): 11 pass, 3 fail → 3 raw findings

Post-dedup: arch V-121+V-122 and cross-ref V-141 and integration V-192 all flagged the same location (06 §5.1 SC-5 row); merged into one finding (V-002), CHECK-IDs unioned.

---

## Findings

### V-001: `sources/README.md` present in implementation spec tree but absent from tech-spec §2.1 tree
- **Severity:** inconsistency
- **Location:** `tech-spec.md` §2.1 (target tree) vs `01-architecture-layout.md` §1, §2.1 (migration map), §4.2
- **Issue:** `01-architecture-layout.md` §1 explicitly lists `knowledge/sources/README.md` as a tree node; §2.1's migration map shows it as authored from `01-sources/README.md`; §4.2's authoring inventory includes it. The tech-spec §2.1 tree lists `knowledge/sources/` with only a `reports/` child and no `README.md`. This is a real divergence: `01` treats `sources/README.md` as a required artifact, but the canonical tech-spec tree omits it.
- **Suggested fix:** Update `tech-spec.md` §2.1's `knowledge/sources/` block to add `│   │   ├── README.md` before the `reports/` child (matching `01` §1's tree), or add a note that folder READMEs are intentionally elided from the tech-spec tree. Preferring alignment: add the `README.md` line.
- **References:** `tech-spec.md` §2.1; `01-architecture-layout.md` §1, §2.1, §4.2; `03-knowledge-conventions.md` §3.4
- **Checklist:** CHECK-S06

### V-002: SC-5 row in 06 §5.1 has wrong roadmap path and wrong gate-field list (drops REQ-SEC-02 tie)
- **Severity:** error
- **Location:** `06-testing-strategy.md` §5.1 (SC-5 table row)
- **Issue:** Two defects in the same cell, both contradicting other specs:
  1. **Wrong path:** cites `meta/roadmap.md` but the canonical path is `roadmap/roadmap.md` everywhere else — tech-spec §2.1, `01` §1/§4.2, `04` §4.1, `05` §9 heading and body. There is no `meta/roadmap.md` in the layout.
  2. **Wrong gate fields:** the cell states "has all 6 fields (Name, Goal, Entry criteria, Exit criteria, Artifacts, Next-feature sketch)." The actual canonical 6-field gate block is defined in `05` §9.2 and tech-spec §3.13 as: *Entry prerequisites, Deliverable/runnable capability, Acceptance test, **Security/trust review**, Docs update required, Next phase unblocked when*. The 06 field names are invented and do not match. Critically, the **Security/trust review** field — which ties REQ-SEC-02 — is dropped. A verifier using `06` §5.1 as the SC-5 pass bar would accept a roadmap with no security/trust-review gate, silently breaking the REQ-SEC-02 enforcement mechanism.
- **Suggested fix:** In `06-testing-strategy.md` §5.1 SC-5 row:
  - Change `meta/roadmap.md` → `roadmap/roadmap.md`
  - Replace the parenthetical field list with: `(Entry prerequisites, Deliverable/runnable capability, Acceptance test, Security/trust review, Docs update required, Next phase unblocked when)`
  - Add or update the cross-reference to `05-meta-foundation-roadmap.md §9.2` (for the gate-field list) and `§9.3` (for the next-feature sketch).
- **References:** `05-meta-foundation-roadmap.md` §9.2 (canonical gate block), §9.3 (next-feature sketch); `tech-spec.md` §2.1, §3.13; `01-architecture-layout.md` §1, §3, §4.2; PRD REQ-SEC-02, REQ-ROAD-03, SC-5
- **Checklist:** CHECK-S06, CHECK-S08, CHECK-S14, CHECK-S15, CHECK-S30

### V-003: `01-architecture-layout.md` has no explicit exported-vs-internal (public API) statement
- **Severity:** improvement
- **Location:** `01-architecture-layout.md` (whole doc — no "Public API" / "exports vs. internal" section or statement)
- **Issue:** CHECK-S32 requires each implementation spec to have a clear "public API" section defining what is exported/stable vs. internal. `02-memory-cli.md` §0.2 marks internal helpers vs. the public subcommand surface; `00-core-definitions.md` §8 has an "authoritative home" table; `tech-spec.md` §2.2 names the two public contracts. `01` §3 "Stable paths" table is effectively the layout's public surface, and §1 "Infrastructure zones left in place" names internal zones — but neither section explicitly labels itself as "stable, agent-bindable contract" vs. "internal, may change."
- **Suggested fix:** Add one or two sentences to `01-architecture-layout.md` §3 framing the Stable-paths table as the layout's public contract: "The paths in this table are the stable, agent-bindable surface of the paios layout. All other paths under `knowledge/`, `meta/`, `tools/`, and `roadmap/` are internal and may be reorganized without notice — see tech-spec §2.2 for the two overarching public contracts." This makes the exported-vs-internal boundary explicit.
- **References:** `01-architecture-layout.md` §1, §3; `tech-spec.md` §2.2; `02-memory-cli.md` §0.2; `00-core-definitions.md` §8
- **Checklist:** CHECK-S32

### V-004: `04-architecture-definition.md` §4.1 cites tech-spec section number as a `05` section reference
- **Severity:** error
- **Location:** `04-architecture-definition.md` §4.1, memory-eval GATE paragraph (line ~272)
- **Issue:** The memory-eval gate is cross-referenced as "This is also a **roadmap phase gate** (`05`, §3.13/REQ-ROAD-03)". `05-meta-foundation-roadmap.md` has no §3.13 — its sections run §1–§9. §3.13 is the *tech-spec's* section number for roadmap phase gates. The author copied the tech-spec section number into a `05` citation. The roadmap gate block lives at `05` §9.2 (fixed gate fields) and §9.3 (worked Phase 1 gate). A fresh agent following the pointer `05 §3.13` would not find the gate.
- **Suggested fix:** In `04-architecture-definition.md` §4.1, change `(`05`, §3.13/REQ-ROAD-03)` to `(`05` §9.2/§9.3, REQ-ROAD-03)`.
- **References:** `05-meta-foundation-roadmap.md` §9.2, §9.3; `tech-spec.md` §3.13 (source of the stray number)
- **Checklist:** CHECK-S15

### V-005: TRACEABILITY.md SC-5 row references only `05 §9.3`, omitting the gate-field home at `05 §9.2`
- **Severity:** improvement
- **Location:** `TRACEABILITY.md` §3 (Success Criteria table), SC-5 row
- **Issue:** TRACEABILITY.md maps SC-5 to "`05` … §9.3 (next forge feature named + one-paragraph scope sketch)." That is accurate for half of SC-5, but SC-5 also requires every roadmap phase to carry the REQ-ROAD-03 gate fields, which are specified in `05` §9.2 (the fixed gate block), not §9.3. The single-section pointer under-traces the gate-field half. The automated validator only checks file-level linkage, so it did not catch this section-granularity gap.
- **Suggested fix:** In TRACEABILITY.md SC-5 row, update the section reference from `§9.3` to `§9.2 (fixed gate block), §9.3 (next forge feature named + one-paragraph scope sketch)`.
- **References:** PRD §8 SC-5; `05-meta-foundation-roadmap.md` §9.2, §9.3
- **Checklist:** CHECK-S38, CHECK-S15

### V-006: `capture` empty-slug exit-1 branch has no test in 06-testing-strategy.md
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §2.5 (capture tests table) and §5 (coverage obligations)
- **Issue:** `cmd_capture` has two distinct domain-error (exit 1) branches in `02-memory-cli.md`: (a) empty slug from `--title` (lines ~419–426) and (b) refuse-overwrite (lines ~430–433). §2.5 only covers the refuse-overwrite branch (`test_capture_refuses_overwrite`). There is no test for the empty-slug branch (e.g. `--title "???"` where `slug()` returns `""`). This contradicts §1's stated principle ("each subcommand's happy path **and** its error paths") and the §5 coverage obligation. The empty-slug branch is explicitly contracted in `02` §3 and `00` §7 (exit 1 = capture domain error) — it is a real path with no deferral note.
- **Suggested fix:** Add one row to the `06` §2.5 test table:
  `| test_capture_empty_slug_title_exit_1 | Invoke capture with --title "???" (produces empty slug); assert exit 1, error message on stderr naming the cause, no file written to knowledge/inbox/ (02 §3 lines 419-426). |`
  In §5, also correct the coverage obligation from "writes vs. refuse-overwrite/missing field" to "writes vs. refuse-overwrite vs. empty-slug" — there is no literal "missing field" exit-1 branch in capture (`--type` and `--title` missing → argparse exit 2, not capture domain exit 1).
- **References:** `02-memory-cli.md` §3 (lines ~419–426 empty-slug branch), §6, §7 Verification; `00-core-definitions.md` §7; `06-testing-strategy.md` §1, §2.5, §5
- **Checklist:** CHECK-S37, CHECK-S34

### V-007: `graphify` integration in `05 §7.1` names no shared type/contract at the boundary
- **Severity:** improvement
- **Location:** `05-meta-foundation-roadmap.md` §7.1 (graphify bullet)
- **Issue:** CHECK-S23 requires each integration point to explicitly name the shared types/contracts. The two current integrations (`~/.claude` and Obsidian) are well-typed. The `graphify` integration — the only seam that might later read/write the vault — is described only as "can write into an Obsidian vault (`--obsidian`) and serve a graph over MCP (`--mcp`)" without naming the contract graphify must honor. The implicit contract is the `00-core-definitions.md` §1–§4 convention (frontmatter schema + folder↔status + exempt-folder rule), but this is never stated. A future spec wiring graphify would have to re-derive it.
- **Suggested fix:** In `05` §7.1's graphify bullet, add one clause: "If later wired up, graphify reads the vault under the `00-core-definitions.md §1–§4` convention contract (frontmatter schema + folder↔status lifecycle + exempt-folder boundary); it MUST honor the exempt-folder rule (`sources/`, `maps/`) and the negative-memory floor (secret-tier data must never be indexed or served over MCP)."
- **References:** `05-meta-foundation-roadmap.md` §7.1; `00-core-definitions.md` §1.1, §4, §5; tech-spec §3.7 (build plan)
- **Checklist:** CHECK-S23

### V-008: Empty/degenerate inputs to `recall` and `verify` are unspecified (no contract, no tests)
- **Severity:** gap
- **Location:** `02-memory-cli.md` §4 (`recall`), §5 (`verify`); `06-testing-strategy.md` §2.6, §2.7
- **Issue:** Three degenerate inputs are unspecified:
  1. **`recall` with no QUERY and no filters** — §4 states "Absent QUERY → no text filter (structured filters still apply)," but with no filters either, the result is "match everything." Whether that is intended (full vault dump) or should produce a usage hint is not stated, and there is no test for it.
  2. **`recall` against an empty vault** — `_iter_recall_notes` skips non-existent dirs, so the result is "no matches," but this is never stated as the contract nor tested.
  3. **`verify` on an empty file** — `parse_note` on an empty string finds no `---\n` fence → returns empty frontmatter + empty body → yields `PARSE_ERROR` + `NO_H1`. This is reasonable behavior but is never stated and has no test. An agent writing a stub file would encounter this path.
- **Suggested fix:** (a) In `02` §4, add: "`recall` with neither QUERY nor any filter lists every parseable note in `RECALL_FOLDERS` (full dump); an empty or absent lifecycle folder contributes no hits and is not an error." (Adjust if the intended behavior is a usage hint instead — see User Decisions.) (b) In `02` §5, add a note: "An empty or whitespace-only file returns `PARSE_ERROR` + `NO_H1`; this is the expected behavior for agent-authored stub files." (c) Add three tests to `06`: `test_recall_no_args_lists_all` (§2.7), `test_recall_empty_vault_exit_zero` (§2.7), `test_verify_empty_file` (§2.6). Reflect these in §5 coverage obligations.
- **References:** `02-memory-cli.md` §4 (`_iter_recall_notes`), §5 (`verify_note`), §2 (`parse_note`); `06-testing-strategy.md` §2.6, §2.7, §5
- **Checklist:** CHECK-S28

---

## Fix Execution Plan

### User Decisions Required

**V-008 (empty recall behavior):** Confirm the intended behavior of `recall` with no QUERY and no filters:
- Option A: Full vault dump — every parseable note in RECALL_FOLDERS is listed (suggested fix as written above)
- Option B: Usage hint — print a short help message and exit 0 (modify `02` §4 wording and test accordingly)

All other findings can be applied directly without user input.

### Execution Steps

Apply in order; Steps 1–5 are independent and can be applied in any sequence or in parallel. Step 6 must follow Step 1 (same file). Step 7 requires the user decision on V-008 and must follow Step 6 (same file).

#### Step 1: Fix section reference in 04-architecture-definition.md §4.1
- **Files:** `specs/bootstrap/04-architecture-definition.md`
- **Addresses:** V-004
- **Checklist:** CHECK-S15
- **Action:** Find the memory-eval GATE paragraph in §4.1 (search for `§3.13/REQ-ROAD-03`). Change `(`05`, §3.13/REQ-ROAD-03)` → `(`05` §9.2/§9.3, REQ-ROAD-03)`.
- **Depends on:** none
- **Rationale:** Single-occurrence reference correction; no content change.

#### Step 2: Fix TRACEABILITY.md SC-5 section reference
- **Files:** `specs/bootstrap/TRACEABILITY.md`
- **Addresses:** V-005
- **Checklist:** CHECK-S38, CHECK-S15
- **Action:** In §3 Success Criteria table, SC-5 row: change `§9.3 (next forge feature…)` to `§9.2 (fixed gate block), §9.3 (next forge feature named + one-paragraph scope sketch)`.
- **Depends on:** none
- **Rationale:** Single-occurrence section-granularity correction.

#### Step 3: Fix tech-spec.md §2.1 tree to include sources/README.md
- **Files:** `specs/bootstrap/tech-spec.md`
- **Addresses:** V-001
- **Checklist:** CHECK-S06
- **Action:** In §2.1's `knowledge/sources/` tree block, add `│   │   ├── README.md` on a new line before `│   │   └── reports/` (matching `01` §1's layout). If the sources block uses `└──` for the sole child, convert it: change `└── reports/` to `├── README.md` then `└── reports/`.
- **Depends on:** none
- **Rationale:** Aligns the tech-spec tree with the normative implementation spec.

#### Step 4: Add public-API statement to 01-architecture-layout.md §3
- **Files:** `specs/bootstrap/01-architecture-layout.md`
- **Addresses:** V-003
- **Checklist:** CHECK-S32
- **Action:** At the start (or end) of §3 "Stable paths", add: "The paths in this table are the stable, agent-bindable surface of the paios layout — see tech-spec §2.2 for the two overarching public contracts. All other paths under `knowledge/`, `meta/`, `tools/`, and `roadmap/` are internal and may be reorganized without notice."
- **Depends on:** none
- **Rationale:** One-sentence clarification; makes the exported-vs-internal boundary explicit.

#### Step 5: Name the graphify contract in 05-meta-foundation-roadmap.md §7.1
- **Files:** `specs/bootstrap/05-meta-foundation-roadmap.md`
- **Addresses:** V-007
- **Checklist:** CHECK-S23
- **Action:** In §7.1's graphify bullet, append: "If later wired up, graphify reads the vault under the `00-core-definitions.md §1–§4` convention contract (frontmatter schema + folder↔status lifecycle + exempt-folder boundary); it MUST honor the exempt-folder rule (`sources/`, `maps/`) and the negative-memory floor (secret-tier data must never be indexed or served over MCP)."
- **Depends on:** none
- **Rationale:** Single-clause addition; pre-states the boundary contract for the future integration spec.

#### Step 6: Fix SC-5 row in 06-testing-strategy.md §5.1 AND add empty-slug capture test
- **Files:** `specs/bootstrap/06-testing-strategy.md`
- **Addresses:** V-002, V-006
- **Checklist:** CHECK-S06, CHECK-S08, CHECK-S14, CHECK-S15, CHECK-S30, CHECK-S34, CHECK-S37
- **Action:**
  1. In §5.1 SC-5 table row: change `meta/roadmap.md` → `roadmap/roadmap.md`; replace the field-list parenthetical with `(Entry prerequisites, Deliverable/runnable capability, Acceptance test, Security/trust review, Docs update required, Next phase unblocked when)`; update the cross-ref to point to `05-meta-foundation-roadmap.md §9.2` (gate-field list) and `§9.3` (next-feature sketch).
  2. In §2.5 capture tests table, add row: `| test_capture_empty_slug_title_exit_1 | Invoke capture with --title "???" (slug() → ""); assert exit 1, error message on stderr, no file written to knowledge/inbox/. (02 §3) |`
  3. In §5 coverage obligations, change "writes vs. refuse-overwrite/missing field" → "writes vs. refuse-overwrite vs. empty-slug".
- **Depends on:** none (Steps 1–5 can have run in any order)
- **Rationale:** Two logical fixes in one file pass to minimize edit iterations.

#### Step 7: Specify degenerate inputs in 02-memory-cli.md and add tests to 06-testing-strategy.md
- **Files:** `specs/bootstrap/02-memory-cli.md`, `specs/bootstrap/06-testing-strategy.md`
- **Addresses:** V-008
- **Checklist:** CHECK-S28
- **Action (depends on user decision — Option A below; adjust if Option B):**
  1. In `02-memory-cli.md` §4, add: "`recall` with neither QUERY nor any filter lists every parseable note in `RECALL_FOLDERS` (full dump); an empty or absent lifecycle folder contributes no hits and is not an error."
  2. In `02-memory-cli.md` §5 (or as a note under §2 `parse_note`), add: "An empty or whitespace-only file (no frontmatter fence found) yields `PARSE_ERROR` + `NO_H1`; this is the expected outcome for stub files."
  3. In `06-testing-strategy.md` §2.7 recall tests table, add two rows: `test_recall_no_args_lists_all` and `test_recall_empty_vault_exit_zero`.
  4. In `06-testing-strategy.md` §2.6 verify tests table, add one row: `test_verify_empty_file` (empty file → exit 1, PARSE_ERROR + NO_H1 in output).
  5. Update §5 coverage obligations to list these three new test names.
- **Depends on:** Step 6 (same file: `06-testing-strategy.md`); user decision on V-008
- **Rationale:** Edge-case contract + test coverage in one coordinated pass across both behavioral spec and testing spec.

## Fix Progress

- Step 1: [APPLIED] 2026-06-11 — Fixed `04-architecture-definition.md` §4.1: changed `(05, §3.13/REQ-ROAD-03)` → `(05 §9.2/§9.3, REQ-ROAD-03)`
- Step 2: [APPLIED] 2026-06-11 — Fixed `TRACEABILITY.md` SC-5 row: added §9.2 (fixed gate block) alongside §9.3 reference
- Step 3: [APPLIED] 2026-06-11 — Fixed `tech-spec.md` §2.1 tree: added `README.md` child under `knowledge/sources/`
- Step 4: [APPLIED] 2026-06-11 — Added public-contract statement to `01-architecture-layout.md` §3 Stable-paths preamble
- Step 5: [APPLIED] 2026-06-11 — Added graphify integration contract clause to `05-meta-foundation-roadmap.md` §7.1
- Step 6: [APPLIED] 2026-06-11 — Fixed `06-testing-strategy.md` §5.1 SC-5 row (path + gate fields); added `test_capture_empty_slug_title_exit_1` to §2.5; updated §5 coverage obligations (V-002, V-006)
- Step 7: [APPLIED] 2026-06-11 — Added no-args/empty-vault recall contract to `02-memory-cli.md` §4; added empty-file outcome note to `02` §2; added `test_verify_empty_file` to `06` §2.6; added `test_recall_no_args_lists_all` and `test_recall_empty_vault_exit_zero` to `06` §2.7; updated §5 coverage obligations (V-008, Option A)
