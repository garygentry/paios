# FTS5 Recall — API Reference

Complete reference for the recall engine in `tools/memory.py`: the `recall`, `index`, and
`eval` subcommands, their exit codes, the data types they pass around, and the tunable
constants. Signatures and behavior are taken from the implementation. `capture` and `verify`
are unchanged by this feature — see the [bootstrap API reference](../bootstrap/api-reference.md)
for those.

## Command-line interface

```
python3 tools/memory.py {capture,recall,index,eval,verify} ...
```

A subcommand is required. Usage errors (missing/invalid arguments, unknown subcommand) exit
`2` via argparse, before any handler runs.

### `recall` — full-text search the vault and print ranked, cited hits

```bash
python3 tools/memory.py recall [QUERY]
    [--tag TAG] [--type TYPE] [--status STATUS]
    [--json] [--include-sources] [--include-aged]
```

| Argument | Required | Description |
|----------|----------|-------------|
| `QUERY` | no | Free-text query, matched over title, tags, and body via FTS5. Tokens are OR-combined and ranked by `bm25`. Omit to list everything that passes the filters (filter-only mode). |
| `--tag` | no | Require this exact tag (exact membership, so `--tag theme/memory` never matches `theme/memory-v2`). |
| `--type` | no | Require this exact frontmatter `type`. |
| `--status` | no | Require this status. Accepts `status/stable` or bare `stable`. |
| `--json` | no | Emit the ranked hits as a JSON array on stdout instead of the human format. |
| `--include-sources` | no | Widen scope to also index/search the exempt `sources/` and `maps/` folders. |
| `--include-aged` | no | Surface aged `seed` notes (older than 30 days) that are hidden by default. |

**Behavior.** Opens the index (auto-building/rebuilding it as needed), refreshes it against
the vault, runs the FTS5 search joined to the manifest filters, ranks and marks the hits,
flags conflicts, renders them, and appends a hashed audit line. The query string is sanitized
into quoted FTS5 literals, so **any** punctuation is treated as literal search terms and can
never raise a query error.

**Human output** (default). One block per hit to stdout, plus a freshness footer to stderr:

```
{path}  — {title}  [{status}]{markers}
    {snippet}
```

`{markers}` is a space-joined run of glyphs (`[stale]`, `[aged]`, `⚠ conflict`,
`⚠ possible conflict`). On no match, `no results` is printed to **stderr** (stdout stays
empty). The footer (always stderr) reports index size and the indexed/skipped counts:

```
index: 10 notes (refreshed 0, removed 0); skipped 4 exempt, 0 secret; scope=inbox,notes,archive
```

**JSON output** (`--json`). A single JSON array on stdout, one object per hit, with exactly
this key set (no footer, so stdout is valid JSON; `[]` on no match):

```json
[
  {
    "path": "knowledge/notes/temporal-knowledge-graphs-track-changing-facts.md",
    "title": "Temporal knowledge graphs track changing facts",
    "snippet": "# «Temporal» «knowledge» «graphs» track changing facts\n\nA «temporal» «knowledge» «graph» stores facts…",
    "type": "concept",
    "status": "status/stable",
    "created": "2026-05-28",
    "score": 8.726912056136985,
    "markers": []
  }
]
```

`markers` in JSON is the list of **raw** marker values (`stale`, `aged`, `conflict`,
`possible-conflict`) — not the rendered glyphs.

**Exit codes.** `0` whenever recall runs — no matches, an empty vault, and malformed notes
are all normal, not errors. The only non-zero path is `1`, when the index cannot be opened
(FTS5 missing from the SQLite build, or corruption that survives one auto-rebuild); the error
is a clean `error: …` line on stderr, never a traceback.

### `index` — build, refresh, or report on the derived FTS5 store

```bash
python3 tools/memory.py index [--status] [--rebuild] [--include-sources]
```

| Argument | Required | Description |
|----------|----------|-------------|
| `--status` | no | Report freshness **only** — no refresh, no rebuild, no writes. Short-circuits before everything else. |
| `--rebuild` | no | Drop and rebuild the index from scratch (re-derives every row, re-applies secret exclusion). |
| `--include-sources` | no | Index the exempt `sources/` and `maps/` folders in addition to the lifecycle folders. |

**Behavior.** With no flags, runs an incremental refresh (the same one `recall` runs
implicitly) and prints a status summary. `--status` prints the summary without touching the
store. `--rebuild` does a full drop-and-rebuild. The write paths record one hashed audit line;
`--status` does not. You rarely need this command — `recall` and `eval` self-manage the index.

```
$ python3 tools/memory.py index --status
index: 10 notes indexed  (scope: inbox,notes,archive)
built: 2026-06-22T21:30:22Z
skipped: 4 exempt (sources/maps), 1 secret (sensitivity:secret)
```

The `built:` line reads `built: never` before the first build, and gains a
`(refreshed N, removed M this run)` parenthetical only on a run that actually wrote.

**Exit codes.** `0` on success; `1` on an index-store failure (FTS5 missing, or a SQL fault
mid-write), reported as `error: …` on stderr.

### `eval` — run the recall-quality gate

```bash
python3 tools/memory.py eval [--json]
```

| Argument | Required | Description |
|----------|----------|-------------|
| `--json` | no | Emit the `{gate, passed, total, criteria}` summary as JSON instead of the human format. |

**Behavior.** Loads `tools/recall_eval.json`, refreshes the index against the dataset's
`corpus_scope`, and runs every expected/failure case for each of the seven criteria through
the **same** pipeline `recall` uses (never a re-implementation). A criterion passes iff every
`expected` case matched and every `failure` case was avoided. Prints per-criterion `PASS`/`FAIL`
then a final `GATE: n/7`.

```
$ python3 tools/memory.py eval
PASS  usefulness      all cases ok
PASS  precision       all cases ok
PASS  provenance      all cases ok
PASS  freshness       all cases ok
PASS  conflict        all cases ok
PASS  retention       all cases ok
PASS  negative-memory all cases ok
GATE: 7/7
```

**Exit codes.** `0` iff all seven criteria pass (the CI gate). `1` if any criterion fails, if
the dataset is missing/unreadable/malformed (`eval dataset error: …`), or on an index-store
failure.

## Markers

Markers annotate a hit with lifecycle/contradiction signals. The raw value is the stable
machine contract (used in `--json`); the glyph is the human rendering.

| Raw value | Glyph | Meaning |
|-----------|-------|---------|
| `stale` | `[stale]` | The hit is an `status/archived` note. |
| `aged` | `[aged]` | A `status/seed` note older than the 30-day decay window. Hidden unless `--include-aged`. |
| `conflict` | `⚠ conflict` | Two co-returned notes are linked by an explicit `conflicts-with:`. Deterministic. |
| `possible-conflict` | `⚠ possible conflict` | Heuristic: two durable notes share a `theme/*` and carry opposing `claim:`/`decision:` lines. Advisory. |

## Data types

All are `@dataclass(frozen=True)`, mirroring the `memory.py` convention. Field docstrings in
the source are normative.

### `RecallQuery`

The parsed recall request: `query: str | None`, `tag`, `note_type`, `status` (normalized to
the `status/<name>` form), and the three booleans `as_json`, `include_sources`, `include_aged`.

### `Hit`

A raw FTS candidate joined to its manifest metadata, **pre-ranking**: `path`, `title`,
`snippet`, `note_type`, `status`, `created`, `tags`, `theme`, `conflicts_with`, and `bm25`
(SQLite's raw relevance — lower is more relevant).

### `RankedHit`

A scored, marker-annotated result ready to render: `hit: Hit`, `score: float` (the final
descending-sort key), and `markers: tuple[str, ...]`. The `--json` projection exposes exactly
`{path, title, snippet, type, status, created, score, markers}`.

### `IndexRow`

One note's `manifest` row in memory: `path`, `sha256`, `mtime`, `size`, `folder`, `note_type`,
`status`, `tags` (delimiter-bounded `|t1|t2|`), `theme`, `created`, `title`, `sensitivity`,
`conflicts_with`, and `excluded` (`True` for secret notes — tracked for freshness but never
placed in `notes_fts`).

### `IndexStats`

Transparency counters surfaced in the footer and `index --status`: `indexed`, `refreshed`,
`deleted`, `skipped_exempt`, `skipped_secret`, `built_at` (epoch seconds), and `scope`.

### `AuditRecord`

One audit-log line: `ts` (ISO-8601 UTC), `op` (`recall` | `index` | `eval`), `q_sha256` (the
SHA-256 of the normalized query, or `None` for query-less ops — **never** the plaintext),
`hits`, and `scope`.

### `CriterionResult`

One eval criterion's outcome: `criterion` (one of the seven names), `passed: bool`, and
`detail` (a human summary naming the first failed case, if any).

### Error types

| Type | Raised when | Maps to exit |
|------|-------------|--------------|
| `IndexError_` | An index-store failure (DB open/corruption/IO). Trailing underscore avoids shadowing the builtin `IndexError`. | `1` |
| `IndexUnavailableError` | SQLite was built without FTS5 (the probe failed). Subclasses `IndexError_`; never auto-retried. | `1` |
| `EvalDatasetError` | The eval dataset has a bad `schema_version`, a `criteria` object that is not exactly the seven keys, or a case with no assertion field. | `1` |

## Convention constants

Defined at the top of `tools/memory.py`. The ranking/retention constants are intentionally
**volatile** — tune them as the corpus grows.

| Constant | Value | Role |
|----------|-------|------|
| `SCHEMA_VERSION` | `1` | Index schema version; a mismatch forces a full rebuild. |
| `TOKENIZER` | `"porter unicode61"` | FTS5 tokenizer (Porter stemming + Unicode folding). |
| `INDEX_SCOPE_DEFAULT` | `("inbox","notes","archive")` | Lifecycle folders indexed/searched by default. |
| `INDEX_SCOPE_SOURCES` | `(…,"sources","maps")` | Scope when `--include-sources` is set. |
| `STATUS_WEIGHTS` | stable/open `1.0`, developing `0.8`, seed `0.6`, archived `0.3` | Freshness multipliers applied to relevance. |
| `DEFAULT_STATUS_WEIGHT` | `0.6` | Weight for an unknown/absent status. |
| `SEED_DECAY_DAYS` | `30` | A `seed` note older than this is `[aged]` and hidden by default. |
| `SEED_AGE_PENALTY` | `1000.0` | Demotion applied to an aged seed (large enough to sink it below every fresh hit). |
| `EVAL_CRITERIA` | the 7 names | usefulness, precision, provenance, freshness, conflict, retention, negative-memory. |
| `AUDIT_MAX_BYTES` / `AUDIT_KEEP_LINES` | `1_000_000` / `5000` | Audit log rotates when it exceeds ~1 MB, keeping the most-recent 5000 lines. |

## Cache & index paths

Resolved via `repo_root()` (honoring `AI_OS_REPO_ROOT`), always **outside** `knowledge/` and
gitignored:

- **`.cache/fts5/index.db`** — the derived SQLite FTS5 index. Disposable; deleting it triggers
  a rebuild on the next command.
- **`.cache/fts5/audit.log`** — the local JSONL audit log (hashed queries only, no egress).

## Frontmatter fields

Two optional, additive fields a note may carry. Both pass `verify` unchanged (no new violation
codes), and only the exact values below are meaningful.

| Field | Example | Effect |
|-------|---------|--------|
| `sensitivity:` | `sensitivity: secret` | `secret` excludes the note from `notes_fts` entirely (negative memory). `open`/`sensitive`/absent index normally. Unrecognized values are treated as not-secret (conservative). |
| `conflicts-with:` | `conflicts-with: "[[routing-default-should-be-local-first]]"` | Names the note this one contradicts. When both appear in a result set, both get the deterministic `⚠ conflict` marker. The target resolves by `slug(title)` then filename stem, case/punctuation-insensitively. |
