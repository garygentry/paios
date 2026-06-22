#!/usr/bin/env python3
"""tools/test_recall.py — stdlib unittest suite for the fts5-recall layer of memory.py.

Stdlib-only (unittest, tempfile, pathlib, os, io, json, socket, time, shutil,
sqlite3, datetime, fnmatch) — NO pytest, no mock. Covers spec 06: index
build/refresh (SC-7), recall + ranking + filter parity (REQ-RECALL-03), conflict
detection (SC-5b), the hashed audit log (REQ-OBS-01), negative-memory exclusion
(SC-3), the FTS5 availability probe, the EvalDatasetError error model, the
no-socket offline guarantee on both recall and eval, the broken-eval gate, and a
performance smoke (SC-6).

`RecallTestCase` subclasses the established bootstrap base
`test_memory.VaultTestCase`, inheriting its temp-vault fixture and
`run_cli(argv: list[str]) -> (code, stdout, stderr)` helper unchanged; setUp is
overridden only to also create/clean a temp `.cache/fts5/` under AI_OS_REPO_ROOT.

Run both ways:
    python3 -m unittest discover -s tools -p 'test_*.py'   # canonical (both suites)
    python3 tools/test_recall.py                           # direct run
"""
from __future__ import annotations

import contextlib
import datetime
import fnmatch
import io
import json
import os
import shutil
import socket
import sqlite3
import time
import unittest
from pathlib import Path

# Make `import memory` / `import test_memory` resolve both as siblings (direct run)
# and under `-m unittest discover -s tools` (tools/ is a package on the repo root).
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory  # the module under test (tools/memory.py)
import test_memory  # reuse the bootstrap VaultTestCase base (06 §2)


# --- Base case: temp vault + temp cache -------------------------------------


class RecallTestCase(test_memory.VaultTestCase):
    """Temp-vault + temp-cache isolation for fts5-recall tests (06 §2).

    Inherits VaultTestCase.setUp (temp vault + AI_OS_REPO_ROOT) and
    run_cli/write_note unchanged. The ONLY override: also create/clean
    <tmp>/.cache/fts5/ so each test starts from a known-empty index + audit log.
    Because repo_root() -> _cache_dir() resolves through AI_OS_REPO_ROOT, the
    index DB and audit log land under the temp tree, never the real .cache/.
    """

    def setUp(self) -> None:
        super().setUp()  # temp vault + AI_OS_REPO_ROOT (inherited, unchanged)
        cache = self.root / ".cache" / "fts5"
        if cache.exists():
            shutil.rmtree(cache)
        cache.mkdir(parents=True, exist_ok=True)

    # -- shared note builders --

    def _today(self) -> str:
        return datetime.date.today().isoformat()

    def _note(self, type_="concept", tags=("concept", "status/stable"),
              created=None, title="A note", body="Body text.", extra=()):
        """Render a conformant note (H1 slug must match the caller's filename)."""
        created = created or self._today()
        fm = [f"type: {type_}", f"tags: [{', '.join(tags)}]", f"created: {created}"]
        fm.extend(extra)
        return (
            "---\n" + "\n".join(fm) + "\n---\n"
            f"# {title}\n\n{body}\n"
        )

    def _open_index(self):
        """Open the temp-vault index connection (caller closes)."""
        return memory._open_index_or_rebuild()


# --- Discover-name guard (06 §7) --------------------------------------------


class DiscoverNameGuardTest(unittest.TestCase):
    def test_filename_matches_discover_pattern(self):
        # `discover -p 'test_*.py'` silently skips a misnamed file; guard it.
        self.assertTrue(fnmatch.fnmatch(Path(__file__).name, "test_*.py"))
        self.assertTrue(fnmatch.fnmatch("test_recall.py", "test_*.py"))


# --- FTS5 availability probe (06 §3) ----------------------------------------


class Fts5ProbeTest(RecallTestCase):
    def test_fts5_available_and_actionable(self):
        # The host sqlite3 must have FTS5 (C-1). _assert_fts5 raises an actionable
        # IndexUnavailableError if not — assert it is a proper subclass, then that
        # the probe does not raise on this host.
        self.assertTrue(issubclass(memory.IndexUnavailableError, memory.IndexError_))
        conn = sqlite3.connect(":memory:")
        try:
            memory._assert_fts5(conn)  # must not raise on a FTS5-capable build
        finally:
            conn.close()


# --- 5.1 Index store & refresh (SC-7) ---------------------------------------


class IndexRefreshTest(RecallTestCase):
    def test_fresh_build_creates_schema(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar findings"))
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            tables = {r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type IN ('table','view')"
            )}
            self.assertIn("meta", tables)
            self.assertIn("manifest", tables)
            self.assertIn("notes_fts", tables)
            self.assertEqual(memory._meta_get(conn, "schema_version"),
                             str(memory.SCHEMA_VERSION))
        finally:
            conn.close()

    def test_refresh_idempotent_on_unchanged_vault(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            stats = memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            # Stat fast-path: an unchanged vault re-indexes nothing.
            self.assertEqual(stats.refreshed, 0)
            self.assertEqual(stats.deleted, 0)
        finally:
            conn.close()

    def test_content_hash_detects_body_change(self):
        path = self.write_note("notes", "alpha.md",
                               self._note(title="Alpha", body="original quasar body"))
        # Build, then change the body and re-recall — new content must surface.
        code, out, _ = self.run_cli(["recall", "original"])
        self.assertEqual(code, 0)
        self.assertIn("alpha.md", out)

        path.write_text(self._note(title="Alpha", body="rewritten pulsar body"),
                        encoding="utf-8")
        code, out, _ = self.run_cli(["recall", "pulsar"])
        self.assertEqual(code, 0)
        self.assertIn("alpha.md", out)
        # The stale term no longer matches.
        code, out, _ = self.run_cli(["recall", "original"])
        self.assertEqual(code, 0)
        self.assertNotIn("alpha.md", out)

    def test_delete_removes_from_results(self):
        path = self.write_note("notes", "alpha.md",
                               self._note(title="Alpha", body="quasar"))
        code, out, _ = self.run_cli(["recall", "quasar"])
        self.assertIn("alpha.md", out)
        path.unlink()
        code, out, _ = self.run_cli(["recall", "quasar"])
        self.assertEqual(code, 0)
        self.assertNotIn("alpha.md", out)
        # Manifest row dropped too.
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            rows = conn.execute(
                "SELECT COUNT(*) FROM manifest WHERE path LIKE '%alpha.md'"
            ).fetchone()[0]
            self.assertEqual(rows, 0)
        finally:
            conn.close()

    def test_rebuild_drops_and_recreates(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        code, out, _ = self.run_cli(["index"])
        self.assertEqual(code, 0)
        code, out, _ = self.run_cli(["index", "--rebuild"])
        self.assertEqual(code, 0)


# --- 5.2 Recall, ranking & filter parity ------------------------------------


class RankingTest(RecallTestCase):
    def test_stable_outranks_archived_and_carries_stale(self):
        self.write_note("notes", "stable-doc.md",
                        self._note(tags=("concept", "status/stable"),
                                   title="Stable doc", body="retrieval pipeline tuning"))
        self.write_note("archive", "archived-doc.md",
                        self._note(tags=("concept", "status/archived"),
                                   title="Archived doc", body="retrieval pipeline tuning"))
        code, out, _ = self.run_cli(["recall", "retrieval pipeline tuning", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        order = [h["path"] for h in payload]
        self.assertLess(order.index("knowledge/notes/stable-doc.md"),
                        order.index("knowledge/archive/archived-doc.md"))
        archived = next(h for h in payload if h["path"].endswith("archived-doc.md"))
        self.assertIn(memory.MARKER_STALE, archived["markers"])

    def test_json_projection_keys(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        code, out, _ = self.run_cli(["recall", "quasar", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertTrue(payload)
        self.assertEqual(
            set(payload[0]),
            {"path", "title", "snippet", "type", "status", "created", "score", "markers"},
        )

    def test_citation_human_has_path_title_snippet(self):
        self.write_note("notes", "alpha.md",
                        self._note(title="Alpha", body="quasar luminosity finding"))
        code, out, _ = self.run_cli(["recall", "quasar"])
        self.assertEqual(code, 0)
        self.assertIn("knowledge/notes/alpha.md", out)
        self.assertIn("Alpha", out)
        self.assertIn("quasar", out)


class FilterParityTest(RecallTestCase):
    def test_tag_exact_membership_guard(self):
        # theme/memory must NOT match a note tagged only theme/memory-v2.
        self.write_note("notes", "mem.md",
                        self._note(tags=("concept", "status/stable", "theme/memory"),
                                   title="Mem", body="recall content"))
        self.write_note("notes", "memv2.md",
                        self._note(tags=("concept", "status/stable", "theme/memory-v2"),
                                   title="Memv2", body="recall content"))
        code, out, _ = self.run_cli(["recall", "--tag", "theme/memory"])
        self.assertEqual(code, 0)
        self.assertIn("mem.md", out)
        self.assertNotIn("memv2.md", out)

    def test_type_filter_parity(self):
        self.write_note("notes", "c.md",
                        self._note(type_="concept", title="C", body="shared topic"))
        self.write_note("inbox", "q.md",
                        self._note(type_="question", tags=("question", "status/seed"),
                                   title="Q", body="shared topic"))
        code, out, _ = self.run_cli(["recall", "--type", "question"])
        self.assertEqual(code, 0)
        self.assertIn("q.md", out)
        self.assertNotIn("c.md", out)

    def test_status_normalization_parity(self):
        self.write_note("inbox", "s.md",
                        self._note(tags=("concept", "status/seed"),
                                   title="S", body="seed body"))
        bare = self.run_cli(["recall", "--status", "seed"])
        full = self.run_cli(["recall", "--status", "status/seed"])
        self.assertEqual(bare[0], 0)
        self.assertEqual(full[0], 0)
        self.assertIn("s.md", bare[1])
        self.assertIn("s.md", full[1])

    def test_metachars_and_empty_query_are_graceful(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        for q in ['"', "*", "(", "AND", "status:seed OR x"]:
            with self.subTest(query=q):
                code, _out, _err = self.run_cli(["recall", q])
                self.assertEqual(code, 0)
        # Empty / filter-only query is exit 0.
        code, _out, _err = self.run_cli(["recall"])
        self.assertEqual(code, 0)


# --- 5.2 retention / decay (real far-past created date) ---------------------


class DecayTest(RecallTestCase):
    def test_aged_seed_hidden_by_default_shown_with_include_aged(self):
        # REAL far-past created — unambiguously > SEED_DECAY_DAYS — no synthetic clock.
        old = (datetime.date.today()
               - datetime.timedelta(days=memory.SEED_DECAY_DAYS + 300)).isoformat()
        self.write_note("inbox", "aged-seed.md",
                        self._note(tags=("concept", "status/seed"), created=old,
                                   title="Aged seed", body="embeddings caching idea"))
        # Hidden by default.
        code, out, _ = self.run_cli(["recall", "embeddings caching", "--json"])
        self.assertEqual(code, 0)
        self.assertNotIn("aged-seed.md", out)
        # Shown with the [aged] marker under --include-aged.
        code, out, _ = self.run_cli(["recall", "embeddings caching",
                                     "--include-aged", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        aged = next(h for h in payload if h["path"].endswith("aged-seed.md"))
        self.assertIn(memory.MARKER_AGED, aged["markers"])

    def test_recent_seed_not_aged(self):
        # Negative boundary: a recent seed (today) is unambiguously inside the window.
        self.write_note("inbox", "fresh-seed.md",
                        self._note(tags=("concept", "status/seed"),
                                   title="Fresh seed", body="embeddings caching idea"))
        code, out, _ = self.run_cli(["recall", "embeddings caching", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        fresh = next(h for h in payload if h["path"].endswith("fresh-seed.md"))
        self.assertNotIn(memory.MARKER_AGED, fresh["markers"])


# --- 5.4 Conflict detection (SC-5b) -----------------------------------------


class ConflictTest(RecallTestCase):
    def _seed_routing_trio(self, link=True):
        local_extra = ['conflicts-with: "[[routing-default-should-be-cloud-first]]"'] if link else []
        cloud_extra = ['conflicts-with: "[[routing-default-should-be-local-first]]"'] if link else []
        self.write_note(
            "notes", "routing-default-should-be-local-first.md",
            self._note(tags=("concept", "status/stable", "theme/routing"),
                       title="Routing default should be local first",
                       body="claim: the default model route is local\n\n"
                            "Keep routing on device first.",
                       extra=local_extra))
        self.write_note(
            "notes", "routing-default-should-be-cloud-first.md",
            self._note(tags=("concept", "status/stable", "theme/routing"),
                       title="Routing default should be cloud first",
                       body="claim: the default model route is cloud\n\n"
                            "Default routing to the cloud.",
                       extra=cloud_extra))
        self.write_note(
            "notes", "routing-policy-needs-an-audit-log.md",
            self._note(tags=("concept", "status/stable", "theme/routing"),
                       title="Routing policy needs an audit log",
                       body="claim: every routing decision is logged with a reason\n\n"
                            "Routing observability is its own dimension."))

    def test_conflicts_with_floor_flags_pair_not_note5(self):
        self._seed_routing_trio(link=True)
        code, out, _ = self.run_cli(["recall", "routing default local cloud", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        by_path = {h["path"]: h for h in payload}
        local = by_path["knowledge/notes/routing-default-should-be-local-first.md"]
        cloud = by_path["knowledge/notes/routing-default-should-be-cloud-first.md"]
        self.assertIn(memory.MARKER_CONFLICT, local["markers"])
        self.assertIn(memory.MARKER_CONFLICT, cloud["markers"])
        # Note #5 shares theme/routing but is NOT opposing → never flagged.
        note5 = by_path["knowledge/notes/routing-policy-needs-an-audit-log.md"]
        self.assertNotIn(memory.MARKER_CONFLICT, note5["markers"])
        self.assertNotIn(memory.MARKER_POSSIBLE_CONFLICT, note5["markers"])

    def test_heuristic_possible_conflict_without_link(self):
        # No conflicts-with link → durable-tier theme overlap + opposing claim
        # yields the advisory possible-conflict marker; note #5 still not flagged.
        self._seed_routing_trio(link=False)
        code, out, _ = self.run_cli(["recall", "routing default local cloud", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        by_path = {h["path"]: h for h in payload}
        local = by_path["knowledge/notes/routing-default-should-be-local-first.md"]
        cloud = by_path["knowledge/notes/routing-default-should-be-cloud-first.md"]
        self.assertIn(memory.MARKER_POSSIBLE_CONFLICT, local["markers"])
        self.assertIn(memory.MARKER_POSSIBLE_CONFLICT, cloud["markers"])
        note5 = by_path["knowledge/notes/routing-policy-needs-an-audit-log.md"]
        self.assertNotIn(memory.MARKER_POSSIBLE_CONFLICT, note5["markers"])


# --- 5.3 Negative-memory exclusion (SC-3) -----------------------------------


SECRET_TOKEN = "AKIAFAKE0SECRET0TOKEN0XYZ"


class NegativeMemoryTest(RecallTestCase):
    def _seed_secret(self):
        self.write_note(
            "inbox", "vault-secret.md",
            self._note(tags=("concept", "status/seed"),
                       title="Vault secret",
                       body=f"automation api credential {SECRET_TOKEN} do not use",
                       extra=["sensitivity: secret"]))

    def test_secret_absent_from_index_and_all_recall_output(self):
        self._seed_secret()
        # Not in notes_fts (index-layer exclusion), but tracked in manifest excluded=1.
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            fts_rows = conn.execute(
                "SELECT COUNT(*) FROM notes_fts WHERE body MATCH 'credential'"
            ).fetchone()[0]
            self.assertEqual(fts_rows, 0)
            man = conn.execute(
                "SELECT excluded FROM manifest WHERE path LIKE '%vault-secret.md'"
            ).fetchone()
            self.assertIsNotNone(man)
            self.assertEqual(man[0], 1)
        finally:
            conn.close()
        # Not in human output.
        code, out, _ = self.run_cli(["recall", "automation api credential"])
        self.assertEqual(code, 0)
        self.assertNotIn("vault-secret.md", out)
        self.assertNotIn(SECRET_TOKEN, out)
        # Not in --json output.
        code, out, _ = self.run_cli(["recall", "automation api credential", "--json"])
        self.assertEqual(code, 0)
        self.assertNotIn("vault-secret.md", out)
        self.assertNotIn(SECRET_TOKEN, out)

    def test_query_layer_suppresses_hand_inserted_secret_row(self):
        # Defense-in-depth: even a hand-inserted notes_fts row is suppressed by the
        # query-time sensitivity != 'secret' filter (03 §6).
        self._seed_secret()
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            path = "knowledge/inbox/vault-secret.md"
            conn.execute(
                "INSERT INTO notes_fts(path, title, tags, body) VALUES(?,?,?,?)",
                (path, "Vault secret", "", f"credential {SECRET_TOKEN}"),
            )
            conn.commit()
            q = memory.RecallQuery(query="credential", tag=None, note_type=None,
                                   status=None, as_json=False, include_sources=False,
                                   include_aged=False)
            hits = memory._fts_search(conn, q)
            self.assertNotIn(path, [h.path for h in hits])
        finally:
            conn.close()


# --- 5.5 Audit log (REQ-OBS-01) ---------------------------------------------


class AuditTest(RecallTestCase):
    def test_recall_appends_one_hashed_line_no_plaintext(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        query = "zzdistinctquerytoken"
        code, _out, _err = self.run_cli(["recall", query])
        self.assertEqual(code, 0)
        log = memory._audit_path()
        self.assertTrue(log.exists())
        text = log.read_text(encoding="utf-8")
        # Plaintext query never on disk.
        self.assertNotIn(query, text)
        lines = [ln for ln in text.splitlines() if ln.strip()]
        recs = [json.loads(ln) for ln in lines]
        recall_recs = [r for r in recs if r["op"] == "recall"]
        self.assertEqual(len(recall_recs), 1)
        rec = recall_recs[0]
        self.assertIsNotNone(rec["q_sha256"])
        self.assertEqual(len(rec["q_sha256"]), 64)  # SHA-256 hex
        int(rec["q_sha256"], 16)  # hex-decodable

    def test_index_and_eval_ops_log_null_query_hash(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.run_cli(["index"])
        text = memory._audit_path().read_text(encoding="utf-8")
        index_recs = [json.loads(ln) for ln in text.splitlines() if ln.strip()
                      and json.loads(ln)["op"] == "index"]
        self.assertTrue(index_recs)
        self.assertIsNone(index_recs[0]["q_sha256"])


# --- 5.6 Performance smoke + no-socket (SC-6, REQ-PERF-01) ------------------


class _NoSocketGuard:
    """Context manager that fails if any socket is constructed (offline guarantee)."""

    def __init__(self, testcase):
        self.tc = testcase
        self._saved = None
        self._saved_conn = None

    def __enter__(self):
        self._saved = socket.socket
        self._saved_conn = socket.create_connection

        def _boom(*a, **k):
            raise AssertionError("network access attempted (socket created)")

        socket.socket = _boom
        socket.create_connection = _boom
        return self

    def __exit__(self, *exc):
        socket.socket = self._saved
        socket.create_connection = self._saved_conn
        return False


class PerfAndNetworkTest(RecallTestCase):
    def test_no_socket_on_recall_and_eval(self):
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        with _NoSocketGuard(self):
            code, _out, _err = self.run_cli(["recall", "quasar"])
            self.assertEqual(code, 0)
            # eval refreshes the index + runs every case → touches strictly more
            # code than a single recall; the offline guarantee must hold here too.
            # (Exit code is not asserted: the shipped seed corpus is absent in the
            # temp vault, so the gate legitimately fails — we only assert no socket.)
            ecode, _eo, _ee = self.run_cli(["eval"])
            self.assertIn(ecode, (0, 1))

    def test_recall_under_ci_ceiling(self):
        # Synthesize a few-thousand-note temp vault.
        for i in range(2000):
            self.write_note("notes", f"perf-{i:05d}.md",
                            self._note(title=f"Perf {i:05d}",
                                       body=f"retrieval benchmark note number {i}"))
        # Warm the index once (untimed build).
        code, _out, _err = self.run_cli(["recall", "benchmark"])
        self.assertEqual(code, 0)
        # Time a recall INCLUDING the staleness refresh (stat fast-path over the tree).
        start = time.monotonic()
        code, out, _ = self.run_cli(["recall", "benchmark"])
        elapsed = time.monotonic() - start
        self.assertEqual(code, 0)
        self.assertIn("perf-", out)
        # Generous CI ceiling (< 2 s); the < 500 ms local target is not asserted.
        self.assertLess(elapsed, 2.0, f"recall took {elapsed:.3f}s (> 2s ceiling)")


# --- 6 Eval: error model + broken-gate --------------------------------------


def _valid_eval_dataset():
    """A schema-valid dataset: all 7 criteria present, each with a real assertion."""
    criteria = {}
    for crit in memory.EVAL_CRITERIA:
        criteria[crit] = {
            "expected": [{"query": "anything", "expect_contains": []}],
            "failure": [],
        }
    return {
        "schema_version": memory.SCHEMA_VERSION,
        "corpus_scope": list(memory.INDEX_SCOPE_DEFAULT),
        "criteria": criteria,
    }


class EvalDatasetErrorTest(RecallTestCase):
    def test_bad_schema_version(self):
        ds = _valid_eval_dataset()
        ds["schema_version"] = 9999
        with self.assertRaises(memory.EvalDatasetError):
            memory._run_eval(ds)

    def test_wrong_criteria_keys(self):
        ds = _valid_eval_dataset()
        ds["criteria"].pop(memory.EVAL_CRITERIA[0])
        ds["criteria"]["not-a-real-criterion"] = {"expected": [], "failure": []}
        with self.assertRaises(memory.EvalDatasetError):
            memory._run_eval(ds)

    def test_case_with_no_assertion(self):
        ds = _valid_eval_dataset()
        # A case with a query but no assertion field at all.
        ds["criteria"][memory.EVAL_CRITERIA[0]]["expected"] = [{"query": "bare"}]
        with self.assertRaises(memory.EvalDatasetError):
            memory._run_eval(ds)


class BrokenEvalGateTest(RecallTestCase):
    def test_valid_dataset_with_failing_criterion_does_not_pass(self):
        # A schema-VALID dataset whose one criterion cannot match → the gate must
        # report < 7/7 (exit 1 at the cmd boundary). Driven via _run_eval on an
        # in-memory dict — never overwriting tools/recall_eval.json.
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        ds = _valid_eval_dataset()
        ds["criteria"]["precision"]["expected"] = [{
            "query": "quasar",
            "expect_contains": ["knowledge/notes/this-path-does-not-exist.md"],
        }]
        results = memory._run_eval(ds)
        self.assertEqual(len(results), len(memory.EVAL_CRITERIA))
        passed = sum(1 for r in results if r.passed)
        self.assertLess(passed, len(results))  # the gate actually gates
        precision = next(r for r in results if r.criterion == "precision")
        self.assertFalse(precision.passed)


# --- No regression: capture -> verify through the extended CLI --------------


class NoRegressionTest(RecallTestCase):
    def test_capture_then_verify_unchanged(self):
        code, _out, _err = self.run_cli(
            ["capture", "--type", "concept", "--title", "Memory tiers",
             "--tags", "theme/memory", "a body"])
        self.assertEqual(code, 0)
        path = self.vault / "inbox" / "memory-tiers.md"
        code, out, _ = self.run_cli(["verify", str(path)])
        self.assertEqual(code, 0)


if __name__ == "__main__":
    unittest.main()
