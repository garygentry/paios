# 00 — Core Definitions (semantic-recall)

> Feature: `semantic-recall` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> The shared type system, constants, SQL schema, and contract definitions for
> semantic-recall. Every other spec document in this suite (`02`–`06`) binds to the
> definitions here and does **not** redefine them.
>
> This feature **extends** the shipped `fts5-recall` type layer
> (`specs/fts5-recall/00-core-definitions.md`: `Hit`, `RankedHit`, `RecallQuery`,
> `IndexStats`, `IndexRow`, `AuditRecord`, `CriterionResult`, the `MARKER_*` set,
> `SCHEMA_VERSION`, `EVAL_CRITERIA`, `INDEX_SCOPE_*`, `IndexError_`/`IndexUnavailableError`/
> `EvalDatasetError`). Those are reused as-is; this document adds only what semantic-recall
> introduces. All **lexical** code stays Python-3-stdlib-only in `tools/memory.py`; all
> **third-party** code (`fastembed`, `numpy`) is isolated in the new `tools/semantic.py`
> (tech-spec §2, §3.5).

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-IDX-01 | Vector/embedding index over the vault | 4 (`embeddings` table), 5 (`semantic.py` API) |
| REQ-IDX-02 | Index is a derived, rebuildable cache | 4 (co-located in `.cache/fts5/index.db`) |
| REQ-MAINT-01 / C-7 | Pinned model/store; volatile details marked | 6 (`MODEL_ID`, `EMBED_DIM`), 4 (pin guard) |
| REQ-RECALL-02 | Single fused, ranked list (semantic on by default) | 6 (`RRF_K`), 3 (`origin`) |
| REQ-RECALL-04 / SC-7 | `RecallResult` charter contract (cited hit shape) | 2 (`RecallResult`) |
| REQ-SEC-02 / SC-4 | Secret never embedded/indexed (defense-in-depth) | 4 (`excluded`/`sensitivity` guard) |
| REQ-SEC-03 / SC-6 | Vector store on-host, gitignored, rebuildable | 4 (paths), 6 (cache dir) |
| REQ-DEGRADE-01/02 | Lexical-only fallback + notice | 3 (`origin`, `semantic_used`), 7 (error model) |
| REQ-EVAL-01/02 | Extended eval gate with a `semantic` criterion | 6 (`EVAL_CRITERIA`, `EVAL_SCHEMA_VERSION`) |
| REQ-OBS-01 / SC-8 | Audit + footer cover semantic vs. degraded | 3 (`semantic_used`) |

## 1. Imports

### 1.1 `tools/memory.py` (stdlib-only — unchanged guarantee)

`memory.py` stays **stdlib-pure** (C-FTS5-BUILD, the `ImportHygieneTest` floor). It gains
**no** third-party import. It imports `semantic` through a guarded, optional seam — the import
boundary IS the degradation boundary (tech-spec §3.5):

```python
try:
    import semantic                 # flat single-dir import (tools/ is the run dir)
except Exception:                   # ImportError (lib absent) OR any load-time failure
    semantic = None                 # -> recall degrades to lexical-only (REQ-DEGRADE-01)
```

> **Why `except Exception`, not just `ImportError`:** a present-but-broken `fastembed`/
> `onnxruntime` (e.g. a bad native wheel) can raise at import time with something other than
> `ImportError`. Any failure to bring the module in MUST degrade, never abort recall (SC-3).
> `semantic.is_available()` (§5) is the second gate, for the lib-present-but-model-missing case.

### 1.2 `tools/semantic.py` (third-party — the ONLY place they live)

`semantic.py` is the single module permitted to import the two pinned third-party deps. Its
allowed import roots are exactly `stdlib | {fastembed, numpy, memory}` — positively enforced by
the amended `ImportHygieneTest` (spec `06` §3, REQ-SEC-01):

```python
from __future__ import annotations

import os                           # cache-dir paths, local_files_only env hardening
import sys                          # warn-to-stderr on a corrupt blob (matrix_from_blobs, §4)
from typing import TYPE_CHECKING

import numpy as np                  # vector math (allowed root)
# fastembed is imported LAZILY inside is_available()/_model() so a missing dep is catchable
# (spec 02 §2) rather than an import-time crash of the whole module.

if TYPE_CHECKING:
    import numpy.typing as npt
```

> `semantic.py` MUST NOT `import requests`, `httpx`, `urllib.request`, or any network client —
> a stray non-allowed import fails the suite (spec `06` §3). The no-egress floor (REQ-SEC-01) is
> a *test-enforced* property, not just a convention.

## 2. The `RecallResult` charter contract (REQ-RECALL-04, SC-7)

`RecallResult` is the **stable, downstream-facing** shape that `mcp-vault-server` consumes
(charter `exposes`). It is the **already-shipped 8-key `--json` projection** (the
`fts5-recall` `RankedHit` projection: `{path, title, snippet, type, status, created, score,
markers}`), now **named, documented, and frozen as a contract**, plus **one additive field**
`origin`.

It is expressed as a `TypedDict` for the documented machine contract (the in-process producer
is the internal `RankedHit`; this is the serialized projection both `--json` and the importable
`recall()` (§5, spec `04` §3) return):

```python
from typing import Literal, TypedDict

Origin = Literal["lexical", "semantic", "both"]
"""Which retriever(s) surfaced a hit. ``both`` == returned by FTS5 AND semantic recall."""


class RecallResult(TypedDict):
    """One cited, ranked recall hit — the stable contract consumed by mcp-vault-server.

    This is the EXACT JSON object emitted per hit by ``recall --json`` and the element type
    of the importable ``recall()`` return (spec 04 §2). The first eight keys are the
    already-shipped fts5-recall projection (unchanged, byte-for-byte); ``origin`` is the
    one additive field this feature introduces. Consumers that ignore unknown keys are
    unaffected by the addition (REQ-RECALL-04).

    Keys:
        path: Repo-relative source-note path, e.g. "knowledge/notes/model-routing-policy.md".
            The citation target (Provenance, REQ-RECALL-03) — never absent.
        title: The note's H1, or None if the note has no H1.
        snippet: The displayed excerpt. Reused unchanged from FTS5 (the fts5 snippet() output);
            for a semantic-only hit with no lexical match, the leading body text (spec 04 §4).
        type: Frontmatter ``type`` (e.g. "concept"), or None.
        status: First ``status/*`` tag (e.g. "status/stable"), or None.
        created: Frontmatter ``created`` (YYYY-MM-DD), or None.
        score: The FUSED RRF score (spec 04 §2), descending sort key. NOTE: this is an RRF
            score (small positive, ~0.01–0.03 range at k=60), NOT a bm25/cosine value — its
            absolute magnitude is not comparable across queries, only its ordering is meaningful.
        markers: Zero or more raw ``MARKER_*`` strings ("stale" | "aged" | "conflict" |
            "possible-conflict"), unchanged from fts5-recall (REQ-RECALL-06).
        origin: NEW. Which retriever surfaced the hit — "lexical" | "semantic" | "both".
            Informational provenance for REQ-OBS-01 / mcp-vault-server; never affects ranking.
    """
    path: str
    title: str | None
    snippet: str
    type: str | None
    status: str | None
    created: str | None
    score: float
    markers: list[str]
    origin: Origin
```

> **Contract stability (SC-7).** The eight inherited keys MUST NOT be renamed, removed, or
> retyped — `mcp-vault-server` is specified against them. `origin` MAY be relied on as always
> present going forward. Any *future* additive key MUST likewise be optional-to-ignore. The
> internal `Hit`/`RankedHit` dataclasses (`fts5-recall` `00` §3) stay **internal** and may change.

## 3. Internal carrier types (origin + degradation)

These are **not** part of the public contract — they thread fusion provenance and the
degradation flag through the internal pipeline.

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class SemanticHit:
    """One semantic-recall candidate: a note path and its cosine similarity to the query.

    Produced by ``semantic.cosine_topk`` (§5) and the query-time embedding load (spec 03 §5).
    ``score`` is raw cosine in [-1, 1] (vectors are L2-normalized, so dot == cosine). It is
    used ONLY to rank the semantic list for RRF (spec 04 §2); it never reaches RecallResult
    (the public ``score`` is the fused RRF value). Lower-level than ``Hit`` — carries no
    snippet/metadata, which are joined back from ``manifest`` during fusion.
    """
    path: str               # repo-relative, == manifest.path / embeddings.path
    score: float            # cosine similarity in [-1.0, 1.0], descending


@dataclass(frozen=True)
class FusionResult:
    """The output of the RRF fusion pass (spec 04 §2) before post-fusion rank/conflict.

    Carries the merged candidate set plus the recall-time degradation fact so the footer
    (REQ-OBS-01, SC-8) and audit can report semantic-used vs. lexical-only WITHOUT smuggling
    a query-time condition onto ``IndexStats`` (which is an index-time counter; tech-spec §6).
    """
    hits: list["RankedHit"]         # merged candidate set, RRF-ordered, pre-demotion
    origins: dict[str, "Origin"]    # path -> "lexical" | "semantic" | "both"
    semantic_used: bool             # True iff the semantic list contributed (see below)
```

`semantic_used` semantics (drives REQ-DEGRADE-02 / REQ-OBS-01, SC-8):

| Condition at query time | `semantic_used` | Footer line |
|-------------------------|-----------------|-------------|
| `semantic` is `None` (lib absent / failed import) | `False` | "semantic recall unavailable — lexical-only results" |
| `semantic.is_available()` is `False` (model not loadable) | `False` | same as above |
| embeddings loaded and fusion ran | `True` | "semantic recall: on" (or no extra notice) |

> `semantic_used` is a **recall-time** `bool`, produced by the `recall()` pipeline AFTER fusion
> and emitted to stderr. It is **NOT** a field on `IndexStats` (tech-spec §6 — the integration
> report flagged this). It is threaded to the footer either as a new optional `_print_footer`
> parameter or an adjacent stderr line (spec `04` §5).

## 4. The `embeddings` table (SQL DDL — volatile detail, REQ-MAINT-01)

A new table **co-located in the existing single DB** `.cache/fts5/index.db` (REQ-IDX-02,
REQ-SEC-03) — one connection, one transaction story, one freshness story, consistent with
`manifest`/`notes_fts`. Authoritative DDL (engine specifics cite https://sqlite.org/fts5.html
and the numpy BLOB round-trip):

```sql
-- embeddings: one L2-normalized vector per indexed (non-secret, in-scope) note.
-- Derived cache ONLY (REQ-IDX-02): dropped+rebuilt on schema/model/dim mismatch.
CREATE TABLE IF NOT EXISTS embeddings(
  path     TEXT PRIMARY KEY,    -- repo-relative; FK-by-convention to manifest.path
  model_id TEXT NOT NULL,       -- "BAAI/bge-small-en-v1.5" — pin guard (REQ-MAINT-01)
  dim      INTEGER NOT NULL,    -- 384 — pin guard
  vector   BLOB NOT NULL        -- float32[dim], L2-normalized, numpy .tobytes() (§ below)
);
```

**Invariants (normative):**

- **1:1 note↔vector (tech-spec §3.4).** Exactly one row per embedded note, keyed by `path`.
  The same content-hash freshness mechanism that governs `manifest` governs this table — a
  changed note's row is overwritten; a vanished note's row is deleted (spec `03` §3).
- **Secret exclusion (REQ-SEC-02, defense-in-depth).** A row is written at the **same
  chokepoint** as `notes_fts` (mirroring `_index_one`): a note with `manifest.excluded = 1`
  (sensitivity `secret`) gets **no `embeddings` row**. The query-time load (spec `03` §5)
  **also** joins `manifest` with the same guard
  `m.excluded = 0 AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')` — excluded at
  write **and** filtered at read (SC-4).
- **Exempt-folder parity (REQ-IDX-04).** Rows exist for **exactly the same scope-walked set**
  as `notes_fts` — the embedding refresh receives the same `scope` as `_refresh_index`, so
  `knowledge/sources/` and `knowledge/maps/` are excluded by default and `--include-sources`
  widens both sets identically (spec `03` §3).
- **Pin guard (REQ-MAINT-01).** If any stored row's `model_id`/`dim` ≠ the pinned
  `MODEL_ID`/`EMBED_DIM` (§6), the table is treated as **stale and rebuilt** — swapping models
  can never silently mix vector spaces (spec `03` §5).

**BLOB encoding (the numpy round-trip — normative).** `EMBED_DTYPE`, `vector_to_blob`, and
`blob_to_vector` are **defined in `tools/semantic.py`** (§5), NOT in `memory.py` — they touch
numpy, and `memory.py` must stay stdlib-pure (§1.1, enforced by `ImportHygieneTest`). Every
caller in `memory.py` therefore reaches them **qualified** as `semantic.vector_to_blob` /
`semantic.blob_to_vector` / `semantic.EMBED_DTYPE`, **only inside the `semantic is not None`
guarded branch** (exactly like `semantic.MODEL_ID` / `semantic.EMBED_DIM`). In the lexical-only
lane (`semantic is None`) `memory.py` short-circuits before any vector read/write, so these names
are never needed there.

```python
# in tools/semantic.py (numpy is an allowed root there, §1.2)
import numpy as np

EMBED_DTYPE = np.float32            # storage dtype; matches fastembed output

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
```

> **`SCHEMA_VERSION` bump.** `SCHEMA_VERSION` (`fts5-recall` `00` §6, currently `1`) is bumped to
> `2` so the existing DROP+recreate path materializes the new `embeddings` table cleanly on
> upgrade (spec `03` §1). This is a **DB** version — see the eval-version decoupling in §6, which
> is the single most error-prone interaction in this feature.

## 5. `tools/semantic.py` public API (REQ-IDX-01, REQ-SEC-01)

The complete public surface `memory.py` consumes. Full bodies are specified in spec `02`;
these are the **binding signatures** every other doc references.

```python
from __future__ import annotations
from typing import TYPE_CHECKING
if TYPE_CHECKING:
    import numpy as np

MODEL_ID: str = "BAAI/bge-small-en-v1.5"   # pinned model (§6); also stored in embeddings.model_id
EMBED_DIM: int = 384                        # pinned dim (§6); also stored in embeddings.dim
EMBED_DTYPE = np.float32                     # storage dtype (§4 BLOB round-trip)

# BLOB round-trip + matrix assembly helpers (§4) also live here — memory.py reaches them as
# semantic.* inside the semantic-available branch (keeps memory.py numpy-free, §1.1):
#   vector_to_blob(vec: np.ndarray) -> bytes
#   blob_to_vector(blob: bytes) -> np.ndarray
#   matrix_from_blobs(blobs: list[bytes]) -> tuple[np.ndarray, list[int]]   # spec 02 §8.1, 03 §5


def is_available() -> bool:
    """Return True iff semantic recall can run: fastembed + numpy import AND the pinned model
    loads from the local cache with ``local_files_only=True`` (no network).

    This is the degradation gate (REQ-DEGRADE-01): a False result means the recall path uses
    lexical-only FTS5 results and emits the REQ-DEGRADE-02 notice. MUST NOT raise — any internal
    failure (missing lib, missing model, load error) is caught and returned as False (SC-3).
    MUST make no network call (REQ-SEC-01).
    """


def embed_texts(texts: list[str]) -> "np.ndarray":
    """Embed a batch of note texts. Returns an (N, EMBED_DIM) float32, L2-normalized array.

    Used by the index-refresh path (spec 03 §3) to (re-)embed changed notes. Order of rows
    matches ``texts``. Runs entirely on-host (REQ-SEC-01).

    Raises:
        SemanticUnavailableError: If the model/runtime is not available (the caller in the
            refresh path treats this as "skip embedding this batch", degrading per REQ-DEGRADE-01).
    """


def embed_query(text: str) -> "np.ndarray":
    """Embed a single query string. Returns a (EMBED_DIM,) float32, L2-normalized vector.

    Used at query time (spec 04 §2) before the cosine scan. On-host only (REQ-SEC-01).

    Raises:
        SemanticUnavailableError: If the model/runtime is not available (caller degrades).
    """


def cosine_topk(
    query_vec: "np.ndarray",
    matrix: "np.ndarray",
    paths: list[str],
    k: int,
) -> list["SemanticHit"]:
    """Exact brute-force cosine top-k over an in-memory matrix (REQ-SCALE-01, REQ-PERF-01).

    Because every row of ``matrix`` and ``query_vec`` is L2-normalized, cosine reduces to a
    single ``matrix @ query_vec`` dot product. Returns the top ``k`` ``SemanticHit`` (§3) by
    descending score; ``paths[i]`` labels ``matrix[i]``. ``len(paths) == matrix.shape[0]`` is
    a precondition. If the matrix is empty, returns ``[]``.
    """
```

> The query-time matrix is assembled by `memory.py` from the secret-filtered `embeddings`⋈`manifest`
> join (spec `03` §5) and passed in — `semantic.py` never touches SQLite. This keeps `semantic.py`
> a pure embedding/vector module and the DB story entirely in `memory.py`.

## 6. Constants (volatility marked — REQ-MAINT-01, C-7)

Added to `memory.py` (the lexical-side pins / version constants) and `semantic.py` (the
model pins, §5). **All embedding/runtime choices are VOLATILE (C-7) — a mid-2026 snapshot.**

```python
# --- in tools/memory.py ---

SCHEMA_VERSION = 2                  # WAS 1; bumped for the embeddings table (§4). VOLATILE.
                                    # DB schema version ONLY — gates the DROP+recreate rebuild.

EVAL_SCHEMA_VERSION = 1             # NEW, decoupled from SCHEMA_VERSION (§ decoupling below).
                                    # The recall_eval.json dataset-shape version. STABLE at 1 —
                                    # adding the `semantic` criterion block does NOT bump it.

RRF_K = 60                          # Reciprocal Rank Fusion constant (spec 04 §2). VOLATILE —
                                    # tuned ONLY if the REQ-EVAL-02 gate demands it (OQ-B).

# The recall-eval criteria — AMENDED: the seventh-plus-one. STABLE (names fixed once shipped).
# fts5-recall shipped exactly seven; semantic-recall ADDS "semantic" as the eighth, an
# independently-scored set (REQ-EVAL-01/02; spec 05 §2). The closed-set guard in
# _validate_eval_dataset compares against THIS tuple.
EVAL_CRITERIA: tuple[str, ...] = (
    "usefulness", "precision", "provenance", "freshness",
    "conflict", "retention", "negative-memory",
    "semantic",                     # NEW (REQ-EVAL-01): paraphrase/meaning-not-wording queries
)

# --- in tools/semantic.py ---

MODEL_ID: str = "BAAI/bge-small-en-v1.5"   # pinned local model, 384-dim, ~67 MB ONNX. VOLATILE (C-7).
EMBED_DIM: int = 384                        # the model's output dimension. VOLATILE (C-7).
EMBED_MAX_TOKENS: int = 512                 # whole-note truncation window (tech-spec §3.4, OQ-C).
                                            # VOLATILE — confirmed against the model at impl time.
RRF_SEMANTIC_TOPK: int = 50                 # how many semantic candidates feed RRF (spec 04 §2).
                                            # VOLATILE — large enough to cover the fused top page.
```

> The model cache + vector store both live under the existing gitignored `.cache/fts5/`
> (`fts5-recall` `00` §5: `_cache_dir()` == `<repo>/.cache/fts5/`): the ONNX model under
> `.cache/fts5/models/`, the vectors in `.cache/fts5/index.db`. Nothing new is added to
> `.gitignore` — `/.cache/` is already ignored (REQ-SEC-03, SC-4). See spec `01` §3, `02` §2.

### The DB-version vs. eval-version decoupling (REQ-EVAL gate — DO NOT SKIP)

This is the single most error-prone edit in the feature (researcher-flagged conflict #4,
tech-spec §4.1). The shipped `_validate_eval_dataset` does:

```python
if dataset.get("schema_version") != SCHEMA_VERSION:        # <-- the bug-to-be
    raise EvalDatasetError(...)
```

Bumping `SCHEMA_VERSION` 1→2 for the embeddings table would, **unfixed**, reject the existing
`recall_eval.json` (whose `schema_version` is `1`) and break the REQ-EVAL-02 gate. **Required
edit:** introduce `EVAL_SCHEMA_VERSION = 1` and have `_validate_eval_dataset` compare against
**it**:

```python
if dataset.get("schema_version") != EVAL_SCHEMA_VERSION:   # decoupled (spec 05 §3)
    raise EvalDatasetError(
        f"unsupported eval dataset schema_version {dataset.get('schema_version')!r} "
        f"(expected {EVAL_SCHEMA_VERSION})"
    )
```

`recall_eval.json`'s `schema_version` **stays `1`**. The two versions now move independently:
the DB schema can churn without touching the eval dataset contract (spec `05` §3 is the
canonical owner of this edit).

## 7. Error Model (extends `fts5-recall` `00` §7)

Reuses the established taxonomy (`0` success, `1` domain error, `2` argparse usage) and the
existing `IndexError_`/`IndexUnavailableError`/`EvalDatasetError`. semantic-recall adds **one**
exception, raised **only inside the embedding seam** and **never** allowed to reach the user —
it is always caught and converted to degradation (REQ-DEGRADE-01, SC-3):

```python
# in tools/semantic.py
class SemanticUnavailableError(Exception):
    """Raised by embed_texts/embed_query when the model/runtime cannot serve embeddings.

    This is an INTERNAL degradation signal, never a user-facing error. The memory.py refresh
    and recall paths catch it and fall back to lexical-only results plus the REQ-DEGRADE-02
    notice (spec 04 §4). It MUST NOT map to a non-zero exit code — recall returning lexical-only
    hits is a SUCCESS (exit 0), not a failure (tech-spec §7, SC-3).
    """
```

**Exit-code table (unchanged from `fts5-recall` `00` §7 — semantic adds no new exit path):**

| Exit | Meaning | Sources |
|------|---------|---------|
| 0 | success / recall ran (incl. **degraded-to-lexical**) / eval passed | `recall`, `index`, `eval` (8/8) |
| 1 | domain error | `eval` gate fail (<8/8), `index`/recall index-open failure, `EvalDatasetError` |
| 2 | usage error | argparse (unchanged) |

> **Note the `eval` gate is now `8/8`** (the eighth being `semantic`), not `7/7` — every
> closed-set / "exactly seven" message and docstring is updated to the amended set (spec `05` §3).

**Per-note resilience (unchanged pattern, extended to embeddings):** a per-note embed failure
during refresh is **warned-and-skipped** (that note simply has no vector; it is still lexically
recallable), never aborting the build — mirroring the existing per-note FTS5 skip (spec `03` §6).

## 8. Dependencies

- **Implemented first:** none (this is the foundation doc).
- **Consumed by:** `01-architecture-layout.md` (paths/exports/deps), `02`–`06` (all
  types/constants/DDL/contracts).
- **Binds to existing `fts5-recall` / `memory.py`:** `Hit`, `RankedHit`, `RecallQuery`,
  `IndexStats`, `IndexRow`, `MARKER_*`, `SCHEMA_VERSION`, `EVAL_CRITERIA`, `INDEX_SCOPE_*`,
  `_cache_dir`/`_index_path`, `_refresh_index`, `_indexable_notes`, `_index_one`, `_file_sha256`,
  `_fts_search`, `_rank_hits`, `_detect_conflicts`, `_audit`, `_print_footer`,
  `_validate_eval_dataset`, `cmd_recall` (see `06` Integration Points and spec `04` §3).

## 9. Verification

- [ ] `import semantic` failure (lib absent) leaves `semantic is None`; recall still returns cited lexical hits (exit 0).
- [ ] `RecallResult` `--json` element has exactly the nine documented keys; the eight inherited keys are byte-for-byte identical to fts5-recall's projection (no rename/retype).
- [ ] `origin` is one of `"lexical" | "semantic" | "both"` on every hit.
- [ ] `embeddings` table is created on a fresh DB after the `SCHEMA_VERSION` 1→2 bump; a secret-tier note produces **no** `embeddings` row.
- [ ] `vector_to_blob`/`blob_to_vector` round-trip a normalized float32 vector exactly; a wrong-length blob raises `ValueError`.
- [ ] `EVAL_SCHEMA_VERSION` is decoupled from `SCHEMA_VERSION`: `recall_eval.json` (schema_version 1) validates after the DB bump to 2.
- [ ] `EVAL_CRITERIA` has eight keys ending in `"semantic"`; `SemanticUnavailableError` never produces a non-zero exit.
- [ ] All new constants importable; `MODEL_ID`/`EMBED_DIM` match the `embeddings` pin-guard values.
