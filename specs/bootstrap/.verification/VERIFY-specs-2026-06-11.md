# Verification Report: bootstrap (specs)
Date: 2026-06-11
Pipeline Stage: forge-3-specs (complete) → forge-4-backlog (pending)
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

Verification method: 5 parallel forge-verifier subagents (dimensions: types/contracts, architecture/layout, cross-reference/traceability, testing strategy, integration). Traceability script returned valid=true, 0 uncovered requirements, 0 orphaned references. Findings synthesized and deduplicated by parent session; V-NNN IDs are unique across all dimensions.

Checks executed: 42 total (8 types/contracts + 12 architecture/layout + 8 cross-reference/traceability + 6 testing/strategy + 8 integration). Results across dimensions: ~20 pass, ~22 fail/flag. One integration finding (forge.config.json testCommand/typeCheckCommand) was verified as correct against the actual file and dropped.

## Summary
- Total findings: 27
- Errors: 2
- Gaps: 7
- Inconsistencies: 5
- Improvements: 13

---

## Findings

### V-001: `_display_path` references undefined `REPO_ROOT` constant — breaks `recall` entirely
- **Severity:** error
- **Location:** `02-memory-cli.md`, §4 (`_display_path`, the `relative_to(REPO_ROOT)` line)
- **Issue:** The `_display_path` helper does `return str(Path(abs_path).resolve().relative_to(REPO_ROOT))`, but `REPO_ROOT` is **never defined** anywhere in the spec. `02 §0.3` deliberately replaced module-level constants with the functions `repo_root()`, `vault_root()`, `inbox_dir()` and explicitly states: "Every subcommand resolves paths through these functions (never a cached module-level `VAULT_ROOT`/`INBOX_DIR` constant)." A developer implementing `02` verbatim produces code that raises `NameError: name 'REPO_ROOT' is not defined` on every `recall` hit, breaking the `recall` output contract (§4: "Prints one `path  [type, status]` line per hit"), blocking SC-4, and causing `06 §2.7` recall unit tests to fail. Even if a constant were added, it would bypass the `AI_OS_REPO_ROOT` test override (per `06 §2.2`), since a cached constant captures the root at import time before the env var is set.
- **Suggested fix:** In `02 §4`, change `_display_path`'s body: replace `relative_to(REPO_ROOT)` with `relative_to(repo_root())`. Keep the existing `try/except ValueError: return abs_path` fallback. Optionally add a docstring note that it resolves via `repo_root()` to honor `AI_OS_REPO_ROOT` override (consistent with §0.3).
- **References:** `02-memory-cli.md` §0.3 (function-based root resolution, "never a cached module-level constant"), §4 (`cmd_recall` calls `_display_path`); `06-testing-strategy.md` §2.2 (`AI_OS_REPO_ROOT` in setUp/tearDown), §2.7 (recall tests that assert on output)
- **Checklist:** CHECK-S01, CHECK-S03, CHECK-S17, CHECK-S31, CHECK-S34

---

### V-002: `02-memory-cli.md §5.2` is a broken cross-reference in three specs — `recall` is at §4
- **Severity:** error
- **Location:** `00-core-definitions.md` §3 lifecycle diagram (line ~180); `03-knowledge-conventions.md` §1.4 lifecycle diagram (line ~125); `06-testing-strategy.md` §2.7 recall test table (line ~258)
- **Issue:** Three specs cite the `recall` command as `02-memory-cli.md §5.2`. In `02`, `recall` is section **§4** (`## 4. recall (REQ-GLUE-01 — tech-spec §5.2)`, line 552). The `§5.2` in `02`'s header refers to the **tech-spec's** section number (which is the traceability cross-reference), not `02`'s own numbering. `02 §5` is `verify`, and `02` has no `§5.2` at all. A reader following `02-memory-cli.md §5.2` lands in the `verify` section or off the end of the document. This fails CHECK-S20 (all cross-spec references resolve to existing sections).
- **Suggested fix:** In each of the three files, change the citation from `02-memory-cli.md §5.2` (or `02 §5.2`) to `02-memory-cli.md §4`. Specifically: `00-core-definitions.md` line ~180, `03-knowledge-conventions.md` line ~125, `06-testing-strategy.md` line ~258.
- **References:** `02-memory-cli.md` §4 (line 552 — the actual `recall` section header); tech-spec §5.2 (the external section the header cites in parentheses)
- **Checklist:** CHECK-S20

---

### V-003: `folder-readme` tag provides no predicate exemption — lifecycle-folder READMEs would fail `verify`
- **Severity:** gap
- **Location:** `00-core-definitions.md` §1.1 (exempt folders are `sources`/`maps` only) and §1.3 (predicate scope = any lifecycle-folder Markdown file); `03-knowledge-conventions.md` §3.1–§3.4 (folder READMEs carry `tags: [folder-readme]`, no `type:`, no `status/*`)
- **Issue:** `03 §3.1–§3.4` assert that folder READMEs "are not lifecycle notes that must pass `verify`." But `00 §1.1` defines the `verify` scope as any Markdown file under a lifecycle folder, with only `sources/` and `maps/` as folder-scoped exemptions — **no tag-scoped exemption exists**. Three of the four folder READMEs (`knowledge/inbox/README.md`, `knowledge/notes/README.md`, `knowledge/archive/README.md`) live in lifecycle folders. By the normative `00` predicate, running `verify` on them would emit `MISSING_TYPE`, `NO_STATUS_TAG`, and `MISSING_CREATED`. The spec has no mechanism (a tag-based carve-out in `00 §1.3`, an explicit "READMEs are never passed to `verify`" scope statement, or an exclusion in `02 §5.3`) to honor `03`'s prose claim. The SC-3 CI check (`06 §3`) could inadvertently catch folder READMEs if the loop agent places one.
- **Suggested fix:** Resolve explicitly in `00`: either (a) add a normative tag-based carve-out to `00 §1.1`/`§1.3` that files tagged `folder-readme` are exempt even in lifecycle folders (and reflect this in `02 §5.3`'s exemption logic), or (b) state in `00`/`03` that folder READMEs are **never passed to `verify`** — not a scope/CI obligation — so `verify <README>` reporting violations is expected and irrelevant. Whichever is chosen, make `03`'s "are not lifecycle notes that must pass `verify`" prose match the `00` predicate's actual scope.
- **References:** `00-core-definitions.md` §1.1, §1.3; `02-memory-cli.md` §5.3 (verify_note exemption keyed on folder, not tag); `03-knowledge-conventions.md` Folder READMEs intro, §3.1–§3.4
- **Checklist:** CHECK-S01, CHECK-S04, CHECK-S06

---

### V-004: Migration §2.3 and §2.4 are incomplete — `01-sources/reports/` drop and `assets/` retention not surfaced in the ordered procedure
- **Severity:** gap
- **Location:** `01-architecture-layout.md` §2.1 (table), §2.3 (directory removal list), §2.4 (ordered steps)
- **Issue:** Two execution-critical details are split across the table and the ordered procedure without cross-links, risking an executor missing them: (a) `01-sources/reports/.gitkeep` is marked "drop" in the §2.1 table, but §2.3's directory-removal inventory does not restate it — the removal is only implied by the parent `01-sources/` removal. tech-spec §6.5 lists this `.gitkeep` explicitly; `01 §2.3` does not. A fresh executor reading only §2.3/§2.4 could miss the drop. (b) `assets/.gitkeep` is marked "retain" in §2.1, but §2.4 step 7 ("Remove emptied legacy dirs") has no explicit exclusion for `assets/`. Since `assets/` holds only a `.gitkeep`, it looks empty and a careless executor could sweep it.
- **Suggested fix:** (a) In `01 §2.3`, add `01-sources/reports/` to the dropped-placeholder-dirs parenthetical, or add a note "the `01-sources/reports/.gitkeep` drop is captured in §2.1." (b) In `01 §2.4` step 7 (or §2.3), add an explicit exclusion: "Do **not** remove `assets/` — it is a retained Obsidian attachment zone (§5), not a legacy dir, even though it holds only `.gitkeep`."
- **References:** `01-architecture-layout.md` §2.1 (lines 102, 116), §2.3 (lines 128–133), §2.4 step 7; tech-spec §6.5 (explicit `.gitkeep` drop list)
- **Checklist:** CHECK-S07, CHECK-S25

---

### V-005: `meta/sc3-check.md` structural contract is split and no spec's Verification asserts the file is created
- **Severity:** gap
- **Location:** `01-architecture-layout.md` §4.2 (inventory row: content spec = `06`); `06-testing-strategy.md` §3 (content contract); `05-meta-foundation-roadmap.md` §Verification (final item: "referenced, authored per `06`")
- **Issue:** `01 §4.2` assigns `meta/sc3-check.md` content to spec `06`. `06 §3` calls itself "the content contract for `meta/sc3-check.md`." This is internally consistent for the *procedure*. However: (1) No spec's Verification checklist asserts that `meta/sc3-check.md` actually **exists at that path** — `05`'s Verification only says it is "referenced, not duplicated here," and `06`'s Verification asserts the procedure is documented, not that the file is created. A forge-5 author could satisfy both checklists without ever writing the file. (2) `06 §3` enumerates five procedural steps but does not frame them as a **required section outline** for the file, making its structural contract implicit.
- **Suggested fix:** (a) Add a Verification checkbox to `06` (or `01 §4.3`): "`meta/sc3-check.md` exists at that path and contains the §3 procedure (setup → write note → run verify → assert zero violations → pass/fail predicate)." (b) In `06 §3`, add a "Required sections" line framing the five steps as the file's section floor (e.g., "Setup / Task / Run / Assert / Pass-fail predicate"). In `01 §4.2`'s row, add a note: "structure = `06 §3` steps 1–4 + fixed predicate."
- **References:** `01-architecture-layout.md` §4.2/§4.3; `05-meta-foundation-roadmap.md` §Verification (last item); `06-testing-strategy.md` §3; PRD SC-3/SC-7
- **Checklist:** CHECK-S22, CHECK-S31, CHECK-S33, CHECK-S37

---

### V-006: SC-1, SC-2, SC-5, SC-6, SC-7 have no stated verification owner — no acceptance procedure specified
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §1 (scope) and §3–§4 (only SC-3 and SC-4 have acceptance procedures)
- **Issue:** The PRD (§8) defines seven success criteria. `06`'s scope (§1) frames testing as "the one script + the two agent-facing done-bars (SC-3, SC-4)." It is silent on SC-1 (every pillar has decision + rejected-alternative + citation), SC-2 (memory conventions usable by hand — capture and recall a real note), SC-5 (roadmap names next forge feature + gate fields), SC-6 (reports relocated, seed notes archived), and SC-7 (foundation artifacts exist in single canonical homes). All five have concrete, checkable predicates. TRACEABILITY.md §3 maps them to *content* specs (`03`, `04`, `05`, `01`) but no doc owns their *verification procedure* — there is no statement of who runs the check, when, or what pass/fail looks like. A forge-5 author has no explicit done-bar for these five criteria.
- **Suggested fix:** Add a subsection to `06` (e.g. `§5.1 "Document-level success criteria"`) that, for each of SC-1/2/5/6/7, states: the concrete check, who performs it (agent/human), when (forge-5 authoring pass vs. post-migration), and a pass/fail predicate. If they are intentionally out of scope for the *unittest suite*, say so explicitly ("SC-n is a structural existence check, verified during forge-5 authoring, not by `test_memory.py`") and point to the owning content spec. SC-2 overlaps strongly with the SC-4 smoke run (§2.5/§2.7 recall tests) and should be cross-referenced.
- **References:** PRD.md §8 (SC-1…SC-7); TRACEABILITY.md §3; `03 §1.8` (SC-2 worked example); `01` (SC-6/SC-7 layout); `05 §9` (SC-5 roadmap gate); `04 §3.2` (SC-1 floor)
- **Checklist:** CHECK-S29, CHECK-S30

---

### V-007: No test specified for `capture --source`/`--up` optional frontmatter path
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §2.5 (capture tests, lines ~202–215)
- **Issue:** `capture` accepts `--source` and `--up` flags, and `_render_note` (`02 §3`, lines ~520–523) conditionally emits `up: "[[..]]"` / `source: "[[..]]"` lines only when those flags are given. This is the only conditional frontmatter-emission branch in `capture` and a distinct code path: the produced note must round-trip through `parse_note` and still pass `verify`. None of the seven §2.5 capture tests exercises `--source`/`--up`. A regression that mis-renders optional-link lines (e.g. drops the quotes, breaking `_strip_quotes`) would not be caught by the test suite.
- **Suggested fix:** Add a capture test row to `06 §2.5`: `test_capture_with_source_and_up_links` — invoke `capture` with `--source "[[aois-deep-research-gpt]]"` and `--up "[[Some MOC]]"`, assert the written frontmatter contains `source:` and `up:` keys with quote-stripped wikilink values (via `parse_note`), and assert the note still passes `verify`.
- **References:** `02-memory-cli.md` §3 (`_render_note` up/source branch, lines ~520–523), §2 (`_strip_quotes`, lines ~330–342); `00-core-definitions.md` §2.1 (optional fields)
- **Checklist:** CHECK-S25, CHECK-S29

---

### V-008: `recall` output-format contract (`path  [type, status]`) and `?` fallback are pinned by no test
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §2.7 (recall tests, lines ~248–265); `02-memory-cli.md` §4 (lines ~607–608 output format)
- **Issue:** `02 §4` specifies recall's per-hit output as `path  [type, status]` — a two-space-separated line ending with the note's `type` tag and its first `status/*` tag. The `?`-fallback is used when `type`/`status` is absent (`note.note_type or '?'`, `_first_status(note) or '?'`). The §2.7 recall tests assert *which notes* appear (e.g., "returns the note whose H1 is Memory tiers") but never assert the *shape* of each output line. A regression that breaks the `[type, status]` suffix, changes the separator, or drops the `?` fallback would not be caught. The `?`-fallback branch — a parseable note with no `status/*` tag, which `recall` still lists (unlike `verify`) — is an error-adjacent path unrepresented in the test strategy.
- **Suggested fix:** Add two rows to `06 §2.7`: (a) `test_recall_output_line_format` — a known vault note of type `concept`, status `status/seed`; assert each hit line matches the regex `r".+  \[concept, status/seed\]"`; (b) `test_recall_output_no_status_shows_question_mark` — a parseable note without a `status/*` tag; assert the output line ends `[concept, ?]` (or `[?, ?]` if also no type).
- **References:** `02-memory-cli.md` §4 (lines ~570, ~607–608 output format; `_first_status`, lines ~700–709; `note.note_type or '?'`)
- **Checklist:** CHECK-S25, CHECK-S29

---

### V-009: No test asserts `_display_path` renders repo-relative output — `REPO_ROOT` bug undetectable
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §2.7 (recall tests); `02-memory-cli.md` §4 (`_display_path`)
- **Issue:** Every `recall` hit passes through `_display_path` to format the output path. The existing §2.7 tests assert note *presence* (which files appear in stdout) but do not assert the *form* of the path (absolute vs. repo-relative). A test author could satisfy all listed §2.7 assertions by checking that an absolute path or a home-dir path appears in stdout, and the `REPO_ROOT` NameError (V-001) would go undetected if the error is caught and a fallback path is printed. Without a test that pins the display-path form, the output contract of `recall` is partially unverified. This is a testing-strategy gap independent of (but related to) V-001.
- **Suggested fix:** Add to `06 §2.7`: `test_recall_output_path_is_repo_relative` — set `AI_OS_REPO_ROOT` to the temp vault root (as in §2.2 setUp), run `recall` with a query that matches one note, assert the output line's path is **repo-relative** (does not start with `/` or `~`). This forces `_display_path` to resolve against `repo_root()` and fail loudly if `REPO_ROOT` is undefined or if the constant bypasses the override.
- **References:** `02-memory-cli.md` §4 (`_display_path`, `cmd_recall`); `06-testing-strategy.md` §2.2 (`AI_OS_REPO_ROOT` setUp), §2.7
- **Checklist:** CHECK-S25, CHECK-S29

---

### V-010: `STATUS_TAGS` binding table claims `verify` consumes it, but `verify_note` uses prefix matching
- **Severity:** inconsistency
- **Location:** `02-memory-cli.md` §0.2 binding table (row: `STATUS_TAGS … Used by: verify (status-tag membership)`); `02-memory-cli.md` §5.3 (`verify_note` predicate #4 and `_first_status`)
- **Issue:** `00 §6` defines `STATUS_TAGS` as a closed frozenset. `02 §0.2` and its `## Dependencies` block assert `STATUS_TAGS` is "Used by: `verify` (status-tag membership)." But the actual `verify_note` code (§5.3) determines status tags via `t.startswith("status/")` (predicate #4, NO_STATUS_TAG check) and `_first_status` — neither references `STATUS_TAGS`. The constant is declared and claimed-consumed but is dead in the implementation spec. This also creates a latent semantic gap: `00 §2.2` defines `status/*` as a **closed set**, yet check #4 accepts any `status/`-prefixed tag, meaning `status/bogus` would satisfy the predicate even though it is not in the closed set.
- **Suggested fix:** Decide and make consistent: (a) if the closed set is meant to be enforced, have `02 §5.3` predicate #4 test membership in `STATUS_TAGS` and update `00 §1.3 #4` to state the closed-set predicate; or (b) if prefix-matching is intentional, correct `02 §0.2`'s binding table "Used by" cell to say `STATUS_TAGS` is a *documented constant, not consumed by the glue* (mirroring how `SensitivityTier` is honestly marked "unused by glue"), and update the Dependencies list accordingly. Update `00 §6`'s `STATUS_TAGS` docstring to match whichever interpretation is chosen.
- **References:** `00-core-definitions.md` §2.2 (closed status set), §1.3 #4, §6 (`STATUS_TAGS`); `02-memory-cli.md` §0.2 (binding table), §5.3 (`verify_note` predicate #4, `_first_status`), §Dependencies
- **Checklist:** CHECK-S01, CHECK-S04, CHECK-S06

---

### V-011: `tools/memory.py` stdlib import set is inconsistent between tech-spec §5 and §9
- **Severity:** inconsistency
- **Location:** `tech-spec.md` §5 (line ~476) and §9 (line ~639)
- **Issue:** The stdlib import set is stated three times and does not match: tech-spec §5 lists "`argparse`, `pathlib`, `re`, `datetime`, `sys`" — omitting `os`, `dataclasses`, `enum`. tech-spec §9 lists "`argparse`, `pathlib`, `re`, `datetime`, `sys`, `os`" — omitting `dataclasses`, `enum`. `02-memory-cli.md §0.2`/Dependencies (the authoritative implementation spec) lists all eight: `argparse`, `datetime`, `os`, `re`, `sys`, `dataclasses`, `enum`, `pathlib` (plus `from __future__ import annotations`). The module-boundary contract ("stdlib-only, no internal package, this exact import set") is load-bearing in §6.2 (integration contract with the Python runtime); mismatched lists could cause an implementer reading only the tech-spec to miss required imports.
- **Suggested fix:** In tech-spec §5 and §9, normalize the import list to: `argparse`, `datetime`, `os`, `re`, `sys`, `dataclasses`, `enum`, `pathlib` (plus `from __future__ import annotations`), matching `02 §0.2`'s verification checklist as the authoritative source.
- **References:** `tech-spec.md` §5, §9; `02-memory-cli.md` §0.2/Dependencies/Verification
- **Checklist:** CHECK-S07, CHECK-S26

---

### V-012: Forward and backward traceability disagree on which `03` sections home REQ-MEM-01
- **Severity:** inconsistency
- **Location:** `TRACEABILITY.md` §1.3 forward matrix (REQ-MEM-01 → `03 §1.4`); `03-knowledge-conventions.md` §Requirement Coverage table (REQ-MEM-01 → `§1.3, §1.5`)
- **Issue:** The forward matrix maps REQ-MEM-01 to `03 §1.4` (capture→distill→recall lifecycle — the natural home for the "lifecycle" clause of REQ-MEM-01). The backward per-doc table in `03` maps REQ-MEM-01 to `§1.3, §1.5` (folder↔status invariant; filename=identity). These are disjoint section sets; the lifecycle section `§1.4` — the clearest REQ-MEM-01 evidence — is absent from the backward table. The matrix header asserts the forward and backward indices are consistent; here they are not (CHECK-S19).
- **Suggested fix:** Reconcile both indices. The correct set is `§1.3, §1.4, §1.5` (the lifecycle lifecycle→folder→name triad). Add `§1.4` to `03`'s backward table REQ-MEM-01 row, and verify the forward matrix is updated to match (or confirm `§1.4` is already there and only the backward table needs updating).
- **References:** `TRACEABILITY.md` §1.3; `03-knowledge-conventions.md` §Requirement Coverage, §1.4 (line ~116); PRD REQ-MEM-01
- **Checklist:** CHECK-S18, CHECK-S19

---

### V-013: Forward and backward traceability disagree on SC-2 — backward table cites §1.5, not §1.8
- **Severity:** inconsistency
- **Location:** `TRACEABILITY.md` §3 (SC-2 → `03 §1.7, §1.8`); `03-knowledge-conventions.md` §Requirement Coverage (SC-2 → `§1.5, §1.7`)
- **Issue:** The forward matrix correctly maps SC-2 to `03 §1.7` (recall by hand) and `§1.8` (worked capture→recall example — explicitly headed "— SC-2" and described as demonstrating "the full SC-2 loop"). The backward table in `03` maps SC-2 to `§1.5, §1.7`. Section `§1.5` is "Filename = identity," which does not address SC-2's "capture and recall a real note by hand" criterion. Section `§1.8` — the strongest SC-2 evidence — is entirely absent from the backward table.
- **Suggested fix:** Change the `03` backward table SC-2 row from `§1.5, §1.7` to `§1.7, §1.8`, matching the forward matrix and the section headings (both §1.7 and §1.8 carry the "— SC-2" marker).
- **References:** `TRACEABILITY.md` §3 (SC-2 forward entry); `03-knowledge-conventions.md` §Requirement Coverage, §1.7 (line ~177), §1.8 (line ~195); PRD SC-2
- **Checklist:** CHECK-S19, CHECK-S22

---

### V-014: Sensitivity-tier canonical home is ambiguous — `00 §8` says "link-only" but `00 §5` is a full definition
- **Severity:** inconsistency
- **Location:** `00-core-definitions.md` §5 (full tier table with `SensitivityTier` enum values), §8 ("Restated (link-only) in: 00 §5")
- **Issue:** `00 §8`'s canonical-home table says the sensitivity tiers are "Restated (link-only) in: this spec §5," naming `meta/security-posture.md` as the canonical home. But `00 §5` is not a link — it contains the full three-row tier table with `SensitivityTier` enum values. This means the tiers are *defined* in two places (`00 §5` and `meta/security-posture.md`) with no single-source-of-truth mechanism. `05 §5.1` instructs the author to "reproduce the tiers table verbatim from `00 §5`," adding a third copy. If the PRD tier list changes, all three copies must be manually synchronized. Per REQ-NFR-AGENT-01 ("exactly one authoritative home per rule"), this is an inconsistency. The analogous convention-contract entry in `00 §8` correctly documents the forge-internal mirror vs. user-facing canonical home duality; the sensitivity-tier entry does not.
- **Suggested fix:** In `00 §8`, update the "Sensitivity tiers" row to mirror the convention-contract treatment: label `00 §5` as "forge-internal normative mirror (must agree with `meta/security-posture.md`)" and `meta/security-posture.md §5.1` as "user-facing canonical home." Add an explicit "two must agree" note. Optionally add a Verification checkbox in `06` asserting the `00 §5` table and `meta/security-posture.md §5.1` table are field-for-field identical (parallel to the `FOLDER_STATUS` cross-check).
- **References:** `00-core-definitions.md` §5, §8; `05-meta-foundation-roadmap.md` §5.1; PRD REQ-NFR-AGENT-01
- **Checklist:** CHECK-S34, CHECK-S37

---

### V-015: `05 §5.1` omits the `SensitivityTier` enum-constant column that `00 §5` carries
- **Severity:** improvement
- **Location:** `05-meta-foundation-roadmap.md` §5.1 (tiers table)
- **Issue:** `00 §5` defines the three-row tier table with both a prose label column and a `SensitivityTier` enum-constant column (`OPEN`/`SENSITIVE`/`SECRET` = `"open"`/`"sensitive"`/`"secret"`). `05 §5.1` instructs the author to "reproduce the tiers table verbatim from `00 §5`," but the quoted table in `05 §5.1` omits the enum-constant column. A reader cross-referencing the user-facing `meta/security-posture.md` posture to the code enum in `tools/memory.py` has to infer the mapping. Including the enum column closes this cross-reference gap when the two-table match is verified.
- **Suggested fix:** In `05 §5.1`, add the `SensitivityTier` enum-constant column to the reproduced table (or a one-line note: "enum: `SensitivityTier.OPEN/SENSITIVE/SECRET`"), so the user-facing posture doc and `00 §6` code enum are visibly the same contract when verified field-for-field.
- **References:** `00-core-definitions.md` §5, §6; `05-meta-foundation-roadmap.md` §5.1; `03-knowledge-conventions.md` §1.9
- **Checklist:** CHECK-S04, CHECK-S07

---

### V-016: `FOLDER_STATUS` constant and `ViolationCode` string share the same identifier — cosmetic collision
- **Severity:** improvement
- **Location:** `00-core-definitions.md` §6 (`FOLDER_STATUS` dict constant) and §6.1 (`FOLDER_STATUS` ViolationCode string)
- **Issue:** The violation code string `"FOLDER_STATUS"` and the module-level dict constant `FOLDER_STATUS` share the same name but are in different namespaces. In prose like "`FOLDER_STATUS.get(folder, …)`" appearing near `Violation("FOLDER_STATUS", …)`, the collision is mildly confusing. No functional impact in the implementation; purely a readability issue in the spec.
- **Suggested fix:** (Optional) Rename the violation code to `"BAD_FOLDER_STATUS"` or the constant to `FOLDER_STATUS_MAP` to remove the lexical collision. If left as-is, add a parenthetical in `00 §6` noting the distinct namespaces. No action required for correctness.
- **References:** `00-core-definitions.md` §6 (`FOLDER_STATUS` dict), §6.1 (ViolationCode string `"FOLDER_STATUS"`)
- **Checklist:** CHECK-S04, CHECK-S05

---

### V-017: `recall`↔`verify` exempt-folder boundary asymmetry is undocumented at the module boundary
- **Severity:** improvement
- **Location:** `02-memory-cli.md` §4 (`cmd_recall`, lines ~552–573) and §5 (exempt short-circuit, lines ~736–739)
- **Issue:** `verify` short-circuits exempt folders (`sources/`, `maps/`) before any parse, so a frontmatter-less report yields `exempt`/exit 0. But `recall` walks the same exempt folders (via `RECALL_FOLDERS`) and parses them — a report with no frontmatter returns an empty-frontmatter `ParsedNote` with `parse_error=None`, so it is matched by body substring (per `test_recall_walks_exempt_folders`). However, a `maps/` MOC with a malformed (unterminated) frontmatter block would set `parse_error` and be *skipped with a warning* in `recall` — even though that note is `exempt` (never a violation) in `verify`. The two subcommands treat the identical exempt note differently. This is a defensible design decision, but it is not called out anywhere as deliberate.
- **Suggested fix:** Add one sentence to `02 §4` or `00 §1.1` noting the deliberate asymmetry: "`recall` parses exempt-folder notes for body matching and may skip one with malformed frontmatter (with a warning); `verify` never inspects exempt-folder frontmatter — the exemption is a `verify`-only contract, not a `recall` filter."
- **References:** `02-memory-cli.md` §4 (lines ~552–573), §5 (exempt short-circuit, lines ~736–739); `00-core-definitions.md` §1.1
- **Checklist:** CHECK-S24

---

### V-018: `_lifecycle_folder` best-effort fallback for out-of-vault paths is undocumented
- **Severity:** improvement
- **Location:** `02-memory-cli.md` §5 (`_lifecycle_folder`, lines ~910–930)
- **Issue:** `_lifecycle_folder` resolves a note's top-level folder under `knowledge/`; when the path is not under `vault_root()`, it falls back to `path.parent.name`. This means `verify /tmp/notes/y.md` treats the note as a `notes`-folder lifecycle note and subjects it to the folder↔status invariant — even though it is outside the vault entirely. Since `verify NOTE_PATH` accepts an arbitrary path (the SC-3 procedure runs `verify <path-to-the-agent's-note>`), this out-of-vault fallback affects correctness of the SC-3 predicate for notes authored outside the canonical layout. The docstring acknowledges this but it is not surfaced in the architecture contract.
- **Suggested fix:** Add a note to `02 §5` (or `00 §1.1`) that `verify` is contractually defined for notes inside `knowledge/`; for paths outside `vault_root()`, folder classification is best-effort by parent-directory name. Reference `06 §3` step 4 (which asserts the note is placed in a lifecycle folder), noting that the SC-3 procedure's lifecycle-folder assertion closes the gap.
- **References:** `02-memory-cli.md` §5 (`_lifecycle_folder`, lines ~910–930); `06-testing-strategy.md` §3 step 4; `00-core-definitions.md` §1.1
- **Checklist:** CHECK-S24, CHECK-S32

---

### V-019: No global authoring order stated — `01 §2.4` step 6 collapses all artifact authoring into one step
- **Severity:** improvement
- **Location:** `01-architecture-layout.md` §2.4 (ordered migration steps, step 6: "Author all new artifacts")
- **Issue:** `01 §2.4` gives a concrete 8-step migration ordering for the restructure phase. Step 6 ("Author all new artifacts") collapses all authoring into one undifferentiated step, but there are real ordering constraints: `tools/memory.py` (02) must exist before `06`'s unit tests can run; `knowledge/CONVENTIONS.md`, templates, and `meta/AGENTS.md`/`README` (03/05) must exist before the SC-3 procedure can be run. A fresh loop agent assigned step 6 could attempt to author tests before the code or run the SC-3 check before `CONVENTIONS.md`/`AGENTS.md` exist. The dependency graph in each spec's `## Dependencies` section makes the order *derivable*, but it is not *fixed* in the way the migration steps are.
- **Suggested fix:** Decompose `01 §2.4` step 6 into a sub-ordered authoring sequence: (a) `tools/memory.py` (spec 02) — the executable glue; (b) `knowledge/CONVENTIONS.md`, templates, `architecture/*`, `meta/*`, `AGENTS.md`, `README` (specs 03/04/05) — human-facing artifacts; (c) `tools/test_memory.py` (spec 06) — runnable only after (a) exists; (d) SC-3/SC-4 acceptance runs — only after (a)+(b) exist. This makes the build order explicit rather than derivable.
- **References:** `01-architecture-layout.md` §2.4 (step 6); all specs' `## Dependencies` sections; `06-testing-strategy.md` §3/§4 (acceptance runs)
- **Checklist:** CHECK-S35, CHECK-S31

---

### V-020: REQ-OBS-02 Verification checkbox not bound to the PRD source event list
- **Severity:** improvement
- **Location:** `05-meta-foundation-roadmap.md` §6 (audit-event checklist) and §Verification
- **Issue:** REQ-OBS-02 enumerates seven audit events. `05 §6` lists them correctly and `05 §Verification` asserts "all seven audit events present with provenance." The three lists (PRD, `05 §6`, and the eventual `meta/observability.md`) currently agree. However, the Verification checkbox says "all seven" without binding to the PRD source — if the PRD list is amended to add an eighth event, the checklist passes at "seven" while missing the new entry. Binding the checkbox to the PRD source prevents silent drift.
- **Suggested fix:** Strengthen the `05 §6` Verification checkbox to: "lists exactly the seven REQ-OBS-02 audit events from PRD §4.3 (model, context, tools exposed, tool calls ran, files changed, memory read/written, approvals requested/bypassed)." If the PRD count changes, the checklist fails, not silently passes.
- **References:** PRD REQ-OBS-02 (§4.3); `05-meta-foundation-roadmap.md` §6, §Verification
- **Checklist:** CHECK-S36, CHECK-S37

---

### V-021: PRD REQ-SCAF-07 "RAG/GraphRAG" split vs spec's "eleven mandatory terms" is unexplained
- **Severity:** improvement
- **Location:** `05-meta-foundation-roadmap.md` §4 ("Required terms … all eleven mandatory") vs PRD REQ-SCAF-07
- **Issue:** PRD REQ-SCAF-07 enumerates: "kernel, harness, MCP, substrate, vault, memory tiers, RAG/GraphRAG, router, glue, forge feature" — "RAG/GraphRAG" is one slashed pair. `05 §4` splits this into separate mandatory rows for RAG and GraphRAG, yielding eleven mandatory terms. The split is reasonable and all PRD terms are covered. However, the "exactly eleven mandatory" framing is a spec-introduced count, not a PRD count. The Verification checkbox ("defines all eleven mandatory terms") could pass while a PRD-listed pair is judged missing by an evaluator reading the PRD literally.
- **Suggested fix:** In `05 §4`, add a one-line note: "The eleven mandatory terms expand PRD REQ-SCAF-07's 'RAG/GraphRAG' into two separate entries (RAG, GraphRAG)." This reconciles the spec count to the PRD list and makes the Verification check unambiguous.
- **References:** PRD REQ-SCAF-07; `05-meta-foundation-roadmap.md` §4
- **Checklist:** CHECK-S33, CHECK-S37

---

### V-022: REQ-SEC-02 named external references not pinned in `05 §5.2`/Verification
- **Severity:** improvement
- **Location:** `05-meta-foundation-roadmap.md` §5.2 ("Provenance (cite explicitly)") and §Verification
- **Issue:** PRD REQ-SEC-02 lists three specific external references that must be cited: the MCP spec URL, MCP security best-practices URL, and NIST.AI.600-1. `05 §5.2` instructs the author to "cite explicitly," and `05 §Verification` asserts "all seven threat categories present with provenance." The Verification wording does not pin the three specific references, only "provenance." A forge-5 author could cite only the deep-research reports and still tick the Verification box.
- **Suggested fix:** Strengthen `05 §5.2` and/or §Verification: "the three REQ-SEC-02 named references (MCP spec, MCP security best-practices, NIST.AI.600-1) appear in `meta/security-posture.md`'s provenance section."
- **References:** PRD REQ-SEC-02 (§4.5 References section); `05-meta-foundation-roadmap.md` §5.2, §Verification
- **Checklist:** CHECK-S36, CHECK-S37

---

### V-023: No mutation-factory helper specified for `verify` per-violation tests — 11 tests will duplicate frontmatter scaffolding
- **Severity:** improvement
- **Location:** `06-testing-strategy.md` §2.2 (fixtures, `write_note`/`GOOD_NOTE`) and §2.6 (verify tests, 11 per-violation rows)
- **Issue:** The spec defines `VaultTestCase.write_note()` and a single `GOOD_NOTE` constant. The §2.6 verify suite constructs one note per `ViolationCode` (11 rows), each a near-copy of `GOOD_NOTE` with exactly one field broken (omit `type:`, omit `tags:`, wrong `type:` value, etc.). The spec provides no factory for "take the good note and mutate field X," so each of the 11 tests must inline a full frontmatter block — duplicating the conformant scaffold 11 times. CHECK-S28 (fixture factories specified to avoid duplication) is not satisfied.
- **Suggested fix:** Add a fixture helper to `06 §2.2`, e.g. `make_note(**overrides)` / `mutate_good_note(drop=("type",), set_={"tags": ["concept"]})`, that renders a conformant note and applies the single mutation. Show the helper signature alongside `GOOD_NOTE` and reference it from the §2.6 table intro, so each §2.6 test expresses only its one deviation.
- **References:** `06-testing-strategy.md` §2.2 (`write_note`, `GOOD_NOTE`), §2.6 (11 per-violation tests)
- **Checklist:** CHECK-S28

---

### V-024: Test isolation for `datetime.date.today()` dependency not specified
- **Severity:** improvement
- **Location:** `06-testing-strategy.md` §2.2 (isolation approach) and §2.5 (`test_capture_writes_required_core`)
- **Issue:** `test_capture_writes_required_core` asserts `created == datetime.date.today().isoformat()`. The strategy specifies filesystem isolation via temp vault and `AI_OS_REPO_ROOT` (correct and complete), but says nothing about the wall-clock dependency. With the zero-third-party-dependency constraint (§2.1: no `freezegun`), the only safe approach is to evaluate `datetime.date.today().isoformat()` inside the test, not use a hard-coded date string — otherwise the test fails every subsequent day. There is also a negligible midnight-boundary race if the date is evaluated before vs. after the capture call. The strategy should pin this to prevent a test author from hard-coding a date literal.
- **Suggested fix:** Add a note to `06 §2.2` or §2.5: "date-dependent assertions compare against `datetime.date.today().isoformat()` evaluated within the test body (not a literal), accepting the negligible midnight-boundary tolerance; no date is mocked, consistent with the zero-third-party-dependency rule."
- **References:** `06-testing-strategy.md` §2.1 (no third-party deps), §2.2 (isolation), §2.5; `02-memory-cli.md` §3 (`created = datetime.date.today().isoformat()`, line ~442)
- **Checklist:** CHECK-S27

---

### V-025: `verify`'s three `PARSE_ERROR` sources are conflated into one test — two source paths are untested
- **Severity:** improvement
- **Location:** `06-testing-strategy.md` §2.6 (`test_verify_parse_error` row)
- **Issue:** `verify_note` (`02 §5`) emits `PARSE_ERROR` from three distinct conditions: (a) `parse_note` raised `OSError` (line ~834–839); (b) `note.parse_error is not None` — malformed/unterminated block (line ~840–841); (c) `not note.frontmatter` — file with no leading `---` (line ~842–845). The §2.6 table has one `test_verify_parse_error` row ("File with no frontmatter block"), covering only path (c). Path (b) is tested at the parser level (§2.3: `test_parse_malformed_block_is_parse_error`) but not at the `verify` level; path (a) (unreadable file) is untested anywhere. Since `00 §1.3` predicate #1 collapses all three into `PARSE_ERROR`, the single test cannot distinguish a regression in any one source.
- **Suggested fix:** Augment the §2.6 `PARSE_ERROR` coverage to address the three sources. Keep the no-frontmatter case. Add `test_verify_malformed_fence_parse_error` (opening `---` with no closing fence). For path (a), either add `test_verify_unreadable_file_parse_error` (e.g., point `verify` at a directory) or note explicitly that it is out of scope (with a rationale). At minimum, document in §2.6 that `PARSE_ERROR` has three trigger paths and which are covered.
- **References:** `02-memory-cli.md` §5 (`verify_note`, lines ~831–845); `06-testing-strategy.md` §2.3 (`test_parse_malformed_block_is_parse_error`), §2.6
- **Checklist:** CHECK-S25, CHECK-S29

---

### V-026: Coverage-target checklist omits parser behavior obligations and recall filter dimension
- **Severity:** improvement
- **Location:** `06-testing-strategy.md` §5 ("Coverage Targets", lines ~369–387)
- **Issue:** The §5 completion checklist is the bar a future CI phase would encode. It correctly enumerates functions, violation codes, slug vectors, and exit codes, but: (1) it says "every public function is exercised" without listing the parser's distinct behaviors (quoted-value stripping, list parsing, missing-block vs. malformed-block) as explicit obligations — these are covered in §2.3 but not reflected in §5; (2) the "happy + error path for each subcommand" bullet reduces `recall` to "match vs no-match vs unparseable-skip," omitting the `--tag`/`--type`/`--status` filter and query+filter combination tests that §2.7 already specifies. Anything not on the §5 checklist can silently regress without appearing as a gap in the coverage bar.
- **Suggested fix:** Add to §5: (a) "frontmatter parser: list parse, quote stripping, missing-block vs malformed-block both exercised — §2.3"; (b) "recall: each of `--tag`/`--type`/`--status` filters exercised individually and at least one query+filter combination — §2.7."
- **References:** `06-testing-strategy.md` §2.3 (parser tests), §2.7 (recall filter tests), §5
- **Checklist:** CHECK-S25, CHECK-S26

---

### V-027: SC-3 acceptance procedure lacks a worked FAIL walkthrough
- **Severity:** improvement
- **Location:** `06-testing-strategy.md` §3 (SC-3 Acceptance Procedure)
- **Issue:** §3 specifies a precise PASS predicate and a concise procedure. The §2.6 unit tests cover `verify` failures. But the §3 *procedure* (the content contract for `meta/sc3-check.md`) only walks the PASS path: fresh agent writes note → `verify` zero violations → assert path. It includes no worked FAIL example. For an agent-actionable done-bar whose purpose is to catch non-conforming output, a negative exemplar — a plausible mistake (wrong folder, missing `type:`) + the resulting `verify` output (exit 1 + specific ViolationCode) + the path-assertion failure — strengthens the contract and helps an evaluator distinguish a tooling error from a PASS.
- **Suggested fix:** Add a short "Worked FAIL example" paragraph to `06 §3`: a plausible agent mistake (e.g., note placed in `notes/` with `status/seed` but missing `type:`), the resulting `verify` output (exit 1, `MISSING_TYPE`), and the failed path assertion. Documentation-only; no new test required. Mirror the worked-FAIL format in `02 §5` (lines ~962–974).
- **References:** `02-memory-cli.md` §5 (example FAIL output, lines ~962–974); PRD SC-3; `06-testing-strategy.md` §3
- **Checklist:** CHECK-S29, CHECK-S30

---

## Fix Execution Plan

### User Decisions Required

- **V-003** (`folder-readme` predicate scope): Two valid resolutions — (a) add a tag-based exemption to `00 §1.1`/`§1.3` and `02 §5.3`, or (b) declare that folder READMEs are never passed to `verify`. The intended behavior must be decided before the fix can be applied.
- **V-010** (`STATUS_TAGS` predicate): Two valid resolutions — (a) enforce closed-set membership in `verify_note` predicate #4, or (b) keep prefix-matching and mark `STATUS_TAGS` as documentation-only. The intended validation strictness must be decided.

All other findings can be applied directly without user input.

### Execution Steps

Apply steps in order. Each step is self-contained — a fresh agent can execute it without prior context beyond this document.

---

#### Step 1: Fix `REPO_ROOT` → `repo_root()` in `02-memory-cli.md`
- **Files:** `specs/bootstrap/02-memory-cli.md`
- **Addresses:** V-001
- **Checklist:** CHECK-S01, CHECK-S03, CHECK-S17, CHECK-S31, CHECK-S34
- **Action:** In `02 §4`, find `_display_path`. Change the line `return str(Path(abs_path).resolve().relative_to(REPO_ROOT))` to `return str(Path(abs_path).resolve().relative_to(repo_root()))`. Keep the existing `try/except ValueError: return abs_path` fallback. Optionally add one-line docstring noting it resolves via `repo_root()` to honor `AI_OS_REPO_ROOT`.
- **Depends on:** none

---

#### Step 2: Fix broken `02 §5.2` cross-references in three specs
- **Files:** `specs/bootstrap/00-core-definitions.md`, `specs/bootstrap/03-knowledge-conventions.md`, `specs/bootstrap/06-testing-strategy.md`
- **Addresses:** V-002
- **Checklist:** CHECK-S20
- **Action:** In each file, change the citation `02-memory-cli.md §5.2` (or `02 §5.2`) to `02-memory-cli.md §4`. Locations: `00 §3` lifecycle diagram (~line 180), `03 §1.4` lifecycle diagram (~line 125), `06 §2.7` recall test table (~line 258).
- **Depends on:** none

---

#### Step 3: Fix TRACEABILITY.md forward/backward inconsistencies for REQ-MEM-01 and SC-2
- **Files:** `specs/bootstrap/03-knowledge-conventions.md`, `specs/bootstrap/TRACEABILITY.md`
- **Addresses:** V-012, V-013
- **Checklist:** CHECK-S18, CHECK-S19, CHECK-S22
- **Action:** In `03`'s `## Requirement Coverage` table: (a) update REQ-MEM-01 row from `§1.3, §1.5` to `§1.3, §1.4, §1.5`; (b) update SC-2 row from `§1.5, §1.7` to `§1.7, §1.8`. Verify `TRACEABILITY.md` forward matrix REQ-MEM-01/SC-2 entries match after update.
- **Depends on:** none

---

#### Step 4: Normalize stdlib import list in tech-spec §5 and §9
- **Files:** `specs/bootstrap/tech-spec.md`
- **Addresses:** V-011
- **Checklist:** CHECK-S07, CHECK-S26
- **Action:** In tech-spec §5 (~line 476) and §9 (~line 639), set the stdlib module list to exactly: `argparse`, `datetime`, `os`, `re`, `sys`, `dataclasses`, `enum`, `pathlib` (plus `from __future__ import annotations`), matching `02-memory-cli.md §0.2`'s verification checklist.
- **Depends on:** none

---

#### Step 5: Resolve `folder-readme` predicate scope (requires user decision — see above)
- **Files:** `specs/bootstrap/00-core-definitions.md` (primary); `specs/bootstrap/02-memory-cli.md` §5.3; `specs/bootstrap/03-knowledge-conventions.md` (prose alignment)
- **Addresses:** V-003
- **Checklist:** CHECK-S01, CHECK-S04, CHECK-S06
- **Action (after user decision):** If (a): Add to `00 §1.1`/`§1.3` that files tagged `folder-readme` are exempt from the `verify` predicate even in lifecycle folders. Reflect the tag-based exemption in `02 §5.3`'s verify_note guard. If (b): Add a statement in `00`/`03` that folder READMEs are never passed to `verify` — out-of-scope by convention — and `verify <README>` violations are expected/irrelevant. Align `03`'s "are not lifecycle notes that must pass `verify`" to match `00`'s actual predicate.
- **Depends on:** User decision

---

#### Step 6: Resolve `STATUS_TAGS` binding table inconsistency (requires user decision — see above)
- **Files:** `specs/bootstrap/02-memory-cli.md` (§0.2 binding table, §5.3 predicate #4, §Dependencies); `specs/bootstrap/00-core-definitions.md` (§1.3 #4, §6 docstring)
- **Addresses:** V-010
- **Checklist:** CHECK-S01, CHECK-S04, CHECK-S06
- **Action (after user decision):** If (a) closed-set enforcement: Change predicate #4 in `02 §5.3` to test `STATUS_TAGS` membership; update `00 §1.3 #4` to state the closed-set bar. If (b) prefix-matching with documentation-only constant: Update `02 §0.2` "Used by" cell for `STATUS_TAGS` to "documented constant, not consumed by glue" (mirroring `SensitivityTier`'s treatment). Update `02 §Dependencies` and `00 §6`'s `STATUS_TAGS` docstring accordingly.
- **Depends on:** User decision

---

#### Step 7: Add `01-sources/reports/` and `assets/` exclusion to `01 §2.3`/`§2.4`
- **Files:** `specs/bootstrap/01-architecture-layout.md`
- **Addresses:** V-004
- **Checklist:** CHECK-S07, CHECK-S25
- **Action:** (a) In §2.3, add `01-sources/reports/` to the dropped-placeholder-dirs parenthetical (or a one-line note cross-referencing §2.1's table entry). (b) In §2.4 step 7, add an explicit exclusion: "Do **not** remove `assets/` — it is a retained Obsidian attachment zone (§5), not a legacy dir, even though it holds only `.gitkeep`."
- **Depends on:** none

---

#### Step 8: Complete `meta/sc3-check.md` structural contract and add existence Verification
- **Files:** `specs/bootstrap/06-testing-strategy.md` (primary), `specs/bootstrap/01-architecture-layout.md` (cross-link)
- **Addresses:** V-005
- **Checklist:** CHECK-S22, CHECK-S31, CHECK-S33, CHECK-S37
- **Action:** (a) In `06 §3`, add a "Required sections" framing of the five steps as the file's section floor (Setup / Task / Run / Assert / Pass-fail predicate). (b) Add a Verification checkbox to `06`: "`meta/sc3-check.md` exists at that path and contains the §3 procedure + fixed pass/fail predicate." (c) In `01 §4.2`'s `meta/sc3-check.md` row, add "structure = `06 §3` steps 1–4 + fixed predicate."
- **Depends on:** none

---

#### Step 9: Clarify sensitivity-tier canonical home in `00 §8`
- **Files:** `specs/bootstrap/00-core-definitions.md`
- **Addresses:** V-014
- **Checklist:** CHECK-S34, CHECK-S37
- **Action:** In `00 §8`'s canonical-home table, update the "Sensitivity tiers" row to mirror the convention-contract treatment: label `00 §5` as "forge-internal normative mirror (must agree with `meta/security-posture.md`)" — not "link-only" — and `meta/security-posture.md §5.1` as the user-facing canonical home. Add an explicit "two must agree" note identical to the convention-contract closing paragraph.
- **Depends on:** none

---

#### Step 10: Add SC-1/2/5/6/7 verification owner to testing strategy
- **Files:** `specs/bootstrap/06-testing-strategy.md`
- **Addresses:** V-006
- **Checklist:** CHECK-S29, CHECK-S30
- **Action:** Add `§5.1 "Document-level success criteria"` to `06`. For each of SC-1, SC-2, SC-5, SC-6, SC-7, state: the concrete check, who performs it (agent/human), when (forge-5 authoring pass), and a pass/fail predicate. If they are out of scope for `test_memory.py`, say so explicitly and point to the owning content spec section. Cross-reference SC-2 to the SC-4 smoke run (§2.5/§2.7 recall tests).
- **Depends on:** Step 8 (useful reference; not blocking)

---

#### Step 11: Add `up`/`source` capture test, recall output-format tests, and display-path test
- **Files:** `specs/bootstrap/06-testing-strategy.md`
- **Addresses:** V-007, V-008, V-009
- **Checklist:** CHECK-S25, CHECK-S29
- **Action:** (a) In `06 §2.5`, add row: `test_capture_with_source_and_up_links` — capture with `--source "[[aois-deep-research-gpt]]"` and `--up "[[Some MOC]]"`; assert `source:` and `up:` keys present with quote-stripped wikilinks via `parse_note`; assert note passes `verify`. (b) In `06 §2.7`, add: `test_recall_output_line_format` (assert output matches `r".+  \[concept, status/seed\]"`); `test_recall_output_no_status_shows_question_mark` (parseable note without `status/*`, assert output ends `[concept, ?]`); `test_recall_output_path_is_repo_relative` (set `AI_OS_REPO_ROOT` to temp vault, assert output path is repo-relative, not absolute).
- **Depends on:** Step 1 (V-001 fix makes recall tests actually runnable)

---

#### Step 12: Apply improvement-tier fixes to specs (group — lower priority)
- **Files:** multiple (see each sub-item)
- **Addresses:** V-015 through V-027
- **Checklist:** CHECK-S04, CHECK-S05, CHECK-S07, CHECK-S24, CHECK-S25, CHECK-S26, CHECK-S27, CHECK-S28, CHECK-S29, CHECK-S30, CHECK-S33, CHECK-S35, CHECK-S36, CHECK-S37
- **Action:** Apply in any order, each change is independent:
  - **V-015**: In `05 §5.1`, add `SensitivityTier` enum-constant column to the reproduced tiers table.
  - **V-016**: (Optional) In `00 §6`, add parenthetical noting the `FOLDER_STATUS` constant/ViolationCode namespace distinction. Or rename one.
  - **V-017**: In `02 §4` or `00 §1.1`, add one sentence documenting the recall↔verify exempt-folder asymmetry.
  - **V-018**: In `02 §5` or `00 §1.1`, note that `verify` is contractually defined for notes inside `knowledge/`; out-of-vault paths use best-effort parent-dir classification.
  - **V-019**: In `01 §2.4` step 6, decompose "Author all new artifacts" into the ordered sub-sequence: (a) `tools/memory.py` (02), (b) human-facing artifacts (03/04/05), (c) `tools/test_memory.py` (06), (d) acceptance runs.
  - **V-020**: In `05 §6`/§Verification, bind the "all seven" checkpoint to the PRD §4.3 source list.
  - **V-021**: In `05 §4`, add a note that "eleven mandatory terms" expands PRD REQ-SCAF-07's "RAG/GraphRAG" into two entries.
  - **V-022**: In `05 §5.2`/§Verification, pin the three REQ-SEC-02 named references.
  - **V-023**: In `06 §2.2`, add `make_note(**overrides)` / `mutate_good_note(drop=..., set_=...)` fixture helper; reference it in §2.6 intro.
  - **V-024**: In `06 §2.2` or §2.5, add note about date-dependent assertions using in-test `datetime.date.today()` evaluation.
  - **V-025**: In `06 §2.6`, augment `PARSE_ERROR` coverage to address all three source paths; at minimum document which are covered.
  - **V-026**: In `06 §5`, add parser behavior and recall-filter dimension to the coverage-target checklist.
  - **V-027**: In `06 §3`, add a "Worked FAIL example" paragraph (wrong folder or missing field → `verify` exit 1 + ViolationCode → path assertion failure).
- **Depends on:** none (independent; can be split across multiple agents if desired)

## Fix Progress

- Step 1: [APPLIED] 2026-06-11 — Changed `REPO_ROOT` to `repo_root()` in `02-memory-cli.md` `_display_path` function (line 723).
- Step 2: [APPLIED] 2026-06-11 — Fixed `02 §5.2` → `02 §4` in `00-core-definitions.md` §3, `03-knowledge-conventions.md` §1.4, and `06-testing-strategy.md` §2.7 (two occurrences).
- Step 3: [APPLIED] 2026-06-11 — Updated `03-knowledge-conventions.md` backward table: REQ-MEM-01 row → `1.3, 1.4, 1.5`; SC-2 row → `1.7, 1.8`. TRACEABILITY.md forward matrix already correct.
- Step 4: [APPLIED] 2026-06-11 — Normalized stdlib import list in `tech-spec.md` §5 and §9 to: `argparse`, `datetime`, `os`, `re`, `sys`, `dataclasses`, `enum`, `pathlib` (plus `from __future__ import annotations`).
- Step 5: [APPLIED] 2026-06-11 — Added normative folder-README clause to `00-core-definitions.md` §1.1 (never passed to verify, SC-3 check must not glob them). `03`'s existing prose already aligned.
- Step 6: [APPLIED] 2026-06-11 — Updated `02-memory-cli.md` §0.2 binding table and §Dependencies to mark `STATUS_TAGS` as documented-only (not consumed). Updated `00 §6` STATUS_TAGS comment to document the prefix-matching design.
- Step 7: [APPLIED] 2026-06-11 — In `01-architecture-layout.md` §2.3, added explicit mention of `01-sources/reports/` removal. In §2.4 step 7, added explicit exclusion note for `assets/`.
- Step 8: [APPLIED] 2026-06-11 — Added "Required sections" framing (Setup/Task/Run/Assert/Pass-fail) to `06 §3`. Added existence Verification checkbox for `meta/sc3-check.md`. Updated `01 §4.2` row to include structure note.
- Step 9: [APPLIED] 2026-06-11 — Updated `00 §8` canonical-home table: sensitivity tiers row now labels `meta/security-posture.md §5.1` as user-facing canonical and `00 §5` as forge-internal normative mirror with "must agree" note.
- Step 10: [APPLIED] 2026-06-11 — Added `§5.1 "Document-level success criteria"` to `06-testing-strategy.md` with per-SC table (SC-1/2/5/6/7: check, verifier, timing, pass predicate). Noted these are out of scope for `test_memory.py`.
- Step 11: [APPLIED] 2026-06-11 — Added `test_capture_with_source_and_up_links` to `06 §2.5`. Added `test_recall_output_line_format`, `test_recall_output_no_status_shows_question_mark`, and `test_recall_output_path_is_repo_relative` to `06 §2.7`.
- Step 12: [APPLIED] 2026-06-11 — Applied all improvement-tier fixes: V-015 (SensitivityTier column in 05 §5.1), V-016 (FOLDER_STATUS namespace note in 00 §6), V-017 (recall↔verify asymmetry note in 02 §4), V-018 (out-of-vault path note in 02 §5 _lifecycle_folder), V-019 (authoring order sub-steps in 01 §2.4 step 6), V-020 (REQ-OBS-02 checklist bound to PRD §4.3 list), V-021 (RAG/GraphRAG split note in 05 §4), V-022 (three SEC-02 named refs pinned in 05 §5.2 and Verification), V-023 (mutate_good_note fixture helper in 06 §2.2), V-024 (datetime.date.today() note in 06 §2.2), V-025 (PARSE_ERROR three source paths documented + test_verify_malformed_fence added), V-026 (parser + recall-filter coverage obligations in 06 §5), V-027 (worked FAIL example in 06 §3).
