# Knowledge Conventions

This is the **single canonical home** of the memory-layer authoring rules for this vault: the
frontmatter schema, tag taxonomy, the folder↔status invariant, the filename/identity rule, the
capture → distill → recall lifecycle, and how to recall a note by hand. It is **hand-usable
today** — you need nothing beyond a text editor and Obsidian to follow it, and the
`python3 tools/memory.py` glue automates the same rules where it helps. `AGENTS.md` summarizes
this doc and links here; it does not redefine these rules. Domain terms are defined once in
[`meta/glossary.md`](../meta/glossary.md) — this doc links there rather than re-defining them.

## TL;DR — capture a note by hand

1. Create a Markdown file in `knowledge/inbox/`. Its **filename is the slug of the title** plus
   `.md` (lowercase, non-alphanumeric runs → `-`, trimmed). E.g. title *"Scope agent memory"* →
   `scope-agent-memory.md`.
2. Give it the **required core** frontmatter: `type`, `tags` (with at least one `status/*` tag),
   and `created` (today's date, `YYYY-MM-DD`).
3. Write the **title as the H1 heading** (`# …`) — there is **no `title:` field**. The H1 slug
   must equal the filename.
4. Notes in `inbox/` are the working tier, so their status is `status/seed`.

Check any note with `python3 tools/memory.py verify <note>`. Or skip steps 1–3 entirely and let
the glue do it: `python3 tools/memory.py capture --type capture --title "…" --tags theme/…`.

## Frontmatter schema

Every lifecycle note carries one unified YAML header. The **required core is three fields** —
`type`, `tags` (with ≥1 `status/*`), and `created`. Everything else is optional. The note's
**title is the H1 heading, not a `title:` field** (see *Filename = identity* below).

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

> **Required-field rule.** A note in `inbox/`, `notes/`, or `archive/` is valid when it has
> `type`, `tags` (with at least one `status/*` tag), and `created`; its `type` is one of
> `source | concept | question | capture`; and it has an H1 whose slug equals its filename. Run
> `python3 tools/memory.py verify <note>` to check.

Field meanings (`type`, `tags`, `created`, `up`, `source`, `source-url`, `source-kind`, and the
source-note provenance fields) and other domain terms are defined in
[`meta/glossary.md`](../meta/glossary.md).

## Tag taxonomy

Three tag families. The first two are **closed sets**; `theme/*` is **open**.

- **Type tags** (closed, exactly one per note): `source`, `concept`, `question`, `capture`.
  *(Legacy/exempt notes may carry `moc`, `vision`, or `folder-readme`; those live in exempt
  folders and are not governed by the required-field rule.)*
- **Status tags** (closed, ≥1 per lifecycle note): `status/seed`, `status/developing`,
  `status/stable`, `status/open`, `status/archived`.
- **Theme tags** (open, optional, ≥0): `theme/<topic>` — the topic space is free.

## Folders & the folder↔status invariant

The three memory tiers map onto folders; the fine-grained lifecycle onto `status/*` tags. There
is **no separate `tier:` field** — it would duplicate the folder and could desync.

| Tier | Folder | Allowed `status/*` |
|---|---|---|
| working  | `knowledge/inbox/`   | `status/seed` |
| durable  | `knowledge/notes/`   | `status/developing`, `status/stable`, `status/open` |
| archival | `knowledge/archive/` | `status/archived` |
| — (exempt) | `knowledge/sources/`, `knowledge/maps/` | not lifecycle-constrained |

`status/open` is admitted in `notes/` because **question notes are durable** — a question lives in
`notes/`, not the inbox, even while it is still open.

`knowledge/sources/` and `knowledge/maps/` are **exempt** from the required-field, folder↔status,
and filename checks: relocated research reports carry no frontmatter, and MOC/source titles may
contain spaces or emoji. `verify` reports `exempt` (exit 0) for any note under those folders.

## The capture → distill → recall lifecycle

```
capture → inbox/ (status/seed)
        → distill: promote to notes/, bump status (developing → stable)
        → age:     move to archive/ (status/archived)
recall  → by hand:    Obsidian tag/text search + MOC traversal + wikilink following
        → automated:  python3 tools/memory.py recall
```

- **Capture** lands a raw thought in `inbox/` as `status/seed` — by hand, or via
  `python3 tools/memory.py capture`.
- **Distill** promotes a worthwhile seed to a durable note in `knowledge/notes/`, bumping its
  status `status/seed → status/developing → status/stable` as it matures.
- **Age** moves a note that is no longer live into `knowledge/archive/` and sets
  `status/archived`.

The folder move **and** the status bump always happen **together** — the folder↔status invariant
above keeps them consistent. For the memory-model rationale and the deferred build plan, see the
memory pillar deep-dive ([`architecture/pillars/1-memory.md`](../architecture/pillars/1-memory.md));
this doc does not restate them.

## Filename = identity

**`filename == slug(H1 title) + ".md"`.** The note's title is its H1 heading, **not** a
frontmatter field; there is **no `id:` field** and no uniqueness ledger. Wikilinks reference a
note by this name (Obsidian-native).

```
slug(title):
  1. lowercase the title
  2. replace every run of non-alphanumeric characters with a single "-"
  3. strip leading/trailing "-"
```

| H1 title | filename |
|----------|----------|
| `Memory tiers` | `memory-tiers.md` |
| `RAG vs. GraphRAG` | `rag-vs-graphrag.md` |
| `What is an AI OS?` | `what-is-an-ai-os.md` |

**No-overwrite rule.** Hand-authoring (and `memory.py capture`) must not silently reuse an
existing filename — a slug collision means you are about to clobber a different note. `capture`
refuses to overwrite and prints the colliding path; by hand, check before you save.

## Recall by hand

You can recall a note with no software beyond Obsidian. Three concrete paths:

1. **Tag search** — search `tag:#theme/memory` (or any `status/*` or type tag) to list every
   matching note. Tags are clickable in the reading view.
2. **Full-text search** — Obsidian's search (`Ctrl/Cmd-Shift-F`) over note bodies and titles.
   Combine with `tag:` and `path:knowledge/notes/` operators to scope a query.
3. **MOC traversal + wikilink following** — open a Map of Content in `knowledge/maps/` (e.g.
   `Sources.md`) and follow `[[wikilinks]]`. Obsidian's backlinks pane shows what links *into*
   the current note, so recall works in both directions.

**Provenance habit (what makes recall useful):** durable notes link `up` to a MOC and link
`source` to the report or source note they came from, so a recalled note always points back to
where it came from.

## Domain neutrality

One schema, one folder flow, one tag taxonomy serves **all three domains** — coding, work, and
personal. No field, note type, folder, or `status/*` tag is specialized to any one of them.
Domain is expressed **only** through optional `theme/*` tags, which span all three:

- **coding** → `theme/agents`, `theme/memory`
- **work** → `theme/work`
- **personal** → `theme/personal`

A note may carry zero, one, or several `theme/*` tags; the topic space is open. Nothing forces a
note to declare a domain.

## Worked example — capture then recall

**Capture.** You read something useful about scoping agent memory and want to keep it. Create
`knowledge/inbox/scope-agent-memory-per-session.md`:

```markdown
---
type: concept
tags: [concept, status/seed, theme/agents]
created: 2026-06-11
---
# Scope agent memory per session

Per-session agent working memory is a distinct layer from the durable vault: it is
short-lived context, not knowledge to keep. Don't let one bleed into the other.
```

The filename is `slug("Scope agent memory per session") = "scope-agent-memory-per-session"` →
`scope-agent-memory-per-session.md`. It is in `inbox/`, so its status is `status/seed`. It has
the required core (`type`, `tags` with a `status/*`, `created`). It passes
`python3 tools/memory.py verify knowledge/inbox/scope-agent-memory-per-session.md`.

**Recall (one week later).** You want it back. Any of:

- Obsidian tag search `tag:#theme/agents` → the note appears in the list.
- Full-text search for `per-session` → the note appears, title highlighted.
- From a `[[maps/Agents]]` MOC (if you made one), follow the wikilink.

**Distill (optional next step).** If it proves durable, move it to `knowledge/notes/`, change
`status/seed → status/developing`, add an `up: "[[Memory]]"` MOC link and a `source:` link — and
the folder↔status invariant stays satisfied.

## Sensitivity & negative memory

The data-sensitivity posture (the three tiers `open` / `sensitive` / `secret`) lives in its
canonical home, [`meta/security-posture.md`](../meta/security-posture.md). This doc does not
redefine the tiers — read that document for the full posture and threat model.

**Negative-memory floor:** secrets, credentials, and sensitive personal data (the `secret` tier)
must **never** be written into the vault. There is **no `sensitivity:` frontmatter field yet** —
it is roadmap work.
