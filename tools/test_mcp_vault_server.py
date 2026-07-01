"""Tests for the MCP vault server (mcp_vault_server.py) — two-lane design.

Mirrors the shipped two-lane pattern in tools/test_semantic.py: a core lane that runs
everywhere (MCP SDK absent) exercising the server's pure logic via direct calls + injected
stubs, and a protocol lane gated by @unittest.skipUnless(MCP_AVAILABLE, ...) that needs the
real SDK. Stdlib unittest only — no pytest, no mock, no third-party runner. See spec
05-testing-strategy. This file also holds the memory.py-seam tests (§4) the feature added.

Foundation test classes live here (item 002); later items ADD their own classes to this file.
"""

from __future__ import annotations

import importlib.util  # noqa: F401 (documented stdlib-import floor)
import json
import time
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory  # stdlib-pure; always importable (00 §1)
import test_memory  # noqa: F401  (VaultTestCase base — temp-vault fixture, §5)
import test_recall  # noqa: F401  (RecallTestCase — provides the _note(...) builder, §5)

# The module under test. Its top-level MCP-SDK import is wrapped in try/except (00 §1), so
# this import SUCCEEDS even with the SDK absent — that is the whole point of the seam.
import mcp_vault_server as mvs

# Lane gate: read MCP_AVAILABLE straight from the module under test — the SAME flag the
# server uses, so the test lane == the production lane (00 §1). Do NOT re-probe.
MCP_AVAILABLE = mvs.MCP_AVAILABLE


# ---------------------------------------------------------------------------
# 5. Fixtures, factories & helpers
# ---------------------------------------------------------------------------
def _inject_fake_recall(testcase, *, results, semantic_used):
    """Monkeypatch recall_with_meta to a deterministic, build-free stub (core lane).

    Returns (results, fake_stats, semantic_used) — the exact tuple shape recall_with_meta
    returns (01 §3.1). O(1): no index, no model, no I/O. Patches BOTH memory.recall_with_meta
    and mvs.recall_with_meta (the server imported it by name, 00 §1). Restored via addCleanup.
    """
    stats = _fake_index_stats()

    def _fake(query, *, tag=None, type=None, status=None,
              scope=memory.INDEX_SCOPE_DEFAULT, include_aged=False):
        return (list(results), stats, semantic_used)

    testcase.addCleanup(setattr, memory, "recall_with_meta", memory.recall_with_meta)
    testcase.addCleanup(setattr, mvs, "recall_with_meta", mvs.recall_with_meta)
    memory.recall_with_meta = _fake
    mvs.recall_with_meta = _fake


def _fake_hit(path):
    """A minimal valid 9-key RecallResult (00 §2) for a given lifecycle-relative path.

    Real recall paths are repo-relative and rooted at the vault dir (e.g.
    "knowledge/notes/x.md", memory.py:316), so the vault-root prefix is prepended here to
    match production data — this is what actually exercises filter_hits_to_scope's prefix
    stripping (04 §4). Callers pass the lifecycle-relative path, e.g. "notes/ok.md".
    """
    if path and not path.startswith("knowledge/"):
        path = f"knowledge/{path}"
    return {"path": path, "title": "T", "snippet": "s", "type": "concept",
            "status": "seed", "created": "2026-06-01", "score": 1.0,
            "markers": [], "origin": "lexical"}


def _fake_index_stats():
    """A frozen IndexStats (00 §2) for status / recall stubs — fresh, no exclusions."""
    return memory.IndexStats(indexed=1, refreshed=0, deleted=0, skipped_exempt=0,
                             skipped_secret=0, built_at=1_700_000_000.0,
                             scope=memory.INDEX_SCOPE_DEFAULT)


class _Spy:
    def __init__(self):
        self.calls = 0
        self.last = None


def _spy_audit(testcase):
    """Capture memory._audit(op, query, hits, scope) calls (SC-5 / OQ-T4) without writing a file.

    Patches BOTH memory._audit and the server's mvs._audit binding (imported by name, 00 §1).
    Records op/hits/scope in spy.last so AuditMarkerTest / LimitSliceTest can assert the marker
    and the post-slice served count.
    """
    spy = _Spy()

    def _fake_audit(op, query, hits, scope):
        spy.calls += 1
        spy.last = {"op": op, "hits": hits, "scope": scope}

    testcase.addCleanup(setattr, memory, "_audit", memory._audit)
    testcase.addCleanup(setattr, mvs, "_audit", mvs._audit)
    memory._audit = _fake_audit
    mvs._audit = _fake_audit
    return spy


def _spy(testcase, obj, name, *, returns):
    """Generic call-counting stub: patch obj.name to a fn returning `returns`, count calls."""
    spy = _Spy()
    original = getattr(obj, name)

    def _fake(*a, **k):
        spy.calls += 1
        return returns

    testcase.addCleanup(setattr, obj, name, original)
    setattr(obj, name, _fake)
    return spy


class MCPVaultTestCase(test_recall.RecallTestCase):
    """Temp-vault isolation for MCP-server tests (mirrors test_semantic.SemanticTestCase, §2).

    Subclasses test_recall.RecallTestCase (itself a test_memory.VaultTestCase) so it inherits
    the PAIOS_REPO_ROOT-isolated TemporaryDirectory fixture, the knowledge/{inbox,notes,archive,
    sources,maps}/ tree, AND the _note(...) note builder the §4 seam tests need. Inherited helpers
    used unchanged: write_note(folder, filename, text), run_cli(argv: list[str]) -> (code, out,
    err), _note(...). run_cli takes a LIST (test_recall convention).
    """
    # No new setUp needed: VaultTestCase already isolates the vault per test.


# ---------------------------------------------------------------------------
# 3.0 Discover-name guard (mirror test_semantic.DiscoverNameGuardTest)
# ---------------------------------------------------------------------------
class DiscoverNameGuardTest(unittest.TestCase):
    def test_filename_matches_discover_pattern(self):
        # The file MUST match the unittest discover pattern so testCommand picks it up with
        # no config change (01 §6).
        import fnmatch
        self.assertTrue(fnmatch.fnmatch(Path(__file__).name, "test_*.py"))


# ---------------------------------------------------------------------------
# 3.1 DescriptorPinTest — SC-4 / REQ-SEC-03 (foundation subset)
# ---------------------------------------------------------------------------
class DescriptorPinTest(unittest.TestCase):
    """SC-4 / REQ-SEC-03: hash == lock, stability, the startup guard, and the mutated-builder
    drift case (assert_descriptors_pinned added in item 003)."""

    def test_live_hash_equals_lock_file(self):
        # SC-4 / REQ-SEC-03 (00 §8): the live canonical-descriptor hash MUST equal the pinned
        # hex in mcp_descriptors.lock. A descriptor edit that forgets to re-pin fails here.
        lock = mvs.DESCRIPTOR_LOCK_PATH.read_text(encoding="utf-8").strip()
        self.assertEqual(mvs.DESCRIPTOR_HASH, lock)

    def test_assert_descriptors_pinned_passes_when_matched(self):
        # The startup guard (04 §2) does not raise when live == lock.
        mvs.assert_descriptors_pinned()  # must not raise

    def test_mutated_descriptor_fails_drift_check(self):
        # SC-4: simulate descriptor tampering — patch a builder so the live hash drifts from the
        # lock; assert_descriptors_pinned() MUST raise DescriptorDriftError (04 §2). DESCRIPTOR_HASH
        # is a module constant computed at import, so we also patch it to the recomputed (drifted)
        # value so the live-vs-lock comparison sees the mutation. Restored in cleanup.
        _orig_builder = mvs.build_recall_descriptor

        def _tampered():
            d = _orig_builder()
            d["description"] = d["description"] + " (tampered)"  # any byte change drifts the hash
            return d
        self.addCleanup(setattr, mvs, "build_recall_descriptor", mvs.build_recall_descriptor)
        self.addCleanup(setattr, mvs, "DESCRIPTOR_HASH", mvs.DESCRIPTOR_HASH)
        mvs.build_recall_descriptor = _tampered
        mvs.DESCRIPTOR_HASH = mvs._recompute_descriptor_hash()  # now drifted from the lock
        with self.assertRaises(mvs.DescriptorDriftError):
            mvs.assert_descriptors_pinned()

    def test_missing_lock_is_treated_as_drift(self):
        # 04 §2 fail-closed: a missing/unreadable lock raises DescriptorDriftError (an un-pinned
        # server must not start). Point DESCRIPTOR_LOCK_PATH at a nonexistent file. Restored in cleanup.
        self.addCleanup(setattr, mvs, "DESCRIPTOR_LOCK_PATH", mvs.DESCRIPTOR_LOCK_PATH)
        mvs.DESCRIPTOR_LOCK_PATH = mvs.DESCRIPTOR_LOCK_PATH.parent / "no_such_descriptor.lock"
        with self.assertRaises(mvs.DescriptorDriftError):
            mvs.assert_descriptors_pinned()

    def test_descriptor_hash_is_stable_across_calls(self):
        # 00 §8: the builders are pure, so the hash is deterministic call-to-call.
        self.assertEqual(mvs.DESCRIPTOR_HASH, mvs._recompute_descriptor_hash())


# ---------------------------------------------------------------------------
# 4. memory.py-seam unit tests (run in both lanes — no SDK/model needed)
# ---------------------------------------------------------------------------
class RecallWithMetaParityTest(MCPVaultTestCase):
    def test_recall_with_meta_results_equal_recall(self):
        # REQ-TOOL-05 / SC-1 (01 §3.1): recall_with_meta(...)[0] is element-for-element identical
        # to recall(...) for the same args — both delegate to the same _recall_with_meta(), so the
        # server adds NO behavioral divergence. Run against a real temp vault.
        self.write_note("notes", "a.md", self._note(title="Alpha", body="quasar luminosity"))
        self.write_note("notes", "b.md", self._note(title="Beta", body="quasar redshift"))
        plain = memory.recall("quasar")
        meta_results, stats, semantic_used = memory.recall_with_meta("quasar")
        self.assertEqual([h["path"] for h in plain], [h["path"] for h in meta_results])
        self.assertEqual(plain, meta_results)             # full 9-key equality, not just paths
        self.assertIsInstance(semantic_used, bool)        # the degraded signal the server reads

    def test_recall_with_meta_filters_match_recall(self):
        # REQ-TOOL-05: parity holds with filters too (tag/type/status/scope), since both share
        # the same internal pipeline (01 §3.1).
        self.write_note("notes", "a.md",
                        self._note(tags=("concept", "status/seed"), title="A", body="routing"))
        plain = memory.recall("routing", tag="concept")
        meta_results, _stats, _used = memory.recall_with_meta("routing", tag="concept")
        self.assertEqual(plain, meta_results)


class IndexStatusNoBuildTest(MCPVaultTestCase):
    def test_index_status_returns_none_with_no_index(self):
        # tech-spec §3.10 (01 §3.2): with NO index built yet, index_status() returns None and
        # creates NOTHING (no index.db appears). It must NOT trigger a build.
        self.assertIsNone(memory.index_status())
        self.assertFalse(memory._index_path().exists())   # status did not build the db

    def test_index_status_reads_current_stats_without_refresh(self):
        # tech-spec §3.10: after an index exists, index_status() returns its IndexStats WITHOUT
        # refreshing/rebuilding. Build once, capture built_at, edit a note, then assert
        # index_status() did NOT re-refresh (built_at unchanged — it is read-only).
        self.write_note("notes", "a.md", self._note(title="A", body="alpha"))
        self.run_cli(["index"])
        before = memory.index_status()
        self.assertIsNotNone(before)
        self.write_note("notes", "b.md", self._note(title="B", body="beta"))  # vault now stale
        after = memory.index_status()
        self.assertEqual(after.built_at, before.built_at)  # no refresh side effect (§3.10)

    def test_index_status_does_not_create_or_refresh(self):
        # tech-spec §3.10 / 01 §3.2: index_status() must use the NON-building open path — it does
        # not call _open_index_or_rebuild()/_refresh_index(). Assert no db is created on a missing
        # index even after calling it repeatedly.
        for _ in range(3):
            self.assertIsNone(memory.index_status())
        self.assertFalse(memory._index_path().exists())


# ---------------------------------------------------------------------------
# 3.1 Security-boundary core-lane tests (item 003) — scope guard, path re-check,
#     handler isolation (spec 04 §3/§4/§7, spec 05 §3.1)
# ---------------------------------------------------------------------------
class ScopeGuardTest(unittest.TestCase):
    def test_subset_of_allowed_scope_passes(self):
        # 04 §3: a scope that is a SUBSET of ALLOWED_SCOPE (00 §6) is accepted and returned as
        # a tuple the recall layer accepts.
        self.assertEqual(set(mvs.validate_scope(["notes", "inbox"])), {"notes", "inbox"})

    def test_single_notes_scope_returns_tuple(self):
        # 04 §3: validate_scope(["notes"]) == ("notes",).
        self.assertEqual(mvs.validate_scope(["notes"]), ("notes",))

    def test_exempt_folder_sources_is_rejected(self):
        # REQ-SEC-02 (04 §3): "sources" is in EXEMPT_FOLDERS — rejected with ScopeRejectedError.
        with self.assertRaises(mvs.ScopeRejectedError):
            mvs.validate_scope(["sources"])

    def test_exempt_folder_maps_is_rejected(self):
        with self.assertRaises(mvs.ScopeRejectedError):
            mvs.validate_scope(["maps"])

    def test_out_of_range_folder_is_rejected(self):
        # REQ-SEC-01 (04 §3): any value outside ALLOWED_SCOPE is rejected.
        with self.assertRaises(mvs.ScopeRejectedError):
            mvs.validate_scope(["bogus"])

    def test_absent_scope_defaults_to_allowed_universe(self):
        # 04 §3: no scope arg => the full INDEX_SCOPE_DEFAULT universe.
        self.assertEqual(mvs.validate_scope(None), memory.INDEX_SCOPE_DEFAULT)

    def test_non_list_scope_raises_tool_input_error(self):
        # 04 §3: a non-list scope is malformed input => ToolInputError.
        with self.assertRaises(mvs.ToolInputError):
            mvs.validate_scope("notes")  # type: ignore[arg-type]

    def test_empty_list_scope_raises_tool_input_error(self):
        # 04 §3: an empty list is malformed input => ToolInputError.
        with self.assertRaises(mvs.ToolInputError):
            mvs.validate_scope([])

    def test_no_return_path_yields_sources_or_maps(self):
        # 04 §3: validate_scope never returns a tuple containing an exempt folder.
        for arg in (None, ["notes"], ["inbox", "notes", "archive"]):
            result = mvs.validate_scope(arg)
            self.assertNotIn("sources", result)
            self.assertNotIn("maps", result)


class PathRecheckTest(unittest.TestCase):
    def test_hit_outside_allowed_scope_is_dropped(self):
        # REQ-SEC-01 (04 §4): the path re-check drops an off-scope hit before serialization.
        allowed = tuple(memory.INDEX_SCOPE_DEFAULT)
        in_scope = _fake_hit("notes/ok.md")
        off_scope = _fake_hit("sources/leak.md")  # exempt folder — must be dropped
        kept = mvs.filter_hits_to_scope([in_scope, off_scope], allowed)
        paths = [h["path"] for h in kept]
        self.assertIn("knowledge/notes/ok.md", paths)
        self.assertNotIn("knowledge/sources/leak.md", paths)

    def test_path_recheck_keeps_all_in_scope_hits_in_order(self):
        # 04 §4: every in-scope hit kept, original order preserved (no re-rank, no false positives).
        allowed = tuple(memory.INDEX_SCOPE_DEFAULT)
        hits = [_fake_hit("notes/a.md"), _fake_hit("inbox/b.md"), _fake_hit("archive/c.md")]
        kept = mvs.filter_hits_to_scope(hits, allowed)
        self.assertEqual([h["path"] for h in kept],
                         ["knowledge/notes/a.md", "knowledge/inbox/b.md", "knowledge/archive/c.md"])

    def test_filter_never_raises_on_missing_path(self):
        # 04 §4: a hit with no usable path is dropped, not raised.
        allowed = tuple(memory.INDEX_SCOPE_DEFAULT)
        kept = mvs.filter_hits_to_scope([{"path": ""}], allowed)
        self.assertEqual(kept, [])


class HandleRecallScopeDropTest(unittest.TestCase):
    """End-to-end regression guard for VERIFY-impl V-001/V-004: an off-scope hit must be
    dropped by the defense-in-depth re-check inside the FULL handle_recall pipeline (not just
    filter_hits_to_scope in isolation), with count/audit reflecting the post-filter total."""

    def test_off_scope_hit_dropped_through_handle_recall(self):
        # 04 §4/§6: feed a mixed in-scope/off-scope result set through handle_recall; the
        # off-scope hit is absent from the envelope, count is post-filter, audit hits match.
        _inject_fake_recall(
            self,
            results=[_fake_hit("notes/ok.md"), _fake_hit("sources/leak.md")],
            semantic_used=True,
        )
        spy = _spy_audit(self)
        env = mvs.handle_recall(query="q")
        paths = [h["path"] for h in env["results"]]
        self.assertIn("knowledge/notes/ok.md", paths)
        self.assertNotIn("knowledge/sources/leak.md", paths)  # would regress if V-001 returns
        self.assertEqual(env["count"], 1)
        self.assertEqual(spy.last["hits"], 1)  # audited count is post-filter (02 §8)

    def test_filter_runs_before_limit_slice_no_under_serve(self):
        # VERIFY-impl V-005: the re-check runs BEFORE the limit slice (04 §4), so a legitimate
        # drop does not under-serve — an in-scope hit past a dropped one still fills the limit.
        _inject_fake_recall(
            self,
            results=[_fake_hit("sources/leak.md"),   # off-scope — dropped
                     _fake_hit("notes/a.md"),
                     _fake_hit("notes/b.md")],
            semantic_used=True,
        )
        env = mvs.handle_recall(query="q", limit=2)
        self.assertEqual([h["path"] for h in env["results"]],
                         ["knowledge/notes/a.md", "knowledge/notes/b.md"])
        self.assertEqual(env["count"], 2)  # limit filled from in-scope hits, not under-served


class HandlerIsolationTest(unittest.TestCase):
    def test_raising_body_returns_structured_error_not_crash(self):
        # REQ-MCP-03 (04 §7): a bare exception is converted to a structured error result, not raised.
        @mvs.isolated_handler
        def _boom(**kwargs):
            raise RuntimeError("unexpected internal failure")
        result = _boom(query="q")
        self.assertTrue(mvs._is_error_result(result))
        self.assertEqual(mvs._error_code(result), "VAULT_SERVER_ERROR")  # generic mapping (00 §7)

    def test_vault_server_error_maps_to_its_code(self):
        # 04 §7: a typed VaultServerError surfaces with its stable code, not the generic.
        @mvs.isolated_handler
        def _bad_input(**kwargs):
            raise mvs.ToolInputError("empty input")
        result = _bad_input()
        self.assertTrue(mvs._is_error_result(result))
        self.assertEqual(mvs._error_code(result), "TOOL_INPUT_INVALID")

    def test_index_unavailable_maps_to_recall_unavailable(self):
        # REQ-ERR-02 (04 §7): IndexUnavailableError maps to ToolUnavailableError (RECALL_UNAVAILABLE).
        @mvs.isolated_handler
        def _no_index(**kwargs):
            raise memory.IndexUnavailableError("index cannot be built")
        result = _no_index(query="q")
        self.assertEqual(mvs._error_code(result), "RECALL_UNAVAILABLE")

    def test_base_index_error_maps_to_recall_unavailable(self):
        # 04 §7: the base IndexError_ also maps to RECALL_UNAVAILABLE (covers IndexUnavailableError).
        @mvs.isolated_handler
        def _idx(**kwargs):
            raise memory.IndexError_("index trouble")
        result = _idx()
        self.assertEqual(mvs._error_code(result), "RECALL_UNAVAILABLE")

    def test_keyboard_interrupt_propagates(self):
        # 04 §7: BaseException (KeyboardInterrupt/SystemExit) is NOT caught — process control intact.
        @mvs.isolated_handler
        def _interrupt(**kwargs):
            raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            _interrupt()


# ---------------------------------------------------------------------------
# 3.1 vault_recall handler core-lane tests (item 004) — spec 02 / spec 05 §3.1
# ---------------------------------------------------------------------------
class LimitSliceTest(unittest.TestCase):
    def test_limit_slices_results(self):
        # tech-spec §3.3 (02): the server applies results[:limit] after recall returns; the
        # response carries <= limit hits and count == len(returned).
        _inject_fake_recall(self, results=[_fake_hit(f"notes/n{i}.md") for i in range(10)],
                            semantic_used=True)
        env = mvs.handle_recall(query="q", limit=3)
        self.assertLessEqual(len(env["results"]), 3)
        self.assertEqual(env["count"], len(env["results"]))
        self.assertEqual(env["count"], 3)

    def test_limit_absent_returns_all(self):
        # No limit => no slice (02). count == full served count.
        _inject_fake_recall(self, results=[_fake_hit(f"notes/n{i}.md") for i in range(4)],
                            semantic_used=True)
        env = mvs.handle_recall(query="q")
        self.assertEqual(env["count"], 4)

    def test_limit_slice_preserves_order(self):
        # 02 §4: the slice is a HEAD slice — rank order preserved, applied after recall returns.
        ordered = [_fake_hit(f"notes/n{i}.md") for i in range(10)]
        _inject_fake_recall(self, results=ordered, semantic_used=True)
        env = mvs.handle_recall(query="q", limit=3)
        self.assertEqual([h["path"] for h in env["results"]],
                         ["knowledge/notes/n0.md", "knowledge/notes/n1.md", "knowledge/notes/n2.md"])

    def test_audit_records_post_slice_served_count(self):
        # OQ-T4 / tech-spec §3.6 (02): _audit logs the POST-slice served count (what the harness
        # actually receives), not the pre-slice retrieved count. With 10 retrieved and limit 3,
        # the audited hit count is 3.
        _inject_fake_recall(self, results=[_fake_hit(f"notes/n{i}.md") for i in range(10)],
                            semantic_used=True)
        spy = _spy_audit(self)
        mvs.handle_recall(query="q", limit=3)
        self.assertEqual(spy.last["hits"], 3)


class DegradedFlagTest(unittest.TestCase):
    def test_degraded_false_when_semantic_used(self):
        # REQ-TOOL-04 (00 §5): semantic_used True => envelope degraded == False.
        _inject_fake_recall(self, results=[_fake_hit("notes/a.md")], semantic_used=True)
        env = mvs.handle_recall(query="q")
        self.assertFalse(env["degraded"])

    def test_degraded_true_when_lexical_only(self):
        # REQ-TOOL-04 / REQ-DEGRADE-01 (00 §5, 02 §5): semantic_used False (lexical-only) =>
        # envelope degraded == True, and results are STILL returned (never a hard fail).
        _inject_fake_recall(self, results=[_fake_hit("notes/a.md")], semantic_used=False)
        env = mvs.handle_recall(query="q")
        self.assertTrue(env["degraded"])
        self.assertEqual(env["count"], 1)  # degradation returns results, not an error


class InputValidationTest(unittest.TestCase):
    def test_entirely_empty_input_is_structured_error(self):
        # REQ-ERR-01 (00 §7, 02 §2): no query AND no filter => ToolInputError (a structured
        # error), NOT a crash and NOT a stack-trace leak.
        _inject_fake_recall(self, results=[], semantic_used=True)
        with self.assertRaises(mvs.ToolInputError):
            mvs.handle_recall()

    def test_non_array_scope_is_structured_error(self):
        # REQ-ERR-01: malformed `scope` (not an array) => ToolInputError.
        with self.assertRaises(mvs.ToolInputError):
            mvs.handle_recall(query="q", scope="notes")  # type: ignore[arg-type]

    def test_non_positive_limit_is_structured_error(self):
        # REQ-ERR-01 (00 §7): limit <= 0 => ToolInputError.
        with self.assertRaises(mvs.ToolInputError):
            mvs.handle_recall(query="q", limit=0)

    def test_filter_only_input_is_accepted(self):
        # 00 §3 note: a filter with NO query is VALID (filter-only recall) — must NOT be rejected.
        _inject_fake_recall(self, results=[_fake_hit("notes/a.md")], semantic_used=True)
        env = mvs.handle_recall(tag="concept")
        self.assertEqual(env["count"], 1)

    def test_error_message_leaks_no_stack_trace(self):
        # REQ-ERR-01: the structured error message is human-actionable and leak-free.
        try:
            mvs.handle_recall()
        except mvs.ToolInputError as e:
            self.assertNotIn("Traceback", e.message)
            self.assertTrue(e.message)  # non-empty, actionable


class AuditMarkerTest(unittest.TestCase):
    def test_recall_calls_audit_with_mcp_recall_op(self):
        # SC-5 / REQ-OBS-01 (tech-spec §3.6, 02): each recall call invokes memory._audit with op
        # "mcp-recall" — the MCP-source marker distinct from CLI "recall".
        _inject_fake_recall(self, results=[_fake_hit("notes/a.md")], semantic_used=True)
        spy = _spy_audit(self)
        mvs.handle_recall(query="q")
        self.assertEqual(spy.last["op"], "mcp-recall")

    def test_audit_called_once_with_validated_scope_tuple(self):
        # SC-5 / 02 §8: _audit is invoked once per successful call with the validated scope tuple.
        _inject_fake_recall(self, results=[_fake_hit("notes/a.md")], semantic_used=True)
        spy = _spy_audit(self)
        mvs.handle_recall(query="q", scope=["notes"])
        self.assertEqual(spy.calls, 1)
        self.assertEqual(spy.last["scope"], ("notes",))

    def test_audit_op_marker_on_secret_looking_query(self):
        # SC-5 / REQ-OBS-01: a secret-looking query still audits under the "mcp-recall" marker.
        # This does NOT assert the query is withheld — the spy discards the query arg, and
        # hashing the query so plaintext is never stored is memory._audit's covered responsibility
        # (see test_memory). Named for what it verifies (VERIFY-impl V-009).
        _inject_fake_recall(self, results=[], semantic_used=True)
        spy = _spy_audit(self)
        mvs.handle_recall(query="secret words")
        self.assertEqual(spy.last["op"], "mcp-recall")


class RecallUnavailableTest(unittest.TestCase):
    def test_index_unavailable_maps_to_tool_unavailable(self):
        # REQ-ERR-02 (02 §9): recall_with_meta raising IndexUnavailableError surfaces as
        # ToolUnavailableError (code RECALL_UNAVAILABLE) with a leak-free, actionable message.
        def _raise(*a, **k):
            raise memory.IndexUnavailableError("index cannot be built")
        self.addCleanup(setattr, mvs, "recall_with_meta", mvs.recall_with_meta)
        mvs.recall_with_meta = _raise
        with self.assertRaises(mvs.ToolUnavailableError) as ctx:
            mvs.handle_recall(query="q")
        self.assertEqual(ctx.exception.code, "RECALL_UNAVAILABLE")
        self.assertNotIn("Traceback", ctx.exception.message)

    def test_results_keys_are_unchanged_nine_key_projection(self):
        # REQ-TOOL-03 (02 §7): the handler adds/drops/rewrites no key of any RecallResult.
        _inject_fake_recall(self, results=[_fake_hit("notes/a.md")], semantic_used=True)
        env = mvs.handle_recall(query="q")
        self.assertEqual(set(env["results"][0].keys()),
                         {"path", "title", "snippet", "type", "status",
                          "created", "score", "markers", "origin"})


class WrapperOverheadTest(unittest.TestCase):
    OVERHEAD_BUDGET_MS = mvs.WRAPPER_OVERHEAD_BUDGET_MS  # 50.0 (00 §6, tech-spec §3.9)
    N_RUNS = 25  # p50 over N runs — robust to a single GC pause / scheduler hiccup

    def test_wrapper_overhead_p50_within_budget(self):
        # SC-6 / REQ-PERF-01 (tech-spec §3.9): the protocol adapter adds <= 50 ms p50 over a
        # direct recall_with_meta() call for the SAME query+filters. Build is EXCLUDED: the
        # injected recall is an O(1) stub returning a fixed warm result, so the delta measured is
        # purely wrapper overhead (scope guard + path re-check + limit slice + envelope shaping).
        warm = [_fake_hit(f"notes/n{i}.md") for i in range(7)]
        _inject_fake_recall(self, results=warm, semantic_used=True)  # O(1), build-free, shared
        args = {"query": "which model handles a task", "tag": "concept"}
        scope_tuple = mvs.validate_scope(None)

        deltas_ms = []
        for _ in range(self.N_RUNS):
            t0 = time.perf_counter()
            memory.recall_with_meta(args["query"], tag=args["tag"], scope=scope_tuple)  # direct
            t_direct = time.perf_counter() - t0
            t0 = time.perf_counter()
            mvs.handle_recall(**args)  # full wrapper path
            t_wrapper = time.perf_counter() - t0
            deltas_ms.append((t_wrapper - t_direct) * 1000.0)

        deltas_ms.sort()
        p50 = deltas_ms[len(deltas_ms) // 2]
        self.assertLessEqual(
            p50, self.OVERHEAD_BUDGET_MS,
            f"wrapper p50 overhead {p50:.2f} ms exceeds {self.OVERHEAD_BUDGET_MS} ms (SC-6)")


# ---------------------------------------------------------------------------
# 3.1 vault_status handler core-lane tests (item 005) — spec 03 / spec 05 §3.1
# ---------------------------------------------------------------------------
class StatusSideEffectTest(unittest.TestCase):
    def test_status_invokes_index_status_never_recall(self):
        # tech-spec §3.10 / 03 §4: vault_status reads via index_status() (read-only) and NEVER
        # via recall_with_meta() — no build/refresh/query. Spy both (the names handle_status uses).
        idx_spy = _spy(self, mvs, "index_status", returns=_fake_index_stats())
        recall_spy = _spy(self, mvs, "recall_with_meta", returns=([], _fake_index_stats(), True))
        mvs.handle_status()
        self.assertGreaterEqual(idx_spy.calls, 1)
        self.assertEqual(recall_spy.calls, 0)

    def test_status_envelope_has_exactly_three_keys(self):
        # 03 §6 / REQ-STAT-02: the envelope carries EXACTLY {index_available, fresh, degraded}
        # and no results/path/snippet/score/markers/origin or any RecallResult field.
        _spy(self, mvs, "index_status", returns=_fake_index_stats())
        env = mvs.handle_status()
        self.assertEqual(set(env.keys()), {"index_available", "fresh", "degraded"})

    def test_index_available_false_and_not_error_when_no_index(self):
        # 03 §3.1 / §5: index_status() == None is NOT an error — it is index_available=False
        # (and fresh=False), returned as a normal StatusEnvelope.
        _spy(self, mvs, "index_status", returns=None)
        env = mvs.handle_status()
        self.assertFalse(env["index_available"])
        self.assertFalse(env["fresh"])

    def test_index_available_true_and_fresh_when_built(self):
        # 03 §3.1/§3.2: a present, built index (built_at > 0.0) => index_available and fresh True.
        _spy(self, mvs, "index_status", returns=_fake_index_stats())
        env = mvs.handle_status()
        self.assertTrue(env["index_available"])
        self.assertTrue(env["fresh"])

    def test_fresh_false_for_never_built_index(self):
        # 03 §3.2: a present index that was never built (built_at == 0.0) is index_available=True
        # but fresh=False.
        never_built = memory.IndexStats(indexed=0, refreshed=0, deleted=0, skipped_exempt=0,
                                        skipped_secret=0, built_at=0.0,
                                        scope=memory.INDEX_SCOPE_DEFAULT)
        _spy(self, mvs, "index_status", returns=never_built)
        env = mvs.handle_status()
        self.assertTrue(env["index_available"])
        self.assertFalse(env["fresh"])

    def test_degraded_mirrors_semantic_is_available(self):
        # 03 §3.3: degraded == (not semantic.is_available()). Drive both branches.
        _spy(self, mvs, "index_status", returns=_fake_index_stats())
        avail_spy = _spy(self, mvs.semantic, "is_available", returns=True)
        self.assertFalse(mvs.handle_status()["degraded"])
        self.assertGreaterEqual(avail_spy.calls, 1)
        _spy(self, mvs.semantic, "is_available", returns=False)
        self.assertTrue(mvs.handle_status()["degraded"])


class ServeWiringSmokeTest(unittest.TestCase):
    """Default-lane smoke test (no MCP SDK) of serve()'s registration wiring (VERIFY-impl V-003).

    Stubs mvs.FastMCP so the real serve() path runs with the SDK absent: it exercises
    assert_descriptors_pinned(), the pinned-descriptor metadata, isolated_handler wrapping of
    BOTH handlers, and the V-006 input-schema assertion. True wire framing/parity/secret-floor
    is covered by the @skipUnless protocol lane under the real SDK.
    """

    class _StubTool:
        def __init__(self, name, parameters):
            self.name = name
            self.parameters = parameters

    def _install_stub(self, *, recall_schema):
        registered: dict = {}
        outer = self

        class _StubFastMCP:
            def __init__(self, name):
                self.name = name
                self.ran = False

            def add_tool(self, fn, *, name, description):
                params = recall_schema if name == mvs.RECALL_TOOL_NAME else None
                tool = outer._StubTool(name, params)
                registered[name] = {"fn": fn, "description": description, "tool": tool}
                return tool

            def run(self):
                self.ran = True

        self.addCleanup(setattr, mvs, "FastMCP", mvs.FastMCP)
        self.addCleanup(setattr, mvs, "MCP_AVAILABLE", mvs.MCP_AVAILABLE)
        mvs.FastMCP = _StubFastMCP
        mvs.MCP_AVAILABLE = True
        return registered

    def test_serve_registers_both_tools_wrapped_and_asserts_schema(self):
        # SC-1 wiring: serve() registers exactly vault_recall + vault_status with metadata from
        # the pinned builders, each wrapped by isolated_handler (a raising body → structured
        # error, not a crash), and the V-006 schema assertion passes for a matching schema.
        registered = self._install_stub(
            recall_schema=mvs.build_recall_descriptor()["inputSchema"])
        mvs.serve()
        self.assertEqual(set(registered), {mvs.RECALL_TOOL_NAME, mvs.STATUS_TOOL_NAME})
        self.assertEqual(registered[mvs.RECALL_TOOL_NAME]["description"],
                         mvs.build_recall_descriptor()["description"])
        recall_fn = registered[mvs.RECALL_TOOL_NAME]["fn"]
        result = recall_fn()                                  # no args → ToolInputError, wrapped
        self.assertTrue(mvs._is_error_result(result))
        self.assertEqual(mvs._error_code(result), "TOOL_INPUT_INVALID")

    def test_serve_fails_closed_on_drifted_input_schema(self):
        # V-006: if the derived recall input schema diverges from the pinned inputSchema,
        # serve() fails closed with DescriptorDriftError.
        self._install_stub(
            recall_schema={"type": "object", "additionalProperties": True, "properties": {}})
        with self.assertRaises(mvs.DescriptorDriftError):
            mvs.serve()


# ---------------------------------------------------------------------------
# 3.2 PROTOCOL LANE (@unittest.skipUnless(MCP_AVAILABLE, ...)) — spec 05 §3.2
#
# These require the real MCP SDK and a real warm index; they run only in the
# protocol lane (`pip install -r tools/requirements-mcp.txt`) and are reported
# skipped-not-failed in the default core lane. ALL SDK touch-points are confined
# to _in_process_server() (mirroring serve(), 01 §5). The classes are collected
# everywhere (proving the gate works); only their bodies need the SDK.
# ---------------------------------------------------------------------------
import contextlib


@contextlib.contextmanager
def _in_process_server():
    """In-process stdio session over the registered FastMCP server (spec 05 §3.2).

    Builds the SAME server serve() builds — assert_descriptors_pinned() first, the two tools
    registered via add_tool() wrapped by isolated_handler with metadata from the pinned
    descriptor builders — but instead of server.run() over real stdio, drives it through the
    official SDK's in-memory client transport so a test exercises the real protocol framing
    without a subprocess. All SDK touch-points live here (OQ-T3): the FastMCP constructor and
    the in-memory session helper are confirmed against the pinned SDK (mcp==1.9.4).

    Yields a synchronous client adapter exposing:
      - list_tools() -> list of tool objects (each with a .name attribute)
      - call_tool(name, arguments) -> the parsed structured envelope dict the tool returned

    Both wrap the SDK's async ClientSession on a dedicated event loop so the protocol-lane
    tests stay plain synchronous unittest methods.
    """
    import asyncio

    from mcp.shared.memory import create_connected_server_and_client_session

    # Construct exactly as serve() does (01 §5) minus the blocking server.run() — the pinned
    # hash governs the advertised surface; isolated_handler wraps each body (04 §7).
    mvs.assert_descriptors_pinned()
    server = mvs.FastMCP("paios-vault")
    recall_descriptor = mvs.build_recall_descriptor()
    status_descriptor = mvs.build_status_descriptor()
    server.add_tool(
        mvs.isolated_handler(mvs.handle_recall),
        name=recall_descriptor["name"],
        description=recall_descriptor["description"],
    )
    server.add_tool(
        mvs.isolated_handler(mvs.handle_status),
        name=status_descriptor["name"],
        description=status_descriptor["description"],
    )

    loop = asyncio.new_event_loop()

    def _extract_envelope(call_result):
        # FastMCP returns the handler's dict as structured content; fall back to parsing the
        # first text content block (the JSON-serialized envelope) for older transport shapes.
        structured = getattr(call_result, "structuredContent", None)
        if isinstance(structured, dict):
            return structured
        for block in getattr(call_result, "content", []) or []:
            text = getattr(block, "text", None)
            if text is not None:
                return json.loads(text)
        raise AssertionError("tool call returned no structured content or text block")

    class _Client:
        def __init__(self, session):
            self._session = session

        def list_tools(self):
            return loop.run_until_complete(self._session.list_tools()).tools

        def call_tool(self, name, arguments):
            result = loop.run_until_complete(self._session.call_tool(name, arguments))
            return _extract_envelope(result)

    # create_connected_server_and_client_session is an async context manager over the
    # low-level MCP server (FastMCP exposes it as ._mcp_server) — it wires an in-memory
    # bidirectional transport and yields an initialized ClientSession.
    cm = create_connected_server_and_client_session(server._mcp_server)
    session = loop.run_until_complete(cm.__aenter__())
    try:
        yield _Client(session)
    finally:
        loop.run_until_complete(cm.__aexit__(None, None, None))
        loop.close()


@unittest.skipUnless(MCP_AVAILABLE, "MCP SDK not installed (tools/requirements-mcp.txt)")
class ProtocolRecallParityTest(MCPVaultTestCase):
    def test_server_constructs_and_registers_both_tools(self):
        # SC-1 (01 §5): serve()'s construction path builds the FastMCP server and registers
        # exactly vault_recall + vault_status. Use the in-process client to list tools.
        with _in_process_server() as client:
            names = {t.name for t in client.list_tools()}
        self.assertEqual(names, {mvs.RECALL_TOOL_NAME, mvs.STATUS_TOOL_NAME})

    def test_vault_recall_over_stdio_matches_cli(self):
        # SC-1 / REQ-TOOL-05 (tech-spec §6): vault_recall over the in-process session returns
        # the SAME cited RecallResult paths the CLI returns for the same query+filters, every
        # hit cited via path, envelope keys == {results, degraded, count}.
        self.write_note("notes", "routing.md",
                        self._note(title="Model routing", body="which engine serves a request"))
        cli_code, cli_out, _ = self.run_cli(["recall", "engine serves a request", "--json"])
        self.assertEqual(cli_code, 0)
        cli_paths = [h["path"] for h in json.loads(cli_out)]
        with _in_process_server() as client:
            env = client.call_tool(mvs.RECALL_TOOL_NAME, {"query": "engine serves a request"})
        mcp_paths = [h["path"] for h in env["results"]]
        self.assertEqual(mcp_paths, cli_paths)                       # element-for-element (SC-1)
        self.assertTrue(all("path" in h for h in env["results"]))    # every hit cited (REQ-TOOL-03)
        self.assertEqual(set(env), {"results", "degraded", "count"})  # the pinned envelope (00 §5)


@unittest.skipUnless(MCP_AVAILABLE, "MCP SDK not installed (tools/requirements-mcp.txt)")
class ProtocolSecretFloorTest(MCPVaultTestCase):
    SECRET_TOKEN = "AKIAFAKE0SECRET0TOKEN0XYZ"

    def test_secret_tier_query_returns_zero_secret_content(self):
        # SC-2 / REQ-SEC-01: a query that WOULD match a secret-tier note returns ZERO secret
        # content over MCP — verified at the SERVER boundary. Seed a sensitivity:secret note,
        # query its terms, assert neither its path nor its token appears in the served envelope.
        self.write_note("inbox", "vault-secret.md",
                        self._note(tags=("concept", "status/seed"), title="Vault secret",
                                   body=f"automation api credential {self.SECRET_TOKEN}",
                                   extra=["sensitivity: secret"]))
        with _in_process_server() as client:
            env = client.call_tool(mvs.RECALL_TOOL_NAME, {"query": "automation api credential"})
        blob = json.dumps(env)
        self.assertNotIn("vault-secret.md", blob)         # no secret path served (SC-2)
        self.assertNotIn(self.SECRET_TOKEN, blob)         # no secret content served (SC-2)


@unittest.skipUnless(MCP_AVAILABLE, "MCP SDK not installed (tools/requirements-mcp.txt)")
class ProtocolDegradedTest(MCPVaultTestCase):
    def test_embedding_removed_returns_lexical_only_degraded(self):
        # SC-3 / REQ-DEGRADE-01: with the embedding runtime removed (force memory.semantic =
        # None, the lib-absent degradation seam — test_semantic.py:340), a recall call STILL
        # returns lexical-only results with degraded=True over MCP — never a hard failure.
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar luminosity"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None                            # force degradation (SC-3)
        with _in_process_server() as client:
            env = client.call_tool(mvs.RECALL_TOOL_NAME, {"query": "quasar"})
        self.assertTrue(env["degraded"])                  # degraded flag set (REQ-TOOL-04)
        self.assertGreaterEqual(env["count"], 1)          # lexical hits still returned (no hard fail)
        self.assertIn("alpha.md", json.dumps(env["results"]))


@unittest.skipUnless(MCP_AVAILABLE, "MCP SDK not installed (tools/requirements-mcp.txt)")
class ProtocolSchemaPinTest(MCPVaultTestCase):
    def test_derived_recall_schema_satisfies_pin_assertion(self):
        # V-006: the input schema FastMCP DERIVES for vault_recall must satisfy
        # assert_recall_input_schema_pinned so it cannot false-reject at production startup.
        # Validates the assertion's normalization against the real SDK (mcp==1.9.4). If this
        # fails, tune _schema_structural_core / build_recall_descriptor BEFORE relying on the
        # startup guard — it is why the assertion is CI-gated.
        server = mvs.FastMCP("paios-vault")
        recall_descriptor = mvs.build_recall_descriptor()
        tool = server.add_tool(
            mvs.isolated_handler(mvs.handle_recall),
            name=recall_descriptor["name"],
            description=recall_descriptor["description"],
        )
        mvs.assert_recall_input_schema_pinned(tool)  # must not raise


if __name__ == "__main__":
    unittest.main()
