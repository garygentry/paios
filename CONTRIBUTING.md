# Contributing to paios

Thanks for your interest. paios is an **early, experimental architecture** — a personal
operating substrate at stage 0 (bootstrap). Conventions, layout, and the CLI surface are
still settling, so expect change. This guide covers how to work within the repo's
conventions and approval boundaries.

## Before you start

Read these two documents first — they are the contract everything else depends on:

- [AGENTS.md](AGENTS.md) — the first-read convention summary (for humans and AI agents).
- [knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md) — the full memory-layer authoring
  rules (frontmatter schema, tag taxonomy, folder↔status invariant, file-as-identity).

New to the repo? [QUICKSTART.md](QUICKSTART.md) gets you from a clone to your first
captured note. The [architecture overview](architecture/overview.md) explains what the
system is and why, and [meta/glossary.md](meta/glossary.md) defines the domain vocabulary.

## Approval boundaries

Not all changes are equal. The substrate distinguishes low-stakes, reversible writes from
load-bearing ones:

- **Free to run** — capturing into `knowledge/inbox/` (a `status/seed` note). Low-stakes
  and reversible; no approval needed.
- **Requires human review** — promoting notes into `knowledge/notes/` (durable memory),
  and any edit to `architecture/`, `meta/`, `roadmap/`, or the conventions themselves.
  These are definitional or load-bearing; do not change them silently.

If you are an AI agent: you **must not** invent paths, frontmatter fields, tags, types, or
statuses outside the documented taxonomy, and you **must not** silently rewrite repo
conventions. When in doubt, use `python3 tools/memory.py capture`, which produces
conformant notes by construction.

## Authoring notes

- A note's identity is its filename, which must equal `slug(H1) + ".md"`. The title is the
  H1 heading — there is no `title:` or `id:` field.
- A note's folder and its `status/*` tag must always agree (the folder↔status invariant).
- `capture` refuses to overwrite an existing note; pick a distinct title instead.

Verify any note you author against the convention contract:

```bash
python3 tools/memory.py verify knowledge/inbox/your-note.md
```

A passing note prints all `✓` lines and exits 0.

## Running the tests

The test suite is stdlib-only and runs against a temporary vault:

```bash
python3 -m pytest tools/
# or, without pytest:
python3 tools/test_memory.py
```

Please run the tests (and `verify` on any notes you add) before proposing changes.

## Submitting changes

- Keep changes focused and scoped to one concern.
- For convention or architecture changes, explain the *why* — this repo records decisions
  and their rationale, not just the result.
- Match the surrounding style of whatever file you edit.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
