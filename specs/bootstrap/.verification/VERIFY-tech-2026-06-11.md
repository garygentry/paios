# Verification Report: bootstrap (tech)
Date: 2026-06-11
Pipeline Stage: forge-3-specs (forge-2-tech complete, verifying tech-spec v1)
Artifacts Reviewed:
- specs/bootstrap/PRD.md (v2)
- specs/bootstrap/tech-spec.md (v1)
- forge.config.json
- specs/bootstrap/.pipeline-state.json
- templates/{Source,Concept,Question} Note.md (evidence for V-003)
- 01-sources/reports/aois-deep-research-*.md (evidence for V-005)

## Check Tally
Executed 17 of 17 tech-mode checks (CHECK-T01..CHECK-T17): **12 pass, 5 fail**.
Failures correspond to V-001..V-005. V-006 is a quality improvement (not a check failure).

## Summary
- Total findings: 6
- Gaps: 2 (V-001, V-002)
- Inconsistencies: 3 (V-003, V-004, V-005)
- Improvements: 1 (V-006)
- Errors: 0

**Confirmed NOT defects:** OQ-1/2/3/4 genuinely resolved and OQ-5 correctly deferred (PRD §7);
SC-1's per-pillar discipline (chosen approach + ≥1 rejected alternative + ≥1 citation) is
structurally guaranteed by the §3.3 fixed template — deferring the actual prose to forge-3 is
correct, not a gap; glue minimality (C-6) respected; constraints C-1..C-7 honored at the spec
level; integration data-flow direction (feature-forge consumes ai-os) correct and verified;
research reports untracked in git, `tools/` not yet created, and freshly-added forge.config.json
are all expected at this stage and are non-issues.

## Findings

### V-001: REQ-MEM-04 (memory conventions serve all three domains) has no technical home
- **Severity:** gap
- **Location:** tech-spec.md §3.4, §3.5, §4.2 (and the planned `knowledge/CONVENTIONS.md`)
- **Issue:** PRD REQ-MEM-04 (P1) requires the memory conventions to serve all three domains
  (coding, work, personal) without being specialized to any one. The spec defines the schema,
  lifecycle, and a `theme/*` topic-tag namespace (§4.2) but never states the domain-neutrality
  property anywhere — it is neither asserted as a design property nor pushed into the
  `CONVENTIONS.md` contract that the spec says §3.5 will produce. A reader cannot trace REQ-MEM-04
  to any technical decision.
- **Suggested fix:** Add a one-line design property to §3.5 (and require it in `CONVENTIONS.md`)
  stating the schema is domain-neutral: no field, tag, folder, or note type is specialized to
  coding/work/personal; domain is expressed only via optional `theme/*` tags, which span all three.
  Optionally note that `theme/*` examples should include at least one tag per domain to make
  neutrality concrete.
- **References:** PRD REQ-MEM-04; tech-spec.md §3.4 (lifecycle), §4.2 (tag taxonomy), §3.5 (schema)
- **Checklist:** CHECK-T (requirement traceability / REQ coverage)

### V-002: REQ-DEF-04 constraints not bound into the pillar-decision template
- **Severity:** gap
- **Location:** tech-spec.md §3.3 (pillar template), §3.9/§3.10/§6.1 (where constraints currently live)
- **Issue:** PRD REQ-DEF-04 (**P0**) requires that pillar decisions reflect the captured
  constraints — pragmatic cloud-first model posture (C-1), integrate-with-not-absorb the ~/.claude
  ecosystem (C-3), and one-machine-now-but-designed-toward-multi-machine/phone (C-2). The spec
  honors these at the `meta/` level (sensitivity §3.9, integration §3.10/§6.1) but the §3.3
  pillar-decision template — the mechanism that governs what each pillar doc must contain — has no
  slot forcing these constraints into the **routing** (pillar 4) and **deployment/interface**
  (pillar 5) decision docs, where they most directly apply. As written, forge-3 could author those
  pillars without addressing the governing constraint, leaving a P0 requirement structurally
  unguaranteed.
- **Suggested fix:** Extend the §3.3 template (or add an authoring rule beneath it) requiring each
  pillar doc to name the constraint(s) it is bound by — e.g. routing → C-1 (cloud-first default);
  deployment/interface → C-2 (single-machine now, multi-machine/phone directional); orchestration →
  C-3 (integrate-not-absorb). A lightweight "Constraints honored" bullet in the template, or an
  explicit per-pillar mapping in §3.3, closes this. Mirrors how SC-1 is structurally guaranteed by
  the same template.
- **References:** PRD REQ-DEF-04, C-1, C-2, C-3; tech-spec.md §3.3, §3.9, §6.1
- **Checklist:** CHECK-T (requirement traceability / P0 coverage)

### V-003: Required `title:`/`created:` frontmatter conflicts with existing templates and the filename-identity rule
- **Severity:** inconsistency
- **Location:** tech-spec.md §4.1 (required core), §3.5, §4.4 (filename = identity) vs
  templates/Concept Note.md, templates/Question Note.md, templates/Source Note.md
- **Issue:** §4.1 makes `title` and `created` part of the **required** core, but none of the three
  existing templates carry them: Concept/Question have only `tags` + `up`; Source has
  `tags/type/source-kind/source-url/author/date-published/date-ingested/raw-file` — and all three
  express the title as an H1 (`# {{title}}`), not a frontmatter field. Additionally, requiring a
  `title:` field duplicates information §4.4 says the **filename** already carries ("the filename is
  the note's stable identity … `title` … basis for the filename slug"), contradicting §3.4's stated
  anti-duplication rationale (the same reason a `tier:` field was rejected). The schema, the
  existing templates, and the identity rule are mutually inconsistent.
- **Suggested fix:** **User decision required** (see Fix Execution Plan). Two coherent resolutions:
  (a) *H1/filename identity (recommended):* drop `title:` from the required core; the note title is
  the H1 / filename slug; keep `created:` required and add it to the three templates. (b)
  *title-as-field:* keep `title:` required and add `title:`+`created:` to all three templates,
  and soften §4.4 so filename is a derived convenience, not the identity. Whichever is chosen, align
  §4.1, §4.4, §5.1 (capture output), §5.3 (verify predicate), and the four templates so the
  required-field set is identical everywhere.
- **References:** PRD REQ-MEM-02, SC-3; tech-spec.md §4.1, §4.4, §3.4, §5.1, §5.3; the three templates
- **Checklist:** CHECK-T (internal consistency / schema vs existing patterns)

### V-004: §6.5 migration steps omit the README files and misdescribe `02-notes`
- **Severity:** inconsistency
- **Location:** tech-spec.md §6.5 (restructure / migration steps) vs the actual repo tree
- **Issue:** Two mismatches between the migration plan and the real tree: (1) `00-inbox/README.md`
  and `01-sources/README.md` exist but §6.5 says nothing about them — moving `00-inbox/` →
  `knowledge/inbox/` and `01-sources/reports/*` → `knowledge/sources/reports/` leaves their README
  fate undefined. (2) §6.5 says "`02-notes/**` → `knowledge/notes/` (non-seed)", but the only file
  under `02-notes/` is `concepts/What is an AI OS.md`, which is a **seed note routed to
  `meta/archive/`** — so there are no non-seed `02-notes` files to move, making the line misleading.
- **Suggested fix:** Correct §6.5: (1) decide and state the README handling — either adapt the
  inbox/sources READMEs into folder READMEs at their new homes, or archive them; (2) remove or
  rewrite the "`02-notes/** (non-seed)`" line to reflect that `02-notes/` contains only the seed
  note (already covered by the archive step), so the `notes/` directory starts empty. Ensure every
  currently-tracked file has an explicit destination in the migration list.
- **References:** PRD REQ-SCAF-01, REQ-SCAF-04, REQ-SCAF-05; tech-spec.md §2.1, §6.5
- **Checklist:** CHECK-T (internal consistency / migration completeness)

### V-005: `verify`'s required-field and filename==slug checks aren't scoped to lifecycle folders
- **Severity:** inconsistency
- **Location:** tech-spec.md §5.3 (verify), §4.1 (required predicate) vs §4.3 (folder↔status invariant)
- **Issue:** §4.3 correctly states that `knowledge/sources/` and `knowledge/maps/` notes are "not
  lifecycle-constrained," but §4.1's required-field predicate and §5.3's `verify` checks
  (required fields present, ≥1 `status/*` tag, filename == `slug(title)`) are written
  unconditionally. Applied as written, `verify` would falsely flag (a) the relocated research
  reports in `knowledge/sources/reports/`, which have **no frontmatter** at all, and (b) legacy
  MOC/seed notes with spaced/emoji titles (e.g. `AI-OS — Master MOC.md`) whose filenames are not
  canonical slugs. The SC-3 predicate *content* matches the PRD's fixed predicate, but its *scope*
  is too broad — it would report violations on files the conventions explicitly exempt.
- **Suggested fix:** Scope the required-field, folder↔status, and filename==slug checks in §5.3 (and
  the §4.1 predicate) to the **lifecycle folders** (`inbox/`, `notes/`, `archive/`) only. For
  `sources/` and `maps/`, either skip these checks or apply a lighter rule (e.g. files without
  frontmatter are exempt; spaced/emoji MOC titles are allowed). State explicitly that the SC-3
  predicate is evaluated against a note an agent *captures* (which lands in a lifecycle folder), so
  the scoping does not weaken SC-3.
- **References:** PRD SC-3, REQ-NFR-AGENT-01; tech-spec.md §4.1, §4.3, §5.3; 01-sources/reports/*.md
- **Checklist:** CHECK-T (success-criteria coverage / SC-3 predicate scope)

### V-006: SC-5's first roadmap feature lacks a default selection criterion
- **Severity:** improvement
- **Location:** tech-spec.md §3.7, §10 (and the planned `roadmap/roadmap.md`)
- **Issue:** SC-5 requires the roadmap to name the next forge feature with a one-paragraph scope
  sketch. The spec specifies the *mechanism* (each build-plan item is framed to become a forge
  feature) but leaves the actual first feature an unresolved either/or ("storage/retrieval
  automation or memory-automation phase", §10). This is acceptable to defer to forge-3 authoring,
  but gives forge-3 no tiebreaker, risking an arbitrary or stalled choice.
- **Suggested fix:** Add a default selection criterion to §3.7 (or §10): e.g. "default the first
  roadmap feature to the phase that most directly unblocks automated *recall* over the existing
  hand-captured vault (local FTS5 recall, build-plan item 2), unless the operator directs otherwise." Gives
  forge-3 a concrete default while leaving room to override.
- **References:** PRD SC-5, REQ-ROAD-01; tech-spec.md §3.7, §10
- **Checklist:** CHECK-T (success-criteria coverage / SC-5 actionability)

## Fix Execution Plan

### User Decisions Required
- **V-003 — RESOLVED (2026-06-11):** User chose **title-as-H1/filename**. The required core becomes
  **`type, tags, created`** (drop `title:`); the note's title is its H1 heading, which equals the
  filename slug (§4.4 identity rule stands). No further user input needed. All other fixes
  (V-001, V-002, V-004, V-005, V-006) can be applied directly.

### Execution Steps

#### Step 1: Resolve the identity/required-field model (V-003)
- **Files:** specs/bootstrap/tech-spec.md (§4.1, §4.4, §3.5, §5.1, §5.3); templates are authored later
  in forge-3/impl, so record the chosen required set as the authoritative spec here.
- **Addresses:** V-003
- **Checklist:** CHECK-T (consistency)
- **Action:** Apply the resolved H1/filename model. Remove `title:` from the §4.1 required core
  (required core becomes **`type, tags, created`**; the title is the H1 heading, equal to the
  filename slug); keep §4.4 as the identity rule. Update §5.1 so `capture` writes an H1 heading +
  `created` (no `title:` field) — note the `--title` CLI arg still supplies the H1 text and the slug.
  Update §5.3 `verify` and the §4.1 predicate to the revised required set (`type, tags, created`).
  Make the required-field set identical across §4.1, §4.4, §5.1, §5.3.
- **Depends on:** none (V-003 decision recorded above)
- **Rationale:** This is the schema's keystone; V-005's scoping and the SC-3 predicate both reference
  the required-field set, so resolve it first.

#### Step 2: Scope the `verify`/SC-3 predicate to lifecycle folders (V-005)
- **Files:** specs/bootstrap/tech-spec.md (§4.1, §4.3, §5.3)
- **Addresses:** V-005
- **Checklist:** CHECK-T (SC-3 coverage)
- **Action:** Restrict required-field, folder↔status, and filename==slug checks to
  `inbox/notes/archive`; exempt or lightly-check `sources/`+`maps/` (frontmatter-less files exempt;
  spaced/emoji MOC titles allowed). Add a sentence that SC-3 is evaluated on a captured note (always
  a lifecycle folder), so scoping doesn't weaken SC-3.
- **Depends on:** Step 1 (uses the finalized required-field set)
- **Rationale:** Must follow the schema decision; prevents `verify` from false-flagging exempt files.

#### Step 3: Bind constraints and domain-neutrality into the templates/contract (V-002, V-001)
- **Files:** specs/bootstrap/tech-spec.md (§3.3 pillar template; §3.5/§4.2 for domain-neutrality)
- **Addresses:** V-002, V-001
- **Checklist:** CHECK-T (P0/P1 traceability)
- **Action:** (V-002) Add a "Constraints honored" requirement to the §3.3 template and map
  routing→C-1, deployment→C-2, orchestration→C-3. (V-001) Add a domain-neutrality design property to
  §3.5 and require it in `CONVENTIONS.md`; note `theme/*` spans all three domains.
- **Depends on:** none
- **Rationale:** Both are template/contract additions; grouped as they touch the same authoring-rule
  surface.

#### Step 4: Correct the migration plan (V-004)
- **Files:** specs/bootstrap/tech-spec.md (§6.5; cross-check §2.1)
- **Addresses:** V-004
- **Checklist:** CHECK-T (migration completeness)
- **Action:** Add explicit destinations for `00-inbox/README.md` and `01-sources/README.md`
  (adapt as folder READMEs or archive); rewrite the `02-notes` line to reflect that it holds only the
  seed note (already archived) so `knowledge/notes/` starts empty. Confirm every tracked file has a
  destination.
- **Depends on:** none
- **Rationale:** Self-contained documentation correction.

#### Step 5: Add the roadmap default selection criterion (V-006)
- **Files:** specs/bootstrap/tech-spec.md (§3.7 and/or §10)
- **Addresses:** V-006
- **Checklist:** CHECK-T (SC-5 actionability)
- **Action:** Add a default-first-feature criterion (recommend: the phase that unblocks automated
  recall — local FTS5, build-plan item 2 — unless the operator directs otherwise).
- **Depends on:** none
- **Rationale:** Low-risk quality improvement; order-independent.

## Fix Progress
- Step 1: [APPLIED] 2026-06-11 — V-003 (H1/filename identity): dropped `title:` from required core (now `type, tags, created`); updated §3.5, §4.1 schema block + predicate, §4.4 identity rule, §5.1 capture (writes H1, no title field), §5.3 verify, §3.8 check list.
- Step 2: [APPLIED] 2026-06-11 — V-005: scoped the required-field/folder↔status/filename-slug checks to lifecycle folders (inbox/notes/archive); exempted sources/ and maps/ in §4.1, §4.3, §5.3; noted SC-3 (captured note) is unaffected.
- Step 3: [APPLIED] 2026-06-11 — V-002 + V-001: added mandatory `## Constraints Honored` section to the §3.3 pillar template with C-1→routing / C-2→deployment / C-3→orchestration binding; added a domain-neutrality design property (REQ-MEM-04) to §3.5 requiring CONVENTIONS.md to state it with ≥1 theme/* per domain.
- Step 4: [APPLIED] 2026-06-11 — V-004: corrected §6.5 migration — explicit destinations for 00-inbox/README.md and 01-sources/README.md, fixed the 02-notes line (only the seed note, notes/ starts empty + README), and listed the emptied dirs for removal.
- Step 5: [APPLIED] 2026-06-11 — V-006: added a default first-roadmap-feature criterion (build-plan item 2, local FTS5 recall) to §3.7 and §10 as the SC-5 tiebreaker.
