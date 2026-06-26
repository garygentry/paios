# 02 — Embedding Runtime (semantic-recall)

> Feature: `semantic-recall` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> This document specifies **`tools/semantic.py`** — the new module that isolates **all**
> third-party embedding code (`fastembed` + `numpy`). It is the **only** place those imports
> live (`00-core-definitions.md` §1.2). It covers: the lazy `fastembed` import seam, the cached
> model singleton, the no-egress availability gate (`is_available`), batch/query embedding with
> explicit L2 normalization, the brute-force cosine top-k, the pinned constants, and the
> no-network hardening that the spec-06 socket monkeypatch enforces.
>
> It **binds to** the types/constants/error model in `00-core-definitions.md` (it does **NOT**
> redefine them: `SemanticHit`, `MODEL_ID`, `EMBED_DIM`, `EMBED_MAX_TOKENS`, `RRF_SEMANTIC_TOPK`,
> `SemanticUnavailableError`, the `vector_to_blob`/`blob_to_vector` round-trip, the
> float32/L2-normalized vector encoding) and to the layout/seam in `01-architecture-layout.md`
> (the `try/except` import boundary, the `_models_dir()` cache dir, the `ImportHygieneTest`
> allowed roots). It is **consumed by** `memory.py` only — `03-…` (index refresh / query-time
> matrix assembly) and `04-…` (RRF fusion) call into the API specified here.
>
> **Volatility (C-7, REQ-MAINT-01).** The pinned model, dimension, token window, and the exact
> `fastembed` API are a **mid-2026 snapshot** and are marked **VOLATILE** throughout. Cite the
> current official fastembed docs at implementation time (https://github.com/qdrant/fastembed,
> https://qdrant.github.io/fastembed/) — the surface below is the current API and **may drift**.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-IDX-01 | Vector/embedding index over the vault (the embedding runtime that produces vectors) | 3 (model), 5 (`embed_texts`), 6 (`embed_query`) |
| REQ-SEC-01 | No egress — embeddings run entirely on-host, `local_files_only=True` | 2 (lazy import), 3 (model load), 4 (`is_available`), 10 (no-egress hardening) |
| REQ-MAINT-01 / C-7 | Pinned, documented, swappable model/runtime; volatile details marked | 3 (model + VOLATILE), 9 (constants) |
| REQ-DEGRADE-01 | Degrade to lexical-only when model/runtime unavailable | 2 (lazy import seam), 4 (`is_available` gate), 11 (error handling) |
| REQ-PERF-01 | Interactive query (embed + fused search) within ~1s warm; cosine sub-5ms | 3 (cached singleton), 8 (`cosine_topk` argpartition) |
| C-LOCAL | Local-only embeddings, pinned offline runtime | 2, 3, 10 |
| C-7 | Volatile tool choice — cite current docs | 3 (VOLATILE markers), 9 |

Cross-cutting binding to `00-core-definitions.md`: `SemanticHit` (§3), `MODEL_ID` /
`EMBED_DIM` / `EMBED_MAX_TOKENS` / `RRF_SEMANTIC_TOPK` (§6), `SemanticUnavailableError` (§7),
the float32-L2-normalized vector encoding and `vector_to_blob`/`blob_to_vector` (§4), the
public-API binding signatures (§5). Binding to `01-architecture-layout.md`: the `try/except`
import seam (§2), `_models_dir()` (§3), the `semantic.py` allowed-import set
`stdlib | {fastembed, numpy, memory}` (§6.3).

## 0. Scope of this document & owned surface

This document **owns** the entire `tools/semantic.py` module. Its public surface (the binding
signatures in `00` §5, reproduced here with full bodies) is exactly:

| Symbol | Kind | Section |
|---|---|---|
| `MODEL_ID`, `EMBED_DIM`, `EMBED_MAX_TOKENS`, `RRF_SEMANTIC_TOPK` | re-exported constants (`00` §6) | 9 |
| `SemanticUnavailableError` | re-export of the `00` §7 exception (defined here, imported by `memory.py`) | 11 |
| `is_available() -> bool` | the degradation gate (never raises, never networks) | 4 |
| `embed_texts(texts) -> np.ndarray` | batch note embedding `(N, EMBED_DIM)` float32 L2-normalized | 5 |
| `embed_query(text) -> np.ndarray` | single-query embedding `(EMBED_DIM,)` float32 L2-normalized | 6 |
| `cosine_topk(query_vec, matrix, paths, k) -> list[SemanticHit]` | brute-force cosine top-k | 8 |
| `matrix_from_blobs(blobs) -> tuple[np.ndarray, list[int]]` | BLOB list → matrix (keeps `memory.py` numpy-free) | 8.1 |
| `EMBED_DTYPE`, `vector_to_blob`, `blob_to_vector` | the BLOB round-trip (`00` §4), reached as `semantic.*` | 9 / `00` §4 |

Module-private helpers owned here:

| Helper | Purpose | Section |
|---|---|---|
| `_model()` | lazy, cached `fastembed.TextEmbedding` singleton (loads once per process) | 3 |
| `_normalize(vecs)` | explicit numpy L2 normalization (defensive re-normalize) | 7 |
| `_truncate(text)` | defensive whole-note truncation to the model token window | 5 |

`semantic.py` **never** touches SQLite — the query-time matrix is assembled in `memory.py`
(spec `03` §5) from the secret-filtered `embeddings ⋈ manifest` join and passed into
`cosine_topk`. This keeps `semantic.py` a pure embedding/vector module (`00` §5).

## 1. Module header & imports (`00` §1.2, `01` §6.3)

`semantic.py` is the **single** module permitted the two pinned third-party deps. `numpy` is
imported at module top (an allowed root, used for the vector math and type annotations).
`fastembed` is imported **lazily inside** `is_available()` / `_model()` (§2) so a missing or
broken dep is catchable as degradation (`00` §1.1) rather than crashing the module at import.

```python
"""tools/semantic.py — local, on-host embedding runtime for semantic-recall.

The ONLY module permitted to import the pinned third-party deps (``fastembed``, ``numpy``);
``memory.py`` stays stdlib-pure and imports this module through a guarded ``try/except`` seam
(00 §1.1). Every embedding runs entirely on-host with ``local_files_only=True`` — no note
content or query ever leaves the host (REQ-SEC-01, C-LOCAL). A missing/broken runtime degrades
recall to lexical-only via ``is_available()`` returning False (REQ-DEGRADE-01).

All model/runtime choices here are VOLATILE (C-7, REQ-MAINT-01) — a mid-2026 snapshot pinned in
``tools/requirements-semantic.txt`` (01 §4); cite current fastembed docs when implementing.
"""

from __future__ import annotations

import os                       # offline env hardening (§10); cache_dir path coercion
import sys                      # warn-to-stderr on a corrupt blob (§8.1)
from typing import TYPE_CHECKING

import numpy as np              # vector math + storage dtype (allowed root, 01 §6.3)

# NOTE: ``fastembed`` is imported LAZILY inside is_available()/_model() (§2), NOT here, so a
# missing or import-time-broken dep degrades (00 §1.1) instead of crashing this module.

if TYPE_CHECKING:               # type-only imports — never executed at runtime
    import numpy.typing as npt
    from pathlib import Path
```

> **Import-hygiene floor (REQ-SEC-01, `01` §6.3).** The amended `ImportHygieneTest` (spec `06`
> §3) AST-walks `semantic.py` against `allowed = stdlib | {"fastembed", "numpy", "memory"}`. A
> stray `import requests` / `httpx` / `urllib.request` / any network client **fails the suite**.
> The no-egress floor is a **test-enforced** property here, not a convention. `semantic.py` MUST
> NOT import any network client at all.

## 2. The lazy `fastembed` import seam (REQ-DEGRADE-01, REQ-SEC-01)

Two import boundaries protect recall from a missing/broken embedding runtime:

1. **`memory.py` → `semantic`** (`00` §1.1): `try: import semantic / except Exception: semantic
   = None`. If `semantic.py` itself fails to import (it will not, because `fastembed` is not
   imported at its top), recall degrades. Because `numpy` *is* imported at this module's top, a
   host with **no numpy at all** would make `import semantic` raise → `memory.py` sets `semantic
   = None` → lexical-only. That is the correct degradation.
2. **`semantic.py` → `fastembed`** (this module): `fastembed` is imported **inside** `_model()`
   and `is_available()`. A missing `fastembed` (or a broken `onnxruntime` native wheel that
   raises something other than `ImportError`) is caught there and converted to `False` /
   `SemanticUnavailableError` — never an import-time crash of `semantic.py`.

This matches `01` §2: *the import boundary IS the degradation boundary; no degradation logic is
scattered elsewhere.* Every lazy `import fastembed` site wraps the import in the same
broad-catch posture (`except Exception`, never bare `except ImportError`), because a
present-but-broken native dependency can raise at import time with a non-`ImportError`.

## 3. Model loading — the cached singleton (REQ-SEC-01, REQ-PERF-01, REQ-MAINT-01, C-7)

The pinned model is loaded **once per process** via a module-level cached singleton so the
~67 MB ONNX model + tokenizer are not reloaded per embed call (REQ-PERF-01 warm budget). The
load uses `local_files_only=True` against the pre-fetched cache dir (`01` §5), which guarantees
**no network egress** (REQ-SEC-01): if the model is not already in the cache, fastembed raises
locally rather than fetching it.

```python
_MODEL_CACHE: object | None = None   # the cached fastembed.TextEmbedding singleton (lazy, §3)
_MODEL_LOAD_FAILED: bool = False     # sticky: once a load fails, don't re-attempt every call


def _models_dir() -> "Path":
    """Return the fastembed cache_dir — ``<repo>/.cache/fts5/models/`` (01 §3).

    Resolved via ``memory._models_dir()`` so it honors ``PAIOS_REPO_ROOT`` test isolation and
    is created on demand. Imported lazily to avoid a hard import cycle at module load (memory.py
    imports semantic via the guarded seam; semantic.py reaches back for this one path helper).

    Returns:
        The absolute path to the gitignored ONNX model cache directory (01 §3, REQ-SEC-03).
    """
    import memory                      # allowed root (01 §6.3); lazy to avoid import cycle
    return memory._models_dir()


def _model() -> object:
    """Return the process-cached fastembed embedding model, loading it once on first use.

    Loads the pinned model (MODEL_ID, §9) from the local cache with ``local_files_only=True`` so
    the call makes **no network request** (REQ-SEC-01, SC-4): a model absent from the cache
    raises locally instead of being fetched. The loaded model is cached in ``_MODEL_CACHE`` for
    the life of the process (REQ-PERF-01 — the ~67 MB ONNX load happens at most once). A failed
    load sets the sticky ``_MODEL_LOAD_FAILED`` flag so subsequent calls fail fast without
    re-attempting the load.

    VOLATILE (C-7): the constructor is ``fastembed.TextEmbedding(model_name=..., cache_dir=...,
    local_files_only=...)`` as of the mid-2026 release. Confirm the keyword names and the
    ``local_files_only`` semantics against the current fastembed docs at implementation time —
    the offline/no-egress guarantee depends on them.

    Returns:
        The cached ``fastembed.TextEmbedding`` instance (typed ``object`` here because fastembed
        is not importable at type-check time in the stdlib-only lane).

    Raises:
        SemanticUnavailableError: If ``fastembed`` cannot be imported, or the pinned model fails
            to load from the local cache (missing model files, broken onnxruntime, etc.). Callers
            in ``embed_texts``/``embed_query`` let this propagate; ``is_available`` catches it.
    """
    global _MODEL_CACHE, _MODEL_LOAD_FAILED
    if _MODEL_CACHE is not None:
        return _MODEL_CACHE
    if _MODEL_LOAD_FAILED:
        raise SemanticUnavailableError(
            f"embedding model {MODEL_ID!r} previously failed to load from the local cache"
        )
    _harden_offline_env()              # §10 — belt-and-suspenders no-egress
    try:
        from fastembed import TextEmbedding      # lazy (§2): missing dep degrades, not crashes
    except Exception as exc:           # ImportError OR a broken native wheel (00 §1.1)
        _MODEL_LOAD_FAILED = True
        raise SemanticUnavailableError(
            f"fastembed is not importable ({exc}); semantic recall unavailable"
        ) from exc
    try:
        _MODEL_CACHE = TextEmbedding(          # VOLATILE API (C-7) — verify keywords at impl time
            model_name=MODEL_ID,
            cache_dir=str(_models_dir()),
            local_files_only=True,              # REQ-SEC-01: no network — load from cache only
        )
    except Exception as exc:           # model files absent / onnxruntime failure / API drift
        _MODEL_LOAD_FAILED = True
        raise SemanticUnavailableError(
            f"could not load pinned embedding model {MODEL_ID!r} from "
            f"{_models_dir()} with local_files_only=True ({exc}); "
            f"run the offline pre-fetch step (01 §5)"
        ) from exc
    return _MODEL_CACHE
```

> **WARNING (verify before implementing, C-7).** The `TextEmbedding(model_name=..., cache_dir=...,
> local_files_only=...)` signature is the current (mid-2026) fastembed API
> (`fastembed.TextEmbedding`, per https://qdrant.github.io/fastembed/). The exact keyword names,
> the existence of `local_files_only`, and the `.embed()` generator contract (§5) **may drift** —
> confirm against the current official docs. If `local_files_only` is unavailable in the pinned
> version, the offline guarantee MUST be enforced another way (env hardening §10 + the spec-06
> socket monkeypatch); do **not** ship a path that can reach the network.
>
> **WARNING.** This spec assumes `memory._models_dir()` exists (`01` §3 specifies it). If that
> export is not present at implementation time:
> `WARNING: Could not locate _models_dir export in memory.py — verify before implementing.`

## 4. `is_available()` — the degradation gate (REQ-DEGRADE-01, REQ-SEC-01, SC-3)

`is_available()` is the **second** degradation gate (after the import seam). It returns `True`
iff `fastembed`+`numpy` import **and** the pinned model loads from the local cache with
`local_files_only=True`. It **MUST NOT raise** — every internal failure is caught and returned
as `False` — and **MUST NOT touch the network** (the load is `local_files_only=True`).

```python
def is_available() -> bool:
    """Return True iff semantic recall can run on this host, else False — never raising.

    True requires: ``numpy`` present (already imported at module top), ``fastembed`` importable,
    and the pinned model (MODEL_ID, §9) loadable from the local cache with
    ``local_files_only=True`` (no network — REQ-SEC-01). This is the degradation gate
    (REQ-DEGRADE-01): a False result means ``memory.py`` runs lexical-only FTS5 recall and emits
    the REQ-DEGRADE-02 notice (spec 04 §4).

    Contract (load-bearing for SC-3):
        * MUST NOT raise — any failure (missing lib, missing model, load/runtime error) is caught
          and returned as ``False``. Callers rely on this to never crash recall.
        * MUST make no network call — it only triggers the ``local_files_only=True`` model load.
        * Idempotent and cheap after the first call (the model singleton is cached, §3); the
          first call pays the one-time ~67 MB ONNX load (REQ-PERF-02 territory, off the warm path).

    Returns:
        ``True`` if embeddings can be served on this host; ``False`` to degrade to lexical-only.
    """
    try:
        _model()                       # triggers the lazy import + local_files_only load (§3)
        return True
    except SemanticUnavailableError:
        return False
    except Exception:                  # pragma: defensive — is_available NEVER raises (SC-3)
        return False
```

> **Why the bare `except Exception` tail.** `_model()` is specified to convert all failures into
> `SemanticUnavailableError`, but `is_available()` is a hard no-raise boundary (recall must never
> crash on a probe), so it also swallows any unforeseen exception defensively. This is the only
> place a bare catch is acceptable, and it is intentional (`00` §7 / SC-3).

## 5. `embed_texts(texts)` — batch note embedding (REQ-IDX-01, REQ-SEC-01)

Embeds a batch of note texts to a `(N, EMBED_DIM)` float32, **L2-normalized** array, used by the
index-refresh path (spec `03` §3) to (re-)embed changed notes. Row order matches `texts`. The
caller (spec `03` §3) passes whole-note text `title + "\n" + body`; this function **defensively
truncates** each text to the model window (§9 `EMBED_MAX_TOKENS`) so an over-long note never
overflows the model context (tech-spec §3.4, OQ-C).

> **Truncation ownership (OQ-C decision — stated clearly).** Truncation is **`semantic.py`'s
> job**, applied here (and in `embed_query`, §6), not the caller's. The caller in spec `03` §3
> assembles `title + "\n" + body` and hands it over; `semantic.py` owns the model-window
> contract because the window (`EMBED_MAX_TOKENS`) is a model-pinned, VOLATILE detail (§9) that
> belongs with the runtime. Spec `03` MUST NOT assume the text is pre-truncated.

```python
def embed_texts(texts: list[str]) -> "npt.NDArray[np.float32]":
    """Embed a batch of note texts → an ``(N, EMBED_DIM)`` float32, L2-normalized array.

    Used by the index-refresh path (spec 03 §3) to (re-)embed changed notes; each row is the
    whole-note vector stored as a BLOB via ``vector_to_blob`` (00 §4). Row ``i`` corresponds to
    ``texts[i]`` (order preserved). Each text is **defensively truncated** to the model window
    (``_truncate``, EMBED_MAX_TOKENS) before embedding. Every output row is re-normalized to unit
    L2 length (``_normalize``, §7) so the stored vectors satisfy the cosine==dot invariant the
    query-time scan (§8) relies on. Runs entirely on-host (REQ-SEC-01).

    Args:
        texts: The note texts to embed (typically ``title + "\n" + body`` per note, spec 03 §3).
            An empty list returns an empty ``(0, EMBED_DIM)`` array (no model call needed).

    Returns:
        An ``(len(texts), EMBED_DIM)`` ``np.float32`` array; every row has unit L2 norm. Shape
        ``(0, EMBED_DIM)`` for empty input.

    Raises:
        SemanticUnavailableError: If the model/runtime is not available (propagated from
            ``_model()``). The refresh caller (spec 03 §3) catches this and skips embedding the
            batch, degrading per REQ-DEGRADE-01 (those notes stay lexically recallable).
    """
    if not texts:
        return np.empty((0, EMBED_DIM), dtype=np.float32)
    model = _model()                                   # may raise SemanticUnavailableError
    prepared = [_truncate(t) for t in texts]
    try:
        # VOLATILE (C-7): fastembed's ``.embed(...)`` returns a generator of np.ndarray, one per
        # input, in order. Materialize to a 2-D matrix. Confirm the method name/return shape
        # against current fastembed docs at impl time.
        rows = list(model.embed(prepared))             # type: ignore[attr-defined]
    except Exception as exc:                            # runtime/inference failure
        raise SemanticUnavailableError(
            f"fastembed failed to embed a batch of {len(prepared)} texts ({exc})"
        ) from exc
    matrix = np.asarray(rows, dtype=np.float32)
    if matrix.ndim != 2 or matrix.shape[1] != EMBED_DIM:
        raise SemanticUnavailableError(
            f"embedding backend returned shape {matrix.shape}, expected "
            f"(N, {EMBED_DIM}) for model {MODEL_ID!r}"
        )
    return _normalize(matrix)                           # defensive re-normalize (§7)
```

```python
def _truncate(text: str) -> str:
    """Defensively truncate one note text to the model token window (EMBED_MAX_TOKENS, §9).

    The bge tokenizer enforces its own ~512-token window, silently truncating overflow; this
    cheap character-budget guard (a conservative ``EMBED_MAX_TOKENS * _CHARS_PER_TOKEN`` cap)
    bounds the text handed to the tokenizer so embedding cost stays predictable on a pathological
    multi-megabyte note (REQ-PERF-02) without paying for a full tokenize-to-measure. It is a
    safety bound, not exact token counting — whole-note granularity (tech-spec §3.4, OQ-C).

    Args:
        text: The raw note text (``title + "\n" + body``).

    Returns:
        ``text`` unchanged if within budget, else truncated to the character cap.
    """
    cap = EMBED_MAX_TOKENS * _CHARS_PER_TOKEN
    return text if len(text) <= cap else text[:cap]


_CHARS_PER_TOKEN: int = 6   # conservative chars/token upper bound for the defensive cap. VOLATILE.
```

> **OQ-C note.** `EMBED_MAX_TOKENS = 512` and `_CHARS_PER_TOKEN = 6` are **VOLATILE** (C-7):
> confirm the bge-small-en-v1.5 context window and a safe chars/token ratio against the model at
> implementation time. The tokenizer is authoritative; `_truncate` is only a coarse pre-bound so
> a giant note cannot blow up tokenize time. Exact token-accurate truncation is **not** required
> for whole-note granularity (tech-spec §3.4).

## 6. `embed_query(text)` — query-time embedding (REQ-SEC-01)

Embeds a single query string to a `(EMBED_DIM,)` float32, L2-normalized vector, used at query
time (spec `04` §2) before the cosine scan (§8). Same on-host, defensive-truncate, defensive-
normalize contract as `embed_texts`, returning a **1-D** vector.

```python
def embed_query(text: str) -> "npt.NDArray[np.float32]":
    """Embed a single query string → a ``(EMBED_DIM,)`` float32, L2-normalized vector.

    Used at query time (spec 04 §2) before the brute-force cosine scan (§8). The vector is unit
    L2 length so ``cosine_topk`` reduces cosine to a single dot product. On-host only
    (REQ-SEC-01); the query never leaves the host.

    Args:
        text: The user's query string. Truncated defensively to the model window (``_truncate``).

    Returns:
        A ``(EMBED_DIM,)`` ``np.float32`` vector with unit L2 norm.

    Raises:
        SemanticUnavailableError: If the model/runtime is not available (propagated from
            ``_model()`` / a backend inference failure). The recall caller (spec 04 §2) catches
            this and degrades to lexical-only with the REQ-DEGRADE-02 notice.
    """
    model = _model()                                   # may raise SemanticUnavailableError
    try:
        rows = list(model.embed([_truncate(text)]))    # type: ignore[attr-defined]  # VOLATILE
    except Exception as exc:
        raise SemanticUnavailableError(f"fastembed failed to embed the query ({exc})") from exc
    if not rows:
        raise SemanticUnavailableError("embedding backend returned no vector for the query")
    vec = np.asarray(rows[0], dtype=np.float32)
    if vec.ndim != 1 or vec.shape[0] != EMBED_DIM:
        raise SemanticUnavailableError(
            f"query embedding has shape {vec.shape}, expected ({EMBED_DIM},) for {MODEL_ID!r}"
        )
    return _normalize(vec)                              # 1-D normalize (§7)
```

## 7. L2 normalization (cosine == dot) — explicit numpy (REQ-PERF-01)

Vectors are explicitly L2-normalized so cosine similarity reduces to a dot product (the
`cosine_topk` scan, §8, and the stored-vector `matrix @ query` in spec `04` §2). `_normalize`
handles **both** a 2-D `(N, D)` matrix (per-row) and a 1-D `(D,)` vector, and **guards
zero-norm** rows (a degenerate all-zero embedding) to avoid `0/0 → nan`.

> **Why re-normalize defensively.** fastembed's bge models are documented to emit normalized
> embeddings, but this module **re-normalizes anyway** so the cosine==dot invariant holds
> regardless of model/version drift (C-7) — a swapped model that returns un-normalized vectors
> must not silently corrupt ranking. The cost is one division per vector, negligible at scale.

```python
def _normalize(vecs: "npt.NDArray[np.float32]") -> "npt.NDArray[np.float32]":
    """L2-normalize embeddings so cosine similarity == dot product (§8, spec 04 §2).

    Accepts a 2-D ``(N, D)`` matrix (normalized per row) or a 1-D ``(D,)`` vector. A zero-norm
    row/vector (degenerate all-zero embedding) is left as zeros rather than producing ``nan`` —
    a zero vector has cosine 0 with everything, which is the correct "no signal" outcome
    (it can never out-rank a real match in ``cosine_topk``).

    Args:
        vecs: A float32 array, shape ``(N, D)`` or ``(D,)``.

    Returns:
        A float32 array of the same shape with each row at unit L2 norm (zero rows unchanged).
    """
    arr = np.asarray(vecs, dtype=np.float32)
    if arr.ndim == 1:
        norm = float(np.linalg.norm(arr))
        if norm == 0.0:
            return arr
        return (arr / norm).astype(np.float32, copy=False)
    norms = np.linalg.norm(arr, axis=1, keepdims=True)         # (N, 1)
    norms = np.where(norms == 0.0, 1.0, norms)                 # guard 0/0; zero rows stay zero
    return (arr / norms).astype(np.float32, copy=False)
```

## 8. `cosine_topk(query_vec, matrix, paths, k)` — brute-force top-k (REQ-PERF-01, REQ-SCALE-01)

Exact brute-force cosine top-k over the in-memory matrix. Because every row of `matrix` and
`query_vec` is L2-normalized (§5–§7), cosine reduces to a **single `matrix @ query_vec` dot
product**. At REQ-SCALE-01 scale (hundreds–low-thousands of notes × 384 dims) this is sub-5ms
and needs no ANN index (tech-spec §3.2, REQ-PERF-01). `np.argpartition` finds the top-`k`
indices in O(N) before a final O(k log k) sort, avoiding a full O(N log N) sort of the whole
score vector.

```python
def cosine_topk(
    query_vec: "npt.NDArray[np.float32]",
    matrix: "npt.NDArray[np.float32]",
    paths: list[str],
    k: int,
) -> list["SemanticHit"]:
    """Exact brute-force cosine top-k over an in-memory matrix → descending ``SemanticHit`` list.

    Every row of ``matrix`` and ``query_vec`` is L2-normalized (guaranteed by ``embed_*``, §5–§7),
    so cosine == dot: a single ``matrix @ query_vec`` yields all similarities. ``np.argpartition``
    selects the top ``k`` indices in O(N), then those are sorted descending (O(k log k)) — the
    sub-5ms path at REQ-SCALE-01 scale (REQ-PERF-01). ``paths[i]`` labels ``matrix[i]``; the
    returned ``SemanticHit`` (00 §3) carries ``path`` + raw cosine ``score`` in ``[-1, 1]``,
    consumed by the RRF fusion pass (spec 04 §2). ``semantic.py`` never touches SQLite — the
    secret-filtered ``matrix``/``paths`` are assembled by ``memory.py`` (spec 03 §5) and passed in.

    Preconditions:
        ``len(paths) == matrix.shape[0]`` and (when ``matrix`` is non-empty)
        ``matrix.shape[1] == query_vec.shape[0] == EMBED_DIM``.

    Args:
        query_vec: The L2-normalized query vector, shape ``(EMBED_DIM,)`` (from ``embed_query``).
        matrix: The L2-normalized note-vector matrix, shape ``(N, EMBED_DIM)``; row ``i`` is the
            vector for ``paths[i]`` (assembled by spec 03 §5 from the embeddings⋈manifest join).
        paths: Repo-relative note paths, ``len == N``, labeling ``matrix`` rows.
        k: Maximum number of hits to return (the caller passes ``RRF_SEMANTIC_TOPK``, §9). ``k <= 0``
            returns ``[]``; ``k`` larger than ``N`` returns all ``N`` hits.

    Returns:
        Up to ``k`` ``SemanticHit`` sorted by descending cosine ``score``. Empty matrix → ``[]``.

    Raises:
        ValueError: If ``len(paths) != matrix.shape[0]`` (a caller bug — the path/vector
            alignment is broken). Dimension mismatch surfaces as a numpy error from the dot
            product; the caller (spec 04 §2) treats either as a fault and degrades.
    """
    n = matrix.shape[0]
    if n != len(paths):
        raise ValueError(
            f"cosine_topk: {len(paths)} paths but matrix has {n} rows — misaligned"
        )
    if n == 0 or k <= 0:
        return []
    scores = matrix @ query_vec                        # (N,) cosine == dot (vectors normalized)
    kk = min(k, n)
    if kk < n:
        # O(N) partial select of the kk largest, then sort just those descending (O(kk log kk)).
        part = np.argpartition(scores, n - kk)[n - kk:]
        top = part[np.argsort(scores[part])[::-1]]
    else:
        top = np.argsort(scores)[::-1]                 # k >= N: full descending order
    return [SemanticHit(path=paths[int(i)], score=float(scores[int(i)])) for i in top]
```

> **Determinism / ties.** `np.argpartition`/`argsort` are not stable; equal-score ties may order
> arbitrarily. This is acceptable: `score` (cosine) feeds **rank-based** RRF fusion (spec `04`
> §2), where the absolute tie order among equal cosines has negligible effect, and the final
> user-facing order is the post-fusion `_rank_hits` result (tech-spec §3.3). If strict
> determinism is later required, sort by `(-score, path)`.

### 8.1 `matrix_from_blobs(blobs)` — BLOB list → matrix (keeps `memory.py` stdlib-pure)

`memory.py` reads the secret-filtered embedding BLOBs from SQLite (stdlib) but **must not touch
numpy** (`00` §1.1, `ImportHygieneTest`). So the float32 reconstruction + stacking is delegated
here — `memory.py`'s `_load_embedding_matrix` (spec `03` §5) passes the raw BLOB bytes and gets
back the matrix plus the indices that survived (corrupt/wrong-length blobs dropped), then
re-aligns its `paths` list by those indices without ever importing numpy.

```python
def matrix_from_blobs(blobs: list[bytes]) -> tuple["npt.NDArray[np.float32]", list[int]]:
    """Reconstruct an (M, EMBED_DIM) float32 matrix from stored embedding BLOBs (spec 03 §5).

    Each element of ``blobs`` is one ``embeddings.vector`` BLOB (``vector_to_blob`` output, §4).
    Calls ``blob_to_vector`` (00 §4) per blob; a corrupt/wrong-length blob raises ``ValueError``
    and is **skipped-with-warning** (00 §7) rather than aborting recall. Returns the stacked
    matrix of the kept vectors and ``kept`` — the indices into ``blobs`` that were valid — so the
    caller can re-align its parallel ``paths`` list. An empty input (or all-corrupt) yields a
    ``(0, EMBED_DIM)`` matrix and ``[]`` (REQ-DEGRADE-01: ``cosine_topk`` then returns ``[]``).

    Args:
        blobs: Stored vector BLOBs, in the caller's row order.

    Returns:
        ``(matrix, kept)`` — ``matrix`` is ``(len(kept), EMBED_DIM)`` float32; ``kept[j]`` is the
        index in ``blobs`` of ``matrix[j]``.
    """
    vecs: list["npt.NDArray[np.float32]"] = []
    kept: list[int] = []
    for i, blob in enumerate(blobs):
        try:
            vecs.append(blob_to_vector(blob))           # 00 §4 — raises ValueError on bad length
        except ValueError as exc:
            print(f"warning: skipping corrupt embedding at row {i}: {exc}", file=sys.stderr)
            continue
        kept.append(i)
    if not vecs:
        return np.empty((0, EMBED_DIM), dtype=EMBED_DTYPE), []
    return np.vstack(vecs).astype(EMBED_DTYPE, copy=False), kept
```

> This is the single place numpy assembles the query-time matrix. `memory.py` stays free of any
> `import numpy` statement (the static `ImportHygieneTest` floor, spec `06` §4); it manipulates
> only the numpy array *object* this returns, which is fine — no import of its own.

## 9. Pinned constants (re-exported, VOLATILE — `00` §6, REQ-MAINT-01, C-7)

These are the canonical values from `00` §6 — **referenced, not re-decided**. They live in
`semantic.py` (the model pins); `memory.py` reaches them **qualified** as `semantic.MODEL_ID` /
`semantic.EMBED_DIM` inside its `semantic is not None` branch when it stores/guards them
(`embeddings.model_id`/`dim` pin guard, spec `03` §4; RRF candidate count, spec `04` §2) —
never via a top-level `from semantic import …`, which would break the guarded optional seam
(`00` §1.1).

```python
# --- pinned model/runtime constants (00 §6) — VOLATILE (C-7): mid-2026 snapshot ---
MODEL_ID: str = "BAAI/bge-small-en-v1.5"   # pinned local model, 384-dim, ~67 MB ONNX.
EMBED_DIM: int = 384                        # the model's output dimension.
EMBED_MAX_TOKENS: int = 512                 # whole-note truncation window (tech-spec §3.4, OQ-C).
RRF_SEMANTIC_TOPK: int = 50                 # # semantic candidates fed to RRF (spec 04 §2).
```

> These MUST equal the `00` §6 values byte-for-byte — `MODEL_ID`/`EMBED_DIM` are also the
> `embeddings` table pin-guard values (`00` §4): a stored row whose `model_id`/`dim` differ from
> these forces a rebuild (spec `03` §5), so a divergence here would silently churn the index.
> `EMBED_DTYPE` (`np.float32`) and the `vector_to_blob`/`blob_to_vector` round-trip **live in this
> module** (`semantic.py`, defined per `00` §4); `memory.py` reaches them qualified as
> `semantic.EMBED_DTYPE` / `semantic.vector_to_blob` / `semantic.blob_to_vector` inside its
> `semantic is not None` branch (spec `03`), keeping `memory.py` stdlib-pure.

## 10. No-egress hardening (REQ-SEC-01, SC-4)

The primary no-egress guarantee is `local_files_only=True` on the model load (§3). As
belt-and-suspenders, `semantic.py` sets the standard offline environment variables **before**
the first model load so any transitive HuggingFace/transformers code path in the dependency
tree also refuses network access:

```python
_OFFLINE_HARDENED: bool = False


def _harden_offline_env() -> None:
    """Set offline env flags before the first model load (REQ-SEC-01 belt-and-suspenders).

    ``local_files_only=True`` (§3) is the primary no-egress guarantee; these flags additionally
    force any transitive HuggingFace Hub / transformers code in the dependency tree to refuse
    network access. Idempotent (runs once). Does NOT overwrite an operator-set value. VOLATILE
    (C-7): the exact env-var names are a HF-ecosystem detail — confirm against current docs.
    """
    global _OFFLINE_HARDENED
    if _OFFLINE_HARDENED:
        return
    for var in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE"):
        os.environ.setdefault(var, "1")
    _OFFLINE_HARDENED = True
```

> **Test-enforced floor (spec `06` §2, SC-4).** The authoritative no-egress guarantee is the
> **socket monkeypatch test**: `test_semantic.py` patches `socket.socket` / `socket.create_
> connection` to raise, then exercises `is_available()`, `embed_texts`, `embed_query` (and the
> full index + recall path) and asserts **zero** network calls. This module's hardening
> (`local_files_only=True` + offline env) must make that test pass on a pre-fetched cache.

## 11. Error handling

| Operation | Failure | Handling | Surface |
|---|---|---|---|
| lazy `import fastembed` (§3) | lib absent / broken native wheel | caught (`except Exception`) → `SemanticUnavailableError`; sticky `_MODEL_LOAD_FAILED` | `is_available` → False; embed callers degrade |
| `_model()` load (§3) | model files missing from cache / onnxruntime failure / API drift | `SemanticUnavailableError` with actionable message (run pre-fetch, `01` §5) | `is_available` → False |
| `is_available()` (§4) | **any** of the above + any unforeseen error | caught, returns `False` — **never raises** (SC-3) | lexical-only recall + REQ-DEGRADE-02 notice |
| `embed_texts` / `embed_query` (§5/§6) | model unavailable; backend inference error; wrong output shape | `SemanticUnavailableError` | refresh: skip batch (spec `03` §3); query: degrade (spec `04` §2) |
| `_normalize` (§7) | zero-norm vector | guarded — zero stays zero (cosine 0), no `nan` | silent, correct "no signal" |
| `cosine_topk` (§8) | `len(paths) != matrix.shape[0]` (caller bug) | `ValueError` | spec `04` §2 treats as fault → degrade |
| `cosine_topk` (§8) | empty matrix / `k <= 0` | returns `[]` | no semantic candidates this query |
| per-note embed during refresh | one note fails to embed | caller (spec `03` §6) warns-and-skips that note; it stays **lexically** recallable; build never aborts (`00` §7) | exit 0 |

**Exit-code invariant (`00` §7, SC-3):** `SemanticUnavailableError` is an **internal**
degradation signal — it is **always** caught by `memory.py` (the refresh and recall paths) and
**never** maps to a non-zero exit. Recall returning lexical-only hits is a **success** (exit 0).
`semantic.py` raises this exception but never converts it to an exit code itself.

```python
class SemanticUnavailableError(Exception):
    """Raised by ``embed_texts``/``embed_query``/``_model`` when the model/runtime cannot serve
    embeddings (00 §7).

    INTERNAL degradation signal, never user-facing. ``memory.py``'s refresh and recall paths
    catch it and fall back to lexical-only results plus the REQ-DEGRADE-02 notice (spec 04 §4).
    MUST NOT map to a non-zero exit code — degraded recall is a SUCCESS (exit 0), not a failure
    (SC-3). Defined here so ``semantic.py`` is self-contained; ``memory.py`` imports it through
    the guarded seam (00 §1.1) and references it only when ``semantic is not None``.
    """
```

> **Binding note.** `SemanticUnavailableError` is the `00` §7 exception. It is **defined** in
> `semantic.py` (its home module, so the type exists only when the embedding lib is present) and
> documented in `00` §7 as part of the shared error model. `memory.py` references it guardedly
> (it cannot import a type from a `None` module) — in practice the recall/refresh paths run the
> embed calls only inside `if semantic is not None and semantic.is_available():`, so the
> exception is caught where it can occur (spec `03`/`04`).

## 12. Example usage (internal — `memory.py` only)

```python
# In memory.py's incremental refresh (spec 03 §3), guarded by the import seam:
if semantic is not None and semantic.is_available():        # both degradation gates (§2, §4)
    texts = [f"{row.title or ''}\n{body}" for row, body in changed]   # whole-note (tech-spec §3.4)
    try:
        vectors = semantic.embed_texts(texts)               # (N, 384) float32, L2-normalized (§5)
    except semantic.SemanticUnavailableError:               # runtime dropped out mid-build
        vectors = None                                      # skip embedding; lexical index still built
    if vectors is not None:
        for (row, _body), vec in zip(changed, vectors):
            conn.execute(
                "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET model_id=excluded.model_id, "
                "dim=excluded.dim, vector=excluded.vector",
                (row.path, semantic.MODEL_ID, semantic.EMBED_DIM, semantic.vector_to_blob(vec)),  # 00 §4
            )

# In memory.py's recall path (spec 04 §2):
if semantic is not None and semantic.is_available():
    try:
        q = semantic.embed_query(query)                     # (384,) normalized (§6)
        matrix, paths = _load_embedding_matrix(conn, scope) # secret-filtered join (spec 03 §5)
        sem_hits = semantic.cosine_topk(q, matrix, paths, semantic.RRF_SEMANTIC_TOPK)  # §8
        semantic_used = True
    except semantic.SemanticUnavailableError:
        sem_hits, semantic_used = [], False                 # degrade — REQ-DEGRADE-02 notice
else:
    sem_hits, semantic_used = [], False
```

> `_load_embedding_matrix` (the `embeddings ⋈ manifest` secret-filtered join → `(matrix, paths)`)
> is owned by spec `03` §5, **not** this module — `semantic.py` receives the matrix, never the DB.

## 13. Dependencies

**Implemented first (this doc binds to):**
- `00-core-definitions.md` — `SemanticHit` (§3); `MODEL_ID`/`EMBED_DIM`/`EMBED_MAX_TOKENS`/
  `RRF_SEMANTIC_TOPK` (§6); `SemanticUnavailableError` (§7); the float32-L2-normalized vector
  encoding + `vector_to_blob`/`blob_to_vector`/`EMBED_DTYPE` (§4); the binding public-API
  signatures (§5).
- `01-architecture-layout.md` — the `try/except` import seam and degradation boundary (§2); the
  `_models_dir()` cache dir under `.cache/fts5/models/` (§3); the `semantic.py` allowed-import
  set `stdlib | {fastembed, numpy, memory}` (§6.3); the offline pre-fetch step (§5).

**Binds to existing `tools/memory.py` (reused, none redefined):** `memory._models_dir()`
(`01` §3) — the only `memory` symbol this module reaches back for, imported lazily inside
`_models_dir()` to avoid an import cycle.

**External (third-party, isolated here — pinned, `01` §4):** `fastembed` (ONNX Runtime backend;
pulls `onnxruntime`, `tokenizers`) imported **lazily**; `numpy` imported at module top. Pinned
in `tools/requirements-semantic.txt`. Model artifact `BAAI/bge-small-en-v1.5` pre-fetched into
`.cache/fts5/models/` (`01` §5).

**Consumed by (these docs call into this module):**
- `03-…` (index/embeddings refresh) — calls `is_available`, `embed_texts`, the `MODEL_ID`/
  `EMBED_DIM` pin constants, and assembles the secret-filtered matrix passed to `cosine_topk`.
- `04-…` (recall + RRF fusion) — calls `is_available`, `embed_query`, `cosine_topk`,
  `RRF_SEMANTIC_TOPK`; catches `SemanticUnavailableError` to set `semantic_used=False`.
- `06-…` (tests) — `test_semantic.py` exercises the no-egress socket monkeypatch (§10),
  vector shape/dim/normalization (§5–§7), and `cosine_topk` ordering (§8); the
  `ImportHygieneTest` constrains this module's imports (§1).

**Runtime:** Python 3.10–3.12; `numpy` always, `fastembed` optional (its absence degrades).
No network at index- or query-time (REQ-SEC-01).

## 14. Verification

- [ ] `import semantic` succeeds even when `fastembed` is **not** installed (it is imported
      lazily, not at module top) — `is_available()` then returns `False` without raising (§2, §4).
- [ ] On a host with no `numpy`, `import semantic` raises and `memory.py`'s seam sets
      `semantic = None` (recall degrades to lexical-only, exit 0) (`00` §1.1).
- [ ] `is_available()` **never raises** for any failure mode (missing lib, missing model, load
      error) and makes **no** network call — verified under the spec-06 socket monkeypatch (§4, §10, SC-3).
- [ ] `_model()` loads with `local_files_only=True` from `_models_dir()` (honoring
      `PAIOS_REPO_ROOT`) and is cached once per process (a second call does not reload) (§3).
- [ ] `embed_texts([...])` returns `(N, 384)` float32 with every row at unit L2 norm; `embed_query`
      returns `(384,)` float32 unit-norm; `embed_texts([])` returns `(0, 384)` (§5–§7).
- [ ] A zero-norm vector through `_normalize` stays zero (no `nan`) and never out-ranks a real
      hit in `cosine_topk` (§7, §8).
- [ ] `cosine_topk` returns ≤ `k` `SemanticHit` in descending cosine order; an empty matrix → `[]`;
      `len(paths) != matrix.shape[0]` raises `ValueError` (§8).
- [ ] `cosine_topk` on the REQ-SCALE-01 matrix (low-thousands × 384) completes sub-5ms warm
      (REQ-PERF-01), using `np.argpartition` (§8).
- [ ] `MODEL_ID`, `EMBED_DIM`, `EMBED_MAX_TOKENS`, `RRF_SEMANTIC_TOPK` equal the `00` §6 values;
      `MODEL_ID`/`EMBED_DIM` match the `embeddings` pin-guard (`00` §4) (§9).
- [ ] `SemanticUnavailableError` is raised by the embed functions but **never** produces a
      non-zero exit (it is caught by `memory.py`); degraded recall is exit 0 (§11, SC-3).
- [ ] `ImportHygieneTest` is green: `semantic.py` imports only `stdlib | {fastembed, numpy,
      memory}` — no `requests`/`httpx`/`urllib.request`/any network client (§1, `01` §6.3, REQ-SEC-01).
- [ ] After the offline pre-fetch (`01` §5), the full index + recall path makes **zero** network
      calls under the socket monkeypatch (REQ-SEC-01, SC-4) (§10).
