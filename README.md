# paios — Personal AI OS

**A durable, plain-text home for your knowledge — one you capture into and recall from on
demand, and that AI agents can operate over.** Notes live as Markdown files in a version-
controlled vault, so your memory outlives any single chat session. Capture a thought in
seconds; find it again later, ranked and with its source intact.

> [!WARNING]
> **Early, experimental architecture.** This repo is at **stage 0 — bootstrap**: an
> opinionated definition, the substrate scaffold, and one proof-of-conventions CLI. The
> memory layer has working glue (including local full-text recall), but **no pillar is
> fully implemented yet**. Conventions, layout, and the CLI surface may change. Treat it
> as a foundation to build on, not a finished product. See
> [roadmap/roadmap.md](roadmap/roadmap.md) for the phased plan.

---

## Quickstart

No install step — `tools/memory.py` is **stdlib-only Python 3**: no `pip`, no virtualenv,
no dependencies.

```bash
git clone https://github.com/garygentry/paios.git && cd paios

# Capture your first note (lands in knowledge/inbox/ as a status/seed note)
python3 tools/memory.py capture --type capture --title "My first note" "Something worth keeping."

# Recall it (full-text, ranked, with provenance)
python3 tools/memory.py recall "first note"
```

`capture` writes `knowledge/inbox/my-first-note.md` — a conformant Markdown note with the
title as its H1 and canonical frontmatter. `recall` searches the vault and prints ranked
hits as `path — title [status]` plus a snippet, so you can trace every result to its source.

That's the whole loop. Want the fuller tour — verifying notes, the index, running it as an
Obsidian vault? See **[QUICKSTART.md](QUICKSTART.md)**.

---

## How it works

A few ideas explain the whole thing:

- **The vault owns the state.** Nothing important lives only in a chat. Knowledge is
  captured into a plain-text vault (`knowledge/`) and recalled on demand, by hand or by
  tool. Conversations come and go; the files persist.
- **Three memory tiers, identified by folder.** *Working* — `knowledge/inbox/` — fast,
  low-stakes capture (`status/seed`). *Durable* — `knowledge/notes/` — distilled,
  load-bearing knowledge (`status/developing` → `stable` → `open`). *Archival* —
  `knowledge/archive/` — kept for provenance, aged out of active recall (`status/archived`).
- **capture → distill → recall.** *Capture* a raw thought into the inbox; *distill* the
  keepers into durable notes, promoting their status as they mature; *recall* them later
  with provenance intact. Promoting a note moves the file *and* bumps its status together,
  so the folder and its `status/*` tag always agree.
- **File-as-identity.** A note's identity is its filename, which is `slug(H1) + ".md"`.
  The title is the H1 heading — there is no `title:` or `id:` field. Capture refuses to
  silently overwrite an existing note.
- **Sensitivity tiers.** Data is `open` (fine for any hosted model), `sensitive` (trusted
  providers, human-approved egress), or `secret` (credentials — never leaves the host,
  never persisted). In bootstrap this is *documented intent*, not yet an enforced control.

For the full treatment — what paios is and is *not*, the operating model, and why it's
"OS-like" — see [architecture/overview.md](architecture/overview.md). The complete
authoring rules live in [knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md); the
sensitivity posture in [meta/security-posture.md](meta/security-posture.md).

---

## The five pillars

paios is organized into five pillars, each an analogy to part of an operating system. The
pillar set is fixed; each decision lives in its own deep-dive under
[`architecture/pillars/`](architecture/pillars/).

| Pillar | OS analogy | One-line role | Status |
|--------|-----------|---------------|--------|
| **Memory / Context** | brain (RAM + disk) | Tiered, durable memory and the capture → distill → recall lifecycle over a plain-text vault. | Working glue (capture/recall/verify + FTS5) |
| **Storage & Retrieval** | filesystem | The vault is the filesystem; retrieval is a staged, hand-first read path, then progressively automated. | Hand search + local FTS5 index |
| **Orchestration & Harness** | kernel | The coding-agent harness is the kernel; MCP is the syscall layer; integrate-with (not absorb) the `~/.claude` ecosystem. | Planned |
| **Model Routing** | CPU / scheduler | Choosing which model runs a given call along enumerated policy dimensions; cloud-first frontier default. | Planned |
| **Deployment & Interface** | I/O + syscall surface | Where paios runs and how the operator works with it; single-machine now, multi-machine + phone directional. | Planned |

Full system definition: [architecture/overview.md](architecture/overview.md).

---

## Repository layout

| Path | Purpose |
|------|---------|
| `architecture/` | Opinionated system definition — what paios is, its five pillars, key decisions |
| `knowledge/` | Memory substrate / Obsidian vault — notes, sources, maps, templates, conventions |
| `tools/` | Running glue — `memory.py` (capture / recall / index / verify / eval) and its tests |
| `meta/` | Boundary docs — security posture, integration seam, observability, checks, glossary |
| `roadmap/` | Phased plan — the current stage plus the next forge feature |
| `specs/` | Forge pipeline artifacts (PRD, tech spec, implementation specs, backlog) |
| `assets/` | Images, diagrams, attachments (Obsidian attachment zone) |

---

## Open as an Obsidian vault

The repository root is the vault root. Open it in Obsidian with **Open folder as vault →
select the repo folder**. `[[wikilinks]]` and Markdown render natively; `.obsidian/` is
gitignored. Reading and authoring by hand work entirely within Obsidian — the CLI is
optional convenience, not a requirement.

---

## The memory CLI — reference

`tools/memory.py` is the *conventions proof*: a small, stdlib-only tool that exercises the
authoring rules end to end. The Quickstart above covers the two commands you need first
(`capture` and `recall`); the full surface is five subcommands.

```bash
# Capture a conformant note into knowledge/inbox/ (status/seed by construction)
python3 tools/memory.py capture --type capture --title "My idea" --tags theme/memory "Body text here"

# Recall by full-text query (FTS5-ranked, with provenance)
python3 tools/memory.py recall "my idea"

# Verify a single note against the convention contract
python3 tools/memory.py verify knowledge/inbox/my-idea.md

# Build or refresh the derived FTS5 index (recall refreshes it automatically too)
python3 tools/memory.py index --status      # freshness report only
python3 tools/memory.py index --rebuild     # full rebuild

# Run the recall-quality eval gate
python3 tools/memory.py eval
```

What each command does:

- **`capture`** — writes `knowledge/inbox/<slug(title)>.md` with canonical frontmatter
  (`type`, `created`, `tags` including `status/seed`), the title as the H1, and your body.
  It refuses to overwrite an existing file. Output is guaranteed to pass `verify`.
- **`recall`** — searches the vault via a local SQLite **FTS5** index and lists ranked,
  cited hits (`path — title [status]` plus a snippet). Ranking blends BM25 relevance with
  a status weight and a freshness tiebreak. Results carry quality markers — `[stale]`
  (archived), `[aged]` (an old seed), and conflict flags when notes disagree. Filter with
  `--tag` / `--type` / `--status`, widen scope with `--include-sources`, or emit JSON with
  `--json`. By default it searches the lifecycle folders only and never serves `secret`-tier
  data.
- **`index`** — manages the derived FTS5 store (`.cache/fts5/`). `--status` reports
  freshness, `--rebuild` drops and recreates it. The index is always derivable from the
  files — if they disagree, the files win and the index is rebuilt.
- **`verify`** — the machine form of the convention contract (the project's SC-3 predicate):
  seven checks covering frontmatter, the closed type/status taxonomy, the H1-equals-filename
  rule, and the folder↔status invariant. Prints one `✓`/`✗` line per check; exits non-zero
  on any violation. Files in exempt folders print `exempt` and pass.
- **`eval`** — runs the recall-quality gate over `tools/recall_eval.json`, scoring recall
  against seven criteria (usefulness, precision, provenance, freshness, conflict handling,
  retention, negative memory) and printing an `n/7` pass summary.

By default the CLI resolves the vault relative to the script, so it works from any working
directory with no setup. Set `PAIOS_REPO_ROOT=/path/to/repo` to point it at an alternate
repo/vault root (used by the test suite and for advanced multi-vault use) — see
[specs/bootstrap/02-memory-cli.md](specs/bootstrap/02-memory-cli.md) for the resolution
rules and full CLI reference.

---

## Roadmap snapshot

- **Stage 0 — Bootstrap ✅** — definition, substrate layout, and the memory glue (capture /
  recall / verify) with a test suite.
- **Local full-text recall (SQLite FTS5)** — shipped as part of the glue: cited, ranked
  recall that runs entirely on the host with no model egress.
- **Next** — semantic / vector recall (eval-gated on the text-recall baseline), MCP exposure
  of the vault, the model-routing layer, and the deployment / operator-interface surfaces.

Each future phase carries a six-field gate block (entry prerequisites, deliverable,
acceptance test, security review, docs, and the condition that unblocks the next phase). See
[roadmap/roadmap.md](roadmap/roadmap.md).

---

## For agents

If you are an AI agent acting on this repository, start with
[AGENTS.md](AGENTS.md) — the first-read convention contract — and
[knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md) for the full authoring rules. The key
boundary: capturing into `knowledge/inbox/` is low-stakes and runs freely, but durable
writes (to `knowledge/notes/`) and any edit to `architecture/`, `meta/`, or the conventions
themselves require **human approval**. When in doubt, use `memory.py capture`, which produces
conformant notes by construction.

---

## Running the tests

The test suite is stdlib-only and runs against a temporary vault:

```bash
python3 -m pytest tools/
# or, without pytest:
python3 tools/test_memory.py
```

`tools/test_memory.py` covers capture/recall/verify; `tools/test_recall.py` covers the FTS5
recall pipeline.

---

## Key entry points

| What | Where |
|------|-------|
| Get started (install + first note) | [QUICKSTART.md](QUICKSTART.md) |
| Agent / convention first-read | [AGENTS.md](AGENTS.md) |
| What paios is (system definition) | [architecture/overview.md](architecture/overview.md) |
| Memory conventions (full contract) | [knowledge/CONVENTIONS.md](knowledge/CONVENTIONS.md) |
| Where it's going (phased roadmap) | [roadmap/roadmap.md](roadmap/roadmap.md) |
| Security & sensitivity posture | [meta/security-posture.md](meta/security-posture.md) |
| Domain vocabulary | [meta/glossary.md](meta/glossary.md) |
| Capture/recall/verify glue | [tools/memory.py](tools/memory.py) |

---

## License & contributing

Released under the [MIT License](LICENSE). Contributions are welcome — please read
[CONTRIBUTING.md](CONTRIBUTING.md) first, especially the convention contract and the
human-approval boundaries.
