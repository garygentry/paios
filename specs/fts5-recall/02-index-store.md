# 02 — Index Store (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> This document specifies the **derived index store** of fts5-recall: how the SQLite FTS5
> database is opened/created, how the vault is walked into it, how it is kept fresh with a
> content-hash incremental refresh, how secret-tier material is excluded at index time, the
> local hashed-query audit log, and the `index` subcommand. It **binds to** the types,
> constants, SQL DDL, paths, and error model in `00-core-definitions.md` — it does **not**
> redefine them. Where this doc shows those types/constants in code, they are the `00`
> definitions inlined into the single file `tools/memory.py` (no internal package; the
> single-file convention of `specs/bootstrap/02-memory-cli.md` §0.2 is preserved).
>
> Everything here is **Python 3 standard-library only** (C-1/SC-8). The recall query path,
> ranking, snippets, and conflict flagging that **consume** this store are specified in
> `03-recall-and-ranking.md` and `04-conflict-detection.md`; the eval harness in
> `05-eval-and-seed-corpus.md`.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-IDX-01 | Searchable index over note content + metadata | 2 (lifecycle/DDL), 3 (walk + `_build_index_row`) |
| REQ-IDX-02 | Index is a derived, disposable artifact (not in VCS) | 2 (`_open_index`), 6 (`--rebuild`) |
| REQ-IDX-03 | Auto-detect vault change + refresh before query | 4 (`_refresh_index`) |
| REQ-IDX-04 | Operator chooses exempt-folder inclusion (single default) | 3 (`_indexable_notes`), 4 (scope reconciliation) |
| REQ-IDX-05 / REQ-SEC-02 | Secret-tier never indexed (excluded=1, never in `notes_fts`) | 3 (`_build_index_row`), 4 (refresh exclusion) |
| REQ-PERF-02 | Full rebuild in seconds; unchanged refresh imperceptible | 4 (stat fast-path), 6 (`_rebuild_index`) |
| REQ-SCALE-01 | Graceful degradation; schema rebuild; stat fast-path | 2 (`schema_version`), 4 (fast-path), 6 (auto-rebuild-once) |
| REQ-OBS-01 | Local hashed-query audit log, bounded | 5 (`_audit` / `_rotate_audit`) |
| REQ-OBS-02 | Freshness + indexed/skipped transparency | 4 (`IndexStats`), 6 (`--status`) |

Cross-cutting binding to `00-core-definitions.md`: `IndexRow` (§3), `IndexStats` (§3),
`AuditRecord` (§3), the schema DDL (§4), the cache paths `_cache_dir`/`_index_path`/
`_audit_path` (§5), the constants `SCHEMA_VERSION`/`TOKENIZER`/`INDEX_SCOPE_DEFAULT`/
`INDEX_SCOPE_SOURCES`/`TAG_DELIM`/`AUDIT_MAX_BYTES`/`AUDIT_KEEP_LINES` (§6), the error types
`IndexError_`/`IndexUnavailableError` and the exit-code taxonomy (§7), and `_note_sensitivity`/
`_note_conflicts_with` (§2). Binding to existing `tools/memory.py`: `repo_root`, `vault_root`,
`parse_note` → `ParsedNote`, `extract_h1`, `_first_status`, `_normalize_status`, `_display_path`,
`RECALL_FOLDERS`, `EXEMPT_FOLDERS` (all reused, none redefined).

## 0. Scope of this document & owned helpers

Per the helper inventory in `01-architecture-layout.md` §3, this document **owns** the
following private helpers added to `tools/memory.py`:

| Helper | Purpose | Section |
|---|---|---|
| `_open_index()` | open/create the DB, create schema, guard `schema_version` | 2 |
| `_open_index_or_rebuild()` | `_open_index()` with one auto-rebuild on corruption (`IndexError_`); shared open path for `cmd_index`/`cmd_recall`/`cmd_eval` | 6 |
| `_assert_fts5(conn)` | probe FTS5 availability → `IndexUnavailableError` | 2 |
| `_meta_get(conn, key)` | meta-table accessor (read one `meta.value`) | 2 |
| `_meta_set(conn, key, value)` | meta-table accessor (upsert one `meta` row) | 2 |
| `_create_schema(conn)` | DDL apply — create `meta`/`manifest`/`notes_fts` (00 §4) | 2 |
| `_drop_schema(conn)` | DDL teardown — drop the three tables (schema rebuild / `--rebuild`) | 2 |
| `_indexable_notes(scope)` | walk in-scope folders; skip README/unparseable; classify folder | 3 |
| `_file_sha256(path)` | content hash of file bytes (freshness signal) | 3 |
| `_build_index_row(note, ...)` → `IndexRow` | build the manifest row from a `ParsedNote` | 3 |
| `_index_one(conn, row, body)` | upsert one note → `manifest` (+ `notes_fts` unless excluded) | 3 |
| `_refresh_index(conn, scope)` → `IndexStats` | content-hash incremental reconcile | 4 |
| `_count_exempt_on_disk(scope)` | count exempt-folder `*.md` on disk for the OBS-02 footer | 4 |
| `_rebuild_index(conn, scope)` → `IndexStats` | drop + recreate both tables, full re-index | 6 |
| `_audit(op, query, hits, scope)` | append one hashed `AuditRecord` JSONL line | 5 |
| `_rotate_audit()` | bound `audit.log` to `AUDIT_KEEP_LINES` at `AUDIT_MAX_BYTES` | 5 |
| `_read_stats(conn, scope)` → `IndexStats` | read-only stats builder for `index --status` (no refresh) | 6 |
| `_print_index_status(stats)` | freshness summary printer (REQ-OBS-02) | 6 |
| `cmd_index(args)` | the `index` subcommand handler | 6 |

`_fts_search`, `_rank_hits`, `_make_snippet`, `_detect_conflicts`, `_render_hits_*`, and
`_run_eval` are **not** owned here — they live in `03`/`04`/`05`. This document specifies the
store and refresh path those consumers call into.

## 1. Imports used by this document

Adds to the existing `memory.py` imports (already declared in `00-core-definitions.md` §1):

```python
import hashlib    # SHA-256 content hash (§3) + audit query hash (§5)
import json       # audit JSONL lines (§5)
import sqlite3    # the FTS5 engine — volatile detail (REQ-MAINT-01)
import time       # meta.built_at + audit ts
# already imported by memory.py: argparse, datetime, os, re, sys, dataclasses, enum, pathlib
```

No third-party import anywhere (C-1/SC-8). The `IndexRow`, `IndexStats`, `AuditRecord`
dataclasses and all constants are the `00` definitions, inlined into the single file.

## 2. Index lifecycle & FTS5 probe (REQ-IDX-01/02, REQ-SCALE-01)

### 2.1 `_assert_fts5` — fail fast if FTS5 is missing

FTS5 ships compiled into CPython's bundled SQLite on the 3.10–3.12 CI matrix
(tech-spec §6), but a host could lack it. The probe runs **once per opened connection**, on
a scratch in-memory virtual table, and raises `IndexUnavailableError` (`00` §7) — never a bare
`sqlite3.OperationalError` traceback (tech-spec §7: "missing FTS5 support → fail fast with an
actionable message").

```python
def _assert_fts5(conn: sqlite3.Connection) -> None:
    """Probe that the SQLite build supports FTS5; raise IndexUnavailableError if not.

    Attempts to create a throwaway in-memory FTS5 virtual table. If the build lacks the
    FTS5 module, SQLite raises ``sqlite3.OperationalError`` ("no such module: fts5"), which
    is translated to the actionable :class:`IndexUnavailableError` (00 §7). The probe runs on
    a temporary table name and rolls it back, so it never touches the real schema.

    Args:
        conn: An open SQLite connection (typically the index DB).

    Raises:
        IndexUnavailableError: The SQLite build does not provide FTS5 (C-1/SC-8 unmet on
            this host). The message tells the operator their Python's SQLite lacks FTS5.
    """
    try:
        conn.execute("CREATE VIRTUAL TABLE temp._fts5_probe USING fts5(x)")
        conn.execute("DROP TABLE temp._fts5_probe")
    except sqlite3.OperationalError as exc:
        raise IndexUnavailableError(
            "this Python's SQLite was built without FTS5 support; "
            "fts5-recall requires FTS5 (see sqlite.org/fts5.html). "
            f"underlying error: {exc}"
        ) from exc
```

> **WARNING (verify before implementing, C-7):** the exact "no such module" message text is
> not relied upon — the probe catches *any* `OperationalError` from the `CREATE VIRTUAL TABLE`.
> Confirm against the live FTS5 docs (https://sqlite.org/fts5.html) that an FTS5-less build
> raises on table creation (it does as of current SQLite); do not match on message text.

### 2.2 `_open_index` — open/create, create schema, guard schema_version

`_open_index()` is the single entry point for obtaining a usable connection. It resolves the
DB path via `_index_path()` (`00` §5, honoring `PAIOS_REPO_ROOT`), creates the schema from the
`00` §4 DDL if absent, probes FTS5, and enforces the `SCHEMA_VERSION` guard. A mismatch (an
older/newer index from a prior build) triggers a **full rebuild of the schema** (drop +
recreate) — graceful forward-compat per REQ-SCALE-01 (tech-spec §3.2: "a mismatch triggers a
full rebuild").

```python
def _open_index() -> sqlite3.Connection:
    """Open (creating if needed) the derived FTS5 index DB and return a ready connection.

    Steps:
        1. Resolve ``_index_path()`` (00 §5 — under ``.cache/fts5/``, honoring PAIOS_REPO_ROOT;
           ``_cache_dir()`` creates the directory on demand).
        2. ``sqlite3.connect`` the file; set ``row_factory = sqlite3.Row`` for name access.
        3. ``_assert_fts5(conn)`` — fail fast if FTS5 is unavailable.
        4. Create the schema (00 §4 DDL: ``meta``, ``manifest``, ``notes_fts``) with
           ``IF NOT EXISTS``.
        5. Read ``meta.schema_version``. If absent (fresh DB) write ``SCHEMA_VERSION``.
           If present and != ``SCHEMA_VERSION``, drop ``meta``/``manifest``/``notes_fts`` and
           recreate (full schema rebuild — REQ-SCALE-01 graceful forward-compat); the next
           ``_refresh_index`` repopulates from the vault (the index is derived, REQ-IDX-02).

    Returns:
        An open ``sqlite3.Connection`` with the current-version schema present and FTS5
        confirmed. The caller owns closing it (commit + close at the command boundary).

    Raises:
        IndexUnavailableError: FTS5 is not available (from ``_assert_fts5``).
        IndexError_: The DB cannot be opened/created or is corrupt beyond a schema rebuild
            (e.g. ``sqlite3.DatabaseError`` on a truncated file). The command boundary maps
            this to exit 1 (00 §7); ``cmd_index``/``cmd_recall`` may retry once via
            ``--rebuild`` semantics (§6, tech-spec §7 "auto --rebuild once").
    """
```

Reference implementation body (normative behavior; the DDL strings are the `00` §4 DDL
verbatim):

```python
    path = _index_path()                       # 00 §5
    try:
        conn = sqlite3.connect(str(path))
    except sqlite3.Error as exc:               # pragma: defensive
        raise IndexError_(f"cannot open index DB at {path}: {exc}") from exc
    conn.row_factory = sqlite3.Row
    try:
        _assert_fts5(conn)
        _create_schema(conn)                   # 00 §4 DDL, IF NOT EXISTS
        stored = _meta_get(conn, "schema_version")
        if stored is None:
            _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
        elif stored != str(SCHEMA_VERSION):
            _drop_schema(conn)                  # DROP meta/manifest/notes_fts
            _create_schema(conn)
            _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
        conn.commit()
    except IndexUnavailableError:               # FTS5 missing — close before propagating
        conn.close()                            # do not leak the connection (V-006)
        raise
    except sqlite3.DatabaseError as exc:        # corrupt file (REQ-SCALE-01)
        conn.close()
        raise IndexError_(f"index DB at {path} is unreadable/corrupt: {exc}") from exc
    return conn
```

Supporting micro-helpers (private, trivial — shown for completeness; `_create_schema` emits the
exact `00` §4 DDL):

```python
def _meta_get(conn: sqlite3.Connection, key: str) -> str | None:
    """Return ``meta.value`` for ``key``, or None if the row is absent."""
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row is not None else None

def _meta_set(conn: sqlite3.Connection, key: str, value: str) -> None:
    """Upsert one ``meta`` row (INSERT .. ON CONFLICT(key) DO UPDATE)."""
    conn.execute(
        "INSERT INTO meta(key, value) VALUES(?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )

def _create_schema(conn: sqlite3.Connection) -> None:
    """Create meta/manifest/notes_fts from the 00 §4 DDL (IF NOT EXISTS). Idempotent.

    ``notes_fts`` uses ``tokenize = 'porter unicode61'`` (the ``TOKENIZER`` constant, 00 §6);
    the column order is path UNINDEXED, title, tags, body (00 §4 — the body column index is
    the snippet target consumed by spec 03 §7).
    """
    conn.executescript(_SCHEMA_DDL)   # _SCHEMA_DDL == the 00 §4 CREATE statements verbatim

def _drop_schema(conn: sqlite3.Connection) -> None:
    """DROP meta, manifest, notes_fts (used on schema_version mismatch / --rebuild)."""
    conn.executescript(
        "DROP TABLE IF EXISTS notes_fts; "
        "DROP TABLE IF EXISTS manifest; "
        "DROP TABLE IF EXISTS meta;"
    )
```

**Error handling:** `_assert_fts5` → `IndexUnavailableError`; open/corruption →
`IndexError_`; both subclasses are caught at the command boundary and mapped to exit `1` with a
stderr message, never a traceback (`00` §7).

## 3. The note walk → `IndexRow` (REQ-IDX-01/04/05)

### 3.1 `_indexable_notes` — enumerate in-scope, parseable, non-secret notes

Mirrors today's `_iter_recall_notes` walk pattern (`tools/memory.py` L543: per-folder
`base.rglob("*.md")`, sorted, with `parse_note` and per-note resilience) but adds: **scope
selection** (REQ-IDX-04), **README skip** (folder docs, `specs/bootstrap/00-core-definitions.md` §1.1), and **folder
classification**. It does **not** itself drop secret notes — secret notes must still be tracked
in the manifest with `excluded=1` (so staleness keeps working), so the secret decision is made
in `_build_index_row`/`_refresh_index`, not here.

```python
def _indexable_notes(scope: tuple[str, ...]) -> list[tuple[str, ParsedNote]]:
    """Walk the in-scope vault folders and return (folder, ParsedNote) for each *.md note.

    Mirrors ``_iter_recall_notes`` (memory.py L543): for each folder in ``scope`` under
    ``vault_root()``, ``rglob('*.md')`` sorted for determinism, ``parse_note`` each, and on
    ``OSError`` yield a ``ParsedNote`` carrying ``parse_error`` so the caller skip-with-warning
    path handles read failures uniformly (00 §7 per-note resilience).

    Skips (never returned):
        * ``README.md`` files (folder docs, specs/bootstrap/00-core-definitions.md §1.1) —
          case-sensitive ``name == "README.md"``.

    Does NOT skip:
        * Unparseable notes (``parse_error is not None``) — returned so the caller can emit the
          skip-with-warning and (for content-hash purposes) ignore them. The caller drops them.
        * Secret notes — returned; the secret/excluded decision is made downstream
          (``_build_index_row``) so they are still tracked in ``manifest`` with ``excluded=1``
          (REQ-IDX-05 requires tracking-not-erasing so staleness still reconciles).

    Args:
        scope: The active scope tuple — ``INDEX_SCOPE_DEFAULT`` (``inbox/notes/archive``) or
            ``INDEX_SCOPE_SOURCES`` (``+ sources/maps``), 00 §6. Determines which top-level
            folders are walked (REQ-IDX-04 / OQ-1).

    Returns:
        A list of ``(folder_name, ParsedNote)`` tuples in deterministic (folder, sorted-path)
        order. ``folder_name`` is the top-level lifecycle folder (e.g. ``"notes"``), used as
        ``IndexRow.folder``.
    """
    results: list[tuple[str, ParsedNote]] = []
    root = vault_root()
    for folder in scope:
        base = root / folder
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*.md")):
            if path.name == "README.md":      # folder docs, specs/bootstrap/00-core-definitions.md §1.1
                continue
            try:
                results.append((folder, parse_note(path)))
            except OSError as exc:
                results.append(
                    (folder, ParsedNote(path=str(path), parse_error=f"unreadable: {exc}"))
                )
    return results
```

> **Scope note (REQ-IDX-04, OQ-1 resolution, tech-spec §3.4):** the default scope
> `INDEX_SCOPE_DEFAULT = ("inbox","notes","archive")` **excludes** the exempt `sources/` and
> `maps/` folders. The documented rationale (tech-spec §3.4) is precision/noise: the three
> large deep-research reports under `sources/` must not bury lifecycle notes, and the roadmap
> line says "exclude exempt folders." `--include-sources` switches the scope to
> `INDEX_SCOPE_SOURCES`. This intentionally diverges from today's `recall`, which walked all of
> `RECALL_FOLDERS` (acceptable because the engine is being replaced — OQ-1).

### 3.2 `_file_sha256` — the freshness signal

```python
def _file_sha256(path: Path) -> str:
    """Return the SHA-256 hex digest of a file's raw bytes (REQ-IDX-03 freshness signal).

    Hashes the file content (not the parsed note) so any byte change — frontmatter or body —
    is detected. Read in binary in chunks so large notes do not load wholly into memory
    (REQ-SCALE-01 graceful with growth).

    Args:
        path: The note file to hash.

    Returns:
        The lowercase hex SHA-256 digest string, stored as ``IndexRow.sha256`` / ``manifest.sha256``.

    Raises:
        OSError: If the file cannot be read. Callers (``_refresh_index``) treat a read failure
            as a skip-with-warning, never an abort (00 §7).
    """
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()
```

### 3.3 `_build_index_row` — `ParsedNote` → `IndexRow`

Builds the `IndexRow` (`00` §3) from a parsed note, computing every `manifest` column.
**Delimiter-bounded** `tags`/`theme` follow `00` §6 (`TAG_DELIM = "|"`, form `|t1|t2|`) so the
recall query's exact `--tag` membership works (spec `03` §4 / tech-spec §3.2). Sensitivity and
`conflicts-with` are extracted via the `00` §2 accessors. `excluded` is set True iff
`sensitivity == "secret"` (REQ-IDX-05).

> **Null/empty/ill-typed `tags:`.** A note with absent, empty, or ill-typed `tags:`
> frontmatter yields `tags=""`, `theme=""`, `status=None` (via the existing
> `ParsedNote.tags`/`_first_status` coercion — scalar/`None`/non-list `tags:` normalizes to
> `[]`). Such a note is still indexed, ranks at `DEFAULT_STATUS_WEIGHT`, and never matches a
> `--tag` filter — no crash, no special-casing.

```python
def _build_index_row(
    folder: str,
    note: ParsedNote,
    *,
    sha256: str,
    mtime: float,
    size: int,
) -> IndexRow:
    """Build the manifest ``IndexRow`` (00 §3) for one parsed, in-scope note.

    Derives every ``manifest`` column (00 §4) from the ``ParsedNote`` using reused memory.py
    helpers and the 00 §2 accessors. ``tags``/``theme`` are stored **delimiter-bounded**
    (``TAG_DELIM``-wrapped, 00 §6) — ``"|theme/memory|status/stable|"`` — so the recall query
    can do exact ``--tag`` membership with ``LIKE '%|tag|%'`` and never substring-match
    ``theme/memory-v2`` (REQ-RECALL-03 regression guard, spec 03 §4). ``excluded`` is True iff
    the note is secret-tier (REQ-IDX-05 / REQ-SEC-02): such a row is tracked here but its body/
    title/tags are NEVER written to ``notes_fts`` (enforced by ``_index_one`` §3.4).

    Args:
        folder: The top-level lifecycle folder from ``_indexable_notes`` (e.g. ``"notes"``).
        note: A successfully parsed note (``parse_error is None`` — the caller filtered).
        sha256: Precomputed content hash (``_file_sha256``).
        mtime: ``st_mtime`` of the file (stat fast-path key, §4).
        size: ``st_size`` of the file (stat fast-path key, §4).

    Returns:
        A fully-populated ``IndexRow`` (00 §3). ``path`` is repo-relative via ``_display_path``.
    """
    tags = note.tags                                   # list[str]
    sensitivity = _note_sensitivity(note)              # 00 §2.1 — "secret" | other | None
    return IndexRow(
        path=_display_path(note.path),                 # repo-relative (memory.py L639)
        sha256=sha256,
        mtime=mtime,
        size=size,
        folder=folder,
        note_type=note.note_type,                      # ParsedNote property
        status=_first_status(note),                    # memory.py L627
        tags=_delimit(tags),                           # "|t1|t2|" or "" (§3.3.1)
        theme=_delimit([t for t in tags if t.startswith("theme/")]),
        created=_created_str(note),                    # frontmatter 'created' (str|None)
        title=extract_h1(note.body),                   # memory.py L340
        sensitivity=sensitivity,
        conflicts_with=_note_conflicts_with(note),     # 00 §2.2 — resolved target text
        excluded=(sensitivity == "secret"),            # REQ-IDX-05
    )
```

#### 3.3.1 `_delimit` — the delimiter-bounded tag form (`00` §6)

```python
def _delimit(tags: list[str]) -> str:
    """Return tags in the delimiter-bounded membership form ``|t1|t2|`` (00 §6, TAG_DELIM).

    Used for both ``manifest.tags`` and ``manifest.theme``. The leading and trailing
    ``TAG_DELIM`` let the recall query test exact membership with ``LIKE '%|' || tag || '|%'``
    (spec 03 §4) so ``--tag theme/memory`` matches ``theme/memory`` but NEVER
    ``theme/memory-v2``. An empty list yields the empty string ``""`` (not ``"|"``), so the
    LIKE never spuriously matches.

    Args:
        tags: A list of tag strings (already de-quoted by ``parse_note``).

    Returns:
        ``""`` if empty, else ``TAG_DELIM + TAG_DELIM.join(tags) + TAG_DELIM``.
    """
    if not tags:
        return ""
    return TAG_DELIM + TAG_DELIM.join(tags) + TAG_DELIM

def _created_str(note: ParsedNote) -> str | None:
    """Return the frontmatter ``created`` value as a string, or None (used for seed-age decay,
    spec 03 §5). Non-string/empty values normalize to None."""
    raw = note.frontmatter.get("created")
    return raw if isinstance(raw, str) and raw.strip() else None
```

### 3.4 `_index_one` — upsert one note into the store

Writes a single note's row to `manifest` and (unless excluded) to `notes_fts`. This is the
**only** place a `notes_fts` row is created, so the secret-exclusion invariant
(REQ-IDX-05/REQ-SEC-02: "never inserted into `notes_fts`") is enforced at one chokepoint.

```python
def _index_one(conn: sqlite3.Connection, row: IndexRow, body: str) -> None:
    """Upsert one note: write its manifest row, and its notes_fts row UNLESS excluded.

    Two-statement upsert (idempotent re-index):
        1. ``manifest`` upsert (all 00 §4 columns; ``excluded`` = 1 for secret).
        2. If ``row.excluded`` is False: DELETE any existing ``notes_fts`` row for ``row.path``
           then INSERT (path, title, tags, body). If ``row.excluded`` is True: DELETE any
           ``notes_fts`` row for ``row.path`` and INSERT NOTHING — the secret note's content is
           never present in the searchable store (REQ-IDX-05 / REQ-SEC-02). The DELETE-before
           covers the transition case where a previously-open note is later marked secret.

    Note: ``notes_fts.tags`` receives the *raw space-joined* tag text (for free-text MATCH
    only), NOT the delimiter-bounded form (that lives in ``manifest.tags`` for filtering) —
    00 §4 / tech-spec §3.2.

    Args:
        conn: The open index connection.
        row: The built ``IndexRow`` (§3.3).
        body: The note body text (``ParsedNote.body``) to index in ``notes_fts.body`` — passed
            separately so an excluded note's body is never carried into this function's
            ``notes_fts`` INSERT (it simply is not inserted).

    Raises:
        sqlite3.Error: Propagated to ``_refresh_index``, which commits per-note resilience is
            not applied at the SQL layer (a SQL error is an index fault → IndexError_ at the
            boundary, not a per-note skip).
    """
    conn.execute(
        "INSERT INTO manifest(path, sha256, mtime, size, folder, type, status, tags, theme, "
        "created, title, sensitivity, conflicts_with, excluded) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
        "ON CONFLICT(path) DO UPDATE SET "
        "sha256=excluded.sha256, mtime=excluded.mtime, size=excluded.size, folder=excluded.folder, "
        "type=excluded.type, status=excluded.status, tags=excluded.tags, theme=excluded.theme, "
        "created=excluded.created, title=excluded.title, sensitivity=excluded.sensitivity, "
        "conflicts_with=excluded.conflicts_with, excluded=excluded.excluded",
        (row.path, row.sha256, row.mtime, row.size, row.folder, row.note_type, row.status,
         row.tags, row.theme, row.created, row.title, row.sensitivity, row.conflicts_with,
         int(row.excluded)),
    )
    conn.execute("DELETE FROM notes_fts WHERE path = ?", (row.path,))
    if not row.excluded:
        conn.execute(
            "INSERT INTO notes_fts(path, title, tags, body) VALUES(?,?,?,?)",
            (row.path, row.title or "", _fts_tag_text(row.tags), body),
        )

def _fts_tag_text(delimited_tags: str) -> str:
    """Convert the delimiter-bounded manifest tag form back to space-joined text for the
    free-text ``notes_fts.tags`` column (so tag words contribute to MATCH). ``"|a|b|"`` →
    ``"a b"``; ``""`` → ``""``."""
    return " ".join(t for t in delimited_tags.split(TAG_DELIM) if t)
```

**Why `body` is passed in:** an excluded (secret) note must never have its body reach
`notes_fts`. By taking `body` as an argument and inserting it only in the non-excluded branch,
the function makes the exclusion structurally impossible to bypass (REQ-SEC-02 defense at index
time).

## 4. Incremental refresh (REQ-IDX-03, REQ-IDX-04, REQ-IDX-05, REQ-PERF-02, REQ-SCALE-01)

`_refresh_index()` is the **freshness guarantee** (tech-spec §3.3). It runs at the top of every
`recall`/`eval` and on `index` without `--status` (consumed by spec `03` §3 `cmd_recall` and
spec `05` §3 `cmd_eval`), so a query never runs against a stale index (REQ-IDX-03 / SC-7).
Content-hash is authoritative; a stat (mtime+size) fast-path is the default-on REQ-SCALE-01
optimization.

```python
def _refresh_index(conn: sqlite3.Connection, scope: tuple[str, ...]) -> IndexStats:
    """Reconcile the index against the vault and return transparency counters (REQ-IDX-03).

    Authoritative algorithm (tech-spec §3.3):
        1. **Scope reconciliation (REQ-IDX-04):** read ``meta.scope``. If it differs from the
           requested ``scope`` (e.g. ``--include-sources`` toggled), the set of on-disk paths
           we enumerate changes; any manifest rows for folders no longer in scope are pruned in
           step 4 (their files are "absent from the in-scope walk"). Persist the new ``scope``.
        2. Enumerate in-scope notes via ``_indexable_notes(scope)``. Drop README (already
           skipped) and **unparseable** notes (``parse_error`` → skip-with-stderr-warning,
           never abort — mirrors today's recall, 00 §7). Build the on-disk path set.
        3. For each parseable on-disk note, compare against ``manifest``:
             * **stat fast-path (default-on, REQ-SCALE-01):** if a manifest row exists and its
               ``(mtime, size)`` equal the file's ``stat()``, treat as UNCHANGED — skip the
               hash+read entirely (REQ-PERF-02 "no perceptible latency" on an unchanged vault).
             * Otherwise compute ``_file_sha256``. If no manifest row, or the hash differs →
               **changed/new**: ``parse``→``_build_index_row``→``_index_one`` (secret notes get
               ``excluded=1`` and no ``notes_fts`` row, REQ-IDX-05). Bump ``refreshed``.
             * Hash equal (mtime/size changed but content identical) → UNCHANGED; refresh the
               stored ``(mtime,size)`` so the fast-path holds next time.
        4. **Removed:** any ``manifest.path`` not in the on-disk in-scope set is deleted from
           BOTH ``manifest`` and ``notes_fts``. Bump ``deleted``. (This is also how an
           out-of-scope folder's rows are pruned after a scope narrowing — step 1.)
        5. Write ``meta.built_at = time.time()`` and ``meta.scope``. ``conn.commit()``.

    Counters returned (00 §3 IndexStats / REQ-OBS-02):
        indexed = COUNT(*) of ``notes_fts`` rows after refresh (searchable notes);
        refreshed = changed/new this run; deleted = removed this run;
        skipped_exempt = notes in sources/maps NOT walked because scope excluded them
            (0 when ``--include-sources``; else the count under exempt folders on disk);
        skipped_secret = notes excluded by ``sensitivity: secret`` (excluded=1) this scope;
        built_at = the epoch just written; scope = the active scope tuple.

    Args:
        conn: An open index connection (from ``_open_index``).
        scope: The requested scope — ``INDEX_SCOPE_DEFAULT`` or ``INDEX_SCOPE_SOURCES`` (00 §6),
            chosen by the caller from ``--include-sources`` (spec 03 §2 / §6 here).

    Returns:
        ``IndexStats`` (00 §3) — emitted to the OBS-02 stderr footer (spec 03 §8) and by
        ``index --status`` (§6).

    Raises:
        IndexError_: A SQL-layer fault (not a per-note parse error) — e.g. the DB became
            unwritable mid-refresh. Per-note read/parse failures are skipped-with-warning, never
            raised (00 §7).
    """
```

Reference body (normative behavior):

```python
    refreshed = deleted = skipped_secret = 0
    walked = _indexable_notes(scope)
    on_disk: set[str] = set()

    for folder, note in walked:
        if note.parse_error is not None:
            print(f"warning: skipping unparseable note: {note.path} "
                  f"({note.parse_error})", file=sys.stderr)
            continue
        rel = _display_path(note.path)
        on_disk.add(rel)
        try:
            st = Path(note.path).stat()
        except OSError as exc:
            print(f"warning: skipping unreadable note: {note.path} ({exc})", file=sys.stderr)
            on_disk.discard(rel)
            continue
        prior = conn.execute(
            "SELECT sha256, mtime, size FROM manifest WHERE path = ?", (rel,)
        ).fetchone()
        if prior is not None and prior["mtime"] == st.st_mtime and prior["size"] == st.st_size:
            continue                                   # stat fast-path: unchanged
        try:
            digest = _file_sha256(Path(note.path))
        except OSError as exc:
            print(f"warning: skipping unreadable note: {note.path} ({exc})", file=sys.stderr)
            on_disk.discard(rel)
            continue
        if prior is not None and prior["sha256"] == digest:
            # content identical; only mtime/size drifted — refresh stat keys, no re-index
            conn.execute("UPDATE manifest SET mtime = ?, size = ? WHERE path = ?",
                         (st.st_mtime, st.st_size, rel))
            continue
        row = _build_index_row(folder, note, sha256=digest, mtime=st.st_mtime, size=st.st_size)
        if row.excluded:
            skipped_secret += 1
        _index_one(conn, row, note.body)
        refreshed += 1

    # Removed (and out-of-scope pruning): manifest paths no longer on the in-scope disk set.
    stored_paths = [r["path"] for r in conn.execute("SELECT path FROM manifest").fetchall()]
    for rel in stored_paths:
        if rel not in on_disk:
            conn.execute("DELETE FROM manifest WHERE path = ?", (rel,))
            conn.execute("DELETE FROM notes_fts WHERE path = ?", (rel,))
            deleted += 1

    _meta_set(conn, "built_at", repr(time.time()))
    _meta_set(conn, "scope", TAG_DELIM.join(scope))
    conn.commit()

    indexed = conn.execute("SELECT COUNT(*) AS n FROM notes_fts").fetchone()["n"]
    skipped_exempt = _count_exempt_on_disk(scope)
    built_at = float(_meta_get(conn, "built_at") or "0.0")
    return IndexStats(
        indexed=indexed, refreshed=refreshed, deleted=deleted,
        skipped_exempt=skipped_exempt, skipped_secret=skipped_secret,
        built_at=built_at, scope=scope,
    )
```

```python
def _count_exempt_on_disk(scope: tuple[str, ...]) -> int:
    """Count *.md notes under sources/maps that the current scope did NOT walk (REQ-OBS-02).

    Returns 0 when ``scope == INDEX_SCOPE_SOURCES`` (exempt folders ARE in scope). Otherwise
    counts non-README ``*.md`` under each ``EXEMPT_FOLDERS`` folder so the transparency footer
    can report "skipped (exempt): N" (spec 03 §8). Read-only; never indexes them.
    """
    if set(EXEMPT_FOLDERS).issubset(set(scope)):
        return 0
    root = vault_root()
    n = 0
    for folder in EXEMPT_FOLDERS:
        base = root / folder
        if base.is_dir():
            n += sum(1 for p in base.rglob("*.md") if p.name != "README.md")
    return n
```

> **Exempt-count walk cost (REQ-PERF-01).** `_count_exempt_on_disk` performs a recursive
> `rglob("*.md")` over the exempt folders (`sources/`, `maps/`) on **every** recall — even on
> the default scope where those folders are not indexed — to produce the OBS-02 footer count.
> This is a directory walk in tension with the otherwise stat-only sub-500ms budget, but it is
> bounded as acceptable at personal-vault scale (REQ-PERF-01): the exempt folders hold a handful
> of files and the walk is `os.scandir`-backed with no per-file read or hash. (Caching this
> count keyed on exempt-folder mtime is a possible future optimization, deferred.)

> **Scope reconciliation detail (REQ-IDX-04).** Because step 4 deletes any manifest path not in
> the freshly-walked in-scope set, narrowing scope (dropping `--include-sources`) automatically
> prunes the `sources/`/`maps/` rows on the next refresh, and widening it indexes them. No
> separate "prune scope" pass is needed — the reconcile is the mechanism. `meta.scope` is
> persisted so `index --status` can report the indexed scope without re-walking.

**Performance (REQ-PERF-02 / SC-6):** on an unchanged personal-scale vault the loop is one
`stat()` per note plus one indexed `SELECT` — sub-100 ms at a few thousand notes, "no
perceptible latency." A full content change re-hashes and re-indexes only the changed notes.
The full-rebuild path (§6) is "within a few seconds" (tech-spec §3.3).

**Index size posture (REQ-SCALE-01).** The index DB scales linearly with indexed content (and
grows further under `--include-sources`, which pulls the large reports' full body into
`notes_fts`); it is intentionally **unbounded**. This is acceptable because the DB is a derived,
gitignored artifact reconstructable via `--rebuild` and deletable at any time (REQ-IDX-02).
Large-vault index-size optimization (e.g. external-content FTS5 that stores only an offset back
into the source file rather than a copy of the body) is explicitly deferred (REQ-SCALE-01).

## 5. Audit log (REQ-OBS-01)

A bounded, append-only JSONL audit at `_audit_path()` (`00` §5,
`.cache/fts5/audit.log` — outside `knowledge/`, gitignored, **no egress**). One line per
`recall`/`index`/`eval` (the recall/eval callers are in specs `03`/`05`; this doc owns the
writer + rotation). **The query is stored ONLY as a SHA-256 of its normalized text** — never
plaintext, never note content (tech-spec §3.10, REQ-OBS-01 Notes: query text is potentially
sensitive).

```python
def _normalize_query_for_hash(query: str | None) -> str | None:
    """Normalize a query for stable hashing: lowercase + whitespace-collapse (tech-spec §3.10).

    Returns None for a None/empty/whitespace-only query (filter-only recall has no query to
    hash — ``AuditRecord.q_sha256`` is then None, 00 §3). Normalization makes repeated queries
    correlate (same hash) without the plaintext ever touching disk.
    """
    if query is None:
        return None
    norm = " ".join(query.split()).lower()
    return norm or None

def _audit(op: str, query: str | None, hits: int, scope: tuple[str, ...]) -> None:
    """Append one hashed ``AuditRecord`` JSONL line to ``_audit_path()`` (REQ-OBS-01).

    Builds and serializes one ``AuditRecord`` (00 §3): ``ts`` (ISO-8601 UTC), ``op`` (one of
    "recall"|"index"|"eval"), ``q_sha256`` (SHA-256 hex of the normalized query, or None for
    query-less ops), ``hits`` (result count), ``scope`` (the active scope tuple, serialized as
    a list). **Never writes the plaintext query or any note content** (negative-memory posture,
    REQ-OBS-01 Notes / REQ-SEC-02). Calls ``_rotate_audit()`` first so the file stays bounded
    (REQ-OBS-01 bounded-growth).

    Audit is best-effort observability: an I/O failure writing the log is caught and warned to
    stderr — it MUST NOT fail the recall/index/eval operation (a missing audit line is not a
    domain error; the vault was never touched, REQ-SEC-03).

    Args:
        op: "recall" | "index" | "eval".
        query: The raw user query (recall/eval), or None (index / filter-only recall). Hashed,
            never stored verbatim.
        hits: Number of results returned (recall), notes indexed (index), or criteria run
            (eval) — the caller decides the count semantics; here it is recorded as given.
        scope: The active scope tuple (00 §6) for the operation.
    """
    norm = _normalize_query_for_hash(query)
    q_sha = hashlib.sha256(norm.encode("utf-8")).hexdigest() if norm is not None else None
    record = AuditRecord(
        ts=datetime.datetime.now(datetime.timezone.utc).isoformat(),
        op=op, q_sha256=q_sha, hits=hits, scope=scope,
    )
    payload = {
        "ts": record.ts, "op": record.op, "q_sha256": record.q_sha256,
        "hits": record.hits, "scope": list(record.scope),
    }
    try:
        _rotate_audit()
        with _audit_path().open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
    except OSError as exc:                       # observability is best-effort
        print(f"warning: could not write audit log: {exc}", file=sys.stderr)

def _rotate_audit() -> None:
    """Bound ``audit.log`` to the most-recent ``AUDIT_KEEP_LINES`` lines when it exceeds
    ``AUDIT_MAX_BYTES`` (00 §6, REQ-OBS-01 bounded-growth / retention-decay parallel REQ-QUAL-03).

    If the file does not exist or is under ``AUDIT_MAX_BYTES``, returns immediately (the common
    path — a stat only). On overflow, reads all lines, keeps the last ``AUDIT_KEEP_LINES``, and
    rewrites the file atomically (write a sibling temp file then ``os.replace``) so a crash
    mid-rotation never corrupts the log. Local-only, no egress.
    """
    path = _audit_path()
    try:
        if not path.exists() or path.stat().st_size <= AUDIT_MAX_BYTES:
            return
        lines = path.read_text(encoding="utf-8").splitlines()
        kept = lines[-AUDIT_KEEP_LINES:]
        tmp = path.with_suffix(".log.tmp")
        tmp.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
        os.replace(tmp, path)
    except OSError as exc:
        print(f"warning: could not rotate audit log: {exc}", file=sys.stderr)
```

**Error handling:** audit writes/rotation are best-effort — an `OSError` is warned to stderr,
never raised, so observability failure never breaks recall/index/eval (REQ-SEC-03: the vault is
untouched regardless). The log contains **no plaintext query and no note content** — only the
hash, op, count, timestamp, and scope (REQ-OBS-01 / REQ-SEC-02). No network call anywhere
(C-2/REQ-SEC-01).

**Concurrency (C-5 scope-out).** The single-writer assumption (C-5) extends to the audit log:
concurrent recall/index/eval invocations are out of scope, so the `_rotate_audit`
read-modify-write race (a second invocation appending between the rotate's read and its
`os.replace`) is accepted. Audit is best-effort observability and a lost line under concurrent
invocation is non-fatal.

## 6. The `index` subcommand (REQ-IDX-01/02/03, REQ-OBS-02, REQ-PERF-02, REQ-SCALE-01)

`cmd_index` manages the derived store directly. It is wired into `build_parser()` as the
`index` subparser (spec `01` §2: `--rebuild --status --include-sources`). Exit codes follow the
`00` §7 taxonomy: `0` success, `1` domain error (`IndexError_`/`IndexUnavailableError`), `2`
argparse usage (handled by argparse before the handler runs).

```python
def cmd_index(args: argparse.Namespace) -> int:
    """Manage the derived FTS5 index store (REQ-IDX-01/02/03, REQ-OBS-02).

    Modes (mutually compatible flags; ``--status`` short-circuits before any write):
        * ``--status``: report freshness ONLY — open the index, read ``IndexStats`` from the
          current store (do NOT refresh/rebuild), print the freshness summary, exit 0. This is
          the read-only transparency mode (REQ-OBS-02): ``built_at`` (human time + "stale?"
          hint), indexed/skipped counts, and the stored scope. The store is not refreshed,
          but the exempt count itself is a recursive `rglob` over `sources/`/`maps/`
          (`_count_exempt_on_disk`, §4) — a bounded directory walk, the only vault access on
          this read-only path.
        * ``--rebuild``: full rebuild — ``_rebuild_index(conn, scope)`` (drop+recreate both
          tables, re-index every in-scope note from scratch, REQ-IDX-02). Prints the resulting
          ``IndexStats``. Use after a schema change or to recover a corrupt store.
        * default (no flag): incremental ``_refresh_index(conn, scope)`` — bring the store
          current (REQ-IDX-03) and print ``IndexStats``.

    ``scope`` is ``INDEX_SCOPE_SOURCES`` if ``--include-sources`` else ``INDEX_SCOPE_DEFAULT``
    (00 §6, REQ-IDX-04). Records one audit line (op="index", no query) on the write paths
    (§5) — ``--status`` does not audit (it is a pure read).

    Args:
        args: Namespace with ``rebuild`` (bool), ``status`` (bool), ``include_sources`` (bool).

    Returns:
        0 on success; 1 on ``IndexError_`` / ``IndexUnavailableError`` (mapped at the boundary).
    """
    scope = INDEX_SCOPE_SOURCES if args.include_sources else INDEX_SCOPE_DEFAULT
    try:
        conn = _open_index_or_rebuild()           # §6.1: open; one auto-rebuild on corruption
    except IndexUnavailableError as exc:          # FTS5-missing host — unrecoverable
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except IndexError_ as exc:                     # corruption survived the single rebuild
        print(f"error: {exc}", file=sys.stderr)
        return 1
    try:
        if args.status:
            stats = _read_stats(conn, scope)          # read-only, no refresh (REQ-OBS-02)
            _print_index_status(stats)
            return 0
        if args.rebuild:
            stats = _rebuild_index(conn, scope)
        else:
            stats = _refresh_index(conn, scope)
        _print_index_status(stats)
        _audit("index", None, stats.indexed, scope)
        return 0
    except IndexError_ as exc:
        # Open-time corruption already got its one auto-rebuild in _open_index_or_rebuild (§6.1);
        # an IndexError_ here is a mid-write/refresh SQL failure → report and fail (REQ-SCALE-01).
        print(f"error: {exc}", file=sys.stderr)
        return 1
    finally:
        conn.close()
```

`_rebuild_index` (owned here per `01` §3):

```python
def _rebuild_index(conn: sqlite3.Connection, scope: tuple[str, ...]) -> IndexStats:
    """Full rebuild: drop and recreate both tables, then index every in-scope note (REQ-IDX-02).

    Implements ``index --rebuild`` and the auto-rebuild-once recovery (tech-spec §7,
    REQ-SCALE-01). ``_drop_schema`` then ``_create_schema`` (re-establishing
    ``schema_version``), then delegates to ``_refresh_index`` against the empty store — every
    note is "new", so all are (re)indexed and secret notes are excluded afresh (REQ-IDX-05).
    Completes within a few seconds at personal scale (REQ-PERF-02).

    Args:
        conn: Open index connection.
        scope: The scope to index (00 §6).

    Returns:
        ``IndexStats`` for the freshly-built store.
    """
    _drop_schema(conn)
    _create_schema(conn)
    _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
    conn.commit()
    return _refresh_index(conn, scope)
```

Read-only status helpers:

```python
def _read_stats(conn: sqlite3.Connection, requested_scope: tuple[str, ...]) -> IndexStats:
    """Build ``IndexStats`` from the CURRENT store WITHOUT refreshing (``index --status``).

    refreshed/deleted are 0 (this run indexed nothing). indexed = COUNT(notes_fts);
    skipped_secret = COUNT(manifest WHERE excluded=1); skipped_exempt =
    ``_count_exempt_on_disk(stored_scope)``; built_at = ``meta.built_at`` (0.0 if never built);
    scope = the STORED ``meta.scope`` (what is actually indexed), not the requested one —
    REQ-OBS-02 reports reality.
    """
    indexed = conn.execute("SELECT COUNT(*) AS n FROM notes_fts").fetchone()["n"]
    secret = conn.execute(
        "SELECT COUNT(*) AS n FROM manifest WHERE excluded = 1"
    ).fetchone()["n"]
    stored_scope_raw = _meta_get(conn, "scope")
    stored_scope = tuple(stored_scope_raw.split(TAG_DELIM)) if stored_scope_raw else requested_scope
    built_at = float(_meta_get(conn, "built_at") or "0.0")
    return IndexStats(
        indexed=indexed, refreshed=0, deleted=0,
        skipped_exempt=_count_exempt_on_disk(stored_scope), skipped_secret=secret,
        built_at=built_at, scope=stored_scope,
    )

def _print_index_status(stats: IndexStats) -> None:
    """Print the human freshness summary to stdout (REQ-OBS-02). Stable, parseable lines.

    The ``(refreshed N, removed M this run)`` parenthetical on the ``built:`` line is printed
    ONLY when this invocation actually refreshed/removed something — i.e. it is OMITTED when
    ``stats.refreshed == 0 and stats.deleted == 0``. This keeps the read-only ``index --status``
    path (where ``_read_stats`` hardcodes ``refreshed=0, deleted=0``) from printing a misleading
    "(refreshed 0, removed 0 this run)" that implies a refresh ran (matches the §8 ``--status``
    example).

    Example (refresh/rebuild path — counts present):
        index: 42 notes indexed  (scope: inbox,notes,archive)
        built: 2026-06-20T14:03:11Z  (refreshed 3, removed 1 this run)
        skipped: 3 exempt (sources/maps), 1 secret (sensitivity:secret)

    Example (``--status`` read-only path — parenthetical omitted):
        index: 42 notes indexed  (scope: inbox,notes,archive)
        built: 2026-06-20T14:03:11Z
        skipped: 3 exempt (sources/maps), 1 secret (sensitivity:secret)

    ``built_at == 0.0`` (never built) prints ``built: never`` so the operator sees an unbuilt
    store rather than a 1970 epoch.
    """
```

### 6.1 `_open_index_or_rebuild` — shared open path with auto-rebuild-once (REQ-SCALE-01, tech-spec §7)

The one-retry corruption recovery is factored into a single named helper (owned here per `01`
§3) so `cmd_index`, `cmd_recall` (spec `03` §2), and `cmd_eval` (spec `05` §3) all obtain a
connection the same way and the auto-rebuild behavior is realized in exactly one place rather
than re-described per command:

```python
def _open_index_or_rebuild() -> sqlite3.Connection:
    """Open the index, auto-rebuilding **once** on corruption (REQ-SCALE-01, tech-spec §7).

    The shared open path for ``cmd_index``/``cmd_recall``/``cmd_eval``. Tries ``_open_index()``;
    if it raises ``IndexError_`` from a *corrupt* store, the disposable DB file (REQ-IDX-02) is
    deleted and ``_open_index()`` is retried **once** against the now-absent path — which
    recreates an empty, schema-current store. The caller's subsequent ``_refresh_index``
    repopulates it. If the single retry still raises ``IndexError_``, it propagates to the
    command boundary → exit ``1``. ``IndexUnavailableError`` (FTS5-missing host) is NOT corruption
    and is never retried — it propagates directly.

    NOTE: the handler ordering is load-bearing — ``IndexUnavailableError`` *subclasses*
    ``IndexError_`` (00 §7), so it MUST be caught and re-raised before the corruption branch,
    or an FTS5-missing host would have its DB wrongly deleted and reopened.
    """
    try:
        return _open_index()
    except IndexUnavailableError:
        raise                                     # FTS5 missing — not corruption, never retried
    except IndexError_:
        _index_path().unlink(missing_ok=True)   # discard corrupt, disposable DB (REQ-IDX-02)
        return _open_index()                      # fresh empty store; IndexError_ here → exit 1
```

The index is disposable (REQ-IDX-02), so discarding a corrupt DB loses no authority. This is the
only place the delete-and-rebuild-once policy lives; both this document's `cmd_index` and spec
`03`'s `cmd_recall` call `_open_index_or_rebuild()` (not bare `_open_index()`).

## 7. Error handling summary

| Operation | Failure | Handling | Exit |
|---|---|---|---|
| `_assert_fts5` | SQLite lacks FTS5 | raise `IndexUnavailableError` → boundary message | 1 |
| `_open_index` | DB open / corruption | raise `IndexError_` (after attempting schema rebuild) | 1 |
| `_open_index_or_rebuild` | corrupt store at open | delete disposable DB, retry `_open_index` once (§6.1); propagate `IndexError_` if still corrupt | 1 |
| `_indexable_notes` / `_refresh_index` | per-note read/parse failure | skip-with-stderr-warning, never abort (mirrors `_iter_recall_notes`, 00 §7) | 0 |
| `_file_sha256` | unreadable file | caller (`_refresh_index`) skips-with-warning | 0 |
| `_index_one` / SQL layer | `sqlite3.Error` mid-write | propagate → `IndexError_` at boundary | 1 |
| `_audit` / `_rotate_audit` | log I/O / rotation failure | warn to stderr, best-effort, never raise (observability is non-fatal; vault untouched) | 0 |
| `cmd_index` | `IndexError_` / `IndexUnavailableError` | stderr message, no traceback | 1 |

The vault is **never written** by any helper in this document — only `.cache/fts5/index.db`
and `.cache/fts5/audit.log` are mutated (REQ-SEC-03 / `00` §5).

## 8. Example usage

```bash
# Build / refresh the index over lifecycle folders (default scope, OQ-1).
$ python3 tools/memory.py index
index: 42 notes indexed  (scope: inbox,notes,archive)
built: 2026-06-20T14:03:11Z  (refreshed 42, removed 0 this run)
skipped: 3 exempt (sources/maps), 1 secret (sensitivity:secret)

# Include the exempt provenance folders (REQ-IDX-04).
$ python3 tools/memory.py index --include-sources
index: 48 notes indexed  (scope: inbox,notes,archive,sources,maps)
...
skipped: 0 exempt (sources/maps), 1 secret (sensitivity:secret)

# Report freshness only — no refresh, no rebuild (REQ-OBS-02).
$ python3 tools/memory.py index --status
index: 42 notes indexed  (scope: inbox,notes,archive)
built: 2026-06-20T14:03:11Z
skipped: 3 exempt (sources/maps), 1 secret (sensitivity:secret)

# Full rebuild after a schema bump or corruption (REQ-IDX-02, REQ-SCALE-01).
$ python3 tools/memory.py index --rebuild
```

After a `capture` adds a note, the next `recall` (which calls `_refresh_index` first) reflects
it with no manual reindex (SC-7) — the audit log gains one `{"op":"index"|"recall", ...}` line
with the query stored only as `q_sha256`.

## 9. Dependencies

**Implemented first (this doc binds to):**
- `00-core-definitions.md` — `IndexRow`, `IndexStats`, `AuditRecord` (§3); the schema DDL (§4);
  `_cache_dir`/`_index_path`/`_audit_path` (§5); `SCHEMA_VERSION`, `TOKENIZER`,
  `INDEX_SCOPE_DEFAULT`, `INDEX_SCOPE_SOURCES`, `TAG_DELIM`, `AUDIT_MAX_BYTES`,
  `AUDIT_KEEP_LINES` (§6); `IndexError_`, `IndexUnavailableError`, exit-code taxonomy (§7);
  `_note_sensitivity`, `_note_conflicts_with` (§2).
- `01-architecture-layout.md` — the owned-helper inventory (§3), CLI wiring of the `index`
  subparser into `build_parser()` (§2), and the `.cache/fts5/` derived-artifact layout (§4).

**Binds to existing `tools/memory.py` (reused, none redefined):** `repo_root`, `vault_root`,
`parse_note` → `ParsedNote`, `extract_h1`, `_first_status`, `_normalize_status`, `_display_path`,
`RECALL_FOLDERS`, `EXEMPT_FOLDERS`. (`_normalize_status` is consumed by the recall query path,
not here; listed because the scope/status story spans both docs.)

**Consumed by (these docs call into this store):**
- `03-recall-and-ranking.md` — `cmd_recall` calls `_open_index_or_rebuild` + `_refresh_index` before
  `_fts_search`, and calls `_audit("recall", query, len(hits), scope)` after rendering. The
  recall query joins `notes_fts` ↔ `manifest` (this doc's tables) and relies on the
  delimiter-bounded `manifest.tags` (§3.3) for exact `--tag` membership.
- `04-conflict-detection.md` — `_detect_conflicts` reads `manifest.conflicts_with` / `manifest.theme`
  (this doc's columns) populated by `_build_index_row`.
- `05-eval-and-seed-corpus.md` — `cmd_eval` calls `_refresh_index` and `_audit("eval", ...)`;
  the negative-memory eval (SC-3) asserts the planted `sensitivity: secret` note has `excluded=1`
  in `manifest` and **no** `notes_fts` row (this doc's REQ-IDX-05 enforcement).

**Runtime:** Python 3.10–3.12, stdlib only (`sqlite3`+FTS5, `hashlib`, `json`, `time`, plus
memory.py's existing imports). No third-party packages, no install, no network (C-1/C-2/SC-8).

## 10. Verification

- [ ] `_assert_fts5` raises `IndexUnavailableError` (not a bare `OperationalError`) on a build
      without FTS5; on a normal CI host it passes silently.
- [ ] `_open_index` creates `meta`/`manifest`/`notes_fts` on a fresh DB under `PAIOS_REPO_ROOT`'s
      temp tree (never the real `.cache/`); a fresh DB gets `meta.schema_version == SCHEMA_VERSION`.
- [ ] Writing a stored `schema_version` != `SCHEMA_VERSION` then calling `_open_index` drops and
      recreates the schema (REQ-SCALE-01) — no stale-schema crash.
- [ ] `_indexable_notes(INDEX_SCOPE_DEFAULT)` walks `inbox/notes/archive` only and skips
      `README.md`; `INDEX_SCOPE_SOURCES` additionally walks `sources/maps` (REQ-IDX-04).
- [ ] `_build_index_row` stores `tags`/`theme` delimiter-bounded (`|t|t|`); `--tag theme/memory`
      matches `theme/memory` but NOT `theme/memory-v2` via the recall query (spec 03 §4 guard).
- [ ] A note with `sensitivity: secret` lands in `manifest` with `excluded = 1` and produces NO
      `notes_fts` row; its body/title/tags appear nowhere in `notes_fts` (REQ-IDX-05/REQ-SEC-02,
      SC-3). Removing the secret marker and re-refreshing then indexes it (DELETE-before in
      `_index_one`).
- [ ] Adding / changing / deleting a note and re-running `_refresh_index` reflects the change in
      `notes_fts` on the next query (SC-7); the stat fast-path makes an unchanged re-refresh a
      no-op (`refreshed == 0`, REQ-PERF-02).
- [ ] Toggling `--include-sources` between refreshes adds then prunes the `sources/maps` rows via
      reconciliation; `meta.scope` reflects the active scope (REQ-IDX-04).
- [ ] `index --status` prints freshness WITHOUT mutating the store (`built_at`/counts unchanged
      across two `--status` calls) (REQ-OBS-02); `index --rebuild` rebuilds from empty.
- [ ] The audit log at `_audit_path()` contains one JSONL line per write op with `q_sha256`
      (hash, never plaintext) and no note content; an unwritable log warns but does not fail the
      command (REQ-OBS-01, best-effort).
- [ ] `_rotate_audit` truncates to `AUDIT_KEEP_LINES` once the file exceeds `AUDIT_MAX_BYTES`,
      atomically (no corruption mid-rotation) (REQ-OBS-01 bounded-growth).
- [ ] No third-party import anywhere in the helpers (grep clean) (C-1/SC-8); the vault is never
      written — only `.cache/fts5/*` (REQ-SEC-03).
