# Bootstrap — API Reference

Complete reference for `tools/memory.py`: the command-line interface and the public Python
API. Signatures and behavior are taken from the implementation; for the design specification
see `specs/bootstrap/02-memory-cli.md` and `specs/bootstrap/00-core-definitions.md`.

## Command-line interface

```
python3 tools/memory.py {capture,recall,verify} ...
```

A subcommand is required. Usage errors (missing/invalid arguments, unknown subcommand,
invalid `--type` choice) exit `2` via argparse.

### `capture` — write a canonical note into `knowledge/inbox/`

```bash
python3 tools/memory.py capture --type TYPE --title TITLE [--tags T1,T2]
    [--source "[[..]]"] [--up "[[..]]"] [--stdin] [BODY ...]
```

| Argument | Required | Description |
|----------|----------|-------------|
| `--type` | yes | Note archetype: `source` \| `concept` \| `question` \| `capture`. Invalid values exit `2`. |
| `--title` | yes | Note title. Becomes the H1 heading; `slug(--title)` becomes the filename. |
| `--tags` | no | Comma-separated extra tags (e.g. `theme/memory,project/aois`). |
| `--source` | no | Provenance wikilink, e.g. `"[[aois-deep-research-gpt]]"`. Emitted as `source:` frontmatter. |
| `--up` | no | Parent-MOC wikilink, e.g. `"[[Sources]]"`. Emitted as `up:` frontmatter. |
| `--stdin` | no | Read the body from stdin instead of positional `BODY`. |
| `BODY` | no | Positional body words, joined with spaces. Body is optional (a title-only seed is valid). |

**Behavior.** Builds the required frontmatter core — `type`, `created` (today), and `tags`
(your `--tags` + the type tag + `status/seed`, de-duplicated) — writes `--title` as the H1, and
writes `knowledge/inbox/<slug>.md`. Prints the written path. The output is guaranteed to pass
`verify`. There is no `title:` frontmatter field (the H1 is the title).

**Exit codes.** `0` success · `1` empty slug (title has no alphanumerics) **or** target file
already exists (no overwrite) · `2` usage error.

```bash
$ python3 tools/memory.py capture --type concept --title "Negative memory" \
    --tags theme/security "Material that must never be remembered."
knowledge/inbox/negative-memory.md
```

### `recall` — search the vault and list matching notes

```bash
python3 tools/memory.py recall [QUERY] [--tag TAG] [--type TYPE] [--status STATUS]
```

| Argument | Required | Description |
|----------|----------|-------------|
| `QUERY` | no | Case-insensitive substring matched over the H1 title, tags, and body. Omit to list everything that passes the filters. |
| `--tag` | no | Require this exact tag. |
| `--type` | no | Require this exact `type`. |
| `--status` | no | Require this status. Accepts `status/seed` or bare `seed`. |

**Behavior.** Walks `RECALL_FOLDERS` (`inbox`, `notes`, `archive`, `sources`, `maps`) under the
vault root, parses each `*.md`, applies the structured filters, then the substring query. Prints
one line per hit:

```
knowledge/inbox/negative-memory.md  [concept, status/seed]
```

Paths are rendered repo-relative. Unparseable/unreadable notes are skipped with a stderr
warning and never abort the run. With no matches, prints `no matches` to stderr.

**Exit code.** Always `0` — recall "ran"; absence of matches is not an error.

### `verify` — check a note against the convention contract (SC-3)

```bash
python3 tools/memory.py verify NOTE_PATH
```

**Behavior.** For a note under an exempt folder (`sources/`, `maps/`), prints `exempt <path>`
and exits `0`. Otherwise runs the convention checks and prints a `✓`/`✗` line per check, each
`✗` tagged with its `ViolationCode`:

```
$ python3 tools/memory.py verify knowledge/inbox/negative-memory.md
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

**Exit codes.** `0` clean or exempt (SC-3 PASS) · `1` at least one violation · `2` usage error.

## ViolationCodes

`verify` reports failures using this stable set (`00-core-definitions.md §6.1`). Codes are
emitted in a fixed display order.

| Code | Failed check |
|------|--------------|
| `PARSE_ERROR` | Frontmatter is unreadable, missing, or an unterminated `---` block. |
| `MISSING_TYPE` | `type` is absent or empty. |
| `BAD_TYPE` | `type` is not one of `source`/`concept`/`question`/`capture`. |
| `MISSING_TAGS` | `tags` is absent or empty. |
| `NO_STATUS_TAG` | No `status/*` tag is present. |
| `MISSING_CREATED` | `created` is absent or empty. |
| `NO_H1` | No `# Title` (H1) heading found. |
| `SLUG_MISMATCH` | `slug(H1)` does not equal the filename stem. |
| `FOLDER_STATUS` | The note's `status/*` tag is not allowed in its folder. |

## Public Python API

The module can be imported (e.g. by the test suite or future tooling). The stable surface:

### `slug(title: str) -> str`

Convert a title to its filename slug: lowercase, replace each run of non-alphanumeric
characters with a single `-`, strip leading/trailing `-`. Returns `""` only if the title has no
alphanumerics. The one identity function used by both `capture` (filename) and `verify`
(`slug(H1) == filename`).

```python
import memory  # tools/ on sys.path
memory.slug("Negative Memory!")  # -> "negative-memory"
```

### `parse_note(path: Path) -> ParsedNote`

Parse one note's flat frontmatter and body. Total except for `OSError` on read: a missing
frontmatter block yields empty frontmatter with the whole file as body (`parse_error=None`); an
unterminated block yields `parse_error` set. **Raises** `OSError` if the file cannot be read.

### `extract_h1(body: str) -> str | None`

Return the text of the first ATX H1 (`# Title`) in `body`, or `None`.

### `verify_note(path: Path) -> VerifyResult`

The pure SC-3 decision core behind `cmd_verify`. Computes exemption from the note's vault folder
and runs every convention check, returning a `VerifyResult` whose `violations` lists each failure
with its `ViolationCode`. Does no console I/O. `VerifyResult.passed` is `True` iff exempt or zero
violations.

```python
from pathlib import Path
import memory
result = memory.verify_note(Path("knowledge/inbox/negative-memory.md"))
assert result.passed
assert [v.code for v in result.violations] == []
```

### `build_parser() -> argparse.ArgumentParser` / `main(argv: list[str] | None = None) -> int`

`build_parser` constructs the full CLI parser; `main` parses `argv` (default `sys.argv[1:]`) and
dispatches to the selected handler, returning its exit code. Useful for driving the CLI in-process
from tests.

## Data types

### `NoteType(str, Enum)`

The closed set of note archetypes: `SOURCE="source"`, `CONCEPT="concept"`,
`QUESTION="question"`, `CAPTURE="capture"`. Inherits `str` so values compare/serialize as plain
strings.

### `SensitivityTier(str, Enum)`

`OPEN="open"`, `SENSITIVE="sensitive"`, `SECRET="secret"`. **Documented but un-enforced** at
bootstrap — defined for forward use; the glue does not read a `sensitivity:` field (none exists
yet). See [meta/security-posture.md](../../../meta/security-posture.md).

### `ParsedNote` (frozen dataclass)

| Field / property | Type | Description |
|------------------|------|-------------|
| `path` | `str` | The note's path. |
| `frontmatter` | `dict[str, object]` | Parsed key→value map (scalars `str`, `tags` `list[str]`). |
| `body` | `str` | Body after the closing `---` (or whole file if no frontmatter). |
| `parse_error` | `str \| None` | Reason frontmatter could not be parsed, or `None`. |
| `tags` (property) | `list[str]` | `tags` as a string list (empty if absent/ill-typed). |
| `note_type` (property) | `str \| None` | The `type` field, or `None`. |

### `Violation` (frozen dataclass)

`code: str` (a `ViolationCode`) and `message: str` (human-readable explanation printed after a `✗`).

### `VerifyResult` (frozen dataclass)

`path: str`, `exempt: bool`, `violations: list[Violation]`, and the `passed` property
(`True` iff exempt or no violations).

## Convention constants

| Constant | Value |
|----------|-------|
| `STATUS_TAGS` | `status/{seed, developing, stable, open, archived}` (documented; `verify` uses a `status/` prefix check). |
| `FOLDER_STATUS` | `inbox → {seed}`, `notes → {developing, stable, open}`, `archive → {archived}`. |
| `EXEMPT_FOLDERS` | `{sources, maps}` — skipped by `verify`. |
| `RECALL_FOLDERS` | `(inbox, notes, archive, sources, maps)` — walked by `recall`. |

## Vault root resolution

`repo_root()` returns `$AI_OS_REPO_ROOT` (resolved) if set, else `SCRIPT_DIR.parent` (the parent
of `tools/`). `vault_root()` is `repo_root()/knowledge`; `inbox_dir()` is `vault_root()/inbox`.
Unset, no setup is required and the CLI is invocation-directory independent. See the
[integration guide](./guides/integration.md#pointing-the-glue-at-another-vault) for the override.
