
## Item 002 — sensitivity/conflicts-with frontmatter (additive)
- Added `_note_sensitivity`, `_note_conflicts_with`, `_resolve_conflict_target` after `_first_status` in tools/memory.py.
- `_resolve_conflict_target` uses slug-uniqueness (bootstrap 00 §4.2): reduces value to slug, rglobs `<slug>.md` under vault_root(), returns repo-relative path only when exactly one match.
- Fields are additive: `_parse_frontmatter_lines` already preserves arbitrary keys (hyphenated keys like `conflicts-with` work), and verify_note only checks the required core — so notes with/without these fields both pass verify.
- Gotcha: valid NoteType enum values are source|concept|question|capture (NOT "note"); use these in test fixtures.
