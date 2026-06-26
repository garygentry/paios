# semantic-recall — Technical Specification

> Epic member of **paios-daily-driver**. Builds on the shipped `fts5-recall` feature and
> the single-file `tools/memory.py` glue. Satisfies the PRD at
> `specs/paios-daily-driver/semantic-recall/PRD.md` and the `recall` / `RecallResult`
> charter contracts in `epic-manifest.json`. Every decision below traces to a PRD
> requirement; the PRD answers WHAT, this answers HOW.

## 1. Overview

semantic-recall adds **local, on-host embedding recall** over the `knowledge/` vault and
**fuses** it with the existing FTS5 lexical recall into one cited, ranked list. The
implementation is additive to `tools/memory.py` and isolates all third-party code in a new
`tools/semantic.py` module, so the lexical path stays stdlib-pure and the embedding
dependency is the natural seam for the REQ-DEGRADE-01 lexical-only fallback.

Key architectural decisions (all confirmed in the tech interview):

| Area | Decision | Trace |
|------|----------|-------|
| Embedding runtime | **fastembed** (ONNX Runtime, no PyTorch) | C-LOCAL, REQ-SEC-01 |
| Pinned model | **BAAI/bge-small-en-v1.5**, 384-dim, ~67 MB, offline | REQ-MAINT-01, C-7 |
| Vector store | **numpy brute-force exact cosine** (no ANN) | REQ-SCALE-01, REQ-PERF-01 |
| Vector storage | **BLOB column in `.cache/fts5/index.db`** (new table) | REQ-IDX-02, REQ-SEC-03 |
| Fusion | **Reciprocal Rank Fusion (RRF, k=60)** | REQ-RECALL-02/06, OQ-2 |
| Granularity | **Whole-note** (title + body, truncated) | OQ-3 |
| Module layout | **New `tools/semantic.py`**, imported via `try/except` | REQ-DEGRADE-01 |
| Public contract | **Stabilize the 8-key `--json` shape as `RecallResult`** | charter, REQ-RECALL-04 |
| Build trigger | **Extend `index`; recall auto-refreshes incrementally** | REQ-IDX-03/05 |
| Embed scope | **Same scope-walked set as FTS5** (default excludes `sources/`+`maps/`) | REQ-IDX-04 |

Nothing in `knowledge/` changes — this is the **read path only** (PRD §6). The vector store
is a derived, gitignored, fully rebuildable cache; deleting it loses nothing (SC-6).

## 2. Module Structure

Single-project Python layout (`tools/`), no packages. Two new files, additive edits to three.

```
tools/
  memory.py        # EDIT: import semantic via try/except; embeddings table in schema;
                   #       embedding refresh in _refresh_index; RRF fusion in recall path;
                   #       footer/audit extended; SCHEMA_VERSION bump; RecallResult documented;
                   #       add 'semantic' key to EVAL_CRITERIA (+ "exactly seven" message/docstring
                   #       updates); add EVAL_SCHEMA_VERSION constant, decouple from SCHEMA_VERSION
  semantic.py      # NEW: all fastembed + numpy code. The ONLY place third-party imports live.
  test_memory.py   # unchanged
  test_recall.py   # EDIT: ImportHygieneTest — ADD semantic.py to the scanned set with allowed
                   #       roots {fastembed, numpy, memory} (positive constraint, not an exemption)
  test_semantic.py # NEW: embedding-path, fusion, degradation, no-egress tests
  recall_eval.json # EDIT: add a new 'semantic' criterion block (must match the amended EVAL_CRITERIA)
```

### 2.1 Public API surface

- **`tools/memory.py`** — CLI unchanged in shape (`recall`, `index`, `eval`, `verify`).
  The `RecallResult` contract is the existing 8-key `--json` object (§5), now named and
  documented, plus one optional field `origin`.
- **`tools/semantic.py`** — public functions consumed by `memory.py` only:
  - `is_available() -> bool` — true iff fastembed + numpy import and the pinned model is
    loadable from cache. Drives degradation.
  - `embed_texts(texts: list[str]) -> "np.ndarray"` — (N, 384) float32, L2-normalized.
  - `embed_query(text: str) -> "np.ndarray"` — (384,) float32, L2-normalized.
  - `cosine_topk(query_vec, matrix, paths, k) -> list[tuple[str, float]]` — exact cosine,
    descending, top-k `(path, score)`.
  - `MODEL_ID = "BAAI/bge-small-en-v1.5"`, `EMBED_DIM = 384` — pinned constants.

> **Verification note:** the researcher confirmed the public callable today is `cmd_recall`
> (memory.py:766), not a standalone `recall()`. To satisfy the charter `recall` contract for
> `mcp-vault-server`, this feature factors the query pipeline into an importable
> `recall(query, *, filters, scope, json) -> list[RecallResult]` that `cmd_recall` calls.
> This is a refactor of existing logic, not new behavior.

## 3. Technical Decisions

### 3.1 Embedding runtime: fastembed / ONNX (REQ-SEC-01, C-LOCAL, REQ-MAINT-01)

`fastembed.TextEmbedding(model_name="BAAI/bge-small-en-v1.5", cache_dir=<.cache/fts5/models>,
local_files_only=True)`. ONNX Runtime backend — **no PyTorch**, ~67 MB model. The model is
pre-fetched once into the cache (offline-install step, §9); at index- and query-time
`local_files_only=True` guarantees **no network egress** (REQ-SEC-01, SC-4), enforced by the
existing `test_no_socket_*` monkeypatch pattern extended to the embedding path.

**Alternatives considered:** sentence-transformers (multi-GB torch dep — rejected as overkill
at REQ-SCALE-01); bare ONNX Runtime hand-rolled (most code to own — rejected for v1).

### 3.2 Vector store: numpy brute-force exact cosine (REQ-SCALE-01, REQ-PERF-01)

At hundreds–low-thousands of notes × 384 dims, an exact cosine scan over an in-memory matrix
is sub-5ms and needs **no ANN index** to build, tune, or let go stale. Vectors are
L2-normalized at write time, so cosine reduces to a single `matrix @ query` dot product.

**Alternatives considered:** sqlite-vec (adds a native loadable extension — deferred, not
needed at this scale); usearch/faiss/hnswlib (built for >>100k vectors — overkill, consistent
with the PRD's deferred-ANN/reranker posture, §6).

### 3.3 Fusion: Reciprocal Rank Fusion (REQ-RECALL-02/06, OQ-2)

```
rrf_score(note) = Σ_lists 1 / (k + rank_in_list(note)),  k = 60
```
over the FTS5 ranked list and the semantic ranked list. RRF is **scale-invariant** — it never
compares bm25 against cosine directly — which is exactly what keeps the Phase-1 quality
behaviors intact. **The existing `_rank_hits` demotions and `_detect_conflicts` marker pass
run AFTER fusion, on the merged candidate set**, so Freshness (current > superseded), Conflict
(both-flagged, never merged), and Retention (aged/archived demoted/marked) are preserved
unchanged (REQ-RECALL-06, SC-2). `k` is a module constant, tuned only if the eval gate
(§8) demands it.

**Alternatives considered:** weighted score blend `α·sem + (1-α)·lex` — rejected for v1 as
distribution-sensitive and harder to keep Phase-1-stable (OQ-2).

### 3.4 Granularity: whole-note (OQ-3)

One vector per note from `title + "\n" + body`, truncated to the model's token window
(~512). Matches the vault's atomic concept/question/capture note design, keeps a **1:1
note↔vector** mapping so the existing content-hash freshness manifest applies unchanged, and
keeps snippet attribution trivial (the FTS5 snippet is still the displayed excerpt).

**Alternatives considered:** passage chunking — deferred (many-to-one freshness bookkeeping,
chunk-boundary + attribution complexity the atomic-note vault doesn't need; PRD §6).

### 3.5 Module isolation + degradation seam (REQ-DEGRADE-01/02)

`memory.py` does `try: from . import semantic / except ImportError: semantic = None` (flat
module import in practice). A missing `fastembed`/`numpy`, or a model that won't load
(`semantic.is_available()` false), means the recall path **silently uses lexical-only FTS5
results** and emits a transparency notice (REQ-DEGRADE-02). The import boundary IS the
degradation boundary — no special-casing scattered through the query code.

`ImportHygieneTest` (test_recall.py) today AST-walks **only** `("memory.py", "test_recall.py")`
against a stdlib-only allowed set — `semantic.py` is **not scanned at all**. The amendment is
therefore **additive, not a subtractive exemption**: `semantic.py` is **added to the scanned
file set** with its own per-file allowed set `stdlib | {"fastembed", "numpy", "memory"}`, so its
third-party imports are **positively constrained** to the two pinned deps (a stray
`import requests` in `semantic.py` fails the suite), while `memory.py` keeps the strict
stdlib-only set. This preserves the stdlib guarantee where it matters, extends the no-egress
floor (REQ-SEC-01) to the new module, and documents the pinned deps in the test itself.

### 3.6 Build trigger + freshness coupling (REQ-IDX-03/05, REQ-PERF-01/02)

The existing `index` subcommand is extended to build embeddings alongside FTS5 (one command,
REQ-IDX-05). `recall` auto-refreshes embeddings **incrementally before serving**, re-embedding
**only notes whose content-hash changed** — reusing the same `manifest` staleness mechanism
(`_file_sha256`, mtime/size fast-path) the FTS5 index already uses (REQ-IDX-03). Warm
steady-state (nothing edited) does **zero** embedding work → meets the ~1s budget
(REQ-PERF-01, SC-5). A first build or bulk edit pays the minutes-scale cost (REQ-PERF-02); if
embedding cannot complete or the model is unavailable, recall degrades to lexical with a
notice rather than blocking (REQ-DEGRADE-01).

**Exempt-folder parity (REQ-IDX-04).** Embeddings are written for **exactly the same
scope-walked note set** as `notes_fts`: the embedding refresh receives the same `scope`
`_refresh_index` is called with, so the default scope (`INDEX_SCOPE_DEFAULT`) excludes
`knowledge/sources/` and `knowledge/maps/`, and `index --include-sources` widens **both** the
FTS5 and embedding sets identically. The embeddings write is gated by the same two exclusions
as `notes_fts` — exempt-folder (via scope) **and** secret (`excluded=1`, §4.1) — so a note
absent from the lexical index is never embedded.

**Alternatives considered:** explicit-build-only (recall never re-embeds) — rejected because
it weakens the REQ-IDX-03 "never manually rebuild" promise by letting the index silently lag
the files.

## 4. Data Model

### 4.1 New `embeddings` table (in `.cache/fts5/index.db`) (REQ-IDX-02, REQ-SEC-03)

```sql
CREATE TABLE IF NOT EXISTS embeddings (
  path     TEXT PRIMARY KEY,   -- repo-relative note path; FK-by-convention to manifest.path
  model_id TEXT NOT NULL,      -- "BAAI/bge-small-en-v1.5" — pin guard
  dim      INTEGER NOT NULL,   -- 384 — pin guard
  vector   BLOB NOT NULL       -- float32[dim], L2-normalized, numpy .tobytes()
);
```

- Co-located in the **single** SQLite DB → one transaction story, one freshness story,
  consistent with `manifest`. Loaded into a numpy matrix at query time.
- **Secret exclusion (REQ-SEC-02):** rows are written at the **same chokepoint** as
  `notes_fts` — a note with `excluded=1` (sensitivity `secret`) gets **no `embeddings` row**,
  and the query-time load joins against `manifest` with the same
  `excluded = 0 AND (sensitivity IS NULL OR sensitivity != 'secret')` guard
  (defense-in-depth: excluded at write **and** filtered at read).
- **`SCHEMA_VERSION` bump** (`SCHEMA_VERSION`, currently 1) triggers the existing DROP+recreate
  path so the new table appears cleanly on upgrade. **The eval dataset `schema_version`
  (recall_eval.json / `_validate_eval_dataset`) MUST be decoupled** from the DB `SCHEMA_VERSION`:
  `_validate_eval_dataset` currently compares `dataset.get("schema_version") != SCHEMA_VERSION`,
  so bumping the DB version to add the embeddings table would, unfixed, reject the existing
  `recall_eval.json` (schema_version: 1) and break the REQ-EVAL gate. **Required `memory.py`
  edit:** introduce a separate `EVAL_SCHEMA_VERSION` constant and have `_validate_eval_dataset`
  compare against *it* instead. `recall_eval.json`'s `schema_version` value stays `1` unless the
  eval-dataset shape itself changes incompatibly (adding the `semantic` criterion block does not
  require a bump). (Researcher-flagged conflict #4.)
- **Model/dim pin guard (REQ-MAINT-01):** if stored `model_id`/`dim` ≠ the pinned constants,
  the embedding table is treated as stale and rebuilt — swapping models can never silently
  mix vector spaces.

### 4.2 `RecallResult` (the stabilized contract) — see §5.

## 5. API Design

### 5.1 `RecallResult` — the charter contract (REQ-RECALL-04, SC-7)

The already-shipped 8-key `--json` object **is** `RecallResult`, now named and documented as
the stable downstream contract, with **one additive field**:

```json
{
  "path": "knowledge/notes/model-routing-policy.md",
  "title": "Model Routing policy",
  "snippet": "«…» excerpt",
  "type": "concept",
  "status": "status/stable",
  "created": "2026-05-20",
  "score": 0.0312,                       // fused RRF score (descending)
  "markers": ["stale"],                  // existing MARKER_* set, unchanged
  "origin": "both"                       // NEW: "lexical" | "semantic" | "both"
}
```

`origin` is informational (which retriever surfaced the hit), supporting REQ-OBS-01 and giving
`mcp-vault-server` provenance without exposing internals. Existing consumers that ignore
unknown keys are unaffected; `RankedHit`/`Hit` remain **internal** types.

### 5.2 CLI (unchanged surface, REQ-RECALL-05 parity)

- `recall <query> [--tag --type --status --json --include-sources --include-aged]` — semantic
  is **on by default** (REQ-RECALL-02), no opt-in flag. All filters and both output modes work
  at **parity** over fused results (REQ-RECALL-05).
- `index [--rebuild --status --include-sources]` — now also builds/refreshes embeddings.

### 5.3 Importable `recall()` (for `mcp-vault-server`)

`recall(query, *, tag=None, type=None, status=None, scope=..., include_aged=False) ->
list[RecallResult]` — the factored pipeline `cmd_recall` calls; the charter `recall` function.

## 6. Integration Points

**Consumed from `tools/memory.py` (verified signatures, researcher report):**

| Symbol | Loc | Use |
|--------|-----|-----|
| `_refresh_index(conn, scope)` | :1294 | hook incremental embedding refresh into the same staleness loop |
| `_file_sha256(path)` | :1051 | reuse content-hash for embedding staleness |
| `_indexable_notes(scope)` | `_indexable_notes` | same scope-walked note set to embed (default scope excludes `sources/`+`maps/`; see REQ-IDX-04, §3.6) |
| `_index_one(conn, row, body)` | `_index_one` | mirror its secret-exclusion chokepoint for the embeddings write |
| `_fts_search` / `_rank_hits` | `_fts_search` / `_rank_hits` | one input list to RRF + post-fusion demotions |
| `_detect_conflicts(...)` | `_detect_conflicts` | conflict marker pass on merged set |
| `_cache_dir()` / `_index_path()` | `_cache_dir` / `_index_path` | DB + model cache location (`.cache/fts5/`) |
| `_audit(op, query, hits, scope)` | `_audit` | extend op coverage (semantic recall + embed rebuild) |
| `_print_footer(...)` | `_print_footer` | render the footer; the semantic-used/degraded flag is a **recall-time** fact `IndexStats` doesn't carry — thread it separately (see below) |
| `_validate_eval_dataset(...)` | `_validate_eval_dataset` | **decouple** eval `schema_version` from DB `SCHEMA_VERSION`: introduce a separate `EVAL_SCHEMA_VERSION` constant and compare against it (see §4.1) |
| `SCHEMA_VERSION` | `SCHEMA_VERSION` (=1) | bump → triggers clean rebuild incl. new table |
| `EVAL_CRITERIA` | `EVAL_CRITERIA` | **add** the new `semantic` criterion key (closed-set guard; see §8) |
| `Hit` / `RankedHit` | `Hit` / `RankedHit` | internal; carry `origin` through fusion |

> Line numbers are intentionally omitted as `Loc` here — they drift (C-7 volatile-detail
> posture); cite by symbol name. **Degradation footer (REQ-OBS-01/REQ-DEGRADE-02, SC-8):**
> "semantic recall used vs. degraded to lexical-only" is a query-time condition (was
> `semantic.is_available()` true, did fusion run), not an index counter. Thread it as a
> recall-time `semantic_used: bool | None` produced by the `recall()` pipeline after fusion and
> emitted to stderr (either via a new optional `_print_footer` parameter or a distinct adjacent
> stderr line) — **not** as a field on `IndexStats`.

**Provided to:** `mcp-vault-server` — `recall()` + `RecallResult` (§5). No code imports it yet.

**Conflicts to manage (researcher-flagged):** `ImportHygieneTest` scope (#1, §3.5);
`SCHEMA_VERSION` bump (#2, §4.1); DB-vs-eval version decoupling (#4, §4.1); `.cache/fts5/`
cohabitation (#3 — resolved: same DB + a `models/` subdir for the ONNX file).

## 7. Error Handling

Follows the existing layered, warn-and-skip posture:

- **Embedding lib/model absent or load failure** → `semantic.is_available()` false →
  lexical-only recall + REQ-DEGRADE-02 footer notice. Never raises to the user (SC-3).
- **Per-note embed failure during refresh** → warn to stderr, skip that note (it simply has no
  semantic vector; still lexically recallable), never abort the build — mirrors the existing
  per-note FTS5 skip.
- **Model/dim pin mismatch** → embeddings table rebuilt (§4.1), not an error.
- **DB corruption** → existing single auto-rebuild via `_open_index_or_rebuild()`.
- CLI boundary maps domain exceptions to exit 1; argparse to exit 2 — unchanged.

## 8. Testing Approach

`unittest`, `PAIOS_REPO_ROOT`-isolated fixtures, runner
`python3 -m unittest discover -s tools -p 'test_*.py'`.

**New `tools/test_semantic.py`:**
- Embedding path: `is_available()`, deterministic vector shape/dim/normalization,
  `cosine_topk` ordering.
- **Fusion (RRF):** a paraphrase query where the expected note shares **no** query terms is
  retrieved (SC-1) and outranks an unrelated lexical match; Phase-1 freshness/conflict/
  retention markers survive fusion (REQ-RECALL-06).
- **Degradation (SC-3):** simulate `semantic=None` / unavailable model → recall returns cited
  lexical hits + the degraded footer; exit 0.
- **No egress (SC-4):** extend the `socket.socket`/`create_connection` monkeypatch to the
  embedding path — index + recall make **no** network call (`local_files_only=True`).
- **Secret floor (SC-4):** a `sensitivity: secret` note gets **no** `embeddings` row and is
  absent from semantic results even if a vector is hand-inserted (defense-in-depth).
- **Rebuild (SC-6):** delete the embeddings table / DB, rebuild from files, identical results.
- **Pin guard:** stored `model_id`/`dim` mismatch forces rebuild.

**Edited `tools/test_recall.py`:** `ImportHygieneTest` keeps `memory.py` stdlib-pure **and adds
`semantic.py` to its scanned file set** with a per-file allowed set `stdlib | {fastembed, numpy,
memory}` — positively constraining `semantic.py`'s imports to the two pinned deps (a stray
non-allowed import fails the suite), so the test documents the pinned deps in itself and extends
the no-egress floor to the new module. Existing Phase-1 suites must stay green (no-regression,
SC-2).

**Eval gate (REQ-EVAL-01/02, the REQ-MEM-05 gate):** the semantic eval set is a **new,
distinct `semantic` criterion** (decided in tech review), not cases folded into existing
criteria — matching REQ-EVAL-02's "meet-or-beat on the new semantic set" framing, where the
semantic set is independently scored and gated. Because `_validate_eval_dataset` enforces a
**closed set** (`set(criteria) == set(EVAL_CRITERIA)`, currently exactly seven keys), this
requires a coordinated edit:

- **`memory.py`:** add `"semantic"` to the `EVAL_CRITERIA` tuple, and update the "exactly
  seven"/closed-set wording in the validation error messages and the `CriterionResult` comment
  so they reference the amended set.
- **`recall_eval.json`:** add a `semantic` block under `criteria` with `expected` queries
  (paraphrase/semantic — expected notes share meaning not wording) and `failure` cases, so the
  dataset's criteria keys still equal `EVAL_CRITERIA`.

Any net-new seed notes are real, conformant, and pass `memory.py verify` + CI SC-3
(REQ-EVAL-03). Ship gate: **(a)** no regression on the Phase-1 seven-criteria set **and**
**(b)** the new `semantic` criterion meets-or-beats the baseline (REQ-EVAL-02, SC-2).

## 9. Dependencies

**New (isolated in `semantic.py`, pinned — REQ-MAINT-01, C-7):**
- `fastembed` (ONNX Runtime backend; pulls `onnxruntime`, `numpy`, `tokenizers`). Pin exact
  versions in an offline-installable manifest (e.g. `tools/requirements-semantic.txt`).
- Model **`BAAI/bge-small-en-v1.5`** (384-dim, ~67 MB) pre-fetched into
  `.cache/fts5/models/` once, then loaded `local_files_only=True`.

**Offline-install step (documented, derived/rebuildable):** a one-time
`pip install -r tools/requirements-semantic.txt` + a model pre-fetch command. Both the model
cache and the vector store live under gitignored `.cache/` and are never committed
(REQ-SEC-03, SC-4).

**Unchanged:** `memory.py` stays stdlib-only; Python 3.10–3.12.

## 10. Open Technical Questions

- **OQ-A (eval-set size, was PRD OQ-4):** exact count of new paraphrase queries + seed notes
  is fixed when the eval set is authored (forge-3/4), subject only to the REQ-EVAL-02 gate.
- **OQ-B (RRF `k` / any score floor):** `k=60` is the documented default; whether a minimum
  cosine threshold is needed to suppress weak semantic noise is decided empirically against the
  eval gate during implementation.
- **OQ-C (token truncation budget):** the exact whole-note truncation length (~512 tokens) is
  confirmed against the pinned model's context window at implementation time.
- **OQ-D (REQ-PERF-02 build budget):** the precise "small number of minutes" bound for a
  low-thousands-note build is measured and recorded on the operator's Linux host; a bound
  exists, the number is pinned during implementation.
