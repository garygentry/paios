## Item 001 — substrate layout migration (done)
- The 3 research reports were ALREADY tracked (committed in cf7d1d7), not untracked as the spec/item text said — so no `git add` was needed before `git mv`; a plain `git mv` worked.
- New layout is live: architecture/, architecture/pillars/, roadmap/, tools/, meta/, meta/archive/, knowledge/{inbox,notes,archive,maps,sources,sources/reports,templates}/.
- Legacy dirs (plans/, 00-inbox/, 01-sources/, 02-notes/, 03-maps/, 04-vision/, templates/) are gone. templates/ disappeared automatically once emptied (git doesn't track empty dirs).
- `git status` shows only renames + the 4 intentional `.gitkeep` deletions; no content deletions.
- Moved files retain ORIGINAL content (e.g. inbox/sources READMEs, the 3 note templates) — later items (004/005/006) rewrite/normalize them.

## Item 002 — tools/memory.py (done)
- Spec 02 ships the full reference implementation; assembled it verbatim into one stdlib-only file. Types from spec 00 §6 inlined directly (no internal package).
- Verified end-to-end against a temp vault via `PAIOS_REPO_ROOT=/tmp/...`: capture→verify(9 ✓)→recall all exit 0; overwrite + empty-slug exit 1; bad --type exits 2 (argparse); all 9 ViolationCodes trigger; sources/ + maps/ print `exempt`.
- Test the CLI by importing as a sibling (`sys.path.insert(0,'tools'); import memory`) or invoking `python3 tools/memory.py …` with `PAIOS_REPO_ROOT` set to a throwaway dir — never touch the real knowledge/ tree.
- NOTE for item 003: `python3 -m unittest tools.test_memory` relies on tools/ being importable as a package. Py3 namespace packages make this work WITHOUT a tools/__init__.py (confirmed `import memory` as sibling works); if the discovery form fails, add tools/__init__.py.
- recall warns to stderr for each unparseable note on EVERY run but still exits 0 and prints valid hits — expected.

## Item 003 — tools/test_memory.py (done)
- 48 stdlib unittest tests; green via both `python3 -m unittest tools.test_memory` and `python3 tools/test_memory.py`. Top-of-file `sys.path.insert(0, <thisdir>)` makes `import memory` resolve in both forms (the `-m unittest` form runs from repo root where bare `import memory` would otherwise fail).
- GOTCHA: a multi-violation note must keep NON-EMPTY frontmatter. verify treats empty frontmatter (all fields dropped) as PARSE_ERROR, which sets fm_ok=False and SHORT-CIRCUITS the field checks (MISSING_TYPE etc. never fire). For test_verify_reports_all_violations, drop only some fields and keep ≥1 tag so NO_STATUS_TAG/MISSING_TYPE/MISSING_CREATED/NO_H1 all enumerate.
- Handlers invoked via memory.main(argv) under io.StringIO + contextlib.redirect_*; argparse exit-2 tests wrap main() in assertRaises(SystemExit) and check cm.exception.code == 2.
- Date assertions evaluate datetime.date.today().isoformat() in the test body (no literal, no mocking) per spec 06 §2.2.

## Item 005 — normalize templates + Capture Note.md (done)
- Templates were already near-conformant from item 001 mv; main change: reorder to `type` first, add `created:  # YYYY-MM-DD` field, fix `02-notes/`→`knowledge/notes/` ref, drop `❓` from Question H1 (spec 03 §2.3 note: keeps slug(H1)==filename).
- Capture Note.md created per §2.4 (type:capture, tags [capture, status/seed], source/source-url optional).
- Verified a Capture-instantiated note (title+created resolved) passes `memory.py verify` with 9 ✓, exit 0. The Source/Concept/Question templates keep {{title}} placeholders — scaffold, not required to verify.

## Item 023 — final acceptance gates (done)
- SC test suite GREEN: 48 tests via both `python3 -m unittest tools.test_memory` and `python3 tools/test_memory.py`.
- SC-4 smoke (capture→recall→verify of "Smoke test note") all exit 0; smoke note removed (not left as artifact).
- SC-3 (meta/sc3-check.md): hand-authored knowledge/inbox/rag-vs-graphrag.md → verify 9 ✓ exit 0, filename == slug(H1)+.md in lifecycle folder. PASS.
- SC-2: same note located by `recall --tag theme/memory graphrag`; verify clean. PASS. Scratch note removed after check.
- SC-7 existence: all spec 01 §4.2 artifacts present (architecture/overview + 5 pillars, roadmap, tools, AGENTS/CLAUDE/README, CONVENTIONS, 6 meta/*, 4 templates, Sources MOC, 3 reports, 4 folder READMEs). §4.3 structural: Operating Model section present; security-posture threat categories present; 1-memory ## Build Plan present; roadmap 6-field gate blocks present.
