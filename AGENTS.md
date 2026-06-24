# AGENTS.md — First-Read Conventions

> **The canonical first-read for any AI agent acting on this repository.** It
> *summarizes and links* the rules — it never redefines them. Where this doc and a
> canonical home differ, the canonical home wins (one authoritative home per rule).

## What this repo is

This is the **paios substrate** — the canonical, version-controlled home of a
Personal AI OS: its opinionated definition, its knowledge substrate, and its minimal
running glue. The repo splits by concern: `architecture/` (what the system *is*),
`knowledge/` (the memory substrate / Obsidian vault), `tools/` (the running glue), and
`meta/` (boundary, posture, checks). See [`README.md`](README.md) for the human tour,
[`QUICKSTART.md`](QUICKSTART.md) for install + first-run, and
[`architecture/overview.md`](architecture/overview.md) for the system definition.

## Read-first contract for agents

An agent acting on this repo **MUST** follow the conventions in
[`knowledge/CONVENTIONS.md`](knowledge/CONVENTIONS.md) before writing any note, and
**MUST NOT** invent paths, frontmatter fields, tags, types, or statuses outside the
documented taxonomy. When in doubt, use the glue (`tools/memory.py capture`), which
produces a conformant note by construction. Convention or schema changes are
human-reviewed edits — never a silent tool side-effect.

## The convention contract — summary + links (no redefinition)

These are *summaries*; the full, authoritative rules live in
[`knowledge/CONVENTIONS.md`](knowledge/CONVENTIONS.md) (normatively shaped by
`specs/bootstrap/00-core-definitions.md`).

- **Required frontmatter core** — every lifecycle note carries `type`, `tags` (with ≥1
  `status/*` tag), and `created` (ISO `YYYY-MM-DD`). The title is the **H1 heading**, not a
  `title:` field. → [`knowledge/CONVENTIONS.md`](knowledge/CONVENTIONS.md)
- **Closed `status/*` set** — `status/seed`, `status/developing`, `status/stable`,
  `status/open`, `status/archived`. → [`knowledge/CONVENTIONS.md`](knowledge/CONVENTIONS.md)
- **Folder ↔ status invariant** — `inbox/` ⇒ `status/seed`; `notes/` ⇒
  `status/developing|stable|open`; `archive/` ⇒ `status/archived`; `sources/` and `maps/`
  are exempt (not checked). → [`knowledge/CONVENTIONS.md`](knowledge/CONVENTIONS.md)
- **Filename = identity** — a note's filename is `slug(H1) + ".md"`; there is no `id:`
  field, and capture never overwrites an existing file.
  → [`knowledge/CONVENTIONS.md`](knowledge/CONVENTIONS.md)
- **Domain vocabulary** — recurring terms (kernel, harness, MCP, substrate, vault, memory
  tiers, RAG, GraphRAG, router, glue, forge feature) are defined once in
  [`meta/glossary.md`](meta/glossary.md).
- **Sensitivity posture** — the three sensitivity tiers and the negative-memory floor live
  in [`meta/security-posture.md`](meta/security-posture.md).

## Stable paths

The paths below are the **stable, agent-bindable public contract** of the paios layout
(`specs/bootstrap/01-architecture-layout.md` §3). All other paths under `knowledge/`,
`meta/`, `tools/`, and `roadmap/` are internal and may be reorganized without notice.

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

## How to capture / verify (the glue)

`tools/memory.py` is Python-3-stdlib only — no install step. One-command invocations:

```bash
# Capture: writes a conformant note to knowledge/inbox/<slug>.md
python3 tools/memory.py capture --type capture --title "Scope agent memory" --tags theme/agents "body text"

# Recall: case-insensitive search over title + tags + body
python3 tools/memory.py recall "agent memory"

# Verify: run the conformance predicate over one note
python3 tools/memory.py verify knowledge/inbox/scope-agent-memory.md
```

The full CLI contract is `specs/bootstrap/02-memory-cli.md`; the agent-actionable done-bar
procedure is [`meta/sc3-check.md`](meta/sc3-check.md).

## Approval boundaries (link, do not redefine)

Agent tools **MAY** assist but **MUST NOT** silently rewrite repo conventions or memory
schemas — any such change is a human-reviewed edit. Writes to `architecture/`, `roadmap/`,
and `meta/` (definitional/governance docs), and any convention/schema change, **require
human approval**; `knowledge/inbox/` capture does not. The full precedence/ownership and
approval model is [`meta/integration.md`](meta/integration.md) §3–§4; the sensitivity tiers
and threat model behind these boundaries are
[`meta/security-posture.md`](meta/security-posture.md).
