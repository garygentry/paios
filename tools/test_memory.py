#!/usr/bin/env python3
"""tools/test_memory.py — stdlib unittest suite for tools/memory.py.

Stdlib-only (unittest, tempfile, pathlib, os, io, contextlib, datetime) — NO
pytest, no third-party runner. Covers every public function of memory.py per
06-testing-strategy.md §2: the frontmatter parser, slug(), and the
capture/recall/verify subcommand handlers (happy + error paths), one test per
ViolationCode (00 §6.1), the four slug() normative vectors (00 §4.1), and the
exit-code taxonomy (00 §7).

Each filesystem-touching test runs against a temp vault via the PAIOS_REPO_ROOT
override (02 §0.3); no test writes into the real knowledge/ tree.

Run both ways:
    python3 -m unittest tools.test_memory     # canonical (forge.config.json)
    python3 tools/test_memory.py              # direct run (ends with unittest.main())
"""
from __future__ import annotations

import contextlib
import datetime
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path

# Make `import memory` resolve both as a sibling (direct run, tools/ on path[0])
# and under `-m unittest tools.test_memory` (cwd is the repo root, tools/ is a
# package so a bare `import memory` would not otherwise resolve).
sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory  # the module under test (tools/memory.py)


# --- Lane probe (item 012) --------------------------------------------------
# True iff the embedding lane is live (semantic.py imports AND the pinned model
# loads offline). On a lexical-only host this is False and the no-match assertion
# keeps its byte-for-byte Phase-1 expectation; on the embedding lane semantic
# recall returns top-K candidates with no similarity floor, so a nonsense query
# still yields results and the empty-output guarantee no longer holds.
def _semantic_available() -> bool:
    try:
        import semantic as _s
    except Exception:
        return False
    try:
        return bool(_s.is_available())
    except Exception:
        return False


SEMANTIC_AVAILABLE = _semantic_available()

# Lifecycle + exempt subfolders the real vault has (00 §1.1, §3).
VAULT_SUBDIRS = ("inbox", "notes", "archive", "sources", "maps")


# --- Fixtures ---------------------------------------------------------------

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


def mutate_good_note(drop=(), set_=None, body=None):
    """Return GOOD_NOTE with frontmatter fields dropped or overridden.

    Args:
        drop: Field names to remove from the frontmatter.
        set_: Field names + new values to override (replaces existing line, or
            appends if the field was absent). Values are written verbatim after
            ``<key>: ``.
        body: If provided, replaces the body section after the closing ``---``.
    """
    set_ = dict(set_ or {})
    # GOOD_NOTE starts with "---\n"; find the closing fence.
    lines = GOOD_NOTE.split("\n")
    close_idx = lines.index("---", 1)
    fm_lines = lines[1:close_idx]
    body_lines = lines[close_idx + 1:]

    out_fm = []
    seen = set()
    for line in fm_lines:
        key = line.split(":", 1)[0].strip()
        if key in drop:
            continue
        if key in set_:
            out_fm.append(f"{key}: {set_[key]}")
            seen.add(key)
        else:
            out_fm.append(line)
    # Append any set_ keys that weren't already present.
    for key, value in set_.items():
        if key not in seen and key not in drop:
            out_fm.append(f"{key}: {value}")

    if body is not None:
        body_text = body
    else:
        body_text = "\n".join(body_lines)

    return "---\n" + "\n".join(out_fm) + "\n---\n" + body_text


# --- Base case --------------------------------------------------------------


class VaultTestCase(unittest.TestCase):
    """Each test runs against a fresh temp vault via PAIOS_REPO_ROOT (06 §2.2)."""

    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.vault = self.root / "knowledge"
        for sub in VAULT_SUBDIRS:
            (self.vault / sub).mkdir(parents=True, exist_ok=True)
        self._prev_root = os.environ.get("PAIOS_REPO_ROOT")
        os.environ["PAIOS_REPO_ROOT"] = str(self.root)

    def tearDown(self):
        if self._prev_root is None:
            os.environ.pop("PAIOS_REPO_ROOT", None)
        else:
            os.environ["PAIOS_REPO_ROOT"] = self._prev_root
        self._tmp.cleanup()

    def write_note(self, folder, filename, text):
        """Write ``text`` to ``knowledge/<folder>/<filename>`` and return the path."""
        path = self.vault / folder / filename
        path.write_text(text, encoding="utf-8")
        return path

    # -- CLI invocation helpers --

    def run_cli(self, argv):
        """Dispatch ``memory.main(argv)``, capturing stdout/stderr.

        Returns ``(exit_code, stdout, stderr)``. Lets argparse SystemExit
        propagate is NOT done here — use ``assertRaises(SystemExit)`` directly
        for usage-error tests.
        """
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = memory.main(argv)
        return code, out.getvalue(), err.getvalue()


# --- 2.3 Frontmatter parser tests ------------------------------------------


class ParserTests(VaultTestCase):
    def test_parse_flat_key_value(self):
        path = self.write_note(
            "inbox", "n.md",
            "---\ntype: concept\ncreated: 2026-06-11\n---\n# T\n",
        )
        note = memory.parse_note(path)
        self.assertIsNone(note.parse_error)
        self.assertEqual(note.frontmatter["type"], "concept")
        self.assertIsInstance(note.frontmatter["type"], str)

    def test_parse_tags_list(self):
        path = self.write_note(
            "inbox", "n.md",
            "---\ntags: [concept, status/seed, theme/memory]\n---\n# T\n",
        )
        note = memory.parse_note(path)
        self.assertEqual(note.tags, ["concept", "status/seed", "theme/memory"])

    def test_parse_quoted_value_stripped(self):
        path = self.write_note(
            "inbox", "n.md",
            '---\nsource: "[[aois-deep-research-claude]]"\n---\n# T\n',
        )
        note = memory.parse_note(path)
        self.assertEqual(note.frontmatter["source"], "[[aois-deep-research-claude]]")

    def test_parse_missing_block_is_parse_error(self):
        # No leading '---' → parse_error is None (decided by verify), body captured.
        path = self.write_note("inbox", "n.md", "# Just a body\n\nText here.\n")
        note = memory.parse_note(path)
        self.assertIsNone(note.parse_error)
        self.assertIn("Just a body", note.body)
        self.assertEqual(note.frontmatter, {})

    def test_parse_malformed_block_is_parse_error(self):
        # Opening fence with no closing fence → parse_error set.
        path = self.write_note("inbox", "n.md", "---\ntype: concept\n# no close\n")
        note = memory.parse_note(path)
        self.assertIsNotNone(note.parse_error)

    def test_parse_body_after_frontmatter(self):
        path = self.write_note(
            "inbox", "n.md",
            "---\ntype: concept\n---\n# Heading\n\nThe body.\n",
        )
        note = memory.parse_note(path)
        self.assertIn("# Heading", note.body)
        self.assertIn("The body.", note.body)
        self.assertNotIn("type: concept", note.body)


# --- 2.4 slug() tests -------------------------------------------------------


class SlugTests(unittest.TestCase):
    def test_slug_normative_vectors(self):
        cases = {
            "Memory tiers": "memory-tiers",
            "RAG vs. GraphRAG": "rag-vs-graphrag",
            "What is an AI OS?": "what-is-an-ai-os",
            "  Leading/trailing  ": "leading-trailing",
        }
        for title, expected in cases.items():
            with self.subTest(title=title):
                self.assertEqual(memory.slug(title), expected)


# --- 2.5 capture tests ------------------------------------------------------


class CaptureTests(VaultTestCase):
    def test_capture_writes_required_core(self):
        code, _, _ = self.run_cli(
            ["capture", "--type", "concept", "--title", "Memory tiers",
             "--tags", "theme/memory", "a body"]
        )
        self.assertEqual(code, 0)
        note = memory.parse_note(self.vault / "inbox" / "memory-tiers.md")
        self.assertEqual(note.frontmatter["type"], "concept")
        self.assertEqual(note.frontmatter["created"],
                         datetime.date.today().isoformat())
        self.assertIn("status/seed", note.tags)
        self.assertIn("theme/memory", note.tags)

    def test_capture_auto_status_seed(self):
        code, _, _ = self.run_cli(
            ["capture", "--type", "concept", "--title", "No tags here"]
        )
        self.assertEqual(code, 0)
        note = memory.parse_note(self.vault / "inbox" / "no-tags-here.md")
        self.assertIn("status/seed", note.tags)

    def test_capture_no_title_field(self):
        self.run_cli(["capture", "--type", "concept", "--title", "Memory tiers"])
        note = memory.parse_note(self.vault / "inbox" / "memory-tiers.md")
        self.assertNotIn("title", note.frontmatter)

    def test_capture_writes_h1_equals_title(self):
        self.run_cli(["capture", "--type", "concept", "--title", "Memory tiers"])
        path = self.vault / "inbox" / "memory-tiers.md"
        note = memory.parse_note(path)
        h1 = memory.extract_h1(note.body)
        self.assertEqual(h1, "Memory tiers")
        self.assertEqual(memory.slug(h1), path.stem)

    def test_capture_path_is_inbox_slug(self):
        self.run_cli(["capture", "--type", "concept", "--title", "Memory tiers"])
        self.assertTrue((self.vault / "inbox" / "memory-tiers.md").exists())

    def test_capture_refuses_overwrite(self):
        self.run_cli(["capture", "--type", "concept", "--title", "Memory tiers"])
        original = (self.vault / "inbox" / "memory-tiers.md").read_text()
        code, _, err = self.run_cli(
            ["capture", "--type", "concept", "--title", "Memory tiers", "different"]
        )
        self.assertEqual(code, 1)
        self.assertIn("memory-tiers.md", err)
        self.assertEqual((self.vault / "inbox" / "memory-tiers.md").read_text(),
                         original)

    def test_capture_empty_slug_title_exit_1(self):
        code, _, err = self.run_cli(
            ["capture", "--type", "concept", "--title", "???"]
        )
        self.assertEqual(code, 1)
        self.assertIn("slug", err.lower())
        # No file written into inbox/.
        self.assertEqual(list((self.vault / "inbox").glob("*.md")), [])

    def test_capture_output_passes_verify(self):
        self.run_cli(["capture", "--type", "concept", "--title", "Memory tiers",
                      "--tags", "theme/memory", "a body"])
        path = self.vault / "inbox" / "memory-tiers.md"
        result = memory.verify_note(path)
        self.assertEqual(result.violations, [])
        self.assertTrue(result.passed)

    def test_capture_with_source_and_up_links(self):
        self.run_cli([
            "capture", "--type", "concept", "--title", "Memory tiers",
            "--source", "[[aois-deep-research-gpt]]", "--up", "[[Some MOC]]",
        ])
        path = self.vault / "inbox" / "memory-tiers.md"
        note = memory.parse_note(path)
        self.assertEqual(note.frontmatter["source"], "[[aois-deep-research-gpt]]")
        self.assertEqual(note.frontmatter["up"], "[[Some MOC]]")
        self.assertEqual(memory.verify_note(path).violations, [])


# --- 2.6 verify tests -------------------------------------------------------


class VerifyTests(VaultTestCase):
    def _codes(self, path):
        return {v.code for v in memory.verify_note(path).violations}

    def _verify_cli(self, path):
        return self.run_cli(["verify", str(path)])

    def test_verify_good_note_passes(self):
        path = self.write_note("inbox", "memory-tiers.md", GOOD_NOTE)
        code, out, _ = self._verify_cli(path)
        self.assertEqual(code, 0)
        self.assertEqual(memory.verify_note(path).violations, [])

    def test_verify_parse_error(self):
        path = self.write_note("inbox", "memory-tiers.md", "# No frontmatter\n\nbody\n")
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("PARSE_ERROR", self._codes(path))

    def test_verify_malformed_fence_parse_error(self):
        path = self.write_note("inbox", "memory-tiers.md",
                               "---\ntype: concept\n# Memory tiers\nno closing fence\n")
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("PARSE_ERROR", self._codes(path))

    def test_verify_missing_type(self):
        path = self.write_note("inbox", "memory-tiers.md",
                               mutate_good_note(drop=("type",)))
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("MISSING_TYPE", self._codes(path))

    def test_verify_bad_type(self):
        path = self.write_note("inbox", "memory-tiers.md",
                               mutate_good_note(set_={"type": "journal"}))
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("BAD_TYPE", self._codes(path))

    def test_verify_missing_tags(self):
        path = self.write_note("inbox", "memory-tiers.md",
                               mutate_good_note(drop=("tags",)))
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("MISSING_TAGS", self._codes(path))

    def test_verify_no_status_tag(self):
        path = self.write_note("inbox", "memory-tiers.md",
                               mutate_good_note(set_={"tags": "[concept, theme/memory]"}))
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("NO_STATUS_TAG", self._codes(path))

    def test_verify_missing_created(self):
        path = self.write_note("inbox", "memory-tiers.md",
                               mutate_good_note(drop=("created",)))
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("MISSING_CREATED", self._codes(path))

    def test_verify_no_h1(self):
        path = self.write_note("inbox", "memory-tiers.md",
                               mutate_good_note(body="\nNo heading here.\n"))
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("NO_H1", self._codes(path))

    def test_verify_slug_mismatch(self):
        # H1 'Memory tiers' but filename wrong-name.md.
        path = self.write_note("inbox", "wrong-name.md", GOOD_NOTE)
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("SLUG_MISMATCH", self._codes(path))

    def test_verify_folder_status(self):
        # status/seed is illegal in notes/ (allowed: developing/stable/open).
        path = self.write_note("notes", "memory-tiers.md", GOOD_NOTE)
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        self.assertIn("FOLDER_STATUS", self._codes(path))

    def test_verify_empty_file(self):
        path = self.write_note("inbox", "empty-file.md", "")
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        codes = self._codes(path)
        self.assertIn("PARSE_ERROR", codes)
        self.assertIn("NO_H1", codes)

    def test_verify_exempt_folder(self):
        # A frontmatter-less report in sources/ and a spaced-title MOC in maps/:
        # both exempt, no violations — exemption short-circuits BEFORE field checks
        # (a frontmatter-less report must NOT yield PARSE_ERROR).
        report = self.write_note("sources", "raw-report.md", "Just raw text, no frontmatter.\n")
        moc = self.write_note("maps", "Some Spaced MOC.md", "Map of content, spaced title.\n")
        for path in (report, moc):
            with self.subTest(path=path):
                result = memory.verify_note(path)
                self.assertTrue(result.exempt)
                self.assertEqual(result.violations, [])
                code, out, _ = self._verify_cli(path)
                self.assertEqual(code, 0)
                self.assertIn("exempt", out)

    def test_verify_reports_all_violations(self):
        # Multiple failures at once (non-empty frontmatter so field checks run,
        # not short-circuited by PARSE_ERROR): no type, no status tag, no
        # created, no H1 — verify enumerates every applicable code (00 §7).
        path = self.write_note(
            "inbox", "memory-tiers.md",
            mutate_good_note(drop=("type", "created"),
                             set_={"tags": "[theme/memory]"},
                             body="\nNo heading.\n"),
        )
        code, _, _ = self._verify_cli(path)
        self.assertEqual(code, 1)
        codes = self._codes(path)
        self.assertIn("MISSING_TYPE", codes)
        self.assertIn("NO_STATUS_TAG", codes)
        self.assertIn("MISSING_CREATED", codes)
        self.assertIn("NO_H1", codes)


# --- 2.7 recall tests -------------------------------------------------------


class RecallTests(VaultTestCase):
    def _seed_good(self):
        self.write_note("inbox", "memory-tiers.md", GOOD_NOTE)

    def test_recall_matches_query_in_title(self):
        self._seed_good()
        code, out, _ = self.run_cli(["recall", "tiers"])
        self.assertEqual(code, 0)
        self.assertIn("memory-tiers.md", out)

    def test_recall_matches_query_in_tags(self):
        self._seed_good()
        code, out, _ = self.run_cli(["recall", "theme/memory"])
        self.assertEqual(code, 0)
        self.assertIn("memory-tiers.md", out)

    def test_recall_matches_query_in_body(self):
        self._seed_good()
        code, out, _ = self.run_cli(["recall", "archival"])
        self.assertEqual(code, 0)
        self.assertIn("memory-tiers.md", out)

    def test_recall_case_insensitive(self):
        self._seed_good()
        code, out, _ = self.run_cli(["recall", "TIERS"])
        self.assertEqual(code, 0)
        self.assertIn("memory-tiers.md", out)

    def test_recall_filter_by_tag(self):
        self._seed_good()
        # A note without status/seed in notes/.
        self.write_note("notes", "other.md",
                        "---\ntype: concept\ntags: [concept, status/stable]\n"
                        "created: 2026-06-11\n---\n# Other\n")
        code, out, _ = self.run_cli(["recall", "--tag", "status/seed"])
        self.assertEqual(code, 0)
        self.assertIn("memory-tiers.md", out)
        self.assertNotIn("other.md", out)

    def test_recall_filter_by_type(self):
        self._seed_good()
        self.write_note("inbox", "a-q.md",
                        "---\ntype: question\ntags: [question, status/seed]\n"
                        "created: 2026-06-11\n---\n# A q\n")
        code, out, _ = self.run_cli(["recall", "--type", "question"])
        self.assertEqual(code, 0)
        self.assertIn("a-q.md", out)
        self.assertNotIn("memory-tiers.md", out)

    def test_recall_filter_by_status(self):
        self._seed_good()
        self.write_note("notes", "stable-note.md",
                        "---\ntype: concept\ntags: [concept, status/stable]\n"
                        "created: 2026-06-11\n---\n# Stable note\n")
        code, out, _ = self.run_cli(["recall", "--status", "stable"])
        self.assertEqual(code, 0)
        self.assertIn("stable-note.md", out)
        self.assertNotIn("memory-tiers.md", out)

    def test_recall_no_match_exit_zero(self):
        self._seed_good()
        code, out, err = self.run_cli(["recall", "zzznotpresent"])
        self.assertEqual(code, 0)
        # Lexical-only: a nonsense query matches nothing -> 'no results', empty
        # stdout. On the embedding lane semantic.cosine_topk returns top-K
        # candidates with no similarity floor, so the fused result set is never
        # empty; the no-match guarantee only holds when semantic recall is off.
        if not SEMANTIC_AVAILABLE:
            self.assertIn("no results", err)
            self.assertEqual(out.strip(), "")

    def test_recall_skips_unparseable_note(self):
        self._seed_good()
        # Malformed note: opening fence, no closing fence.
        self.write_note("inbox", "broken.md", "---\ntype: concept\nno close\n")
        code, out, err = self.run_cli(["recall", "tiers"])
        self.assertEqual(code, 0)
        self.assertIn("memory-tiers.md", out)
        self.assertIn("warning", err.lower())
        self.assertIn("broken.md", err)

    def test_recall_walks_exempt_folders(self):
        # Exempt folders (sources/maps) are out of the default scope; --include-sources widens it.
        self.write_note("sources", "a-report.md",
                        "Raw report mentioning quasar findings.\n")
        self.write_note("maps", "A Map.md", "MOC mentioning quasar links.\n")
        code, out, _ = self.run_cli(["recall", "quasar", "--include-sources"])
        self.assertEqual(code, 0)
        self.assertIn("a-report.md", out)
        self.assertIn("A Map.md", out)

    def test_recall_output_line_format(self):
        self._seed_good()
        code, out, _ = self.run_cli(["recall", "tiers"])
        self.assertEqual(code, 0)
        line = next(ln for ln in out.splitlines() if "memory-tiers.md" in ln)
        # New cited format: {path}  — {title}  [{status}]
        self.assertRegex(line, r".+  — .+  \[status/seed\]")

    def test_recall_output_no_status_shows_question_mark(self):
        # Parseable note without a status/* tag → [?].
        self.write_note("inbox", "no-status.md",
                        "---\ntype: concept\ntags: [concept, theme/memory]\n"
                        "created: 2026-06-11\n---\n# No status\n")
        code, out, _ = self.run_cli(["recall", "status"])
        self.assertEqual(code, 0)
        line = next(ln for ln in out.splitlines() if "no-status.md" in ln)
        self.assertTrue(line.endswith("[?]"), line)

    def test_recall_output_path_is_repo_relative(self):
        self._seed_good()
        code, out, _ = self.run_cli(["recall", "tiers"])
        self.assertEqual(code, 0)
        line = next(ln for ln in out.splitlines() if "memory-tiers.md" in ln)
        path_part = line.split("  — ")[0]
        self.assertFalse(path_part.startswith("/"))
        self.assertFalse(path_part.startswith("~"))
        self.assertEqual(path_part, str(Path("knowledge") / "inbox" / "memory-tiers.md"))

    def test_recall_no_args_lists_all(self):
        self._seed_good()
        self.write_note("notes", "second.md",
                        "---\ntype: concept\ntags: [concept, status/stable]\n"
                        "created: 2026-06-11\n---\n# Second\n")
        code, out, _ = self.run_cli(["recall"])
        self.assertEqual(code, 0)
        self.assertIn("memory-tiers.md", out)
        self.assertIn("second.md", out)

    def test_recall_empty_vault_exit_zero(self):
        code, out, err = self.run_cli(["recall"])
        self.assertEqual(code, 0)
        self.assertIn("no results", err)
        self.assertEqual(out.strip(), "")


# --- 2.8 Exit-code assertions (cross-cutting) -------------------------------


class ExitCodeTests(VaultTestCase):
    def test_usage_error_exit_2(self):
        # verify with no path → argparse usage error → SystemExit(2).
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as cm:
                memory.main(["verify"])
        self.assertEqual(cm.exception.code, 2)

    def test_invalid_type_exit_2(self):
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as cm:
                memory.main(["capture", "--type", "journal", "--title", "X"])
        self.assertEqual(cm.exception.code, 2)

    def test_unknown_subcommand_exit_2(self):
        with contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit) as cm:
                memory.main(["frobnicate"])
        self.assertEqual(cm.exception.code, 2)


if __name__ == "__main__":
    unittest.main()
