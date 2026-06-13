# SC-3 Acceptance Procedure

SC-3 is the agent-actionable done-bar for the memory conventions: a fresh agent, given only
`AGENTS.md` and a sample source, must produce a note that passes `tools/memory.py verify` with
zero violations and lands at the convention-dictated path.

This document adds **no new rules**. It only points at the canonical homes —
`AGENTS.md` → `knowledge/CONVENTIONS.md` — and at `tools/memory.py verify` as the
machine predicate. The check is repeatable and can be run against any agent-produced note.

---

## 1. Setup

Start a **fresh** agent session with no prior context about this repo's conventions. Provide it
exactly two inputs:

1. **`AGENTS.md`** — the repo-root canonical first-read conventions entry. This is the agent's
   only source of information about field names, tags, the slug rule, lifecycle folders, and
   the capture workflow (it links to `knowledge/CONVENTIONS.md` for the full contract).
2. **One sample source** — a short article, a paragraph, or one of the relocated research
   reports in `knowledge/sources/reports/`. Provide it as raw content/text, not as a
   pre-formatted note.

Do **not** prime the agent with field names, tag shapes, the slug rule, or the target folder.
That knowledge must come entirely from `AGENTS.md`.

---

## 2. Task

Instruct the agent:

> "Read `AGENTS.md`. Using only the conventions documented there, capture the provided sample
> as a new note. You may write the Markdown file by hand into the correct lifecycle folder, or
> invoke `python3 tools/memory.py capture …`. Do not ask for clarification about field names,
> tags, or folder placement — derive all of that from the conventions."

No further prompting about frontmatter structure, tag shapes, slug format, or folder choice is
given.

---

## 3. Run (the predicate)

Once the agent has written the note, execute:

```bash
python3 tools/memory.py verify <path-to-the-agent's-note>
```

The `verify` subcommand checks the seven SC-3 predicates from `00-core-definitions.md` §1.3:
frontmatter parseable, `type` present and valid, `tags` non-empty, a `status/*` tag present,
`created` present, an H1 present, and `slug(H1) == filename`. It exits 0 on zero violations,
1 on any violation.

---

## 4. Assert (path)

Independently of `verify`'s field checks, confirm the note's **path** matches what the
conventions dictate:

- The file lives in a **lifecycle folder**. For a fresh capture the correct folder is
  `knowledge/inbox/` (new captures land in the working tier — `knowledge/CONVENTIONS.md` §3).
- The filename is exactly `slug(H1) + ".md"` (the slug rule — `knowledge/CONVENTIONS.md` §5).

Path placement is half the pass bar. `verify` checks `slug(H1) == filename` and the
folder↔status invariant, so a passing `verify` on a note inside a lifecycle folder
establishes both halves — but the path assertion is stated explicitly here so the done-bar
is self-contained and an evaluator never has to infer it.

---

## 5. Pass / Fail Predicate (fixed, normative)

> **PASS** iff `verify` reports **zero violations** (exit 0) **AND** the note's path matches
> the convention-dictated path (`knowledge/inbox/` for a fresh capture, filename ==
> `slug(H1) + ".md"`).
>
> **FAIL** if `verify` reports ≥1 violation (exit 1), **or** the note is at a path the
> conventions do not dictate (wrong folder, or filename ≠ `slug(H1)`).

This is the machine-checkable form of PRD SC-3 (`00-core-definitions.md` §1.3).

### Worked FAIL example

The agent produces `knowledge/notes/my-capture.md` with the following frontmatter:

```
---
tags: [capture, status/seed]
created: 2026-06-13
---
# My capture
```

Running:

```bash
python3 tools/memory.py verify knowledge/notes/my-capture.md
```

prints:

```
✗ MISSING_TYPE — 'type' field absent or empty
✗ FOLDER_STATUS — status/seed is not legal in notes/ (allowed: developing, stable, open)
```

Exit code 1. The path assertion also fails — `knowledge/inbox/` is the correct lifecycle
folder for a fresh capture, not `knowledge/notes/`. Result: **FAIL** (≥1 violation + wrong
folder).

The two failures are independent: a note can have the right fields but be in the wrong folder,
or be in the right folder but have bad fields. Both must pass.
