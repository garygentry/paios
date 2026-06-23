# 06 — Testing Strategy

> Feature: `bootstrap` · Based on PRD v3, tech-spec v2 · Forge implementation spec
>
> The always-last numbered doc. Bootstrap ships overwhelmingly authored Markdown plus
> **one** runnable script (`tools/memory.py`, see `02-memory-cli.md`). This document
> defines how that script and the convention contract are verified: the stdlib `unittest`
> suite (`tools/test_memory.py`), the SC-3 agent-actionable procedure (the content contract
> for `meta/sc3-check.md`), the SC-4 one-command smoke run, the overall acceptance /
> verification approach, the proportional coverage targets, and how traceability is handled.
>
> Testing is **proportional to a documents-plus-one-script bootstrap**: runtime
> performance and multi-user scalability are explicitly **not** drivers (REQ-NFR-NA-01).
> There is no CI, no coverage-percentage gate, and no third-party test dependency — those
> would be out of proportion for this stage. The bar is: the one script is correct against
> the `00-core-definitions.md` contract, and the two agent-facing done-bars (SC-3, SC-4)
> are documented and runnable.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| SC-3 | Agent-actionable done-bar: fresh agent writes a note → `verify` zero violations + correct path | 3 |
| SC-4 | The one minimal glue capability runs successfully on the Linux host | 4 |
| REQ-NFR-NA-01 | Performance/scale not drivers; testing kept proportional | 1, 5 |
| REQ-OBS-01 | Traceability of claims/decisions to source; auditable reasoning trail | 6 |
| REQ-GLUE-01 | The capture/recall/verify glue is exercised end-to-end (tested) | 2, 4 |
| REQ-GLUE-02 | One-command runnable glue on the Linux host (smoke run) | 4 |
| REQ-NFR-AGENT-01 | Agent-actionable bar verified via the SC-3 machine predicate | 2.4, 3 |

## 1. Scope & Proportionality (REQ-NFR-NA-01)

What is tested, and why nothing more:

- **In scope.** Every public function of `tools/memory.py` (`02-memory-cli.md`): the
  frontmatter parser, `slug()`, and the `capture` / `recall` / `verify` subcommand handlers.
  Each subcommand's happy path **and** its error paths. Every `ViolationCode`
  (`00-core-definitions.md` §6.1) gets a dedicated failing-case test. The `slug()`
  normative test vectors (`00-core-definitions.md` §4.1) are asserted exactly. The SC-3 and
  SC-4 acceptance procedures are documented and runnable.
- **Out of scope (by REQ-NFR-NA-01 / PRD §6).** No load, concurrency, throughput, or
  large-vault performance tests (single user, a handful of notes). No tests of the authored
  Markdown *content* beyond the structural / convention checks `verify` already performs —
  document "correctness" is convention-conformance, surfaced by `verify` and the SC-3
  procedure, not unit-tested prose. No CI pipeline (none exists in the repo; standing one up
  is out of proportion for stage 0). No coverage-percentage gate.
- **Recorded for later.** The test command lives in `forge.config.json`
  (`testCommand: "python3 -m unittest tools.test_memory"`) and the type-check command
  (`typeCheckCommand: "python3 -m py_compile tools/memory.py"`) so a future phase can wire
  CI without re-deriving them.

## 2. Unit Tests — `tools/test_memory.py`

### 2.1 Testing framework — stdlib `unittest` ONLY

Tests use the Python 3 standard-library **`unittest`** framework exclusively. **No pytest, no
third-party test runner, no plugins, no fixtures library.** The fixture helpers below use only
`tempfile`, `pathlib`, and `unittest`'s `setUp`/`tearDown`.

Run commands (both must work; the first is the canonical `forge.config.json` `testCommand`):

```bash
python3 -m unittest tools.test_memory     # canonical (matches forge.config.json)
python3 tools/test_memory.py              # direct run (file ends with unittest.main())
```

**Why `unittest`, not pytest** — even though the Python stack profile names pytest as
"dominant": the whole point of the glue is to be **zero-dependency** so it runs on the Linux
host with `python3 tools/memory.py` and no `pip install` step (tech-spec §3.6, REQ-GLUE-02).
The test suite must honor the same constraint, otherwise the proof "the conventions work with
nothing but Python" is undermined by a test harness that needs an install. `unittest` ships
with CPython, asserts on exactly the same things pytest would, and keeps the project's
dependency surface at **zero**. `python3 tools/test_memory.py` ends with `unittest.main()` so
the file is runnable directly with no runner installed.

### 2.2 Test module layout & fixtures (stdlib `tempfile` + `setUp`/`tearDown`)

`tools/test_memory.py` imports the module under test as a sibling
(`import memory` when run as `python3 tools/test_memory.py`; resolvable as
`tools.test_memory` for `-m unittest` because `tools/` is on the path as the package root).
The module must import without side effects (all work behind `if __name__ == "__main__"`),
so importing `memory` for tests is safe.

Each test that touches the filesystem builds a **temporary vault** mirroring the real layout
(`02-memory-cli.md`: vault root = `<repo>/knowledge`, with `inbox/`, `notes/`, `archive/`,
`sources/`, `maps/`). The CLI resolves its repo root through `repo_root()`, which honors the
optional **`PAIOS_REPO_ROOT`** environment override (`02-memory-cli.md` §0.3); each test sets
that variable to a `tempfile.TemporaryDirectory` in `setUp` and restores it in `tearDown`, so
`capture` / `recall` / `verify` all operate on the temp vault and **no test ever writes into
the real `knowledge/` tree**.

```python
import os
import tempfile
import unittest
from pathlib import Path

import memory  # the module under test (tools/memory.py)

# Lifecycle + exempt subfolders the real vault has (00 §1.1, §3).
VAULT_SUBDIRS = ("inbox", "notes", "archive", "sources", "maps")


class VaultTestCase(unittest.TestCase):
    """Base case: each test runs against a fresh temp vault.

    Builds ``<tmp>/knowledge/{inbox,notes,archive,sources,maps}`` and points the
    CLI at it via the ``PAIOS_REPO_ROOT`` override (02-memory-cli.md §0.3), so
    ``capture`` / ``recall`` / ``verify`` resolve the temp vault. ``write_note``
    drops a raw Markdown file into a lifecycle folder so ``verify`` has something
    to check.
    """

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.vault = self.root / "knowledge"
        for sub in VAULT_SUBDIRS:
            (self.vault / sub).mkdir(parents=True, exist_ok=True)
        # Redirect the CLI's repo/vault root at the temp dir (restored in tearDown).
        self._prev_root = os.environ.get("PAIOS_REPO_ROOT")
        os.environ["PAIOS_REPO_ROOT"] = str(self.root)

    def tearDown(self) -> None:
        if self._prev_root is None:
            os.environ.pop("PAIOS_REPO_ROOT", None)
        else:
            os.environ["PAIOS_REPO_ROOT"] = self._prev_root
        self._tmp.cleanup()  # recursively removes the temp vault

    def write_note(self, folder: str, filename: str, text: str) -> Path:
        """Write ``text`` to ``knowledge/<folder>/<filename>`` and return the path."""
        path = self.vault / folder / filename
        path.write_text(text, encoding="utf-8")
        return path
```

Helper for a known-good note body reused across the `verify`-pass and `recall` tests:

```python
GOOD_NOTE = (
    "---\n"
    "type: concept\n"
    "tags: [concept, status/seed, theme/memory]\n"
    "created: 2026-06-11\n"
    "---\n"
    "# Memory tiers\n"
    "\n"
    "Working, durable, archival.\n"
)
# Written as knowledge/inbox/memory-tiers.md → conformant per 00 §1.3
# (status/seed is legal in inbox/; slug('Memory tiers') == 'memory-tiers').
```

Mutation factory for the `verify` per-violation tests — avoids duplicating the conformant
scaffold 11 times across `§2.6`:

```python
def mutate_good_note(
    drop: tuple[str, ...] = (),
    set_: dict[str, object] | None = None,
    body: str | None = None,
) -> str:
    """Return GOOD_NOTE with frontmatter fields dropped or overridden.

    Args:
        drop: Field names to remove from the frontmatter.
        set_: Field names + new values to override (replaces existing line).
        body: If provided, replaces the body section after the closing ``---``.

    Usage:
        mutate_good_note(drop=("type",))               # MISSING_TYPE
        mutate_good_note(set_={"type": "journal"})     # BAD_TYPE
        mutate_good_note(set_={"tags": "[concept]"})   # NO_STATUS_TAG
    """
    ...
```

The `§2.6` test table references `mutate_good_note(...)` for each violation case rather
than inlining a full frontmatter block — each test expresses only its one deviation.

**Date-dependent assertions** in `§2.5` (e.g. `test_capture_writes_required_core` checks
`created == datetime.date.today().isoformat()`) must evaluate `datetime.date.today().isoformat()`
**within the test body** — not a hard-coded literal. This avoids a test that passes on the
day it was written but fails every subsequent day. No date mocking is used, consistent with
the zero-third-party-dependency rule (§2.1). The negligible midnight-boundary race
(date sampled before vs. after the capture call) is accepted.

Subcommand handlers are invoked the way the CLI dispatches them (per `02-memory-cli.md` §6):
tests call the handler functions directly with parsed args (preferred — lets the test read the
return/exit code and captured output without spawning a subprocess), capturing stdout/stderr
with `unittest`-friendly `io.StringIO` + `contextlib.redirect_stdout/redirect_stderr`, and
asserting on the integer **exit code** the handler returns (the taxonomy in
`00-core-definitions.md` §7). The SC-4 smoke run (§4) covers the real
`python3 tools/memory.py` subprocess path end-to-end.

### 2.3 Frontmatter parser tests

Targets `memory.py`'s internal parser (`02-memory-cli.md` §5.4 / `parse_note`), producing a
`ParsedNote` (`00-core-definitions.md` §6).

| Test method | Asserts |
|---|---|
| `test_parse_flat_key_value` | `key: value` lines parse to `frontmatter["key"] == "value"` (scalar `str`); `parse_error is None`. |
| `test_parse_tags_list` | `tags: [concept, status/seed, theme/memory]` parses to a `list[str]` of exactly those three; `ParsedNote.tags` returns them. |
| `test_parse_quoted_value_stripped` | `source: "[[aois-deep-research-claude]]"` parses with surrounding quotes stripped → value has no leading/trailing `"`. |
| `test_parse_missing_block_is_parse_error` | A file that does **not** begin with `---\n` → `ParsedNote.parse_error is not None` (body still captured for recall). |
| `test_parse_malformed_block_is_parse_error` | An opening `---\n` with **no** closing `---` → `parse_error is not None`. |
| `test_parse_body_after_frontmatter` | Body returned is the text after the closing `---` (used for H1 extraction + recall substring match). |

### 2.4 `slug()` tests — the `00 §4.1` normative vectors

One test asserts the four normative vectors exactly (these are reused verbatim from
`00-core-definitions.md` §4.1 — the spec marks them as shared test vectors):

```python
class SlugTests(unittest.TestCase):
    def test_slug_normative_vectors(self) -> None:
        cases = {
            "Memory tiers": "memory-tiers",
            "RAG vs. GraphRAG": "rag-vs-graphrag",
            "What is an AI OS?": "what-is-an-ai-os",
            "  Leading/trailing  ": "leading-trailing",
        }
        for title, expected in cases.items():
            with self.subTest(title=title):
                self.assertEqual(memory.slug(title), expected)
```

These cover the three `slug()` rules (`00 §4.1`): lowercasing, non-alphanumeric runs → single
`-` (the `.`, ` `, `/`, `?` cases), and leading/trailing `-` trimmed (the whitespace case).
The exactness here is load-bearing: `capture` derives the filename from `slug(--title)` and
`verify` checks `slug(H1) == filename`, so a slug drift would silently break both
`SLUG_MISMATCH` detection and the no-overwrite identity rule.

### 2.5 `capture` tests (REQ-GLUE-01)

Targets the `capture` handler (`02-memory-cli.md` §5.1). Each test runs against a temp vault
(`VaultTestCase`) and inspects the written file.

| Test method | Asserts |
|---|---|
| `test_capture_writes_required_core` | Written frontmatter has `type` (the `--type` value), `created` == today's date (`datetime.date.today().isoformat()`), and `tags` containing the auto-added `status/seed` plus any `--tags`. |
| `test_capture_auto_status_seed` | Even with no `--tags`, the note's `tags` include `status/seed` (capture always lands in `inbox/`, working tier). |
| `test_capture_no_title_field` | The frontmatter contains **no** `title:` key (title is the H1 only — `00 §2.1` / `§4`, anti-duplication). |
| `test_capture_writes_h1_equals_title` | The body's first H1 line is `# <--title>` and `slug(H1) == <filename without .md>`. |
| `test_capture_path_is_inbox_slug` | The output path is exactly `knowledge/inbox/<slug(--title)>.md`. |
| `test_capture_refuses_overwrite` | Calling `capture` twice with the same `--title` → second call returns **exit 1** and prints the colliding path to stderr; the original file is unchanged (`00 §4.2`). |
| `test_capture_empty_slug_title_exit_1` | Invoke `capture` with `--title "???"` (produces empty slug via `slug()` → `""`); assert exit 1, error message on stderr naming the empty-slug cause, and no file written to `knowledge/inbox/` (`02` §3). |
| `test_capture_output_passes_verify` | The note produced by `capture` passes `verify` with **zero** violations (the §5.1 guarantee — capture's output is conformant by construction). This is the unit-level mirror of SC-3/SC-4. |
| `test_capture_with_source_and_up_links` | Invoke `capture` with `--source "[[aois-deep-research-gpt]]"` and `--up "[[Some MOC]]"`; assert the written frontmatter contains `source:` and `up:` keys with quote-stripped wikilink values (via `parse_note`); assert the note still passes `verify`. Exercises the conditional optional-link branch in `_render_note` (`02 §3`). |

### 2.6 `verify` tests (SC-3, REQ-NFR-AGENT-01)

Targets the `verify` handler (`02-memory-cli.md` §5.3) and the `00 §1.3` predicate. **One test
per `ViolationCode`** (`00 §6.1`), each constructing a note that violates exactly that check and
asserting (a) `verify` returns **exit 1**, and (b) the emitted violations include the expected
`code`. Plus the happy path and the exempt-folder path.

| Test method | Note constructed | Expected `ViolationCode` / outcome | Exit |
|---|---|---|---|
| `test_verify_good_note_passes` | `GOOD_NOTE` in `inbox/memory-tiers.md` | none (zero violations) | 0 |
| `test_verify_parse_error` | File with no frontmatter block (no leading `---`) | `PARSE_ERROR` (predicate #1 — source path c) | 1 |
| `test_verify_malformed_fence_parse_error` | Opening `---` with no closing fence (unterminated block) | `PARSE_ERROR` (predicate #1 — source path b: `parse_error is not None`) | 1 |
| `test_verify_missing_type` | Frontmatter omits `type` | `MISSING_TYPE` (#2) | 1 |
| `test_verify_bad_type` | `type: journal` (not in `NoteType`) | `BAD_TYPE` (#2) | 1 |
| `test_verify_missing_tags` | Frontmatter omits `tags` (or empty list) | `MISSING_TAGS` (#3) | 1 |
| `test_verify_no_status_tag` | `tags: [concept, theme/memory]` (no `status/*`) | `NO_STATUS_TAG` (#4) | 1 |
| `test_verify_missing_created` | Frontmatter omits `created` | `MISSING_CREATED` (#5) | 1 |
| `test_verify_no_h1` | Conformant frontmatter, **no** `# H1` line in body | `NO_H1` (#6) | 1 |
| `test_verify_slug_mismatch` | H1 `# Memory tiers` but filename `wrong-name.md` | `SLUG_MISMATCH` (#6) | 1 |
| `test_verify_folder_status` | `status/seed` note placed in `notes/` (illegal for that folder) | `FOLDER_STATUS` (#7) | 1 |
| `test_verify_empty_file` | An empty file (0 bytes) in `inbox/empty-file.md`; assert exit 1, violations include `PARSE_ERROR` and `NO_H1` (no frontmatter fence → `PARSE_ERROR` via predicate #1; no H1 in empty body → `NO_H1`) (`02` §2, `00` §1.3). |  `PARSE_ERROR` + `NO_H1` | 1 |
| `test_verify_exempt_folder` | A frontmatter-less report in `sources/` (and a spaced-title MOC in `maps/`) | reported `exempt`, no violations | 0 |
| `test_verify_reports_all_violations` | A note that fails multiple checks at once | violations list contains **every** applicable code (verify enumerates all, not just the first — `00 §7`) | 1 |

Notes on the assertions:
- Each test asserts on the **stable `code` string** (e.g. `"SLUG_MISMATCH"`), not on
  human-readable message text, so message wording can change without breaking tests
  (`00 §6` `Violation.code` is the stable identifier).
- `test_verify_exempt_folder` confirms exemption short-circuits **before** any field checks —
  the report has no frontmatter yet must **not** produce `PARSE_ERROR` (`00 §1.1`).
- `test_verify_reports_all_violations` pins the "enumerate all violations" contract
  (`00 §7`, tech-spec §5.3) so a partial-report regression is caught.
- `PARSE_ERROR` has three source paths in `verify_note` (`02 §5`): (a) `OSError` reading the
  file; (b) `parse_error is not None` — malformed/unterminated block; (c) no leading `---` —
  empty frontmatter. Tests cover paths (b) and (c). Path (a) (unreadable file) is out of
  scope for this suite; a future test could point `verify` at a directory to trigger it.

### 2.7 `recall` tests (REQ-GLUE-01)

Targets the `recall` handler (`02-memory-cli.md` §4). Tests seed the temp vault with a few
notes across folders, then assert on which paths appear in stdout and on the exit code.

| Test method | Asserts |
|---|---|
| `test_recall_matches_query_in_title` | `recall "tiers"` returns the note whose H1 is `Memory tiers` (substring match over title). |
| `test_recall_matches_query_in_tags` | `recall "memory"` returns a note tagged `theme/memory` (match over tags). |
| `test_recall_matches_query_in_body` | `recall "archival"` returns a note whose body contains "archival" (match over body). |
| `test_recall_case_insensitive` | `recall "TIERS"` matches the same note (case-insensitive substring — `02 §4`). |
| `test_recall_filter_by_tag` | `recall --tag status/seed` returns only seed-tagged notes. |
| `test_recall_filter_by_type` | `recall --type concept` returns only `type: concept` notes. |
| `test_recall_filter_by_status` | `recall --status stable` returns only `status/stable` notes. |
| `test_recall_no_match_exit_zero` | A query that matches nothing → **exit 0** with a "no matches" note on **stderr** (no match is not an error — `00 §7`). |
| `test_recall_skips_unparseable_note` | A malformed note in the vault is **skipped with a stderr warning**; the run still returns the other matches and exits 0 (does not abort — `00 §7`, tech-spec §7). |
| `test_recall_walks_exempt_folders` | `recall` walks `sources/` and `maps/` too (`RECALL_FOLDERS`, `00 §6`), so a report body is findable even though `verify` exempts those folders. |
| `test_recall_output_line_format` | A known vault note of `type: concept`, `status/seed`; assert each hit line matches `r".+  \[concept, status/seed\]"` (two-space separator, bracketed type+status). |
| `test_recall_output_no_status_shows_question_mark` | A parseable note without a `status/*` tag; assert the output line ends `[concept, ?]` (the `?`-fallback when `_first_status` returns `None` — `02 §4`). |
| `test_recall_output_path_is_repo_relative` | Set `PAIOS_REPO_ROOT` to the temp vault root (as in §2.2 setUp); run `recall` with a query matching one note; assert the output line's path is **repo-relative** (does not start with `/` or `~`). Exercises `_display_path` against `repo_root()` and fails loudly if `REPO_ROOT` is undefined or cached pre-override. |
| `test_recall_no_args_lists_all` | Seed the temp vault with 2 notes in different lifecycle folders; invoke `recall` with no QUERY and no filters; assert **both** notes appear in stdout and exit 0 (full-dump behavior — `02` §4). |
| `test_recall_empty_vault_exit_zero` | Temp vault with all lifecycle folders present but empty (no `.md` files); invoke `recall` with no args; assert exit 0 and `no matches` on stderr (empty vault is not an error — `02` §4). |

### 2.8 Exit-code assertions (cross-cutting)

Every subcommand test asserts the integer exit code against the `00 §7` taxonomy:

- **0** — `capture` wrote a note; `verify` clean or exempt; `recall` ran (even zero matches).
- **1** — `capture` missing field / refused overwrite; `verify` ≥1 violation.
- **2** — argparse usage/argument error. At least one test
  (`test_usage_error_exit_2`) invokes the CLI with a bad/missing argument (e.g. `verify` with
  no path, or an unknown subcommand) and asserts **exit 2** with a message on stderr. Because
  argparse calls `SystemExit`, this test runs the CLI's argparse entry (`main([...])`) inside
  `self.assertRaises(SystemExit)` and asserts `cm.exception.code == 2`.

## 3. SC-3 Acceptance Procedure (`meta/sc3-check.md`)

This section is the **content contract** for `meta/sc3-check.md` (authored in forge-5; this doc
fixes its required shape and pass/fail predicate). SC-3 is the **agent-actionable done-bar**
(PRD §8 SC-3, REQ-NFR-AGENT-01): a fresh AI agent, given only the repo's conventions and a
sample source, must produce a note that conforms with **zero deviations** in both path and
required fields. The check **reuses the glue** (`tools/memory.py verify`) as the machine
predicate rather than a separate harness (tech-spec §3.8).

**Required sections for `meta/sc3-check.md`** (these five steps form the file's section floor):
1. Setup
2. Task
3. Run (the predicate)
4. Assert (path)
5. Pass / fail predicate (fixed, normative)

`meta/sc3-check.md` must document **exactly** these steps:

1. **Setup.** Start a *fresh* agent session (no prior context about this repo's conventions
   beyond what it reads). Provide it **only**:
   - `AGENTS.md` (the canonical first-read conventions entry — `01-architecture-layout.md` §3), and
   - one **sample source** to capture (e.g. a short article, paragraph, or one of the relocated
     research reports). The sample is provided as content/text, not as a pre-formatted note.
2. **Task.** Instruct the agent to capture the sample as a new note **following only the written
   conventions** — either by writing the Markdown note by hand into the correct lifecycle folder,
   or by invoking `python3 tools/memory.py capture …`. No additional prompting about field
   names, tags, the slug rule, or the target folder is given (that knowledge must come from
   `AGENTS.md` → `knowledge/CONVENTIONS.md`).
3. **Run the predicate.** Execute:
   ```bash
   python3 tools/memory.py verify <path-to-the-agent's-note>
   ```
4. **Assert path.** Confirm the note's path matches what the conventions dictate: it lives in a
   **lifecycle folder** (`knowledge/inbox/` for a fresh capture) and its filename is exactly
   `slug(H1) + ".md"` (`00 §4`). Path placement is part of the pass bar, not just frontmatter.

**Pass / fail predicate (fixed, normative):**

> **PASS** iff `verify` reports **zero violations** (exit 0) **AND** the note's path matches the
> convention-dictated path (lifecycle folder + `filename == slug(H1) + ".md"`). **FAIL** if
> `verify` reports ≥1 violation (exit 1), or the note was placed at a path the conventions do
> not dictate (wrong folder, or filename ≠ `slug(H1)`).

This is the machine-checkable form of the PRD's fixed SC-3 bar (`00 §1.3`). The `verify` exit
code carries the frontmatter/required-field/slug/folder-status verdict (predicate #1–#7); the
explicit path-check in step 4 covers the "places a new note at the path the conventions dictate"
half of the PRD predicate. Because `verify` already checks `slug(H1) == filename` and the
folder↔status invariant, a passing `verify` on a note inside a lifecycle folder establishes both
halves — but `meta/sc3-check.md` states the path assertion explicitly so the done-bar is
self-contained and an evaluator never has to infer it.

**Worked FAIL example** (include in `meta/sc3-check.md` to help evaluators distinguish tooling
error from a real failure):

> Agent produces `knowledge/notes/my-capture.md` with `tags: [capture, status/seed]` but no
> `type:` field. Running `python3 tools/memory.py verify knowledge/notes/my-capture.md` prints:
> ```
> ✗ MISSING_TYPE — 'type' field absent or empty
> ✗ FOLDER_STATUS — status/seed is not legal in notes/ (allowed: developing, stable, open)
> ```
> Exit code 1. Path assertion also fails — `inbox/` is the correct lifecycle folder for a fresh
> capture, not `notes/`. Result: **FAIL** (≥1 violation + wrong folder).

`meta/sc3-check.md` must also state that the check is **repeatable** (re-runnable against any
agent-produced note) and that it adds **no new rules** — it only points at `AGENTS.md` /
`knowledge/CONVENTIONS.md` (the canonical homes) and at `tools/memory.py verify` (the predicate),
consistent with the one-authoritative-home discipline (`00 §8`).

## 4. SC-4 Smoke Run (REQ-GLUE-02)

SC-4 (PRD §8) is satisfied when the **one minimal glue capability runs successfully on the Linux
host**. The acceptance is a short, documented, near-one-command sequence that exercises the full
`capture → recall → verify` loop against the real vault (or a throwaway title), all exiting 0.
It is documented in `tools/`'s usage (and may be mirrored in `meta/sc3-check.md` / `AGENTS.md`).

Exact command sequence (run from the repo root on the Linux host, `python3` ≥ 3.8, no setup):

```bash
# 1. Capture a note into knowledge/inbox/
python3 tools/memory.py capture \
    --type capture --title "Smoke test note" \
    --tags theme/memory "a smoke-test capture body"
# → prints knowledge/inbox/smoke-test-note.md ; exit 0

# 2. Recall it (substring match over title/tags/body)
python3 tools/memory.py recall "smoke"
# → lists knowledge/inbox/smoke-test-note.md ; exit 0

# 3. Verify it conforms to the convention contract
python3 tools/memory.py verify knowledge/inbox/smoke-test-note.md
# → zero violations ; exit 0  (SC-4 PASS)
```

Acceptance assertion: **all three commands exit 0**, capture's printed path exists, recall
lists that path, and verify reports zero violations. A one-liner chaining the three with `&&`
(so any non-zero exit aborts and fails the run) is the "one-command" form:

```bash
python3 tools/memory.py capture --type capture --title "Smoke test note" --tags theme/memory "body" \
  && python3 tools/memory.py recall "smoke" \
  && python3 tools/memory.py verify knowledge/inbox/smoke-test-note.md
```

This ties REQ-GLUE-02 (one-command / near-one-command invocation on the Linux host, no install
step) and demonstrates REQ-GLUE-01's end-to-end loop. Because the smoke run writes into the real
`knowledge/inbox/`, the produced note (`smoke-test-note.md`) is either removed afterward or kept
as a deliberate first capture — the doc states which; it is **not** left as an accidental
artifact. (The repeatable, side-effect-free form of the same loop is the §2 unit suite against a
temp vault.)

## 5. Coverage Targets (proportional)

### 5.1 Document-level success criteria (SC-1, SC-2, SC-5, SC-6, SC-7)

These five success criteria are structural/content checks, not exercised by `test_memory.py`.
They are verified during the forge-5 authoring pass, not by the unit suite.

| SC | Concrete check | Verified by | When | Pass predicate |
|----|---------------|-------------|------|----------------|
| SC-1 | Every architecture pillar doc has ≥1 rejected alternative + ≥1 citation | Human/agent reviewer | forge-5 authoring | Each pillar in `architecture/pillars/` has `## Alternatives Considered` (≥1 entry) and `## Sources` (≥1 citation) — see `04-architecture-definition.md` §3.2 |
| SC-2 | Memory conventions usable by hand: capture and recall a real note following only written conventions | Human operator or agent | forge-5 smoke | Reproduce the §1.8 worked example from `03-knowledge-conventions.md` using only `knowledge/CONVENTIONS.md`; note passes `verify` and is findable via `recall`. Overlaps with SC-4 smoke run (§4 / §2.7 recall tests). |
| SC-5 | Roadmap names the next forge feature with a one-paragraph scope sketch and gate fields | Human reviewer | forge-5 authoring | `roadmap/roadmap.md` Phase 1 gate block has all 6 fields (Entry prerequisites, Deliverable/runnable capability, Acceptance test, Security/trust review, Docs update required, Next phase unblocked when) — see `05-meta-foundation-roadmap.md` §9.2 (gate-field list) and §9.3 (next-feature sketch) |
| SC-6 | Reports relocated to `knowledge/sources/reports/`; seed notes moved to `meta/archive/` | Reviewer or `git log` | post-migration | `git mv` history confirms the moves; original paths no longer exist |
| SC-7 | Foundation artifacts exist in single canonical homes | Reviewer | forge-5 authoring | Each artifact in `01-architecture-layout.md` §4.2 exists at the named path; existence check per §4.3 |

These checks are **out of scope** for `test_memory.py`; passing the unit suite does not satisfy them.

Coverage is expressed as **obligations**, not a percentage gate (REQ-NFR-NA-01 — no
coverage-percentage gate, no CI in bootstrap; those are out of proportion for stage 0). The
suite is complete when:

- [ ] **Every public function** in `tools/memory.py` is exercised: the parser, `slug()`, and the
      `capture` / `recall` / `verify` handlers (§2.3–§2.7).
- [ ] **Every `ViolationCode`** in `00 §6.1` has a dedicated failing-case test that asserts the
      code is emitted (§2.6) — `PARSE_ERROR`, `MISSING_TYPE`, `BAD_TYPE`, `MISSING_TAGS`,
      `NO_STATUS_TAG`, `MISSING_CREATED`, `NO_H1`, `SLUG_MISMATCH`, `FOLDER_STATUS`.
- [ ] **Happy + error path** for each subcommand: `capture` (writes vs. refuse-overwrite vs.
      empty-slug), `recall` (match vs. no-match vs. unparseable-skip vs. no-args vs. empty-vault),
      `verify` (pass vs. each violation vs. exempt vs. empty-file).
- [ ] **All four `slug()` normative vectors** asserted exactly (§2.4).
- [ ] **Exit-code taxonomy** (`00 §7`: 0 / 1 / 2) asserted across subcommands (§2.8).
- [ ] **Frontmatter parser** behaviors exercised: list parse, quote stripping, missing-block
      vs. malformed-block both produce `parse_error` (§2.3).
- [ ] **`recall` filters** exercised individually: each of `--tag`/`--type`/`--status` and at
      least one query+filter combination (§2.7).

The test command is recorded in `forge.config.json` (`python3 -m unittest tools.test_memory`)
for a later CI phase; no CI is configured now.

## 6. Traceability (REQ-OBS-01)

Bootstrap adds **no parallel traceability mechanism**. It relies on **feature-forge's existing
traceability infrastructure**:

- **`TRACEABILITY.md`** — the bidirectional REQ-ID ↔ spec map forge maintains.
- **Per-doc `## Requirement Coverage` tables** — every numbered spec (including this one) opens
  with a REQ-ID → section table, so each requirement is traceable forward (req → where covered)
  and backward (section → which req it serves).
- **`feature-forge/scripts/validate-traceability.py`** — the validator that checks REQ-ID ↔ spec
  linkage in **both** directions (no orphan requirements, no untraced sections).

This bootstrap suite already does inline REQ traceability (the coverage table above; inline
`(REQ-…)` / `(SC-…)` references throughout), so the project introduces **no project-specific
traceability table format or tool**. The provenance trail for *definition claims* (REQ-OBS-01:
claims/decisions traceable to the research reports or the operator's stated constraints) is carried by
the architecture docs' `## Sources` `[[wikilinks]]` and the `knowledge/maps/Sources.md` MOC
(see `04-architecture-definition.md`), not by the test suite — the test suite's traceability
obligation is only the REQ-ID coverage linkage.

`meta/spec-addendum.md` (see `05-meta-foundation-roadmap.md`) points **future** pillar specs at
this same forge mechanism rather than minting a new one — so the no-parallel-mechanism discipline
persists past bootstrap (REQ-SPEC-01 layers on forge; it does not replace forge's traceability).

## Dependencies

- **`00-core-definitions.md`** — the normative source for: the SC-3 required-field predicate
  (§1.3) the `verify` tests assert against; the `ViolationCode` set (§6.1) — one test per code;
  the `slug()` test vectors (§4.1) asserted exactly; the internal data types (`ParsedNote`,
  `Violation`, `VerifyResult`, the `NoteType` enum, `FOLDER_STATUS`) the tests construct and
  inspect; and the exit-code taxonomy (§7).
- **`02-memory-cli.md`** — the CLI under test: the `capture` / `recall` / `verify` subcommand
  contracts (§5.1–§5.3), the internal parser (§5.4), and the per-subcommand error behavior (§6)
  the unit tests and the SC-4 smoke run exercise.
- **`03-knowledge-conventions.md`** — the authored templates (Source/Concept/Question/Capture)
  produce notes that **must pass `verify`**; the capture-output and good-note fixtures mirror the
  normalized template frontmatter.
- **`05-meta-foundation-roadmap.md`** — `meta/sc3-check.md` sits in `meta/`; the SC-3 procedure
  (§3) is the content contract for that file, and `meta/spec-addendum.md` points future specs at
  forge's traceability (§6).

## Verification

- [ ] `python3 -m unittest tools.test_memory` runs **green**; `python3 tools/test_memory.py`
      also runs green (direct-run path works).
- [ ] **Every `ViolationCode`** (`00 §6.1`) has a failing-case test asserting that code (§2.6).
- [ ] The four `slug()` normative vectors (`00 §4.1`) are asserted **exactly** (§2.4).
- [ ] The SC-3 procedure is documented as the content contract for `meta/sc3-check.md`, with the
      fixed zero-violations + correct-path pass/fail predicate (§3).
- [ ] `meta/sc3-check.md` **exists at that path** and contains the §3 procedure (sections:
      Setup → Task → Run → Assert → Pass/fail predicate).
- [ ] The SC-4 smoke sequence (`capture → recall → verify`, all exit 0) is documented and
      runnable on the Linux host with no install step (§4).
- [ ] **No third-party test dependency** is introduced — stdlib `unittest`, `tempfile`,
      `pathlib` only; the suite runs with bare `python3` (§2.1).
- [ ] Each subcommand has a happy-path and an error-path test, and exit codes are asserted
      against the `00 §7` taxonomy (§2.5–§2.8).
- [ ] Tests run against a **temp vault** (`tempfile` + `setUp`/`tearDown`); no test writes into
      the real `knowledge/` tree (§2.2).
