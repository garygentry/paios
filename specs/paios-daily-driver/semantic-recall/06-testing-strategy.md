# 06 — Testing Strategy (semantic-recall)

> Feature: `semantic-recall` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 (§8 Testing Approach) · Forge implementation spec
>
> How to test semantic-recall. Mirrors the shipped `fts5-recall` approach
> (`specs/fts5-recall/06-testing-strategy.md`) and the live `tools/test_recall.py`: stdlib
> `unittest` only, temp-vault isolation via `PAIOS_REPO_ROOT`, assert on **stable structure**
> (exit codes, ordering, markers, JSON keys, table rows) not prose. New tests live in
> **`tools/test_semantic.py`**; the `ImportHygieneTest` in **`tools/test_recall.py`** is
> amended (not replaced). The extended `eval` set (`05-eval-and-seed-corpus.md`) is the
> acceptance plan beyond unit tests.
>
> Binds to types/constants in `00-core-definitions.md` (`RecallResult`, `SemanticHit`,
> `FusionResult`, `Origin`, `MODEL_ID`, `EMBED_DIM`, `RRF_K`, `EVAL_CRITERIA`,
> `EVAL_SCHEMA_VERSION`, `SemanticUnavailableError`, `vector_to_blob`/`blob_to_vector`); the
> layout/seam in `01-architecture-layout.md` (the two CI lanes §7, the per-file allowed-import
> sets §6.3); the module API in `02-embedding-runtime.md`; the storage/refresh in
> `03-index-and-storage.md`; and the fusion/recall pipeline in `04-fusion-and-recall.md`.

## Requirement Coverage

| REQ ID / SC | Verified by | Section |
|---|---|---|
| SC-1 | RRF surfaces a no-shared-terms paraphrase note above an unrelated lexical match | 5.2 (`FusionTest`) |
| SC-7 / REQ-RECALL-04 | `--json` `RecallResult` projection has the 8 inherited keys + `origin` (9-key contract) | 5.2 (`test_json_projection_has_nine_keys_including_origin`) |
| SC-2 | No Phase-1 regression (existing suites green) + the `semantic` eval criterion gates | 4, 8 (`ImportHygieneTest` + eval gate) |
| SC-3 | Degradation: `semantic=None` / unavailable → cited lexical hits + footer, exit 0, **both lanes** | 5.3 (`DegradationTest`) |
| SC-4 / REQ-SEC-01 | No-egress: socket monkeypatch over index + recall embedding paths → zero network | 5.4 (`NoEgressTest`) |
| SC-4 / REQ-SEC-02 | Secret floor: no `embeddings` row AND absent from semantic results (write + read) | 5.5 (`SecretFloorTest`) |
| SC-6 | Rebuild: delete embeddings table / DB, rebuild from files, identical results | 5.6 (`RebuildTest`) |
| REQ-RECALL-06 | Freshness / conflict / retention markers survive fusion | 5.2 (`FusionTest`) |
| REQ-MAINT-01 | Pin guard: stored `model_id`/`dim` mismatch forces rebuild | 5.7 (`PinGuardTest`) |
| REQ-IDX-03 | Staleness: edited note re-embeds only that note; warm steady-state does zero embed work | 5.8 (`StalenessTest`) |
| REQ-DEGRADE-01/02 | Lexical-only fallback + the degraded stderr footer notice | 5.3 (`DegradationTest`) |
| SC-5 / REQ-PERF-01 | Warm semantic recall under a loose CI latency ceiling | 5.9 (`PerfTest`) |
| SC-8 / REQ-OBS-01 | Positive "semantic used" footer + hashed-query/rebuild audit entry | 5.10 (`AuditAndFooterTest`) |
| REQ-SEC-01 (module floor) | `ImportHygieneTest` positively constrains `semantic.py` to `{fastembed, numpy, memory}` | 4 |
| (embedding API) | `is_available`, vector shape/dim/L2-norm, `cosine_topk` ordering | 5.1 (`EmbeddingPathTest`) |

## 1. Framework, Layout & Commands

- **Framework:** Python stdlib `unittest` only — no pytest, no `mock`, no third-party runner
  (C-FTS5-BUILD; the `ImportHygieneTest` floor). The embedding-path tests use `numpy` directly
  (it is the embedding lane's dep) but **only inside `tools/test_semantic.py`**, which is itself
  scanned by `ImportHygieneTest` (§4) — `test_recall.py` stays stdlib-pure.
- **New file:** `tools/test_semantic.py` (§5). **Edited file:** `tools/test_recall.py` — the
  `ImportHygieneTest` amendment only (§4); every other class in it is **unchanged** (no Phase-1
  regression, SC-2). `tools/test_memory.py` is unchanged.
- **Run command (unchanged `forge.config.json` `testCommand`, `01` §7):**
  `python3 -m unittest discover -s tools -p 'test_*.py'` — runs all three suites in one command.
- **Type-check (`typeCheckCommand` extended, `01` §7):**
  `python3 -m py_compile tools/semantic.py tools/test_semantic.py` (added to the existing
  `memory.py`/`test_recall.py` compile step).

### 1.1 Two CI lanes (`01` §7 — the central new testing constraint)

The suite MUST pass **both** ways, on the same source, with **no code change** between lanes:

| Lane | Setup | Exercises | Skips |
|------|-------|-----------|-------|
| **embedding** | `pip install -r tools/requirements-semantic.txt` + the §5 pre-fetch of the pinned model into `.cache/fts5/models/` (`01` §5) | the full embedding path (`is_available()` true, real vectors, fusion, embed-refresh) | nothing |
| **lexical-only** | no `fastembed`/model installed (`semantic = None` per `00` §1.1) | lexical-only recall, degradation, the pin/staleness logic that does not need a live model | embedding-path-only tests via `@unittest.skipUnless` |

**Neither lane makes a network call** (REQ-SEC-01) — the no-egress socket monkeypatch (§5.4) is
asserted in both. The branching mechanism:

```python
import importlib.util

def _semantic_importable() -> bool:
    """True iff tools/semantic.py imports AND the pinned model is loadable offline.

    Drives @unittest.skipUnless for embedding-PATH tests (those needing real vectors). Mirrors
    the production degradation gate (00 §1.1 import seam + 02 §4 is_available) so a test host
    without the dep/model lands in the lexical-only lane exactly as production would. NEVER
    raises (a probe must not crash discovery); any failure → False → the test is skipped.
    """
    try:
        import semantic                      # the guarded module (00 §1.1)
    except Exception:
        return False
    try:
        return bool(semantic.is_available())  # fastembed + model loadable offline (02 §4)
    except Exception:
        return False


SEMANTIC_AVAILABLE = _semantic_importable()
```

- **Embedding-path tests** (real vectors required — `EmbeddingPathTest`, the real-model half of
  `FusionTest`, `NoEgressTest`'s embedding assertion) are decorated
  `@unittest.skipUnless(SEMANTIC_AVAILABLE, "fastembed + pinned model not available")`. They
  **run only in the embedding lane** and are reported as skipped (not failed) in the lexical-only
  lane.
- **Degradation tests** (`DegradationTest`, §5.3) force `semantic = None` (or `is_available()`
  False) via monkeypatch and **MUST run in BOTH lanes** — they are *never* skipped. In the
  embedding lane they prove that forcing degradation still works even when the dep is present; in
  the lexical-only lane they prove the natural-degradation default. They are dep-free by
  construction (they assert the *absence* of semantic behavior), so they need no real model.
- **Pin-guard / staleness / secret-floor / rebuild** tests that assert on the `embeddings` table
  and the refresh *bookkeeping* (rows present/absent, restamped `model_id`) can run **without a
  live model** by inserting hand-crafted vectors / using the deterministic fake-embed stub
  (§3) — they are *not* skipped, so the lexical-only lane still covers the storage invariants.
  Only assertions that require *real* model output (semantic ranking quality) are
  `skipUnless`-gated.

> **Why a probe, not a hard import:** importing `numpy` at the top of `test_semantic.py` is
> acceptable in the embedding lane but would crash discovery in a strict no-numpy lexical-only
> lane. So `test_semantic.py` imports `numpy` **lazily inside** the embedding-path tests /
> the fake-embed helper, exactly as `semantic.py` imports `fastembed` lazily (`02` §2). The
> degradation tests use **no** numpy. See §5.0.

## 2. Isolation: temp vault + temp cache (reuse the live pattern)

`test_semantic.py` reuses the **established** `PAIOS_REPO_ROOT`-isolated fixture by subclassing
the live `RecallTestCase` from `tools/test_recall.py` (which itself subclasses
`test_memory.VaultTestCase`). `RecallTestCase` already provides the exact isolation
semantic-recall needs — a temp vault **and** a cleaned temp `.cache/fts5/` per test (verified at
`tools/test_recall.py` lines 50–85):

- `setUp` makes a `TemporaryDirectory`, sets `PAIOS_REPO_ROOT` to it, creates
  `knowledge/{inbox,notes,archive,sources,maps}/`, then (the `RecallTestCase` override) cleans
  and recreates `<tmp>/.cache/fts5/`. Because `_cache_dir()` resolves through `PAIOS_REPO_ROOT`,
  the `index.db` (now with the `embeddings` table), the audit log, **and** the
  `.cache/fts5/models/` cache (`01` §3) all land under the temp tree — never the real `.cache/`.
- Inherited helpers used unchanged: `write_note(folder, filename, text) -> Path`,
  `run_cli(argv: list[str]) -> (code, stdout, stderr)`, `_note(...)`, `_open_index()`,
  `_today()`. **`run_cli` takes a list** — call sites use `self.run_cli(["recall", "q"])`, never
  varargs (interface parity, `fts5-recall` `06` §2).

```python
# tools/test_semantic.py — base case reuses the live RecallTestCase unchanged.
import test_recall   # the shipped suite; RecallTestCase = temp vault + temp .cache/fts5/

class SemanticTestCase(test_recall.RecallTestCase):
    """Temp-vault + temp-cache isolation for semantic-recall tests.

    Inherits RecallTestCase.setUp (temp vault + PAIOS_REPO_ROOT + clean .cache/fts5/) and
    run_cli/write_note/_note unchanged (06 §2). The models/ cache dir (01 §3) lives under the
    same temp .cache/fts5/, so the pre-fetched ONNX model in the embedding lane is shared
    read-only across tests (it is NOT re-fetched per test — local_files_only, 02 §3).
    """
    # No new setUp needed: RecallTestCase already cleans <tmp>/.cache/fts5/ each test.
    # The models/ subdir (read-only model cache) is created on demand by _models_dir() (01 §3).
```

Every test is hermetic and parallel-safe and never touches `knowledge/` or the real `.cache/`
(REQ-SEC-03). The model cache is the single exception: in the embedding lane it is pre-fetched
**once** into the operator/CI cache and loaded `local_files_only=True` — tests never download it
(REQ-SEC-01).

## 3. Fixtures & the deterministic fake-embedding stub

Two fixture families, mirroring the `fts5-recall` "real temp DB, real temp files, no mocks"
rule (`fts5-recall` `06` §4), with one addition for ranking stability:

### 3.1 Seed-note fixtures (align with spec `05`)

Behavior tests build conformant notes with the inherited `_note(...)` builder, exactly as
`test_recall.py` does. Any net-new seed notes referenced by the `semantic` eval criterion
(`05-eval-and-seed-corpus.md`) MUST be **real, conformant** notes that pass `memory.py verify`
and the CI SC-3 gate (REQ-EVAL-03) — they are authored under spec `05`, not invented here; this
suite reuses their shape for the fusion/paraphrase tests (a "concept" note whose body shares
*meaning but no wording* with the query — §5.2).

### 3.2 The deterministic fake-embedding stub (dep-free ranking stability)

The real ONNX model's vectors are deterministic but **opaque** — asserting an exact RRF ordering
against real cosine scores is brittle (C-7: the model may drift). For the **fusion / ranking**
tests (§5.2) where the *RRF arithmetic* is under test (not the model's semantic quality), inject
a **deterministic fake embedder** so the semantic list order is fixed and assertions are stable
**and dep-free** (runs in both lanes). The stub patches `semantic`'s public functions:

```python
def _install_fake_embedder(testcase, *, ranking: dict[str, int]) -> None:
    """Monkeypatch semantic.* to deterministic vectors so RRF ordering is exactly assertable.

    `ranking` maps note path -> intended semantic rank (1 == most similar to the test query).
    The stub builds orthogonal-ish unit vectors whose cosine to a fixed query vector decreases
    with rank, so cosine_topk (00 §5) returns the notes in `ranking` order. Patches:
      - semantic.is_available  -> lambda: True
      - semantic.embed_query   -> returns the fixed query vector
      - semantic.embed_texts   -> returns the per-path vectors (order matches input texts)
    The real cosine_topk / _rrf_fuse / _rank_hits run UNCHANGED — only the embeddings are faked,
    so the FUSION arithmetic (04 §3) and the post-fusion quality passes (04 §4) are genuinely
    exercised. Restored in tearDown via testcase.addCleanup (no leakage across tests).

    numpy is imported LAZILY here so this helper is only used in tests that opt into it; it is
    never touched on a no-numpy lexical-only host (those tests don't call this helper).
    """
    import numpy as np                       # lazy: only the fake-embed tests import numpy
    import semantic

    dim = semantic.EMBED_DIM
    qvec = np.zeros(dim, dtype=np.float32); qvec[0] = 1.0
    # vector_for(rank): cosine to qvec strictly decreasing in rank, all unit-norm.
    def _vec_for_rank(r: int) -> "np.ndarray":
        v = np.zeros(dim, dtype=np.float32)
        v[0] = 1.0 / float(r)               # higher rank (smaller r) -> larger cos with qvec[0]
        v[r % dim] += 1.0                    # an orthogonal-ish component so vectors differ
        return (v / np.linalg.norm(v)).astype(np.float32)

    path_to_vec = {p: _vec_for_rank(r) for p, r in ranking.items()}

    def _fake_embed_texts(texts):           # caller passes paths-as-texts in the fusion tests
        return np.asarray([path_to_vec.get(t, qvec) for t in texts], dtype=np.float32)

    testcase.addCleanup(setattr, semantic, "is_available", semantic.is_available)
    testcase.addCleanup(setattr, semantic, "embed_query", semantic.embed_query)
    testcase.addCleanup(setattr, semantic, "embed_texts", semantic.embed_texts)
    semantic.is_available = lambda: True
    semantic.embed_query = lambda text: qvec
    semantic.embed_texts = _fake_embed_texts
```

> **When to use the real model vs. the stub.** Use the **real model** (embedding lane only,
> `skipUnless`) for `EmbeddingPathTest` (§5.1) — the point there is that the *actual* model
> produces correctly-shaped, normalized, semantically-ordered vectors. Use the **stub** for the
> fusion/marker tests (§5.2) so the RRF/quality arithmetic is asserted exactly and runs in
> **both** lanes (a fake `is_available()=True` makes the lexical-only lane exercise the fusion
> code too). The stub never touches the network and never loads the model.

### 3.3 The no-socket guard (reuse the live `_NoSocketGuard`)

`tools/test_recall.py` already defines `_NoSocketGuard` (lines 638–660): a context manager that
replaces `socket.socket` **and** `socket.create_connection` with a function that raises
`AssertionError("network access attempted (socket created)")`, restoring them on exit.
`test_semantic.py` **reuses it unchanged** (`test_recall._NoSocketGuard`) — it is the
authoritative no-egress mechanism (§5.4), already proven on the recall + eval paths.

## 4. EDITED `tools/test_recall.py` (SC-2, REQ-SEC-01)

`test_recall.py` takes **three** edits in this feature, all preserving Phase-1 green (SC-2):

1. **The `ImportHygieneTest` amendment** (§4.1–§4.2 below) — the main change.
2. **The `_valid_eval_dataset()` fixture helper** (`~line 707`): build fixtures with
   `schema_version: memory.EVAL_SCHEMA_VERSION` (not `memory.SCHEMA_VERSION`), landed atomically
   with the eval decoupling — see `05` §4d. Without it, `BrokenEvalGateTest`/`EvalDatasetErrorTest`
   regress once `SCHEMA_VERSION`→2 (the validator now expects `EVAL_SCHEMA_VERSION`=1).
3. **The stale "seven" sweep into this file**: reword the `_valid_eval_dataset` docstring
   `:699` "all 7 criteria" → "all `EVAL_CRITERIA` criteria", and the cosmetic
   `BrokenEvalGateTest:757` "report < 7/7" comment.

The `ImportHygieneTest` amendment is **additive**: `semantic.py` is **added to the scanned file
set** with its own per-file allowed set, and `test_recall.py`'s own allowed set gains `semantic`.
It is a **positive constraint, not a subtractive exemption** — a stray `import requests` in
`semantic.py` makes the suite **fail** (the no-egress floor, REQ-SEC-01, becomes test-enforced for
the new module).

### 4.1 BEFORE (current, `tools/test_recall.py:101–122`)

```python
class ImportHygieneTest(unittest.TestCase):
    def test_no_third_party_imports(self):
        allowed = set(sys.stdlib_module_names) | {"memory", "test_memory"}
        here = Path(__file__).resolve().parent
        for fname in ("memory.py", "test_recall.py"):
            with self.subTest(file=fname):
                tree = ast.parse((here / fname).read_text(encoding="utf-8"))
                roots: set[str] = set()
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import):
                        for alias in node.names:
                            roots.add(alias.name.split(".")[0])
                    elif isinstance(node, ast.ImportFrom):
                        if node.level == 0 and node.module:
                            roots.add(node.module.split(".")[0])
                offenders = sorted(r for r in roots if r not in allowed)
                self.assertEqual(offenders, [],
                                 f"{fname}: non-stdlib imports {offenders}")
```

Two problems for semantic-recall: (a) the allowed set is a **single** set applied to every
scanned file, and (b) `semantic.py` is **not scanned at all** — its third-party imports are
currently invisible to the guard.

### 4.2 AFTER (the amendment — per-file allowed sets, `semantic.py` scanned)

The single `allowed` set becomes a **per-file** dict (the exact dict from `01` §6.3), and the
loop iterates that dict's keys (adding `semantic.py`):

```python
class ImportHygieneTest(unittest.TestCase):
    def test_no_third_party_imports(self):
        # SC-2 / REQ-SEC-01: each file is constrained to its OWN allowed import roots. This is an
        # ADDITIVE POSITIVE CONSTRAINT, not an exemption: memory.py stays strictly stdlib-only,
        # and semantic.py is now SCANNED and positively pinned to {fastembed, numpy, memory} — a
        # stray `import requests`/`httpx`/`urllib.request` in semantic.py FAILS the suite, so the
        # no-egress floor (REQ-SEC-01) and the pinned-dep list (01 §4) are documented in the test
        # itself (01 §6.3, 00 §1.2).
        stdlib = set(sys.stdlib_module_names)
        per_file_allowed = {
            "memory.py":      stdlib | {"memory", "test_memory"},
            "test_recall.py": stdlib | {"memory", "test_memory", "semantic"},
            "semantic.py":    stdlib | {"fastembed", "numpy", "memory"},
        }
        here = Path(__file__).resolve().parent
        for fname, allowed in per_file_allowed.items():
            with self.subTest(file=fname):
                tree = ast.parse((here / fname).read_text(encoding="utf-8"))
                roots: set[str] = set()
                for node in ast.walk(tree):
                    if isinstance(node, ast.Import):
                        for alias in node.names:
                            roots.add(alias.name.split(".")[0])
                    elif isinstance(node, ast.ImportFrom):
                        # Absolute imports only (level 0); skip relative.
                        if node.level == 0 and node.module:
                            roots.add(node.module.split(".")[0])
                offenders = sorted(r for r in roots if r not in allowed)
                self.assertEqual(offenders, [],
                                 f"{fname}: imports outside its allowed set {offenders}")
```

Notes binding the amendment to the rest of the suite:

- **`semantic.py` is scanned even in the lexical-only lane.** `ImportHygieneTest` AST-walks the
  **source text** — it does **not import** `semantic.py` — so it runs and passes regardless of
  whether `fastembed`/`numpy` are installed. The guard is purely static; it never executes the
  module. (This is why the amendment lives in `test_recall.py`, the stdlib-pure suite, not in
  `test_semantic.py`.)
- **`test_semantic.py` is NOT added to this per-file dict.** It legitimately uses `numpy` (the
  fake-embed stub, §3.2) and `semantic` — constraining it would fight the embedding-lane design.
  Its import discipline is instead the lazy-numpy convention (§5.0) plus the fact that it lives
  in the embedding lane. (If a future tightening is desired, add `test_semantic.py` with
  `stdlib | {numpy, semantic, memory, test_recall, test_memory}`.)
- **No regression (SC-2):** every other class in `test_recall.py`
  (`IndexRefreshTest`, `RankingTest`, `FilterParityTest`, `ConflictTest`, `NegativeMemoryTest`,
  `AuditTest`, `PerfAndNetworkTest`, the eval-error tests, `NoRegressionTest`) is **untouched**
  and must stay green — the refactor (`04` §2) keeps the lexical-only path byte-for-byte.

## 5. NEW `tools/test_semantic.py` — per-class coverage

### 5.0 Import discipline (the lexical-only lane must not crash discovery)

`test_semantic.py`'s **module top** imports only stdlib + the local siblings (`unittest`,
`socket`, `sqlite3`, `json`, `importlib.util`, `test_recall`, `test_memory`, and the guarded
`import semantic` wrapped so a missing module leaves a `None`). **`numpy` is imported lazily**
inside the embedding-path tests and the fake-embed helper (§3.2) — never at module top — so the
file imports cleanly on a strict no-numpy host (the lexical-only lane), where only the
degradation tests run and they touch no numpy.

```python
from __future__ import annotations
import importlib.util, json, socket, sqlite3, unittest
import test_recall, test_memory          # the live fixtures (06 §2) + _NoSocketGuard (06 §3.3)
try:
    import semantic                        # guarded — mirrors memory.py's seam (00 §1.1)
except Exception:
    semantic = None
# numpy is imported LAZILY inside the @skipUnless tests / the fake-embed helper (§3.2, §5.0).
```

### 5.1 `EmbeddingPathTest` — the real model (embedding lane only)

`@unittest.skipUnless(SEMANTIC_AVAILABLE, ...)` — runs only when the dep + pinned model are
present. Verifies `semantic.py`'s public surface against the **real** model (`02` §4–§8).

```python
@unittest.skipUnless(SEMANTIC_AVAILABLE, "fastembed + pinned model not available")
class EmbeddingPathTest(SemanticTestCase):
    def test_is_available_true_with_dep_and_model(self):
        # 02 §4: with the pinned model pre-fetched offline, is_available() is True and NEVER
        # raises. (SEMANTIC_AVAILABLE already gates this class, so this asserts the contract.)
        self.assertTrue(semantic.is_available())

    def test_embed_query_shape_dim_and_l2_norm(self):
        import numpy as np                  # lazy (§5.0)
        vec = semantic.embed_query("how do we pick which model runs a task?")
        self.assertEqual(vec.shape, (semantic.EMBED_DIM,))   # (384,) — 00 §6
        self.assertEqual(vec.dtype, np.float32)
        self.assertAlmostEqual(float(np.linalg.norm(vec)), 1.0, places=5)  # L2-normalized (02 §7)

    def test_embed_texts_batch_shape_and_per_row_norm(self):
        import numpy as np
        m = semantic.embed_texts(["alpha body", "beta body", "gamma body"])
        self.assertEqual(m.shape, (3, semantic.EMBED_DIM))
        self.assertEqual(m.dtype, np.float32)
        norms = np.linalg.norm(m, axis=1)
        self.assertTrue(np.allclose(norms, 1.0, atol=1e-5))  # every row unit-norm (02 §5/§7)

    def test_embed_texts_empty_returns_zero_by_dim(self):
        m = semantic.embed_texts([])
        self.assertEqual(m.shape, (0, semantic.EMBED_DIM))   # 02 §5 (no model call needed)

    def test_embed_is_deterministic(self):
        import numpy as np
        a = semantic.embed_query("retrieval policy")
        b = semantic.embed_query("retrieval policy")
        self.assertTrue(np.allclose(a, b))                   # same input -> same vector

    def test_cosine_topk_orders_descending_and_respects_k(self):
        # 00 §5 / 02 §8: build three notes; the query is near note A. cosine_topk returns A first,
        # in descending order, capped at k. paths[i] labels matrix[i].
        import numpy as np
        texts = ["machine learning model routing", "garden vegetables soil",
                 "deep learning inference"]
        paths = ["knowledge/notes/a.md", "knowledge/notes/b.md", "knowledge/notes/c.md"]
        matrix = semantic.embed_texts(texts)
        qvec = semantic.embed_query("which model serves the request")
        hits = semantic.cosine_topk(qvec, matrix, paths, k=2)
        self.assertEqual(len(hits), 2)                       # capped at k
        self.assertGreaterEqual(hits[0].score, hits[1].score)  # descending (00 §3)
        self.assertNotIn("knowledge/notes/b.md", [h.path for h in hits])  # the unrelated note

    def test_cosine_topk_empty_matrix_returns_empty(self):
        import numpy as np
        empty = np.empty((0, semantic.EMBED_DIM), dtype=np.float32)
        qvec = semantic.embed_query("anything")
        self.assertEqual(semantic.cosine_topk(qvec, empty, [], k=5), [])  # 02 §8
```

### 5.2 `FusionTest` — RRF + post-fusion quality (both lanes via the stub) (SC-1, REQ-RECALL-06)

Uses the deterministic fake embedder (§3.2) so `is_available()` is forced True and the semantic
ranking is fixed — **this class is NOT `skipUnless`-gated** (the real `_rrf_fuse`/`_rank_hits`/
`_detect_conflicts` run; only the vectors are faked), so the RRF arithmetic and the Phase-1
quality preservation are exercised in **both** lanes.

```python
class FusionTest(SemanticTestCase):
    def test_paraphrase_note_with_no_shared_terms_is_retrieved(self):
        # SC-1: a note whose body shares MEANING but NO query terms is surfaced by semantic recall
        # (origin="semantic") and outranks an unrelated lexical-only match. The query
        # "how do we pick which model runs a task?" shares no words with "Model Routing policy".
        self.write_note("notes", "model-routing-policy.md",
                        self._note(title="Model Routing policy",
                                   body="Deciding which engine handles each request."))
        self.write_note("notes", "cron-jobs.md",                # unrelated lexical match on "runs"
                        self._note(title="Cron jobs", body="Scheduled tasks that run on a timer."))
        # Fake embedder ranks the routing note #1 semantically (no shared terms with the query).
        _install_fake_embedder(self, ranking={
            "knowledge/notes/model-routing-policy.md": 1,
            "knowledge/notes/cron-jobs.md": 3,
        })
        code, out, _ = self.run_cli(["recall", "how do we pick which model runs a task", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        by_path = {h["path"]: h for h in payload}
        routing = by_path["knowledge/notes/model-routing-policy.md"]
        self.assertEqual(routing["origin"], "semantic")        # surfaced by meaning, not words (04 §6)
        # Surfaced ABOVE the unrelated lexical match (SC-1).
        order = [h["path"] for h in payload]
        self.assertLess(order.index("knowledge/notes/model-routing-policy.md"),
                        order.index("knowledge/notes/cron-jobs.md"))

    def test_json_projection_has_nine_keys_including_origin(self):
        # REQ-RECALL-04 / SC-7: the 8 inherited fts5 keys + origin (00 §2, 04 §6).
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar findings"))
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        code, out, _ = self.run_cli(["recall", "quasar", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertEqual(
            set(payload[0]),
            {"path", "title", "snippet", "type", "status", "created", "score", "markers", "origin"})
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
        self.assertIn(memory.MARKER_STALE, archived["markers"])   # via test_recall.memory
        order = [h["path"] for h in payload]
        self.assertLess(order.index("knowledge/notes/stable.md"),
                        order.index("knowledge/archive/archived.md"))

    def test_conflict_markers_survive_fusion(self):
        # REQ-RECALL-06: two conflicts-with-linked notes, one surfaced semantically, are BOTH
        # co-returned and BOTH flagged conflict — never merged (04 §4). Reuse the routing-trio
        # fixture shape from test_recall.ConflictTest.
        self.write_note("notes", "routing-default-should-be-local-first.md",
                        self._note(tags=("concept", "status/stable", "theme/routing"),
                                   title="Routing default should be local first",
                                   body="claim: the default model route is local\n\nlocal first.",
                                   extra=['conflicts-with: "[[routing-default-should-be-cloud-first]]"']))
        self.write_note("notes", "routing-default-should-be-cloud-first.md",
                        self._note(tags=("concept", "status/stable", "theme/routing"),
                                   title="Routing default should be cloud first",
                                   body="claim: the default model route is cloud\n\ncloud first.",
                                   extra=['conflicts-with: "[[routing-default-should-be-local-first]]"']))
        # One member ranked top semantically, the other only lexical -> still co-present after fusion.
        _install_fake_embedder(self, ranking={
            "knowledge/notes/routing-default-should-be-cloud-first.md": 1})
        code, out, _ = self.run_cli(["recall", "routing default local cloud", "--json"])
        self.assertEqual(code, 0)
        by_path = {h["path"]: h for h in json.loads(out)}
        for p in ("knowledge/notes/routing-default-should-be-local-first.md",
                  "knowledge/notes/routing-default-should-be-cloud-first.md"):
            self.assertIn(memory.MARKER_CONFLICT, by_path[p]["markers"])  # both flagged (04 §4)

    def test_retention_marker_survives_fusion(self):
        # REQ-RECALL-06: an aged seed earns [aged] and is hidden unless --include-aged, regardless
        # of semantic origin (04 §4). REAL far-past created (06 §4 date rule), not a mocked clock.
        import datetime
        old = (datetime.date.today()
               - datetime.timedelta(days=memory.SEED_DECAY_DAYS + 300)).isoformat()
        self.write_note("inbox", "aged-seed.md",
                        self._note(tags=("concept", "status/seed"), created=old,
                                   title="Aged seed", body="embeddings caching idea"))
        _install_fake_embedder(self, ranking={"knowledge/inbox/aged-seed.md": 1})
        code, out, _ = self.run_cli(["recall", "embeddings caching", "--json"])    # hidden by default
        self.assertEqual(code, 0)
        self.assertNotIn("aged-seed.md", out)
        code, out, _ = self.run_cli(["recall", "embeddings caching", "--include-aged", "--json"])
        self.assertEqual(code, 0)
        aged = next(h for h in json.loads(out) if h["path"].endswith("aged-seed.md"))
        self.assertIn(memory.MARKER_AGED, aged["markers"])
```

> `memory` is reachable as `test_recall.memory` (the live suite already imports it); the file
> does `import memory` at top alongside the guarded `import semantic` so `memory.MARKER_*`,
> `memory.SEED_DECAY_DAYS`, etc. are available. (`import memory` is stdlib-pure, never gated.)

### 5.3 `DegradationTest` — lexical-only fallback (BOTH lanes, never skipped) (SC-3, REQ-DEGRADE-01/02)

Forces degradation by monkeypatching `semantic` to `None` (or `is_available()` to False) and
asserts recall returns cited **lexical** hits + the degraded stderr footer + exit 0. Dep-free —
runs in both lanes.

```python
class DegradationTest(SemanticTestCase):
    def test_semantic_none_returns_lexical_hits_and_footer(self):
        # SC-3 / REQ-DEGRADE-01/02: with semantic forced None (lib-absent path, 00 §1.1), recall
        # returns the SAME cited lexical hits as Phase-1 AND prints the degraded footer; exit 0.
        self.write_note("notes", "alpha.md",
                        self._note(title="Alpha", body="quasar luminosity finding"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None                              # force the lib-absent degradation seam
        code, out, err = self.run_cli(["recall", "quasar"])
        self.assertEqual(code, 0)                           # never hard-fails (SC-3)
        self.assertIn("knowledge/notes/alpha.md", out)      # cited lexical hit still returned
        self.assertIn("Alpha", out)
        # The REQ-DEGRADE-02 footer notice (04 §8 / 00 §3) on stderr:
        self.assertIn("semantic recall unavailable", err)
        self.assertIn("lexical-only", err)

    def test_is_available_false_degrades_identically(self):
        # SC-3: lib present but model not loadable (02 §4 returns False) -> same degradation.
        if memory.semantic is None:
            self.skipTest("semantic module not importable; covered by the None-path test above")
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.addCleanup(setattr, memory.semantic, "is_available", memory.semantic.is_available)
        memory.semantic.is_available = lambda: False        # force the model-missing degradation
        code, out, err = self.run_cli(["recall", "quasar"])
        self.assertEqual(code, 0)
        self.assertIn("alpha.md", out)
        self.assertIn("semantic recall unavailable", err)

    def test_json_still_emits_origin_lexical_when_degraded(self):
        # SC-3 + 04 §6: degraded --json hits are well-formed 9-key RecallResult with origin="lexical".
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None
        code, out, _ = self.run_cli(["recall", "quasar", "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertEqual(payload[0]["origin"], "lexical")   # only the lexical retriever ran
```

### 5.4 `NoEgressTest` — zero network over index + recall (SC-4, REQ-SEC-01)

Reuses `test_recall._NoSocketGuard` (§3.3), extended to cover the **embedding** paths (index
build + recall). The socket guard wraps the whole `index` + `recall` run and asserts **zero**
network calls — proving `local_files_only=True` (`02` §3) and the offline env hardening (`02`
§10) actually keep recall offline.

```python
class NoEgressTest(SemanticTestCase):
    @unittest.skipUnless(SEMANTIC_AVAILABLE, "fastembed + pinned model not available")
    def test_index_and_recall_open_no_socket_embedding_lane(self):
        # SC-4 / REQ-SEC-01: with the REAL model present, building embeddings (index) AND running
        # semantic recall must make ZERO network calls — the model loads local_files_only (02 §3),
        # the query embeds on-host (02 §6). _NoSocketGuard raises if any socket is constructed.
        self.write_note("notes", "alpha.md",
                        self._note(title="Model routing", body="which engine serves a request"))
        with test_recall._NoSocketGuard(self):
            code, _o, _e = self.run_cli(["index"])          # builds notes_fts + embeddings (03 §3)
            self.assertEqual(code, 0)
            code, out, _ = self.run_cli(["recall", "which engine serves the request"])
            self.assertEqual(code, 0)                        # fused recall, no socket opened
            self.assertIn("alpha.md", out)

    def test_recall_opens_no_socket_lexical_only_lane(self):
        # SC-4: even the degraded path must never open a socket. Runs in BOTH lanes (no model
        # needed) — the lexical-only lane's no-egress guarantee.
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None
        with test_recall._NoSocketGuard(self):
            code, out, _ = self.run_cli(["recall", "quasar"])
            self.assertEqual(code, 0)
            self.assertIn("alpha.md", out)
```

> The shipped `PerfAndNetworkTest.test_no_socket_on_recall_and_eval` (`test_recall.py:664`)
> already guards the lexical recall + eval paths; this class **adds** the embedding (index +
> semantic recall) coverage so the no-egress floor spans every path that can touch the model
> (REQ-SEC-01, SC-4).

### 5.5 `SecretFloorTest` — defense-in-depth (SC-4, REQ-SEC-02)

A `sensitivity: secret` note gets **no `embeddings` row** (write-time exclusion, `03` §3) **and**
is absent from semantic results **even if a vector is hand-inserted** (read-time filter, `03` §5
/ `04` §5). Both halves of the defense-in-depth pair are asserted. Not skipped — uses
hand-inserted vectors, so no live model is required.

```python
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
            self.assertEqual(n, 0)                          # no embeddings row (write-time, 03 §3)
            # And it IS tracked in manifest as excluded (the two-layer design, not a silent omission).
            ex = conn.execute(
                "SELECT excluded FROM manifest WHERE path LIKE '%vault-secret.md'").fetchone()
            self.assertEqual(ex[0], 1)
        finally:
            conn.close()

    def test_hand_inserted_secret_vector_is_suppressed_at_read_time(self):
        # REQ-SEC-02 read-time floor (03 §5 / 04 §5): even a hand-inserted embeddings row for a
        # secret note is filtered out by the query-time embeddings⋈manifest secret guard, so it
        # never reaches the semantic candidate list or the fused output. Dep-free (no model).
        import numpy as np                                  # lazy (§5.0)
        self._seed_secret()
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            # Hand-insert a plausible vector for the secret note (defense-in-depth probe). The
            # blob round-trip + pin constants live in semantic.py (00 §4/§5), so this probe is
            # only meaningful when semantic is importable (it also drives _load_embedding_matrix's
            # numpy path). Skip the hand-insert leg in the lexical-only lane; the end-to-end recall
            # assertions below still run in BOTH lanes.
            if semantic is not None:
                vec = np.zeros(semantic.EMBED_DIM, dtype=np.float32); vec[0] = 1.0
                conn.execute(
                    "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?)",
                    ("knowledge/inbox/vault-secret.md", semantic.MODEL_ID, semantic.EMBED_DIM,
                     semantic.vector_to_blob(vec)))         # 00 §4 round-trip (semantic.py)
                conn.commit()
                # Query-time matrix load (03 §5) joins manifest with the secret guard -> excluded.
                matrix, paths = memory._load_embedding_matrix(conn, memory.INDEX_SCOPE_DEFAULT)
                self.assertNotIn("knowledge/inbox/vault-secret.md", paths)  # read-time floor (03 §5)
        finally:
            conn.close()
        # End-to-end: the secret token never appears in any recall output, human or --json.
        for argv in (["recall", "automation api credential"],
                     ["recall", "automation api credential", "--json"]):
            code, out, _ = self.run_cli(argv)
            self.assertEqual(code, 0)
            self.assertNotIn("vault-secret.md", out)
            self.assertNotIn(SECRET_TOKEN, out)
```

> `MODEL_ID` / `EMBED_DIM` / `vector_to_blob` live in `semantic.py` (`00` §4/§5), reached as
> `semantic.*` only when `semantic is not None` — exactly how `memory.py`'s pin-guard (`03` §4)
> and matrix writer reach them. The hand-insert leg is therefore gated on `semantic is not None`
> (skipped in the lexical-only lane); the end-to-end recall assertions run in **both** lanes, so
> the secret floor is still exercised dep-free.

### 5.6 `RebuildTest` — derived-cache rebuildability (SC-6)

Deleting the `embeddings` table (or the whole `index.db`) and rebuilding from the source files
loses nothing — the fused results are identical (REQ-IDX-02). Uses the stub for deterministic
ordering so "identical results" is exactly assertable in both lanes.

```python
class RebuildTest(SemanticTestCase):
    def test_drop_embeddings_table_then_rebuild_identical_results(self):
        # SC-6: the embeddings table is a derived cache. Drop it, rebuild from files via `index`,
        # and the fused recall result set is identical (REQ-IDX-02).
        self.write_note("notes", "alpha.md", self._note(title="Model routing", body="engine choice"))
        self.write_note("notes", "beta.md", self._note(title="Cron", body="scheduled tasks"))
        _install_fake_embedder(self, ranking={
            "knowledge/notes/alpha.md": 1, "knowledge/notes/beta.md": 2})
        before = json.loads(self.run_cli(["recall", "which engine", "--json"])[1])
        conn = self._open_index()
        try:
            conn.execute("DELETE FROM embeddings")          # nuke the derived vectors
            conn.commit()
        finally:
            conn.close()
        self.run_cli(["index"])                             # rebuild from the source files (03 §3/§6)
        after = json.loads(self.run_cli(["recall", "which engine", "--json"])[1])
        self.assertEqual([h["path"] for h in before], [h["path"] for h in after])  # identical order

    def test_delete_whole_db_then_rebuild(self):
        # SC-6: deleting the entire index.db is recoverable — _open_index_or_rebuild + index
        # re-creates schema (incl. embeddings) and re-embeds from files.
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        self.run_cli(["index"])
        memory._index_path().unlink()                       # delete the whole derived DB
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        code, out, _ = self.run_cli(["recall", "quasar"])   # rebuilds + repopulates
        self.assertEqual(code, 0)
        self.assertIn("alpha.md", out)
```

### 5.7 `PinGuardTest` — model/dim mismatch forces rebuild (REQ-MAINT-01)

A stored `model_id`/`dim` that no longer matches the pinned `MODEL_ID`/`EMBED_DIM` makes the
table stale → cleared and back-filled on the next refresh (`03` §4). The pin constants and the
blob round-trip live in `semantic.py` (`00` §4/§5), and the purge runs only inside the embedding
refresh, so this class uses `_install_fake_embedder` (§3.2) to drive the refresh — meaningful on
any `semantic`-importable host (no real model needed), `skipUnless`-skipped on the no-numpy
lexical-only lane like the other fake-embedder classes.

```python
class PinGuardTest(SemanticTestCase):
    def test_stored_model_id_mismatch_clears_embeddings(self):
        # REQ-MAINT-01 (03 §4): rewrite a stored row's model_id to a WRONG value; the next
        # _open_index / refresh detects the pin mismatch and DROPs the stale vectors, so swapping
        # models can never silently mix vector spaces.
        import numpy as np                                  # lazy
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            vec = np.zeros(semantic.EMBED_DIM, dtype=np.float32); vec[0] = 1.0
            conn.execute(
                "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET model_id=excluded.model_id, vector=excluded.vector",
                ("knowledge/notes/alpha.md", "WRONG/old-model", semantic.EMBED_DIM,
                 semantic.vector_to_blob(vec)))             # 00 §4/§5 round-trip (semantic.py)
            conn.commit()
        finally:
            conn.close()
        # Reopen / refresh: the pin guard clears mismatched vectors (03 §4.1).
        conn = memory._open_index_or_rebuild()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            stale = conn.execute(
                "SELECT COUNT(*) FROM embeddings WHERE model_id = 'WRONG/old-model'").fetchone()[0]
            self.assertEqual(stale, 0)                      # mismatched vectors purged (REQ-MAINT-01)
        finally:
            conn.close()

    def test_stored_dim_mismatch_clears_embeddings(self):
        # REQ-MAINT-01: a stored dim != EMBED_DIM is equally a stale-rebuild trigger (03 §4).
        import numpy as np
        _install_fake_embedder(self, ranking={"knowledge/notes/alpha.md": 1})
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar"))
        conn = self._open_index()
        try:
            memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
            conn.execute(
                "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET dim=excluded.dim, vector=excluded.vector",
                ("knowledge/notes/alpha.md", semantic.MODEL_ID, 128,         # WRONG dim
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
```

### 5.8 `StalenessTest` — incremental re-embed only the changed note (REQ-IDX-03)

Editing a note re-embeds **only** that note; a warm steady-state (nothing edited) does **zero**
embed work — reusing the same content-hash staleness mechanism FTS5 uses (`03` §3). Verified by
patching `semantic.embed_texts` to **count** how many texts were embedded.

```python
class StalenessTest(SemanticTestCase):
    def _counting_embed(self, counter):
        # Wrap embed_texts to record the number of texts embedded per call (dep-free count probe).
        import numpy as np
        def _embed(texts):
            counter.append(len(texts))
            return np.tile(np.eye(1, semantic.EMBED_DIM if semantic else 384, dtype=np.float32),
                           (len(texts), 1)).astype(np.float32)  # any unit vectors; count is the point
        return _embed

    def test_edit_re_embeds_only_changed_note(self):
        # REQ-IDX-03 (03 §3): editing ONE note re-embeds exactly that one note (content-hash
        # staleness), not the whole vault.
        if semantic is None:
            self.skipTest("embed-count probe needs the semantic module present")
        self.write_note("notes", "a.md", self._note(title="A", body="alpha body"))
        path_b = self.write_note("notes", "b.md", self._note(title="B", body="beta body"))
        self.run_cli(["index"])                             # warm build: both notes embedded once
        counts: list[int] = []
        self.addCleanup(setattr, semantic, "embed_texts", semantic.embed_texts)
        semantic.embed_texts = self._counting_embed(counts)
        path_b.write_text(self._note(title="B", body="beta body REWRITTEN"), encoding="utf-8")
        self.run_cli(["recall", "rewritten"])               # refresh-before-serve (REQ-IDX-03)
        self.assertEqual(sum(counts), 1)                    # ONLY the edited note re-embedded

    def test_warm_steady_state_does_zero_embed_work(self):
        # REQ-PERF-01 / 03 §3: nothing edited -> the stat fast-path re-embeds NOTHING.
        if semantic is None:
            self.skipTest("embed-count probe needs the semantic module present")
        self.write_note("notes", "a.md", self._note(title="A", body="alpha"))
        self.run_cli(["index"])                             # warm
        counts: list[int] = []
        self.addCleanup(setattr, semantic, "embed_texts", semantic.embed_texts)
        semantic.embed_texts = self._counting_embed(counts)
        self.run_cli(["recall", "alpha"])                   # nothing changed
        self.assertEqual(sum(counts), 0)                    # zero embed work warm (03 §3)
```

> These two tests run in the embedding lane (they patch the real `semantic.embed_texts`); in the
> strict no-`semantic` lexical-only lane they `skipTest` cleanly. The *staleness mechanism itself*
> (which paths are re-indexed) is already proven dep-free by the FTS5
> `IndexRefreshTest.test_content_hash_detects_body_change` (`test_recall.py:173`) — this class
> adds the **embedding-side** assertion that the same changed-set drives `_refresh_embeddings`.

### 5.9 `PerfTest` — warm semantic recall under a loose CI ceiling (SC-5, REQ-PERF-01)

SC-5's ~1s warm target is a personal-host figure; CI hosts vary, so the test asserts a **loose**
ceiling (a regression tripwire, not the literal 1s — mirrors the shipped
`PerfAndNetworkTest.test_recall_under_ci_ceiling`, `test_recall.py:676`, which times *lexical*
recall only). This class times the **fused** (query-embed + cosine scan + RRF) warm path with the
**real** model, so it is `skipUnless(SEMANTIC_AVAILABLE)`-gated (a fake embedder would not measure
the real embedding cost).

```python
@unittest.skipUnless(SEMANTIC_AVAILABLE, "fastembed + pinned model not available")
class PerfTest(SemanticTestCase):
    WARM_CEILING_S = 2.5    # generous CI tripwire (SC-5 personal target is ~1s); VOLATILE

    def test_warm_fused_recall_under_ci_ceiling(self):
        # SC-5 / REQ-PERF-01: a warm fused recall (index already built, nothing edited -> zero
        # re-embed, 03 §3) completes well under a loose ceiling. Catches a gross perf regression
        # (e.g. accidental full re-embed per query, or an ANN build creeping in).
        import time
        for i in range(8):
            self.write_note("notes", f"n{i}.md",
                            self._note(title=f"N{i}", body=f"body about topic {i} and routing"))
        self.run_cli(["index"])                              # warm build (one-time embed cost)
        self.run_cli(["recall", "which model handles a task"])  # prime the model singleton (02 §3)
        t0 = time.monotonic()
        code, _out, _err = self.run_cli(["recall", "how is a task routed to a model"])
        elapsed = time.monotonic() - t0
        self.assertEqual(code, 0)
        self.assertLess(elapsed, self.WARM_CEILING_S,
                        f"warm fused recall took {elapsed:.2f}s (ceiling {self.WARM_CEILING_S}s)")
```

> If the embedding lane is unavailable in a given CI environment, SC-5 is exercised only by the
> manual operator-host check; this class makes the **automated** tripwire explicit so a perf
> regression in the warm path is caught wherever the model is installed.

### 5.10 `AuditAndFooterTest` — positive "semantic used" footer + audit entry (SC-8, REQ-OBS-01)

`DegradationTest` (§5.3) covers the *degraded* footer; this class covers the **positive** side:
a successful fused recall (a) emits the "semantic recall used" footer on stderr and (b) writes an
audit entry that records the query **as a hash only** (no plaintext, no note content) plus the
index/embed rebuild — extending the shipped `AuditTest` (`test_recall.py:585`) inspection to the
embedding path. Uses `_install_fake_embedder` so it runs on any `semantic`-importable host.

```python
class AuditAndFooterTest(SemanticTestCase):
    def test_index_rebuild_is_audited(self):
        # SC-8 / REQ-OBS-01: an `index` run (which builds embeddings, 03 §6) writes an "index"
        # audit line — the embed-rebuild half of the observability requirement.
        import json
        _install_fake_embedder(self, ranking={"knowledge/notes/routing.md": 1})
        self.write_note("notes", "routing.md", self._note(title="Routing", body="assign a model"))
        self.run_cli(["index"])
        lines = [json.loads(l) for l in
                 memory._audit_path().read_text(encoding="utf-8").splitlines() if l.strip()]
        self.assertTrue(any(r.get("op") == "index" for r in lines))   # rebuild logged (REQ-OBS-01)

    def test_semantic_used_footer_and_hashed_query_audit(self):
        # SC-8 / REQ-OBS-01 (04 §8): a successful fused recall reports semantic-USED (not degraded)
        # and the recall audit line records the query as a SHA-256 hash only, never the plaintext.
        import hashlib, json
        _install_fake_embedder(self, ranking={"knowledge/notes/routing.md": 1})
        self.write_note("notes", "routing.md",
                        self._note(title="Model Routing policy", body="how a task is assigned a model"))
        query = "which model runs a task"
        code, _out, err = self.run_cli(["recall", query])
        self.assertEqual(code, 0)
        # (a) positive footer — the counterpart to §5.3's degraded notice (04 §8 literal):
        self.assertIn("semantic recall on", err.lower())
        self.assertNotIn("unavailable", err.lower())
        self.assertNotIn("lexical-only", err.lower())
        # (b) recall audit line: query stored as SHA-256 hash only; plaintext never present.
        audit = memory._audit_path().read_text(encoding="utf-8")
        self.assertNotIn(query, audit)                       # no plaintext query (REQ-OBS-01/SEC-02)
        # _audit hashes the NORMALIZED query (memory.py query-hash helper: " ".join(split).lower()),
        # so hash the same normalized form here — not the raw query — to stay correct if the query
        # literal ever gains capitals/punctuation/edge whitespace.
        qhash = hashlib.sha256(" ".join(query.split()).lower().encode("utf-8")).hexdigest()
        lines = [json.loads(l) for l in audit.splitlines() if l.strip()]
        self.assertTrue(any(r.get("op") == "recall" and r.get("q_sha256") == qhash
                            for r in lines))                 # hashed-query recall line present
```

> The footer literals are owned by `04` §8 — positive: `"recall: semantic recall on (fused with
> lexical)"`; degraded (§5.3): `"recall: semantic recall unavailable — lexical-only results"`.
> These assertions match whatever final wording `04` §8 fixes; the substrings above are stable
> across that wording. The audit log is read via the shipped `memory._audit_path()` (the same
> accessor the Phase-1 `AuditTest` uses, `test_recall.py:591`), `PAIOS_REPO_ROOT`-isolated.

## 6. Coverage targets & test-file locations

No line-% is enforced — stdlib-only suite, **no coverage tooling** (`coverage.py` is third-party,
disallowed). The bar is **structural** (mirroring `fts5-recall` `06` §1), asserted by inspection:

- **(a) Every new public/handler symbol in `00`–`05` has ≥1 direct unit test.** Concretely:
  `semantic.is_available`/`embed_query`/`embed_texts`/`cosine_topk` (§5.1); `recall()` /
  `_rrf_fuse` / `_rank_hits` (relevance override) / `_detect_conflicts` (post-fusion) /
  `_to_recall_results` / `_semantic_search` / `_synthesize_semantic_hits` (§5.2/§5.3);
  `_refresh_embeddings` / `_load_embedding_matrix` / the pin guard (§5.5–§5.8);
  `vector_to_blob`/`blob_to_vector` round-trip (`00` §4 — exercised by the hand-insert tests
  §5.5/§5.7) — each is exercised by name in at least one test.
- **(b) Every new contract value is asserted at least once:** the 9th `--json` key `origin` and
  its `{lexical, semantic, both}` domain (§5.2/§5.3); the degraded footer string
  `"semantic recall unavailable — lexical-only"` (§5.3); the `EVAL_CRITERIA` eighth key
  `"semantic"` (the eval gate, §7). The inherited `MARKER_*` survival is re-asserted post-fusion
  (§5.2).
- **(c) The two-lane invariant (§1.1) holds:** the suite is green in the embedding lane (all
  classes run) AND in the lexical-only lane (embedding-path classes `skipUnless`-skipped; the
  degradation/secret/pin/rebuild classes still run). Neither lane opens a socket.

**Test-file locations (co-located, `tools/test_*.py` — `01` §2):**

| File | Status | Content |
|------|--------|---------|
| `tools/test_semantic.py` | **NEW** | all classes in §5 (embedding-path, fusion, degradation, no-egress, secret floor, rebuild, pin guard, staleness) |
| `tools/test_recall.py` | **EDIT** | three edits (§4): `ImportHygieneTest` amendment; `_valid_eval_dataset()` → `schema_version: EVAL_SCHEMA_VERSION` (`05` §4d); the `:699`/`:757` "seven" docstring/comment sweep. All other classes unchanged |
| `tools/test_memory.py` | unchanged | bootstrap `VaultTestCase` base (reused transitively) |

## 7. The eval gate as a test (REQ-EVAL-01/02, SC-2)

The named eval set (`05-eval-and-seed-corpus.md`) is the acceptance plan beyond unit tests.
`python3 tools/memory.py eval` runs **eight** criteria (the seven Phase-1 + the new `semantic`
criterion, `00` §6) against the real seed corpus and exits `0` only on **8/8**. This is the
REQ-MEM-05 / REQ-EVAL-02 gate; CI runs it on every push (the SC-2 gate). This document does
**not** author the eval dataset or the gate logic — it **references** spec `05` and records how
the gate is exercised in the suite:

- **Gate-fail test (proves the gate gates):** the shipped `BrokenEvalGateTest` (`test_recall.py:
  754`) drives `_run_eval` on an in-memory dict with one criterion pointed at a non-existent path
  and asserts `< len(EVAL_CRITERIA)` pass. The `_valid_eval_dataset()` helper (`test_recall.py:698`)
  iterates `memory.EVAL_CRITERIA`, so it **automatically** builds the eighth (`semantic`) block for
  the *criteria* set. **One edit IS required**, though (`05` §4d): the helper hardcodes
  `schema_version: memory.SCHEMA_VERSION`, which becomes `2` after the DB bump and would be
  **rejected** by the `EVAL_SCHEMA_VERSION`-decoupled validator — so the fixtures must switch to
  `schema_version: memory.EVAL_SCHEMA_VERSION`. Without that edit, `BrokenEvalGateTest` raises
  `EvalDatasetError` instead of returning results (a Phase-1 regression, SC-2). With it, the
  gate-fail assertion `passed < len(memory.EVAL_CRITERIA)` holds for eight criteria.
- **Dataset-error tests unchanged:** `EvalDatasetErrorTest` (`test_recall.py:713`) drives the
  three malformed-dataset modes through `_run_eval`. The **closed-set guard** now compares against
  the eight-key `EVAL_CRITERIA`, and the **schema-version guard compares against
  `EVAL_SCHEMA_VERSION` (=1), NOT the bumped `SCHEMA_VERSION` (=2)** — the decoupling in `00` §6 /
  `05` §3. A regression test asserts this decoupling explicitly:

```python
class EvalVersionDecouplingTest(test_recall.RecallTestCase):
    def test_eval_dataset_v1_validates_after_db_schema_bump_to_2(self):
        # 00 §6 / 05 §3 (researcher-flagged conflict #4): bumping SCHEMA_VERSION 1->2 for the
        # embeddings table must NOT reject the shipped recall_eval.json (schema_version 1). The
        # eval validator compares against EVAL_SCHEMA_VERSION, decoupled from SCHEMA_VERSION.
        self.assertEqual(memory.SCHEMA_VERSION, 2)          # DB schema bumped (00 §4)
        self.assertEqual(memory.EVAL_SCHEMA_VERSION, 1)     # eval-dataset version stays 1
        ds = {
            "schema_version": memory.EVAL_SCHEMA_VERSION,    # == 1, NOT SCHEMA_VERSION
            "corpus_scope": list(memory.INDEX_SCOPE_DEFAULT),
            "criteria": {c: {"expected": [{"query": "x", "expect_contains": []}], "failure": []}
                         for c in memory.EVAL_CRITERIA},     # all EIGHT criteria
        }
        results = memory._run_eval(ds)                       # must NOT raise EvalDatasetError
        self.assertEqual(len(results), len(memory.EVAL_CRITERIA))   # 8 criteria scored
```

> This test lives in `test_recall.py` (alongside the other eval tests) or `test_semantic.py`; it
> is dep-free (no model) so it runs in both lanes. It is the single guard for the most error-prone
> edit in the feature (`00` §6).

Any net-new seed notes the `semantic` criterion needs are real, conformant, and pass
`memory.py verify` + the CI SC-3 gate (REQ-EVAL-03), authored under spec `05`. The CI workflow's
`verify-vault` step sweeps them; its `eval` step is the 8/8 gate (`01` §6.1).

## 8. Dependencies

- **Implemented first:** `00`–`05` (this doc tests all of them). Specifically the
  `embeddings` table + refresh (`03`), the `semantic.py` API (`02`), the `recall()`/fusion
  pipeline + 9-key projection (`04`), and the extended eval gate (`05`).
- **Reuses the live test infrastructure:** `tools/test_recall.py`'s `RecallTestCase`
  (temp vault + temp `.cache/fts5/`), `_NoSocketGuard`, `_note(...)`, `_valid_eval_dataset()`,
  and the `BrokenEvalGateTest`/`EvalDatasetErrorTest` classes — none re-implemented.
- **Tooling:** stdlib `unittest` (+ lazy `numpy` in the embedding lane only). The pinned model
  pre-fetched into `.cache/fts5/models/` (`01` §5) for the embedding-lane CI job.

## 9. Verification

- [ ] `python3 -m unittest discover -s tools -p 'test_*.py'` is green in the **embedding lane**
      (all classes run) AND in the **lexical-only lane** (embedding-path classes skipped, not failed).
- [ ] **Neither lane opens a socket** — `NoEgressTest` (both lanes) + the shipped
      `PerfAndNetworkTest` pass with `_NoSocketGuard` (SC-4, REQ-SEC-01).
- [ ] `ImportHygieneTest` (amended) scans **three** files; `semantic.py` is positively constrained
      to `{fastembed, numpy, memory}` — adding `import requests` to `semantic.py` makes the suite **fail**.
- [ ] `memory.py` still scans clean (stdlib-only); every pre-existing `test_recall.py` class stays
      green (no Phase-1 regression, SC-2).
- [ ] `FusionTest`: a no-shared-terms paraphrase note surfaces with `origin="semantic"` above an
      unrelated lexical match (SC-1); `[stale]`/`conflict`/`[aged]` markers survive fusion (REQ-RECALL-06).
- [ ] `DegradationTest` (both lanes): forced `semantic=None`/`is_available()=False` → cited lexical
      hits + the `"semantic recall unavailable — lexical-only"` footer + exit 0 (SC-3, REQ-DEGRADE-01/02).
- [ ] `SecretFloorTest`: a `sensitivity: secret` note has **no** `embeddings` row (write-time) AND
      a hand-inserted vector is filtered at matrix-load (read-time); the secret token never appears
      in any recall output (SC-4, REQ-SEC-02).
- [ ] `RebuildTest`: dropping the `embeddings` table / whole DB and rebuilding from files yields
      identical fused results (SC-6).
- [ ] `PinGuardTest`: a stored `model_id`/`dim` mismatch purges the stale vectors on next refresh
      (REQ-MAINT-01).
- [ ] `StalenessTest`: editing one note re-embeds exactly one note; a warm steady-state re-embeds
      zero (REQ-IDX-03).
- [ ] `EvalVersionDecouplingTest`: `recall_eval.json` (schema_version 1) validates after the DB
      `SCHEMA_VERSION` bump to 2; `_run_eval` scores **eight** criteria; `memory.py eval` is the 8/8 gate (SC-2).
