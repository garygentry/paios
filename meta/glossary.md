# Glossary

Canonical home for PAI-OS domain vocabulary (REQ-SCAF-07, REQ-NFR-AGENT-01). Every other doc that uses a term links here; no other doc redefines a term.

---

**forge feature** — A unit of work driven through the feature-forge pipeline (`forge-1-prd → forge-2-tech → …`); each future pillar or capability is framed as its own forge feature. See `roadmap/roadmap.md`.

**glue** — A minimal piece of running software that exercises the conventions end-to-end (here: `tools/memory.py`); a *conventions proof*, not a full pillar implementation (C-6).

**GraphRAG** — Retrieval over a knowledge *graph* (entities + relations), not just text chunks; the `graphify` tool is a future enabler per the memory build plan in `architecture/pillars/1-memory.md`.

**harness** — The agent runtime (e.g., Claude Code) that loads context, calls tools and models, and applies approval gates — the concrete thing acting as kernel in PAI-OS.

**kernel** — The orchestration/harness core that schedules work and mediates tool calls; in PAI-OS the coding-agent harness plays this role (OS analogy). See `architecture/pillars/3-orchestration.md`.

**MCP** — Model Context Protocol — the standard "syscall layer" by which agents reach external tools and data. Security caveats: `meta/security-posture.md`.

**memory tiers (working / durable / archival)** — The three lifecycle tiers mapped to `knowledge/inbox/` · `knowledge/notes/` · `knowledge/archive/` via `status/*` tags. Full contract: `knowledge/CONVENTIONS.md`.

**RAG** — Retrieval-augmented generation — pulling relevant notes or passages into model context at query time.

**router** — The model-routing layer ("CPU/scheduler") that selects which model handles a task according to policy dimensions (task type, sensitivity, cost, latency). See `architecture/pillars/4-model-routing.md`.

**substrate** — This repository: the version-controlled home that holds the system's parts — architecture definition, knowledge vault, and glue scripts.

**vault** — The Obsidian-openable `knowledge/` tree of Markdown notes and `[[wikilinks]]`; the memory substrate of PAI-OS.
