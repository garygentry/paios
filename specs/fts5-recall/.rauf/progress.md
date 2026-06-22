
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
- Verified functionally under a temp AI_OS_REPO_ROOT: build/refresh/--status/--rebuild all print the summary; corrupt index.db auto-rebuilds once (exit 0).

## Item 006 — hashed-query audit log
- Added `_normalize_query_for_hash`, `_audit`, `_rotate_audit` immediately before `_refresh_index` in tools/memory.py.
- Constants AUDIT_MAX_BYTES / AUDIT_KEEP_LINES already existed from item 001 (no redefine).
- `_audit` stores ONLY q_sha256 (SHA-256 of normalized lowercased/whitespace-collapsed query); query=None (index/eval) -> q_sha256=null. ts is ISO-8601 UTC via datetime.now(timezone.utc).
- Best-effort: OSError on write OR rotate is caught and warned to stderr, never raised — observability never breaks recall/index/eval exit code.
- Rotation is atomic: write sibling `.log.tmp` then `os.replace`; common path is a single stat (no read) when under AUDIT_MAX_BYTES.
- Removed the `if "_audit" in globals()` guard in cmd_index (item 005 placeholder) — now calls `_audit("index", None, stats.indexed, scope)` directly.
