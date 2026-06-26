#!/usr/bin/env python3
"""tools/test_semantic.py — stdlib unittest suite for the semantic-recall layer (spec 06 §5).

Two-lane design (06 §1.1): the SAME source passes in BOTH the embedding lane
(fastembed + the pinned model pre-fetched offline) and the lexical-only lane
(no dep / no model). Embedding-PATH tests that need real vectors are
``@unittest.skipUnless(SEMANTIC_AVAILABLE)`` and are reported *skipped* (not
failed) in the lexical-only lane; the fusion/marker/secret/rebuild/pin tests use
a deterministic fake embedder so the RRF / quality arithmetic runs dep-free in
any lane where the ``semantic`` module is importable.

Import discipline (06 §5.0): the module top imports ONLY stdlib + local siblings
(`unittest`, `json`, `socket`, `sqlite3`, `importlib.util`, `datetime`,
`test_recall`, `test_memory`, `memory`) plus a guarded `import semantic`. numpy is
imported LAZILY inside the embedding-path tests and the fake-embed helper, never
at module top, so the file imports cleanly on a strict no-numpy host.

Run both ways:
    python3 -m unittest discover -s tools -p 'test_*.py'   # canonical (all suites)
    python3 tools/test_semantic.py                         # direct run
"""
from __future__ import annotations

import datetime
import importlib.util  # noqa: F401  (06 §5.0 — part of the documented import floor)
import json
import socket  # noqa: F401  (the no-egress guard lives in test_recall._NoSocketGuard)
import sqlite3  # noqa: F401  (DDL/inspection in the storage tests)
import unittest
from pathlib import Path

import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory  # the module under test (stdlib-pure; never gated)
import test_memory  # noqa: F401  (bootstrap VaultTestCase base, reused transitively, 06 §2)
import test_recall  # the live fixtures: RecallTestCase + _NoSocketGuard (06 §2/§3.3)

try:
    import semantic  # guarded — mirrors memory.py's seam (00 §1.1)
except Exception:
    semantic = None
# numpy is imported LAZILY inside the @skipUnless tests / the fake-embed helper (06 §5.0).


# --- Two-lane probes (06 §1.1) ----------------------------------------------


def _semantic_importable() -> bool:
    """True iff tools/semantic.py imports AND the pinned model is loadable offline.

    Drives @unittest.skipUnless for embedding-PATH tests (those needing real vectors). Mirrors
    the production degradation gate (00 §1.1 import seam + 02 §4 is_available) so a host without
    the dep/model lands in the lexical-only lane exactly as production would. NEVER raises (a
    probe must not crash discovery); any failure → False → the test is skipped.
    """
    try:
        import semantic as _s  # the guarded module (00 §1.1)
    except Exception:
        return False
    try:
        return bool(_s.is_available())  # fastembed + model loadable offline (02 §4)
    except Exception:
        return False


SEMANTIC_AVAILABLE = _semantic_importable()
# The fake-embed classes only need the MODULE importable (numpy present), NOT a live model — they
# patch is_available()/embed_*; they skip cleanly on a strict no-numpy host (06 §3.2 note).
SEMANTIC_IMPORTABLE = semantic is not None


# --- The deterministic fake embedder (06 §3.2) ------------------------------


def _install_fake_embedder(testcase, *, ranking: dict) -> None:
    """Monkeypatch semantic.* so the semantic ranking is fixed and RRF ordering is assertable.

    ``ranking`` maps a note's repo-relative path -> intended semantic rank (1 == most similar to
    the fixed test query). The stub builds unit vectors whose cosine to a fixed query vector
    strictly decreases with rank, so cosine_topk (00 §5) returns the notes in ``ranking`` order.

    Because the production refresh path feeds ``semantic.embed_texts`` the whole-note embed TEXT
    (``_embed_text(title, body)``, 03 §3.2) — not the path — the helper reads each ranked note's
    file and maps its exact embed-text (and a body-substring fallback) to that note's rank vector,
    so the STORED per-path vector is correct. Notes absent from ``ranking`` get an orthogonal
    vector (cosine 0) so they sink. embed_query returns the fixed query vector. The real
    cosine_topk / _rrf_fuse / _rank_hits / _detect_conflicts run UNCHANGED — only the embeddings
    are faked — so the fusion arithmetic (04 §3) and the post-fusion quality passes (04 §4) are
    genuinely exercised. Restored via testcase.addCleanup (no leakage across tests).

    numpy is imported LAZILY here (06 §5.0); skips the test on a strict no-numpy host.
    """
    if semantic is None:
        testcase.skipTest("semantic module not importable (no-numpy lexical-only host)")
    import numpy as np  # lazy: only the fake-embed tests import numpy

    dim = semantic.EMBED_DIM
    qvec = np.zeros(dim, dtype=np.float32)
    qvec[0] = 1.0
    ortho = np.zeros(dim, dtype=np.float32)
    ortho[dim - 1] = 1.0  # cosine 0 with qvec → unranked notes sink

    def _vec_for_rank(r: int) -> "np.ndarray":
        v = np.zeros(dim, dtype=np.float32)
        v[0] = 1.0 / float(r)        # higher rank (smaller r) -> larger cos with qvec[0]
        v[r % dim] += 1.0            # an orthogonal-ish component so vectors differ
        return (v / np.linalg.norm(v)).astype(np.float32)

    # Build text->vector and body->vector maps keyed on the EXACT embed-text memory feeds to
    # embed_texts, so each stored per-path vector matches `ranking`.
    text_to_vec: dict[str, "np.ndarray"] = {}
    body_to_vec: list[tuple[str, "np.ndarray"]] = []
    for path, r in ranking.items():
        vec = _vec_for_rank(r)
        try:
            note = memory.parse_note(testcase.root / path)
        except Exception:
            continue
        body = note.body or ""
        title = memory.extract_h1(body)
        text_to_vec[memory._embed_text(title, body)] = vec
        text_to_vec[memory._embed_text(None, body)] = vec
        stripped = body.strip()
        if stripped:
            body_to_vec.append((stripped, vec))

    def _lookup(text: str) -> "np.ndarray":
        hit = text_to_vec.get(text)
        if hit is not None:
            return hit
        for body, vec in body_to_vec:
            if body in text:
                return vec
        return ortho

    def _fake_embed_texts(texts):
        return np.asarray([_lookup(t) for t in texts], dtype=np.float32)

    testcase.addCleanup(setattr, semantic, "is_available", semantic.is_available)
    testcase.addCleanup(setattr, semantic, "embed_query", semantic.embed_query)
    testcase.addCleanup(setattr, semantic, "embed_texts", semantic.embed_texts)
    semantic.is_available = lambda: True
    semantic.embed_query = lambda text: qvec
    semantic.embed_texts = _fake_embed_texts


# --- Base case: reuse the live RecallTestCase (06 §2) ------------------------


class SemanticTestCase(test_recall.RecallTestCase):
    """Temp-vault + temp-cache isolation for semantic-recall tests (06 §2).

    Inherits RecallTestCase.setUp (temp vault + PAIOS_REPO_ROOT + clean .cache/fts5/) and
    run_cli/write_note/_note unchanged. The models/ cache dir (01 §3) lives under the same temp
    .cache/fts5/, so the pre-fetched ONNX model in the embedding lane is shared read-only across
    tests (never re-fetched per test — local_files_only, 02 §3).
    """
    # No new setUp needed: RecallTestCase already cleans <tmp>/.cache/fts5/ each test.


# --- Discover-name guard (mirrors test_recall) ------------------------------


class DiscoverNameGuardTest(unittest.TestCase):
    def test_filename_matches_discover_pattern(self):
        import fnmatch
        self.assertTrue(fnmatch.fnmatch(Path(__file__).name, "test_*.py"))


# --- 5.1 EmbeddingPathTest — the real model (embedding lane only) ------------


@unittest.skipUnless(SEMANTIC_AVAILABLE, "fastembed + pinned model not available")
class EmbeddingPathTest(SemanticTestCase):
    def test_is_available_true_with_dep_and_model(self):
        self.assertTrue(semantic.is_available())

    def test_embed_query_shape_dim_and_l2_norm(self):
        import numpy as np  # lazy (06 §5.0)
        vec = semantic.embed_query("how do we pick which model runs a task?")
        self.assertEqual(vec.shape, (semantic.EMBED_DIM,))
        self.assertEqual(vec.dtype, np.float32)
        self.assertAlmostEqual(float(np.linalg.norm(vec)), 1.0, places=5)

    def test_embed_texts_batch_shape_and_per_row_norm(self):
        import numpy as np
        m = semantic.embed_texts(["alpha body", "beta body", "gamma body"])
        self.assertEqual(m.shape, (3, semantic.EMBED_DIM))
        self.assertEqual(m.dtype, np.float32)
        norms = np.linalg.norm(m, axis=1)
        self.assertTrue(np.allclose(norms, 1.0, atol=1e-5))

    def test_embed_texts_empty_returns_zero_by_dim(self):
        m = semantic.embed_texts([])
        self.assertEqual(m.shape, (0, semantic.EMBED_DIM))

    def test_embed_is_deterministic(self):
        import numpy as np
        a = semantic.embed_query("retrieval policy")
        b = semantic.embed_query("retrieval policy")
        self.assertTrue(np.allclose(a, b))

    def test_cosine_topk_orders_descending_and_respects_k(self):
        texts = ["machine learning model routing", "garden vegetables soil",
                 "deep learning inference"]
        paths = ["knowledge/notes/a.md", "knowledge/notes/b.md", "knowledge/notes/c.md"]
        matrix = semantic.embed_texts(texts)
        qvec = semantic.embed_query("which model serves the request")
        hits = semantic.cosine_topk(qvec, matrix, paths, k=2)
        self.assertEqual(len(hits), 2)
        self.assertGreaterEqual(hits[0].score, hits[1].score)
        self.assertNotIn("knowledge/notes/b.md", [h.path for h in hits])

    def test_cosine_topk_empty_matrix_returns_empty(self):
        import numpy as np
        empty = np.empty((0, semantic.EMBED_DIM), dtype=np.float32)
        qvec = semantic.embed_query("anything")
        self.assertEqual(semantic.cosine_topk(qvec, empty, [], k=5), [])


# --- 5.2 FusionTest — RRF + post-fusion quality (fake embedder) -------------


@unittest.skipUnless(SEMANTIC_IMPORTABLE, "semantic module not importable (no numpy)")
class FusionTest(SemanticTestCase):
    def test_paraphrase_note_with_no_shared_terms_is_retrieved(self):
        # SC-1: a note whose body shares MEANING but NO query terms is surfaced by semantic recall
        # (origin="semantic") and outranks an unrelated note ranked low semantically (04 §6). The
        # query shares no words with either note's title/body, so the only retriever is semantic.
        self.write_note("notes", "routing.md",
                        self._note(title="Routing decisions",
                                   body="Deciding which compute backend handles each request."))
        self.write_note("notes", "gardening.md",
                        self._note(title="Gardening notes",
                                   body="Watering schedules for tomato and basil beds."))
        _install_fake_embedder(self, ranking={
            "knowledge/notes/routing.md": 1,
            "knowledge/notes/gardening.md": 5,
        })
        code, out, _ = self.run_cli(
            ["recall", "select an engine to serve a job", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        by_path = {h["path"]: h for h in payload}
        self.assertIn("knowledge/notes/routing.md", by_path)
        self.assertEqual(by_path["knowledge/notes/routing.md"]["origin"], "semantic")
        order = [h["path"] for h in payload]
        self.assertLess(order.index("knowledge/notes/routing.md"),
                        order.index("knowledge/notes/gardening.md"))

    def test_json_projection_has_nine_keys_including_origin(self):
        # REQ-RECALL-04 / SC-7: the 8 inherited fts5 keys + origin (00 §2, 04 §6).
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar findings"))
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        code, out, _ = self.run_cli(["recall", "quasar", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertEqual(
            set(payload[0]),
            {"path", "title", "snippet", "type", "status", "created", "score", "markers",
             "origin"})
        self.assertIn(payload[0]["origin"], {"lexical", "semantic", "both"})

    def test_freshness_marker_survives_fusion(self):
        # REQ-RECALL-06: a status/archived hit still carries [stale] and a stable note still
        # outranks it AFTER fusion (04 §4 — _rank_hits runs on the merged set, unchanged).
        self.write_note("notes", "stable.md",
                        self._note(tags=("concept", "status/stable"),
                                   title="Stable", body="retrieval pipeline tuning"))
        self.write_note("archive", "archived.md",
                        self._note(tags=("concept", "status/archived"),
                                   title="Archived", body="retrieval pipeline tuning"))
        _install_fake_embedder(self, ranking={
            "knowledge/notes/stable.md": 1, "knowledge/archive/archived.md": 2})
        code, out, _ = self.run_cli(["recall", "retrieval pipeline tuning", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        archived = next(h for h in payload if h["path"].endswith("archived.md"))
        self.assertIn(memory.MARKER_STALE, archived["markers"])
        order = [h["path"] for h in payload]
        self.assertLess(order.index("knowledge/notes/stable.md"),
                        order.index("knowledge/archive/archived.md"))

    def test_conflict_markers_survive_fusion(self):
        # REQ-RECALL-06: two conflicts-with-linked notes, one surfaced semantically, are BOTH
        # co-returned and BOTH flagged conflict — never merged (04 §4).
        self.write_note(
            "notes", "routing-default-should-be-local-first.md",
            self._note(tags=("concept", "status/stable", "theme/routing"),
                       title="Routing default should be local first",
                       body="claim: the default model route is local\n\nlocal first.",
                       extra=['conflicts-with: "[[routing-default-should-be-cloud-first]]"']))
        self.write_note(
            "notes", "routing-default-should-be-cloud-first.md",
            self._note(tags=("concept", "status/stable", "theme/routing"),
                       title="Routing default should be cloud first",
                       body="claim: the default model route is cloud\n\ncloud first.",
                       extra=['conflicts-with: "[[routing-default-should-be-local-first]]"']))
        _install_fake_embedder(self, ranking={
            "knowledge/notes/routing-default-should-be-cloud-first.md": 1,
            "knowledge/notes/routing-default-should-be-local-first.md": 2})
        code, out, _ = self.run_cli(["recall", "routing default local cloud", "--json"])
        self.assertEqual(code, 0)
        by_path = {h["path"]: h for h in json.loads(out)}
        for p in ("knowledge/notes/routing-default-should-be-local-first.md",
                  "knowledge/notes/routing-default-should-be-cloud-first.md"):
            self.assertIn(p, by_path)
            self.assertIn(memory.MARKER_CONFLICT, by_path[p]["markers"])

    def test_retention_marker_survives_fusion(self):
        # REQ-RECALL-06: an aged seed earns [aged] and is hidden unless --include-aged, regardless
        # of semantic origin (04 §4). REAL far-past created (06 §4 date rule), not a mocked clock.
        old = (datetime.date.today()
               - datetime.timedelta(days=memory.SEED_DECAY_DAYS + 300)).isoformat()
        self.write_note("inbox", "aged-seed.md",
                        self._note(tags=("concept", "status/seed"), created=old,
                                   title="Aged seed", body="embeddings caching idea"))
        _install_fake_embedder(self, ranking={"knowledge/inbox/aged-seed.md": 1})
        code, out, _ = self.run_cli(["recall", "embeddings caching", "--json"])  # hidden default
        self.assertEqual(code, 0)
        self.assertNotIn("aged-seed.md", out)
        code, out, _ = self.run_cli(["recall", "embeddings caching", "--include-aged", "--json"])
        self.assertEqual(code, 0)
        aged = next(h for h in json.loads(out) if h["path"].endswith("aged-seed.md"))
        self.assertIn(memory.MARKER_AGED, aged["markers"])


# --- 5.3 DegradationTest — lexical-only fallback (BOTH lanes, never skipped) -


class DegradationTest(SemanticTestCase):
    def test_semantic_none_returns_lexical_hits_and_footer(self):
        # SC-3 / REQ-DEGRADE-01/02: with semantic forced None (lib-absent path, 00 §1.1), recall
        # returns the SAME cited lexical hits as Phase-1 AND prints the degraded footer; exit 0.
        self.write_note("notes", "alpha.md",
                        self._note(title="Alpha", body="quasar luminosity finding"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None
        code, out, err = self.run_cli(["recall", "quasar"])
        self.assertEqual(code, 0)
        self.assertIn("knowledge/notes/alpha.md", out)
        self.assertIn("Alpha", out)
        self.assertIn("semantic recall unavailable", err)
        self.assertIn("lexical-only", err)

    def test_is_available_false_degrades_identically(self):
        # SC-3: lib present but model not loadable (02 §4 returns False) -> same degradation.
        if memory.semantic is None:
            self.skipTest("semantic module not importable; covered by the None-path test above")
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.addCleanup(setattr, memory.semantic, "is_available", memory.semantic.is_available)
        memory.semantic.is_available = lambda: False
        code, out, err = self.run_cli(["recall", "quasar"])
        self.assertEqual(code, 0)
        self.assertIn("alpha.md", out)
        self.assertIn("semantic recall unavailable", err)

    def test_json_still_emits_origin_lexical_when_degraded(self):
        # SC-3 + 04 §6: degraded --json hits are well-formed 9-key RecallResult with origin lexical.
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None
        code, out, _ = self.run_cli(["recall", "quasar", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertEqual(payload[0]["origin"], "lexical")


# --- 5.4 NoEgressTest — zero network over index + recall (SC-4, REQ-SEC-01) --


class NoEgressTest(SemanticTestCase):
    @unittest.skipUnless(SEMANTIC_AVAILABLE, "fastembed + pinned model not available")
    def test_index_and_recall_open_no_socket_embedding_lane(self):
        # SC-4 / REQ-SEC-01: with the REAL model present, building embeddings (index) AND running
        # semantic recall must make ZERO network calls (local_files_only, 02 §3).
        self.write_note("notes", "alpha.md",
                        self._note(title="Model routing", body="which engine serves a request"))
        with test_recall._NoSocketGuard(self):
            code, _o, _e = self.run_cli(["index"])
            self.assertEqual(code, 0)
            code, out, _ = self.run_cli(["recall", "which engine serves the request"])
            self.assertEqual(code, 0)
            self.assertIn("alpha.md", out)

    def test_recall_opens_no_socket_lexical_only_lane(self):
        # SC-4: even the degraded path must never open a socket. Runs in BOTH lanes (no model).
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None
        with test_recall._NoSocketGuard(self):
            code, out, _ = self.run_cli(["recall", "quasar"])
            self.assertEqual(code, 0)
            self.assertIn("alpha.md", out)


# --- 5.5 SecretFloorTest — defense-in-depth (SC-4, REQ-SEC-02) --------------


SECRET_TOKEN = "AKIAFAKE0SECRET0TOKEN0XYZ"


class SecretFloorTest(SemanticTestCase):
    def _seed_secret(self):
        self.write_note("inbox", "vault-secret.md",
                        self._note(tags=("concept", "status/seed"), title="Vault secret",
                                   body=f"automation api credential {SECRET_TOKEN} do not use",
                                   extra=["sensitivity: secret"]))

    def test_secret_gets_no_embeddings_row_at_write_time(self):
        # REQ-SEC-02 write-time floor (03 §3): a secret note (manifest.excluded=1) is embedded by
        # NEITHER notes_fts NOR embeddings — same chokepoint as _index_one.
        self._seed_secret()
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            n = conn.execute(
                "SELECT COUNT(*) FROM embeddings WHERE path LIKE '%vault-secret.md'").fetchone()[0]
            self.assertEqual(n, 0)
            ex = conn.execute(
                "SELECT excluded FROM manifest WHERE path LIKE '%vault-secret.md'").fetchone()
            self.assertEqual(ex[0], 1)
        finally:
            conn.close()

    def test_hand_inserted_secret_vector_is_suppressed_at_read_time(self):
        # REQ-SEC-02 read-time floor (03 §5 / 04 §5): even a hand-inserted embeddings row for a
        # secret note is filtered out by the query-time embeddings⋈manifest secret guard.
        self._seed_secret()
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            if semantic is not None:
                import numpy as np  # lazy (06 §5.0)
                vec = np.zeros(semantic.EMBED_DIM, dtype=np.float32)
                vec[0] = 1.0
                conn.execute(
                    "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?)",
                    ("knowledge/inbox/vault-secret.md", semantic.MODEL_ID, semantic.EMBED_DIM,
                     semantic.vector_to_blob(vec)))
                conn.commit()
                matrix, paths = memory._load_embedding_matrix(conn, memory.INDEX_SCOPE_DEFAULT)
                self.assertNotIn("knowledge/inbox/vault-secret.md", paths)
        finally:
            conn.close()
        for argv in (["recall", "automation api credential"],
                     ["recall", "automation api credential", "--json"]):
            code, out, _ = self.run_cli(argv)
            self.assertEqual(code, 0)
            self.assertNotIn("vault-secret.md", out)
            self.assertNotIn(SECRET_TOKEN, out)


# --- 5.6 RebuildTest — derived-cache rebuildability (SC-6) ------------------


@unittest.skipUnless(SEMANTIC_IMPORTABLE, "semantic module not importable (no numpy)")
class RebuildTest(SemanticTestCase):
    def test_drop_embeddings_table_then_rebuild_identical_results(self):
        # SC-6: the embeddings table is a derived cache. Drop it, force a full rebuild from files
        # via `index --rebuild`, and the fused recall result set is identical (REQ-IDX-02). A bare
        # `index` would hit the stat fast-path and not re-embed unchanged files, so the canonical
        # derived-cache rebuild is --rebuild (drop+recreate+reindex, _rebuild_index).
        self.write_note("notes", "alpha.md",
                        self._note(title="Model routing", body="engine choice"))
        self.write_note("notes", "beta.md", self._note(title="Cron", body="scheduled tasks"))
        _install_fake_embedder(self, ranking={
            "knowledge/notes/alpha.md": 1, "knowledge/notes/beta.md": 2})
        before = json.loads(self.run_cli(["recall", "which engine", "--json"])[1])
        conn = self._open_index()
        try:
            conn.execute("DELETE FROM embeddings")
            conn.commit()
        finally:
            conn.close()
        self.run_cli(["index", "--rebuild"])    # drop+recreate+reindex (03 §6)
        after = json.loads(self.run_cli(["recall", "which engine", "--json"])[1])
        self.assertEqual([h["path"] for h in before], [h["path"] for h in after])

    def test_delete_whole_db_then_rebuild(self):
        # SC-6: deleting the entire index.db is recoverable — _open_index_or_rebuild + index
        # re-creates schema (incl. embeddings) and re-embeds from files.
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.run_cli(["index"])
        memory._index_path().unlink()
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        code, out, _ = self.run_cli(["recall", "quasar"])
        self.assertEqual(code, 0)
        self.assertIn("alpha.md", out)


# --- 5.7 PinGuardTest — model/dim mismatch forces rebuild (REQ-MAINT-01) ----


@unittest.skipUnless(SEMANTIC_IMPORTABLE, "semantic module not importable (no numpy)")
class PinGuardTest(SemanticTestCase):
    def test_stored_model_id_mismatch_clears_embeddings(self):
        # REQ-MAINT-01 (03 §4): a stored row whose model_id no longer matches the pin is purged on
        # the next _open_index / refresh — swapping models can never silently mix vector spaces.
        import numpy as np  # lazy
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            vec = np.zeros(semantic.EMBED_DIM, dtype=np.float32)
            vec[0] = 1.0
            conn.execute(
                "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET model_id=excluded.model_id, vector=excluded.vector",
                ("knowledge/notes/alpha.md", "WRONG/old-model", semantic.EMBED_DIM,
                 semantic.vector_to_blob(vec)))
            conn.commit()
        finally:
            conn.close()
        conn = memory._open_index_or_rebuild()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            stale = conn.execute(
                "SELECT COUNT(*) FROM embeddings WHERE model_id = 'WRONG/old-model'").fetchone()[0]
            self.assertEqual(stale, 0)
        finally:
            conn.close()

    def test_stored_dim_mismatch_clears_embeddings(self):
        # REQ-MAINT-01: a stored dim != EMBED_DIM is equally a stale-rebuild trigger (03 §4).
        import numpy as np
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            conn.execute(
                "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET dim=excluded.dim, vector=excluded.vector",
                ("knowledge/notes/alpha.md", semantic.MODEL_ID, 128,
                 np.zeros(128, dtype=np.float32).tobytes()))
            conn.commit()
        finally:
            conn.close()
        conn = memory._open_index_or_rebuild()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            bad = conn.execute("SELECT COUNT(*) FROM embeddings WHERE dim != ?",
                               (semantic.EMBED_DIM,)).fetchone()[0]
            self.assertEqual(bad, 0)
        finally:
            conn.close()


# --- 5.8 StalenessTest — incremental re-embed only the changed note ----------


@unittest.skipUnless(SEMANTIC_IMPORTABLE, "semantic module not importable (no numpy)")
class StalenessTest(SemanticTestCase):
    def _install_counting_embedder(self, counter):
        # Patch is_available()=True + a counting embed_texts so the warm build actually stores
        # vectors (no live model needed); the count is the point, the vectors are arbitrary.
        import numpy as np

        def _embed(texts):
            counter.append(len(texts))
            rows = np.zeros((len(texts), semantic.EMBED_DIM), dtype=np.float32)
            if len(texts):
                rows[:, 0] = 1.0
            return rows

        self.addCleanup(setattr, semantic, "is_available", semantic.is_available)
        self.addCleanup(setattr, semantic, "embed_texts", semantic.embed_texts)
        semantic.is_available = lambda: True
        semantic.embed_texts = _embed

    def test_edit_re_embeds_only_changed_note(self):
        # REQ-IDX-03 (03 §3): editing ONE note re-embeds exactly that one note (content-hash
        # staleness), not the whole vault.
        counts: list[int] = []
        self._install_counting_embedder(counts)
        self.write_note("notes", "a.md", self._note(title="A", body="alpha body"))
        path_b = self.write_note("notes", "b.md", self._note(title="B", body="beta body"))
        self.run_cli(["index"])                 # warm build: both notes embedded once
        counts.clear()
        path_b.write_text(self._note(title="B", body="beta body REWRITTEN"), encoding="utf-8")
        self.run_cli(["recall", "rewritten"])   # refresh-before-serve (REQ-IDX-03)
        self.assertEqual(sum(counts), 1)        # ONLY the edited note re-embedded

    def test_warm_steady_state_does_zero_embed_work(self):
        # REQ-PERF-01 / 03 §3: nothing edited -> the stat fast-path re-embeds NOTHING.
        counts: list[int] = []
        self._install_counting_embedder(counts)
        self.write_note("notes", "a.md", self._note(title="A", body="alpha"))
        self.run_cli(["index"])                 # warm
        counts.clear()
        self.run_cli(["recall", "alpha"])       # nothing changed
        self.assertEqual(sum(counts), 0)        # zero embed work warm (03 §3)


# --- 5.9 PerfTest — warm fused recall under a loose CI ceiling (SC-5) --------


@unittest.skipUnless(SEMANTIC_AVAILABLE, "fastembed + pinned model not available")
class PerfTest(SemanticTestCase):
    WARM_CEILING_S = 2.5    # generous CI tripwire (SC-5 personal target is ~1s); VOLATILE

    def test_warm_fused_recall_under_ci_ceiling(self):
        # SC-5 / REQ-PERF-01: a warm fused recall (index already built, nothing edited -> zero
        # re-embed, 03 §3) completes well under a loose ceiling.
        import time
        for i in range(8):
            self.write_note("notes", f"n{i}.md",
                            self._note(title=f"N{i}", body=f"body about topic {i} and routing"))
        self.run_cli(["index"])
        self.run_cli(["recall", "which model handles a task"])   # prime the model singleton
        t0 = time.monotonic()
        code, _out, _err = self.run_cli(["recall", "how is a task routed to a model"])
        elapsed = time.monotonic() - t0
        self.assertEqual(code, 0)
        self.assertLess(elapsed, self.WARM_CEILING_S,
                        f"warm fused recall took {elapsed:.2f}s (ceiling {self.WARM_CEILING_S}s)")


# --- 5.10 AuditAndFooterTest — positive footer + hashed-query audit ----------


@unittest.skipUnless(SEMANTIC_IMPORTABLE, "semantic module not importable (no numpy)")
class AuditAndFooterTest(SemanticTestCase):
    def test_index_rebuild_is_audited(self):
        # SC-8 / REQ-OBS-01: an `index` run (which builds embeddings, 03 §6) writes an "index"
        # audit line — the embed-rebuild half of the observability requirement.
        _install_fake_embedder(self, ranking={"knowledge/notes/routing.md": 1})
        self.write_note("notes", "routing.md", self._note(title="Routing", body="assign a model"))
        self.run_cli(["index"])
        lines = [json.loads(l) for l in
                 memory._audit_path().read_text(encoding="utf-8").splitlines() if l.strip()]
        self.assertTrue(any(r.get("op") == "index" for r in lines))

    def test_semantic_used_footer_and_hashed_query_audit(self):
        # SC-8 / REQ-OBS-01 (04 §8): a successful fused recall reports semantic-USED (not degraded)
        # and the recall audit line records the query as a SHA-256 hash only, never the plaintext.
        import hashlib
        _install_fake_embedder(self, ranking={"knowledge/notes/routing.md": 1})
        self.write_note("notes", "routing.md",
                        self._note(title="Model Routing policy",
                                   body="how a task is assigned a model"))
        query = "which model runs a task"
        code, _out, err = self.run_cli(["recall", query])
        self.assertEqual(code, 0)
        self.assertIn("semantic recall on", err.lower())
        self.assertNotIn("unavailable", err.lower())
        self.assertNotIn("lexical-only", err.lower())
        audit = memory._audit_path().read_text(encoding="utf-8")
        self.assertNotIn(query, audit)
        qhash = hashlib.sha256(" ".join(query.split()).lower().encode("utf-8")).hexdigest()
        lines = [json.loads(l) for l in audit.splitlines() if l.strip()]
        self.assertTrue(any(r.get("op") == "recall" and r.get("q_sha256") == qhash
                            for r in lines))


# --- 5.x Symbol coverage (06 §6a) — each new symbol exercised by name -------


class SymbolCoverageTest(SemanticTestCase):
    """Directly exercise the new public/handler symbols named in 06 §6(a) (dep-free half).

    The embedding-only symbols (cosine_topk, vector_to_blob/blob_to_vector round-trip) are
    exercised by name in the numpy-gated test below; the pipeline symbols here need no model.
    """

    def _q(self, query=""):
        return memory.RecallQuery(query=query, tag=None, note_type=None, status=None,
                                  as_json=False, include_sources=False, include_aged=False)

    def test_rrf_fuse_and_projection_and_synthesize(self):
        # _rrf_fuse / _to_recall_results / _synthesize_semantic_hits by name (04 §3/§5/§6).
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            lexical = memory._fts_search(conn, self._q("quasar"))
            fusion = memory._rrf_fuse(lexical, [], conn, self._q("quasar"))
            self.assertIsInstance(fusion, memory.FusionResult)
            results = memory._to_recall_results(fusion.hits, fusion.origins)
            if results:
                self.assertEqual(
                    set(results[0]),
                    {"path", "title", "snippet", "type", "status", "created", "score",
                     "markers", "origin"})
            self.assertEqual(memory._synthesize_semantic_hits(conn, [], self._q("quasar")), {})
        finally:
            conn.close()

    def test_semantic_search_empty_query_degrades(self):
        # _semantic_search by name: empty query -> ([], False), never raises (04 §7).
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            hits, used = memory._semantic_search(conn, self._q(""))
            self.assertEqual(hits, [])
            self.assertFalse(used)
        finally:
            conn.close()

    def test_refresh_embeddings_and_load_matrix_by_name(self):
        # _refresh_embeddings (no-op warm path) + _load_embedding_matrix by name (03 §3/§5).
        conn = self._open_index()
        try:
            memory._refresh_embeddings(conn, changed_texts=[], deleted_paths=[])  # no-op
            matrix, paths = memory._load_embedding_matrix(conn, memory.INDEX_SCOPE_DEFAULT)
            self.assertIsInstance(paths, list)
        finally:
            conn.close()

    @unittest.skipUnless(SEMANTIC_IMPORTABLE, "semantic module not importable (no numpy)")
    def test_blob_round_trip_and_cosine_topk_by_name(self):
        # vector_to_blob/blob_to_vector round-trip + cosine_topk by name (00 §4/§5).
        import numpy as np
        vec = np.zeros(semantic.EMBED_DIM, dtype=np.float32)
        vec[0] = 1.0
        blob = semantic.vector_to_blob(vec)
        back = semantic.blob_to_vector(blob)
        self.assertTrue(np.allclose(vec, back))
        matrix = np.asarray([vec, np.roll(vec, 1)], dtype=np.float32)
        hits = semantic.cosine_topk(vec, matrix, ["a.md", "b.md"], k=1)
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0].path, "a.md")

    def test_rank_hits_and_detect_conflicts_by_name(self):
        # _rank_hits + _detect_conflicts by name (06 §6(a); spec 03 §5, 04 conflict layer).
        # An archived hit carries [stale]; a conflicts-with pair both get [conflict].
        self.write_note("archive", "archived-pick.md",
                        self._note(tags=("concept", "status/archived"),
                                   title="Archived pick", body="orbit telemetry"))
        self.write_note("notes", "local-first.md",
                        self._note(title="Local first", body="orbit telemetry",
                                   extra=['conflicts-with: "[[cloud-first]]"']))
        self.write_note("notes", "cloud-first.md",
                        self._note(title="Cloud first", body="orbit telemetry",
                                   extra=['conflicts-with: "[[local-first]]"']))
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            hits = memory._fts_search(conn, self._q("orbit"))
            ranked = memory._rank_hits(hits, self._q("orbit"))
            self.assertTrue(ranked)
            arch = next((rh for rh in ranked if "archived-pick" in rh.hit.path), None)
            self.assertIsNotNone(arch)
            self.assertIn(memory.MARKER_STALE, arch.markers)
            flagged = memory._detect_conflicts(ranked)
            by_path = {rh.hit.path: rh for rh in flagged}
            for name in ("local-first", "cloud-first"):
                rh = next((rh for p, rh in by_path.items() if name in p), None)
                self.assertIsNotNone(rh)
                self.assertIn(memory.MARKER_CONFLICT, rh.markers)
        finally:
            conn.close()


if __name__ == "__main__":
    unittest.main()
