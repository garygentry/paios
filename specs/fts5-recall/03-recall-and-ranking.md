# 03 — Recall & Ranking (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> The **query-time half** of fts5-recall: the rewritten `cmd_recall` pipeline, the FTS5
> MATCH-joined-to-manifest search, the query sanitizer, the freshness/retention ranking,
> the human + `--json` renderers, and the empty/malformed/no-match graceful path. Binds to
> the types, constants, schema, and error model in `00-core-definitions.md`; sits on the
> indexer and audit helpers in `02-index-store.md`; and **calls** the conflict
> detector specified in `04-conflict-detection.md` (it does not implement conflict logic).
> All code is **Python 3 stdlib-only** (C-1/SC-8) inside the single file `tools/memory.py`
> (no internal package — the single-file convention of `specs/bootstrap/02-memory-cli.md`
> §0.2 is preserved).
>
> **Parity is the regression-critical contract of this doc.** The existing
> `tools/memory.py` `cmd_recall` (L502), `_passes_filters` (L570), `_normalize_status`
> (L613), `_first_status` (L627), and `_display_path` (L639) are the **byte-for-byte
> baseline** for `--tag`/`--type`/`--status` behavior. This rewrite preserves them by
> construction (§2, §3); see the §9 parity guard.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-RECALL-01 | Ranked: hits ordered by relevance, most relevant first | 5 (`_rank_hits`) |
| REQ-RECALL-02 | Cited: each hit has path + H1 title + matched snippet | 6 (renderers), 7 (`_make_snippet`) |
| REQ-RECALL-03 | `--tag`/`--type`/`--status` filter parity (regression-critical) | 2, 3 (`_fts_search`), 9 (parity guard) |
| REQ-RECALL-04 | Human-readable default + opt-in `--json` machine output | 6 (both renderers) |
| REQ-RECALL-05 | No-match / empty / malformed graceful, exit 0 always | 2, 3 (empty MATCH), 4 (sanitizer), 8 |
| REQ-QUAL-01 | Freshness: status weighting + `[stale]` archived marker | 5 (`_status_weight`, `MARKER_STALE`) |
| REQ-QUAL-03 | Retention: seed-age decay + `[aged]` + `--include-aged` | 5 (`_seed_age_penalty`, `MARKER_AGED`) |
| REQ-OBS-02 | Operational transparency footer (freshness + indexed/skipped) | 6 (`_render_hits_human` footer to stderr) |
| REQ-PERF-01 | Sub-500 ms recall including refresh | 2 (pipeline budget), 5 (in-Python rank) |
| REQ-SEC-02 | Query-time secret filter (defense-in-depth) | 3 (`_fts_search` `sensitivity` predicate) |

> **Conflict markers (REQ-QUAL-02)** appear in rendered output but are **produced by**
> `_detect_conflicts`, specified in `04-conflict-detection.md`. This doc only calls it in
> the pipeline (§2) and renders the markers it returns (§6). It does not define the
> detection heuristic.

## 1. Scope & Dependencies of This Document

| Owns (specified here) | Defers to |
|---|---|
| `cmd_recall` pipeline wiring (§2) | `_open_index_or_rebuild` / `_refresh_index` / `_audit` → `02-index-store.md` |
| `_fts_search` MATCH+manifest join (§3) | schema (`manifest`, `notes_fts`) → `00-core-definitions.md` §4 |
| `_sanitize_match` (§4) | `Hit` / `RankedHit` / `RecallQuery` types → `00-core-definitions.md` §3 |
| `_rank_hits`, `_status_weight`, `_seed_age_penalty` (§5) | `STATUS_WEIGHTS`, `SEED_DECAY_DAYS`, markers → `00-core-definitions.md` §6 |
| `_render_hits_human`, `_render_hits_json` (§6) | `_detect_conflicts` → `04-conflict-detection.md` |
| `_make_snippet` (§7) | `_normalize_status`, `_display_path` → existing `memory.py` |
| Empty/malformed/no-match handling (§8) | |

All shared types are **referenced, not redefined**. Where a signature names `Hit`,
`RankedHit`, `RecallQuery`, `IndexStats`, or a `MARKER_*`/`STATUS_WEIGHTS`/`SEED_DECAY_DAYS`
constant, it is the `00-core-definitions.md` definition inlined into `memory.py`.

## 2. `cmd_recall(args)` — the rewritten pipeline (REQ-RECALL-01..05, REQ-PERF-01)

`cmd_recall`'s **signature and exit semantics are preserved** (it still takes the argparse
`Namespace` and returns an `int` exit code; recall always "ran" → exit `0`, even on no
match or malformed input — `00-core-definitions.md` §7, REQ-RECALL-05). Only the body is
replaced: the substring scan (`_iter_recall_notes`/`_matches_query`, `memory.py` L543/L597)
is retired in favor of the FTS5 pipeline.

```python
def cmd_recall(args: argparse.Namespace) -> int:
    """Search the vault via the FTS5 index and print ranked, cited hits.

    The query-time pipeline (this doc's subject):

      1. _refresh_index()  — reconcile the derived index to the vault first, so a
         query never runs against a stale index (REQ-IDX-03; spec 02 §3). Returns
         an IndexStats for the transparency footer (REQ-OBS-02).
      2. Build a RecallQuery from args (this fn) — the positional QUERY plus the
         --tag/--type/--status parity filters and --json/--include-sources/
         --include-aged flags. --status is normalized via the REUSED
         _normalize_status (byte-for-byte today's behavior, REQ-RECALL-03).
      3. _fts_search(conn, q)  -> list[Hit]   — sanitized MATCH joined to the
         manifest filter predicates (§3). Secret rows are filtered here too
         (REQ-SEC-02, defense-in-depth).
      4. _rank_hits(hits, q)   -> list[RankedHit]  — status weighting + seed-age
         decay + [stale]/[aged] markers, descending sort (§5).
      5. _detect_conflicts(ranked) -> list[RankedHit]  — appends conflict markers
         (spec 04). Pass-through here; this doc does not define the heuristic.
      6. Render: _render_hits_json(ranked) if args.json else
         _render_hits_human(ranked, stats) (§6).
      7. _audit("recall", q.query, len(ranked), stats.scope)  — hashed-query audit
         line (REQ-OBS-01; spec 02 §5).

    Exit code is ALWAYS 0 (recall ran; no-match/empty/malformed are normal,
    REQ-RECALL-05). The index is opened via _open_index_or_rebuild() (spec 02 §6.1,
    shared with cmd_index): on IndexError_ corruption it deletes the disposable DB
    file and retries _open_index() ONCE (recreating an empty store; the subsequent
    _refresh_index repopulates it) — so a one-time auto-rebuild ALWAYS precedes any
    non-zero exit. Only if that single retry still raises does it fail with exit 1
    (REQ-SCALE-01; tech-spec §7). IndexUnavailableError (FTS5 missing — NOT corruption)
    is not recoverable by rebuild and escapes to exit 1 directly at the command
    boundary (00 §7).

    Args:
        args: argparse Namespace with: query (str | None), tag (str | None),
            type (str | None), status (str | None), json (bool),
            include_sources (bool), include_aged (bool).

    Returns:
        Process exit code 0 (recall always "ran").
    """
```

**Reference body (normative behavior, not the only valid spelling):**

```python
    scope = INDEX_SCOPE_SOURCES if args.include_sources else INDEX_SCOPE_DEFAULT
    try:                                      # spec 02 §6.1: open; on IndexError_
        conn = _open_index_or_rebuild()       # corruption, delete the DB + reopen
                                              # ONCE (empty store; _refresh_index
                                              # repopulates). If the open still fails
                                              # (corruption survives the rebuild, or
                                              # FTS5-missing IndexUnavailableError),
                                              # print a clean "error: ..." and return
                                              # exit 1 — matching cmd_index/cmd_eval,
                                              # never leaking a traceback (REQ-SCALE-01).
    except IndexUnavailableError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except IndexError_ as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    try:
        stats = _refresh_index(conn, scope)   # spec 02 §3 -> IndexStats (REQ-IDX-03)

        q = RecallQuery(
            query=(args.query or None),
            tag=args.tag,
            note_type=args.type,
            status=(_normalize_status(args.status) if args.status else None),  # REUSED
            as_json=bool(args.json),
            include_sources=bool(args.include_sources),
            include_aged=bool(args.include_aged),
        )

        hits = _fts_search(conn, q)           # §3 -> list[Hit]
        ranked = _rank_hits(hits, q)          # §5 -> list[RankedHit] (sorted desc)
        ranked = _detect_conflicts(ranked)    # spec 04 (markers only)

        if q.as_json:
            _render_hits_json(ranked)         # §6 -> stdout JSON array
        else:
            _render_hits_human(ranked, stats) # §6 -> stdout hits + stderr footer

        _audit("recall", q.query, len(ranked), stats.scope)   # spec 02 §5
    finally:
        conn.close()
    return 0
```

**Parity preserved by construction (REQ-RECALL-03):** the `RecallQuery` carries the same
three filters as today's `_passes_filters`, applied in §3's SQL with identical semantics
(`--type` exact equality, `--status` normalized-tag membership, `--tag` exact
list-membership). The positional `QUERY` stays optional (`None`/empty ⇒ filter-only mode,
§8). No flag is dropped, so retiring the substring engine is not a user-visible regression.

**Performance budget (REQ-PERF-01 / SC-6, < 500 ms):** the refresh step (§step 1) is the
dominant cost; on an unchanged vault it is `stat()`-only (spec `02` §3 stat fast-path). The
FTS5 MATCH is sub-millisecond at personal scale, and ranking/conflict/render are linear in
the (small) candidate set — all in-process, no network (REQ-SEC-01). The whole pipeline is
single-pass; there is no second vault walk.

## 3. `_fts_search(conn, q)` → `list[Hit]` (REQ-RECALL-03, REQ-SEC-02)

Issues the **exact** join SQL from tech-spec §3.2: the relevance `MATCH` runs against
`notes_fts`; every filter and exclusion predicate lives in `manifest`; the two are combined
**in SQL by joining on `path`** (so FTS5 ranks only surviving rows — a Python post-filter
that ranked-then-dropped would corrupt any later result cap).

```python
def _fts_search(conn: sqlite3.Connection, q: RecallQuery) -> list[Hit]:
    """Run the recall query: FTS5 MATCH joined to manifest filter predicates.

    Builds the candidate set per tech-spec §3.2. When q.query is empty/whitespace
    the MATCH clause is OMITTED ENTIRELY (filter-only list mode, §8) — there is no
    "match nothing" sentinel; the SELECT degrades to a manifest scan over notes_fts
    rows. A non-empty query is run through _sanitize_match (§4) first, so user
    punctuation can never raise sqlite3.OperationalError; as a backstop, a MATCH
    that still errors is caught and returns [] (no results), never crashes
    (REQ-RECALL-05).

    Filter predicates (all bound parameters, never string-interpolated):
      --type   : m.type   = :type            (exact, parity with _passes_filters)
      --status : m.status = :status          (already normalized in RecallQuery)
      --tag    : m.tags LIKE '%|'||:tag||'|%' (DELIMITER-BOUNDED exact membership,
                 00 §6 TAG_DELIM — explicitly NOT a substring of tag text)

    Secret/exclusion (REQ-SEC-02, defense-in-depth — both layers, even on a stale
    or hand-edited index):
      m.excluded = 0
      AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')

    Args:
        conn: open index connection (spec 02 §2).
        q: the parsed RecallQuery (00 §3).

    Returns:
        list[Hit] — one per surviving row, carrying bm25 (lower == more relevant;
        UNRANKED here) plus the manifest metadata the ranker (§5) and conflict
        detector (spec 04) need. Empty list on no match or caught MATCH error.
    """
```

**The SQL (reproduced exactly from tech-spec §3.2):**

```sql
SELECT f.path,
       bm25(notes_fts)        AS score,         -- lower == more relevant (C-7: verify sign)
       m.title, m.type, m.status, m.created,
       m.tags, m.theme, m.conflicts_with,
       <snippet expr>         AS snippet         -- §7, only when MATCH present
FROM notes_fts f JOIN manifest m ON m.path = f.path
WHERE notes_fts MATCH :match              -- THIS WHOLE LINE OMITTED when QUERY is empty (§8)
  AND m.excluded = 0                       -- secret notes never reach FTS; belt-and-braces
  AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')   -- query-time secret floor (REQ-SEC-02)
  AND (:type   IS NULL OR m.type   = :type)                  -- --type parity
  AND (:status IS NULL OR m.status = :status)                -- --status parity (normalized)
  AND (:tag    IS NULL OR m.tags LIKE '%|' || :tag || '|%')  -- --tag exact membership (00 §6)
;
```

**Two assembled forms** (the MATCH clause and the `bm25`/`snippet` columns are present iff
the query is non-empty):

- *Query present:* the SQL above verbatim. `ORDER BY` is **not** applied in SQL — ranking is
  done in Python (§5) so freshness/retention weighting can re-order beyond raw bm25.
- *Query empty (§8):* drop the `WHERE notes_fts MATCH :match` line and the `bm25`/`snippet`
  columns; select `manifest` rows joined to `notes_fts` (so secret-excluded rows still drop),
  with `score = 0.0` and `snippet` = leading-body fallback (§7). The same `excluded` /
  `sensitivity` / `--type` / `--status` / `--tag` predicates apply.

**`--tag` exact-membership demonstration (REQ-RECALL-03 regression guard).** `manifest.tags`
is stored **delimiter-bounded** as `|theme/memory|status/stable|` (`00-core-definitions.md`
§6, `TAG_DELIM = "|"`). The predicate `m.tags LIKE '%|' || :tag || '|%'` with `:tag =
"theme/memory"` matches `…|theme/memory|…` but **never** `…|theme/memory-v2|…`, because the
trailing bound `|` is absent after `theme/memory` in the `-v2` form:

| Stored `manifest.tags` | `--tag theme/memory` LIKE `'%|theme/memory|%'` | Match? |
|---|---|---|
| `\|theme/memory\|status/stable\|` | bounded `\|theme/memory\|` present | ✅ yes |
| `\|theme/memory-v2\|status/seed\|` | `\|theme/memory\|` NOT present (`-v2\|` follows) | ❌ no |

This reproduces today's `_passes_filters` semantics (`tag in note.tags` over a parsed list —
exact element membership, `memory.py` L588), now expressed in SQL. The FTS-tokenized
`notes_fts.tags` column exists **only** so tag text contributes to free-text `MATCH`; it is
never used for `--tag` filtering.

**Binding discipline (REQ-SEC-03 hardening).** Every filter value is a **bound parameter**
(`:type`, `:status`, `:tag`, `:match`) — never f-string-interpolated into SQL. The `--tag`
delimiter bounds are concatenated in SQL (`'%|' || :tag || '|%'`), keeping `:tag` a single
bound value (no injection surface).

**Error handling:**

- `sqlite3.OperationalError` on MATCH (a malformed FTS expression the sanitizer did not
  fully neutralize) → **caught**, logged at debug, return `[]` (treated as no-results,
  REQ-RECALL-05). Recall never crashes.
- `sqlite3.DatabaseError` / corruption → propagates to `_open_index_or_rebuild`'s single
  auto-rebuild-then-fail path (spec `02` §6; `00-core-definitions.md` §7), exit 1 only if
  the one rebuild still fails.
- No rows → returns `[]` (a normal outcome, rendered as "no results" / `[]` in §6).

## 4. `_sanitize_match(query)` — neutralize FTS5 operators (REQ-RECALL-05, §8)

```python
def _sanitize_match(query: str) -> str:
    """Turn a free-text query into a safe FTS5 MATCH expression.

    Splits the query on whitespace and wraps EACH token as a quoted FTS5 string
    literal ("tok"), with any embedded double-quote doubled per FTS5 string rules
    (sqlite.org/fts5.html — C-7). Quoting neutralizes FTS5 operators (AND/OR/NOT,
    NEAR, column filters `:`, prefix `*`, parentheses, `-`), so arbitrary user
    punctuation is treated as literal search terms and can NEVER raise
    sqlite3.OperationalError. Tokens are joined by a space (implicit AND-of-terms,
    matching today's "all words present" intuition closely enough for v1).

    Returns "" for an empty/whitespace query; the caller (§3) then OMITS the MATCH
    clause entirely (filter-only mode, §8) rather than passing an empty MATCH
    (which FTS5 rejects).

    This is the FIRST line of defense; _fts_search (§3) ALSO catches any residual
    OperationalError as a backstop -> no-results (defense in depth, never crashes).

    Args:
        query: the raw positional QUERY string (may be empty/whitespace/punctuation).

    Returns:
        An FTS5 MATCH expression (e.g. '"routing" "policy"'), or "" when the query
        has no tokens.
    """
    tokens = query.split()                    # whitespace split; drops empty tokens
    if not tokens:
        return ""
    quoted = ['"' + t.replace('"', '""') + '"' for t in tokens]
    return " ".join(quoted)
```

**Examples:**

| Raw query | `_sanitize_match` output | Effect |
|---|---|---|
| `routing policy` | `"routing" "policy"` | both terms required |
| `C++ (notes)` | `"C++" "(notes)"` | punctuation is literal — no FTS syntax error |
| `status:seed OR x` | `"status:seed" "OR" "x"` | `OR`/`:` neutralized, treated as words |
| `   ` (whitespace) | `""` | → MATCH omitted, filter-only mode (§8) |

**Stable vs volatile (REQ-MAINT-01):** *Stable principle* — a crafted query never crashes
recall (sanitize + backstop catch). *Volatile detail* — the exact token grammar
(quote-per-token, implicit-AND); a future version may add quoted-phrase or prefix support
without changing the no-crash contract.

## 5. Ranking — `_rank_hits(hits, q)` → `list[RankedHit]` (REQ-RECALL-01, REQ-QUAL-01/03)

Final score, computed in Python over the FTS5 candidate set (tech-spec §3.6):

```
relevance = -bm25(notes_fts)                       # negate: SQLite bm25 lower == more relevant
score     = relevance * status_weight(status) - seed_age_penalty(status, created)
```

> **C-7 verify-at-implementation:** the **sign of `bm25()`** (this doc assumes lower ==
> more relevant, so we negate) MUST be confirmed against the live FTS5 docs
> (https://sqlite.org/fts5.html) at implementation time — it is the most likely point of
> drift. A unit test asserting a known-relevant note outranks a marginal one (spec `06`)
> pins the convention.

```python
def _rank_hits(hits: list[Hit], q: RecallQuery) -> list[RankedHit]:
    """Score, mark, filter, and sort the FTS candidate set (tech-spec §3.6).

    For each Hit:
      relevance        = -hit.bm25                         (higher == better)
      weight           = _status_weight(hit.status)        (freshness, REQ-QUAL-01)
      penalty, markers = _seed_age_penalty(hit.status, hit.created)  (retention, REQ-QUAL-03)
      score            = relevance * weight - penalty
      markers          += (MARKER_STALE,) if status == "status/archived"  (REQ-QUAL-01)

    Empty-query mode (q.query is None): hit.bm25 is 0.0 for every row (§3), so
    relevance is uniform and ranking is BY STATUS WEIGHT ONLY (current-over-stale
    ordering still holds — parity with today's bare recall + the freshness mandate).

    Retention filter (REQ-QUAL-03): a hit that earned MARKER_AGED is EXCLUDED from
    the result unless q.include_aged is True (then it is kept, demoted, and shown
    with the [aged] marker). Aged exclusion happens AFTER scoring so the marker is
    known.

    Sort: DESCENDING by score (most relevant first, REQ-RECALL-01). Ties broken by
    path (ascending) for determinism (so eval ordering is a stable pass/fail).

    Args:
        hits: raw candidates from _fts_search (§3), unranked.
        q: the RecallQuery (only q.include_aged consulted here; filters were
           already applied in SQL).

    Returns:
        list[RankedHit], descending by score. Markers do NOT yet include conflict
        flags — those are appended by _detect_conflicts (spec 04) downstream.
    """
    ranked: list[RankedHit] = []
    for h in hits:
        relevance = -h.bm25
        weight = _status_weight(h.status)
        penalty, age_markers = _seed_age_penalty(h.status, h.created)
        score = relevance * weight - penalty
        markers = list(age_markers)
        if h.status == "status/archived":
            markers.append(MARKER_STALE)
        if MARKER_AGED in markers and not q.include_aged:
            continue                                   # hidden by default (REQ-QUAL-03)
        ranked.append(RankedHit(hit=h, score=score, markers=tuple(markers)))
    ranked.sort(key=lambda r: (-r.score, r.hit.path))  # desc score, then path asc
    return ranked
```

```python
def _status_weight(status: str | None) -> float:
    """Return the freshness rank multiplier for a status tag (REQ-QUAL-01).

    Looks up STATUS_WEIGHTS (00 §6): stable/open=1.0, developing=0.8, seed=0.6,
    archived=0.3. An unknown or absent status returns DEFAULT_STATUS_WEIGHT (0.6) —
    conservative, treats it like a working-tier note. All values are VOLATILE
    (REQ-MAINT-01, tunable once the seed corpus exists — Q-T1).

    Args:
        status: the note's first status/* tag (00 IndexRow.status), or None.

    Returns:
        The multiplier in (0, 1]. Current notes thus outrank superseded ones, so a
        status/archived hit never outranks the status/stable note that superseded
        it at equal relevance (REQ-QUAL-01 / SC-5a).
    """
    if status is None:
        return DEFAULT_STATUS_WEIGHT
    return STATUS_WEIGHTS.get(status, DEFAULT_STATUS_WEIGHT)
```

```python
def _seed_age_penalty(status: str | None, created: str | None) -> tuple[float, tuple[str, ...]]:
    """Compute the seed-decay demotion + [aged] marker for a note (REQ-QUAL-03).

    A working-tier note (status == "status/seed") whose age exceeds SEED_DECAY_DAYS
    (00 §6, default 30) is DEMOTED (a large fixed penalty) and tagged MARKER_AGED,
    so unbounded undistilled seeds stop ranking as if durable. _rank_hits then
    HIDES aged hits unless --include-aged (REQ-QUAL-03). Non-seed notes and fresh
    seeds incur no penalty and no marker.

    Age = datetime.date.today() - date.fromisoformat(created).
      NOTE (test determinism): date.today() makes this clock-dependent. Tests pin
      it by writing the seed note's `created` relative to a fixed offset (the seed
      corpus uses a `created` well past SEED_DECAY_DAYS so the pair is a stable
      pass/fail — spec 06). A malformed/absent `created` yields NO penalty (treated
      as undated => not provably aged; conservative, never wrongly hides a note).

    Args:
        status: the note's first status/* tag, or None.
        created: frontmatter `created` (YYYY-MM-DD), or None.

    Returns:
        (penalty, markers): penalty is 0.0 with empty markers for non-aged notes,
        or (SEED_AGE_PENALTY, (MARKER_AGED,)) for an aged seed. SEED_AGE_PENALTY is
        a module constant large enough to sink the hit below any fresh peer
        (volatile; see note).
    """
    if status != "status/seed" or not created:
        return 0.0, ()
    try:
        age_days = (datetime.date.today() - datetime.date.fromisoformat(created)).days
    except ValueError:
        return 0.0, ()                          # unparsable created => not provably aged
    if age_days > SEED_DECAY_DAYS:
        return SEED_AGE_PENALTY, (MARKER_AGED,)
    return 0.0, ()
```

> **`SEED_AGE_PENALTY`** is defined centrally in `00-core-definitions.md` §6 (`= 1000.0`,
> marked **volatile**, REQ-MAINT-01) — chosen large enough that an aged seed always sorts
> below any fresh peer when `--include-aged` keeps it visible. Its exact value is tuned with
> the seed corpus (Q-T1); the **stable principle** is "an aged seed is demoted below fresh
> notes and is hidden by default."

> **Producer↔consumer contract (03 → 04, V-005):** The ranker does not carry note
> bodies forward; `Hit` has no body field. The conflict heuristic (`04-conflict-detection.md`
> §3.3) re-reads bodies on demand via `parse_note(repo_root()/hit.path).body` for the small
> durable-tier pair set (read-only, REQ-SEC-03).

**Worked example (SC-5a freshness ordering).** Two notes on one topic match a query: a
current `status/stable` note (`relevance = 2.0`, `weight = 1.0` → `score = 2.0`) and a
superseded `status/archived` note (`relevance = 2.2`, `weight = 0.3` → `score = 0.66`,
`+[stale]`). Despite the archived note's *higher raw relevance*, the stable note outranks it
and the archived hit renders `[stale]` (REQ-QUAL-01).

## 6. Output — `_render_hits_human` & `_render_hits_json` (REQ-RECALL-02/04, REQ-OBS-02)

Both renderers consume the same `list[RankedHit]` (post-conflict-detection) so the human and
machine forms carry identical hits (REQ-RECALL-04, no scraping).

### 6.1 Human (default) — stdout hits + stderr transparency footer

```python
def _render_hits_human(ranked: list[RankedHit], stats: IndexStats) -> None:
    """Print ranked cited hits to stdout and a transparency footer to stderr.

    Per hit (one block, REQ-RECALL-02 — path + H1 title + matched snippet):
        {repo-relative-path}  — {title}  [{status}]{markers}
            «matched» snippet excerpt … (indented)
    where {markers} renders any of: [stale] [aged] ⚠ conflict / ⚠ possible conflict
    (from RankedHit.markers; conflict markers added by spec 04). Status renders as
    today ('?' when absent — parity with cmd_recall L534). Path uses the stored
    repo-relative form (manifest.path; equivalent to _display_path of the abs path).

    No-match: print "no results" to STDERR (recall ran; REQ-RECALL-05), nothing to
    stdout, so a piped consumer sees clean/empty stdout.

    Transparency footer (REQ-OBS-02), to STDERR (keeps stdout pipe-clean) — one
    line summarizing index freshness + indexed/skipped counts from IndexStats:
        index: {indexed} notes (refreshed {refreshed}, built {built_at:human}); \
        skipped {skipped_exempt} exempt, {skipped_secret} secret; scope={scope}
    This is default-ON (REQ-OBS-02): the operator always sees when the index last
    refreshed and what was excluded (exempt / secret).

    Args:
        ranked: scored, marked hits (descending; markers final).
        stats:  IndexStats from _refresh_index (spec 02 §3) for the footer.

    Returns:
        None (writes stdout + stderr; exit code is the caller's, always 0).
    """
```

Marker rendering map (from `00-core-definitions.md` §6 constants):

| `RankedHit.markers` member | Rendered token | Source |
|---|---|---|
| `MARKER_STALE` (`"stale"`) | `[stale]` | §5 (archived) |
| `MARKER_AGED` (`"aged"`) | `[aged]` | §5 (aged seed) |
| `MARKER_CONFLICT` (`"conflict"`) | `⚠ conflict` | `04-conflict-detection.md` |
| `MARKER_POSSIBLE_CONFLICT` (`"possible-conflict"`) | `⚠ possible conflict` | `04-conflict-detection.md` |

### 6.2 Machine — `--json` to stdout (REQ-RECALL-04)

```python
def _render_hits_json(ranked: list[RankedHit]) -> None:
    """Print the ranked hits as a JSON array to stdout (REQ-RECALL-04).

    Each element carries EXACTLY these keys (the machine contract, 00 §3 RankedHit
    --json projection):
        {"path", "title", "snippet", "type", "status", "created", "score", "markers"}
    - path:    repo-relative (hit.path)
    - title:   H1 or null (hit.title)
    - snippet: matched excerpt or leading-body fallback (§7)
    - type:    hit.note_type or null
    - status:  hit.status or null
    - created: hit.created or null
    - score:   final float score (§5), descending across the array
    - markers: list[str] of the raw MARKER_* values (NOT the rendered glyphs) —
               e.g. ["stale"], ["aged"], ["conflict"]; [] when none

    No-match: prints "[]" (an empty JSON array — REQ-RECALL-05), NOT an error.
    The footer (§6.1) is NOT emitted in --json mode so stdout stays valid JSON;
    the audit line (spec 02 §5) is still written.

    Args:
        ranked: scored, marked hits, descending.

    Returns:
        None. Emits one JSON array to stdout via json.dumps (ensure_ascii=False so
        snippet «…» glyphs survive; no trailing prose).
    """
```

Example `--json` element:

```json
{
  "path": "knowledge/notes/routing-policy.md",
  "title": "Routing Policy",
  "snippet": "the «routing» «policy» prefers the local …",
  "type": "decision",
  "status": "status/stable",
  "created": "2026-05-01",
  "score": 2.0,
  "markers": []
}
```

## 7. `_make_snippet(...)` — matched excerpt (REQ-RECALL-02)

```python
def _make_snippet(conn, path, match, body, *, max_tokens=12) -> str:
    """Return a matched-excerpt snippet for a hit (REQ-RECALL-02).

    Uses FTS5's snippet() auxiliary function over the BODY column:
        snippet(notes_fts, <body-col-index>, '«', '»', '…', <max_tokens>)
    selected for the row matching `path`, highlighting the matched terms with the
    «…» delimiters. When the match is in title/tags ONLY (the body has no matched
    term, so snippet() would return empty), FALL BACK to the leading body text
    (first <max_tokens>-ish words, '…'-suffixed). In empty-query mode (§3, no
    MATCH) snippet() is unavailable, so the leading-body fallback is always used.

    WARNING (C-7 verify-at-implementation): the snippet() COLUMN INDEX is
    zero-based over the FTS5 table's columns in declaration order
    (00 §4: 0=path[UNINDEXED], 1=title, 2=tags, 3=body) => the body column index is
    3. Both the column index AND snippet()'s argument order MUST be confirmed
    against the live FTS5 docs (sqlite.org/fts5.html) at implementation time — this
    and the bm25 sign (§5) are the most drift-prone engine details. A unit test
    asserting «…» delimiters land on the matched body term pins it (spec 06).

    Args:
        conn: open index connection.
        path: the hit's manifest path (row selector).
        match: the sanitized MATCH expression (§4), or "" in empty-query mode.
        body: the note body text (fallback source).
        max_tokens: snippet width in tokens (default 12; volatile).

    Returns:
        A single-line excerpt with «matched» terms highlighted, or a leading-body
        fallback. Never raises (a snippet failure degrades to the fallback).
    """
```

**Implementation note:** the snippet is most efficiently computed **as a column in the
`_fts_search` SELECT** (§3, `<snippet expr>`) rather than a second query per hit — at
personal scale either is sub-millisecond, but the in-SELECT form keeps the budget tight
(REQ-PERF-01). The standalone `_make_snippet` signature documents the fallback contract for
title/tags-only and empty-query hits regardless of where snippet() is invoked.

## 8. Empty / malformed / no-match handling (REQ-RECALL-05)

A single principle: **recall always runs and exits 0**; absence of matches, an empty query,
and malformed input are all *normal* outcomes (`00-core-definitions.md` §7).

| Input | Behavior | Where |
|---|---|---|
| **Empty / whitespace `QUERY`** | `_sanitize_match` returns `""` → §3 omits the MATCH clause → lists filter-matched notes ranked by **status weight only** (parity with today's bare recall) | §3, §4, §5 |
| **Malformed `QUERY`** (FTS operators / punctuation) | `_sanitize_match` quotes every token → no `OperationalError`; residual error caught in §3 → `[]` | §3, §4 |
| **No matches** | `_render_hits_human` prints `no results` to **stderr** (nothing to stdout); `_render_hits_json` prints `[]` to stdout. Exit **0** | §6 |
| **DB I/O / corruption** | `_open_index_or_rebuild` auto-rebuilds once, else `IndexError_` → exit **1** (the *only* non-zero recall exit) | `00` §7, spec `02` §6 |

This row-by-row table is the REQ-RECALL-05 contract; every cell is exercised by the §9
verification checklist and spec `06` tests.

## 9. Verification

Confirm an implementation matches this spec:

- [ ] **Pipeline order:** `cmd_recall` runs `_refresh_index → build RecallQuery → _fts_search
      → _rank_hits → _detect_conflicts → render → _audit`, and returns `0` on match,
      no-match, empty, and malformed input alike (REQ-RECALL-01..05).
- [ ] **`--status` reuse:** `cmd_recall` normalizes `--status` via the existing
      `_normalize_status` (byte-for-byte today's `status/seed`↔`seed` behavior, REQ-RECALL-03).
- [ ] **`--type` parity:** `--type decision` returns only `type: decision` notes (exact
      equality, matches `_passes_filters` L590).
- [ ] **`--tag` parity guard (regression-critical):** `--tag theme/memory` matches a note
      tagged `theme/memory` but **NOT** one tagged `theme/memory-v2` (delimiter-bounded
      `LIKE '%|theme/memory|%'`, exact membership — §3, REQ-RECALL-03).
- [ ] **Join SQL:** `_fts_search` issues the tech-spec §3.2 join (`notes_fts f JOIN manifest m
      ON m.path=f.path`) with `m.excluded=0` AND the `sensitivity != 'secret'` predicate,
      using **bound parameters** for `:match/:type/:status/:tag` (no interpolation).
- [ ] **Secret floor (REQ-SEC-02):** a row with `manifest.sensitivity = 'secret'` is filtered
      at query time even if (test-injected) it has a `notes_fts` row — never surfaces.
- [ ] **Empty MATCH:** an empty/whitespace query omits the MATCH clause entirely and lists
      filter-matched notes ranked by status weight (REQ-RECALL-05).
- [ ] **Sanitizer:** `_sanitize_match("status:seed OR x")` → `'"status:seed" "OR" "x"'`; a
      crafted query never raises `OperationalError` (sanitize + backstop catch).
- [ ] **Ranking (REQ-QUAL-01 / SC-5a):** at equal/near-equal relevance, a `status/stable` note
      outranks a superseded `status/archived` note, and the archived hit renders `[stale]`.
- [ ] **Retention (REQ-QUAL-03):** a `status/seed` note older than `SEED_DECAY_DAYS` is hidden
      by default and shown with `[aged]` under `--include-aged`.
- [ ] **Citation (REQ-RECALL-02):** every human hit shows path + title + a `«…»`-highlighted
      snippet; a title/tags-only match falls back to leading body.
- [ ] **`--json` (REQ-RECALL-04):** output is a JSON array whose elements have exactly
      `{path,title,snippet,type,status,created,score,markers}`; no-match → `[]`; footer
      suppressed in json mode.
- [ ] **Footer (REQ-OBS-02):** human mode writes the freshness + indexed/skipped footer to
      **stderr** (stdout stays pipe-clean).
- [ ] **C-7 drift pins:** unit tests assert the `bm25` sign (relevant outranks marginal) and
      the `snippet()` body-column index (highlight lands on the matched body term).
- [ ] **Conflict marker pass-through:** `cmd_recall` calls `_detect_conflicts` and renders the
      `conflict`/`possible-conflict` markers it returns (logic lives in
      `04-conflict-detection.md`, not here).

## 10. Dependencies

- **Implemented first:**
  - `00-core-definitions.md` — `Hit`, `RankedHit`, `RecallQuery`, `IndexStats`,
    `STATUS_WEIGHTS`, `DEFAULT_STATUS_WEIGHT`, `SEED_DECAY_DAYS`, `TAG_DELIM`, the `MARKER_*`
    constants, the schema (`manifest`/`notes_fts`), and the error model (§7).
  - `02-index-store.md` — `_open_index_or_rebuild()` (open with single auto-rebuild
    on corruption, REQ-SCALE-01), `_refresh_index()` (→ `IndexStats`), and `_audit()`,
    all called by the `cmd_recall` pipeline (§2). The bare `_open_index()` it wraps and
    `_rebuild_index()` are owned by spec 02 §6 — referenced here, not redefined.
  - `04-conflict-detection.md` — `_detect_conflicts(ranked)`, called between ranking and
    render (§2); produces the conflict markers this doc renders (§6).
- **Binds to existing `memory.py`:** `_normalize_status` (L613), `_first_status` (L627),
  `_display_path` (L639), `parse_note`/`ParsedNote`, `extract_h1`, `repo_root`, `vault_root`
  — reused as-is; today's `--tag`/`--type`/`--status` semantics (`_passes_filters` L570) are
  preserved by construction.
- **Consumed by:** `05-eval-and-seed-corpus.md` (the eval harness runs cases through this
  recall code path) and `06-testing-strategy.md` (the recall/ranking/parity tests).
- **stdlib only (C-1/SC-8):** `sqlite3` (FTS5), `json`, `datetime`, `sys` — no third-party
  imports.
```

