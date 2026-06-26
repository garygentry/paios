# 04 — Fusion & the Importable Recall Pipeline (semantic-recall)

> Feature: `semantic-recall` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> The **query-time heart** of semantic-recall: Reciprocal Rank Fusion (RRF) of the lexical
> (FTS5) and semantic (embedding) candidate lists, and the refactor of `cmd_recall`'s pipeline
> into the importable `recall()` charter function. Binds to types/constants in
> `00-core-definitions.md` (`RecallResult`, `SemanticHit`, `FusionResult`, `Origin`, `RRF_K`,
> `SemanticUnavailableError`). Consumes the embedding API (`embed_query`, `cosine_topk`) and
> the query-time matrix assembly from `tools/semantic.py` / `tools/memory.py` specified in
> `02-embedding-runtime.md` and `03-index-and-storage.md`. Reuses the existing
> `_fts_search` / `_rank_hits` / `_detect_conflicts` / `_audit` / `_print_footer` from
> `tools/memory.py` **unchanged in behavior** — this document is a **refactor + a fusion seam**,
> not new lexical logic (tech-spec §2.1).

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-RECALL-01 | Retrieve by semantic similarity (meaning, not words) | 3 (semantic list into RRF), 5 (semantic-only hits) |
| REQ-RECALL-02 | Single fused, ranked list; semantic on by default | 2 (`recall()` pipeline), 3 (`_rrf_fuse`) |
| REQ-RECALL-03 | Every hit cited (path + matched note) | 5 (semantic-only metadata join), 6 (`origin`) |
| REQ-RECALL-04 / SC-7 | `RecallResult` charter shape, uniform across origins | 2 (projection), 6 (9-key `--json`) |
| REQ-RECALL-05 | `--tag/--type/--status` + human/`--json` parity over fused results | 9 (filter/output parity) |
| REQ-RECALL-06 / SC-2 | Fused ranking preserves Freshness/Conflict/Retention | 4 (post-fusion `_rank_hits`+`_detect_conflicts` ordering) |
| REQ-DEGRADE-01 | Lexical-only fallback when semantic unavailable | 7 (degradation seam) |
| REQ-DEGRADE-02 | Operator notice on degradation | 8 (footer/observability) |
| REQ-OBS-01 / SC-8 | Audit + footer cover semantic-used vs. degraded | 8 (`semantic_used`, `_audit`) |
| REQ-PERF-01 / SC-5 | ~1s warm semantic recall | 10 (performance budget) |
| SC-1 | Fused list surfaces meaning-relevant notes FTS5 misses | 3 (worked example), 5 |

## 1. Scope & Dependencies of This Document

| Owns (specified here) | Defers to |
|---|---|
| `recall()` importable pipeline (§2) — the refactor of `cmd_recall` | `_open_index_or_rebuild`/`_refresh_index` → existing `memory.py` |
| `_rrf_fuse` RRF fusion (§3) | `RRF_K` → `00` §6; `SemanticHit`/`FusionResult`/`Origin` → `00` §3 |
| Post-fusion ordering with `_rank_hits`/`_detect_conflicts` (§4) | `_rank_hits`/`_detect_conflicts` bodies → existing `memory.py` (unchanged) |
| Semantic-only `Hit` synthesis + metadata join (§5) | `embeddings`⋈`manifest` matrix load → `03-index-and-storage.md` §5 |
| `origin` threading + 9-key `--json` projection (§6) | `RecallResult` TypedDict → `00` §2 |
| Degradation seam (§7), footer/audit (§8) | `embed_query`/`cosine_topk` → `02-embedding-runtime.md`; `semantic.is_available()` → `02` |
| Filter/output parity (§9), performance (§10) | `_fts_search` MATCH+filter SQL → existing `memory.py` (unchanged) |

All shared types are **referenced, not redefined**. Where a signature names `Hit`,
`RankedHit`, `RecallQuery`, `IndexStats`, `SemanticHit`, `FusionResult`, `Origin`,
`RecallResult`, `RRF_K`, or `SemanticUnavailableError`, it is the `00-core-definitions.md`
definition inlined into `memory.py` / `semantic.py`.

## 2. The importable `recall()` — the charter contract (REQ-RECALL-02/04, SC-7)

The shipped public callable today is `cmd_recall(args) -> int` (`tools/memory.py:766`), which
inlines the whole pipeline and prints. To satisfy the charter `recall` contract for
`mcp-vault-server` (`01` §6.2), this feature **factors the pipeline into an importable
`recall()`** that returns `list[RecallResult]`, and reduces `cmd_recall` to: parse args → call
`recall()` → render (human/`--json`) → footer → audit.

> **This is a REFACTOR of existing logic, not new behavior** (tech-spec §2.1). The lexical
> search (`_fts_search`), ranking (`_rank_hits`), and conflict pass (`_detect_conflicts`) are
> called in the **same order, with the same arguments, producing the same result** in the
> degraded (lexical-only) case as today's `cmd_recall`. The only additions are (a) the semantic
> list + `_rrf_fuse` step inserted **before** `_rank_hits`, and (b) the `origin`/`semantic_used`
> threading. A no-semantic host MUST produce byte-for-byte the Phase-1 result set.

### 2.1 Signature (binds `01` §6.2)

```python
def recall(
    query: str | None,
    *,
    tag: str | None = None,
    type: str | None = None,
    status: str | None = None,
    scope: tuple[str, ...] = INDEX_SCOPE_DEFAULT,
    include_aged: bool = False,
) -> list[RecallResult]:
    """Run the fused (semantic + lexical) recall pipeline and return cited, ranked hits.

    The charter `recall` function (01 §6.2) consumed by mcp-vault-server. Returns the public
    RecallResult contract (00 §2) — the SAME 9-key projection that `recall --json` emits.

    Pipeline (REQ-RECALL-02):
      1. open + refresh the index (REQ-IDX-03) — reuses _open_index_or_rebuild/_refresh_index.
      2. build a RecallQuery (parity filters, 00 §3).
      3. lexical: _fts_search(conn, q)                         -> list[Hit]
      4. semantic: _semantic_search(conn, q)                   -> list[SemanticHit]  (§5)
                   (empty + semantic_used=False when degraded, §7)
      5. fuse:    _rrf_fuse(lexical, semantic, conn)           -> FusionResult        (§3)
      6. rank:    _rank_hits(fusion.hits as Hits, q)           -> list[RankedHit]     (§4)
      7. mark:    _detect_conflicts(ranked)                    -> list[RankedHit]     (§4)
      8. project: _to_recall_results(ranked, fusion.origins)  -> list[RecallResult]  (§6)

    Degradation (REQ-DEGRADE-01): if semantic is None / not is_available() / empty matrix,
    step 4 yields [] and fusion runs lexical-only — recall NEVER hard-fails (exit 0, SC-3).

    Args:
        query: the search string, or None/empty for filter-only list mode (parity, REQ-RECALL-05).
        tag/type/status: the parity filters (REQ-RECALL-05); status is normalized via the
            REUSED _normalize_status.
        scope: INDEX_SCOPE_DEFAULT (excludes sources/+maps/) or INDEX_SCOPE_SOURCES.
        include_aged: surface aged seeds (REQ-RECALL-06 retention).

    Returns:
        list[RecallResult] — descending by fused RRF score, with freshness/retention demotions
        and conflict markers applied on top (§4). Empty list on no match (NOT an error).
    """
```

> The recall-time `semantic_used` bool (00 §3) is produced inside the pipeline but is **not** a
> field on `RecallResult` (it is a per-query fact, not a per-hit fact). `recall()` exposes it to
> `cmd_recall` for the footer via a thin wrapper `_recall_with_meta` (§2.3) so the public
> `recall()` return stays exactly the `RecallResult` list contract.

### 2.2 `recall()` body

```python
def recall(
    query: str | None,
    *,
    tag: str | None = None,
    type: str | None = None,
    status: str | None = None,
    scope: tuple[str, ...] = INDEX_SCOPE_DEFAULT,
    include_aged: bool = False,
) -> list[RecallResult]:
    results, _stats, _semantic_used = _recall_with_meta(
        query, tag=tag, type=type, status=status, scope=scope, include_aged=include_aged
    )
    return results


def _recall_with_meta(
    query: str | None,
    *,
    tag: str | None,
    type: str | None,
    status: str | None,
    scope: tuple[str, ...],
    include_aged: bool,
) -> tuple[list[RecallResult], IndexStats, bool]:
    """Internal: run the pipeline and ALSO return IndexStats + semantic_used for the footer/audit.

    cmd_recall (§2.3) calls THIS; the public recall() (§2.2) discards the extra two values.
    Raises IndexUnavailableError / IndexError_ from the index-open step, AND IndexError_ from a
    SQL-layer fault inside _refresh_index (memory.py:1310, which _open_index_or_rebuild does NOT
    auto-rebuild around). Both land on the same exit-1 mapping in cmd_recall (§2.3), identical to
    Phase 1; every OTHER failure (embedding/fusion) degrades to lexical-only (REQ-DEGRADE-01).
    """
    conn = _open_index_or_rebuild()
    try:
        stats = _refresh_index(conn, scope)        # REQ-IDX-03: never serve stale

        q = RecallQuery(
            query=(query or None),
            tag=tag,
            note_type=type,
            status=(_normalize_status(status) if status else None),
            as_json=False,                         # projection here is contract-shaped, not CLI mode
            include_sources=(scope == INDEX_SCOPE_SOURCES),
            include_aged=include_aged,
        )

        lexical = _fts_search(conn, q)                          # list[Hit]   (unchanged)
        semantic, semantic_used = _semantic_search(conn, q)     # list[SemanticHit] (§5/§7)

        fusion = _rrf_fuse(lexical, semantic, conn)             # FusionResult (§3)
        # post-fusion quality preservation — the subtle correctness point (§4):
        ranked = _rank_hits(fusion.hits, q)                     # freshness/retention demotions
        ranked = _detect_conflicts(ranked)                      # conflict markers on merged set

        results = _to_recall_results(ranked, fusion.origins)    # 9-key projection (§6)
        return results, stats, semantic_used
    finally:
        conn.close()
```

> `_rrf_fuse` already produces a `list[RankedHit]` (RRF-ordered, with the fused score in
> `RankedHit.score`). `_rank_hits` is then re-run on those hits — see §4 for the **precise**
> interaction (the fused score is preserved as the relevance term; status weight / seed-age
> penalty / markers apply on top). `fusion.hits` carries `RankedHit` objects whose `.hit` is the
> underlying (possibly synthesized) `Hit`, so `_rank_hits(fusion.hits, q)` consumes the `.hit`
> of each — see §4.1 for the exact adapter.

### 2.3 `cmd_recall` reduced to a thin shell (REFACTOR)

```python
def cmd_recall(args: argparse.Namespace) -> int:
    """CLI entry: call the factored recall() pipeline, render, footer, audit (REQ-RECALL-02).

    Reduced from the old inline pipeline (memory.py:766) to: build kwargs → _recall_with_meta
    → render human/json → footer (with semantic_used) → audit. Behavior in the degraded
    (lexical-only) case is byte-for-byte the Phase-1 cmd_recall (tech-spec §2.1).

    Exit 0 once recall runs (no-match/empty are normal); the only non-zero path is a failure
    to OPEN the index, which returns 1 (unchanged from Phase 1).
    """
    scope = INDEX_SCOPE_SOURCES if args.include_sources else INDEX_SCOPE_DEFAULT
    try:
        results, stats, semantic_used = _recall_with_meta(
            (args.query or None),
            tag=args.tag,
            type=args.type,
            status=(args.status or None),
            scope=scope,
            include_aged=bool(args.include_aged),
        )
    except IndexUnavailableError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except IndexError_ as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    if args.json:
        _render_results_json(results)                          # §6 (9-key)
    else:
        _render_results_human(results, stats, semantic_used)   # §6/§8

    _audit("recall", (args.query or None), len(results), scope)  # §8
    return 0
```

> **Note** the old `cmd_recall` rendered from `list[RankedHit]`; the refactored renderers
> (`_render_results_*`, §6) take `list[RecallResult]` (the projected dicts). This keeps a single
> projection step (`_to_recall_results`) as the one place `origin` and the fused score are
> materialized, so the importable `recall()` and the CLI emit **identical** objects (SC-7).

## 3. RRF fusion — `_rrf_fuse` (REQ-RECALL-02, tech-spec §3.3, OQ-2)

Reciprocal Rank Fusion combines the two ranked lists by **rank position only**, never by raw
score — so it never compares bm25 against cosine (scale-invariant). That scale-invariance is
exactly what keeps the Phase-1 quality behaviors intact (§4).

### 3.1 The formula (binds `00` §6 `RRF_K`)

```
rrf_score(note) = Σ_{list ∈ {lexical, semantic}}  1 / (RRF_K + rank_in_list(note))
```

with `RRF_K = 60` (`00` §6, `memory.py`). `rank_in_list(note)` is the **1-based** position of
the note within that list's descending order (rank 1 == best); a note absent from a list
contributes **nothing** from that list (not `1/(RRF_K + ∞)` — it is simply omitted from that
sum).

### 3.2 Signature & body

```python
def _rrf_fuse(
    lexical: list["Hit"],
    semantic: list["SemanticHit"],
    conn: sqlite3.Connection,
) -> "FusionResult":
    """Reciprocal Rank Fusion of the lexical and semantic candidate lists (00 §3, REQ-RECALL-02).

    Computes per-list 1-based ranks, unions the candidate paths, sums RRF contributions, sets
    each path's `origin` (lexical | semantic | both, 00 §2/§3), synthesizes a Hit for any
    semantic-only path (§5), and returns a RankedHit list ordered by DESCENDING RRF score —
    PRE-demotion (the freshness/retention/conflict passes run AFTER, §4).

    `conn` is used ONLY to join metadata back for semantic-only paths (§5); lexical Hits already
    carry their metadata from _fts_search.

    Args:
        lexical: _fts_search output, ALREADY in FTS relevance order (bm25 ascending == best first).
            Its list order IS the lexical rank order — index 0 is rank 1.
        semantic: cosine_topk output (00 §5), descending cosine == best first. Its list order IS
            the semantic rank order — index 0 is rank 1. Empty when degraded (§7).
        conn: open index connection for the semantic-only metadata join (§5).

    Returns:
        FusionResult(hits, origins, semantic_used). `semantic_used` is True iff `semantic` is
        non-empty (i.e. the semantic list actually contributed). `hits` are RankedHit with the
        FUSED RRF value in `.score`, NO markers yet (markers are added by _detect_conflicts, §4).
    """
    # 1) per-list rank tables: path -> rrf contribution from that list.
    contrib: dict[str, float] = {}
    origins: dict[str, "Origin"] = {}

    for rank, h in enumerate(lexical, start=1):          # list order == relevance order
        contrib[h.path] = contrib.get(h.path, 0.0) + 1.0 / (RRF_K + rank)
        origins[h.path] = "lexical"

    for rank, sh in enumerate(semantic, start=1):
        contrib[sh.path] = contrib.get(sh.path, 0.0) + 1.0 / (RRF_K + rank)
        origins[sh.path] = "both" if sh.path in origins else "semantic"

    # 2) materialize a Hit for every fused path. Lexical paths reuse their _fts_search Hit;
    #    semantic-only paths get a synthesized Hit from the manifest join (§5).
    lexical_by_path = {h.path: h for h in lexical}
    semantic_only_paths = [p for p in contrib if p not in lexical_by_path]
    synthesized = _synthesize_semantic_hits(conn, semantic_only_paths)   # §5 -> dict[path, Hit]

    hits: list["RankedHit"] = []
    for path, rrf in contrib.items():
        hit = lexical_by_path.get(path) or synthesized.get(path)
        if hit is None:                                  # manifest row vanished mid-query — skip
            continue
        hits.append(RankedHit(hit=hit, score=rrf, markers=()))

    # 3) order by fused RRF score, descending; deterministic tiebreak by path.
    hits.sort(key=lambda r: r.hit.path)
    hits.sort(key=lambda r: r.score, reverse=True)

    return FusionResult(hits=hits, origins=origins, semantic_used=bool(semantic))
```

> **Pre-demotion ordering only.** The sort here is the *fusion* order. It is intentionally
> re-derived by `_rank_hits` in §4, which keeps the fused score as the relevance term but applies
> status weight + seed-age penalty and re-sorts. The §3 sort exists so the `FusionResult` is
> well-defined and testable in isolation; the §4 pass is authoritative for the final order.

### 3.3 Worked micro-example (SC-1)

Query: *"how do we pick which model runs a task?"*

Lexical (FTS5) list, relevance order:

| rank | path |
|------|------|
| 1 | `notes/task-queue.md` (matched "task", "runs") |
| 2 | `notes/cron-jobs.md` (matched "runs") |

Semantic list (cosine), descending:

| rank | path |
|------|------|
| 1 | `notes/model-routing-policy.md` (no shared query terms — meaning match) |
| 2 | `notes/task-queue.md` |

RRF (`RRF_K = 60`):

| path | lexical | semantic | rrf_score | origin |
|------|---------|----------|-----------|--------|
| `model-routing-policy.md` | — | `1/61 = 0.01639` | **0.01639** | semantic |
| `task-queue.md` | `1/61 = 0.01639` | `1/62 = 0.01613` | **0.03252** | both |
| `cron-jobs.md` | `1/62 = 0.01613` | — | 0.01613 | lexical |

Fused order: `task-queue.md` (0.03252) > `model-routing-policy.md` (0.01639) >
`cron-jobs.md` (0.01613). The meaning-relevant `model-routing-policy.md` — which the FTS5-only
recall **missed entirely** — now surfaces above an unrelated lexical match (SC-1), while the
note both retrievers agree on rises to the top (the RRF agreement bonus).

## 4. CRITICAL — post-fusion quality preservation (REQ-RECALL-06, SC-2)

This is **the subtlest correctness point in the feature.** The Phase-1 ranking
(`_rank_hits`) and conflict (`_detect_conflicts`) passes run **AFTER fusion, on the merged
candidate set** (tech-spec §3.3), so Freshness, Conflict, and Retention are preserved
unchanged. The interaction with the new fused score must be exactly specified.

### 4.1 How `_rank_hits` consumes the fused score (the exact interaction)

Today `_rank_hits` (`memory.py:1559`) computes, per `Hit`:

```
relevance        = -hit.bm25
weight           = _status_weight(hit.status)
penalty, markers = _seed_age_penalty(hit.status, hit.created)
score            = relevance * weight - penalty
```

After fusion, the **relevance term is the fused RRF value, not `-bm25`.** The freshness weight,
the seed-age penalty, the `[stale]`/`[aged]` markers, and the aged-hide-unless-`--include-aged`
behavior **all still apply on top, unchanged.** The minimal, surgical change is to make
`_rank_hits` accept a per-path relevance override:

```python
def _rank_hits(
    hits: list["Hit"],
    q: "RecallQuery",
    *,
    relevance_by_path: dict[str, float] | None = None,
) -> list["RankedHit"]:
    """Score, mark, filter, sort the candidate set (spec 03 §5) — now relevance-source-agnostic.

    UNCHANGED for the lexical-only path: when `relevance_by_path is None`, relevance == -hit.bm25
    exactly as Phase 1 (byte-for-byte; tech-spec §2.1). When the fusion pass supplies
    `relevance_by_path` (path -> fused RRF score, §3), THAT value replaces -bm25 as the relevance
    term. EVERYTHING ELSE is identical: status weight (freshness, REQ-RECALL-06), seed-age penalty
    + [aged] (retention), [stale] on status/archived, aged-hide-unless-include_aged, and the
    descending sort with the (created desc, path asc) tiebreak.
    """
    ranked: list[RankedHit] = []
    for h in hits:
        if relevance_by_path is not None:
            relevance = relevance_by_path[h.path]          # FUSED RRF score (descending == better)
        else:
            relevance = -h.bm25                            # Phase-1 lexical (unchanged)
        weight = _status_weight(h.status)
        penalty, age_markers = _seed_age_penalty(h.status, h.created)
        score = relevance * weight - penalty
        markers = list(age_markers)
        if h.status == "status/archived":
            markers.append(MARKER_STALE)
        if MARKER_AGED in markers and not q.include_aged:
            continue
        ranked.append(RankedHit(hit=h, score=score, markers=tuple(markers)))
    ranked.sort(key=lambda r: r.hit.path)
    ranked.sort(key=lambda r: (r.hit.created or ""), reverse=True)
    ranked.sort(key=lambda r: r.score, reverse=True)
    return ranked
```

The fusion call site (§2.2) therefore passes the override:

```python
relevance_by_path = {rh.hit.path: rh.score for rh in fusion.hits}
ranked = _rank_hits([rh.hit for rh in fusion.hits], q, relevance_by_path=relevance_by_path)
ranked = _detect_conflicts(ranked)
```

> **Why this preserves Phase-1 behavior (REQ-RECALL-06):**
> - **Freshness** — `score = relevance * weight - penalty`. Because the fused RRF value is a
>   small **positive** number (RRF scores are positive; `00` §2 notes ~0.01–0.03) and
>   `_status_weight ∈ (0, 1]`, a lower-weight status (`archived` = 0.3) demotes a hit relative
>   to an equally-relevant current note **exactly as it did for `-bm25`**. Multiplying a positive
>   relevance by a `<1` weight reduces it — current > superseded holds.
>   *(Sign note: Phase-1 `-bm25` is also positive for any real match, so the multiplicative
>   freshness contract is sign-consistent across both relevance sources.)*
> - **Retention** — `_seed_age_penalty` returns a large fixed `SEED_AGE_PENALTY` subtracted after
>   the weight multiply; an aged seed is demoted/hidden identically regardless of relevance source.
>   The `[aged]` hide-unless-`--include-aged` gate is unchanged.
> - **Conflict** — `_detect_conflicts` runs on the post-rank list and only **appends markers**;
>   it never reorders, drops, or merges (its body is **untouched**). A semantic-surfaced note and
>   a lexically-surfaced note that `conflicts-with` each other are now **co-returned in the fused
>   set**, so the deterministic floor flags BOTH — conflict handling is, if anything, *improved*
>   by fusion (more candidates co-present), never regressed. Both members are returned, flagged,
>   never silently merged.

### 4.2 The RRF magnitude is informational; ordering is what matters

`RecallResult.score` is the **fused RRF value** (`00` §2). Its absolute magnitude is not
comparable across queries (only ordering is meaningful, `00` §2). The freshness/retention
*demotions still apply on top* of it as described — so the **public `score` is the fused RRF
value as adjusted by status weight and seed penalty**, exactly the post-`_rank_hits` value. This
is identical to how Phase-1 `score` already folded freshness/retention into the bm25-derived
relevance; only the relevance source changed.

## 5. Semantic-only hits — synthesizing a `Hit` (REQ-RECALL-01/03)

A note surfaced **only** by semantic recall has **no FTS5 `Hit` row** (it shares no query
terms, so it never matched `notes_fts`). Its title/status/type/created/theme/`conflicts_with`
must be **joined back from `manifest`**, and a snippet must be synthesized (no FTS5 `snippet()`
is available for a non-match). This keeps every fused hit cited (REQ-RECALL-03) and uniform in
the `RecallResult` shape (REQ-RECALL-04).

```python
# Reuses the SAME secret/exempt guard as _fts_search (defense-in-depth, REQ-SEC-02 / 00 §4):
_SEMANTIC_META_SQL = """
SELECT m.path, m.title, m.type, m.status, m.created, m.tags, m.theme, m.conflicts_with
FROM manifest AS m
WHERE m.path = ?
  AND m.excluded = 0
  AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')
"""

def _synthesize_semantic_hits(
    conn: sqlite3.Connection,
    paths: list[str],
) -> dict[str, "Hit"]:
    """Build a Hit for each semantic-only path by joining manifest metadata (REQ-RECALL-03).

    A semantic-only path has no _fts_search Hit (no lexical match). We reconstruct the Hit:
      - title/type/status/created/tags/theme/conflicts_with  <- manifest (the SAME columns
        _fts_search selects), under the SAME secret/exempt guard (defense-in-depth, REQ-SEC-02).
      - snippet  <- leading body text (no FTS5 snippet() for a non-match; §5.1).
      - bm25     <- 0.0 (this note had no lexical relevance; the value is UNUSED because the
                   fused relevance override (§4.1) supplies the RRF score — bm25 is never read
                   for a fused hit).

    A path whose manifest row is secret-guarded out (or vanished) yields NO Hit — it is dropped
    from the fused set (defense-in-depth: a secret note can never surface even if a stale vector
    existed, REQ-SEC-02 / SC-4). Never raises; a per-path failure skips that path.

    Returns:
        dict path -> Hit for every path that resolved to a non-secret manifest row.
    """
    out: dict[str, Hit] = {}
    for path in paths:
        try:
            row = conn.execute(_SEMANTIC_META_SQL, (path,)).fetchone()
        except sqlite3.OperationalError:
            continue
        if row is None:                              # secret-guarded out OR vanished -> drop
            continue
        out[path] = Hit(
            path=row["path"],
            title=row["title"],
            snippet=_semantic_snippet(row["path"]),  # §5.1
            note_type=row["type"],
            status=row["status"],
            created=row["created"],
            tags=row["tags"] or "",
            theme=row["theme"] or "",
            conflicts_with=row["conflicts_with"],
            bm25=0.0,                                # UNUSED for fused hits (§4.1 override)
        )
    return out
```

### 5.1 Snippet for a semantic-only hit

```python
SEMANTIC_SNIPPET_CHARS = 200    # leading-body excerpt budget; VOLATILE (cosmetic, C-7).

def _semantic_snippet(path: str) -> str:
    """Leading body text as the displayed excerpt for a semantic-only hit (00 §2 `snippet`).

    No FTS5 snippet() exists for a non-lexical match, so we show the note's opening prose,
    mirroring the existing "leading body text when the match is in title/tags only" fallback the
    Hit dataclass already documents (memory.py Hit docstring). Read-only (REQ-SEC-03); a
    missing/unparseable note yields "" so the hit still renders (just snippet-less). Never raises.
    """
    try:
        body = parse_note(repo_root() / path).body or ""
    except Exception:
        return ""
    excerpt = " ".join(body.split())                 # collapse whitespace/newlines
    return excerpt[:SEMANTIC_SNIPPET_CHARS].rstrip()
```

> `parse_note` / `repo_root` are the existing `memory.py` helpers `_body_of`/`_detect_conflicts`
> already use for read-only body access (`memory.py:1678`) — reused unchanged, no new I/O path.

## 6. The `origin` field & the 9-key `--json` projection (REQ-RECALL-04, REQ-OBS-01)

`origin` (`00` §2/§3) is threaded from `FusionResult.origins` into the projection. It is
**informational only — it never affects ranking** (the ranking already happened in §4). The
`--json` projection now emits **9 keys** (the 8 inherited fts5-recall keys, byte-for-byte, plus
`origin`).

```python
def _to_recall_results(
    ranked: list["RankedHit"],
    origins: dict[str, "Origin"],
) -> list["RecallResult"]:
    """Project the post-fusion, post-conflict RankedHit list to the public RecallResult (00 §2).

    The SINGLE place the 9-key contract is materialized (used by both recall() and --json) so the
    importable and CLI outputs are identical (SC-7). The eight inherited keys are byte-for-byte
    the fts5-recall projection; `origin` is the one additive key (defaults to "lexical" for any
    path missing from `origins`, a defensive fallback — a ranked hit always has an origin).
    """
    results: list[RecallResult] = []
    for rh in ranked:
        h = rh.hit
        results.append({
            "path": h.path,
            "title": h.title,
            "snippet": h.snippet,
            "type": h.note_type,
            "status": h.status,
            "created": h.created,
            "score": rh.score,                       # FUSED RRF value, adjusted by §4 demotions
            "markers": list(rh.markers),             # raw MARKER_* (NOT glyphs)
            "origin": origins.get(h.path, "lexical"),  # NEW 9th key (00 §2)
        })
    return results


def _render_results_json(results: list["RecallResult"]) -> None:
    """Print the 9-key RecallResult array to stdout (REQ-RECALL-04). No-match prints []."""
    print(json.dumps(results, ensure_ascii=False))
```

> The old `_render_hits_json` (`memory.py:1853`) emitted 8 keys from `RankedHit`. It is replaced
> by `_render_results_json` over the `RecallResult` dicts so `origin` is included and the
> projection lives in exactly one place (`_to_recall_results`).

## 7. Degradation seam (REQ-DEGRADE-01/02, SC-3)

The semantic list is produced by `_semantic_search`, the single chokepoint where degradation is
decided. The import boundary (`semantic is None`, `00` §1.1) and `is_available()`/empty-matrix
are all funneled here, so **no degradation logic is scattered through the fusion code** — `_rrf_fuse`
just receives an empty `semantic` list and produces lexical-only results with `origin="lexical"`.

```python
def _semantic_search(
    conn: sqlite3.Connection,
    q: "RecallQuery",
) -> tuple[list["SemanticHit"], bool]:
    """Run semantic recall, or degrade to empty + semantic_used=False (REQ-DEGRADE-01, SC-3).

    Returns ([], False) — recall continues lexical-only — when ANY of:
      - `semantic is None`            (lib absent / failed import, 00 §1.1)
      - not semantic.is_available()   (model not loadable, 02 §2)
      - the embeddings matrix is empty (no vectors built yet, 03 §5)
      - any SemanticUnavailableError / unexpected error from embed/scan (00 §7) — caught here.

    Filter-only mode (q.query is None/empty): there is no query to embed, so semantic recall is
    skipped -> ([], False). Lexical filter-only listing is unaffected (REQ-RECALL-05).

    NEVER raises. NEVER makes a network call (REQ-SEC-01 — local_files_only, enforced in 02).

    Returns:
        (semantic_hits, semantic_used). semantic_used is True ONLY when the semantic list ran
        and (possibly) contributed candidates; it is the recall-time fact threaded to the footer
        (00 §3, §8).
    """
    if semantic is None or not q.query:
        return [], False
    try:
        if not semantic.is_available():
            return [], False
        # matrix assembly: secret-filtered embeddings ⋈ manifest (spec 03 §5). Scope matches
        # the lexical query (REQ-IDX-04 parity) so the semantic set mirrors the FTS5 visible set.
        scope = INDEX_SCOPE_SOURCES if q.include_sources else INDEX_SCOPE_DEFAULT
        matrix, paths = _load_embedding_matrix(conn, scope)     # 03 §5 -> (np.ndarray, list[str])
        if matrix is None or len(paths) == 0:
            return [], False
        qvec = semantic.embed_query(q.query)                    # 02 §2 — on-host only
        hits = semantic.cosine_topk(qvec, matrix, paths, semantic.RRF_SEMANTIC_TOPK)  # 00 §5/§6
        return hits, True
    except SemanticUnavailableError:
        return [], False
    except Exception as exc:                                    # any embedding/numpy failure
        print(f"warning: semantic recall unavailable: {exc}", file=sys.stderr)
        return [], False
```

> `_load_embedding_matrix(conn, scope)` (the secret-filtered `embeddings`⋈`manifest` join, returning an
> `(N, EMBED_DIM)` numpy matrix + the parallel `paths` list) is specified in
> `03-index-and-storage.md` §5 — this doc **consumes** it. The secret guard there is the read-side
> half of the defense-in-depth pair (`00` §4); `_synthesize_semantic_hits` (§5) re-applies the
> same guard, so a secret note is excluded at **write, matrix-load, and metadata-join** — three
> layers (SC-4).
>
> **`semantic_used=True` even with zero contributing candidates:** if the semantic scan ran but
> every top-k hit is also lexical (all `origin="both"`) or filtered out, `semantic_used` stays
> `True` — semantic recall *was used*; the footer reports the capability, not the hit count.

## 8. Footer & observability (REQ-OBS-01, REQ-DEGRADE-02, SC-8)

`semantic_used` is a **recall-time** `bool` (`00` §3), produced by the pipeline after fusion —
**NOT** a field on `IndexStats` (tech-spec §6: `IndexStats` is an index-time counter). It is
threaded to the footer as a **new optional parameter** on the human renderer / `_print_footer`.

```python
def _render_results_human(
    results: list["RecallResult"],
    stats: "IndexStats",
    semantic_used: bool,
) -> None:
    """Print cited hits to stdout + transparency footer (+ degradation notice) to stderr.

    Per hit (unchanged shape, parity with Phase-1 cmd_recall):
        {path}  — {title}  [{status}]{markers}
            {snippet}
    No-match prints "no results" to STDERR (stdout stays pipe-clean; exit 0, REQ-RECALL-05).
    The footer + the semantic-used/degraded notice (REQ-DEGRADE-02, SC-8) go to STDERR.
    """
    for r in results:
        title = r["title"] or "?"
        markers = _render_markers(tuple(r["markers"]))         # reuse existing glyph renderer
        header = f"{r['path']}  — {title}  [{r['status'] or '?'}]"
        if markers:
            header += f" {markers}"
        print(header)
        if r["snippet"]:
            print(f"    {r['snippet']}")
    if not results:
        print("no results", file=sys.stderr)

    _print_footer(stats, semantic_used=semantic_used)          # extended below


def _print_footer(stats: "IndexStats", *, semantic_used: bool | None = None) -> None:
    """Write the transparency footer to stderr, now with the semantic-used/degraded line.

    `semantic_used` defaults to None so non-recall callers (index --status) are unaffected. The
    existing index-freshness footer line is UNCHANGED (byte-for-byte). When semantic_used is not
    None, an adjacent line states whether semantic recall ran or degraded (REQ-DEGRADE-02, SC-8).
    """
    scope = ",".join(stats.scope)
    footer = (
        f"index: {stats.indexed} notes "
        f"(refreshed {stats.refreshed}, removed {stats.deleted}); "
        f"skipped {stats.skipped_exempt} exempt, {stats.skipped_secret} secret; "
        f"scope={scope}"
    )
    print(footer, file=sys.stderr)
    if semantic_used is True:
        print("recall: semantic recall on (fused with lexical)", file=sys.stderr)
    elif semantic_used is False:
        print(
            "recall: semantic recall unavailable — lexical-only results",
            file=sys.stderr,
        )
```

> The exact degraded-notice text binds the `00` §3 table ("semantic recall unavailable —
> lexical-only results"). Either a new optional `_print_footer` parameter (shown) or a distinct
> adjacent stderr line satisfies the contract (`00` §3 / tech-spec §6); the parameter form keeps
> a single footer call site.

### 8.1 Audit op coverage (REQ-OBS-01, SC-8)

`_audit("recall", query, hits, scope)` (`memory.py:1227`) is called unchanged from `cmd_recall`
(§2.3) — it already records the recall op with the **hashed** query (no content egress, SC-8).
Two extensions are required for full op coverage:

- **Embed rebuild** — the index-refresh path that (re-)embeds notes records its op via the
  existing `_audit("index", None, count, scope)` call; the embedding refresh is part of the same
  `_refresh_index` run (`03-index-and-storage.md` §3), so no new audit call is added at recall
  time. The `op` literal set documented on `_audit` ("recall"|"index"|"eval") is unchanged; the
  embed work is folded under "index".
- **No query egress** — `_audit` continues to store only `q_sha256` (SHA-256 of the normalized
  query); the **query is never embedded into the log**, and `embed_query` runs `local_files_only`
  (REQ-SEC-01) — neither audit nor embedding makes a network call (SC-4/SC-8).

> If a distinct audit op for semantic recall is later desired, it would be a `"recall"` line as
> today (the `semantic_used` distinction lives in the footer, not the audit record, to keep the
> `AuditRecord` schema — `fts5-recall` `00` §3 — stable for downstream log consumers).

## 9. Filter & output parity (REQ-RECALL-05)

`--tag` / `--type` / `--status` are applied **once, in the lexical SQL** (`_fts_search`,
unchanged) and **again at the metadata join** for semantic-only hits (the `_SEMANTIC_META_SQL`
guard, §5) — *but the structured filters themselves are applied to the fused set by construction*:

- A lexical hit that fails a filter never enters `lexical` (filtered in SQL, unchanged).
- A semantic-only candidate is joined through `manifest`; to enforce `--tag/--type/--status`
  parity, `_synthesize_semantic_hits` MUST apply the **same filter predicates** as `_fts_search`
  (not only the secret guard). The minimal form passes `q`'s filters into `_SEMANTIC_META_SQL`:

```python
# _SEMANTIC_META_SQL extended with the SAME filter predicates _fts_search uses (parity):
#   AND (:type   IS NULL OR m.type = :type)
#   AND (:status IS NULL OR m.status = :status)
#   AND (:tag    IS NULL OR m.tags LIKE '%' || :tag || '%')   -- TAG_DELIM-bounded, as _fts_search
# bound parameters only (no interpolation), mirroring _fts_search exactly.
```

> This guarantees a semantic hit that does not satisfy `--type concept` is **dropped before
> fusion ordering**, so a filtered fused list never contains an off-filter semantic note
> (REQ-RECALL-05 parity). The human and `--json` renderers (§6, §8) operate on the **same**
> `list[RecallResult]`, so both output modes are at parity over the fused set.

## 10. Performance (REQ-PERF-01, SC-5)

Warm-path budget ~1s (PRD §4.1 — higher than the FTS5 sub-500ms bar because query embedding
adds cost). Where the cost goes, warm (nothing edited → zero re-embedding, tech-spec §3.6):

| Step | Cost | Note |
|------|------|------|
| `_refresh_index` (warm) | ~ms | mtime/size fast-path, zero re-embedding (`03` §3) |
| `_fts_search` | sub-ms | unchanged FTS5 MATCH |
| `_load_embedding_matrix` | ~ms | one BLOB scan → numpy matrix (`03` §5); cached-shape load |
| `semantic.embed_query` | **~tens of ms** | the dominant new cost — one forward pass of the ONNX model (`02` §2) |
| `cosine_topk` | sub-5ms | single `matrix @ qvec` dot product at REQ-SCALE-01 (`00` §5) |
| `_rrf_fuse` + `_rank_hits` + `_detect_conflicts` | sub-ms | small in-Python passes over the fused top-k |

The single query-embedding forward pass dominates; everything else is sub-10ms at the
personal-vault scale, comfortably inside the ~1s warm budget (SC-5). A cold first query pays the
model load (amortized after first use) — still well under budget.

## 11. Error Handling

| Condition | Handling | Trace |
|-----------|----------|-------|
| Index open fails (FTS5 missing / corruption survives single rebuild) | `IndexUnavailableError`/`IndexError_` → `cmd_recall` prints `error:` to stderr, exit 1 | `00` §7 (unchanged) |
| `semantic is None` / `is_available()` false / empty matrix | `_semantic_search` returns `([], False)` → lexical-only, exit 0 | REQ-DEGRADE-01, SC-3, §7 |
| `SemanticUnavailableError` from `embed_query` | caught in `_semantic_search` → degrade, exit 0 | `00` §7, §7 |
| Any other embedding/numpy error at query time | caught + warned to stderr → degrade, exit 0 | §7 (never hard-fails) |
| Semantic-only path's manifest row secret-guarded / vanished | `_synthesize_semantic_hits` drops the path (no Hit) | REQ-SEC-02, §5 |
| Unparseable note body for a semantic snippet | `_semantic_snippet` returns `""` (snippet-less hit) | §5.1 |
| Malformed MATCH | `_fts_search` returns `[]` (unchanged backstop) | existing |
| No match (lexical AND semantic empty) | `recall()` returns `[]`; `cmd_recall` prints `no results` to stderr, exit 0 | REQ-RECALL-05 |

`recall()` NEVER hard-fails on a missing model — a missing-semantic host returns the same cited,
ranked lexical list as Phase-1, exit 0 (SC-3).

## 12. Dependencies

- **`00-core-definitions.md`** — `RecallResult`/`Origin` (§2), `SemanticHit`/`FusionResult`
  (§3), `RRF_K`/`RRF_SEMANTIC_TOPK`/`EMBED_DIM` (§6), `SemanticUnavailableError` (§7). Bound,
  never redefined.
- **`01-architecture-layout.md`** — the `recall()` export (§6.2), the guarded `semantic` import
  seam (§2.1, `00` §1.1), the unchanged CLI surface (§6.1).
- **`02-embedding-runtime.md`** — `semantic.is_available()`, `embed_query`, `cosine_topk`
  (consumed by `_semantic_search`, §7) — implemented first.
- **`03-index-and-storage.md`** — `_load_embedding_matrix(conn, scope)` (the secret-filtered
  `embeddings`⋈`manifest` join, §7) and the incremental embedding refresh hooked into
  `_refresh_index` — implemented first.
- **Existing `tools/memory.py`** (unchanged behavior): `_open_index_or_rebuild`,
  `_refresh_index`, `_fts_search`, `_status_weight`, `_seed_age_penalty`, `_detect_conflicts`,
  `_render_markers`, `_audit`, `RecallQuery`, `Hit`, `RankedHit`, `parse_note`, `repo_root`,
  `_normalize_status`. `_rank_hits` and `_print_footer` gain **backward-compatible optional
  parameters** (§4.1, §8); `_render_hits_json`/`_render_hits_human` are superseded by
  `_render_results_json`/`_render_results_human` (§6, §8) and the projection `_to_recall_results`.

## 13. Verification

- [ ] `recall(query)` on a host **without** `fastembed` returns the **same** cited, ranked list
      as Phase-1 `cmd_recall` (byte-for-byte result set), exit 0 (REQ-DEGRADE-01, tech-spec §2.1).
- [ ] `_rrf_fuse` produces the §3.3 worked-example ordering exactly (`RRF_K=60`):
      `task-queue` > `model-routing-policy` > `cron-jobs`, with origins `both`/`semantic`/`lexical`.
- [ ] A paraphrase query whose expected note shares **no** query terms surfaces that note
      (semantic-only, `origin="semantic"`) above an unrelated lexical match (SC-1).
- [ ] Freshness preserved post-fusion: at equal fused relevance, a `status/stable` note outranks
      a `status/archived` one carrying `[stale]` (REQ-RECALL-06).
- [ ] Retention preserved: an aged seed earns `[aged]` and is hidden unless `--include-aged`,
      regardless of whether it was lexical/semantic/both (REQ-RECALL-06).
- [ ] Conflict preserved: two `conflicts-with`-linked notes, one surfaced lexically and one
      semantically, are **both** co-returned and **both** flagged `conflict` — never merged.
- [ ] `recall --json` emits exactly **9 keys** per element; the 8 inherited keys are byte-for-byte
      the fts5-recall projection; `origin ∈ {lexical, semantic, both}` (REQ-RECALL-04, SC-7).
- [ ] `recall()` (importable) and `recall --json` produce **identical** objects (one projection).
- [ ] A `sensitivity: secret` note never appears in fused results even with a hand-inserted
      vector — dropped at matrix-load AND at `_synthesize_semantic_hits` (REQ-SEC-02, SC-4).
- [ ] `--type/--status/--tag` drop off-filter **semantic-only** hits at parity with lexical
      (REQ-RECALL-05).
- [ ] Footer stderr shows "semantic recall on" when fusion ran and the degraded notice when not
      (REQ-DEGRADE-02, SC-8); `_audit("recall", ...)` records a hashed query, no network call (SC-8).
- [ ] Warm semantic recall completes in ~1s on the personal vault; the query-embed forward pass
      is the dominant cost (REQ-PERF-01, SC-5).

---

> **Integration source verification (read from `tools/memory.py`):**
> `cmd_recall(args) -> int` (:766), `_fts_search(conn, q) -> list[Hit]` (:1444),
> `_rank_hits(hits, q) -> list[RankedHit]` (:1559), `_detect_conflicts(ranked) -> list[RankedHit]`
> (:1736), `_print_footer(stats)` (:1841), `_render_hits_json(ranked)` (:1853),
> `_audit(op, query, hits, scope)` (:1227), `Hit` (:286, 10 fields incl. `bm25`),
> `RankedHit` (:307), `INDEX_SCOPE_DEFAULT` (:87). All signatures confirmed against source at
> author time; line numbers drift (C-7) — cite by symbol name.
