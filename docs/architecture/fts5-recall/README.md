# FTS5 Recall

**FTS5 recall** replaces `tools/memory.py`'s substring `recall` with a real retrieval
engine: a derived **SQLite FTS5** full-text index over the `knowledge/` vault, relevance
ranking that prefers current notes over superseded ones, contradiction flagging, a
never-index-secrets guarantee, and a repeatable quality gate. It adds two subcommands —
`index` and `eval` — and keeps `capture`/`verify` exactly as they were.

The whole feature still lives in one stdlib-only file (`tools/memory.py`, no install). The
index is a **derived, disposable artifact** under `.cache/fts5/` — it is gitignored, lives
outside `knowledge/`, and is rebuilt automatically from the notes whenever it drifts. The
Markdown vault remains the single source of truth; the index is just a fast lens onto it.

## Quick Start

`tools/memory.py` needs no install — it is stdlib-only and resolves the vault relative to
its own location, so you can run it from anywhere in the repo:

```bash
# Search the vault. The index auto-builds/refreshes before the query runs.
python3 tools/memory.py recall "hybrid search ranking"

# Same query, machine-readable. stdout is a clean JSON array.
python3 tools/memory.py recall "hybrid search ranking" --json

# Filter parity with the old recall: --tag / --type / --status still work,
# with or without a query.
python3 tools/memory.py recall "routing" --type concept --status stable

# Inspect index freshness without changing anything.
python3 tools/memory.py index --status

# Run the recall-quality gate (exit 0 iff all 7 criteria pass).
python3 tools/memory.py eval
```

A first run builds the index transparently; you never have to call `index` by hand. The
human output cites each hit by path and title, shows a matched snippet, and ends with a
one-line freshness footer on **stderr** (so stdout stays pipe-clean):

```
knowledge/notes/hybrid-search-combines-bm25-and-dense.md  — Hybrid search combines BM25 and dense  [status/stable]
    …recall strategy is «hybrid» «search»: BM25 keyword «ranking» fused with dense vector…
knowledge/archive/dense-only-vector-search-is-the-recall-baseline.md  — Dense only vector search is the recall baseline  [status/archived] [stale]
    …This has been superseded by «hybrid» «search» (BM25 + dense + RRF), which the…
```

## Key Concepts

- **The derived index** — a SQLite database at `.cache/fts5/index.db` holding three tables:
  `meta` (bookkeeping), `manifest` (one row per note: hash, status, tags, sensitivity, …),
  and `notes_fts` (the FTS5 virtual table — the *searchable text only*). It is disposable:
  delete it and the next command rebuilds it.
- **Freshness is automatic** — every `recall` and `eval` reconciles the index against the
  vault first (REQ-IDX-03). A content hash (SHA-256) is authoritative; an `mtime`+`size`
  fast-path skips unchanged files. Recall never runs against a stale index.
- **Scope** — by default only the lifecycle folders (`inbox`, `notes`, `archive`) are
  indexed and searched. The exempt folders (`sources`, `maps`) are excluded by default and
  added with `--include-sources`.
- **Ranking that respects the lifecycle** — relevance (`bm25`) is multiplied by a
  **status weight** (`stable`/`open` > `developing` > `seed` > `archived`), so at equal
  relevance a current note outranks the one it superseded. Archived hits are tagged
  `[stale]`; undistilled `seed` notes older than 30 days are tagged `[aged]` and hidden
  unless you pass `--include-aged`.
- **Conflict flagging** — when two notes that contradict each other appear in the same
  result set, both are marked. An explicit `conflicts-with:` link is a deterministic
  `⚠ conflict`; a heuristic (durable notes that share a `theme/*` and carry opposing
  `claim:`/`decision:` lines) raises an advisory `⚠ possible conflict`.
- **Negative memory** — a note with `sensitivity: secret` in its frontmatter is **never**
  written into `notes_fts` and can never surface in a result, even with `--include-sources`.
  This is enforced twice (at index time and at query time); see
  [Architecture → Security model](./architecture.md#security-model-the-two-layer-secret-filter).
- **The eval gate** — `tools/recall_eval.json` defines seven recall-quality criteria
  (usefulness, precision, provenance, freshness, conflict, retention, negative-memory). The
  `eval` command runs each through the shipped pipeline and reports `GATE: n/7`; CI fails the
  build on anything below 7/7.

## Subcommands

`tools/memory.py` is a single CLI with five subcommands. FTS5 recall adds `index` and `eval`
and rewrites `recall`; `capture` and `verify` are unchanged.

| Subcommand | What it does |
|------------|--------------|
| `recall [QUERY] [--tag] [--type] [--status] [--json] [--include-sources] [--include-aged]` | Full-text search the vault and print ranked, cited, marker-annotated hits. Auto-refreshes the index first. |
| `index [--status] [--rebuild] [--include-sources]` | Build/refresh (or report on) the derived FTS5 store. Rarely needed by hand — recall self-manages it. |
| `eval [--json]` | Run the recall-quality gate from `tools/recall_eval.json`; report per-criterion PASS/FAIL and `GATE: n/7`. |
| `capture …` | Write a canonical note into `knowledge/inbox/` (unchanged from the bootstrap glue). |
| `verify NOTE` | Check a note against the convention contract / SC-3 (unchanged). |

See [api-reference.md](./api-reference.md) for every flag, exit code, and the public Python
API.

## Configuration

There is **no config file** and no required setup. Behavior is governed by built-in
constants and two optional inputs:

- **`PAIOS_REPO_ROOT`** (env var, optional) — overrides the repo root, and therefore both the
  vault (`<root>/knowledge`) and the cache (`<root>/.cache/fts5/`). Unset, everything resolves
  script-relative. The test suite uses it to run against a throwaway temp vault.
- **Frontmatter fields** (per note, both optional and additive) — `sensitivity:`
  (`open` | `sensitive` | `secret`; only `secret` changes indexing) and `conflicts-with:`
  (a `"[[wikilink]]"` to the note this one contradicts). Both pass `verify` unchanged.

Tunable ranking/retention constants (status weights, the 30-day seed-decay window, the audit
log size bounds) live at the top of `tools/memory.py` and are documented in
[Configuration](./guides/integration.md#tuning-knobs).

## Further Reading

- [Architecture](./architecture.md) — the index store, the refresh pipeline, ranking,
  conflict detection, the two-layer secret filter, and data flow
- [API Reference](./api-reference.md) — every subcommand, flag, exit code, data type, and
  constant
- [Integration Guide](./guides/integration.md) — running recall day to day, wiring the eval
  gate into CI, consuming `--json`, the seed corpus, and troubleshooting

**Canonical homes** (this doc set links to, and does not duplicate, these):

- [architecture/pillars/1-memory.md](../../../architecture/pillars/1-memory.md) — the memory
  pillar and the recall Build Plan this feature advances
- [knowledge/CONVENTIONS.md](../../../knowledge/CONVENTIONS.md) — the note convention contract
  (`verify` enforces it; recall reads the same `status/*` and `theme/*` tags)
- [Bootstrap docs](../bootstrap/README.md) — `capture`/`verify` and the underlying note model
