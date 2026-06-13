## Item 001 — substrate layout migration (done)
- The 3 research reports were ALREADY tracked (committed in cf7d1d7), not untracked as the spec/item text said — so no `git add` was needed before `git mv`; a plain `git mv` worked.
- New layout is live: architecture/, architecture/pillars/, roadmap/, tools/, meta/, meta/archive/, knowledge/{inbox,notes,archive,maps,sources,sources/reports,templates}/.
- Legacy dirs (plans/, 00-inbox/, 01-sources/, 02-notes/, 03-maps/, 04-vision/, templates/) are gone. templates/ disappeared automatically once emptied (git doesn't track empty dirs).
- `git status` shows only renames + the 4 intentional `.gitkeep` deletions; no content deletions.
- Moved files retain ORIGINAL content (e.g. inbox/sources READMEs, the 3 note templates) — later items (004/005/006) rewrite/normalize them.

## Item 002 — tools/memory.py (done)
- Spec 02 ships the full reference implementation; assembled it verbatim into one stdlib-only file. Types from spec 00 §6 inlined directly (no internal package).
- Verified end-to-end against a temp vault via `AI_OS_REPO_ROOT=/tmp/...`: capture→verify(9 ✓)→recall all exit 0; overwrite + empty-slug exit 1; bad --type exits 2 (argparse); all 9 ViolationCodes trigger; sources/ + maps/ print `exempt`.
- Test the CLI by importing as a sibling (`sys.path.insert(0,'tools'); import memory`) or invoking `python3 tools/memory.py …` with `AI_OS_REPO_ROOT` set to a throwaway dir — never touch the real knowledge/ tree.
- NOTE for item 003: `python3 -m unittest tools.test_memory` relies on tools/ being importable as a package. Py3 namespace packages make this work WITHOUT a tools/__init__.py (confirmed `import memory` as sibling works); if the discovery form fails, add tools/__init__.py.
- recall warns to stderr for each unparseable note on EVERY run but still exits 0 and prints valid hits — expected.
