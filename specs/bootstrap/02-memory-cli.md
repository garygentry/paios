# 02 — Memory CLI (tools/memory.py)

> Feature: `bootstrap` · Based on PRD v3, tech-spec v2 · Forge implementation spec
>
> This document specifies the **one executable artifact** of bootstrap: a single-file,
> Python 3 standard-library-only CLI at `<repo>/tools/memory.py` with three subcommands —
> `capture`, `recall`, `verify`. It is the minimal "glue" that proves the memory
> conventions work end-to-end (REQ-GLUE-01/02, SC-4) and the machine form of the SC-3
> agent-actionable done bar (`verify`). It **binds to** the data types, constants, the
> `slug()` algorithm, the SC-3 predicate, the `ViolationCode` set, and the exit-code
> taxonomy defined in `00-core-definitions.md` — it does **not** redefine them. Where this
> doc shows those types/constants in code, they are the `00` definitions imported/inlined
> into the single file (the glue is one file with no internal package; see §0.2).

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-GLUE-01 | Minimal runnable capability exercising the memory layer (capture + recall) | 3 (capture), 4 (recall) |
| REQ-GLUE-02 | Runnable on Linux host with near-one-command invocation, no setup | 0.1, 0.3 |
| REQ-NFR-AGENT-01 | `verify` is the unambiguous, parseable agent-actionable predicate | 5 |
| SC-3 | `verify` implements the `00` §1.3 required-field predicate (zero-violation bar) | 5 |
| SC-4 | The CLI runs successfully on the Linux host (capture → recall → verify smoke) | 0.3, Verification |

Cross-cutting binding to `00-core-definitions.md`: data types and constants (§0.2), the
`slug()` algorithm (§1, `00` §4.1), the frontmatter parser contract (§2, tech-spec §5.4),
the SC-3 predicate (§5, `00` §1.3), the `ViolationCode` set (§5, `00` §6.1), the exit-code
taxonomy (§6, `00` §7).

## 0. Module Preamble

### 0.1 Identity, invocation, and constraints (REQ-GLUE-02, tech-spec §3.6/§5)

`tools/memory.py` is a **single file**, **Python 3 standard library only** — no `pip`, no
`requirements.txt`, no venv, no third-party YAML. It is invoked directly:

```
python3 tools/memory.py capture --type capture --title "..." [body...]
python3 tools/memory.py recall  [QUERY] [--tag ...] [--type ...] [--status ...]
python3 tools/memory.py verify  knowledge/inbox/<slug>.md
```

All commands exit `0` on success and non-zero on error per the `00` §7 taxonomy (this doc
§6). Python ≥ 3.8 satisfies every API used; the host has 3.10.12 (tech-spec §9).

### 0.2 Imports and data-type binding

Stdlib imports only. The data types and constants from `00-core-definitions.md` §6 live in
this same single file (the glue has no internal package to import from — tech-spec §6.2);
they are reproduced **verbatim from `00` §6** as the module's type layer. This doc does not
re-derive them — it references `00` as the normative source and shows only the imports plus
the call sites.

```python
#!/usr/bin/env python3
"""tools/memory.py — minimal capture/recall/verify glue for the PAI-OS vault.

Single-file, Python-3-stdlib-only proof that the knowledge/ memory conventions
(see knowledge/CONVENTIONS.md and specs/bootstrap/00-core-definitions.md) work
end-to-end. ``verify`` is the machine form of the SC-3 agent-actionable predicate.

Invoke:
    python3 tools/memory.py capture --type capture --title "A thought" "body text"
    python3 tools/memory.py recall "thought"
    python3 tools/memory.py verify knowledge/inbox/a-thought.md
"""
from __future__ import annotations

import argparse
import datetime
import os
import re
import sys
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path

# --- Data types & constants: see 00-core-definitions.md §6 (reproduced here, the
#     single file having no internal package). NoteType, SensitivityTier, STATUS_TAGS,
#     FOLDER_STATUS, EXEMPT_FOLDERS, RECALL_FOLDERS, ParsedNote, Violation, VerifyResult. ---
```

The names this module binds to (all defined normatively in `00` §6 / §6.1):

| Name | Kind | Source (`00`) | Used by |
|------|------|---------------|---------|
| `NoteType` | `str, Enum` | §6 | `verify` (type-in-enum check) |
| `SensitivityTier` | `str, Enum` | §6 | unused by glue (no `sensitivity:` field yet) |
| `STATUS_TAGS` | `frozenset[str]` | §6 | documented constant, not consumed by glue (`verify` uses `t.startswith("status/")` prefix match) |
| `FOLDER_STATUS` | `dict[str, frozenset[str]]` | §6 | `verify` (folder↔status invariant) |
| `EXEMPT_FOLDERS` | `frozenset[str]` | §6 | `verify` (exempt skip) |
| `RECALL_FOLDERS` | `tuple[str, ...]` | §6 | `recall` (walk set) |
| `ParsedNote` | `@dataclass(frozen=True)` | §6 | parser, `recall`, `verify` |
| `Violation` | `@dataclass(frozen=True)` | §6 | `verify` |
| `VerifyResult` | `@dataclass(frozen=True)` | §6 | `verify` |
| `ViolationCode`s | string constants | §6.1 | `verify` |

The nine `ViolationCode` strings are used as plain string literals on the `Violation.code`
field (the `00` §6.1 table is the authority): `PARSE_ERROR`, `MISSING_TYPE`, `BAD_TYPE`,
`MISSING_TAGS`, `NO_STATUS_TAG`, `MISSING_CREATED`, `NO_H1`, `SLUG_MISMATCH`,
`FOLDER_STATUS`.

### 0.3 Vault root resolution (script-relative, REQ-GLUE-02)

The vault root defaults to a path **relative to the script file**, so the CLI works
regardless of the caller's current working directory (`python3 tools/memory.py …` from the
repo root, or an absolute path from anywhere). The script lives at `<repo>/tools/memory.py`;
the default vault is `<repo>/knowledge` (per `01-architecture-layout.md` §1).

An **optional** environment override, `AI_OS_REPO_ROOT`, redirects the repo root (and thus
the vault) elsewhere. The override is what lets the test suite point the CLI at a throwaway
temp vault (`06-testing-strategy.md` §2.2) without touching the real `knowledge/` tree, and
lets an advanced user run the glue against an alternate vault. It is **optional** — unset, the
script-relative default applies, so REQ-GLUE-02's "no setup, one command" property holds
unchanged. The root is resolved through `vault_root()` / `inbox_dir()` (functions, not frozen
module constants) so the override is honored consistently by every subcommand, including
`capture`.

```python
SCRIPT_DIR: Path = Path(__file__).resolve().parent     # <repo>/tools


def repo_root() -> Path:
    """Return the repo root: ``$AI_OS_REPO_ROOT`` if set, else script-relative.

    Defaults to the parent of ``tools/`` (``<repo>``) so the CLI is
    invocation-directory independent (REQ-GLUE-02). The optional
    ``AI_OS_REPO_ROOT`` environment variable overrides it (used by the test
    suite to target a temp vault, 06-testing-strategy.md §2.2).

    Returns:
        Absolute ``Path`` to the repo root.
    """
    override = os.environ.get("AI_OS_REPO_ROOT")
    return Path(override).resolve() if override else SCRIPT_DIR.parent


def vault_root() -> Path:
    """Return the absolute path to the knowledge vault root (``<root>/knowledge``).

    Resolved through ``repo_root()`` so the optional ``AI_OS_REPO_ROOT`` override
    is honored. Unset, this is ``<repo>/knowledge``.

    Returns:
        Absolute ``Path`` to the vault root.
    """
    return repo_root() / "knowledge"


def inbox_dir() -> Path:
    """Return the capture target folder ``<vault>/inbox`` (working tier, status/seed)."""
    return vault_root() / "inbox"
```

Every subcommand resolves paths through these functions (never a cached module-level
`VAULT_ROOT`/`INBOX_DIR` constant), so a test that sets `AI_OS_REPO_ROOT` in `setUp` redirects
`capture`, `recall`, and `verify` alike.

The smoke run for **SC-4** (documented in `tools/` usage and `06-testing-strategy.md`):
`capture` a note → `recall` it → `verify` it, all exiting `0` on the Linux host.

## 1. `slug()` (REQ-MEM-02, SC-3 — implements `00` §4.1 exactly)

`slug()` is the single normative identity function (`00` §4.1). It is implemented **once**
here and used by both `capture` (to derive the output filename from `--title`) and `verify`
(to check `slug(H1) == filename`). Algorithm, verbatim from `00` §4.1: (1) lowercase;
(2) replace every run of non-alphanumeric characters with a single `-`; (3) strip
leading/trailing `-`.

```python
_NON_ALNUM_RUN = re.compile(r"[^a-z0-9]+")


def slug(title: str) -> str:
    """Convert a note title to its filename slug (00-core-definitions.md §4.1).

    Algorithm (normative, 00 §4.1):
        1. Lowercase the title.
        2. Replace every run of non-alphanumeric characters with a single "-".
        3. Strip leading and trailing "-".

    The same function derives the filename from ``--title`` in ``capture`` and
    checks ``slug(H1) == filename`` in ``verify``, so identity is computed one way.

    Args:
        title: The note's human title (an H1 heading or a ``--title`` argument).

    Returns:
        The slug string (no extension). Lowercase ASCII alphanumerics separated by
        single hyphens, with no leading/trailing hyphen. May be empty only if the
        title contains no alphanumeric characters (the caller treats an empty slug
        as a usage error in ``capture``; see §3).
    """
    lowered = title.lower()
    hyphenated = _NON_ALNUM_RUN.sub("-", lowered)
    return hyphenated.strip("-")
```

**Normative test vectors** (from `00` §4.1; reused as fixtures in `06-testing-strategy.md`):

| H1 title (input) | `slug()` output | filename |
|------------------|-----------------|----------|
| `Memory tiers` | `memory-tiers` | `memory-tiers.md` |
| `RAG vs. GraphRAG` | `rag-vs-graphrag` | `rag-vs-graphrag.md` |
| `What is an AI OS?` | `what-is-an-ai-os` | `what-is-an-ai-os.md` |
| `  Leading/trailing  ` | `leading-trailing` | `leading-trailing.md` |

## 2. Frontmatter parser (internal — tech-spec §5.4)

A minimal, hand-rolled reader for the flat frontmatter schema (`00` §2.1). **No PyYAML.**
It detects a leading `---\n`, reads lines to the next `---`, parses `key: value`, recognizes
`tags: [a, b]` as a list, and strips surrounding quotes from scalar values. The result is a
`ParsedNote` (`00` §6). On any structural failure (missing closing fence) it returns a
`ParsedNote` with `parse_error` set (and empty frontmatter) — a non-`None` `parse_error` is
itself a `verify` violation (`PARSE_ERROR`) and a `recall` skip reason (`00` §6/§7).

Scope of "parse failure": only a **malformed block** (opening `---` with no closing `---`)
sets `parse_error`. A file with **no leading `---`** is *not* an error here — it returns an
empty `frontmatter` with the whole file as `body` (the missing-frontmatter case becomes a
`PARSE_ERROR` in `verify` via predicate #1, and a no-frontmatter note in `recall`). This
keeps the parser total and pushes the "is frontmatter required?" decision into `verify`.

An **empty or whitespace-only file** (no frontmatter fence found) follows the same path:
`parse_note` returns empty frontmatter + empty body with `parse_error=None`, then `verify`
yields `PARSE_ERROR` (no frontmatter block) and `NO_H1` (no H1 heading). This is the expected
behavior for stub files an agent may write before populating content.

```python
def parse_note(path: Path) -> ParsedNote:
    """Parse one Markdown note's frontmatter and body (tech-spec §5.4).

    Recognizes the flat PAI-OS frontmatter schema (00 §2.1) without any YAML
    dependency: a leading ``---\\n`` fence, ``key: value`` scalar lines, and
    ``tags: [a, b]`` list lines. Surrounding single/double quotes are stripped
    from scalar values. Keys with empty values map to the empty string.

    Behavior:
        * No leading ``---`` fence  -> empty ``frontmatter``; ``body`` is the
          whole file; ``parse_error`` is ``None`` (the "missing frontmatter"
          case is decided by ``verify`` predicate #1, not here).
        * Leading fence with no closing ``---`` -> ``parse_error`` set
          ("unterminated frontmatter block"); ``frontmatter`` empty.
        * Well-formed block -> parsed ``frontmatter`` dict and the ``body`` after
          the closing fence.

    Args:
        path: Path to the Markdown file to read.

    Returns:
        A ``ParsedNote`` (00 §6). ``path`` is stringified from ``path``; ``tags``
        is exposed as ``list[str]`` via the dataclass property.

    Raises:
        OSError: If the file cannot be read (propagated to the caller; ``verify``
            and ``recall`` treat an unreadable path as their own error/skip).
    """
    text = path.read_text(encoding="utf-8")
    spath = str(path)

    if not text.startswith("---\n"):
        # No frontmatter block at all: total parse, whole file is body.
        return ParsedNote(path=spath, frontmatter={}, body=text, parse_error=None)

    lines = text.split("\n")
    # lines[0] == "---"; find the closing fence.
    closing_index: int | None = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            closing_index = i
            break

    if closing_index is None:
        return ParsedNote(
            path=spath,
            frontmatter={},
            body="",
            parse_error="unterminated frontmatter block (no closing '---')",
        )

    fm_lines = lines[1:closing_index]
    body = "\n".join(lines[closing_index + 1 :])
    frontmatter = _parse_frontmatter_lines(fm_lines)
    return ParsedNote(path=spath, frontmatter=frontmatter, body=body, parse_error=None)


def _parse_frontmatter_lines(fm_lines: list[str]) -> dict[str, object]:
    """Parse the lines between the frontmatter fences into a key->value map.

    Recognizes ``key: value`` scalars and ``key: [a, b, c]`` lists (used for
    ``tags``). Blank lines and comment lines (starting with ``#``) are skipped.
    Lines without a ``:`` separator are ignored (tolerant of stray content).

    Args:
        fm_lines: The raw lines strictly between the opening and closing ``---``.

    Returns:
        Mapping of key to value. Scalar values are ``str``; bracketed list values
        are ``list[str]``. Quotes are stripped from scalars and list elements.
    """
    out: dict[str, object] = {}
    for raw in fm_lines:
        line = raw.rstrip()
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if ":" not in line:
            continue
        key, _, value = line.partition(":")
        key = key.strip()
        value = value.strip()
        if value.startswith("[") and value.endswith("]"):
            out[key] = _parse_list_value(value)
        else:
            out[key] = _strip_quotes(value)
    return out


def _parse_list_value(value: str) -> list[str]:
    """Parse a ``[a, b, c]`` inline list into a list of de-quoted strings.

    Args:
        value: A string of the form ``"[a, b, c]"`` (brackets included). An empty
            ``"[]"`` yields an empty list.

    Returns:
        List of element strings with surrounding quotes and whitespace removed.
        Empty elements (e.g. trailing comma) are dropped.
    """
    inner = value[1:-1].strip()
    if not inner:
        return []
    return [_strip_quotes(part.strip()) for part in inner.split(",") if part.strip()]


def _strip_quotes(value: str) -> str:
    """Strip a single pair of matching surrounding quotes from a scalar.

    Args:
        value: A scalar string that may be wrapped in matching ``'`` or ``"``.

    Returns:
        The unquoted string (only one matching outer pair is removed); unchanged
        if there is no matching surrounding quote pair.
    """
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value
```

A note on `body` and the H1: `verify` and `recall` extract the H1 from `ParsedNote.body`
with the helper below (the first `# ` heading line).

```python
_H1_RE = re.compile(r"^#\s+(.+?)\s*$", re.MULTILINE)


def extract_h1(body: str) -> str | None:
    """Return the text of the first H1 heading in ``body``, or ``None``.

    An H1 is a line beginning with ``#`` followed by at least one space and the
    title text (ATX style). Only the first match is returned.

    Args:
        body: The Markdown body (frontmatter already stripped by ``parse_note``).

    Returns:
        The heading text (trimmed), or ``None`` if no H1 heading is present.
    """
    match = _H1_RE.search(body)
    return match.group(1).strip() if match else None
```

## 3. `capture` (REQ-GLUE-01 — tech-spec §5.1)

Captures a thought/source into the vault in canonical form and writes it to
`knowledge/inbox/<slug>.md`. The written note is **guaranteed to pass `verify`**: `capture`
builds the required core (`type`, `created`, `tags` including an auto-added `status/seed`)
and writes `--title` as the H1 whose slug equals the filename.

```
capture --type {source|concept|question|capture} --title TITLE
        [--tags T[,T...]] [--source "[[..]]"] [--up "[[..]]"]
        [BODY ...]            # positional body words; or --stdin to read body from stdin
```

Frontmatter construction rules (tech-spec §5.1, `00` §2.1):
- `type:` = the `--type` value (already constrained to the `NoteType` enum by argparse
  `choices`).
- `created:` = today, `datetime.date.today().isoformat()` → `YYYY-MM-DD`.
- `tags:` = the user-supplied `--tags` (split on `,`) **plus** the type tag (equal to
  `--type`) **plus** `status/seed` (the working-tier status, since capture always lands in
  `inbox/`). Duplicates are de-duplicated, order preserved, `status/seed` guaranteed present.
- **No `title:` frontmatter field** — the title is the H1 only (the anti-duplication rule of
  `00` §2.1/§4).
- `up:` / `source:` written as `"[[..]]"` lines only when the corresponding flag is given.

```python
def cmd_capture(args: argparse.Namespace) -> int:
    """Write a new canonical note into ``knowledge/inbox/`` (tech-spec §5.1).

    Builds the required frontmatter core (``type``, ``created`` = today, ``tags``
    = given tags + the type tag + ``status/seed``) with NO ``title:`` field,
    writes ``--title`` as the note's H1 heading, and writes the file to
    ``knowledge/inbox/<slug(--title)>.md``. Prints the written path on success.
    The result is guaranteed to satisfy ``verify`` (the SC-3 predicate).

    Body source: positional ``BODY`` words joined with spaces, or stdin when
    ``--stdin`` is passed. Body is optional (a title-only seed is valid).

    Args:
        args: Parsed argparse namespace with fields ``type`` (str, enum-checked),
            ``title`` (str), ``tags`` (str | None, comma-separated), ``source``
            (str | None), ``up`` (str | None), ``body`` (list[str]),
            ``stdin`` (bool).

    Returns:
        Process exit code: ``0`` on success; ``1`` on a domain error (empty slug
        from the title, or the target path already exists — no overwrite).

    Raises:
        OSError: If writing the file fails for an I/O reason other than collision
            (propagates; surfaced to the user as a traceback / nonzero exit).
    """
    file_slug = slug(args.title)
    if not file_slug:
        print(
            f"error: --title {args.title!r} produces an empty slug "
            "(needs at least one alphanumeric character)",
            file=sys.stderr,
        )
        return 1

    inbox = inbox_dir()
    target = inbox / f"{file_slug}.md"
    if target.exists():
        # No-overwrite rule (00 §4.2): refuse and print the colliding path.
        print(f"error: refusing to overwrite existing note: {target}", file=sys.stderr)
        return 1

    body = _read_body(args)
    content = _render_note(
        title=args.title,
        note_type=args.type,
        tags=_build_tags(args.type, args.tags),
        created=datetime.date.today().isoformat(),
        up=args.up,
        source=args.source,
        body=body,
    )

    inbox.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    print(str(target))
    return 0


def _read_body(args: argparse.Namespace) -> str:
    """Return the note body from ``--stdin`` or positional ``BODY`` words.

    Args:
        args: Namespace with ``stdin`` (bool) and ``body`` (list[str]).

    Returns:
        The body text. Empty string when neither stdin nor positional body is
        provided (a title-only note is permitted).
    """
    if args.stdin:
        return sys.stdin.read().strip()
    return " ".join(args.body).strip()


def _build_tags(note_type: str, tags_arg: str | None) -> list[str]:
    """Assemble the final ``tags`` list for a captured note.

    Combines the user-supplied ``--tags`` with the type tag (== ``note_type``)
    and the mandatory working-tier status tag ``status/seed`` (capture always
    lands in ``inbox/``). De-duplicates while preserving first-seen order and
    guarantees ``status/seed`` is present.

    Args:
        note_type: The ``--type`` value (also used as the type tag).
        tags_arg: Comma-separated ``--tags`` string, or ``None``.

    Returns:
        Ordered, de-duplicated list of tag strings including the type tag and
        ``status/seed``.
    """
    seen: dict[str, None] = {}
    user_tags = [t.strip() for t in (tags_arg or "").split(",") if t.strip()]
    for tag in (note_type, *user_tags, "status/seed"):
        seen.setdefault(tag, None)
    return list(seen)


def _render_note(
    *,
    title: str,
    note_type: str,
    tags: list[str],
    created: str,
    up: str | None,
    source: str | None,
    body: str,
) -> str:
    """Render the full Markdown note text (frontmatter + H1 + body).

    Produces frontmatter with the required core (``type``, ``tags``, ``created``)
    and optional ``up`` / ``source`` links, then the H1 (== ``title``) and body.
    No ``title:`` frontmatter field is emitted (00 §2.1 anti-duplication rule).

    Args:
        title: The note title; written as the H1 heading.
        note_type: The ``type`` field value.
        tags: The final tag list (already includes the type tag and ``status/seed``).
        created: ISO ``YYYY-MM-DD`` creation date.
        up: Optional parent-MOC wikilink (already in ``"[[..]]"`` form), or ``None``.
        source: Optional provenance wikilink (already in ``"[[..]]"`` form), or ``None``.
        body: The note body text (may be empty).

    Returns:
        The complete file contents as a single string, ending with a trailing newline.
    """
    tag_list = ", ".join(tags)
    lines = ["---", f"type: {note_type}", f"tags: [{tag_list}]", f"created: {created}"]
    if up:
        lines.append(f'up: "{up}"')
    if source:
        lines.append(f'source: "{source}"')
    lines.append("---")
    lines.append("")
    lines.append(f"# {title}")
    if body:
        lines.append("")
        lines.append(body)
    return "\n".join(lines) + "\n"
```

**Worked example.** `python3 tools/memory.py capture --type capture --title "A passing
thought" --tags theme/memory "remember to write the spec"` writes
`knowledge/inbox/a-passing-thought.md`:

```markdown
---
type: capture
tags: [capture, theme/memory, status/seed]
created: 2026-06-11
---

# A passing thought

remember to write the spec
```

…and prints `…/knowledge/inbox/a-passing-thought.md`. Running `verify` on it yields all
`✓` and exit `0`.

## 4. `recall` (REQ-GLUE-01 — tech-spec §5.2)

Searches the vault and prints matching notes. Walks `RECALL_FOLDERS` (`inbox`, `notes`,
`archive`, `sources`, `maps` — `00` §6), parses each note's frontmatter, applies the
structured filters, then matches the free-text `QUERY` as a **case-insensitive substring**
over the note's **title + tags + body**.

```
recall [QUERY] [--tag TAG] [--type TYPE] [--status STATUS]
```

- `QUERY` (positional, optional): case-insensitive substring; matched against H1 title, each
  tag, and the body. Absent QUERY → no text filter (structured filters still apply). `recall`
  with neither QUERY nor any filter lists every parseable note in `RECALL_FOLDERS` (full dump);
  an empty or absent lifecycle folder contributes no hits and is not an error.
- `--tag TAG`: keep only notes whose `tags` contains `TAG` exactly.
- `--type TYPE`: keep only notes whose `type` equals `TYPE`.
- `--status STATUS`: keep only notes carrying that `status/*` tag (accepts either
  `status/seed` or bare `seed` — normalized to the `status/` prefix).
- Output: one line per hit, `path  [type, status]` (the note's relative path, its `type`,
  and its first `status/*` tag). No matches → print `no matches` to **stderr**, exit `0`.
- An **unparseable** note (`parse_error` set, or an `OSError` reading it) is **skipped** with
  a stderr warning; it does **not** abort the run (`00` §7).
- **Exempt-folder asymmetry:** `recall` walks `sources/` and `maps/` and parses their files for
  body-substring matching; a malformed frontmatter note in those folders is *skipped with a
  warning*. `verify`, by contrast, never inspects exempt-folder frontmatter — the exemption is a
  `verify`-only contract, not a `recall` filter (deliberate design).

```python
def cmd_recall(args: argparse.Namespace) -> int:
    """Search the vault and print matching notes (tech-spec §5.2).

    Walks ``RECALL_FOLDERS`` under the vault root, parses each note, applies the
    ``--tag`` / ``--type`` / ``--status`` structured filters, and then matches the
    optional positional ``QUERY`` as a case-insensitive substring over the note's
    title, tags, and body. Prints one ``path  [type, status]`` line per hit.

    Unparseable or unreadable notes are skipped with a stderr warning and never
    abort the run. With no matches, prints ``no matches`` to stderr and exits 0.

    Args:
        args: Namespace with ``query`` (str | None), ``tag`` (str | None),
            ``type`` (str | None), ``status`` (str | None).

    Returns:
        Process exit code ``0`` (recall always "ran"; absence of matches is not
        an error per 00 §7).
    """
    query = (args.query or "").lower()
    status_filter = _normalize_status(args.status) if args.status else None
    hits = 0

    for note in _iter_recall_notes():
        if note.parse_error is not None:
            print(f"warning: skipping unparseable note: {note.path} "
                  f"({note.parse_error})", file=sys.stderr)
            continue
        if not _passes_filters(note, args.tag, args.type, status_filter):
            continue
        if query and not _matches_query(note, query):
            continue
        print(f"{_display_path(note.path)}  [{note.note_type or '?'}, "
              f"{_first_status(note) or '?'}]")
        hits += 1

    if hits == 0:
        print("no matches", file=sys.stderr)
    return 0


def _iter_recall_notes() -> "list[ParsedNote]":
    """Parse every ``*.md`` under the RECALL_FOLDERS, recursively.

    Notes that raise ``OSError`` on read are surfaced as a ``ParsedNote`` whose
    ``parse_error`` records the read failure, so the caller skip-with-warning
    path handles them uniformly.

    Returns:
        List of ``ParsedNote`` for every Markdown file found (parse errors
        included; the caller filters them out with a warning).
    """
    results: list[ParsedNote] = []
    root = vault_root()
    for folder in RECALL_FOLDERS:
        base = root / folder
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*.md")):
            try:
                results.append(parse_note(path))
            except OSError as exc:
                results.append(
                    ParsedNote(path=str(path), parse_error=f"unreadable: {exc}")
                )
    return results


def _passes_filters(
    note: ParsedNote,
    tag: str | None,
    note_type: str | None,
    status_filter: str | None,
) -> bool:
    """Return True if ``note`` satisfies all active structured filters.

    Args:
        note: The parsed note.
        tag: Exact tag that must be present, or ``None`` to skip the filter.
        note_type: Exact ``type`` that must match, or ``None`` to skip.
        status_filter: A normalized ``status/*`` tag that must be present, or
            ``None`` to skip.

    Returns:
        True if every supplied filter matches; False otherwise.
    """
    if tag is not None and tag not in note.tags:
        return False
    if note_type is not None and note.note_type != note_type:
        return False
    if status_filter is not None and status_filter not in note.tags:
        return False
    return True


def _matches_query(note: ParsedNote, query_lower: str) -> bool:
    """Return True if ``query_lower`` is a substring of title, any tag, or body.

    Args:
        note: The parsed note.
        query_lower: The already-lowercased query substring.

    Returns:
        True on a case-insensitive substring hit in the H1 title, any tag, or the
        body; False otherwise.
    """
    h1 = extract_h1(note.body) or ""
    haystack = "\n".join([h1, " ".join(note.tags), note.body]).lower()
    return query_lower in haystack


def _normalize_status(value: str) -> str:
    """Normalize a ``--status`` argument to the ``status/<name>`` form.

    Accepts either ``status/seed`` or bare ``seed`` and returns the prefixed form.

    Args:
        value: The raw ``--status`` argument.

    Returns:
        The ``status/<name>`` string.
    """
    return value if value.startswith("status/") else f"status/{value}"


def _first_status(note: ParsedNote) -> str | None:
    """Return the note's first ``status/*`` tag, or ``None`` if it has none.

    Args:
        note: The parsed note.

    Returns:
        The first tag beginning with ``status/``, or ``None``.
    """
    return next((t for t in note.tags if t.startswith("status/")), None)


def _display_path(abs_path: str) -> str:
    """Render a note path relative to the repo root when possible.

    Args:
        abs_path: The note's path as stored on the ``ParsedNote``.

    Returns:
        A repo-relative path string when ``abs_path`` is under the repo root;
        otherwise ``abs_path`` unchanged.
    """
    try:
        return str(Path(abs_path).resolve().relative_to(repo_root()))
    except ValueError:
        return abs_path
```

## 5. `verify` (SC-3, REQ-NFR-AGENT-01 — tech-spec §5.3, `00` §1.3)

`verify NOTE_PATH` is the **machine form of the SC-3 predicate** (`00` §1.3). It is the
single authority `meta/sc3-check.md` invokes (specified in `06-testing-strategy.md`):
"a fresh agent given only `AGENTS.md` + a sample source writes a note → run `verify` → assert
zero violations and a matching path."

Procedure:
1. If the note is under an **exempt folder** (its top-level folder under `knowledge/` is in
   `EXEMPT_FOLDERS` = `{sources, maps}`), print `exempt` and exit `0`. No checks run
   (`00` §1.1, §4.3).
2. Otherwise run the seven checks of `00` §1.3 (#1–#7), emitting one `✓`/`✗` line per check;
   each `✗` carries the matching `ViolationCode` (`00` §6.1). Exit `1` if any violation,
   else `0` (**SC-3 PASS**). All violations are enumerated (no short-circuit) so the operator
   sees the full set in one run (`00` §7).

Check ↔ predicate ↔ `ViolationCode` mapping (`00` §1.3 / §6.1):

| # | Check (`00` §1.3) | `ViolationCode` on failure |
|---|-------------------|----------------------------|
| 1 | Frontmatter block present and parseable | `PARSE_ERROR` |
| 2 | `type` present/non-empty **and** ∈ `NoteType` | `MISSING_TYPE` / `BAD_TYPE` |
| 3 | `tags` present and non-empty | `MISSING_TAGS` |
| 4 | `tags` contains ≥1 `status/*` | `NO_STATUS_TAG` |
| 5 | `created` present/non-empty | `MISSING_CREATED` |
| 6 | H1 present **and** `slug(H1) == filename` | `NO_H1` / `SLUG_MISMATCH` |
| 7 | folder admits the note's `status/*` (`FOLDER_STATUS`) | `FOLDER_STATUS` |

```python
def cmd_verify(args: argparse.Namespace) -> int:
    """Validate one note against the convention contract (SC-3, 00 §1.3).

    Exempt-folder notes (under ``sources/`` or ``maps/``) print ``exempt`` and
    exit 0. Otherwise runs the seven §1.3 checks, prints a ``✓``/``✗`` line per
    check (each ``✗`` tagged with its ViolationCode), and exits 1 if any
    violation was found, 0 if clean (SC-3 PASS).

    Args:
        args: Namespace with ``note_path`` (str): the path to the note to verify.

    Returns:
        Process exit code: ``0`` if exempt or zero violations; ``1`` if ≥1
        violation.
    """
    path = Path(args.note_path)
    result = verify_note(path)

    if result.exempt:
        print(f"exempt  {args.note_path}")
        return 0

    # Emit a line per §1.3 check in fixed order; violations carry their code.
    by_code = {v.code: v for v in result.violations}
    for code, label in _VERIFY_CHECK_ORDER:
        if code in by_code:
            print(f"✗ {label}  [{code}] {by_code[code].message}")
        else:
            print(f"✓ {label}")

    if result.violations:
        return 1
    return 0


# Fixed display order: (code, human label) per §1.3 check. Note checks #2 and #6
# each have two possible codes; only the one that fired is keyed in ``by_code``.
_VERIFY_CHECK_ORDER: tuple[tuple[str, str], ...] = (
    ("PARSE_ERROR", "frontmatter parses"),
    ("MISSING_TYPE", "type present"),
    ("BAD_TYPE", "type in enum"),
    ("MISSING_TAGS", "tags present"),
    ("NO_STATUS_TAG", "status/* tag present"),
    ("MISSING_CREATED", "created present"),
    ("NO_H1", "H1 title present"),
    ("SLUG_MISMATCH", "slug(H1) == filename"),
    ("FOLDER_STATUS", "folder ↔ status valid"),
)


def verify_note(path: Path) -> VerifyResult:
    """Run the SC-3 convention checks on one note (00 §1.3, pure function).

    This is the testable core of ``cmd_verify`` (06-testing-strategy.md asserts on
    the returned ``violations`` codes). It performs no I/O beyond parsing the note
    and computes exemption from the note's containing folder.

    Args:
        path: Path to the note. Its containing folder name (relative to the vault)
            determines exemption (``EXEMPT_FOLDERS``) and the ``FOLDER_STATUS``
            invariant.

    Returns:
        A ``VerifyResult`` (00 §6): ``exempt`` True for sources/maps notes
        (empty ``violations``); otherwise ``violations`` lists every failed check
        with its ViolationCode. ``result.passed`` is True iff exempt or zero
        violations.
    """
    folder = _lifecycle_folder(path)
    if folder in EXEMPT_FOLDERS:
        return VerifyResult(path=str(path), exempt=True, violations=[])

    violations: list[Violation] = []

    # --- Check #1: frontmatter parses (predicate #1) ---
    try:
        note = parse_note(path)
    except OSError as exc:
        return VerifyResult(
            path=str(path),
            exempt=False,
            violations=[Violation("PARSE_ERROR", f"cannot read note: {exc}")],
        )
    if note.parse_error is not None:
        violations.append(Violation("PARSE_ERROR", note.parse_error))
    elif not note.frontmatter:
        violations.append(
            Violation("PARSE_ERROR", "no frontmatter block found")
        )

    # If frontmatter is unusable, remaining field checks can't run meaningfully;
    # still check the H1/slug (independent of frontmatter) below.
    fm_ok = not any(v.code == "PARSE_ERROR" for v in violations)

    # --- Check #2: type present + in enum (predicate #2) ---
    if fm_ok:
        note_type = note.note_type
        if not note_type:
            violations.append(Violation("MISSING_TYPE", "`type` is absent or empty"))
        elif note_type not in NoteType._value2member_map_:
            violations.append(
                Violation("BAD_TYPE", f"`type: {note_type}` is not a valid NoteType")
            )

        # --- Check #3: tags present/non-empty (predicate #3) ---
        if not note.tags:
            violations.append(Violation("MISSING_TAGS", "`tags` is absent or empty"))
        else:
            # --- Check #4: ≥1 status/* tag (predicate #4) ---
            status_tags = [t for t in note.tags if t.startswith("status/")]
            if not status_tags:
                violations.append(
                    Violation("NO_STATUS_TAG", "no `status/*` tag present")
                )
            else:
                # --- Check #7: folder ↔ status invariant (predicate #7) ---
                allowed = FOLDER_STATUS.get(folder, frozenset())
                illegal = [t for t in status_tags if t not in allowed]
                if illegal:
                    violations.append(
                        Violation(
                            "FOLDER_STATUS",
                            f"status {illegal} not allowed in folder '{folder}' "
                            f"(allowed: {sorted(allowed)})",
                        )
                    )

        # --- Check #5: created present/non-empty (predicate #5) ---
        created = note.frontmatter.get("created")
        if not (isinstance(created, str) and created.strip()):
            violations.append(
                Violation("MISSING_CREATED", "`created` is absent or empty")
            )

    # --- Check #6: H1 present + slug(H1) == filename (predicate #6) ---
    # Parsed body is available even when frontmatter failed (parser is total).
    body = note.body if fm_ok or note.body else _safe_body(path)
    h1 = extract_h1(body)
    if h1 is None:
        violations.append(Violation("NO_H1", "no H1 (`# Title`) heading found"))
    else:
        expected = path.stem  # filename without ".md"
        if slug(h1) != expected:
            violations.append(
                Violation(
                    "SLUG_MISMATCH",
                    f"slug(H1)='{slug(h1)}' != filename '{expected}'",
                )
            )

    return VerifyResult(path=str(path), exempt=False, violations=violations)


def _lifecycle_folder(path: Path) -> str:
    """Return the note's vault-relative top-level folder name.

    Used to decide exemption (``EXEMPT_FOLDERS``) and the ``FOLDER_STATUS``
    invariant. The folder is the path component immediately under ``knowledge/``
    (e.g. ``inbox``, ``notes``, ``archive``, ``sources``, ``maps``). When the path
    is not under the vault root, the immediate parent directory name is used as a
    best effort (so a note passed by relative path still resolves its folder).

    ``verify`` is contractually defined for notes inside ``knowledge/``; for paths
    outside ``vault_root()``, folder classification is best-effort by parent-directory
    name. The SC-3 procedure (``06-testing-strategy.md`` §3 step 4) requires the note
    to be placed in a lifecycle folder, closing this gap for agent-produced captures.

    Args:
        path: The note path (absolute or relative).

    Returns:
        The folder name string (e.g. ``"inbox"``).
    """
    resolved = path.resolve()
    try:
        rel = resolved.relative_to(vault_root())
        return rel.parts[0] if rel.parts else ""
    except ValueError:
        return path.parent.name


def _safe_body(path: Path) -> str:
    """Read the file body defensively for the H1 check when parsing failed.

    Args:
        path: The note path.

    Returns:
        The whole file text, or an empty string if it cannot be read.
    """
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return ""
```

**Example output** (a conformant inbox note) — every line a `✓`, exit `0`:

```
✓ frontmatter parses
✓ type present
✓ type in enum
✓ tags present
✓ status/* tag present
✓ created present
✓ H1 title present
✓ slug(H1) == filename
✓ folder ↔ status valid
```

**Example output** (an inbox note tagged `status/stable` with a mismatched H1) — exit `1`:

```
✓ frontmatter parses
✓ type present
✓ type in enum
✓ tags present
✓ status/* tag present
✓ created present
✓ H1 title present
✗ slug(H1) == filename  [SLUG_MISMATCH] slug(H1)='other-title' != filename 'my-note'
✗ folder ↔ status valid  [FOLDER_STATUS] status ['status/stable'] not allowed in folder 'inbox' (allowed: ['status/seed'])
```

## 6. Error handling & exit codes (`00` §7)

Restating `00` §7 as it applies to each subcommand. Exit codes are uniform so the SC-4
smoke run and any later CI can assert on them.

| Exit | Meaning | Subcommands |
|------|---------|-------------|
| `0` | Success. `verify`: zero violations or `exempt`. `recall`: ran (even with no matches). `capture`: note written. | all |
| `1` | Domain error. `capture`: empty-slug title / refused overwrite. `verify`: ≥1 violation. | `capture`, `verify` |
| `2` | Usage/argument error — emitted by `argparse` to stderr (bad/missing flag, bad `--type` choice). | all (argparse) |

Per-subcommand behavior (normative):

- **`capture`** — empty slug from `--title` → message on stderr, exit `1`. Target
  `knowledge/inbox/<slug>.md` already exists → refuse (no overwrite), print the colliding
  path to stderr, exit `1` (`00` §4.2). Otherwise write, print path to stdout, exit `0`.
- **`recall`** — always exits `0` (recall "ran"). No matches → `no matches` on stderr.
  An unparseable/unreadable note is **skipped** with a stderr warning; the run continues.
- **`verify`** — any violation → enumerate **all** violations (one `✗` line each) on stdout,
  exit `1`. A `PARSE_ERROR` (missing/malformed frontmatter) is itself a violation. Exempt
  note → print `exempt`, exit `0`. Clean → all `✓`, exit `0` (**SC-3 PASS**).
- **Argparse** — unknown subcommand, missing required flag, or a `--type` outside the
  `choices` set → argparse prints usage to stderr and exits `2` (Python's argparse default).

## 7. Argparse wiring & entry point

A top-level parser with one subparser per command. `--type` uses `choices` bound to the
`NoteType` values so an invalid type is an argparse (exit-2) error, not a `verify`-class
error. The dispatch returns the subcommand's exit code to `sys.exit`.

```python
def build_parser() -> argparse.ArgumentParser:
    """Build the top-level argparse parser with capture/recall/verify subparsers.

    Returns:
        The configured ``ArgumentParser``. Each subparser sets a ``func`` default
        pointing at its handler (``cmd_capture`` / ``cmd_recall`` / ``cmd_verify``).
    """
    parser = argparse.ArgumentParser(
        prog="memory.py",
        description="Minimal capture/recall/verify glue for the PAI-OS vault.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # --- capture ---
    p_cap = sub.add_parser("capture", help="write a canonical note into knowledge/inbox/")
    p_cap.add_argument(
        "--type",
        required=True,
        choices=[t.value for t in NoteType],  # source|concept|question|capture
        help="note archetype (NoteType enum)",
    )
    p_cap.add_argument("--title", required=True, help="note title (becomes the H1 + slug)")
    p_cap.add_argument("--tags", help="comma-separated extra tags (e.g. theme/memory)")
    p_cap.add_argument("--source", help='provenance wikilink, e.g. "[[aois-deep-research-gpt]]"')
    p_cap.add_argument("--up", help='parent-MOC wikilink, e.g. "[[Some MOC]]"')
    p_cap.add_argument("--stdin", action="store_true", help="read body from stdin")
    p_cap.add_argument("body", nargs="*", help="positional body text (joined with spaces)")
    p_cap.set_defaults(func=cmd_capture)

    # --- recall ---
    p_rec = sub.add_parser("recall", help="search the vault and list matching notes")
    p_rec.add_argument("query", nargs="?", help="case-insensitive substring over title+tags+body")
    p_rec.add_argument("--tag", help="require this exact tag")
    p_rec.add_argument("--type", help="require this exact type")
    p_rec.add_argument("--status", help="require this status (e.g. status/seed or seed)")
    p_rec.set_defaults(func=cmd_recall)

    # --- verify ---
    p_ver = sub.add_parser("verify", help="check a note against the convention (SC-3)")
    p_ver.add_argument("note_path", help="path to the note to verify")
    p_ver.set_defaults(func=cmd_verify)

    return parser


def main(argv: list[str] | None = None) -> int:
    """Parse arguments and dispatch to the selected subcommand.

    Args:
        argv: Argument vector excluding the program name; defaults to ``sys.argv[1:]``.

    Returns:
        The subcommand's process exit code (0/1; argparse exits 2 directly on
        usage errors before this returns).
    """
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
```

## Dependencies

- **`00-core-definitions.md`** — the **only** spec dependency. This module binds to its
  data types (`NoteType`, `SensitivityTier`, `ParsedNote`, `Violation`, `VerifyResult`),
  constants (`FOLDER_STATUS`, `EXEMPT_FOLDERS`, `RECALL_FOLDERS`; `STATUS_TAGS` is declared
  here but not consumed — `verify` uses `t.startswith("status/")` prefix matching rather
  than set membership), the `slug()` algorithm (§4.1), the SC-3 predicate (§1.3), the
  `ViolationCode` set (§6.1), and the exit-code taxonomy (§7). It does **not** redefine any.
- **Runtime:** CPython 3 standard library only — `argparse`, `pathlib`, `re`, `datetime`,
  `sys`, `os`, `dataclasses`, `enum`. **No third-party packages** (no PyYAML), no
  `requirements.txt`, no venv. Python ≥ 3.8 (host: 3.10.12).
- **Layout dependency:** `01-architecture-layout.md` fixes the script path
  (`<repo>/tools/memory.py`) and vault root (`<repo>/knowledge`) this module resolves
  against (§0.3). No code dependency — only the stable paths.
- Depends on **nothing else**: no other sibling spec, no internal package import, no network,
  no database, no index file (storage is plain Markdown in git, `00` §… / tech-spec §4.5).

The unit tests for this CLI (`tools/test_memory.py`) and the SC-3 procedure
(`meta/sc3-check.md`) are specified in `06-testing-strategy.md` — referenced here, not
authored here.

## Verification

An engineer confirms the implementation matches this spec by checking:

**Invocation & dependencies**
- [ ] `python3 tools/memory.py --help` lists exactly `capture`, `recall`, `verify`.
- [ ] The file imports only stdlib modules — `grep -E '^(import|from)' tools/memory.py`
      shows only `argparse`, `datetime`, `os`, `re`, `sys`, `dataclasses`, `enum`,
      `pathlib`, `__future__`. **No third-party import** (no `yaml`).
- [ ] The CLI runs correctly from any working directory (vault root resolved relative to the
      script, §0.3).

**`slug()`**
- [ ] All four `00` §4.1 test vectors produce the listed slug (§1).
- [ ] A title with no alphanumerics produces an empty slug → `capture` exits `1`.

**Frontmatter parser**
- [ ] A `tags: [a, b]` line parses to `["a", "b"]`; quoted scalars are de-quoted.
- [ ] A file with no leading `---` returns empty frontmatter + whole-file body, `parse_error
      = None`.
- [ ] A file with an opening `---` but no closing `---` returns `parse_error` set.

**`capture`** (REQ-GLUE-01)
- [ ] Writes `knowledge/inbox/<slug(--title)>.md`; prints that path on stdout; exit `0`.
- [ ] Frontmatter has `type`, `created` (= today), `tags` (includes the type tag and
      `status/seed`); **no `title:` field**; `--title` is the H1.
- [ ] The written note passes `verify` (all `✓`, exit `0`) — the SC-3 guarantee.
- [ ] A second `capture` of the same title refuses to overwrite: prints the colliding path to
      stderr, exit `1`.

**`recall`** (REQ-GLUE-01)
- [ ] Walks `inbox`, `notes`, `archive`, `sources`, `maps`; prints one
      `path  [type, status]` line per hit.
- [ ] `QUERY` matches case-insensitively over title + tags + body; `--tag/--type/--status`
      filter exactly (`--status seed` and `--status status/seed` both work).
- [ ] No matches → `no matches` on stderr, exit `0`.
- [ ] An unparseable note is skipped with a stderr warning; the run still exits `0`.

**`verify`** (SC-3, REQ-NFR-AGENT-01)
- [ ] A note under `sources/` or `maps/` prints `exempt`, exit `0` — no checks run.
- [ ] A conformant lifecycle note prints nine `✓` lines, exit `0` (**SC-3 PASS**).
- [ ] Each of the nine `00` §6.1 `ViolationCode`s can be triggered by a crafted note and is
      printed on its `✗` line: `PARSE_ERROR`, `MISSING_TYPE`, `BAD_TYPE`, `MISSING_TAGS`,
      `NO_STATUS_TAG`, `MISSING_CREATED`, `NO_H1`, `SLUG_MISMATCH`, `FOLDER_STATUS`.
- [ ] All violations are enumerated in one run (no short-circuit); exit `1` when any present.
- [ ] The checks correspond one-to-one to `00` §1.3 #1–#7 (§5 mapping table).

**Exit codes** (`00` §7)
- [ ] `0` success / `1` domain error / `2` argparse usage error, per §6.
- [ ] An invalid `--type` value exits `2` (argparse `choices`), not `1`.

**SC-4 smoke (Linux host)**
- [ ] `capture` a note → `recall` finds it → `verify` reports zero violations, all three
      exiting `0`.
