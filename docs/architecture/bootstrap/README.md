# Bootstrap

The **bootstrap** feature establishes the foundation of the AI-OS: a versioned
**knowledge substrate** (the `knowledge/` vault and its convention contract), the
**architecture and governance docs** that describe the system being built, and a single
piece of **running glue** — `tools/memory.py` — that proves the memory conventions work
end-to-end with capture, recall, and verify.

It is deliberately minimal. The only executable artifact is `tools/memory.py` (stdlib-only
Python 3, no install). Everything else bootstrap produced is Markdown: the substrate layout,
the convention contract, the five architecture pillars, and the `meta/` governance set. This
doc set documents the **implemented system** — primarily the glue — and points at the
canonical homes for the substrate rather than restating them.

## Quick Start

`tools/memory.py` needs no install — it is stdlib-only and resolves the vault relative to
its own location, so you can run it from anywhere in the repo:

```bash
# Capture a note into knowledge/inbox/ (writes knowledge/inbox/a-first-thought.md)
python3 tools/memory.py capture --type capture --title "A first thought" "Body text here"

# Recall by case-insensitive keyword over title + tags + body
python3 tools/memory.py recall "thought"

# Verify a note against the convention contract (the machine form of SC-3)
python3 tools/memory.py verify knowledge/inbox/a-first-thought.md
```

A captured note is **guaranteed** to pass `verify` — `capture` and `verify` share one
identity rule (`slug(H1) == filename`) and one tag model, so the write side can never
produce something the check side rejects.

## Key Concepts

- **The vault** (`knowledge/`) — a folder tree of Markdown notes. Lifecycle folders
  (`inbox/`, `notes/`, `archive/`) hold notes that move through a status lifecycle;
  **exempt folders** (`sources/`, `maps/`) hold provenance and structure and are skipped by
  `verify`.
- **A note** — Markdown with a flat frontmatter block (`type`, `tags`, `created`, optional
  `up`/`source`) and a single H1 title. There is **no `title:` frontmatter field**: the H1
  *is* the title, and `slug(H1)` *is* the filename. This anti-duplication rule is what makes
  identity checkable.
- **The four note types** — `source`, `concept`, `question`, `capture` (`NoteType`).
- **Status tags** — every lifecycle note carries a `status/*` tag (`seed`, `developing`,
  `stable`, `open`, `archived`), and each folder admits only certain statuses (the
  folder↔status invariant).
- **SC-3 / verify** — the convention contract is *agent-actionable*: a tool can decide
  pass/fail with no human judgment. `verify` is that decision, returning a stable set of
  `ViolationCode`s. See [meta/sc3-check.md](../../../meta/sc3-check.md) for the acceptance
  procedure.

## Components

| Component | What it is |
|-----------|------------|
| `tools/memory.py` | The capture/recall/verify CLI **and** its public Python API (`slug`, `parse_note`, `verify_note`, the data types). The only code in the feature. |
| `tools/test_memory.py` | 48-test stdlib `unittest` suite; runs against a temp vault via the `AI_OS_REPO_ROOT` override. |
| `knowledge/` | The vault: lifecycle folders, exempt folders, templates, and `CONVENTIONS.md`. |
| `knowledge/CONVENTIONS.md` | The human-facing **convention contract** `verify` enforces. |

## Configuration

The glue has exactly one configuration knob:

- **`AI_OS_REPO_ROOT`** (env var, optional) — overrides the repo root. Unset, the vault is
  resolved script-relative to `<repo>/knowledge` (no setup). Set it to point the CLI at an
  alternate repo/vault root; the test suite uses it to target a throwaway temp vault. See
  [api-reference.md](./api-reference.md#vault-root-resolution) and the
  [integration guide](./guides/integration.md#pointing-the-glue-at-another-vault).

## Further Reading

- [Architecture](./architecture.md) — design decisions and data flow
- [API Reference](./api-reference.md) — the `memory.py` CLI, Python API, exit codes, and ViolationCodes
- [Integration Guide](./guides/integration.md) — running the glue, the vault-root override, extending verify, harness use

**Canonical homes** (this doc set links to, and does not duplicate, these):

- [knowledge/CONVENTIONS.md](../../../knowledge/CONVENTIONS.md) — the convention contract
- [architecture/overview.md](../../../architecture/overview.md) and
  [pillars/1-memory.md](../../../architecture/pillars/1-memory.md) — the system design and the memory pillar
- `specs/bootstrap/00-core-definitions.md` — type definitions and the SC-3 predicate (the design contract)
- `specs/bootstrap/02-memory-cli.md` — the full CLI specification
