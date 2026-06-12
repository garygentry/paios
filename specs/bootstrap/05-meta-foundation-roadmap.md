# 05 — Meta Foundation & Roadmap

> Feature: `bootstrap` · Based on PRD v3, tech-spec v2 · Forge implementation spec
>
> The **authoring contract** for the SC-7 foundation docs and the roadmap. This document
> specifies the *required structure and substance floor* of each meta/ artifact and the
> root entry points — it does **not** author them (the loop, forge-5, does). For each
> artifact below: its single canonical home, the sections it must contain, and the floor
> of substance each section must carry to pass SC-7's existence/structure check and the
> `06-testing-strategy.md` verification pass.
>
> **Scope discipline.** Per REQ-NFR-AGENT-01 (one authoritative home per rule), the docs
> specified here **link** to canonical homes rather than redefining rules. The convention
> contract lives in `knowledge/CONVENTIONS.md` (authored per `03-knowledge-conventions.md`,
> normatively shaped by `00-core-definitions.md`); domain vocabulary in `meta/glossary.md`;
> sensitivity tiers in `meta/security-posture.md`. SC-7 is an **existence + single-canonical
> -home + structural-conformance** check (PRD §8), not a content-completeness bar — full
> elaboration of these docs belongs to later phases.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-SCAF-03 | Agent-facing entry point read first | 1 (AGENTS.md), 2 (CLAUDE.md) |
| REQ-SCAF-07 | Glossary: single canonical home for domain vocabulary | 4 |
| REQ-INT-01 | Document the ~/.claude integration seam | 7 |
| REQ-INT-02 | Note the future source-of-truth path (no migration now) | 7 |
| REQ-INT-03 | Precedence / ownership model + approval boundaries | 7 |
| REQ-SEC-01 | Data-sensitivity posture; negative-memory floor | 5 |
| REQ-SEC-02 | Minimum threat model as future-spec acceptance dimension | 5 |
| REQ-OBS-02 | Planned (not enforced) audit/observability stance | 6 |
| REQ-SPEC-01 | Thin future-spec addendum layered on feature-forge | 8 |
| REQ-ROAD-01 | Phased pillar-by-pillar roadmap; bootstrap = stage 0 | 9 |
| REQ-ROAD-02 | Deferred items recorded as future phases, not walled off | 9 |
| REQ-ROAD-03 | Each phase carries the fixed entry/exit gate block | 9 |
| REQ-MAINT-03 | Stable-vs-volatile stability markers (addendum item 3) | 8 |
| SC-5 | Roadmap names next forge feature + one-paragraph scope sketch | 9 |
| SC-7 | Foundation artifacts exist in their single canonical homes | 1–9 |

> **Cross-cutting:** REQ-NFR-AGENT-01 (one authoritative home; stable paths) governs every
> section — each doc links to canonical homes and is reachable from a stable path
> (`01-architecture-layout.md` §3). REQ-MEM-05's negative-memory floor is tied via §5.

---

## 1. AGENTS.md (REQ-SCAF-03, REQ-NFR-AGENT-01)

**Canonical home / role.** Repo root. The **single canonical conventions entry point**, read
first by any AI agent. Vendor-neutral (the PRD's secondary actor is "Claude Code *and
others*", per tech-spec §3.2). It **summarizes and links** the convention contract; it is
*not* itself the contract's home — `knowledge/CONVENTIONS.md` is (one authoritative home per
rule). AGENTS.md links, it does not redefine.

**Required-sections outline** (the structural floor for SC-7):

1. **What this repo is (one paragraph).** "This is the PAI-OS substrate — the canonical,
   version-controlled home of Gary's Personal AI OS." One sentence on the domain split
   (`architecture/` · `knowledge/` · `tools/` · `meta/`). Link `README.md` for the human
   tour, `architecture/overview.md` for the system definition.
2. **Read-first contract for agents.** A 2–4 line statement that an agent acting on this
   repo MUST follow the conventions in `knowledge/CONVENTIONS.md` before writing any note,
   and MUST NOT invent paths, frontmatter fields, or tags outside the documented taxonomy.
3. **The convention contract — summary + links (no redefinition).** A compact summary of:
   the frontmatter required core (`type`, `tags`, `created`), the closed `status/*` tag set,
   the folder↔status invariant, and the `filename == slug(H1)` identity rule — each line
   ending in a link to its canonical home. The summary must match
   `knowledge/CONVENTIONS.md` (and `00-core-definitions.md` §1) **verbatim in meaning**
   (REQ-NFR-AGENT-01). Explicitly link:
   - convention contract → `knowledge/CONVENTIONS.md`
   - domain vocabulary → `meta/glossary.md`
   - sensitivity posture → `meta/security-posture.md`
4. **Stable paths table.** Restate the agent-relied-on stable paths from
   `01-architecture-layout.md` §3 (first-read = `AGENTS.md`; full conventions =
   `knowledge/CONVENTIONS.md`; capture = `knowledge/inbox/` via `tools/memory.py capture`;
   durable = `knowledge/notes/`; templates = `knowledge/templates/`; vocabulary =
   `meta/glossary.md`; sensitivity = `meta/security-posture.md`; architecture =
   `architecture/overview.md` + `architecture/pillars/`; roadmap = `roadmap/roadmap.md`).
5. **How to capture / verify (the glue).** One-command invocations:
   `python3 tools/memory.py capture …` and `python3 tools/memory.py verify <note>` — point
   to `02-memory-cli.md` (canonical CLI spec) and `meta/sc3-check.md` (the agent-actionable
   done-bar procedure, authored per `06`).
6. **Approval boundaries (link, do not redefine).** A 2–3 line statement that agent tools
   MUST NOT silently rewrite repo conventions or memory schemas, with the full
   precedence/approval model in `meta/integration.md` (§7). State that writes to
   `architecture/`, `roadmap/`, `meta/` require human approval (§7.4).

**Substance floor.** Every rule summarized in §3/§4 must carry a link to its canonical home;
no rule is *defined* (only summarized) here. The doc must contain zero convention statement
that contradicts `knowledge/CONVENTIONS.md` or `00-core-definitions.md` (REQ-NFR-AGENT-01,
verified in `06`). The SC-3 procedure (`meta/sc3-check.md`) gives a fresh agent **only**
`AGENTS.md` + a sample source — so AGENTS.md must be self-sufficient to place a conformant
note (or to direct the agent to `tools/memory.py capture`, which guarantees conformance).

---

## 2. CLAUDE.md (REQ-SCAF-03)

**Canonical home / role.** Repo root. A **2-line stub** that only redirects to `AGENTS.md`;
it defines no rule (tech-spec §3.2, `01-architecture-layout.md` §3).

**Exact content** (the stub, verbatim — both lines required):

```markdown
# PAI-OS repo

This is a Personal AI OS substrate. Conventions for agents live in [AGENTS.md](AGENTS.md) — read it first.
```

**Distinct from the global `~/.claude/CLAUDE.md`.** This file is **repo-local** and governs
only this repository; it is *not* the user's global `~/.claude/CLAUDE.md` (which carries
cross-project instructions and is unaffected by bootstrap). The relationship — repo-local
redirect vs. global defaults — is documented in `meta/integration.md` (§7.3 precedence
model). CLAUDE.md itself must **not** restate conventions; that would create a second home
for rules whose canonical home is `AGENTS.md`/`knowledge/CONVENTIONS.md`.

**Substance floor.** Exactly a heading + one redirect sentence linking `AGENTS.md`. No rule
text. Verified in `06`: CLAUDE.md contains a link to `AGENTS.md` and no convention
definitions.

---

## 3. README.md (rewrite) (REQ-SCAF-01)

**Canonical home / role.** Repo root, **rewritten in place** (history preserved; migration
map `01-architecture-layout.md` §2.1). The **human entry point** — distinct from `AGENTS.md`
(the agent entry point). README is for a person opening the repo or the Obsidian vault.

**Required-sections outline:**

1. **What this repo is.** The PAI-OS substrate: the canonical, version-controlled home of
   Gary's Personal AI OS — its definition, its knowledge substrate, and its (minimal)
   running glue. One sentence on scope: bootstrap is **stage 0** (definition + scaffold +
   one proof-of-conventions script), not a pillar implementation. Link `roadmap/roadmap.md`.
2. **Top-level map.** A short table or tree of the domain split with a one-line gloss each:
   `architecture/` (the opinionated definition), `knowledge/` (the memory substrate /
   Obsidian vault), `tools/` (the running glue), `meta/` (boundary, posture, checks),
   `roadmap/` (the phased plan), `specs/` (forge pipeline artifacts). Mirror
   `01-architecture-layout.md` §1.
3. **Open as an Obsidian vault.** State that the repo root is an Obsidian vault: open the
   `ai-os/` folder in Obsidian; `[[wikilinks]]` and Markdown render natively; `.obsidian/`
   is gitignored. Reading/UX is expected on Windows desktop; authoring/hosting on the Linux
   host (REQ-PORT-01). Note `assets/` holds attachments.
4. **Run the glue (one command).** The minimal end-to-end proof:
   `python3 tools/memory.py capture --type capture --title "..." "body"` then
   `python3 tools/memory.py recall "..."` and `python3 tools/memory.py verify <note>` —
   Python 3 stdlib only, no install step (REQ-GLUE-02, SC-4). Point to `02-memory-cli.md`
   for the full CLI and `tools/` usage for the smoke run.
5. **Pointers.** Architecture → `architecture/overview.md`; agent conventions → `AGENTS.md`;
   memory conventions → `knowledge/CONVENTIONS.md`; roadmap / next steps →
   `roadmap/roadmap.md`; glossary → `meta/glossary.md`.

**Substance floor.** README must (a) name the system (PAI-OS), (b) show the top-level map,
(c) give the literal Obsidian-open instruction, (d) give the literal one-command glue
invocation, and (e) link `architecture/` and `roadmap/`. Verified in `06`.

---

## 4. meta/glossary.md (REQ-SCAF-07, REQ-NFR-AGENT-01)

**Canonical home / role.** `meta/glossary.md` is the **SINGLE authoritative home for the
project's domain vocabulary** (tech-spec §3.2). Every other doc that uses a term **links
here**; no other doc redefines a glossary term (the same one-authoritative-home discipline
as `AGENTS.md`/`CONVENTIONS.md`; see `00-core-definitions.md` §8).

**Required structure.** A flat, alphabetized (or grouped) term list; each entry is
`**term** — one-to-three-sentence definition` plus, where useful, a `[[wikilink]]` or path
to the doc that elaborates it. Definitions are crisp and shared-vocabulary-grade, not essays.

**Required terms (the substance floor — all must be defined):**

| Term | Definition floor (must convey) |
|------|--------------------------------|
| **kernel** | The orchestration/harness core that schedules work and mediates tool calls; in PAI-OS the coding-agent harness plays this role (OS analogy). Link `architecture/pillars/3-orchestration.md`. |
| **harness** | The agent runtime (e.g., Claude Code) that loads context, calls tools/models, and applies approval gates — the concrete thing acting as kernel. |
| **MCP** | Model Context Protocol — the standard "syscall layer" by which agents reach external tools/data; security caveats live in `meta/security-posture.md`. |
| **substrate** | This repository: the version-controlled home that holds the system's parts (definition, knowledge, glue). |
| **vault** | The Obsidian-openable `knowledge/` tree of Markdown notes + `[[wikilinks]]`; the memory substrate. |
| **memory tiers (working / durable / archival)** | The three lifecycle tiers mapped to `knowledge/inbox/` · `knowledge/notes/` · `knowledge/archive/` via `status/*` tags. Link `knowledge/CONVENTIONS.md` / `00-core-definitions.md` §3. |
| **RAG** | Retrieval-augmented generation — pulling relevant notes/passages into model context at query time. |
| **GraphRAG** | Retrieval over a knowledge **graph** (entities + relations), not just text chunks; the `graphify` tool is a future enabler (build plan, `04`). |
| **router** | The model-routing layer ("CPU/scheduler") that picks which model handles a task by policy dimensions. Link `architecture/pillars/4-model-routing.md`. |
| **glue** | A minimal piece of running software that exercises the conventions end-to-end (here: `tools/memory.py`); a *conventions proof*, not a pillar implementation (C-6). |
| **forge feature** | A unit of work driven through the feature-forge pipeline (`forge-1-prd → …`); each future pillar/capability is framed as its own forge feature (`roadmap/roadmap.md`). |

The glossary **may** add further terms (e.g., *pillar*, *operating model / runtime planes*,
*negative memory*, *sensitivity tier*) but the eleven above are mandatory. Note: the
eleven mandatory terms expand PRD REQ-SCAF-07's `"RAG/GraphRAG"` pair into two separate
entries (`RAG` and `GraphRAG`); all PRD-listed terms are covered. Where a term has a
deeper canonical home (sensitivity tiers → `meta/security-posture.md`; convention rules →
`knowledge/CONVENTIONS.md`), the glossary entry gives a short gloss **and links**, not a
competing definition.

**Substance floor.** All eleven mandatory terms present with a real definition (not a
placeholder) and, where applicable, a link to the deeper home. Verified in `06`.

---

## 5. meta/security-posture.md (REQ-SEC-01, REQ-SEC-02, REQ-MEM-05, OQ-4)

**Canonical home / role.** `meta/security-posture.md` is the **single canonical home for the
data-sensitivity posture and the minimum threat model**. It **supersedes** any
`sensitivity.md` (none is authored; this file is its replacement, tech-spec §3.9). **Posture
only — no enforcement is built in bootstrap** (PRD §6).

### 5.1 The three sensitivity tiers (REQ-SEC-01, OQ-4)

Reproduce the tiers table **verbatim with `00-core-definitions.md` §5** (this doc is the
user-facing canonical home; `00` §5 is the forge-internal normative mirror — they must agree):

| Tier | `SensitivityTier` enum | Meaning |
|------|------------------------|---------|
| `open` | `SensitivityTier.OPEN` | Fine to send to any hosted model. |
| `sensitive` | `SensitivityTier.SENSITIVE` | Personal/business; trusted frontier providers only; no retention/training. |
| `secret` | `SensitivityTier.SECRET` | Credentials/keys; never leaves the host; local-only — the **negative-memory floor** (REQ-MEM-05). |

State explicitly: the **`secret` tier IS the negative-memory floor** — the class of data that
must never be persisted to the vault or sent to hosted models (secrets, credentials,
transient chat, sensitive personal data). This ties REQ-MEM-05's negative-memory evaluation
criterion (memory pillar, `04-architecture-definition.md`). Note that a `sensitivity:`
frontmatter field **and** any enforcement are **roadmap work, not now** — no enforcement
exists in bootstrap; the glue does not read a sensitivity field (none exists). Consistent
with the cloud-first mandate (C-1) and the reports' "local-default, frontier opt-in and
audited" framing.

### 5.2 Minimum threat model (REQ-SEC-02)

Record the threat model as an **acceptance dimension every future executable / tooling / MCP
/ automation spec must address** (it is *referenced by* `meta/spec-addendum.md` §8, item 1).
**Documented as a requirement on future specs; no enforcement built in bootstrap.** Each
category below must be present, each as a short paragraph naming the threat and the
acceptance question a future spec must answer:

1. **Prompt injection — direct AND indirect.** Direct (malicious user input) and, critically,
   **indirect** injection from *retrieved* content: notes, web pages, emails, documents, and
   **tool outputs** the agent ingests. (Ground in the May-2026 CVSS-10 indirect-injection
   incident via `[[aois-deep-research-claude]]` / `[[aois-deep-research-gemini]]`.)
2. **Tool poisoning / changed descriptors.** Malicious or silently-changed MCP tool
   descriptors that alter behavior after trust was granted.
3. **Confused-deputy + token / authorization misuse.** Remote integrations tricked into
   acting with the user's authority; OAuth/token/authz-code misuse. (Ground in
   `[[aois-deep-research-gpt]]` confused-deputy / approval tiers.)
4. **Secret handling, storage, and redaction.** How secrets are kept out of context, logs,
   and persisted memory (ties §5.1 `secret` tier + REQ-MEM-05 negative memory).
5. **Local MCP / command-execution trust + filesystem scope.** Trust in locally-run MCP
   servers, command execution surface, and which filesystem paths a tool may read/write.
6. **Approval boundaries.** For file writes, shell execution, network calls, and external
   data sharing — which actions auto-run vs. require human approval (cross-link the approval
   boundaries in `meta/integration.md` §7.4).
7. **Audit logging** for tool calls and state mutations → defer the *how* to
   `meta/observability.md` (§6).

**Enforcement is future work.** Note that the mitigations the reports describe — semantic
firewall / taint-aware memory, microVM isolation, human-in-the-loop gates — are roadmap, not
built here.

**Provenance (cite explicitly).** CVSS-10 indirect-injection incident, semantic firewall /
microVM via `[[aois-deep-research-claude]]` / `[[aois-deep-research-gemini]]`; confused-deputy
/ approval tiers via `[[aois-deep-research-gpt]]`; MCP security best-practices guidance
(modelcontextprotocol.io specification + security best practices); NIST AI RMF Generative AI
Profile (NIST.AI.600-1). (PRD §4.5 REQ-SEC-02 references.)

**Substance floor.** The three-tier table (verbatim with `00` §5), the explicit
negative-memory-floor statement, **all seven threat categories** present with their
acceptance question and at least the cited provenance, and the **three REQ-SEC-02 named
references** (MCP spec URL `modelcontextprotocol.io`, MCP security best-practices URL, and
`NIST.AI.600-1`) present in the provenance section. Verified in `06`.

---

## 6. meta/observability.md (REQ-OBS-02)

**Canonical home / role.** `meta/observability.md` is the **single canonical home for the
PLANNED (not enforced) audit / observability stance** for future executable capabilities.
**Nothing is built in bootstrap** (PRD §4.3, §6).

**Required structure.** A short statement of intent + the **audit-event checklist** + the
log-format decision + an explicit "not enforced now" note.

**The audit-event checklist (substance floor — all must be listed).** For a future executable
capability, a lightweight audit record should capture:

- which **model** was called,
- what **context** was sent,
- which **tools** were exposed,
- which **tool calls** actually ran,
- what **files changed**,
- what **memory** was read / written,
- which **approvals** were requested or bypassed.

**Log format.** Lightweight **Markdown or JSONL** suffices at personal scale — no enterprise
telemetry stack. State this explicitly (it is the proportionality decision).

**Not enforced now.** Reiterate: this is the *plan* future executable specs must satisfy
(referenced by `meta/spec-addendum.md` §8 item 1's audit-logging dimension and by the threat
model's audit category, §5.2 item 7); bootstrap builds no logging.

**Provenance.** Ground in the reports' trace / eval tooling (`[[aois-deep-research-claude]]`,
`[[aois-deep-research-gpt]]`) and the NIST AI RMF Generative AI Profile (NIST.AI.600-1).

**Substance floor.** All seven audit events listed; the Markdown/JSONL proportionality call
stated; the "planned, not enforced in bootstrap" disclaimer present. Verified in `06`.

---

## 7. meta/integration.md (REQ-INT-01, REQ-INT-02, REQ-INT-03)

**Canonical home / role.** `meta/integration.md` is the **single canonical home for the
boundary to the `~/.claude` ecosystem, the precedence/ownership model, the approval
boundaries, and the (documented-only) future source-of-truth path** (tech-spec §3.10, §6.1).
**No config is migrated now** (PRD §6 Out of Scope).

### 7.1 The `~/.claude` seam — integrate, not absorb (REQ-INT-01, C-3)

Document the seams (verified from `~/.claude`, tech-spec §6.1) — the repo **references** these
by convention; it does **not** copy them in:

- **Skills** (`~/.claude/skills/`): `graphify` (trigger `/graphify`), `diagram-generator`,
  `playwright-cli`, `starlight-docs`, and the symlinked `feature-forge`, `rauf`,
  `find-skills`. Referenced, not absorbed.
- **`feature-forge`** is a symlink to `/home/gary/workspace/feature-forge`. **Data-flow
  direction:** the ai-os repo is *consumed by* feature-forge (the pipeline operates on
  `specs/`) — data flows **INTO** forge, not out. No import risk; documented for clarity.
- **`graphify`**: can write into an Obsidian vault (`--obsidian`) and serve a graph over MCP
  (`--mcp`). Cited in the storage/retrieval **build plan** (`04`) as an existing tool to
  leverage later — **not** wired up in bootstrap. If later wired up, graphify reads the vault
  under the `00-core-definitions.md` §1–§4 convention contract (frontmatter schema +
  folder↔status lifecycle + exempt-folder boundary); it MUST honor the exempt-folder rule
  (`sources/`, `maps/`) and the negative-memory floor (`secret`-tier data must never be
  indexed or served over MCP).
- **Per-project agent memory vs. the vault schema — DISTINCT LAYERS THAT DO NOT MERGE.**
  `~/.claude/projects/-home-gary-workspace-ai-os/memory/` and the in-repo
  `.claude/agent-memory/` (forge verifier) use a `name` / `description` / `metadata.type`
  schema — agent per-session working memory. This is a **separate layer** from the vault's
  `tags` / `up` / `type` schema (the durable knowledge substrate). State the relationship
  explicitly; the schemas **intentionally do not merge**.

### 7.2 Future source-of-truth path (REQ-INT-02)

Note **how** the repo *could* later become source-of-truth for `~/.claude` config — documented
**only**, **no migration now** (PRD §6). A future migration must specify **sync direction +
conflict handling** (carried into §7.3).

### 7.3 Precedence / ownership model (REQ-INT-03)

State which source wins when behavior differs between repo conventions, `AGENTS.md`,
`CLAUDE.md`, global Claude Code config, skills/plugins, and future MCP servers:

- **Repo-local conventions govern this repository's substrate and artifacts.** Within ai-os,
  `knowledge/CONVENTIONS.md` / `AGENTS.md` are authoritative.
- **`~/.claude` provides reusable agent capabilities and global defaults** (skills, plugins,
  global `CLAUDE.md`) — it does not override repo-local conventions for this repo.
- **Agent tools MAY assist but MUST NOT silently rewrite repo conventions or memory
  schemas.** Any change to a convention or schema is a human-reviewed edit, not a tool
  side-effect.
- **A future source-of-truth migration MUST specify sync direction + conflict handling**
  (ties §7.2).

### 7.4 Approval boundaries (REQ-INT-03)

Define **which agents may write where**, and **which actions require human approval even for a
single-user system**. The substance floor is a table of this shape:

| Target | Who may write | Human approval required? |
|--------|---------------|--------------------------|
| `knowledge/inbox/` | the glue (`memory.py capture`); agents via the glue | No (capture is low-risk, always conformant) |
| `knowledge/notes/`, `knowledge/archive/` | agents (distill/age) | Yes — promoting/archiving durable memory is a reviewed write |
| `architecture/`, `roadmap/`, `meta/` | authoring agents | **Yes** — definitional/governance docs change only with human approval |
| convention/schema changes (`CONVENTIONS.md`, `AGENTS.md`) | humans | **Yes, always** — never a silent tool rewrite (ties §7.3) |

(The exact rows may be tuned during authoring, but the doc must state, at minimum: writes to
`architecture/`, `roadmap/`, `meta/` and any convention/schema change require human approval;
`knowledge/inbox/` capture does not.) Cross-link the threat-model approval category
(`meta/security-posture.md` §5.2 item 6).

**Substance floor.** All seams of §7.1 documented (incl. the explicit "data flows INTO forge"
and "distinct layers do not merge" statements); future source-of-truth path noted as
documented-only; the four precedence rules stated; the approval-boundaries table present.
Verified in `06`.

---

## 8. meta/spec-addendum.md (REQ-SPEC-01)

**Canonical home / role.** `meta/spec-addendum.md` is the **project-level future-spec
contract — a THIN layer ON the feature-forge pipeline**, not a standalone spec template
(tech-spec §3.12). It applies to **every future executable pillar feature**.

**What forge already mandates (state, then do NOT duplicate).** The addendum must first
acknowledge what feature-forge already provides, so the addendum adds only the delta:

- **Fixed spec archetypes** (`00-core-definitions`, `01-architecture-layout`,
  `NN-testing-strategy`, plus conditional subsystem/integration/migration docs).
- **Per-doc `Dependencies` + `Verification` sections.**
- **Bidirectional REQ-ID traceability** — `TRACEABILITY.md`, per-doc Requirement Coverage
  tables, and `feature-forge/scripts/validate-traceability.py`.

(Forge also mandates public interfaces, tests, and error handling — PRD REQ-SPEC-01.)

**The four forge-complementary additions (EXACTLY these four — the substance floor).** The
addendum adds **only what forge lacks** for executable pillar features:

1. **Minimum threat model + trust/approval boundaries** → `meta/security-posture.md` §5.2
   (REQ-SEC-02). Every executable/tooling/MCP spec must address the seven threat categories
   and declare its approval boundaries.
2. **Eval / acceptance plan beyond unit tests** — the **REQ-MEM-05 pattern**: a named
   evaluation set with expected results and failure examples, asserting *usefulness* (not
   mere text-match), precision/noise, provenance, freshness, conflict handling,
   retention/decay, and negative memory.
3. **Stable-vs-volatile stability markers** (REQ-MAINT-03): each decision marked *stable
   principle* vs *volatile implementation detail* (per the pillar-doc `## Stability` section,
   tech-spec §3.3); volatile claims note a review cadence and that provider-specific specs
   cite **current official docs**, not only the mid-2026 reports (C-7).
4. **Roadmap entry/exit gates** (REQ-ROAD-03): each feature's spec must carry the six-field
   gate block (§9) so the roadmap stays executable, not aspirational.

**Pipeline-agnosticism (OQ-5).** Call out explicitly that **items 1–4 are
pipeline-agnostic** — they are requirements on the *content* of any future spec, independent
of feature-forge's mechanics — so they **survive if OQ-5 resolves away from feature-forge**.
The addendum points future specs at forge's traceability mechanism (it adds no parallel
traceability format) but the four additions do not depend on forge.

**Substance floor.** The doc (a) names what forge already mandates, (b) lists **exactly the
four** additions above with their REQ ties, and (c) states the OQ-5 pipeline-agnostic
survival clause. Verified in `06`.

---

## 9. roadmap/roadmap.md (REQ-ROAD-01, REQ-ROAD-02, REQ-ROAD-03, SC-5)

**Canonical home / role.** `roadmap/roadmap.md` is the **single canonical home for the phased
pillar-by-pillar plan**. **Bootstrap is "stage 0"**; each subsequent pillar/major capability
is framed as **its own forge feature** (`forge-1-prd → …`), giving a concrete next-action path
(REQ-ROAD-01).

### 9.1 Structure

1. **Stage 0 — Bootstrap (this feature).** A short retrospective line: definition + scaffold +
   the minimal memory glue; "done" = the seven success criteria (PRD §8). No gate block needed
   for the completed stage (or a back-filled one for symmetry).
2. **The next forge feature (SC-5), named + scope-sketched.** See §9.3.
3. **Subsequent phases**, each carrying the fixed gate block (§9.2). **Deferred items (PRD §6)
   appear here as future phases, not as walled-off non-goals** (REQ-ROAD-02): full pillar
   implementations (model serving/routing, built MCP servers, the automated memory layer),
   `~/.claude` source-of-truth migration, multi-machine/phone reach, infrastructure
   provisioning, and posture **enforcement** — each becomes a phase, not a dead end.

### 9.2 The FIXED gate block (REQ-ROAD-03 — every phase, every field a verifiable statement)

Every future phase carries this block verbatim in shape; **each field must be a verifiable
statement, not a placeholder**:

```markdown
### Phase N — {pillar / capability}
- Entry prerequisites: …
- Deliverable / runnable capability: …
- Acceptance test: …
- Security / trust review: …   (ties REQ-SEC-02)
- Docs update required: …
- Next phase unblocked when: …
```

The **Security / trust review** field ties REQ-SEC-02 (the phase's spec must address the
`meta/security-posture.md` §5.2 threat model). The **Docs update required** field names which
canonical doc(s) the phase must update (e.g., a new pillar decision in
`architecture/pillars/`, a glossary term, a posture note).

### 9.3 Next forge feature — name + one-paragraph scope sketch (SC-5)

**Default first feature = build-plan item (2): local full-text recall (SQLite FTS5)** over the
hand-captured vault (tech-spec §3.7, §3.13). This is the SC-5 default — **forge-3 MAY override
with explicit rationale**, but absent direction this is the named next feature. Provide a
**one-paragraph scope sketch sufficient to start its `forge-1-prd`**: a documented command
that indexes the `knowledge/` vault into a local SQLite FTS5 store, supports a recall query
returning **cited** hits (path + matched note), **excludes the exempt folders**
(`knowledge/sources/`, `knowledge/maps/` per `00-core-definitions.md` §1.1 / tech-spec §4.3
"exempt"), and ships with the REQ-MEM-05 recall-quality eval set. It delivers the soonest
leverage on existing notes and is the smallest credible step beyond the bootstrap glue
(`tools/memory.py recall`'s substring scan).

**The worked gate example (Phase 1, local recall) — must appear verbatim in substance.** Local
recall is **"done" only when**:

```markdown
### Phase 1 — Local full-text recall (SQLite FTS5)
- Entry prerequisites: bootstrap conventions stable (SC-1/SC-2/SC-3 met); a hand-captured vault
  with notes to index; the REQ-MEM-05 recall evaluation criteria authored in
  architecture/pillars/1-memory.md.
- Deliverable / runnable capability: a documented one-command tool that indexes knowledge/ into
  a local SQLite FTS5 store and answers recall queries with cited results.
- Acceptance test: on a defined test set, the command returns the expected notes with citations
  (path + note), avoids the exempt folders (sources/, maps/), and passes the REQ-MEM-05
  recall-quality eval (usefulness + precision/noise + provenance, with failure examples).
- Security / trust review: index reads local files only; no hosted-model egress; respects the
  negative-memory floor (secret-tier data is never indexed) — meta/security-posture.md §5.
- Docs update required: architecture/pillars/1-memory.md ## Build Plan marks item (2) done;
  meta/glossary.md gains/links an "FTS5 recall" note if needed.
- Next phase unblocked when: cited local recall passes its eval set, clearing the REQ-MEM-05
  gate that blocks semantic/vector recall (build-plan item 3).
```

This gate is the canonical instance of REQ-ROAD-03's example (PRD §3.5, tech-spec §3.13):
"done only when a documented command indexes the vault, returns cited results for a test set,
avoids exempt folders, and passes the REQ-MEM-05 recall-quality eval." Subsequent phases
(semantic recall, MCP exposure of the vault, model routing, deployment/interface, etc.) each
get their own gate block, sequenced after their prerequisites.

**Substance floor.** Roadmap (a) marks bootstrap as stage 0, (b) **names the next forge
feature** (default: local FTS5 recall) **with a one-paragraph scope sketch** sufficient to
start `forge-1-prd` (SC-5), (c) gives **every** future phase **all six** gate fields as
verifiable statements (REQ-ROAD-03), and (d) records the PRD §6 deferred items as future
phases, not walled off (REQ-ROAD-02). Verified in `06`.

---

## Dependencies

- **`00-core-definitions.md`** — the convention contract this doc's artifacts summarize/link
  (the frontmatter schema, tag taxonomy, folder↔status invariant, filename rule, and §5
  sensitivity tiers / negative-memory floor reproduced verbatim in `meta/security-posture.md`;
  the §8 "one authoritative home per rule" table this doc obeys).
- **`01-architecture-layout.md`** — the meta/ tree, the root entry points (`AGENTS.md` /
  `CLAUDE.md`) and stable-paths table (§3), the README rewrite, the `~/.claude` seams (§6),
  and the authored-artifact inventory (§4) whose SC-7 existence check this doc's structure
  floors satisfy.

**Cross-references (not dependencies):**
- **`02-memory-cli.md`** — the canonical `tools/memory.py` spec (`capture`/`recall`/`verify`)
  that `AGENTS.md` and `README.md` invoke and link.
- **`03-knowledge-conventions.md`** — `knowledge/CONVENTIONS.md`, the canonical home of the
  convention contract that `AGENTS.md` (§1) and `meta/glossary.md` (§4) link to.
- **`04-architecture-definition.md`** — the pillar decisions (incl. the memory pillar's
  REQ-MEM-05 eval criteria + `## Build Plan` that seeds the roadmap's default first feature,
  and the routing/operating-model decisions the glossary links).
- **`06-testing-strategy.md`** — authors `meta/sc3-check.md` (the SC-3 procedure this doc
  references but does not author) and runs the verification checklist below.

## Verification

- [ ] **AGENTS.md** exists at repo root with all six required sections (§1); summarizes the
      convention contract and **links** (does not redefine) `knowledge/CONVENTIONS.md`,
      `meta/glossary.md`, `meta/security-posture.md`; restates the stable-paths table; states
      approval boundaries via `meta/integration.md`.
- [ ] **CLAUDE.md** is the 2-line stub linking `AGENTS.md`, defines no rule, and notes its
      distinctness from the global `~/.claude/CLAUDE.md` (§2).
- [ ] **README.md** (rewritten) names PAI-OS, shows the top-level map, gives the Obsidian-open
      instruction and the one-command glue invocation, and links `architecture/` + `roadmap/`
      (§3).
- [ ] **meta/glossary.md** is the single canonical vocabulary home and defines **all eleven**
      mandatory terms (§4); no other doc redefines a glossary term (one authoritative home).
- [ ] **meta/security-posture.md** reproduces the three-tier table **verbatim with `00` §5**,
      states the `secret` tier as the negative-memory floor (REQ-MEM-05), records **all
      seven** threat categories (§5.2) with provenance, and includes the **three REQ-SEC-02
      named references** (MCP spec URL, MCP security best-practices URL, `NIST.AI.600-1`);
      notes a future `sensitivity:` field + enforcement are roadmap, none now.
- [ ] **meta/observability.md** lists exactly the **seven REQ-OBS-02 audit events from PRD §4.3**
      (model, context, tools exposed, tool calls ran, files changed, memory read/written,
      approvals requested/bypassed), states the Markdown/JSONL proportionality call, and the
      "planned, not enforced in bootstrap" disclaimer (§6).
- [ ] **meta/integration.md** documents the `~/.claude` seams (incl. "data flows INTO forge"
      and "agent memory vs vault schema do not merge"), the future source-of-truth path
      (documented only), the **four** precedence rules, and the **approval-boundaries table**
      (§7).
- [ ] **meta/spec-addendum.md** names what forge already mandates and lists **exactly the four**
      forge-complementary additions (threat model, eval plan, stability markers, roadmap gates),
      with the OQ-5 pipeline-agnostic survival clause (§8).
- [ ] **roadmap/roadmap.md** marks bootstrap as stage 0, **names the next forge feature** (default
      = local FTS5 recall) with a one-paragraph scope sketch (SC-5), gives **every** phase **all
      six** gate fields as verifiable statements, includes the worked Phase 1 local-recall gate,
      and records PRD §6 deferred items as future phases (not walled off) (§9).
- [ ] Each meta/ doc exists in its **single canonical home** and is structurally conformant
      (SC-7); `meta/sc3-check.md` is referenced (authored per `06`), not duplicated here.
