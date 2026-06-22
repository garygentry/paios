# FTS5 Recall — Architecture

This describes how the recall engine in `tools/memory.py` is built and **why**. The design
goal is genuine retrieval — relevance-ranked, lifecycle-aware, contradiction-flagging,
secret-safe — without adding a dependency, a daemon, or a second source of truth. The
Markdown vault stays canonical; everything here is a derived, disposable lens over it.

## Shape of the engine

The feature extends the single-file `memory.py` along the layers it already had:

1. **Data types & constants** — the new frozen dataclasses (`RecallQuery`, `Hit`, `RankedHit`,
   `IndexRow`, `IndexStats`, `AuditRecord`, `CriterionResult`), the error model
   (`IndexError_`, `IndexUnavailableError`, `EvalDatasetError`), the schema DDL, and the
   ranking/retention/audit constants.
2. **Pure-ish core** — the index store (`_open_index`, `_refresh_index`, `_index_one`), the
   search/rank/conflict functions (`_fts_search`, `_rank_hits`, `_detect_conflicts`), and the
   renderers. These take a connection or plain values and return data; the testable surface.
3. **Command handlers + CLI wiring** — `cmd_recall`, `cmd_index`, `cmd_eval`, and their
   argparse subparsers. Thin presenters that open the store, call the core, and print.

The retrieval pipeline is deliberately a **chain of small functions** —
`_fts_search → _rank_hits → _detect_conflicts → render` — so that `eval` can drive the exact
same chain `recall` does, and tests can assert on the intermediate `Hit`/`RankedHit` values
without parsing console output.

## Design decisions

### 1. The index is derived and disposable

The FTS5 store lives at `.cache/fts5/index.db` — outside `knowledge/`, gitignored, never
committed. It is a cache of the vault, not a database of record. This buys three things: the
vault stays a clean Markdown tree with no binary artifacts; the index can be deleted at any
time and simply rebuilt; and a corrupt index is recoverable automatically (see decision 6)
rather than a failure the user has to clear by hand.

### 2. Content-hash freshness, refreshed before every query

Recall must never return results from a stale index, but rebuilding on every call would be
wasteful. So `_refresh_index` runs before every `recall`/`eval` and reconciles incrementally:

- A per-note **SHA-256 of the file bytes** is authoritative — any change to frontmatter or
  body is detected.
- A **`mtime`+`size` fast-path** skips the hash entirely for files whose stat signature is
  unchanged, so an unchanged vault refreshes in a directory walk plus a few stats.
- Files that vanished or fell out of scope are pruned from both `manifest` and `notes_fts`.

The result is that recall is always fresh while the steady-state cost stays interactive
(sub-500ms on a personal vault). A note that only had its `mtime` touched (identical content)
updates its stat keys and skips re-indexing.

### 3. Three tables, one searchable

The schema separates **what is searched** from **what is filtered/ranked**:

- `meta` — index bookkeeping (`schema_version`, `built_at`, `scope`).
- `manifest` — one row per note with the metadata ranking and filtering need: hash, stat keys,
  folder, type, status, delimiter-bounded tags/theme, created date, title, `sensitivity`,
  `conflicts_with`, and an `excluded` flag.
- `notes_fts` — the FTS5 virtual table (`porter unicode61`) holding only `title`, `tags`, and
  `body`. **Secret notes never get a row here.**

Recall is a JOIN: FTS5 `MATCH` on `notes_fts` for relevance, joined to `manifest` on `path`
for the `--tag`/`--type`/`--status` filters and the ranking inputs. Tags are stored
delimiter-bounded (`|t1|t2|`) so an exact-membership filter is a simple `LIKE '%|tag|%'` that
can't match a prefix collision.

### 4. Ranking encodes the lifecycle

A pure relevance sort would let a superseded note outrank the one that replaced it. The ranker
corrects for that:

```
relevance        = -bm25                      # SQLite bm25() is lower-is-better; negate it
weight           = status_weight(status)      # stable/open 1.0 > developing 0.8 > seed 0.6 > archived 0.3
penalty, markers = seed_age_penalty(status, created)
score            = relevance * weight - penalty
```

So at comparable relevance a `status/stable` note beats a `status/archived` one. Archived hits
still appear (recall is honest about what exists) but carry `[stale]`. An undistilled
`status/seed` note older than `SEED_DECAY_DAYS` (30) earns a large fixed `SEED_AGE_PENALTY` and
the `[aged]` marker, and is **hidden** unless `--include-aged` — unbounded seeds stop masquerading
as durable knowledge. Sorting is descending by score, with `created` (newer first) then `path`
as deterministic tiebreakers.

These weights and windows are intentionally **volatile**: they are tuning knobs, expected to
move as the corpus grows, and the eval gate (decision 7) is what keeps tuning honest.

### 5. Conflict detection: a deterministic floor plus an advisory heuristic

Two notes that contradict each other should not both be returned silently.
`_detect_conflicts` runs two layers over the result set, never reordering or dropping hits —
it only adds markers:

- **Explicit floor (deterministic).** Any co-returned pair linked by a `conflicts-with:`
  wikilink (either direction) gets `⚠ conflict` on **both**. The target resolves by
  `slug(title)` then filename stem, so it survives cosmetic differences. This is the layer the
  `conflict` eval criterion depends on.
- **Heuristic (advisory).** Among **durable-tier** hits only (in `knowledge/notes/` with
  `status/stable` or `status/open`), a co-returned pair that shares a `theme/*` tag **and**
  carries opposing `claim:`/`decision:` body lines gets `⚠ possible conflict` on both. To bound
  false positives, the opposition test requires the two claim values to share a leading subject
  (a common slug-token prefix) and then diverge — opposing values about the *same* proposition,
  not two unrelated claims that merely co-occur. The heuristic is best-effort and never a basis
  for eval pass/fail.

Restricting the heuristic to durable, same-theme, claim-bearing notes is the precision guard:
it is the only place recall re-reads a note body from disk, and only for that bounded set.

### 6. Resilience: a query never crashes

Recall is meant to "always run." Three mechanisms enforce that:

- **Query sanitizing.** A free-text query is split on whitespace and each token wrapped as a
  quoted FTS5 string literal, neutralizing every FTS5 operator. Arbitrary user punctuation
  becomes literal search terms and can never raise a `MATCH` syntax error. A malformed `MATCH`
  that somehow slips through is caught and yields `[]`.
- **Total parsing.** A note that is unreadable or has malformed frontmatter is skipped with a
  stderr warning during refresh; one bad note never aborts the run.
- **Auto-rebuild-once.** `_open_index_or_rebuild` opens the store and, on a *corrupt* DB,
  deletes the disposable file and reopens an empty one exactly once. A missing-FTS5 host
  (`IndexUnavailableError`) is **not** corruption and is never retried — the ordering of those
  two `except` arms is load-bearing, because `IndexUnavailableError` subclasses `IndexError_`.

So the only non-zero recall exit is a genuinely unopenable index (FTS5 absent, or corruption
surviving the one rebuild), reported as a clean `error:` line.

### 7. Eval drives the real pipeline

`eval` is not a parallel test harness — `_recall_for_case` builds a `RecallQuery` and runs the
identical `_fts_search → _rank_hits → _detect_conflicts` chain, then checks the result
**structurally** (paths, order, markers, snippet substrings) and never on prose. Seven criteria
(usefulness, precision, provenance, freshness, conflict, retention, negative-memory) each pass
only if all their `expected` cases match and all their `failure` cases are avoided. `GATE: 7/7`
is the CI gate; anything less fails the build. Because eval exercises the shipped code on a real
seed corpus, the volatile ranking knobs can be tuned with a regression net underneath them.

### 8. Exit-code taxonomy

| Code | `recall` | `index` | `eval` |
|------|----------|---------|--------|
| `0` | Always — ran, with or without matches | Refresh/rebuild/status succeeded | All 7 criteria passed |
| `1` | Index could not be opened (FTS5 missing / corruption survived rebuild) | Index-store failure | ≥1 criterion failed, or dataset/index error |
| `2` | argparse usage error (before the handler runs) | — | — |

## Security model: the two-layer secret filter

Negative memory — "material that must never be remembered" — is enforced as an **outcome**,
defended in depth:

1. **Index-time exclusion.** `_build_index_row` sets `excluded = True` for any note with
   `sensitivity: secret`. `_index_one` is the single chokepoint that writes `notes_fts`, and it
   writes a row **only when not excluded** — with a `DELETE`-before-`INSERT` so a note that
   *becomes* secret has any prior searchable row removed. Secret notes still get a `manifest`
   row (so freshness/staleness tracking continues) but never searchable text.
2. **Query-time floor.** Every recall SQL statement also carries
   `m.excluded = 0 AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')`. Even a secret note
   that somehow reached `notes_fts` could not surface.

A secret note is therefore invisible to recall under any flag combination, including
`--include-sources`. The cache also lives outside `knowledge/` and is gitignored, and there is
**no network call anywhere** in the feature.

## Observability: the hashed audit log

Each `recall`/`index`/`eval` appends one JSONL line to `.cache/fts5/audit.log`: a UTC
timestamp, the op, the result count, the scope, and — for recall — the **SHA-256 of the
normalized query**, never the plaintext. Auditing is best-effort: an IO error writing the log
warns to stderr but never fails the operation. The log self-bounds — when it passes
`AUDIT_MAX_BYTES` (~1 MB) it is atomically rewritten to the most-recent `AUDIT_KEEP_LINES`
(5000), via a temp-file-then-`os.replace` so a crash mid-rotation can't corrupt it.

## Data flow

```mermaid
graph TD
  subgraph refresh["refresh (before every recall/eval)"]
    A[walk in-scope folders] --> B{stat unchanged?}
    B -->|yes| B1[skip]
    B -->|no| C{sha256 unchanged?}
    C -->|yes| C1[update stat keys only]
    C -->|no| D[build IndexRow]
    D --> E{sensitivity: secret?}
    E -->|yes| F["manifest row, excluded=1<br/>(NOT in notes_fts)"]
    E -->|no| G[manifest row + notes_fts row]
    H[vanished / out-of-scope paths] --> I[delete from manifest + notes_fts]
  end
  subgraph query["recall"]
    Q[QUERY + filters] --> R["_sanitize_match → FTS5 MATCH"]
    R --> S["JOIN notes_fts ↔ manifest<br/>+ secret floor + tag/type/status"]
    S --> T["_rank_hits: -bm25 × weight − seed_penalty"]
    T --> U[hide aged seeds unless --include-aged]
    U --> V["_detect_conflicts: floor + heuristic markers"]
    V --> W{--json?}
    W -->|yes| W1[JSON array → stdout]
    W -->|no| W2[cited hits → stdout, footer → stderr]
    W1 --> X[hashed audit line]
    W2 --> X
  end
```

## Testing architecture

`tools/test_recall.py` (a stdlib `unittest` suite) builds throwaway vaults and caches under a
`tempfile.TemporaryDirectory()`, pointing the CLI at them via `AI_OS_REPO_ROOT` so no test
touches the real `knowledge/` or `.cache/`. It covers freshness (stat/hash paths, deletion
pruning), the secret filter (both layers), ranking and the seed-decay hide, conflict floor and
heuristic, query sanitizing, the `--json` projection, and the `index`/`eval` exit codes. The
whole suite runs under `python3 -m unittest discover -s tools -p 'test_*.py'`, and the `eval`
gate (`GATE: 7/7`) runs as an additional acceptance check in CI.

## Related

- [API Reference](./api-reference.md) — exact flags, exit codes, data types, and constants
- [Integration Guide](./guides/integration.md) — running recall, the CI eval gate, the seed
  corpus, tuning knobs, troubleshooting
- [architecture/pillars/1-memory.md](../../../architecture/pillars/1-memory.md) — the memory
  pillar and the recall Build Plan
- [Bootstrap architecture](../bootstrap/architecture.md) — the note model and `capture`/`verify`
  this builds on
