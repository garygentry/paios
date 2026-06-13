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
