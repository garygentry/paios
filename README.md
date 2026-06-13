# PAI-OS — Personal AI OS

The canonical, version-controlled home of Gary's Personal AI OS: its definition,
its knowledge substrate, and its (minimal) running glue.

**Bootstrap = stage 0** — definition + scaffold + one proof-of-conventions script.
No pillar is fully implemented yet. See [roadmap/roadmap.md](roadmap/roadmap.md) for
the phased plan.

---

## Top-level map

| Path | Purpose |
|------|---------|
| `architecture/` | Opinionated system definition — what PAI-OS is, its five pillars, key decisions |
| `knowledge/` | Memory substrate / Obsidian vault — notes, sources, templates, conventions |
| `tools/` | Running glue — `memory.py` (capture / recall / verify), unit tests |
| `meta/` | Boundary docs — security posture, integration seam, checks, glossary |
| `roadmap/` | Phased plan — current gate block + next forge feature |
| `specs/` | Forge pipeline artifacts (PRD, tech spec, implementation specs, backlog) |
| `assets/` | Images, diagrams, attachments (Obsidian attachment zone) |

---

## Open as an Obsidian vault

The `ai-os/` folder is the vault root. Open it in Obsidian with
**Open folder as vault → select `ai-os/`**. `[[wikilinks]]` and Markdown render
natively; `.obsidian/` is gitignored. Reading/UX is expected on Windows desktop;
authoring and hosting run on the Linux host.

---

## Run the glue (no install)

`tools/memory.py` is stdlib-only Python 3 — no install step required.

```bash
# Capture a note into knowledge/inbox/
python3 tools/memory.py capture --type capture --title "My idea" "Body text here"

# Recall by keyword
python3 tools/memory.py recall "my idea"

# Verify a note against the convention contract
python3 tools/memory.py verify knowledge/inbox/my-idea.md
```

By default the glue resolves the vault relative to the script (`<repo>/knowledge`), so no
setup is required. Set `AI_OS_REPO_ROOT=/path/to/repo` to point it at an alternate
repo/vault root (used by the test suite and for advanced multi-vault use) — see
`specs/bootstrap/02-memory-cli.md` §0.3 for the resolution rules.

Full CLI reference: `specs/bootstrap/02-memory-cli.md`.  
Smoke-test procedure: `meta/sc3-check.md`.

---

## Key entry points

| What | Where |
|------|-------|
| Agent / convention first-read | [AGENTS.md](AGENTS.md) |
| What PAI-OS is (system definition) | [architecture/overview.md](architecture/overview.md) |
| Memory conventions (full contract) | [knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md) |
| Where it's going (phased roadmap) | [roadmap/roadmap.md](roadmap/roadmap.md) |
| Domain vocabulary | [meta/glossary.md](meta/glossary.md) |
| Capture/recall/verify glue | [tools/memory.py](tools/memory.py) |
