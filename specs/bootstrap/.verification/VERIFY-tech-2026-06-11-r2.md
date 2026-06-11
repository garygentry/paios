# Verification Report: bootstrap (tech) — round 2
Date: 2026-06-11
Pipeline Stage: forge-3-specs (verifying forge-2-tech v2 against forge-1-prd v3)
Artifacts Reviewed: specs/bootstrap/PRD.md (v3), specs/bootstrap/tech-spec.md (v2),
forge.config.json, specs/bootstrap/.pipeline-state.json

## Check Tally
Executed 17 of 17 tech-mode checks (CHECK-T01..T17): **12 pass, 4 fail, 1 n-a**.
Bidirectional traceability of the v1→v2 delta is CLEAN: every new PRD v3 requirement (REQ-DEF-07/08,
REQ-SCAF-07, REQ-MEM-05, REQ-SPEC-01, REQ-ROAD-03, REQ-INT-03, REQ-SEC-02, REQ-OBS-02, REQ-MAINT-03,
REQ-UX-01) has a tech-spec home, and no new tech-spec section is orphaned. §2.1 meta/ subtree and
§6.5 new-files list name the same meta set; security-posture naming is consistent (no stray
`sensitivity.md` filename); §3.12 correctly defers interfaces/tests/traceability to forge (no
archetype re-invention). Grounding spot-checks confirmed against the reports.

## Summary
- Total findings: 6 — Errors: 2 (V-001, V-004), Inconsistencies: 2 (V-002, V-003),
  Improvements: 1 (V-005), Gaps: 1 (V-006)
- **Note on provenance:** V-001/V-004/V-005 are LATENT issues carried from before this change (the
  templates were never normalized; round-1 chose H1/filename identity but template edits are
  forge-5 work). V-002/V-003 are migration-completeness issues, V-002 newly introduced by committing
  the plan file into `plans/`. V-006 is a small gap in the v2 additions.

## Findings

### V-001: §3.5/§5.1 claim the 3 existing templates are "aligned to this schema" — they are not
- **Severity:** error
- **Location:** tech-spec.md §3.5, corroborated by §4.1 required-core predicate & §5.1
- **Issue:** The real templates do not satisfy the §4.1 required core (`type`,`tags`,`created`):
  `Source Note` has `type` but no `created`; `Concept Note` and `Question Note` have only `tags`,`up`
  (no `type`, no `created`). A note authored from Concept/Question templates would FAIL `verify`.
  These land in lifecycle folders (captures → `inbox/`), so the §4.3 sources/maps exemption does not
  rescue them. v2 re-asserts "aligned" without normalizing the templates.
- **Suggested fix:** Replace the "already aligned" claim with an explicit per-template field-delta and
  add a §6.5 template-normalization sub-step: Source adds `created:`; Concept adds `type: concept` +
  `created:`; Question adds `type: question` + `created:`. State that template *migration* includes
  this frontmatter normalization, not just a path move (then §5.1's "guaranteed to pass verify" holds).
- **References:** PRD REQ-MEM-02, SC-3; tech-spec §4.1/§4.3/§5.1/§6.5; templates/{Source,Concept,Question} Note.md
- **Checklist:** CHECK-T12, CHECK-T05

### V-002: §2.1/§6.5 call `plans/` empty, but it now tracks the codex review file
- **Severity:** inconsistency
- **Location:** tech-spec.md §2.1 Notes ("empty `plans/` … is removed"), §6.5 ("Remove empty `plans/`")
- **Issue:** `plans/` now tracks `plans/review-specs-bootstrap-codex-prd-spec-fe-squishy-teapot.md`
  (committed in 213c434 as provenance). A "remove empty `plans/`" step would fail or delete a tracked
  artifact.
- **Suggested fix:** Give the plan file an explicit destination before removing the dir (default
  `meta/archive/`, consistent with feedback provenance) or retain `plans/` as forge working state like
  `specs/`. Update both §2.1 Notes and §6.5 to stop describing `plans/` as empty.
- **References:** tech-spec.md §2.1, §6.5; pipeline-state notes; plans/review-…-squishy-teapot.md
- **Checklist:** CHECK-T15

### V-003: §6.5 omits tracked `.gitkeep` files and the `02-notes/{architecture,questions}` subfolders
- **Severity:** inconsistency
- **Location:** tech-spec.md §6.5 ("Every currently-tracked file has an explicit destination")
- **Issue:** Tracked but unmentioned: `01-sources/reports/.gitkeep`, `02-notes/architecture/.gitkeep`,
  `02-notes/concepts/.gitkeep`, `02-notes/questions/.gitkeep`, `assets/.gitkeep`. Also "`02-notes/`
  holds only the seed note" is inaccurate — it also has tracked `architecture/` and `questions/`
  placeholder subdirs.
- **Suggested fix:** Add a §6.5 line that tracked `.gitkeep` placeholders in emptied source dirs are
  dropped with their dirs (new `knowledge/*` dirs seeded with README.md instead), and `assets/.gitkeep`
  stays. Correct the "holds only the seed note" wording.
- **References:** tech-spec.md §6.5, §2.1; git ls-files
- **Checklist:** CHECK-T15

### V-004: Question template's emoji H1 (`# ❓ {{title}}`) will fail the slug==filename predicate
- **Severity:** error
- **Location:** tech-spec.md §4.4/§4.1/§5.3; templates/Question Note.md
- **Issue:** Under §4.4 slug rules, `slug("❓ The question")` will not equal a clean title-derived
  filename slug, so a question note authored from this template and placed in a lifecycle folder would
  FAIL `verify`'s `slug(H1)==filename` check. The §3.5 "aligned" / §5.1 "guaranteed to pass" claims
  don't account for the emoji prefix.
- **Suggested fix:** In the template-normalization step (V-001), strip the emoji from the Question H1
  (`# {{title}}`), OR state in §4.4 that the slug algorithm drops leading decorative/emoji prefixes
  and how `verify` reconciles it. Prefer the former (keeps the predicate strict).
- **References:** tech-spec.md §4.4/§4.1/§5.1/§5.3; templates/Question Note.md
- **Checklist:** CHECK-T16, CHECK-T12

### V-005: `status/open` has no folder in the §4.3 folder↔status invariant table
- **Severity:** improvement
- **Location:** tech-spec.md §4.2 (defines `status/open` for questions), §4.3 (table), §4.1
- **Issue:** §4.3 maps only seed→inbox, developing/stable→notes, archived→archive. A question note
  (`status/open`) in `knowledge/notes/` would trip the folder↔status check, yet questions are durable
  knowledge, not inbox seeds. The lifecycle for question notes is under-specified.
- **Suggested fix:** Add `status/open` to the §4.3 table (recommended: allowed in `knowledge/notes/`)
  and update the §5.3 folder↔status description so `verify` accepts question notes in their home.
- **References:** tech-spec.md §4.1/§4.2/§4.3/§5.3
- **Checklist:** CHECK-T16, CHECK-T10

### V-006: REQ-SCAF-07 (glossary) has a layout/migration home but no §3 design decision
- **Severity:** gap
- **Location:** tech-spec.md §3 — REQ-SCAF-07 appears only in §1(6), §2.1, §6.5
- **Issue:** Every other new PRD v3 requirement got a dedicated §3.x decision; the glossary is only
  listed as a file to create. Its "single canonical home" obligation (PRD ties REQ-SCAF-07 to
  REQ-NFR-AGENT-01) is asserted nowhere in the tech-spec. P2, so minor — content is rightly deferred,
  but the structural contract/term-list is absent.
- **Suggested fix:** Add a short note (a §3.x subsection or a sentence in §3.2) declaring
  `meta/glossary.md` the single canonical vocabulary home, listing the REQ-SCAF-07 term set, and
  noting other docs link to it rather than redefining terms (satisfies REQ-NFR-AGENT-01).
- **References:** PRD REQ-SCAF-07, REQ-NFR-AGENT-01, SC-7; tech-spec.md §2.1/§6.5/§3.2
- **Checklist:** CHECK-T01, CHECK-T03

## Fix Execution Plan

### User Decisions Required
- **V-002:** destination for `plans/…-squishy-teapot.md` — `meta/archive/` (default, feedback
  provenance) or retain `plans/` as forge working state like `specs/`.
- **V-005:** canonical folder for `status/open` question notes — `knowledge/notes/` (recommended,
  durable) or `knowledge/inbox/`.
All other fixes (V-001, V-003, V-004, V-006) can be applied directly.

### Execution Steps
#### Step 1: Fix template-alignment claim + template frontmatter/H1 normalization (V-001, V-004)
- Files: tech-spec.md §3.5, §6.5 (+ keep §5.1 claim post-normalization). Action: per-template delta
  (Source +created; Concept +type+created; Question +type+created and drop ❓ from H1); add §6.5
  normalization sub-step. Depends on: none.
#### Step 2: Correct migration completeness — plans/, .gitkeep, 02-notes subfolders (V-002, V-003)
- Files: tech-spec.md §2.1 Notes, §6.5. Action: give the plan file a destination (V-002 decision);
  note `.gitkeep` placeholders dropped with their dirs, `assets/.gitkeep` retained; fix "holds only
  the seed note" wording. Depends on: V-002 decision.
#### Step 3: Add `status/open` to the §4.3 folder↔status invariant (V-005)
- Files: tech-spec.md §4.3, §5.3. Action: add `status/open` to the chosen folder row; update verify
  description. Depends on: Step 1 (same data-model region) + V-005 decision.
#### Step 4: Give REQ-SCAF-07 a structural decision/home statement (V-006)
- Files: tech-spec.md §3.2 (or new §3.x). Action: declare `meta/glossary.md` the canonical vocabulary
  home + term list; other docs link to it. Depends on: none.

Non-defects: 3 reports untracked (forge-5 relocation); `meta/*.md` specified-but-authored-later
(SC-7 is an existence check satisfied at forge-3/5); forge.config.json present, commands match §8.
validate-traceability.py not run (it scans `##-*.md` specs; none exist yet — traceability done by hand).

## User Decisions (resolved 2026-06-11)
- V-002: provenance files (forge plan + codex feedback) → `meta/archive/`; `plans/` removed after relocation.
- V-005: `status/open` question notes home = `knowledge/notes/` (durable).

## Fix Progress (applied 2026-06-11)
- V-001 + V-004: [APPLIED] §3.5 replaced the "already aligned" claim with a per-template normalization
  delta (Source +created; Concept +type+created; Question +type+created and drop ❓ from H1); §6.5 now
  documents template normalization as part of the `templates/*` migration.
- V-002: [APPLIED] §2.1 Notes + §6.5 — `plans/` no longer called empty; forge plan + codex feedback
  relocate to `meta/archive/`; dir removed after.
- V-003: [APPLIED] §6.5 — `.gitkeep` placeholders dropped with their dirs (assets/.gitkeep retained);
  corrected the "02-notes holds only the seed note" wording (now notes the placeholder subdirs).
- V-005: [APPLIED] §4.3 — `status/open` added to the `knowledge/notes/` allowed-status row.
- V-006: [APPLIED] §3.2 — added the glossary canonical-home decision + required term set (REQ-SCAF-07).
