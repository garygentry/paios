# 01 — Architecture & Layout

> Feature: `bootstrap` · Based on PRD v3, tech-spec v2 · Forge implementation spec
>
> How the bootstrap feature is structured on disk: the target repository layout, the
> complete file-by-file migration map (every currently-tracked file → its destination),
> the inventory of artifacts to author, the agent entry points, and the Obsidian/forge
> integration seams. This is the **build map** the loop (forge-5) executes; the *content*
> of each authored artifact is specified in `03`/`04`/`05`, the code in `02`, tests in `06`.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-SCAF-01 | Reorganize repo into a substrate layout with a home per pillar | 1, 2 |
| REQ-SCAF-02 | Conventions at stable, documented, machine-legible paths | 1, 3 |
| REQ-SCAF-03 | Agent-facing entry point read first | 3 |
| REQ-SCAF-04 | Relocate the 3 research reports; index them | 2, 4 |
| REQ-SCAF-05 | Archive seed notes; author definition fresh | 2, 4 |
| REQ-SCAF-06 | Repo remains openable as an Obsidian vault | 5 |
| REQ-NFR-AGENT-01 | Stable paths; one authoritative home per rule | 3 |
| REQ-PORT-01 | No single-OS/GUI assumption; renders in Obsidian | 5 |
| REQ-INT-01 | Document the ~/.claude integration seam (path-level here) | 6 |
| SC-6 | Reports relocated + referenced; seed notes archived | 2, 4 |
| SC-7 | Foundation artifacts exist in their single canonical homes | 4 |

## 1. Target Repository Layout (REQ-SCAF-01, OQ-3)

Domain split (tech-spec §3.1): separate *what the system is* (`architecture/`), *the
knowledge substrate* (`knowledge/`), *running glue* (`tools/`), and *meta* (`meta/`), with
`specs/` kept for forge. Full target tree:

```
ai-os/
├── README.md                       # human entry point (rewritten)
├── AGENTS.md                       # CANONICAL agent/convention entry (REQ-SCAF-03)
├── CLAUDE.md                       # 2-line stub → "read AGENTS.md"
├── forge.config.json               # unchanged
├── .gitignore                      # unchanged (already ignores .obsidian/)
├── architecture/                   # the opinionated definition (REQ-DEF-*)
│   ├── overview.md                 #   master overview: is/is-not + 5-pillar table + operating model
│   └── pillars/                    #   one decision deep-dive per pillar
│       ├── 1-memory.md             #     deepest; includes ## Build Plan (REQ-MEM-*)
│       ├── 2-storage-retrieval.md
│       ├── 3-orchestration.md
│       ├── 4-model-routing.md
│       └── 5-deployment-interface.md
├── knowledge/                      # the memory substrate (Obsidian vault content)
│   ├── CONVENTIONS.md              #   canonical memory-layer rules (REQ-MEM-02, SC-2)
│   ├── inbox/                      #   working tier   (status/seed)  — README.md seed
│   ├── notes/                      #   durable tier   (status/developing|stable|open) — README.md seed
│   ├── archive/                    #   archival tier  (status/archived) — README.md seed
│   ├── maps/                       #   MOCs / indexes (incl. Sources.md MOC)
│   ├── sources/
│   │   ├── README.md               #   rewritten for new layout
│   │   └── reports/                #   the 3 research reports relocated (REQ-SCAF-04)
│   │       ├── aois-deep-research-claude.md
│   │       ├── aois-deep-research-gemini.md
│   │       └── aois-deep-research-gpt.md
│   └── templates/                  #   note templates (Source/Concept/Question/Capture)
│       ├── Source Note.md
│       ├── Concept Note.md
│       ├── Question Note.md
│       └── Capture Note.md         #   NEW (already-conformant; backs the glue)
├── roadmap/
│   └── roadmap.md                  # phased pillar-by-pillar plan + next forge feature (REQ-ROAD-*)
├── tools/
│   ├── memory.py                   # THE minimal glue: capture/recall/verify (REQ-GLUE-*)
│   └── test_memory.py              # stdlib unittest for parser/slug/capture/verify
├── meta/
│   ├── integration.md              # ~/.claude boundary + precedence/approval model (REQ-INT-*)
│   ├── security-posture.md         # 3 sensitivity tiers + threat categories + approval boundaries (REQ-SEC-01/02)
│   ├── observability.md            # lightweight audit/observability stance (REQ-OBS-02)
│   ├── spec-addendum.md            # project future-spec contract layered on forge (REQ-SPEC-01)
│   ├── glossary.md                 # recurring domain terms (REQ-SCAF-07)
│   ├── sc3-check.md                # the SC-3 procedure driving `memory.py verify` (SC-3)
│   └── archive/                    # archived seed notes + provenance (history preserved) (REQ-SCAF-05)
│       ├── AI-OS — Master MOC.md
│       ├── Vision — One Pager.md
│       ├── What is an AI OS.md
│       ├── review-specs-bootstrap-codex-prd-spec-fe-squishy-teapot.md
│       └── codex-prd-spec-feedback.md
├── assets/                         # Obsidian attachments — stays at root (.gitkeep retained)
│   └── .gitkeep
└── specs/                          # forge pipeline artifacts (UNCHANGED)
    └── bootstrap/ …
```

**Infrastructure zones left in place** (not Obsidian content): `specs/` and the repo-level
`.claude/` (forge agent-memory) remain where they are.

## 2. Migration Map (REQ-SCAF-04/05, SC-6)

Executed during implementation (forge-5) via **`git mv`** to preserve history. Every
currently-tracked file has an explicit destination. (Tech-spec §6.5 is the source of truth;
this restates it as an ordered, executable map.)

### 2.1 Currently-tracked files (from `git ls-files`)

| Current path | Destination | Verb |
|--------------|-------------|------|
| `01-sources/reports/.gitkeep` | — | drop (dir removed; `reports/` reseeded by reports) |
| `01-sources/README.md` | `knowledge/sources/README.md` | `git mv` then **rewrite** for new layout |
| `00-inbox/README.md` | `knowledge/inbox/README.md` | `git mv` then **rewrite** for new layout |
| `02-notes/architecture/.gitkeep` | — | drop (placeholder dir removed) |
| `02-notes/concepts/.gitkeep` | — | drop (placeholder dir removed) |
| `02-notes/concepts/What is an AI OS.md` | `meta/archive/What is an AI OS.md` | `git mv` (archive seed; REQ-SCAF-05) |
| `02-notes/questions/.gitkeep` | — | drop (placeholder dir removed) |
| `03-maps/AI-OS — Master MOC.md` | `meta/archive/AI-OS — Master MOC.md` | `git mv` (archive seed) |
| `04-vision/Vision — One Pager.md` | `meta/archive/Vision — One Pager.md` | `git mv` (archive seed) |
| `templates/Source Note.md` | `knowledge/templates/Source Note.md` | `git mv` then **normalize** (see `03`) |
| `templates/Concept Note.md` | `knowledge/templates/Concept Note.md` | `git mv` then **normalize** |
| `templates/Question Note.md` | `knowledge/templates/Question Note.md` | `git mv` then **normalize** |
| `plans/review-specs-bootstrap-codex-prd-spec-fe-squishy-teapot.md` | `meta/archive/…` | `git mv` (provenance) |
| `specs/bootstrap/codex-prd-spec-feedback.md` | `meta/archive/codex-prd-spec-feedback.md` | `git mv` (provenance) |
| `assets/.gitkeep` | `assets/.gitkeep` | **retain** (Obsidian attachment resolution) |
| `README.md` | `README.md` | **rewrite** in place (human entry point) |
| `forge.config.json`, `.gitignore` | unchanged | leave |

### 2.2 Untracked files to relocate

The three research reports are currently **untracked** (per `git status`):
`01-sources/reports/aois-deep-research-{claude,gemini,gpt}.md`. Move them with `git mv`
after `git add`-ing them, or `mv` + `git add` at the destination, to:
`knowledge/sources/reports/aois-deep-research-{claude,gemini,gpt}.md` (REQ-SCAF-04).
Names are already slug-clean so wikilinks `[[aois-deep-research-claude]]` resolve.

### 2.3 Directory removals (after contents moved)

Remove the emptied legacy dirs: `plans/`, `00-inbox/`, `01-sources/` (including
`01-sources/reports/` — the `.gitkeep` there is dropped; the reports themselves were
moved to `knowledge/sources/reports/` in step 2), `02-notes/` (incl. its `architecture/`,
`concepts/`, `questions/` subdirs), `03-maps/`, `04-vision/`. The `.gitkeep` placeholders
inside them are dropped with the dirs (the new `knowledge/*` lifecycle dirs are seeded
with `README.md` instead of `.gitkeep`).

### 2.4 Migration ordering (avoid clobbering)

1. Create new dirs (§4.1 "new directories").
2. `git mv` the 3 reports into `knowledge/sources/reports/`.
3. `git mv` templates into `knowledge/templates/` (normalization happens in the authoring
   step, `03`).
4. `git mv` seed notes + provenance files into `meta/archive/`.
5. `git mv` + rewrite the two folder READMEs.
6. Author new artifacts in dependency order:
   a. `tools/memory.py` (spec `02`) — the executable glue; tests cannot run without it.
   b. `knowledge/CONVENTIONS.md`, templates, `architecture/*`, `meta/*`, `AGENTS.md`,
      `README.md` and folder READMEs (specs `03`/`04`/`05`) — human-facing artifacts;
      SC-3 procedure cannot run without `AGENTS.md` + `CONVENTIONS.md`.
   c. `tools/test_memory.py` (spec `06`) — runnable only after (a) exists.
   d. SC-3 and SC-4 acceptance runs — only after both (a) and (b) are complete.
7. Remove emptied legacy dirs (§2.3). Do **not** remove `assets/` — it is a retained
   Obsidian attachment zone (§5), not a legacy dir, even though it holds only `.gitkeep`.
8. Rewrite `README.md`.

> **Invariant after migration:** `git status` shows only renames/additions (no deletions of
> content — seed notes are *moved to archive*, not deleted). History is preserved for every
> moved file.

## 3. Agent Entry Points (REQ-SCAF-03, REQ-NFR-AGENT-01)

**`AGENTS.md`** (repo root) is the single canonical conventions home — vendor-neutral,
readable by any agent. It summarizes (and links to the canonical homes of) the convention
contract (`00-core-definitions.md` §1, authored in `knowledge/CONVENTIONS.md`), names the
stable paths, and states the approval boundaries (`meta/integration.md`). Content spec:
`05-meta-foundation-roadmap.md` references it; the rule summary itself is authored to match
`knowledge/CONVENTIONS.md` verbatim in meaning (REQ-NFR-AGENT-01: one authoritative home,
others link).

**`CLAUDE.md`** (repo root) is a **2-line stub**: "This is a PAI-OS repo; conventions live
in `AGENTS.md` — read it first." It only redirects; it defines no rule. (Distinct from the
global `~/.claude/CLAUDE.md`, which is unaffected — see `meta/integration.md`.)

**Stable paths** an agent may rely on (REQ-SCAF-02, REQ-NFR-AGENT-01). The paths in this table are the **stable, agent-bindable public contract** of the ai-os layout — see tech-spec §2.2 for the two overarching public contracts. All other paths under `knowledge/`, `meta/`, `tools/`, and `roadmap/` are internal and may be reorganized without notice:

| Concern | Stable path |
|---------|-------------|
| First-read conventions | `AGENTS.md` |
| Full memory conventions | `knowledge/CONVENTIONS.md` |
| Capture a note | `knowledge/inbox/` (via `tools/memory.py capture`) |
| Durable notes | `knowledge/notes/` |
| Templates | `knowledge/templates/` |
| Domain vocabulary | `meta/glossary.md` |
| Sensitivity posture | `meta/security-posture.md` |
| Architecture decisions | `architecture/overview.md`, `architecture/pillars/` |
| Roadmap / next feature | `roadmap/roadmap.md` |

## 4. Authored-Artifact Inventory (SC-7)

Every file created in bootstrap, with the spec that defines its *content* and the
requirement(s)/success-criteria it satisfies. The loop (forge-5) authors each; this table
is the existence checklist for SC-7 and the verification pass (`06`).

### 4.1 New directories

`architecture/`, `architecture/pillars/`, `roadmap/`, `tools/`, `meta/`, `meta/archive/`,
`knowledge/` and its `inbox/`, `notes/`, `archive/`, `maps/`, `sources/`,
`sources/reports/`, `templates/`.

### 4.2 New files

| File | Content spec | Satisfies |
|------|--------------|-----------|
| `AGENTS.md` | `05` §(entry points) / this doc §3 | REQ-SCAF-03, REQ-NFR-AGENT-01 |
| `CLAUDE.md` (stub) | this doc §3 | REQ-SCAF-03 |
| `knowledge/CONVENTIONS.md` | `03` | REQ-MEM-02, SC-2 |
| `knowledge/inbox/README.md` | `03` (rewrite) | REQ-SCAF-01 |
| `knowledge/notes/README.md` | `03` (new seed) | REQ-SCAF-01 |
| `knowledge/archive/README.md` | `03` (new seed) | REQ-SCAF-01 |
| `knowledge/sources/README.md` | `03` (rewrite) | REQ-SCAF-04 |
| `knowledge/templates/Capture Note.md` | `03` | REQ-MEM-02, REQ-GLUE-01 |
| `knowledge/maps/Sources.md` (MOC) | `04` (indexes 3 reports) | REQ-SCAF-04, REQ-DEF-05, SC-6 |
| `architecture/overview.md` | `04` (incl. operating-model §) | REQ-DEF-02/03/06/07, SC-1, SC-7 |
| `architecture/pillars/1-memory.md` | `04` (deepest; `## Build Plan`) | REQ-MEM-01/03/05, SC-1 |
| `architecture/pillars/2-storage-retrieval.md` | `04` | REQ-DEF-02, SC-1 |
| `architecture/pillars/3-orchestration.md` | `04` | REQ-DEF-02/04, SC-1 |
| `architecture/pillars/4-model-routing.md` | `04` | REQ-DEF-02/08, SC-1 |
| `architecture/pillars/5-deployment-interface.md` | `04` | REQ-DEF-02, REQ-UX-01, SC-1 |
| `roadmap/roadmap.md` | `05` | REQ-ROAD-01/02/03, SC-5 |
| `meta/integration.md` | `05` | REQ-INT-01/02/03, SC-7 |
| `meta/security-posture.md` | `05` | REQ-SEC-01/02, SC-7 |
| `meta/observability.md` | `05` | REQ-OBS-02, SC-7 |
| `meta/spec-addendum.md` | `05` | REQ-SPEC-01, SC-7 |
| `meta/glossary.md` | `05` | REQ-SCAF-07, SC-7 |
| `meta/sc3-check.md` | `06` | SC-3 | structure = `06 §3` steps 1–4 + fixed pass/fail predicate |
| `tools/memory.py` | `02` | REQ-GLUE-01/02, SC-3, SC-4 |
| `tools/test_memory.py` | `06` | testing |
| `README.md` (rewrite) | `05` (human entry point) | REQ-SCAF-01 |

### 4.3 SC-7 existence/structure check

SC-7 is an **existence + single-canonical-home + structural-conformance** check (PRD §8),
not content-completeness. The verification pass confirms each of the following exists at its
named path and is structurally conformant: operating-model section in `architecture/
overview.md`; `meta/spec-addendum.md`; `meta/glossary.md`; `meta/security-posture.md`
(threat categories present); `meta/observability.md`. The detailed structural predicate per
doc is in `05`/`06`.

## 5. Obsidian & Portability (REQ-SCAF-06, REQ-PORT-01)

- **Wikilink resolution.** Obsidian resolves `[[wikilinks]]` by note **name** across all
  folders, so relocating files does not break links provided names stay unique (tech-spec
  §3.1). All new artifacts are plain Markdown. The reports' slug-clean names make
  `[[aois-deep-research-claude]]` etc. resolve post-move.
- **`.obsidian/`** (gitignored) is untouched; vault opens unchanged.
- **`assets/`** stays at repo root to preserve Obsidian's default attachment resolution; it
  holds only `.gitkeep` (retained).
- **No single-OS/GUI assumption** (REQ-PORT-01): artifacts are plain Markdown that render in
  Obsidian on Windows desktop and read fine on a headless Linux host; the one script is
  Python-3-stdlib, runnable headless.

## 6. Integration Seams — structural (REQ-INT-01)

Path-/structure-level integration only; the *authored* boundary doc (precedence + approval
model, future source-of-truth path) is `meta/integration.md`, specified in `05`.

- **`~/.claude` ecosystem** — referenced, not absorbed (C-3). No config is moved into the
  repo. `feature-forge` is a symlink to `/home/gary/workspace/feature-forge`; data flows
  *into* forge (it operates on `specs/`), not out. `graphify` is cited in the memory build
  plan (`04`) as a future tool, not wired up.
- **Forge / VCS** (C-5) — `specs/` unchanged; work on branch `forge/bootstrap`; commits use
  the `forge` prefix; `gitCommitAfterStage` honored.
- **Python runtime** — `tools/memory.py` imports only CPython 3 stdlib (host 3.10.12); no
  internal package imports; its only contract with the vault is the `00`/`03` convention.

## Dependencies

- `00-core-definitions.md` — the convention contract whose paths this layout makes stable.

## Verification

- [ ] Every file in `git ls-files` (plus the 3 untracked reports) appears in the §2 migration map with a destination.
- [ ] After migration, `git status` shows renames/additions only — no content deletions (seed notes are archived, not deleted).
- [ ] Every authored artifact in §4.2 maps to a content spec (`02`–`06`) and ≥1 requirement.
- [ ] `architecture/overview.md`, `meta/spec-addendum.md`, `meta/glossary.md`, `meta/security-posture.md`, `meta/observability.md` exist (SC-7).
- [ ] Vault opens in Obsidian with all `[[wikilinks]]` resolving (REQ-SCAF-06).
- [ ] `assets/.gitkeep` retained at repo root; `.obsidian/` untouched.
