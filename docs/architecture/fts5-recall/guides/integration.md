# FTS5 Recall — Integration Guide

How to use the recall engine in practice: running searches, letting the index manage itself,
wiring the eval gate into CI, consuming `--json`, growing the seed corpus, tuning the ranking,
and troubleshooting. No install, no daemon, no dependencies — stdlib Python 3 only.

## Running recall day to day

From anywhere in the repo (the vault and cache resolve script-relative):

```bash
# Natural-language search — ranked, cited, marker-annotated.
python3 tools/memory.py recall "how does the vault track facts over time"

# Combine a query with structured filters (parity with the old recall).
python3 tools/memory.py recall "routing" --type concept --status stable

# Filter-only listing — omit the query to list everything that passes the filters.
python3 tools/memory.py recall --tag theme/memory --status developing

# Widen scope to the exempt provenance folders.
python3 tools/memory.py recall "deep research" --include-sources

# Surface aged seed notes that are hidden by default.
python3 tools/memory.py recall "cache embeddings" --include-aged
```

You never have to build the index first — the first `recall` builds it, and every subsequent
one refreshes it incrementally before searching.

### When to use recall

- You want **relevance-ranked** retrieval over the vault, with current notes preferred over
  superseded ones and contradictions flagged.
- You want a **machine-readable** result set for another tool (`--json`).
- You want a fast exact-membership **filter** by tag/type/status, with or without a query.

### When *not* to use it

- For **semantic / vector** similarity. Recall is lexical (FTS5 + bm25 with Porter stemming);
  concept-level matching across different wording is the next item on the memory pillar's Build
  Plan, not this feature.
- To **edit or write** notes. Recall is read-only over the vault; use `capture` to add notes.
- To retrieve **secrets**. A `sensitivity: secret` note is never indexed and never returned —
  that is the point, not a limitation to work around.
- As an **MCP / network** service. The engine is local and egress-free by design.

## Letting the index manage itself (and when to intervene)

`recall` and `eval` refresh the index automatically, so the `index` command is for the rare
cases you want to act on it directly:

```bash
# Check freshness without writing anything.
python3 tools/memory.py index --status

# Force a full rebuild (e.g. after changing the indexed scope or a schema bump).
python3 tools/memory.py index --rebuild

# Pre-warm the index including the exempt folders.
python3 tools/memory.py index --include-sources
```

If the index ever gets corrupted, you don't need to do anything: the next command deletes the
disposable DB and rebuilds it once automatically. You can also just `rm -rf .cache/fts5/` — it
is gitignored and rebuilt on demand.

## Wiring the eval gate into CI

`eval` exits `0` only when all seven recall-quality criteria pass, which makes it a drop-in
gate. The project's CI already runs it after the unit tests:

```yaml
# .github/workflows/ci.yml
- name: Eval gate (recall 7/7)
  run: python3 tools/memory.py eval
```

The same job type-checks with `py_compile` and runs the unit suite via
`python3 -m unittest discover -s tools -p 'test_*.py'`. To reproduce the full gate locally:

```bash
python3 -m py_compile tools/memory.py tools/test_memory.py tools/test_recall.py
python3 -m unittest discover -s tools -p 'test_*.py'
python3 tools/memory.py eval        # must print GATE: 7/7
```

For a machine-readable gate result, use `--json`:

```bash
python3 tools/memory.py eval --json
# {"gate": "7/7", "passed": 7, "total": 7, "criteria": [ ... ]}
```

## Consuming `--json` from another tool

`recall --json` prints a single JSON array on stdout and nothing else (the freshness footer
goes to stderr), so it pipes cleanly:

```bash
# Titles of the top 3 hits.
python3 tools/memory.py recall "hybrid search" --json \
  | python3 -c 'import json,sys; [print(h["title"]) for h in json.load(sys.stdin)[:3]]'

# Only hits flagged as conflicting.
python3 tools/memory.py recall "routing default" --json \
  | python3 -c 'import json,sys; [print(h["path"]) for h in json.load(sys.stdin) if "conflict" in h["markers"]]'
```

Each object has exactly `{path, title, snippet, type, status, created, score, markers}`, where
`markers` holds the raw values (`stale`, `aged`, `conflict`, `possible-conflict`). No match
prints `[]`.

## The seed corpus

The eval gate runs against real notes in `knowledge/`, not fixtures — so eval measures recall
quality on genuine content. The corpus is distilled and includes, by design:

- A **staleness pair** (a `status/stable` note that supersedes a `status/archived` one) so the
  `freshness` criterion can assert current-over-stale ordering.
- A **conflict trio** of routing-policy notes linked by `conflicts-with:`, exercising the
  deterministic conflict floor.
- A **near-miss** note that shares vocabulary but should *not* top a related query (precision).
- An **aged seed** for the retention/decay behavior.
- A **fake-credential secret note** (`sensitivity: secret`, an obviously-fake token) proving
  the negative-memory exclusion — it must never appear in any result.

When you add to the corpus, keep two things true: every lifecycle note must still pass
`python3 tools/memory.py verify` (the SC-3 gate), and `eval` must still reach `GATE: 7/7`. If a
new note changes ranking enough to break a criterion, update the relevant case in
`tools/recall_eval.json` or tune the knobs below — don't weaken the assertion.

## Tuning knobs

The ranking and retention behavior is governed by constants at the top of `tools/memory.py`,
all intentionally volatile:

| Knob | Default | Effect of changing it |
|------|---------|-----------------------|
| `STATUS_WEIGHTS` | stable/open `1.0`, developing `0.8`, seed `0.6`, archived `0.3` | How strongly the lifecycle status reorders pure relevance. |
| `DEFAULT_STATUS_WEIGHT` | `0.6` | Weight applied to notes with an unknown/absent status. |
| `SEED_DECAY_DAYS` | `30` | How long a `seed` note stays "fresh" before it is `[aged]` + hidden. |
| `SEED_AGE_PENALTY` | `1000.0` | How hard an aged seed is demoted (kept large enough to sink below all fresh hits). |
| `AUDIT_MAX_BYTES` / `AUDIT_KEEP_LINES` | `1_000_000` / `5000` | Audit-log rotation threshold and retained-line count. |

After changing any of these, re-run `python3 tools/memory.py eval` — the gate is the
regression net that keeps a tuning change from silently degrading recall quality.

## Pointing the engine at another vault

By default the vault is `<repo>/knowledge` and the cache is `<repo>/.cache/fts5/`. Set
**`PAIOS_REPO_ROOT`** to redirect the repo root (and therefore both), exactly as the test suite
does to run against a throwaway temp vault:

```bash
export PAIOS_REPO_ROOT=/tmp/scratch-vault
mkdir -p "$PAIOS_REPO_ROOT/knowledge/notes"
python3 tools/memory.py capture --type concept --title "Scratch note" "isolated content"
python3 tools/memory.py recall "scratch"     # builds /tmp/scratch-vault/.cache/fts5/index.db
unset PAIOS_REPO_ROOT
```

This is the only environment knob, and there are no hardcoded absolute paths.

## Driving the engine in-process

Because `memory.py` is a plain module, you can call it without spawning a subprocess — put
`tools/` on `sys.path`, then drive the CLI or call the pipeline functions:

```python
import sys
sys.path.insert(0, "tools")
import memory

# Drive the CLI in-process; returns the exit code.
code = memory.main(["recall", "hybrid search", "--json"])

# Or run the pipeline directly against an open index.
conn = memory._open_index_or_rebuild()
try:
    stats = memory._refresh_index(conn, memory.INDEX_SCOPE_DEFAULT)
    q = memory.RecallQuery(
        query="hybrid search", tag=None, note_type=None, status=None,
        as_json=False, include_sources=False, include_aged=False,
    )
    ranked = memory._detect_conflicts(memory._rank_hits(memory._fts_search(conn, q), q))
    for rh in ranked:
        print(rh.hit.path, rh.score, rh.markers)
finally:
    conn.close()
```

## Troubleshooting

| Symptom | Cause / fix |
|---------|-------------|
| `error: SQLite was built without FTS5 …` | The host's SQLite lacks the FTS5 module. Use a Python whose `sqlite3` is built with FTS5 (the CI images are). This is not corruption and is never auto-rebuilt. |
| A note you expected is missing from results | Check it isn't `sensitivity: secret` (never indexed); isn't an aged `seed` (try `--include-aged`); and is in an in-scope folder (`sources/`/`maps/` need `--include-sources`). The stderr footer shows the active scope and skip counts. |
| Results look stale after editing a note | They shouldn't — refresh runs every recall. If a filesystem doesn't update `mtime`/`size`, the content hash still catches it on the next run; `index --rebuild` forces a clean rebuild. |
| `eval` prints `GATE: 6/7` (or lower) | A recall-quality regression. The failing line names the criterion and the first offending case; inspect that query against `recall`, then fix the note, the case in `recall_eval.json`, or a tuning knob. |
| `eval dataset error: …` | `tools/recall_eval.json` is missing, malformed, has a bad `schema_version`, or its `criteria` aren't exactly the seven keys. |
| A `⚠ possible conflict` looks wrong | The heuristic is advisory and durable-tier only. To assert a contradiction deterministically, add a `conflicts-with:` link between the two notes (that produces the hard `⚠ conflict` instead). |

## Related

- [README](../README.md) — overview, quick start, key concepts
- [API Reference](../api-reference.md) — flags, exit codes, data types, constants
- [Architecture](../architecture.md) — the index store, ranking, conflict detection, and the
  two-layer secret filter
- [knowledge/CONVENTIONS.md](../../../../knowledge/CONVENTIONS.md) — the note convention contract
  recall reads (`status/*`, `theme/*`, the exempt folders)
- [meta/security-posture.md](../../../../meta/security-posture.md) — the sensitivity tiers and
  negative-memory posture
