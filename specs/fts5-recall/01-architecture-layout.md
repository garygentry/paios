# 01 — Architecture & Layout (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> How fts5-recall is structured in the repo: where code lives, the CLI surface, the helper
> inventory, the derived-artifact layout, and the config/CI touchpoints that must change
> together. Binds to types/constants/paths in `00-core-definitions.md`. The single-file
> convention is preserved — fts5-recall **extends** `tools/memory.py`, it does not add a package.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-IDX-02 | Derived, disposable, not-in-VCS index | 4 (layout), 5 (.gitignore) |
| REQ-RECALL-03 | Filter parity preserved on the existing surface | 2 (CLI), 3 (cmd_recall) |
| REQ-MAINT-01 | Single recall surface; engine volatile | 2, 3 |
| REQ-SEC-03 | Writes only outside knowledge/ | 4 (paths) |
| SC-8 | stdlib-only, no install | 6 (deps) |
| C-1 / C-4 | stdlib; integrates with memory.py | 3, 6 |

## 1. Directory Tree (full)

```
paios/
├── tools/
│   ├── memory.py            # EXTENDED — new index/eval subcommands; recall re-pointed at FTS5;
│   │                        #   new index/manifest/ranking/snippet/conflict/audit/eval helpers
│   ├── recall_eval.json     # NEW — declarative eval dataset (spec 05 §2)
│   ├── test_recall.py       # NEW — unittest suite for fts5-recall (spec 06)
│   └── test_memory.py       # UNCHANGED — existing bootstrap glue tests
├── knowledge/
│   ├── inbox/               # seed corpus lands here too (status/seed notes; spec 05 §4)
│   ├── notes/               # seed corpus: staleness + conflict pairs (spec 05 §4)
│   ├── archive/             # seed corpus: superseded note of the staleness pair
│   ├── sources/  maps/      # exempt; indexed only under --include-sources (OQ-1)
│   └── ...                  # READMEs, templates, CONVENTIONS.md (unchanged)
├── .cache/                  # NEW, GITIGNORED — derived artifacts (REQ-IDX-02, REQ-SEC-03)
│   └── fts5/
│       ├── index.db         # SQLite FTS5 store (00 §4 schema)
│       └── audit.log        # hashed-query JSONL audit (00 §3 AuditRecord; spec 02 §5)
├── .gitignore               # EXTENDED — add /.cache/
├── forge.config.json        # EXTENDED — testCommand/typeCheckCommand (spec 06 §1)
└── .github/workflows/ci.yml # EXTENDED — py_compile + test steps add test_recall.py
```

No new top-level directories inside `knowledge/`; the vault is read-only for this feature.

## 2. CLI Surface (the public contract)

`memory.py` gains two subcommands and re-points `recall`. `capture`/`verify` are untouched.

| Command | Flags / args | Handler | Spec |
|---|---|---|---|
| `recall [QUERY]` | `--tag --type --status` (parity) `--json --include-sources --include-aged` | `cmd_recall` (rewritten) | 03 |
| `index` | `--rebuild --status --include-sources` | `cmd_index` (new) | 02 §6 |
| `eval` | `--json` | `cmd_eval` (new) | 05 §3 |
| `capture` / `verify` | unchanged | `cmd_capture` / `cmd_verify` | bootstrap |

`build_parser()` (`memory.py` L857) is extended: the `recall` subparser gains `--json`,
`--include-sources`, `--include-aged`; new `index` and `eval` subparsers are added, each setting a
`func` default (the established dispatch pattern). The three existing recall flags keep identical
semantics (REQ-RECALL-03, parity verified in spec `03` §2 + `06`).

## 3. Module Layout — `cmd_recall` rewrite & helper inventory

`cmd_recall` is rewritten to the pipeline: `_refresh_index()` → build `RecallQuery` →
`_fts_search()` (join MATCH+manifest) → `_rank_hits()` → render (`_render_hits_human` /
`_render_hits_json`) → `_audit()`. Exit `0` regardless of match count (REQ-RECALL-05). The
substring `_matches_query`/`_iter_recall_notes` recall path is retired and removed; the
indexer walks the vault via `_indexable_notes()` instead — spec `02` §3.

Private helpers added to the single file (names normative; grouped by owning spec doc):

| Helper | Purpose | Spec |
|---|---|---|
| `_open_index()` / `_assert_fts5()` | open/create DB; probe FTS5 (→ `IndexUnavailableError`) | 02 §2 |
| `_meta_get(conn, key)` / `_meta_set(conn, key, value)` | meta-table key accessors | 02 §2 |
| `_create_schema(conn)` / `_drop_schema(conn)` | apply/teardown the DDL | 02 §2 |
| `_indexable_notes(scope)` | walk in-scope folders, skip README/secret | 02 §3 |
| `_file_sha256(path)` | content hash (REQ-IDX-03) | 02 §3 |
| `_index_one(conn, note)` / `_build_index_row(note)` | upsert one note → manifest + notes_fts | 02 §3 |
| `_refresh_index(conn, scope)` → `IndexStats` | content-hash incremental reconcile | 02 §3 |
| `_count_exempt_on_disk(scope)` | count exempt-folder `.md` files for the OBS-02 footer | 02 §4 |
| `_rebuild_index(conn, scope)` | drop + recreate (`--rebuild`) | 02 §6 |
| `_open_index_or_rebuild()` | shared open path: `_open_index()` + one auto-rebuild on corruption | 02 §6 |
| `_read_stats(conn, scope)` → `IndexStats` | read-only stats builder for `index --status` | 02 §6 |
| `_print_index_status(stats)` | freshness-summary printer | 02 §6 |
| `_fts_search(conn, q)` → `list[Hit]` | sanitized MATCH joined to manifest; the matched excerpt is projected inline via the FTS5 `snippet()` expression (`_FTS_SNIPPET_EXPR`) | 03 §4, §7 |
| `_sanitize_match(query)` | quote tokens, neutralize FTS operators | 03 §6 |
| `_rank_hits(hits, q)` → `list[RankedHit]` | status weight + seed decay + markers | 03 §5 |
| `_status_weight(status)` / `_seed_age_penalty(status, created)` | ranking terms | 03 §5 |
| `_detect_conflicts(ranked)` | floor + heuristic flagging | 04 §2/§3 |
| `_body_of(hit)` | re-read note body via `parse_note(repo_root()/hit.path).body` for the conflict heuristic's durable-tier pair set (read-only) | 04 §3 |
| `_render_hits_human(ranked, stats)` / `_render_hits_json(ranked)` | output | 03 §8 |
| `_audit(op, query, hits, scope)` / `_rotate_audit()` | hashed JSONL audit | 02 §5 |
| `_run_eval(dataset)` → `list[CriterionResult]` | eval harness | 05 §3 |

## 4. Derived-Artifact Layout (REQ-IDX-02, REQ-SEC-03)

- **Index DB:** `.cache/fts5/index.db` (schema `00` §4). Fully rebuildable (`index --rebuild`);
  never required in VCS; carries no authority.
- **Audit log:** `.cache/fts5/audit.log` (JSONL; `00` §3). Bounded by rotation (`00` §6).
- Both resolved via `_cache_dir()` (`00` §5) → honors `PAIOS_REPO_ROOT` for test isolation.
- **C-5 (single-user):** a single local writer is assumed; no inter-process locking. A crash
  mid-refresh is recoverable via `--rebuild` (the index is disposable). (tech-spec §3.2)

## 5. Config / CI Touchpoints (must change together)

| File | Change | Spec |
|---|---|---|
| `.gitignore` | add `/.cache/` | here |
| `forge.config.json` | `testCommand` → `python3 -m unittest discover -s tools -p 'test_*.py'`; `typeCheckCommand` → also `py_compile tools/test_recall.py` | 06 §1 |
| `.github/workflows/ci.yml` | `py_compile` step += `tools/test_recall.py`; unit-test step → the `discover` command. `verify-vault` SC-3 gate unchanged (now also sweeps seed-corpus notes — they must pass) | 06 §1 |

These are required for the feature to be green in CI; the backlog (forge-4) must schedule them
alongside the code.

## 6. Dependencies

- **Runtime:** Python 3.10–3.12, **stdlib only** (`sqlite3`+FTS5, `hashlib`, `json`, `time`, plus
  memory.py's existing imports). No third-party packages, no install, no network (C-1/C-2/SC-8).
- **Internal:** the existing `tools/memory.py` symbols (`00` §8). No other repo module imports
  fts5-recall; future Phase-2/Phase-3 build *on* this CLI surface.
- **Implemented first:** `00-core-definitions.md`.

## 7. Verification

- [ ] `memory.py --help` lists `capture`, `recall`, `index`, `eval`, `verify`; `recall --help` shows the 3 parity flags + `--json/--include-sources/--include-aged`.
- [ ] `capture`/`verify` behavior byte-identical to bootstrap (no regression).
- [ ] `.cache/fts5/` is created on first index/recall and is matched by `/.cache/` in `.gitignore` (`git status` shows it untracked).
- [ ] `python3 -m unittest discover -s tools -p 'test_*.py'` runs BOTH `test_memory` and `test_recall`.
- [ ] No third-party import anywhere in `memory.py`/`test_recall.py` (grep clean).
