# Quickstart

This walks you from a fresh clone to capturing and recalling your first notes — and the
handful of commands you'll reach for after that. For what paios *is* and why, see the
[README](README.md#how-it-works); for the full authoring rules, see
[knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md).

## Prerequisites

- **Python 3.** `tools/memory.py` is **stdlib-only** — no `pip install`, no virtualenv, no
  dependencies to set up.
- *(Optional)* **Obsidian**, if you'd like to read and author notes by hand in a GUI. The
  repo root doubles as an Obsidian vault.

## Get the repo

```bash
git clone https://github.com/garygentry/paios.git && cd paios
```

The CLI resolves the vault relative to the script, so every command below works from the
repo root with no further setup.

## Capture → recall

Capture a thought into the working tier (`knowledge/inbox/`):

```bash
python3 tools/memory.py capture --type capture --title "My first note" "Something worth keeping."
```

This writes `knowledge/inbox/my-first-note.md` — a Markdown note whose filename is the
slug of its title, with the title as the H1 heading and canonical frontmatter (`type`,
`created`, and a `tags` list that includes `status/seed`). Capture refuses to overwrite an
existing note, so pick a distinct title if one already exists.

Two useful options:

- `--tags theme/memory theme/agents` — attach one or more open `theme/*` tags to organize
  notes by subject.
- `--type <type>` — the note's kind (e.g. `capture`); part of the closed type taxonomy in
  [knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md).

Recall it later by full-text query:

```bash
python3 tools/memory.py recall "first note"
```

Each hit prints as `path — title [status]` followed by a snippet, so you can trace every
result back to its source file. Ranking blends BM25 relevance with a status weight and a
freshness tiebreak, and results carry quality markers — `[stale]` for archived notes,
`[aged]` for old seeds, plus conflict flags when notes disagree. Narrow results with
`--tag` / `--type` / `--status`, widen scope with `--include-sources`, or get machine
output with `--json`.

## Verify, index, eval

A few more commands round out the tool:

```bash
# Check a note against the convention contract (seven checks; exits non-zero on violation)
python3 tools/memory.py verify knowledge/inbox/my-first-note.md

# Inspect or rebuild the derived SQLite FTS5 index (recall refreshes it automatically too)
python3 tools/memory.py index --status      # freshness report
python3 tools/memory.py index --rebuild     # full rebuild

# Run the recall-quality gate (scores recall against seven criteria, prints n/7)
python3 tools/memory.py eval
```

A note that passes `verify` prints all `✓` lines and exits 0. The index is always
derivable from the files — if they ever disagree, the files win and the index is rebuilt.

## Using it as an Obsidian vault

The repository root *is* the vault root. In Obsidian choose **Open folder as vault** and
select the repo folder. `[[wikilinks]]` and Markdown render natively, and `.obsidian/` is
gitignored. Authoring and reading by hand work entirely within Obsidian — the CLI is
optional convenience, not a requirement. (When authoring by hand, keep the
folder↔status invariant: a note's folder and its `status/*` tag must always agree.)

## Where to go next

- [README — How it works](README.md#how-it-works) — the core concepts in brief.
- [knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md) — the full authoring rules
  (frontmatter schema, tag taxonomy, folder↔status invariant, file-as-identity).
- [AGENTS.md](AGENTS.md) — the first-read contract if you're driving paios with an AI agent.
- [roadmap/roadmap.md](roadmap/roadmap.md) — where paios is headed.
