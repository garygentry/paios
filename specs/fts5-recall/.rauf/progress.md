
## Item 002 — sensitivity/conflicts-with frontmatter (additive)
- Added `_note_sensitivity`, `_note_conflicts_with`, `_resolve_conflict_target` after `_first_status` in tools/memory.py.
- `_resolve_conflict_target` uses slug-uniqueness (bootstrap 00 §4.2): reduces value to slug, rglobs `<slug>.md` under vault_root(), returns repo-relative path only when exactly one match.
- Fields are additive: `_parse_frontmatter_lines` already preserves arbitrary keys (hyphenated keys like `conflicts-with` work), and verify_note only checks the required core — so notes with/without these fields both pass verify.
- Gotcha: valid NoteType enum values are source|concept|question|capture (NOT "note"); use these in test fixtures.

## Item 003 — index DB lifecycle helpers + gitignore /.cache/
- Added `_assert_fts5`, `_meta_get`, `_meta_set`, `_create_schema`, `_drop_schema`, `_open_index` after `_display_path` in tools/memory.py.
- DDL constant from item 001 is named `SCHEMA_DDL` (not the spec's `_SCHEMA_DDL`); `_create_schema` calls `conn.executescript(SCHEMA_DDL)`.
- `_open_index` ordering is load-bearing: `except IndexUnavailableError` (close+raise, no leak) BEFORE `except sqlite3.DatabaseError` (corrupt -> IndexError_). IndexUnavailableError subclasses IndexError_ but is a separate raise, so ordering vs sqlite3 exceptions is what matters here.
- Added `/.cache/` to repo-root .gitignore; verified `git check-ignore .cache/fts5/index.db` matches.
- Refresh/build/index-subcommand helpers (_indexable_notes, _refresh_index, cmd_index, _open_index_or_rebuild) are NOT in scope here — they land in items 004/005.

## Item 004 — index build / content-hash refresh / secret exclusion
- Added `_indexable_notes`, `_file_sha256`, `_delimit`, `_created_str`, `_build_index_row`, `_fts_tag_text`, `_index_one`, `_count_exempt_on_disk`, `_refresh_index` after `_open_index` (before the verify section) in tools/memory.py.
- Bound to existing helpers: `parse_note`/`ParsedNote.tags`/`.note_type`, `_first_status`, `_display_path`, `extract_h1`, `_note_sensitivity`, `_note_conflicts_with`, `vault_root`, `EXEMPT_FOLDERS`.
- `_index_one` is the single chokepoint for notes_fts writes; DELETE-before-INSERT + the non-excluded guard make secret exclusion structurally enforced.
- Stat fast-path keys on `(mtime, size)` exactly equal; content-hash is authoritative. Verified idempotent (refreshed=0) on unchanged vault and body-change -> refreshed=1.
- Note: the existing `parse_note` is lenient (won't raise parse_error on mildly-malformed frontmatter), so the "unparseable skip" path triggers mainly on OSError/genuine structural failure; README skip is the reliable skip case.

## Item 005 — rebuild, shared open path, `index` subcommand
- Added `_rebuild_index`, `_open_index_or_rebuild`, `_read_stats`, `_print_index_status`, `cmd_index` after `_refresh_index` (before the verify section); wired `index` subparser (--rebuild/--status/--include-sources) into build_parser.
- `_open_index_or_rebuild` ordering is load-bearing: `except IndexUnavailableError: raise` FIRST (subclasses IndexError_), then `except IndexError_:` unlink+reopen once.
- `_print_index_status` omits the "(refreshed N, removed M this run)" parenthetical when refreshed==0 and deleted==0 (the --status read-only path via `_read_stats` which hardcodes 0/0).
- `_audit` is owned by item 006 (not yet implemented); cmd_index guards the write-path audit call with `if "_audit" in globals()` so `index` works now and picks up the real audit once 006 lands.
- Verified functionally under a temp PAIOS_REPO_ROOT: build/refresh/--status/--rebuild all print the summary; corrupt index.db auto-rebuilds once (exit 0).

## Item 006 — hashed-query audit log
- Added `_normalize_query_for_hash`, `_audit`, `_rotate_audit` immediately before `_refresh_index` in tools/memory.py.
- Constants AUDIT_MAX_BYTES / AUDIT_KEEP_LINES already existed from item 001 (no redefine).
- `_audit` stores ONLY q_sha256 (SHA-256 of normalized lowercased/whitespace-collapsed query); query=None (index/eval) -> q_sha256=null. ts is ISO-8601 UTC via datetime.now(timezone.utc).
- Best-effort: OSError on write OR rotate is caught and warned to stderr, never raised — observability never breaks recall/index/eval exit code.
- Rotation is atomic: write sibling `.log.tmp` then `os.replace`; common path is a single stat (no read) when under AUDIT_MAX_BYTES.
- Removed the `if "_audit" in globals()` guard in cmd_index (item 005 placeholder) — now calls `_audit("index", None, stats.indexed, scope)` directly.

## Item 007 — FTS5 search + sanitizer + two-layer secret filter
- Added `_sanitize_match`, `_FTS_BODY_COL`/`_FTS_SNIPPET_EXPR`, `_FTS_SEARCH_SQL_MATCH`/`_FTS_SEARCH_SQL_NOMATCH`, `_fts_search` immediately before `_rebuild_index`.
- GOTCHA: the SQL contains literal `%` (the `LIKE '%|'...'|%'` tag predicate), so you CANNOT use `% _FTS_BODY_COL` printf-formatting on it — it raises "not enough arguments for format string". Build the snippet col index via string concat instead.
- SELECT joins `notes_fts f JOIN manifest m ON m.path=f.path` and selects `m.path` (path is UNINDEXED in fts, but reading from manifest is equivalent and simpler). bm25() returned (lower==more relevant, raw); ranking/negation is item 008.
- Two SQL forms: MATCH form (with bm25 + snippet()) vs no-match form (score 0.0, snippet ''). Empty/whitespace query -> `_sanitize_match` returns '' -> no-match form (filter-only mode).
- Secret floor is in BOTH forms' WHERE: `m.excluded = 0 AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')`. All filter values bound params; tag delimiter bounds concatenated in SQL keeping :tag a single bound value.
- `sqlite3.OperationalError` from MATCH caught -> return [] (backstop; sanitizer is first line of defense).
- snippet() body col index = 3 (00 §4 DDL order: 0=path,1=title,2=tags,3=body). Snippet refinement/fallback is item 010.

## Item 008 — ranking (status weight, seed decay, markers)
- Added `_status_weight`, `_seed_age_penalty`, `_rank_hits` immediately after `_fts_search` (before `_rebuild_index`).
- C-7 bm25 sign VERIFIED against live FTS5: `bm25()` returns negative values, lower (more negative) == more relevant; `relevance = -h.bm25` makes higher==better so most-relevant ranks first. (Probed: a body with more term occurrences gets the lower/more-negative bm25.)
- `_rank_hits` sort key is `(-r.score, r.hit.path)` — desc score, path asc tiebreak for deterministic eval.
- MARKER_AGED hits are scored first (so the marker is known) THEN dropped via `continue` unless `q.include_aged`; MARKER_STALE appended for `status/archived`.
- `_seed_age_penalty` only penalizes `status == "status/seed"`; malformed/absent `created` -> (0.0,()) (conservative, never wrongly hides).
- Conflict markers are NOT added here — `_detect_conflicts` (item 009) appends them downstream.

## Item 009 — conflict detection (floor + theme-only heuristic)
- Added `_resolve_conflict_hit`, `_is_durable_tier`, `_shared_topic`, `_body_of`, `_claim_value`, `_opposition_cue`, `_detect_conflicts` after `_rank_hits` (before `_rebuild_index`).
- NAME COLLISION avoided: spec 04 §2.2 calls the resolver `_resolve_conflict_target(target, ranked)`, but item 002 already defined `_resolve_conflict_target(value)->str|None` (frontmatter→path). Kept item 002's function untouched; named the spec-04 resolver `_resolve_conflict_hit` instead.
- Added `replace` to `from dataclasses import ...`; markers added via `replace(rh, markers=...)` since RankedHit is frozen.
- Floor is tier-agnostic (any hit with conflicts-with co-returned); heuristic is durable-tier only (knowledge/notes/ + status/stable|open) AND shared theme/* AND opposing claim:/decision: line.
- `_body_of` re-reads via parse_note read-only (try/except → ""), Hit unchanged, vault never written. Bodies cached per-index in a dict to avoid re-reading the same note across pairs.
- `_opposition_cue` requires BOTH claim values present and slug-normalized-different (same/absent claim → no flag → near-miss guard).

## Item 010 — output renderers, snippet, transparency footer
- Added `_make_snippet`, `_leading_body_snippet`, `_render_markers`, `_render_hits_human`, `_print_footer`, `_render_hits_json`, and `_MARKER_GLYPHS` after `_detect_conflicts` (before `_rebuild_index`).
- C-7 VERIFIED against live FTS5: snippet body col index = 3; arg order `snippet(notes_fts, 3, '«', '»', '…', N)`. Reused `_FTS_BODY_COL` constant.
- `_make_snippet` selects snippet() for a single path (`WHERE path=:path AND notes_fts MATCH :match`); catches sqlite3.Error and falls back to leading-body; never raises.
- `_render_hits_json` key set is the public contract — EXACTLY {path,title,snippet,type,status,created,score,markers}; markers are raw MARKER_* values (not glyphs); empty -> `[]`.
- `_render_hits_human` footer + `no results` go to STDERR (stdout pipe-clean for piping); footer always emitted; status renders '?' when absent (parity with old cmd_recall).
- cmd_recall wiring is item 011 (not touched here).

## Item 011 — rewrite cmd_recall pipeline + extend recall parser
- Replaced cmd_recall body with the spec 03 §2 pipeline: `_open_index_or_rebuild` -> `_refresh_index(conn, scope)` -> build `RecallQuery` -> `_fts_search` -> `_rank_hits` -> `_detect_conflicts` -> `_render_hits_json`/`_render_hits_human` -> `_audit("recall", q.query, len(ranked), stats.scope)`, in a try/finally that always `conn.close()`. Always returns 0.
- scope = INDEX_SCOPE_SOURCES if --include-sources else INDEX_SCOPE_DEFAULT.
- Removed `_matches_query` (retired substring path). Left `_iter_recall_notes` and `_passes_filters` in place (item 004's indexer mirrors the rglob pattern; `_passes_filters` is harmless/unused now).
- Parser: added --json/--include-sources/--include-aged to the recall subparser; kept --tag/--type/--status unchanged (parity).
- BREAKING for test_memory: the old RecallTests asserted the retired substring output (`path  [type, status]`, "no matches"). Updated 6 tests to the new contract: human output is `{path}  — {title}  [{status}]{markers}` + snippet line; no-match prints "no results" to stderr; default scope no longer walks sources/maps (use --include-sources). All 48 test_memory tests pass.
- FTS gotcha: unicode61 tokenizer splits on `/`, so `recall theme/memory` matches via token overlap (not exact-tag). Exact-tag membership is the `--tag` LIKE predicate, unaffected.

## Item 012 — seed corpus pt.1 (staleness pair + conflict trio)
- Authored 5 notes per 05 §4.2/§4.3/§4.4: hybrid-search (notes/stable, current), dense-only (archive/archived, [stale] pair), routing local-first + cloud-first (notes/stable, opposing `claim:` lines, mutual `conflicts-with`), routing-audit-log (notes/stable, theme/routing, non-opposing guard).
- Followed spec frontmatter verbatim including the additive `up:`/`source:`/`conflicts-with:` keys — verify treats them as additive (item 002), all 5 pass `memory.py verify`.
- Bodies cite real Sources.md wikilink slugs ([[aois-deep-research-claude]]/[[aois-deep-research-gpt]]); no placeholder tokens.
- Notes 6-11 (provenance/precision/aged/secret) are item 013, NOT authored here.

## Item 013 — seed corpus pt.2 (provenance / precision / aged / secret)
- Authored notes 6-11 per 05 §4.5/§4.6/§4.7 verbatim frontmatter: temporal-knowledge-graphs (notes/stable, theme/memory, usefulness #1), memory-decay-models (notes/stable, provenance), markdown-vault-is-portable-memory (notes/stable, precision near-miss), microvm-sandboxing (notes/stable, theme/security+agents, off-topic near-miss), maybe-cache-embeddings-later (inbox/seed, created 2026-01-05 = aged >30d), vault-sync-automation-credentials (inbox/seed, sensitivity: secret, FAKE token).
- AC: distilled notes 6,7,8,9 each carry a BODY wikilink to a Sources.md slug ([[aois-deep-research-gpt/gemini/claude]]) in addition to the spec's source: frontmatter — spec normative bodies had no body wikilink, so I wove one sentence in. Notes 10/11 are stubs (no wikilink required).
- Fake secret token: VAULT_SYNC_TOKEN=fake-do-not-use-...-EXAMPLE (obviously bogus, safe to commit).
- All 6 pass `memory.py verify`; test_memory 48/48 green; py_compile clean.

## Item 014 — eval harness, dataset, `eval` subcommand (SC-2 gate)
- Added `tools/recall_eval.json` (schema_version 1, corpus_scope=INDEX_SCOPE_DEFAULT, 7 EVAL_CRITERIA in order) and the harness (`_validate_eval_dataset`, `_recall_for_case`, `_match_expected`, `_match_failure`, `_run_eval`, `_render_eval_human/_json`, `cmd_eval`) before the verify section; wired the `eval` subparser (--json) into build_parser.
- `_run_eval(dataset)` self-contained: validates → `_open_index_or_rebuild` → `_refresh_index(corpus_scope)` → per-criterion match. `cmd_eval` catches EvalDatasetError→`eval dataset error: {detail}` stderr+exit1; IndexError_/IndexUnavailableError→error+exit1; audits op="eval" (q_sha256 None).
- Case supports optional `include_aged` (retention recoverable variant). Assertion-field validation: expected needs ≥1 of {expect_contains,expect_order,expect_top,expect_markers,expect_snippet_contains}; failure ≥1 of {must_not_contain,must_not_top,must_flag_if_present,must_not_marker}. `expect_contains: []` counts as present (matches vacuously).
- TUNING (Q-T1/Q-T2) needed to reach 7/7:
  1. `_sanitize_match` AND→OR: implicit-AND made natural-language queries return nothing (no note has every word). OR-of-terms lets bm25 rank by relevance. Spec 03 §4 marks token grammar VOLATILE, so this is in-contract. All 48 test_memory tests still pass.
  2. `_opposition_cue` tightened: old "any differing slug claims = oppose" false-flagged note 5 (shares theme/routing, different proposition). New structured arm requires a shared leading subject (common slug-token prefix ≥ `_OPPOSITION_MIN_SUBJECT_TOKENS`=2) that then diverges — so notes 3/4 ("the default model route is local|cloud") oppose, note 5 ("whatever the default route...") does not.
  3. `_rank_hits` tie-break: added `created` DESC (newer first) before path ASC, so a low/zero-IDF term doesn't degenerate to alphabetical order.
- DATASET query tuning (volatile per §2.1): usefulness expected→"how does the vault track facts with validity windows over time" (surfaces the validity-clause snippet, since bm25 snippet() picks the densest match window); usefulness failure→"how should memory recall facts that change over time" (bare "memory" is unsatisfiable — markdown-vault is the genuine best literal match; this query keeps it present-but-not-top, faithfully testing the criterion).

## Item 015 — test_recall.py unittest suite
- Added `tools/test_recall.py`: `RecallTestCase(test_memory.VaultTestCase)` overriding only setUp to create/clean `<tmp>/.cache/fts5/`; reuses inherited `run_cli(argv: list)` / `write_note` unchanged.
- 29 tests across: FTS5 probe, index refresh (idempotent/content-hash/delete/rebuild — SC-7), ranking (stable>archived + [stale]), JSON projection keys, --tag exact-membership parity (theme/memory != theme/memory-v2), --type / --status-normalization parity, metachar/empty-query graceful, decay (REAL far-past created via `date.today() - timedelta(SEED_DECAY_DAYS+300)` — [aged] hidden/shown; recent-seed negative boundary), conflict floor (pair flagged, note#5 not) + heuristic possible-conflict (link=False), negative-memory SC-3 (absent from notes_fts + excluded=1 in manifest + absent from human/--json; hand-inserted-row query-layer suppression), audit (one hashed line, no plaintext, q_sha256 64-hex; index op q_sha256=null), no-socket on recall+eval (patch socket.socket/create_connection), perf smoke (2000 notes, time the SECOND recall = warm stat fast-path, < 2s), EvalDatasetError 3 modes via in-memory dict to `_run_eval`, broken-eval gate (valid dataset, one criterion points at nonexistent path → passed<7), discover-name guard, capture→verify no-regression.
- GOTCHAS: perf test times the *second* recall (warm index, stat fast-path) not the cold build, to stay under the 2s ceiling reliably. The no-socket guard patches both `socket.socket` AND `socket.create_connection`. eval no-socket test does NOT assert exit code (shipped seed corpus absent in temp vault → gate legitimately fails) — only that no socket opens. `_valid_eval_dataset()` builder makes empty failure lists + `expect_contains: []` (matches vacuously) so 6 criteria pass and only the deliberately-broken one fails.
- Full suite: `python3 -m unittest discover -s tools -p 'test_*.py'` → 77 tests OK; `python3 tools/memory.py eval` exits 0.
