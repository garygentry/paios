# Bootstrap — Requirement Traceability Matrix

> Feature: `bootstrap` · PRD v3 · tech-spec v2 · implementation specs `00`–`06`
>
> Bidirectional map: every PRD requirement (REQ-XXX-NN) and success criterion (SC-n) to the
> implementation-spec document(s) and section(s) that cover it. Forward: requirement → where
> specified. Backward: every numbered spec opens with a `## Requirement Coverage` table mapping
> its sections back to requirements. This matrix is the forward index; the per-doc coverage
> tables are the backward index. No requirement is orphaned; no spec section is untraced.

## Document key

| Doc | Title |
|-----|-------|
| `00` | Core Definitions (convention contract + internal types + error taxonomy) |
| `01` | Architecture & Layout (repo tree, migration map, entry points, inventory) |
| `02` | Memory CLI (`tools/memory.py` — capture/recall/verify) |
| `03` | Knowledge Conventions, Templates & Folder READMEs |
| `04` | Architecture Definition (overview + 5 pillar decision docs) |
| `05` | Meta Foundation & Roadmap (AGENTS/CLAUDE/README + meta/* + roadmap) |
| `06` | Testing Strategy (unit tests, SC-3 procedure, SC-4 smoke, traceability) |

## 1. Functional Requirements

### 1.1 PAI-OS Definition & Architecture (REQ-DEF-*)

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-DEF-01 | P0 | `04` | §3 (pillar template: Decision/Why/Alternatives), §3.2 SC-1 floor |
| REQ-DEF-02 | P0 | `04` | §2.2 (5-pillar table), §4 (all five pillar docs) |
| REQ-DEF-03 | P0 | `04` | §2.1 (is/is-not, 3 comparators) |
| REQ-DEF-04 | P0 | `04` | §3.1 (`## Constraints Honored`), §5 (constraint binding) |
| REQ-DEF-05 | P1 | `04` | §3.1 (`## Sources`), §6 (inline citation + Sources MOC) |
| REQ-DEF-06 | P1 | `04` | §2 (master overview), §3 (linked deep-dives), §6 (not ADRs) |
| REQ-DEF-07 | P1 | `04` | §2.3 (operating-model: planes + authority/data flow) |
| REQ-DEF-08 | P1 | `04` | §4.4 (routing policy dimensions; table deferred) |

### 1.2 Repo Scaffold & Conventions (REQ-SCAF-*)

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-SCAF-01 | P0 | `01` | §1 (target layout), §2 (migration map) |
| REQ-SCAF-02 | P0 | `00`, `01`, `03` | `00` §1–§4 (contract), `01` §3 (stable paths), `03` §1 (CONVENTIONS.md) |
| REQ-SCAF-03 | P0 | `01`, `05` | `01` §3 (entry points), `05` §1 (AGENTS.md), §2 (CLAUDE.md) |
| REQ-SCAF-04 | P1 | `01`, `04` | `01` §2.2 (reports relocated), `04` §6.1 (Sources MOC index) |
| REQ-SCAF-05 | P1 | `01` | §2.1 (seed notes → `meta/archive/`) |
| REQ-SCAF-06 | P1 | `01`, `03` | `01` §5 (Obsidian compat), `03` §2/§3 (templates/READMEs) |
| REQ-SCAF-07 | P2 | `05` | §4 (`meta/glossary.md`, 11 mandatory terms) |

### 1.3 Knowledge / Memory Layer (REQ-MEM-*)

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-MEM-01 | P0 | `03`, `04` | `03` §1.4 (lifecycle), `04` §4.1 (memory model, deepest pillar) |
| REQ-MEM-02 | P0 | `00`, `03` | `00` §2/§3/§4 (schema/tags/invariant/filename), `03` §1/§2 (CONVENTIONS + templates) |
| REQ-MEM-03 | P1 | `04` | §4.1 (`## Build Plan` — ordered deferred automation) |
| REQ-MEM-04 | P1 | `00`, `03` | `00` §2.3 (domain neutrality), `03` §1.6 (≥1 theme/* per domain) |
| REQ-MEM-05 | P1 | `00`, `04`, `05` | `00` §5 (secret tier/negative-memory floor), `04` §4.1 (eval criteria + gate), `05` §5 (security-posture) |

### 1.4 Minimal Working Glue (REQ-GLUE-*)

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-GLUE-01 | P1 | `02` | §3 (capture), §4 (recall), §5 (verify); tested `06` §2/§4 |
| REQ-GLUE-02 | P2 | `02` | §0.1/§0.3 (one-command, stdlib, no setup); smoke `06` §4 |

### 1.5 Roadmap (REQ-ROAD-*)

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-ROAD-01 | P0 | `05` | §9 (phased plan; bootstrap = stage 0; each phase a forge feature) |
| REQ-ROAD-02 | P1 | `05` | §9.1 (deferred items as future phases, not walled off) |
| REQ-ROAD-03 | P1 | `05` | §9.2 (fixed 6-field gate block), §9.3 (worked Phase 1 gate) |

### 1.6 Integration Boundary (REQ-INT-*)

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-INT-01 | P1 | `01`, `05` | `01` §6 (structural seams), `05` §7.1 (`~/.claude` seam) |
| REQ-INT-02 | P2 | `05` | §7.2 (future source-of-truth path; no migration now) |
| REQ-INT-03 | P1 | `05` | §7.3 (precedence model), §7.4 (approval boundaries) |

### 1.7 Future Implementation Spec Contract (REQ-SPEC-*)

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-SPEC-01 | P1 | `05` | §8 (`meta/spec-addendum.md` — 4 forge-complementary additions) |

## 2. Non-Functional Requirements

| REQ ID | P | Covered in | Section(s) |
|--------|---|-----------|------------|
| REQ-NFR-AGENT-01 | P0 | `00`, `01`, `02`, `05`, `06` | `00` §1/§8 (predicate, one-home table), `01` §3 (stable paths), `02` §5 (verify), `05` §1 (AGENTS.md links), `06` §3 (SC-3 machine bar) |
| REQ-MAINT-01 | P1 | `01`, `04` | `01` §1 (domain split), `04` §2/§3 (linked per-pillar deep-dives, not monolith) |
| REQ-MAINT-02 | P1 | `04` | §3.1 (`## Why` — revisit without re-running research) |
| REQ-MAINT-03 | P1 | `04`, `05` | `04` §3.1 (`## Stability` markers), `05` §8 (addendum item 3) |
| REQ-OBS-01 | P1 | `04`, `06` | `04` §6 (provenance/Sources), `06` §6 (REQ-ID traceability) |
| REQ-OBS-02 | P2 | `05` | §6 (`meta/observability.md` — planned audit, 7 events) |
| REQ-PORT-01 | P1 | `01`, `03` | `01` §5 (no single-OS/GUI assumption; Obsidian render), `03` §2 (Markdown templates) |
| REQ-SEC-01 | P1 | `00`, `05` | `00` §5 (3 tiers + negative-memory floor), `05` §5.1 (security-posture) |
| REQ-SEC-02 | P1 | `05` | §5.2 (minimum threat model — 7 categories) |
| REQ-NFR-NA-01 | P2 | `06` | §1/§5 (proportional testing; performance/scale not drivers) |
| REQ-UX-01 | P1 | `04` | §4.5 (deployment pillar Given/When/Then operator criteria) |

## 3. Success Criteria

| SC | Covered in | Section(s) |
|----|-----------|------------|
| SC-1 | `04` | §3.2 (per-pillar: decision + ≥1 rejected alt + ≥1 citation), §7 |
| SC-2 | `03` | §1.7 (recall by hand), §1.8 (worked capture→recall example) |
| SC-3 | `00`, `02`, `06` | `00` §1.3 (predicate), `02` §5 (verify), `06` §3 (procedure / `meta/sc3-check.md`) |
| SC-4 | `02`, `06` | `02` §0.3/Verification (smoke), `06` §4 (capture→recall→verify, exit 0) |
| SC-5 | `05` | §9.2 (fixed gate block), §9.3 (next forge feature named + one-paragraph scope sketch) |
| SC-6 | `01` | §2 (reports relocated + referenced; seed notes archived) |
| SC-7 | `01`, `04`, `05` | `01` §4.3 (existence check), `04` §2.3 (operating model), `05` §1–§9 (meta/* homes) |

## 4. Constraints honored (cross-reference)

Constraints (PRD §5) are not requirements but bind decisions; recorded here for audit.

| Constraint | Honored in | How |
|------------|-----------|-----|
| C-1 (cloud-first frontier default) | `04` §4.4, §5; `05` §5.1 | routing pillar names C-1; posture cloud-first |
| C-2 (Linux host / Windows desktop / phone) | `04` §4.5; `01` §5 | deployment pillar names C-2; portability §5 |
| C-3 (integrate-not-absorb `~/.claude`) | `04` §4.3; `05` §7; `01` §6 | orchestration names C-3; integration seam |
| C-4 (Obsidian vault) | `01` §5; `03` §2/§3 | wikilink resolution; Markdown templates |
| C-5 (forge / VCS) | `01` §6; (this pipeline) | `specs/` unchanged; `forge` prefix; branch `forge/bootstrap` |
| C-6 (minimal glue) | `02` §0.1; `04` §4.1 | single stdlib script; "conventions proof not pillar" |
| C-7 (volatile research snapshot) | `04` §3.1 (`## Stability`) | stable-vs-volatile markers; cite current docs |

## 5. Open Questions disposition (from PRD §7 / tech-spec §10)

| OQ | Disposition | Where |
|----|-------------|-------|
| OQ-1 (name) | descriptive "PAI-OS"; codename deferred | tech-spec §10; `00`/`01` headers |
| OQ-2 (glue capability) | capture + recall + verify | `02` §3–§5 |
| OQ-3 (substrate layout) | domain split | `01` §1 |
| OQ-4 (sensitivity tiers) | 3 tiers (open/sensitive/secret) | `00` §5; `05` §5.1 |
| OQ-5 (forge permanence) | unresolved; addendum items pipeline-agnostic | `05` §8; `05` §9 (roadmap) |

## 6. Coverage assertion

- **Forward:** all 8 REQ-DEF, 7 REQ-SCAF, 5 REQ-MEM, 2 REQ-GLUE, 3 REQ-ROAD, 3 REQ-INT, 1
  REQ-SPEC, and all 11 NFRs (AGENT-01, MAINT-01/02/03, OBS-01/02, PORT-01, SEC-01/02, NFR-NA-01,
  UX-01) map to ≥1 spec section above. **No orphan requirement.**
- **All 7 success criteria** (SC-1…SC-7) map to ≥1 spec section.
- **Backward:** each numbered spec (`00`–`06`) carries a `## Requirement Coverage` table mapping
  its sections to the requirements above. **No untraced section.**
- This matrix is consistent with `feature-forge/scripts/validate-traceability.py`'s
  bidirectional model (`06` §6); bootstrap adds no parallel traceability mechanism.
