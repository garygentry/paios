# 03 — Knowledge Conventions, Templates & Folder READMEs

> Feature: `bootstrap` · Based on PRD v3, tech-spec v2 · Forge implementation spec
>
> This is the **user-facing authoring contract** for the hand-usable memory layer: the exact
> required-section outline for `knowledge/CONVENTIONS.md`, the exact final content of the four
> note templates, and the exact content of the four folder READMEs. Where this document restates
> a rule, it restates the **single authoritative contract** defined in `00-core-definitions.md`
> (frontmatter schema §2, tag taxonomy §2.2, folder↔status invariant §3, filename/slug §4, the
> SC-3 predicate §1.3) — it must match `00` **verbatim in meaning**, never redefine it
> (REQ-NFR-AGENT-01). `00` is the forge-internal normative reference; the artifacts specified
> here are the documents the operator and agents actually read and author from.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-MEM-01 | Memory model + capture→distill→recall lifecycle, hand-usable | 1.3, 1.4, 1.5 |
| REQ-MEM-02 | Hand-usable conventions: folder schema, templates, tagging/linking, recall | 1, 2, 3 |
| REQ-MEM-04 | Conventions serve all three domains, specialized to none | 1.6 |
| REQ-SCAF-02 | Conventions written down; human + machine legible; stable paths | 1 |
| REQ-SCAF-06 | Repo remains an Obsidian vault (wikilinks/templates keep working) | 2, 3 |
| SC-2 | Memory conventions usable by hand today: capture + recall a real note | 1.7, 1.8 |

## knowledge/CONVENTIONS.md

`knowledge/CONVENTIONS.md` is the **single canonical home** of the memory-layer authoring rules
(REQ-MEM-02, SC-2; `00-core-definitions.md` §8). `AGENTS.md` summarizes it and links here; the
`tools/memory.py verify` glue (`02-memory-cli.md`) enforces the lifecycle-folder subset; this
spec fixes its required sections and the exact wording of its load-bearing rules. The doc is the
**user-facing canonical home**; `00-core-definitions.md` §1–§4 is the forge-internal normative
reference the wording below must match in meaning.

`CONVENTIONS.md` must contain these sections, in this order:

### 1.0 Required section outline

| # | Section | Purpose | Binds to |
|---|---------|---------|----------|
| 1 | `# Knowledge Conventions` + 1-paragraph intro | What this doc is; that it is the canonical memory contract and hand-usable today | REQ-MEM-02 |
| 2 | `## TL;DR — capture a note by hand` | A 4-step quickstart so the doc is usable in 30 seconds | SC-2 |
| 3 | `## Frontmatter schema` | The required core + optional fields; link to `meta/glossary.md` for terms | `00` §2 |
| 4 | `## Tag taxonomy` | The three tag families (type / status / theme) | `00` §2.2 |
| 5 | `## Folders & the folder↔status invariant` | The tier↔folder↔status table | `00` §3 |
| 6 | `## The capture → distill → recall lifecycle` | The lifecycle narrative (REQ-MEM-01) | `00` §3 |
| 7 | `## Filename = identity` | `filename == slug(H1) + ".md"`; the `slug()` rule | `00` §4 |
| 8 | `## Recall by hand` | Obsidian tag/text search + MOC traversal + wikilink following (SC-2) | REQ-MEM-01 |
| 9 | `## Domain neutrality` | One schema for all three domains; ≥1 `theme/*` example per domain | REQ-MEM-04 |
| 10 | `## Worked example — capture then recall` | A concrete note authored from the written rules, then recalled | SC-2 |
| 11 | `## Sensitivity & negative memory` | Link to `meta/security-posture.md`; the `secret` never-persist floor | REQ-SEC-01 |

The subsections below give the **required content** of the load-bearing sections (3–11). Sections
1–2 are introductory prose; their only hard requirement is that §2's quickstart matches the
filename/slug and required-core rules below.

### 1.1 Frontmatter schema (section 3)

`CONVENTIONS.md` states the unified schema exactly as `00-core-definitions.md` §2.1. The required
core is **three fields**: `type`, `tags` (≥1 `status/*`), `created`. The note **title is the H1
heading, not a `title:` field** (§1.4). The doc must present this schema block verbatim:

```yaml
---
# ---- REQUIRED CORE ----
type:     <source | concept | question | capture>   # the note archetype
tags:     [<type-tag>, status/<...>, theme/<topic>...]  # ≥1 status/* required
created:  YYYY-MM-DD                                  # ISO date
# ---- OPTIONAL ----
up:        "[[Parent MOC]]"            # hierarchy / MOC link
source:    "[[aois-deep-research-…]]"  # provenance link to a source note/report
source-url:                            # external URL when applicable
# ---- SOURCE NOTES ALSO USE (all optional) ----
source-kind:    # report | paper | article | video | transcript
author:
date-published:
date-ingested:
raw-file:       # e.g. "[[reports/My Report.pdf]]"
---
# <Note Title>     # the H1 — equals the filename slug; this is the note's identity
```

It must state, as a callout, the **required-field rule** in the same terms as the SC-3 predicate
(`00` §1.3) without re-deriving it: *"A note in `inbox/`, `notes/`, or `archive/` is valid when
it has `type`, `tags` (with at least one `status/*` tag), and `created`; its `type` is one of
`source | concept | question | capture`; and it has an H1 whose slug equals its filename. Run
`python3 tools/memory.py verify <note>` to check."* It links term definitions to `meta/glossary.md`
(authored per `05-meta-foundation-roadmap.md`) rather than defining them.

### 1.2 Tag taxonomy (section 4)

States the three tag families exactly as `00-core-definitions.md` §2.2:

- **Type tags** (closed, exactly one per note): `source`, `concept`, `question`, `capture`.
  *(Legacy/exempt notes may carry `moc`, `vision`, `folder-readme`; those live in exempt folders
  and are not governed by the required-field rule.)*
- **Status tags** (closed, ≥1 per lifecycle note): `status/seed`, `status/developing`,
  `status/stable`, `status/open`, `status/archived`.
- **Theme tags** (open, optional, ≥0): `theme/<topic>` — the topic space is free.

### 1.3 Folders & the folder↔status invariant (section 5)

States the tier↔folder↔status table exactly as `00-core-definitions.md` §3 (the same `FOLDER_STATUS`
the glue enforces — `00` §6):

| Tier | Folder | Allowed `status/*` |
|---|---|---|
| working  | `knowledge/inbox/`   | `status/seed` |
| durable  | `knowledge/notes/`   | `status/developing`, `status/stable`, `status/open` |
| archival | `knowledge/archive/` | `status/archived` |
| — (exempt) | `knowledge/sources/`, `knowledge/maps/` | not lifecycle-constrained |

It states why `status/open` is admitted in `notes/` (question notes are durable) and that
`sources/` and `maps/` are exempt from the required-field/invariant/filename checks (relocated
reports carry no frontmatter; MOC/source titles may contain spaces or emoji).

### 1.4 The capture → distill → recall lifecycle (section 6)

States the REQ-MEM-01 lifecycle exactly as `00-core-definitions.md` §3:

```
capture → inbox/ (status/seed)
        → distill: promote to notes/, bump status (developing → stable)
        → age:     move to archive/ (status/archived)
recall  → by hand:    Obsidian tag/text search + MOC traversal + wikilink following
        → automated:  python3 tools/memory.py recall   (02-memory-cli.md §4)
```

Prose requirements: *capture* lands a raw thought in `inbox/` as `status/seed` (by hand or via
`memory.py capture`); *distill* promotes a worthwhile seed to a durable note in `notes/`, bumping
its status `developing → stable` as it matures; *age* moves a note that is no longer live to
`archive/` (`status/archived`). The folder move **and** the status bump happen together (the
invariant in §1.3 keeps them consistent). It cross-references the memory-pillar deep-dive
(`04-architecture-definition.md`, `architecture/pillars/1-memory.md`) for the model rationale and
the automated build plan — it does **not** restate them.

### 1.5 Filename = identity (section 7)

States the filename/identity rule exactly as `00-core-definitions.md` §4: **`filename ==
slug(H1 title) + ".md"`**. The title is the H1 heading, not a frontmatter field; there is no
`id:` field. It gives the `slug()` rule verbatim:

```
slug(title):
  1. lowercase the title
  2. replace every run of non-alphanumeric characters with a single "-"
  3. strip leading/trailing "-"
```

and reproduces the normative worked examples (the same test vectors as `00` §4.1):

| H1 title | filename |
|----------|----------|
| `Memory tiers` | `memory-tiers.md` |
| `RAG vs. GraphRAG` | `rag-vs-graphrag.md` |
| `What is an AI OS?` | `what-is-an-ai-os.md` |

It states the no-overwrite rule: hand-authoring (and `memory.py capture`) must not silently
reuse an existing filename — a slug collision means you are about to clobber a different note.

### 1.6 Domain neutrality (section 9) — REQ-MEM-04

`CONVENTIONS.md` states the neutrality property **explicitly** and makes it concrete with **at
least one `theme/*` example per domain** (per `00-core-definitions.md` §2.3). Required wording in
substance:

> One schema, one folder flow, one tag taxonomy serves **all three domains** — coding, work, and
> personal. No field, note type, folder, or `status/*` tag is specialized to any one of them.
> Domain is expressed **only** through optional `theme/*` tags, which span all three:
>
> - **coding** → `theme/agents`, `theme/memory`
> - **work** → `theme/work`
> - **personal** → `theme/personal`
>
> A note may carry zero, one, or several `theme/*` tags; the topic space is open. Nothing forces
> a note to declare a domain.

### 1.7 Recall by hand (section 8) — SC-2

So SC-2 ("capture **and recall** a real note following only the written conventions") is
achievable with no software beyond Obsidian, the doc gives three concrete by-hand recall paths:

1. **Tag search** — in Obsidian, search `tag:#theme/memory` (or any `status/*` / type tag) to
   list every matching note. Tags are clickable in the reading view.
2. **Full-text search** — Obsidian's search (`Ctrl/Cmd-Shift-F`) over note bodies and titles;
   combine with `tag:` and `path:knowledge/notes/` operators to scope a query.
3. **MOC traversal + wikilink following** — open a Map of Content in `knowledge/maps/` (e.g.
   `Sources.md`, authored per `04-architecture-definition.md`) and follow `[[wikilinks]]`;
   Obsidian's backlinks pane shows what links *into* the current note, so recall works in both
   directions.

The doc states the **provenance habit** that makes recall useful: durable notes link `up` to a
MOC and link `source` to the report/source note they came from, so a recalled note always points
back to where it came from.

### 1.8 Worked example — capture then recall (section 10) — SC-2

`CONVENTIONS.md` must include a **concrete, hand-usable worked example** that a reader can
reproduce using only the written rules — first capturing a real note, then recalling it. The
example must be authored so the captured note **passes `verify`** (its frontmatter satisfies the
required core, its folder admits its status, and `slug(H1) == filename`). Use this example
verbatim (or one materially equivalent that also passes `verify`):

> **Capture.** You read something useful about scoping agent memory and want to keep it.
> Create `knowledge/inbox/scope-agent-memory-per-session.md`:
>
> ```markdown
> ---
> type: concept
> tags: [concept, status/seed, theme/agents]
> created: 2026-06-11
> ---
> # Scope agent memory per session
>
> Per-session agent working memory is a distinct layer from the durable vault: it is
> short-lived context, not knowledge to keep. Don't let one bleed into the other.
> ```
>
> The filename is `slug("Scope agent memory per session") = "scope-agent-memory-per-session"` →
> `scope-agent-memory-per-session.md`. It is in `inbox/`, so its status is `status/seed`. It has
> the required core (`type`, `tags` with a `status/*`, `created`). It passes
> `python3 tools/memory.py verify knowledge/inbox/scope-agent-memory-per-session.md`.
>
> **Recall (one week later).** You want it back. Any of:
> - Obsidian tag search `tag:#theme/agents` → the note appears in the list.
> - Full-text search for `per-session` → the note appears, title highlighted.
> - From a `[[maps/Agents]]` MOC (if you made one), follow the wikilink.
>
> **Distill (optional next step).** If it proves durable, move it to `knowledge/notes/`, change
> `status/seed → status/developing`, add an `up: "[[Memory]]"` MOC link and a `source:` link —
> and the folder↔status invariant stays satisfied.

This example demonstrates the full SC-2 loop (capture by hand → recall by hand) and the §1.4
lifecycle, using only rules stated in the doc.

### 1.9 Sensitivity & negative memory (section 11)

A short section that **links** to `meta/security-posture.md` (the canonical home of the three
sensitivity tiers — `00-core-definitions.md` §5, authored per `05-meta-foundation-roadmap.md`)
rather than redefining the tiers. It states the **negative-memory floor** in one line: *secrets,
credentials, and sensitive personal data (the `secret` tier) must never be written into the
vault* — and that no `sensitivity:` frontmatter field exists yet (it is roadmap work).

## Note templates (knowledge/templates/)

The four templates live at `knowledge/templates/` after migration (`01-architecture-layout.md`
§2). Each is given below as its **exact final content**. Every template's frontmatter is authored
so that a note created from it — once `{{title}}` is filled and the note is saved into the correct
lifecycle folder — passes `python3 tools/memory.py verify` (`00-core-definitions.md` §1.3): it
carries the required core (`type`, `tags` with a `status/*`, `created`), a valid `type`, and an H1
whose slug equals the filename. `{{title}}` is the H1 placeholder (Obsidian's Templater/core-template
title variable); the **H1 is the identity**, so there is no `title:` field.

**Normalization summary** (tech-spec §3.5, §6.5):

| Template | Change from existing | Result |
|----------|----------------------|--------|
| `Source Note.md` | keep `source-*` fields + `type: source`; **add `created`** | conformant |
| `Concept Note.md` | **add `type: concept`** + **`created`** | conformant |
| `Question Note.md` | **add `type: question`** + **`created`**; **drop `❓` from H1** so `slug(H1)==filename` | conformant |
| `Capture Note.md` | **NEW**, already-conformant; backs `memory.py capture` output | conformant |

> Note on `created` in templates: the template carries `created:` with a `YYYY-MM-DD` placeholder
> comment. A note is only conformant once `created` holds a real date — Obsidian's `{{date}}`
> template variable (or `memory.py capture`, which writes today's date) fills it on creation. The
> required-core rule applies to *authored notes*, not to the template file itself (templates live
> in `knowledge/templates/`, which is not a lifecycle folder and is not verified).

### 2.1 `knowledge/templates/Source Note.md`

```markdown
---
type: source
tags: [source, status/seed]
created:            # YYYY-MM-DD
source-kind:        # report | paper | article | video | transcript
source-url:
author:
date-published:
date-ingested:
raw-file:           # e.g. "[[reports/My Report.pdf]]"
---

# {{title}}

## What it is

_One or two lines: what is this source and why does it matter here?_

## Key claims / takeaways

-
-
-

## Pulled into notes

_Atomic ideas extracted into `knowledge/notes/` (link them):_

- [[ ]]

## Quotes worth keeping

>

## My reaction

_Agree? Disagree? What does it change?_
```

### 2.2 `knowledge/templates/Concept Note.md`

```markdown
---
type: concept
tags: [concept, status/seed]
created:            # YYYY-MM-DD
up:
---

# {{title}}

> One idea per note. The title is the claim or concept.

## Idea



## Why it matters



## Related

- [[ ]]
```

### 2.3 `knowledge/templates/Question Note.md`

```markdown
---
type: question
tags: [question, status/open]
created:            # YYYY-MM-DD
up:
---

# {{title}}

## The question



## Why it's open / what makes it hard



## Current best thinking



## Related

- [[ ]]
```

> The `❓` emoji is dropped from the H1 (was `# ❓ {{title}}`) so that
> `slug(H1) == filename` holds: with the emoji, `slug("❓ Some question")` would strip the emoji
> but a hand-typed filename like `❓ Some question.md` would not match. A question note is authored
> straight into `knowledge/notes/` (questions are durable; `status/open` is admitted there per
> §1.3), not into `inbox/`.

### 2.4 `knowledge/templates/Capture Note.md` (NEW)

This template is the hand-authored mirror of `memory.py capture`'s output (`02-memory-cli.md`
§5.1): a `capture`-type note that lands in `inbox/` as `status/seed`. It is already conformant.

```markdown
---
type: capture
tags: [capture, status/seed]
created:            # YYYY-MM-DD
source:
source-url:
---

# {{title}}

_Raw capture — a thought, link, or quote dropped here without ceremony. Distill later:_
_promote the keepers to `knowledge/notes/` and bump the status; delete the rest._
```

## Folder READMEs

Each lifecycle/source folder carries a `README.md` documenting its role under the new layout.
READMEs are tagged `folder-readme` and live in **exempt** folders for their own checks where
applicable — but note that `inbox/`, `notes/`, and `archive/` are lifecycle folders, so their
READMEs are present as documentation and are **not** lifecycle notes that must pass `verify`
(a `folder-readme` is not in the `NoteType` enum; `verify` is run on authored content notes, and
the SC-3 agent-capture check always targets a `capture`/`source`/`concept`/`question` note that
the agent writes, never a README). The exact content of each:

### 3.1 `knowledge/inbox/README.md` (rewrite of `00-inbox/README.md`)

```markdown
---
tags: [folder-readme]
---

# Inbox — working tier (status/seed)

Drop anything here without thinking about where it goes — links, quotes, half-formed ideas,
captures. The inbox is a holding pen, not a home. Everything here is the **working tier**:
`status/seed`.

**Capture** lands here, by hand or via `python3 tools/memory.py capture …` (which writes a
`status/seed` note into this folder).

**Rule — periodically empty it.** Each seed either:
- gets **distilled** into a durable note in `knowledge/notes/` (bump `status/seed →
  status/developing`), or
- gets filed as a source under `knowledge/sources/`, or
- is deleted.

See `knowledge/CONVENTIONS.md` for the full capture → distill → recall lifecycle and the
frontmatter schema.
```

### 3.2 `knowledge/notes/README.md` (NEW seed)

```markdown
---
tags: [folder-readme]
---

# Notes — durable tier (status/developing → status/stable)

This is the **durable tier**: distilled, atomic notes worth keeping. One idea per note; the H1
title is the claim or concept (it is also the note's identity — the filename is `slug(H1).md`).

**Status lifecycle within this folder:**
- `status/developing` — a note that has been promoted from the inbox and is still taking shape.
- `status/stable` — a note you trust and revisit.
- `status/open` — a **question** note (questions are durable and live here, not in the inbox).

Durable notes should link `up:` to a Map of Content in `knowledge/maps/` and `source:` to the
source they came from, so recall always points back to provenance.

Author concept notes from `knowledge/templates/Concept Note.md` and question notes from
`knowledge/templates/Question Note.md`. See `knowledge/CONVENTIONS.md` for the full rules.
```

### 3.3 `knowledge/archive/README.md` (NEW seed)

```markdown
---
tags: [folder-readme]
---

# Archive — archival tier (status/archived)

This is the **archival tier**: notes that are no longer live but worth keeping for history. Move
a note here (and set `status/archived`) when it has been superseded, resolved, or has gone cold —
rather than deleting it, so the trail is preserved.

Archiving is a **move + status bump together**: relocate the file into `knowledge/archive/` and
change its `status/*` tag to `status/archived` (the folder↔status invariant in
`knowledge/CONVENTIONS.md` keeps the two consistent).

This folder holds *vault* archive. Archived **seed notes** from the pre-bootstrap vault and
forge provenance live separately under `meta/archive/` (see `01-architecture-layout.md`).
```

### 3.4 `knowledge/sources/README.md` (rewrite of `01-sources/README.md`)

```markdown
---
tags: [folder-readme]
---

# Sources — raw research & source notes

This is where **raw research lands**: full reports, PDFs, web exports, transcripts, papers. Keep
the original artifact *and* a short **source note** alongside it. This folder is **exempt** from
the lifecycle checks (raw reports carry no frontmatter) — see `knowledge/CONVENTIONS.md`.

## How to add a source

1. Drop the raw file in `reports/` (or a subfolder if it grows). The three deep-research reports
   live there: `aois-deep-research-claude.md`, `aois-deep-research-gemini.md`,
   `aois-deep-research-gpt.md`.
2. Create a **source note** at the top level of `knowledge/sources/` using
   `knowledge/templates/Source Note.md`. It captures what the source is, its key claims, and
   links out to the atomic ideas you pulled into `knowledge/notes/`.

This keeps the *thinking* (notes) separate from the *material* (raw files) while staying linkable.
The `knowledge/maps/Sources.md` MOC indexes the reports (see `04-architecture-definition.md`).

## Layout

```
knowledge/sources/
├── reports/                 ← raw artifacts (the 3 research reports, PDFs, .md exports)
└── <Source Note>.md         ← one summary note per source
```
```

## Dependencies

- `00-core-definitions.md` — the **convention contract** (frontmatter schema §2, tag taxonomy
  §2.2, domain neutrality §2.3, folder↔status invariant §3, filename/slug §4, the SC-3 predicate
  §1.3, sensitivity tiers §5). Every rule restated in `CONVENTIONS.md` and every template's
  frontmatter must match `00` verbatim in meaning. `00` is the forge-internal normative reference;
  the artifacts here are the user-facing canonical home of the same rules.
- `01-architecture-layout.md` — the target paths and the migration map: the three templates
  `git mv`'d to `knowledge/templates/` then normalized (§2.1), the two folder READMEs `git mv`'d
  then rewritten, the new `knowledge/{notes,archive}/README.md` seeds, and `knowledge/sources/`
  with its `reports/` subfolder.

Cross-references (link, do not restate): `02-memory-cli.md` (the `memory.py capture/recall/verify`
glue that enforces and produces these conventions), `04-architecture-definition.md`
(`architecture/pillars/1-memory.md` memory-model rationale + build plan, and the
`knowledge/maps/Sources.md` MOC), `05-meta-foundation-roadmap.md` (`AGENTS.md`,
`meta/glossary.md`, `meta/security-posture.md`), `06-testing-strategy.md` (the `meta/sc3-check.md`
procedure and the template-conformance tests). Domain terms are defined once in `meta/glossary.md`
— link, do not define.

## Verification

- [ ] A note authored from `Source Note.md` (with `created` filled, in a lifecycle folder) passes
      `python3 tools/memory.py verify`.
- [ ] A note authored from `Concept Note.md` (with `created` filled, in `inbox/` or `notes/`)
      passes `verify`.
- [ ] A note authored from `Question Note.md` (with `created` filled, in `notes/`) passes `verify`
      — and its H1 has **no `❓` emoji**, so `slug(H1) == filename` holds.
- [ ] A note authored from `Capture Note.md` (with `created` filled, in `inbox/`) passes `verify`.
- [ ] Each template's `type` is in the `NoteType` enum (`source | concept | question | capture`)
      and matches its type tag; each carries `created`; none carries a `title:` field (H1 is the
      identity).
- [ ] `CONVENTIONS.md` states each rule (schema, tags, folder↔status, lifecycle, filename, recall,
      domain neutrality, sensitivity) in its single canonical home and matches
      `00-core-definitions.md` §1–§5 verbatim in meaning (no contradictory restatement).
- [ ] The folder↔status table in `CONVENTIONS.md` §1.3 matches `00-core-definitions.md` §3 and the
      glue's `FOLDER_STATUS` (`00` §6) field-for-field.
- [ ] **SC-2:** the §1.8 worked example can be reproduced by hand from only the written rules — the
      captured note passes `verify`, and each of the three recall paths surfaces it.
- [ ] **REQ-MEM-04:** the domain-neutrality section names ≥1 `theme/*` example for each of coding,
      work, and personal.
- [ ] The four folder READMEs exist at `knowledge/{inbox,notes,archive,sources}/README.md` with the
      content above; `inbox/` and `sources/` READMEs are rewrites of the pre-bootstrap originals.
