# Integration Boundary

This is the **single canonical home** for the boundary between the PAI-OS substrate (this
repo) and the surrounding `~/.claude` ecosystem: the integration seam, the precedence /
ownership model, the approval boundaries, and the (documented-only) future source-of-truth
path. Other docs — including `AGENTS.md` and
[`architecture/pillars/3-orchestration.md`](../architecture/pillars/3-orchestration.md) —
**link here** rather than redefining these rules.

> **Integrate, not absorb (C-3).** Bootstrap moves **no** `~/.claude` config into the repo.
> Nothing here is a migration; this file documents the seam so the repo and the ecosystem
> stay distinct, composable layers. See [`roadmap/roadmap.md`](../roadmap/roadmap.md) for the
> phases where any of this would change.

---

## 1. The `~/.claude` seam — integrate, not absorb (REQ-INT-01, C-3)

The repo **references** the surrounding agent ecosystem by convention; it does **not** copy
it in. The seams (verified against `~/.claude`):

- **Skills** (`~/.claude/skills/`): `graphify` (trigger `/graphify`), `diagram-generator`,
  `playwright-cli`, `starlight-docs`, and the symlinked `feature-forge`, `rauf`,
  `find-skills`. These are **referenced, not absorbed** — they remain reusable global
  capabilities; the repo does not vendor copies of them.
- **`feature-forge`** is a symlink to `/home/gary/workspace/feature-forge`. **Data-flow
  direction:** the ai-os repo is *consumed by* feature-forge — the pipeline operates on this
  repo's `specs/` tree. Data flows **INTO** forge, not out of it. There is no import
  dependency from the repo onto forge; the seam is documented only for clarity.
- **`graphify`** can write into an Obsidian vault (`--obsidian`) and serve a graph over MCP
  (`--mcp`). It is cited in the storage/retrieval **build plan**
  ([`04-architecture-definition.md`](../specs/bootstrap/04-architecture-definition.md)) as an
  existing tool to leverage **later** — it is **not wired up in bootstrap**. If it is wired up
  in a future phase, graphify must read the vault under the convention contract
  ([`00-core-definitions.md` §1–§4](../specs/bootstrap/00-core-definitions.md): frontmatter
  schema + folder↔status lifecycle + exempt-folder boundary). In particular it MUST honor the
  exempt-folder rule (`knowledge/sources/`, `knowledge/maps/`) and the negative-memory floor
  — `secret`-tier data ([`meta/security-posture.md`](security-posture.md)) must never be
  indexed or served over MCP.
- **Per-project agent memory vs. the vault schema — DISTINCT LAYERS THAT DO NOT MERGE.** The
  global per-project memory at
  `~/.claude/projects/-home-gary-workspace-ai-os/memory/` and the in-repo
  `.claude/agent-memory/` (forge verifier memory) use a `name` / `description` /
  `metadata.type` schema — agent **per-session working memory**. This is a **separate layer**
  from the vault's `tags` / `up` / `type` frontmatter schema (the durable knowledge
  substrate, [`knowledge/CONVENTIONS.md`](../knowledge/CONVENTIONS.md)). The two schemas
  serve different purposes and **intentionally do not merge** — agent scratch memory is not
  promoted into the vault automatically, and vault notes are not loaded as agent memory.

---

## 2. Future source-of-truth path (REQ-INT-02)

The repo *could* later become the source-of-truth for some `~/.claude` configuration —
for example, holding canonical skill definitions, prompt fragments, or agent conventions that
are then synced out to the global config. This is recorded here as a **possible path only**.

**No migration happens now** (PRD §6, Out of Scope). If such a migration is undertaken in a
future phase, its spec MUST specify, at minimum:

- **Sync direction** — which side is authoritative for each artifact (repo → `~/.claude`, or
  the reverse), and
- **Conflict handling** — what happens when both sides diverge.

Until that spec exists, `~/.claude` remains the home of global config and this repo remains
the home of its own substrate; neither is synced into the other. The precedence rules in §3
hold in the meantime.

---

## 3. Precedence / ownership model (REQ-INT-03)

When behavior differs between repo conventions, `AGENTS.md`, `CLAUDE.md`, the global Claude
Code config, skills/plugins, and future MCP servers, these rules decide which source wins:

1. **Repo-local conventions govern this repository's substrate and artifacts.** Within ai-os,
   [`knowledge/CONVENTIONS.md`](../knowledge/CONVENTIONS.md) and `AGENTS.md` are
   authoritative for how notes, frontmatter, folders, and artifacts are shaped. The repo-local
   `CLAUDE.md` is a redirect stub to `AGENTS.md` and defines no rule of its own.
2. **`~/.claude` provides reusable agent capabilities and global defaults** (skills, plugins,
   the global `~/.claude/CLAUDE.md`). These are general-purpose capabilities; they **do not
   override** repo-local conventions when acting on this repo. The global `CLAUDE.md` carries
   cross-project instructions and is unaffected by — and distinct from — the repo-local stub.
3. **Agent tools MAY assist but MUST NOT silently rewrite repo conventions or memory
   schemas.** Any change to a convention or schema is a human-reviewed edit, never a tool
   side-effect.
4. **A future source-of-truth migration MUST specify sync direction + conflict handling**
   (§2) before any config crosses the seam.

---

## 4. Approval boundaries (REQ-INT-03)

Even for a single-user system, some writes are autonomous and some require human approval.
This table defines which agents may write where, and which actions are gated. It cross-links
the threat-model approval category
([`meta/security-posture.md` §5.2 item 6](security-posture.md)).

| Target | Who may write | Human approval required? |
|--------|---------------|--------------------------|
| `knowledge/inbox/` | the glue (`tools/memory.py capture`); agents via the glue | **No** — capture is low-risk and always conformant |
| `knowledge/notes/`, `knowledge/archive/` | agents (distill / age memory) | **Yes** — promoting or archiving durable memory is a reviewed write |
| `architecture/`, `roadmap/`, `meta/` | authoring agents | **Yes** — definitional / governance docs change only with human approval |
| convention / schema changes (`knowledge/CONVENTIONS.md`, `AGENTS.md`) | humans | **Yes, always** — never a silent tool rewrite (ties §3 rule 3) |

At minimum: writes to `architecture/`, `roadmap/`, and `meta/`, and **any** convention or
schema change, require human approval; capture into `knowledge/inbox/` does not. The rows
above may be tuned during authoring, but this floor holds.

---

## Related

- [`meta/security-posture.md`](security-posture.md) — sensitivity tiers, negative-memory
  floor, and the threat model whose approval category §4 cross-links.
- [`architecture/pillars/3-orchestration.md`](../architecture/pillars/3-orchestration.md) —
  the orchestration pillar names C-3 (integrate, not absorb); this doc is its canonical home.
- [`knowledge/CONVENTIONS.md`](../knowledge/CONVENTIONS.md) — the vault convention contract
  that repo-local precedence (§3) makes authoritative.
- [`roadmap/roadmap.md`](../roadmap/roadmap.md) — where the deferred items (wiring graphify,
  any source-of-truth migration) appear as future phases.
