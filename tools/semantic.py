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
from dataclasses import dataclass
from typing import TYPE_CHECKING

import numpy as np              # vector math + storage dtype (allowed root, 01 §6.3)

# NOTE: ``fastembed`` is imported LAZILY inside is_available()/_model() (§2), NOT here, so a
# missing or import-time-broken dep degrades (00 §1.1) instead of crashing this module.

if TYPE_CHECKING:               # type-only imports — never executed at runtime
    import numpy.typing as npt
    from pathlib import Path


# --- pinned model/runtime constants (00 §6) — VOLATILE (C-7): mid-2026 snapshot ---
MODEL_ID: str = "BAAI/bge-small-en-v1.5"   # pinned local model, 384-dim, ~67 MB ONNX.
EMBED_DIM: int = 384                        # the model's output dimension.
EMBED_MAX_TOKENS: int = 512                 # whole-note truncation window (tech-spec §3.4, OQ-C).
RRF_SEMANTIC_TOPK: int = 50                 # # semantic candidates fed to RRF (spec 04 §2).
                                            # Companion fusion knob: memory.RRF_K (the RRF k constant).

EMBED_DTYPE = np.float32                     # storage dtype; matches fastembed output

_CHARS_PER_TOKEN: int = 6   # conservative chars/token upper bound for the defensive cap. VOLATILE.


class SemanticUnavailableError(Exception):
    """Raised by ``embed_texts``/``embed_query``/``_model`` when the model/runtime cannot serve
    embeddings (00 §7).

    INTERNAL degradation signal, never user-facing. ``memory.py``'s refresh and recall paths
    catch it and fall back to lexical-only results plus the REQ-DEGRADE-02 notice (spec 04 §4).
    MUST NOT map to a non-zero exit code — degraded recall is a SUCCESS (exit 0), not a failure
    (SC-3). Defined here so ``semantic.py`` is self-contained; ``memory.py`` imports it through
    the guarded seam (00 §1.1) and references it only when ``semantic is not None``.
    """


@dataclass(frozen=True)
class SemanticHit:
    """One semantic-recall candidate: a note path and its cosine similarity to the query (00 §3).

    Produced by ``cosine_topk`` (§8). ``score`` is raw cosine in [-1, 1] (vectors are
    L2-normalized, so dot == cosine). It ranks the semantic list for RRF (spec 04 §2); it never
    reaches RecallResult (the public ``score`` is the fused RRF value).
    """
    path: str               # repo-relative, == manifest.path / embeddings.path
    score: float            # cosine similarity in [-1.0, 1.0], descending


# --- BLOB round-trip (00 §4) ---

def vector_to_blob(vec: "np.ndarray") -> bytes:
    """Serialize one (EMBED_DIM,) float32 L2-normalized vector to bytes for the BLOB column.

    The vector MUST already be float32 and L2-normalized (embed_* guarantees this, §5).
    C-contiguous .tobytes() is the on-disk form; ``blob_to_vector`` is its exact inverse.
    """
    return np.ascontiguousarray(vec, dtype=EMBED_DTYPE).tobytes()


def blob_to_vector(blob: bytes) -> "np.ndarray":
    """Inverse of ``vector_to_blob``: reconstruct the (EMBED_DIM,) float32 vector.

    Raises ValueError if the byte length is not EMBED_DIM * 4 (a corrupt/sized-wrong row —
    the caller treats this as a stale row and triggers rebuild, spec 03 §5).
    """
    vec = np.frombuffer(blob, dtype=EMBED_DTYPE)
    if vec.shape[0] != EMBED_DIM:
        raise ValueError(f"embedding blob has {vec.shape[0]} dims, expected {EMBED_DIM}")
    return vec


# --- model loading: the cached singleton (§3) ---

_MODEL_CACHE: object | None = None   # the cached fastembed.TextEmbedding singleton (lazy, §3)
_MODEL_LOAD_FAILED: bool = False     # sticky: once a load fails, don't re-attempt every call
_OFFLINE_HARDENED: bool = False


def _models_dir() -> "Path":
    """Return the fastembed cache_dir — ``<repo>/.cache/fts5/models/`` (01 §3).

    Resolved via ``memory._models_dir()`` so it honors ``PAIOS_REPO_ROOT`` test isolation and
    is created on demand. Imported lazily to avoid a hard import cycle at module load (memory.py
    imports semantic via the guarded seam; semantic.py reaches back for this one path helper).
    """
    import memory                      # allowed root (01 §6.3); lazy to avoid import cycle
    return memory._models_dir()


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


def _model() -> object:
    """Return the process-cached fastembed embedding model, loading it once on first use.

    Loads the pinned model (MODEL_ID, §9) from the local cache with ``local_files_only=True`` so
    the call makes **no network request** (REQ-SEC-01, SC-4). A failed load sets the sticky
    ``_MODEL_LOAD_FAILED`` flag so subsequent calls fail fast without re-attempting the load.

    Raises:
        SemanticUnavailableError: If ``fastembed`` cannot be imported, or the pinned model fails
            to load from the local cache.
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


def is_available() -> bool:
    """Return True iff semantic recall can run on this host, else False — never raising.

    True requires: ``numpy`` present (already imported at module top), ``fastembed`` importable,
    and the pinned model (MODEL_ID, §9) loadable from the local cache with
    ``local_files_only=True`` (no network — REQ-SEC-01). This is the degradation gate
    (REQ-DEGRADE-01).

    Contract (load-bearing for SC-3):
        * MUST NOT raise — any failure is caught and returned as ``False``.
        * MUST make no network call — it only triggers the ``local_files_only=True`` load.
    """
    try:
        _model()                       # triggers the lazy import + local_files_only load (§3)
        return True
    except SemanticUnavailableError:
        return False
    except Exception:                  # pragma: defensive — is_available NEVER raises (SC-3)
        return False


# --- embedding (§5, §6) ---

def _truncate(text: str) -> str:
    """Defensively truncate one note text to the model token window (EMBED_MAX_TOKENS, §9).

    A cheap character-budget guard (a conservative ``EMBED_MAX_TOKENS * _CHARS_PER_TOKEN`` cap)
    bounds the text handed to the tokenizer so embedding cost stays predictable. It is a safety
    bound, not exact token counting — whole-note granularity (tech-spec §3.4, OQ-C).
    """
    cap = EMBED_MAX_TOKENS * _CHARS_PER_TOKEN
    return text if len(text) <= cap else text[:cap]


def _normalize(vecs: "npt.NDArray[np.float32]") -> "npt.NDArray[np.float32]":
    """L2-normalize embeddings so cosine similarity == dot product (§8, spec 04 §2).

    Accepts a 2-D ``(N, D)`` matrix (normalized per row) or a 1-D ``(D,)`` vector. A zero-norm
    row/vector is left as zeros rather than producing ``nan`` — a zero vector has cosine 0 with
    everything, the correct "no signal" outcome (it can never out-rank a real match).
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


def embed_texts(texts: list[str]) -> "npt.NDArray[np.float32]":
    """Embed a batch of note texts → an ``(N, EMBED_DIM)`` float32, L2-normalized array.

    Used by the index-refresh path (spec 03 §3) to (re-)embed changed notes. Row ``i``
    corresponds to ``texts[i]`` (order preserved). Each text is defensively truncated, embedded,
    and re-normalized to unit L2 length. Runs entirely on-host (REQ-SEC-01).

    Args:
        texts: The note texts to embed. An empty list returns an empty ``(0, EMBED_DIM)`` array.

    Raises:
        SemanticUnavailableError: If the model/runtime is not available.
    """
    if not texts:
        return np.empty((0, EMBED_DIM), dtype=np.float32)
    model = _model()                                   # may raise SemanticUnavailableError
    prepared = [_truncate(t) for t in texts]
    try:
        # VOLATILE (C-7): fastembed's ``.embed(...)`` returns a generator of np.ndarray, one per
        # input, in order. Materialize to a 2-D matrix.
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


def embed_query(text: str) -> "npt.NDArray[np.float32]":
    """Embed a single query string → a ``(EMBED_DIM,)`` float32, L2-normalized vector.

    Used at query time (spec 04 §2) before the brute-force cosine scan (§8). On-host only
    (REQ-SEC-01); the query never leaves the host.

    Raises:
        SemanticUnavailableError: If the model/runtime is not available.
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


# --- cosine top-k (§8) ---

def cosine_topk(
    query_vec: "npt.NDArray[np.float32]",
    matrix: "npt.NDArray[np.float32]",
    paths: list[str],
    k: int,
) -> list["SemanticHit"]:
    """Exact brute-force cosine top-k over an in-memory matrix → descending ``SemanticHit`` list.

    Every row of ``matrix`` and ``query_vec`` is L2-normalized, so cosine == dot: a single
    ``matrix @ query_vec`` yields all similarities. ``np.argpartition`` selects the top ``k``
    indices in O(N), then those are sorted descending. ``paths[i]`` labels ``matrix[i]``.

    Args:
        query_vec: The L2-normalized query vector, shape ``(EMBED_DIM,)``.
        matrix: The L2-normalized note-vector matrix, shape ``(N, EMBED_DIM)``.
        paths: Repo-relative note paths, ``len == N``, labeling ``matrix`` rows.
        k: Maximum number of hits to return. ``k <= 0`` returns ``[]``.

    Returns:
        Up to ``k`` ``SemanticHit`` sorted by descending cosine ``score``. Empty matrix → ``[]``.

    Raises:
        ValueError: If ``len(paths) != matrix.shape[0]``.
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


def matrix_from_blobs(blobs: list[bytes]) -> tuple["npt.NDArray[np.float32]", list[int]]:
    """Reconstruct an (M, EMBED_DIM) float32 matrix from stored embedding BLOBs (spec 03 §5).

    Each element of ``blobs`` is one ``embeddings.vector`` BLOB (``vector_to_blob`` output, §4).
    A corrupt/wrong-length blob is **skipped-with-warning** (00 §7) rather than aborting recall.
    Returns the stacked matrix of kept vectors and ``kept`` — the indices into ``blobs`` that were
    valid — so the caller can re-align its parallel ``paths`` list.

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
