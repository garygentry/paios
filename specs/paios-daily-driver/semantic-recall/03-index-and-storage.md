# 03 — Index & Storage (semantic-recall)

> Feature: `semantic-recall` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> The `embeddings` table lifecycle: where it is created, how its rows are kept fresh by
> the **same** content-hash staleness loop FTS5 uses, the secret-exclusion chokepoint that
> mirrors `_index_one`, the model/dim pin guard, and the query-time matrix assembly consumed
> by the RRF fusion in spec `04`. Binds to all types/constants/DDL in `00-core-definitions.md`
> and the layout in `01-architecture-layout.md`; it does **not** redefine them.
>
> This document covers the **index/storage** half of the embedding path. The `semantic.py`
> embedding/vector internals are spec `02`; the query-time fusion that consumes the matrix
> assembled here is spec `04`.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-IDX-01 | Vector/embedding index over the vault | 2 (schema create), 3 (refresh writes rows) |
| REQ-IDX-02 | Derived, rebuildable cache (files win) | 2 (DROP+recreate on bump), 6 (`--rebuild`) |
| REQ-IDX-03 | Auto-detect staleness, refresh before serving | 3 (`_refresh_embeddings` driven off the same staleness loop) |
| REQ-IDX-04 | Exempt-folder parity (`sources/`+`maps/`) | 3 (same `scope`), 6 (`--include-sources` widens both) |
| REQ-IDX-05 | One-command build (extend `index`) | 6 (`cmd_index` extension) |
| REQ-SEC-02 / SC-4 | Secret never embedded (defense-in-depth) | 3 (write chokepoint), 5 (query-time guard) |
| REQ-SEC-03 / SC-6 | Vector store on-host, gitignored, rebuildable | 2 (co-located in `index.db`), 6 (`--rebuild` drops embeddings) |
| REQ-MAINT-01 / C-7 | Pinned model/dim; pin guard rebuild | 4 (pin guard on load) |
| REQ-PERF-02 | Build of a low-thousands vault within minutes; never blocks lexical | 3 (batching), 5 (degrade-skip) |
| REQ-PERF-01 | Warm steady-state ~1s (zero embed work when nothing changed) | 3 (stat fast-path reuse) |
| REQ-DEGRADE-01 | Lexical index builds even when semantic absent | 3 (build-path degradation), 5 (empty matrix) |

## 1. Dependencies & position

- **Implemented first:** `00-core-definitions.md` (the `embeddings` DDL §4, `vector_to_blob`/
  `blob_to_vector`, `MODEL_ID`/`EMBED_DIM`/`EMBED_MAX_TOKENS`/`RRF_SEMANTIC_TOPK`,
  `SemanticUnavailableError`, `SemanticHit`, `SCHEMA_VERSION = 2`), `01-architecture-layout.md`
  (`_models_dir()`, the `memory.py` edit map, the `.cache/fts5/` cohabitation).
- **Binds to existing `memory.py` / `fts5-recall`** symbols (verified in
  `/home/gary/workspace/paios/tools/memory.py`, cited by symbol — line numbers drift, C-7):
  `_refresh_index`, `_indexable_notes`, `_index_one`, `_build_index_row`, `_file_sha256`,
  `_create_schema`, `_drop_schema`, `_open_index`, `_rebuild_index`, `_meta_get`/`_meta_set`,
  `_cache_dir`/`_index_path`, `cmd_index`, `SCHEMA_VERSION`, `SCHEMA_DDL`.
- **Consumes `semantic.py`** (spec `02`): `is_available()`, `embed_texts()`, the constants in
  `00` §5/§6 — through the `semantic` guarded-import seam (`00` §1.1).
- **Consumed by:** spec `04` — `_load_embedding_matrix` (§5) returns the `(matrix, paths)`
  pair `04` §2 feeds to `semantic.cosine_topk`.

## 2. Schema creation — where `embeddings` is materialized (REQ-IDX-01/02)

The `embeddings` DDL is **defined in `00` §4** (do not redefine it). This section specifies
**where** it is created and how the version bump materializes it on existing stores.

### 2.1 Append the DDL to the existing create path

The DDL is appended to the existing `SCHEMA_DDL` string so the single `_create_schema(conn)`
call (verified `memory.py:_create_schema` → `conn.executescript(SCHEMA_DDL)`) materializes
`meta`, `manifest`, `notes_fts`, **and** `embeddings` in one idempotent `IF NOT EXISTS`
script — exactly alongside `notes_fts`/`manifest`. No new create function is introduced.

```python
# tools/memory.py — SCHEMA_DDL gains the 00 §4 statement (appended verbatim):
SCHEMA_DDL = (
    _EXISTING_FTS5_RECALL_DDL                       # meta + manifest + notes_fts (unchanged)
    + """
    CREATE TABLE IF NOT EXISTS embeddings(          -- 00 §4 — DO NOT diverge from that DDL
      path     TEXT PRIMARY KEY,
      model_id TEXT NOT NULL,
      dim      INTEGER NOT NULL,
      vector   BLOB NOT NULL
    );
    """
)
```

`_create_schema` already runs in `_open_index()` after `_assert_fts5(conn)` (verified
`memory.py:_open_index`), so a fresh DB gets the table with no further change. Because the DDL
is `IF NOT EXISTS`, re-running `index` on an already-current store is a no-op for the table.

### 2.2 `_drop_schema` must drop `embeddings` too (REQ-IDX-02)

The verified `_drop_schema` drops `notes_fts`, `manifest`, `meta`. It MUST be extended to drop
`embeddings` so the version-bump rebuild and `index --rebuild` (which both call
`_drop_schema` then `_create_schema`, verified in `_rebuild_index`) materialize the table
**cleanly** rather than leaving a stale one behind:

```python
def _drop_schema(conn: sqlite3.Connection) -> None:
    """DROP notes_fts, manifest, meta, AND embeddings (schema_version mismatch / --rebuild)."""
    conn.executescript(
        "DROP TABLE IF EXISTS embeddings; "        # NEW (00 §4) — drop before the others
        "DROP TABLE IF EXISTS notes_fts; "
        "DROP TABLE IF EXISTS manifest; "
        "DROP TABLE IF EXISTS meta;"
    )
```

### 2.3 The `SCHEMA_VERSION` 1→2 bump triggers DROP+recreate

`SCHEMA_VERSION` is bumped `1 → 2` (`00` §6). The verified `_open_index()` guard already does:

```python
stored = _meta_get(conn, "schema_version")
if stored is None:
    _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
elif stored != str(SCHEMA_VERSION):
    _drop_schema(conn)                              # now also drops embeddings (§2.2)
    _create_schema(conn)                            # now also creates embeddings (§2.1)
    _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
```

On an operator's existing v1 store, the first `recall`/`index`/`eval` after upgrade finds
`stored == "1" != "2"`, drops the schema, and recreates it **with** the `embeddings` table —
then `_refresh_index` re-walks every note as "new" and re-embeds the in-scope set (§3). This
is the REQ-IDX-02 "files win, rebuild" path, reusing the shipped mechanism unchanged. No
migration code is written; the bump IS the migration.

> The eval-dataset version is **decoupled** (`EVAL_SCHEMA_VERSION = 1`, `00` §6) so this DB
> bump does not reject `recall_eval.json`. That edit is owned by spec `05`; this doc only
> bumps the **DB** `SCHEMA_VERSION` and relies on the decoupling being in place.

## 3. Embedding refresh hook — the core (REQ-IDX-03, REQ-SEC-02, REQ-PERF-01/02)

The embedding refresh is woven into the **existing** `_refresh_index(conn, scope)` staleness
loop (verified `memory.py:_refresh_index`). It runs over the **same `scope`** the lexical
refresh was called with (REQ-IDX-04 parity) and re-embeds **only** the notes the existing loop
already determined changed — so warm steady-state does **zero** embedding work (REQ-PERF-01).

### 3.1 Collect changed paths inside the existing loop

The verified `_refresh_index` loop already computes everything needed: it has the stat
fast-path (`prior["mtime"] == st.st_mtime and prior["size"] == st.st_size → continue`), the
content-hash check (`prior["sha256"] == digest → continue`), and the per-note exclusion via
`_build_index_row(...).excluded`. The only addition is to **record which non-excluded notes
were actually (re)indexed**, then hand that set to `_refresh_embeddings` after the lexical
write completes. The hook is additive — it does not change a single existing branch:

```python
def _refresh_index(conn: sqlite3.Connection, scope: tuple[str, ...]) -> IndexStats:
    refreshed = deleted = skipped_secret = 0
    walked = _indexable_notes(scope)
    on_disk: set[str] = set()
    changed: list[tuple[str, str]] = []     # NEW: (rel_path, embed_text) for re-embedded notes

    for folder, note in walked:
        # ... unchanged: parse_error skip, stat fast-path, sha256 fast-path ...
        row = _build_index_row(folder, note, sha256=digest, mtime=st.st_mtime, size=st.st_size)
        if row.excluded:
            skipped_secret += 1
        _index_one(conn, row, note.body)            # unchanged lexical chokepoint
        refreshed += 1
        if not row.excluded:                        # NEW: mirror the _index_one secret gate
            changed.append((row.path, _embed_text(row.title, note.body)))

    # ... unchanged: delete vanished/out-of-scope manifest+notes_fts rows (collect deleted_paths) ...

    # NEW: embeddings refresh over the SAME scope, only the changed/vanished set (REQ-IDX-03).
    _refresh_embeddings(conn, changed_texts=changed, deleted_paths=deleted_paths)

    _meta_set(conn, "built_at", repr(time.time()))
    _meta_set(conn, "scope", TAG_DELIM.join(scope))
    conn.commit()
    # ... unchanged: IndexStats assembly ...
```

Two changes to the existing loop body, both purely additive:

1. After `_index_one(...)`, when `not row.excluded`, append `(row.path, _embed_text(...))` to
   `changed`. **This `if not row.excluded` is the embeddings secret chokepoint** — it MIRRORS
   the exact `if not row.excluded` guard inside `_index_one` (verified
   `memory.py:_index_one`: `if not row.excluded: INSERT INTO notes_fts ...`), so a secret note
   gets **no** `embeddings` row exactly as it gets no `notes_fts` row (REQ-SEC-02, SC-4).
2. The vanished/out-of-scope delete loop (which already deletes from `manifest` and
   `notes_fts`) also collects `deleted_paths` so `_refresh_embeddings` can prune those
   `embeddings` rows in lockstep.

> A note marked secret **after** previously being open is handled because `_index_one` already
> `DELETE`s its `notes_fts` row, and `_refresh_embeddings` (§3.3) issues a parallel
> `DELETE FROM embeddings WHERE path = ?` for every changed path before (re)inserting — so a
> now-excluded note's prior vector is removed and never re-written.

### 3.2 The embed text (REQ-PERF-02 input shape)

One whole-note vector from `title + "\n" + body`, truncated to `EMBED_MAX_TOKENS` (`00` §6,
tech-spec §3.4). This `memory.py`-side cut is a **coarse outer guard only** — it is deliberately
**looser** than `semantic._truncate` (spec `02` §3, `EMBED_MAX_TOKENS * _CHARS_PER_TOKEN` with
`_CHARS_PER_TOKEN = 6`), which is the **single binding character cap**, itself ahead of the
model's own tokenizer truncation. The looser `×8` here only avoids streaming a pathologically
large body into `semantic.embed_texts`; it never over-truncates relative to the binding cap
(`8 ≥ 6` is intentional), so the two layers never disagree on which text reaches the model:

```python
_EMBED_CHAR_BUDGET = EMBED_MAX_TOKENS * 8           # COARSE outer guard (> the 02 §3 binding cap)

def _embed_text(title: str | None, body: str) -> str:
    """Build the whole-note embedding input ``title + "\\n" + body`` (tech-spec §3.4, OQ-C).

    Pre-trimmed to a generous char budget so a runaway body never bloats the tokenizer; the
    pinned model (semantic.py) still applies its own EMBED_MAX_TOKENS token truncation. A note
    with no H1 (title is None) embeds the body alone.

    Args:
        title: The note H1 (IndexRow.title / manifest.title), or None.
        body: The raw note body (ParsedNote.body) — the SAME body _index_one writes to notes_fts.

    Returns:
        The truncated ``"<title>\\n<body>"`` text fed to semantic.embed_texts.
    """
    text = f"{title}\n{body}" if title else body
    return text[:_EMBED_CHAR_BUDGET]
```

### 3.3 `_refresh_embeddings` — the helper (REQ-SEC-02, REQ-DEGRADE-01, REQ-PERF-02)

```python
_EMBED_BATCH_SIZE = 64          # notes per embed_texts call. VOLATILE (C-7) — tuned for the
                                # REQ-PERF-02 minutes-scale build budget on the operator host.

def _refresh_embeddings(
    conn: sqlite3.Connection,
    *,
    changed_texts: list[tuple[str, str]],
    deleted_paths: list[str],
) -> None:
    """Reconcile the ``embeddings`` table against the notes ``_refresh_index`` re-indexed.

    Writes one L2-normalized vector per CHANGED non-secret in-scope note (the set already
    secret-/scope-filtered by the caller, §3.1 — this function adds NO row a note is not
    entitled to) and deletes rows for vanished/out-of-scope notes. Called once at the end of
    ``_refresh_index`` over the SAME ``scope`` (REQ-IDX-04). Warm steady-state (empty
    ``changed_texts`` and ``deleted_paths``) does ZERO embedding work (REQ-PERF-01).

    Degradation (REQ-DEGRADE-01, REQ-PERF-02): if ``semantic`` is None or not available, the
    function SKIPS all embedding work and returns — the lexical index has already been built by
    the caller, so recall still works (degraded to lexical, spec 04 §4). Per-note/per-batch
    embed failure is warned-and-skipped (00 §7): that note keeps no vector but stays lexically
    recallable. This function NEVER raises to the caller.

    Args:
        conn: The open index connection (caller commits).
        changed_texts: ``(rel_path, embed_text)`` for each non-secret note (re)indexed this run.
        deleted_paths: rel-paths whose manifest/notes_fts rows the caller already deleted.
    """
    # 1. Prune vanished/out-of-scope/now-secret rows in lockstep with notes_fts.
    for rel in deleted_paths:
        conn.execute("DELETE FROM embeddings WHERE path = ?", (rel,))

    if not changed_texts:
        return                                      # nothing re-indexed → no embed work (PERF-01)

    # 2. Degradation gate — the lexical index is already built; embedding is best-effort.
    if semantic is None or not semantic.is_available():     # 00 §1.1 seam + spec 02 gate
        print("warning: semantic embeddings unavailable — index built lexical-only "
              "(recall will degrade to lexical)", file=sys.stderr)
        return                                      # REQ-DEGRADE-01 / REQ-PERF-02 — never blocks

    # 3. Batched embed + upsert (REQ-PERF-02).
    for start in range(0, len(changed_texts), _EMBED_BATCH_SIZE):
        batch = changed_texts[start:start + _EMBED_BATCH_SIZE]
        paths = [p for p, _ in batch]
        texts = [t for _, t in batch]
        try:
            vectors = semantic.embed_texts(texts)   # (len(batch), EMBED_DIM) float32, normalized
        except semantic.SemanticUnavailableError as exc:
            # Mid-build model loss → skip the rest, keep the lexical index (00 §7, REQ-DEGRADE-01).
            print(f"warning: embedding batch failed, skipping remaining notes: {exc}",
                  file=sys.stderr)
            return
        for rel, vec in zip(paths, vectors):
            try:
                blob = semantic.vector_to_blob(vec) # 00 §4/§5 — validates float32/contiguous
            except (ValueError, TypeError) as exc:
                print(f"warning: skipping embedding for {rel}: {exc}", file=sys.stderr)
                continue                            # per-note skip; still lexically recallable
            conn.execute(
                "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET "
                "model_id=excluded.model_id, dim=excluded.dim, vector=excluded.vector",
                (rel, semantic.MODEL_ID, semantic.EMBED_DIM, blob),
            )
```

The upsert keys on `path` (the table's PRIMARY KEY, `00` §4), giving the 1:1 note↔vector
invariant: a changed note overwrites its prior row; `model_id`/`dim` are restamped every write
so the pin guard (§4) always reflects the model that produced the stored vector.

> **Why the caller pre-filters rather than `_refresh_embeddings` re-deriving exclusion:**
> the secret/scope decision already lives in `_build_index_row(...).excluded` and the existing
> scope walk. Re-deriving it here would be a second source of truth that could drift from
> `_index_one`. The chokepoint is single: a note reaches `changed_texts` **iff** it reached
> the `notes_fts` INSERT (REQ-SEC-02 defense-in-depth at the write side).

## 4. Pin guard on load (REQ-MAINT-01, C-7)

If a stored row's `model_id`/`dim` no longer matches the pinned `MODEL_ID`/`EMBED_DIM`
(`00` §5/§6) — e.g. the operator swapped the pinned model — the table is mixing vector spaces
and MUST be treated as stale and rebuilt (`00` §4 invariant). The check runs once per
index-open, cheaply, off the table itself:

```python
def _embeddings_pin_ok(conn: sqlite3.Connection) -> bool:
    """Return True iff the stored embeddings all match the pinned model/dim (REQ-MAINT-01).

    Returns True for an empty/absent table (nothing to mismatch — a fresh build fills it).
    A single mismatching row means the whole table was built under a different model and is
    a stale vector space; the caller forces a rebuild (00 §4 pin-guard invariant). semantic is
    None / unavailable is NOT a pin failure (the lexical store is untouched) — returns True.
    """
    if semantic is None:
        return True
    row = conn.execute(
        "SELECT 1 FROM embeddings WHERE model_id != ? OR dim != ? LIMIT 1",
        (semantic.MODEL_ID, semantic.EMBED_DIM),
    ).fetchone()
    return row is None
```

Invoked at the end of `_open_index()` (after the `SCHEMA_VERSION` guard, while the connection
is open), a False result drops+rebuilds the embeddings space without disturbing the lexical
tables:

```python
# tools/memory.py — _open_index(), appended after the schema_version guard block:
if not _embeddings_pin_ok(conn):                    # REQ-MAINT-01
    conn.execute("DELETE FROM embeddings")          # clear the stale vector space only
    conn.commit()
    # rows are re-embedded on the next _refresh_index pass (every note now "new" for embeddings
    # because its embeddings row is gone, while its manifest sha256 is unchanged — see §4.1)
```

### 4.1 Coupling the pin-clear to the staleness loop

There is a subtlety: clearing `embeddings` alone does **not** make notes "changed" in the
`_refresh_index` stat/sha256 fast-path (which keys off `manifest`, not `embeddings`), so a
plain refresh after a pin-clear would re-walk every note, hit the sha256 fast-path, and embed
**nothing**. To keep the pin-guard self-healing without a full lexical rebuild, the changed-set
in §3.1 is widened to also include any in-scope, non-excluded note whose `manifest` row exists
but whose `embeddings` row is **absent**:

```python
# Inside the _refresh_index loop, replacing the bare sha256 fast-path `continue`:
if prior is not None and prior["sha256"] == digest:
    conn.execute("UPDATE manifest SET mtime = ?, size = ? WHERE path = ?",
                 (st.st_mtime, st.st_size, rel))
    # content unchanged → no lexical re-index, BUT re-embed if the vector is missing (§4 pin-clear,
    # first build after a degraded run, etc.) and the note is embeddable (not secret).
    if not row_excluded_for(note) and _missing_embedding(conn, rel):
        changed.append((rel, _embed_text(prior_title(conn, rel), note.body)))
    continue

def _missing_embedding(conn: sqlite3.Connection, rel: str) -> bool:
    """True iff this in-scope note has a manifest row but no embeddings row (needs (re)embed)."""
    return conn.execute(
        "SELECT 1 FROM embeddings WHERE path = ? LIMIT 1", (rel,)
    ).fetchone() is None
```

This makes the embedding index converge to the lexical index **incrementally**: a pin-clear, a
first build after the model became available (a prior degraded run), or a deleted DB all
back-fill missing vectors on the next `recall`/`index` without a wasteful full lexical rebuild,
while genuinely-unchanged-and-already-embedded notes still do zero work (REQ-PERF-01).

> `row_excluded_for(note)` / `prior_title(conn, rel)` are thin reads of the secret-tier
> decision and `manifest.title` for an unchanged note — the secret check reuses
> `_note_sensitivity(note) == "secret"` (the same predicate `_build_index_row` uses for
> `excluded`), so the secret chokepoint holds on this branch too (REQ-SEC-02).
>
> **`prior_title` returns `manifest.title` as-is, including `None`** — never coerced to `""`.
> This matters for byte-identical vectors: the §3.1 changed-content path embeds
> `_embed_text(row.title, body)` where `row.title = extract_h1(body)`, and this back-fill path
> embeds `_embed_text(prior_title(conn, rel), body)` where `manifest.title` was itself written
> from the same `extract_h1`. So the two title sources are equal for the same note, and a note
> with no H1 takes `_embed_text`'s `title is None` branch (§3.2 — body alone) on **both** paths.
> Coercing a NULL title to `""` here would embed `"\n<body>"` on the back-fill path vs. `<body>`
> on the original — different vectors for the same note. Returning `None` keeps them identical.

```python
def prior_title(conn: sqlite3.Connection, rel: str) -> str | None:
    """Return manifest.title for an unchanged note AS-IS, including None (never '').

    Equals extract_h1(body) — the same value the §3.1 path passes — so the back-filled vector
    is byte-identical to the original embed for the same body (see note above).
    """
    row = conn.execute("SELECT title FROM manifest WHERE path = ?", (rel,)).fetchone()
    return row["title"] if row is not None else None
```

## 5. Query-time matrix assembly (REQ-SEC-02 / SC-4, consumed by spec `04`)

`_load_embedding_matrix` builds the in-memory `(N, EMBED_DIM)` numpy matrix and the parallel
`paths` list that spec `04` §2 passes to `semantic.cosine_topk`. It is the **second** secret
guard (defense-in-depth, `00` §4): even though secret notes get no `embeddings` row at write
time (§3), the read-side join **re-applies** the exact two-layer `manifest` filter, so a
hand-inserted row for a secret note can never surface (REQ-SEC-02, SC-4 — the spec `02` test
"a vector hand-inserted for a secret note is absent from results").

```python
def _load_embedding_matrix(
    conn: sqlite3.Connection,
    scope: tuple[str, ...],
) -> tuple["np.ndarray | None", list[str]]:
    """Assemble the secret-filtered, in-scope embedding matrix for the cosine scan (spec 04 §2).

    Joins ``embeddings`` against ``manifest`` with the SAME two-layer secret guard as the
    lexical query path — ``m.excluded = 0 AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')``
    (REQ-SEC-02 defense-in-depth, SC-4) — and restricts to the requested ``scope`` folders
    (REQ-IDX-04 parity), so a vector is loaded ONLY for a note that is also lexically visible.
    Reconstructs each row via ``blob_to_vector`` (00 §4) into a parallel
    ``(matrix[i] <-> paths[i])`` pair for ``semantic.cosine_topk``.

    Degradation/empty handling (REQ-DEGRADE-01): an empty or absent ``embeddings`` table (fresh
    build, degraded run, no in-scope embeddable notes) yields an empty ``(0, EMBED_DIM)`` matrix
    and ``[]`` — ``cosine_topk`` then returns ``[]`` and fusion (spec 04 §2) degrades to lexical.
    A corrupt/wrong-length blob is skipped-with-warning (00 §7 blob_to_vector ValueError); it
    drops that one note from the semantic candidate set, never aborting recall.

    Args:
        conn: The open index connection.
        scope: The active recall scope tuple (00 §6) — folder membership matches manifest.folder.

    Returns:
        ``(matrix, paths)`` where ``matrix`` is ``(N, EMBED_DIM)`` float32 and ``paths[i]``
        labels ``matrix[i]``. ``N == 0`` is valid and explicitly supported. Returns
        ``(None, [])`` when ``semantic is None`` (defensive — this function is only called when
        semantic is available, 04 §2.2; the caller treats a ``None`` matrix as "no semantic
        candidates" and degrades to lexical, REQ-DEGRADE-01).
    """
    if semantic is None:                            # no numpy/EMBED_DIM available → empty
        # _load_embedding_matrix is only CALLED when semantic is available (spec 04 §2.2 gates
        # on it), but guard defensively: with no semantic there is no matrix to build.
        return None, []

    placeholders = ",".join("?" for _ in scope)
    rows = conn.execute(
        f"SELECT e.path AS path, e.vector AS vector "
        f"FROM embeddings e JOIN manifest m ON m.path = e.path "
        f"WHERE m.excluded = 0 "
        f"  AND (m.sensitivity IS NULL OR m.sensitivity != 'secret') "   # SC-4 defense-in-depth
        f"  AND m.folder IN ({placeholders}) "                            # REQ-IDX-04 scope parity
        f"ORDER BY e.path",
        tuple(scope),
    ).fetchall()

    # memory.py reads the BLOBs (stdlib) but does NOT touch numpy — the float32 reconstruction
    # + stacking is delegated to semantic.py (the only numpy-bearing module, 00 §1/§5), keeping
    # memory.py stdlib-pure (ImportHygieneTest, spec 06 §4). semantic.matrix_from_blobs returns
    # the (M, EMBED_DIM) matrix and the indices it kept (corrupt/wrong-length blobs dropped with
    # a warning, 00 §7), so memory.py re-aligns paths without ever importing numpy.
    blobs = [r["vector"] for r in rows]
    row_paths = [r["path"] for r in rows]
    matrix, kept = semantic.matrix_from_blobs(blobs)        # 00 §5 — numpy lives in semantic.py
    paths = [row_paths[i] for i in kept]
    return matrix, paths                                    # matrix is (0, EMBED_DIM) when kept == []
```

> **Stdlib-floor seam.** `memory.py` reads SQLite rows (stdlib `sqlite3`) and hands the raw BLOB
> bytes to `semantic.matrix_from_blobs` (spec `02` §8.1) — it **never** imports numpy, calls
> `np.*`, or names `EMBED_DTYPE`/`blob_to_vector` itself. All numpy work (per-blob
> `blob_to_vector`, the empty/`vstack`, the dtype) lives in `semantic.py`, the single
> numpy-bearing module (`00` §1.2). The `semantic is None` early-return uses `None` (not an
> empty matrix, which would itself need numpy); the caller (`04` §2.2) already treats a `None`
> matrix as "no semantic candidates" and degrades to lexical (REQ-DEGRADE-01). This is the real
> resolution of the `memory.py`-must-stay-stdlib constraint for the read path.

## 6. `index` subcommand extension (REQ-IDX-05, REQ-IDX-04)

`cmd_index` (verified `memory.py:cmd_index`) needs **no signature or flag change** (REQ-RECALL-05
parity, `01` §6.1). One command builds both indexes because the embedding refresh is folded
**inside** `_refresh_index`/`_rebuild_index` (§3) — the functions `cmd_index` already calls:

| `index` invocation | Lexical effect (unchanged) | Embedding effect (NEW, this doc) |
|--------------------|----------------------------|----------------------------------|
| `index` (default) | `_refresh_index` incremental | `_refresh_embeddings` over the same changed/vanished set (§3) |
| `index --rebuild` | `_rebuild_index`: `_drop_schema`+`_create_schema`+`_refresh_index` | `embeddings` dropped (§2.2) then re-embedded for the whole in-scope set (§3) |
| `index --include-sources` | scope = `INDEX_SCOPE_SOURCES` | **same** scope passed to `_refresh_embeddings` → both sets widen identically (REQ-IDX-04) |
| `index --status` | read-only `_read_stats` | none (read-only, no refresh) — unchanged |

- **`--rebuild` drops embeddings too (REQ-IDX-02/SEC-03):** because `_drop_schema` now drops
  `embeddings` (§2.2) and `_rebuild_index` calls `_drop_schema`→`_create_schema`→`_refresh_index`,
  a rebuild re-establishes an empty `embeddings` table and re-embeds every in-scope note. SC-6:
  deleting `.cache/` and rebuilding loses nothing.
- **`--include-sources` parity (REQ-IDX-04):** `cmd_index` already sets
  `scope = INDEX_SCOPE_SOURCES if args.include_sources else INDEX_SCOPE_DEFAULT`; that single
  `scope` flows into `_refresh_index` → `_refresh_embeddings` and `_load_embedding_matrix`, so
  the embedding set is **exactly** the lexical set under both default and widened scope.
- **Degradation in the build (REQ-DEGRADE-01/PERF-02):** if `semantic` is unavailable,
  `index`/`index --rebuild` still build the full lexical index and `_refresh_embeddings`
  warns-and-skips (§3.3); `cmd_index` returns 0. A missing model never fails the build.
- **Audit (REQ-OBS-01):** the existing `_audit("index", None, stats.indexed, scope)` line is
  unchanged here — embedding rebuild is part of the same `index` op (the recall-time
  semantic-used footer is spec `04` §5, not this doc).

## 7. Error handling

| Condition | Handling | Trace |
|-----------|----------|-------|
| `semantic is None` / `is_available()` False during refresh | `_refresh_embeddings` warns, skips all embed work; lexical index built; returns (no raise) | REQ-DEGRADE-01, REQ-PERF-02, `00` §7 |
| `embed_texts` raises `SemanticUnavailableError` mid-build | warn, stop the remaining batches, keep what was built; never raise | `00` §7, REQ-DEGRADE-01 |
| Per-note `vector_to_blob` failure (bad dtype/shape) | warn, skip that note (no vector; still lexical) | `00` §7 |
| Corrupt/wrong-length blob at load (`blob_to_vector` `ValueError`) | warn, drop that one note from the matrix; recall continues | `00` §4/§7 |
| Stored `model_id`/`dim` ≠ pinned | `_embeddings_pin_ok` False → `DELETE FROM embeddings`; back-filled next refresh (§4.1) | REQ-MAINT-01 |
| `SCHEMA_VERSION` mismatch (1→2) | existing `_open_index` DROP+recreate (now incl. `embeddings`) | REQ-IDX-02 |
| DB corruption | existing single auto-rebuild via `_open_index_or_rebuild()` (unchanged) | tech-spec §7 |
| SQL fault inside the embeddings INSERT/DELETE | propagates as `sqlite3.Error` → `IndexError_` at the `cmd_index` boundary → exit 1 (a SQL fault is an index fault, not a per-note skip — matching `_index_one`) | `00` §7 |

`SemanticUnavailableError` and the warn-and-skip paths NEVER map to a non-zero exit: a
lexical-only build/recall is a success (exit 0, `00` §7, SC-3).

## 8. Verification

- [ ] After the `SCHEMA_VERSION` 1→2 bump, opening a fresh **or** existing v1 DB yields an
      `embeddings` table (`SELECT name FROM sqlite_master WHERE name='embeddings'` returns it).
- [ ] `_drop_schema` removes `embeddings`; `index --rebuild` leaves exactly one rebuilt table.
- [ ] A `sensitivity: secret` note has **no** `embeddings` row after `index`
      (`SELECT COUNT(*) FROM embeddings WHERE path = <secret note>` == 0), and is absent from
      `_load_embedding_matrix` output even if a vector is hand-inserted (defense-in-depth, SC-4).
- [ ] Warm steady-state: running `recall`/`index` twice with no edits calls `embed_texts`
      **zero** times the second run (REQ-PERF-01) — assert via a spy/mock on `semantic`.
- [ ] Editing one note re-embeds exactly that note (its `embeddings.vector` changes; others
      unchanged); deleting/moving a note prunes its `embeddings` row (1:1 invariant, §3).
- [ ] `--include-sources` makes the `embeddings` path-set equal the `notes_fts` path-set under
      the widened scope; default scope excludes `sources/`+`maps/` from **both** (REQ-IDX-04).
- [ ] With `semantic` unavailable, `index` exits 0, the lexical index is fully built, and
      `embeddings` is empty (REQ-DEGRADE-01); then with `semantic` available, the next `index`
      back-fills every in-scope vector via the §4.1 missing-embedding branch (no full rebuild).
- [ ] Pin guard: hand-rewrite a stored `model_id` to a wrong value → next `_open_index`
      clears `embeddings`, and the following refresh re-embeds all in-scope notes (REQ-MAINT-01).
- [ ] `_load_embedding_matrix` returns `(0, EMBED_DIM)` + `[]` on an empty table and a corrupt
      blob is skipped-with-warning, not raised.
- [ ] Deleting `.cache/` then `index` rebuilds `index.db` incl. `embeddings`; recall results are
      identical (SC-6).
