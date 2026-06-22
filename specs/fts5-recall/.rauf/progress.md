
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
