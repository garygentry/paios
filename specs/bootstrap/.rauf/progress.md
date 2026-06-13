## Item 001 — substrate layout migration (done)
- The 3 research reports were ALREADY tracked (committed in cf7d1d7), not untracked as the spec/item text said — so no `git add` was needed before `git mv`; a plain `git mv` worked.
- New layout is live: architecture/, architecture/pillars/, roadmap/, tools/, meta/, meta/archive/, knowledge/{inbox,notes,archive,maps,sources,sources/reports,templates}/.
- Legacy dirs (plans/, 00-inbox/, 01-sources/, 02-notes/, 03-maps/, 04-vision/, templates/) are gone. templates/ disappeared automatically once emptied (git doesn't track empty dirs).
- `git status` shows only renames + the 4 intentional `.gitkeep` deletions; no content deletions.
- Moved files retain ORIGINAL content (e.g. inbox/sources READMEs, the 3 note templates) — later items (004/005/006) rewrite/normalize them.
