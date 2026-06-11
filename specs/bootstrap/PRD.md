# Bootstrap — Product Requirements Document

> Feature: `bootstrap` · Forge pipeline stage 0 · Status: draft v1
> Working title for the system: **AI OS / Personal AI OS (PAI-OS)** — final name is an open question.

## 1. Problem Statement

Gary wants to leverage AI/LLMs efficiently and coherently across three life domains —
**coding projects, business/work, and personal life** — as a single individual. Today
that leverage is ad hoc: capabilities are scattered (a large but loosely organized
Claude Code ecosystem, raw research, one-off scripts), the central concept ("a Personal
AI OS") is only vaguely defined, and this repository is a placeholder Obsidian vault with
seed notes and three raw deep-research reports.

There is no shared, durable foundation that answers *"what is my Personal AI OS, what are
its parts, and how do I build it?"* — and no version-controlled home to hold those parts
as they come into being.

**Bootstrap solves the foundation problem.** It turns this repository into the canonical,
version-controlled **home (substrate) of the Personal AI OS** by producing:
1. a crisp, **opinionated definition/architecture** of *Gary's* PAI-OS (decisions + the
   credible alternatives that were set aside), grounded in the three research reports and
   organized around the field's converged 5-pillar model;
2. a **repo scaffold and conventions** to hold the system's future parts, legible to
   humans *and* to AI agents that read the repo as operating context;
3. the **knowledge/memory pillar specified most deeply** — including hand-usable
   conventions and a build plan — because it is the cross-cutting layer that serves all
   three domains; and
4. **one minimal, runnable piece of "glue"** that exercises the memory layer, proving the
   conventions work in practice rather than only on paper.

Bootstrap therefore ships **exactly one piece of running software** — that minimal glue
proof — and **no other executable pillar implementation** (see C-6, REQ-GLUE-01, SC-4, and
§6). Everything else in this version is definition and scaffold.

**Why now.** The research is in hand and the field has converged on a recognizable
"assembly" pattern (memory · retrieval · orchestration · routing · deployment, stitched
by MCP, often with a coding-agent harness as the kernel). Gary already operates a heavy
Claude Code setup to integrate with. Capturing the definition and scaffold now prevents
the next phases from being built on sand.

## 2. User Stories

**Primary actor — Gary (author, operator, sole user):**
- As the builder, I want a single document set that unambiguously defines what my PAI-OS
  *is* and *is not*, so I stop re-deriving the concept every time I sit down to work on it.
- As the builder, I want each of the five pillars to have a recorded decision plus the
  alternatives I rejected and why, so future-me (and collaborators) can trust the choices
  without re-running the research.
- As a knowledge worker, I want hand-usable capture → distill → recall conventions for my
  knowledge/memory layer, so I can start accumulating durable personal memory today,
  before any automation exists.
- As the operator, I want a phased roadmap where each next pillar is framed as its own
  forge feature, so I always know the concrete next action.
- As a pragmatic frontier-model user, I want the architecture to reflect that I default to
  hosted frontier models (Claude etc.), so the design fits how I actually work rather than
  a privacy-first ideal I won't follow.

**Secondary actor — AI agents (Claude Code and others) reading the repo as context:**
- As an agent, I want the repo's conventions and structure to be machine-legible,
  unambiguous, and at stable paths, so I can correctly act on them without guessing.

**Tertiary actor — future human collaborator:**
- As a newcomer, I want the definition and scaffold to be self-explanatory, so I can
  understand the system and its roadmap without a verbal handoff.

## 3. Functional Requirements

### 3.1 PAI-OS Definition & Architecture

- **REQ-DEF-01**: Produce an opinionated architecture for *Gary's* PAI-OS that, for each
  pillar, commits to a specific approach AND documents the credible alternatives set aside,
  with rationale. (Decision document, not a neutral survey.)
  - Priority: P0
- **REQ-DEF-02**: The architecture must cover all five pillars: (a) Memory/Context ("brain"),
  (b) Storage & Retrieval ("filesystem"), (c) Orchestration & Harness ("kernel"),
  (d) Model Routing ("CPU"), and (e) Deployment & Interface (incl. the Linux-server /
  Windows-desktop / phone split).
  - Priority: P0
- **REQ-DEF-03**: The architecture must explicitly answer "what the PAI-OS *is* and *is
  not*" — its boundary versus a chatbot, an agent framework, and a traditional OS.
  - Priority: P0
- **REQ-DEF-04**: Decisions must reflect the captured constraints: pragmatic
  frontier/cloud-first model posture; integrate-with (not absorb) the existing ~/.claude
  ecosystem; one machine now but designed toward multi-machine + phone.
  - Priority: P0
- **REQ-DEF-05**: The definition must be grounded in and traceable to the three deep-research
  reports (Claude/Gemini/GPT) — claims and decisions cite or link the relevant report(s).
  - Priority: P1
- **REQ-DEF-06**: Structure the definition as a **master overview** plus **vault-native,
  linked deep-dive notes** per pillar (Obsidian style, `[[wikilinks]]`), not a single
  monolith or formal ADRs.
  - Priority: P1

### 3.2 Repo Scaffold & Conventions

- **REQ-SCAF-01**: Reorganize the repository into a substrate layout that provides a clear,
  documented home for each pillar's current and future artifacts. The existing 00–04
  numbered vault layout may be fully reimagined.
  - Priority: P0
- **REQ-SCAF-02**: Conventions (naming, paths, where things live, how to add a new part)
  must be written down in a discoverable place and be both human-readable and
  machine-legible. Paths must be stable so agents can rely on them.
  - Priority: P0
- **REQ-SCAF-03**: Provide an agent-facing entry point (a root context/conventions document
  an agent reads first) that lets an AI agent correctly act on the repo's conventions
  without additional prompting.
  - Priority: P0
- **REQ-SCAF-04**: Relocate the three research reports to an appropriate home within the new
  layout and index/reference them from the definition.
  - Priority: P1
- **REQ-SCAF-05**: Archive the existing seed notes (Master MOC, "What is an AI OS", Vision
  One-Pager) to a reference/archive location (history preserved); author the new definition
  fresh rather than editing them in place.
  - Priority: P1
- **REQ-SCAF-06**: The repo must remain openable as an Obsidian vault (Markdown + wikilinks
  continue to work) after restructuring.
  - Priority: P1

### 3.3 Knowledge / Memory Layer (priority pillar)

- **REQ-MEM-01**: Specify the memory/knowledge pillar to greater depth than any other pillar:
  the memory model (tiers/working vs. durable vs. archival as applicable), the
  capture → distill → recall lifecycle, and the chosen approach with its alternatives.
  - Priority: P0
- **REQ-MEM-02**: Deliver **hand-usable conventions** for the memory layer that can be used
  manually today: folder schema, note templates, tagging/linking rules, and a defined
  retrieval/recall approach.
  - Priority: P0
- **REQ-MEM-03**: Provide a written **build plan / backlog** for the eventual *automated*
  memory layer — what gets built later and in what order (the implementation itself is out
  of scope for bootstrap).
  - Priority: P1
- **REQ-MEM-04**: The memory conventions must serve all three domains (coding, work,
  personal) without being specialized to any one of them.
  - Priority: P1

### 3.4 Minimal Working Glue

- **REQ-GLUE-01**: Bootstrap must include at least one **minimal, runnable end-to-end
  capability** that exercises the knowledge/memory layer (e.g., capturing a source into the
  vault in canonical form, or recalling/searching existing notes), demonstrating the
  conventions work in practice.
  - Priority: P1
  - Notes: The exact capability (capture vs. recall vs. both) and its runtime/implementation
    are an open question for the tech spec. It must stay **minimal** — a proof of the
    conventions, not a pillar implementation.
- **REQ-GLUE-02**: The glue capability must be runnable on the Linux host with a documented,
  one-command (or near-one-command) invocation.
  - Priority: P2

### 3.5 Roadmap

- **REQ-ROAD-01**: Produce a phased, pillar-by-pillar roadmap in which bootstrap is "stage 0"
  and each subsequent pillar/major capability is framed as its own forge feature
  (forge-1-prd → …), giving a concrete next-action path.
  - Priority: P0
- **REQ-ROAD-02**: The roadmap must record what is explicitly deferred (see §6) as future
  phases rather than permanent non-goals, so nothing is silently walled off.
  - Priority: P1

### 3.6 Integration Boundary (existing ~/.claude ecosystem)

- **REQ-INT-01**: Document the boundary and integration seams between the PAI-OS repo
  (substrate) and Gary's existing Claude Code ecosystem (~/.claude skills, plugins, agents,
  memory directory, and skills such as graphify). The repo references/coordinates with that
  layer; it does not move that config in.
  - Priority: P1
- **REQ-INT-02**: Note the *future* path by which the repo could become source-of-truth for
  that config (without performing any migration now).
  - Priority: P2

## 4. Non-Functional Requirements

### 4.1 Agent-Legibility & Actionability
- **REQ-NFR-AGENT-01**: All scaffold conventions and definition artifacts must be
  structured, unambiguous, and parseable such that an AI agent can read the repo and act
  correctly on its conventions (the "agent-actionable" done bar). Stable paths, explicit
  rules, no reliance on tacit knowledge.
  - Priority: P0
  - Acceptance: satisfied by the **SC-3 check** (§8). Additionally, every convention an
    agent must follow is stated as an explicit rule with a single canonical location (a
    stable, documented path) and no contradictory statement elsewhere — verifiable by
    enumerating the convention rules and confirming each has exactly one authoritative home.

### 4.2 Maintainability
- **REQ-MAINT-01**: Artifacts are living documents expected to change; the structure must
  make it cheap to revise a single pillar decision without rewriting the whole set
  (favoring linked deep-dives over one monolith).
  - Priority: P1
- **REQ-MAINT-02**: Decisions carry enough rationale ("why") that they can be revisited
  later without re-running the original research.
  - Priority: P1

### 4.3 Provenance
- **REQ-OBS-01** (traceability): Definition claims and decisions are traceable to their
  source (the research reports or Gary's stated constraints), so the reasoning trail is
  auditable.
  - Priority: P1

### 4.4 Portability
- **REQ-PORT-01**: Authoring/hosting happens on a headless Linux server while day-to-day
  reading/UX happens on Windows (and eventually a phone); artifacts and conventions must not
  assume a single OS/GUI and must render in Obsidian on the desktop.
  - Priority: P1

### 4.5 Security & Privacy Posture
- **REQ-SEC-01**: The architecture must state the data-sensitivity / privacy posture
  explicitly (pragmatic frontier/cloud-first), including a documented stance on what classes
  of data may or may not be sent to hosted models — even though enforcement mechanisms are
  future work.
  - Priority: P1

### 4.6 Performance, Scalability, Accessibility
- **REQ-NFR-NA-01**: Runtime performance and multi-user scalability are **not** drivers for
  bootstrap (single user, documents + one minimal script). Accessibility beyond
  readable-Markdown is out of scope. Recorded here to make the non-applicability explicit.
  - Priority: P2

## 5. Constraints

These are accepted constraints (organizational/existing-infrastructure), not preferences to
be re-derived. Each is tagged `[mandate]` (inviolable for this version),
`[directional]` (design-toward intent, not required to function now), `[preference]`
(soft lean), or `[context]` (background, not a constraint to satisfy). Note that
**requirement-level** must/should/nice-to-have is carried by the P0/P1/P2 labels in §3–§4,
not by this section.

- **C-1 — Model posture:** Pragmatic **frontier/cloud-first** — hosted Claude et al. are the
  default `[mandate]`; privacy/local is secondary and handled case-by-case `[preference]`.
- **C-2 — Environment:** Host and develop on a **headless Linux server**, and **v1 runs on
  one machine** `[mandate]`; primary desktop/UI-UX is **Windows** `[mandate]`;
  **phone/remote reach** and **multi-machine** are near-/medium-term `[directional]`.
- **C-3 — Ecosystem:** Must **integrate with, not absorb,** the existing ~/.claude Claude
  Code ecosystem (skills, plugins, agents, memory, graphify). `[mandate]`
- **C-4 — Obsidian:** The repo is opened as an **Obsidian vault**; Markdown + `[[wikilinks]]`
  must keep working. `[mandate]`
- **C-5 — Pipeline/VCS:** Work proceeds via the **feature-forge** pipeline on git branch
  `forge/bootstrap`; `gitCommitAfterStage` is enabled; commits use the `forge` prefix.
  `[mandate]`
- **C-6 — Minimalism of glue:** Any running glue must remain minimal (a conventions proof),
  not a pillar implementation. `[mandate]`
- **C-7 — Research basis:** The three reports in the repo are the grounding evidence; their
  named tools/models are a mid-2026 snapshot and may be volatile. `[context]`

## 6. Out of Scope (deferred to roadmap, not permanent non-goals)

Per the decision to *defer rather than wall off*, the following are explicitly **not** part
of bootstrap but are sequenced as future forge phases (§3.5):

- Full implementations of any pillar beyond the single minimal glue capability — including
  model serving/routing, built MCP servers/connectors, and the automated memory layer
  (only its *build plan* is in scope).
- Migrating the ~/.claude configuration into the repo (only the boundary/path is documented).
- Multi-user, sharing, or collaboration features.
- Provisioning real cloud or homelab infrastructure, secure remote access, or a
  phone/messaging bridge.
- Any enforcement mechanism for the privacy/data-sensitivity posture (posture is documented;
  enforcement is later).

## 7. Open Questions

- **OQ-1:** Final **name/identity** for the system (currently "AI OS / PAI-OS").
- **OQ-2:** Which **minimal glue** capability ships (capture, recall, or both) and its
  runtime/implementation — to be resolved in the tech spec (REQ-GLUE-01).
- **OQ-3:** Exact **substrate folder layout** — to be proposed in the tech spec; the PRD
  only requires that homes exist, are documented, and are stable.
- **OQ-4:** Granularity of the **data-sensitivity tiers** under the cloud-first posture.
- **OQ-5:** Whether **feature-forge** is the permanent mechanism for subsequent pillars or
  just the current one.

## 8. Success Criteria

Bootstrap is **done** when (the "agent-actionable" bar):

- **SC-1:** Reading the repo, Gary can unambiguously state what his PAI-OS is and is not,
  and **every one of the five pillars has a documented decision**. Each pillar decision
  records (a) the chosen approach, (b) at least one credible rejected alternative with
  rationale, and (c) at least one citation/link to a source report (per REQ-DEF-05).
- **SC-2:** The **memory/knowledge conventions are usable by hand today** — Gary can capture
  and recall a real note following only the written conventions.
- **SC-3:** An **AI agent can read the repo and correctly act on its conventions** without
  extra prompting. **Concrete check:** a fresh AI agent, given only the repo's root context
  document and a sample source, places a new note at the path the conventions dictate and
  populates all required metadata/frontmatter fields — and the result matches the convention
  doc's spec with **zero deviations** in both path and required fields. (The exact harness
  for running this check may be finalized in the tech spec; the pass/fail predicate above is
  fixed here.)
- **SC-4:** The **one minimal glue capability runs successfully** on the Linux host.
- **SC-5:** The **roadmap names the next forge feature** to run **and** gives it a
  one-paragraph scope sketch sufficient to start its `forge-1-prd` (per REQ-ROAD-01's
  "concrete next-action path").
- **SC-6:** The three **research reports are relocated and referenced**, and the **seed notes
  are archived**.
