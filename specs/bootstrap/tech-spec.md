# Bootstrap — Technical Specification

> Feature: `bootstrap` · Forge pipeline stage 0 · Based on PRD v3
> System identity: **Personal AI OS (PAI-OS)** — descriptive working name; codename deferred (resolves OQ-1).

## 1. Overview

Bootstrap is an unusual feature: its "implementation" is overwhelmingly **authored Markdown**
(an opinionated architecture definition, repo conventions, and a deeply-specified memory-layer
spec) plus **exactly one runnable script** — a minimal `capture`/`recall`/`verify` CLI that
proves the memory conventions work end-to-end (C-6, REQ-GLUE-01). There is no framework, no
service, and no pillar implementation.

Key architectural decisions made in this spec:

1. **Substrate layout = domain split** (OQ-3): top-level separation of *what the system is*
   (`architecture/`), *the knowledge substrate* (`knowledge/`), *running glue* (`tools/`), and
   *meta* (`meta/`). The knowledge vault keeps its own internal Zettel flow.
2. **Agent entry point = `AGENTS.md`** as the single canonical conventions home, with a 2-line
   `CLAUDE.md` stub that redirects to it (REQ-SCAF-03, REQ-NFR-AGENT-01).
3. **Memory lifecycle = folder-stage + `status/*` tag** (no separate `tier:` field); **unified
   frontmatter schema** with a small required core and the filename as the note's identity
   (REQ-MEM-01/02, SC-3).
4. **Glue = single-file Python 3 stdlib CLI** (`tools/memory.py`) with `capture`, `recall`, and
   `verify` subcommands; `verify` doubles as the automated **SC-3** predicate.
5. **Documented data-sensitivity posture = 3 tiers** (`open`/`sensitive`/`secret`), no
   enforcement (OQ-4, REQ-SEC-01).
6. **Foundation contracts for stage-1+** (definition/scaffold only, no implementation): an
   operating-model view of the pillars (§3.11, REQ-DEF-07); a thin **future-spec addendum** layered
   on feature-forge (§3.12, REQ-SPEC-01); per-decision **stability markers** and roadmap **phase
   gates** (§3.3, §3.13, REQ-MAINT-03/REQ-ROAD-03); an expanded **security posture** documenting the
   minimum-threat-model requirement (§3.9, REQ-SEC-02); **observability** expectations (§3.14,
   REQ-OBS-02); a **`~/.claude` precedence model** (§6.1, REQ-INT-03); and a **glossary**
   (REQ-SCAF-07).

Every decision below traces to a PRD requirement. Where this spec records a choice the PRD left
open, the resolving open-question ID (OQ-n) is noted.

## 2. Module Structure

### 2.1 Target repository layout (REQ-SCAF-01, OQ-3)

```
ai-os/
├── README.md                       # human entry point (updated)
├── AGENTS.md                       # CANONICAL agent/convention entry (REQ-SCAF-03)
├── CLAUDE.md                       # 2-line stub → "read AGENTS.md"
├── architecture/                   # the opinionated definition (REQ-DEF-*)
│   ├── overview.md                 #   master overview: is/is-not + 5-pillar table + operating model (REQ-DEF-03/06/07)
│   └── pillars/                    #   one decision deep-dive per pillar
│       ├── 1-memory.md             #     (deepest; includes ## Build Plan) (REQ-MEM-*)
│       ├── 2-storage-retrieval.md
│       ├── 3-orchestration.md
│       ├── 4-model-routing.md
│       └── 5-deployment-interface.md
├── knowledge/                      # the memory substrate (the Obsidian vault content)
│   ├── CONVENTIONS.md              #   canonical memory-layer rules (REQ-MEM-02, SC-2)
│   ├── inbox/                      #   working tier   (status/seed)
│   ├── notes/                      #   durable tier   (status/developing | status/stable)
│   ├── archive/                    #   archival tier  (status/archived)
│   ├── maps/                       #   MOCs / indexes (incl. Sources index)
│   ├── sources/
│   │   ├── README.md               #   rewritten for new layout
│   │   └── reports/                #   the 3 research reports relocated (REQ-SCAF-04)
│   └── templates/                  #   note templates (Source/Concept/Question/Capture)
├── roadmap/
│   └── roadmap.md                  # phased pillar-by-pillar plan + next forge feature (REQ-ROAD-*)
├── tools/
│   ├── memory.py                   # THE minimal glue: capture/recall/verify (REQ-GLUE-*)
│   └── test_memory.py              # stdlib unittest for parser/verify/capture
├── meta/
│   ├── integration.md              # ~/.claude boundary + precedence/approval model (REQ-INT-*)
│   ├── security-posture.md         # 3 sensitivity tiers + threat categories + approval boundaries (REQ-SEC-01/02)
│   ├── observability.md            # lightweight audit/observability stance for agent actions (REQ-OBS-02)
│   ├── spec-addendum.md            # project future-spec contract layered on forge (REQ-SPEC-01)
│   ├── glossary.md                 # recurring domain terms (REQ-SCAF-07)
│   ├── sc3-check.md                # the SC-3 procedure that drives `memory.py verify` (SC-3)
│   └── archive/                    # archived seed notes (history preserved) (REQ-SCAF-05)
└── specs/                          # forge pipeline artifacts (UNCHANGED)
```

Notes:
- `assets/` (Obsidian attachments) stays at repo root to preserve Obsidian's default attachment
  resolution; it currently holds only `.gitkeep` (retained). `plans/` is **not** empty — it holds
  the forge plan(s); its contents are archived to `meta/archive/` and then the directory is removed
  (its role is superseded by `roadmap/`).
- `specs/` and the repo-level `.claude/` (forge agent-memory) are infrastructure zones, not
  Obsidian content; they remain where they are.

### 2.2 Public API surface

The feature exposes two contracts:

1. **The convention contract** — the frontmatter schema + folder/status rules defined in
   `knowledge/CONVENTIONS.md` and summarized in `AGENTS.md`. This is what agents and the glue
   both bind to (§4).
2. **The `memory.py` CLI** — `capture`, `recall`, `verify` subcommands (§5).

## 3. Technical Decisions

### 3.1 Substrate layout — domain split (REQ-SCAF-01, REQ-SCAF-06, OQ-3)

**Decision.** Adopt the layout in §2.1: separate `architecture/` (definition), `knowledge/`
(substrate/vault), `tools/` (glue), `meta/` (boundary/archive/checks), keeping `specs/` for forge.

**Rationale.** This repo is simultaneously the *definition* of the system, the *knowledge
substrate*, and the future *code* home. Collapsing those into one Zettel-numbered tree (the
current `00–04`) couples unrelated concerns and scales badly as pillars get built. The domain
split gives each pillar a stable home and lets the knowledge vault keep an internal
inbox→notes→archive flow without forcing the top level to be vault-shaped.

**Obsidian compatibility (REQ-SCAF-06, REQ-PORT-01).** Obsidian resolves `[[wikilinks]]` by note
name across all folders, so relocating files does not break links provided names stay unique.
The gitignored `.obsidian/` config is unaffected. All new artifacts are plain Markdown.

**Alternatives considered.** (B) *Evolve the numbered vault* — lower churn but mixes
knowledge-vault and system-definition folders at the top level. (C) *Top-level pillar dirs* —
most "OS-shaped" but over-built for bootstrap, where only memory is specified deeply.

### 3.2 Agent entry point — `AGENTS.md` canonical + `CLAUDE.md` stub (REQ-SCAF-03, REQ-NFR-AGENT-01)

**Decision.** `AGENTS.md` at repo root is the single source of truth for repo conventions
(vendor-neutral, readable by any agent). `CLAUDE.md` is a 2-line stub: "This is a PAI-OS repo;
conventions live in `AGENTS.md` — read it first." Each convention rule has exactly one
authoritative home; `CLAUDE.md` only redirects.

**Rationale.** The PRD's secondary actor is "AI agents (Claude Code *and others*)"; a
vendor-neutral file serves all of them, while the stub still gets Claude Code to auto-surface it.
This satisfies REQ-NFR-AGENT-01's "exactly one authoritative home per rule."

**Alternatives considered.** *`AGENTS.md` only* — clean, but Claude Code won't auto-load it.
*`CLAUDE.md` primary* — Claude-Code-specific and collides conceptually with the global
`~/.claude/CLAUDE.md`.

**Glossary canonical home (REQ-SCAF-07, REQ-NFR-AGENT-01).** `meta/glossary.md` is the **single
authoritative home** for the project's domain vocabulary; other docs link to it rather than
redefining terms (the same one-authoritative-home discipline as `AGENTS.md`). It must cover at least
the recurring terms: kernel, harness, MCP, substrate, vault, the memory tiers (working/durable/
archival), RAG/GraphRAG, router, glue, and "forge feature". Content elaboration is forge-3 authoring;
this fixes the contract and term set.

### 3.3 Definition document architecture (REQ-DEF-01/03/06, REQ-OBS-01, SC-1)

**Decision.** `architecture/overview.md` (master) + one decision deep-dive per pillar under
`architecture/pillars/`. Every pillar doc uses an identical fixed template:

```markdown
## Decision
## Why
## Alternatives Considered     # ≥1 credible rejected alternative + rationale
## Constraints Honored         # which C-n / posture this decision satisfies (REQ-DEF-04)
## Stability                   # stable principle vs volatile detail, per claim (REQ-MAINT-03)
## Sources                     # ≥1 [[wikilink]] to the grounding report(s)
## Open Questions
## Build Plan                  # MEMORY PILLAR ONLY (REQ-MEM-03)
```

**Per-pillar authoring rules (push PRD obligations into the relevant pillar docs):**
- **`## Stability` is mandatory (REQ-MAINT-03):** each decision marks which claims are *stable
  principles* (e.g., harness-as-kernel, MCP-as-syscall, local-default routing, tiered memory) vs
  *volatile implementation details* (specific tool/model names — a mid-2026 snapshot per C-7).
  Volatile claims note the review cadence and that future provider-specific specs cite current
  official docs.
- **Model-routing pillar (REQ-DEF-08):** must enumerate the routing *policy dimensions* (task type,
  sensitivity tier, tool access, context/cost/latency, reliability, fallback, human-approval before
  sensitive egress); the deterministic table is deferred to its implementation feature.
- **Memory pillar (REQ-MEM-05):** must state the recall *evaluation criteria* (usefulness,
  precision/noise, provenance, freshness/conflict, retention/decay, negative memory) and the
  eval-gate before automated recall (§3.7).
- **Deployment/interface pillar (REQ-UX-01):** must state workflow-level *human-operator acceptance
  criteria* (start session, capture, recall, review proposed memory writes, working-vs-durable;
  Windows/phone later).
- **Orchestration & deployment pillars (REQ-DEF-07/REQ-INT-03):** reference the operating-model
  planes (§3.11) and the precedence/approval boundaries (§6.1).

**Constraint binding (REQ-DEF-04, P0).** The `## Constraints Honored` section is mandatory and
must name the governing constraint(s) so the captured constraints are pushed into the relevant
pillar docs (the same way the fixed template guarantees SC-1): **model-routing** → C-1 (pragmatic
cloud-first frontier default); **deployment/interface** → C-2 (single-machine now, multi-machine /
phone directional); **orchestration** → C-3 (integrate-with-not-absorb the ~/.claude ecosystem);
every pillar additionally cites C-1 wherever model posture bears on the decision.

`overview.md` additionally carries the **is / is-not** boundary (REQ-DEF-03 — PAI-OS vs chatbot
vs agent framework vs traditional OS) and a 5-pillar summary table (REQ-DEF-02).

**Provenance (REQ-DEF-05, REQ-OBS-01).** Claims cite reports inline via `[[wikilink]]`; each
pillar's `## Sources` section lists the specific report(s). The three reports are linked by their
relocated filenames: `[[aois-deep-research-claude]]`, `[[aois-deep-research-gemini]]`,
`[[aois-deep-research-gpt]]`. A `knowledge/maps/Sources.md` MOC indexes all three. This satisfies
SC-1's "≥1 citation per pillar." These are intentionally **not** formal ADRs (REQ-DEF-06).

**Alternatives considered.** Dedicated per-report Source Notes as a citation intermediary (more
vault-native but extra authoring for bootstrap); a central sources index with free-prose
citations (lighter but risks failing SC-1's per-pillar citation bar).

### 3.4 Memory lifecycle — folder-stage + `status/*` tag (REQ-MEM-01/02)

**Decision.** The three memory tiers map onto folders, and the fine-grained lifecycle onto the
existing `status/*` tag — no separate `tier:` field:

| Tier (report model) | Folder | Lifecycle tag |
|---|---|---|
| working  | `knowledge/inbox/`   | `status/seed` |
| durable  | `knowledge/notes/`   | `status/developing` → `status/stable` |
| archival | `knowledge/archive/` | `status/archived` |

The **capture → distill → recall** lifecycle (REQ-MEM-01) is: capture lands in `inbox/`
(`status/seed`) → distillation promotes a note to `notes/` and bumps the status →
aging moves it to `archive/` (`status/archived`). Recall (by hand) = Obsidian tag/text search +
MOC traversal + wikilink following; (automated) = `memory.py recall` (§5.2).

**Rationale.** Reuses the vault's existing `status/seed` convention and keeps tier information at
a stable, agent-legible path. A redundant `tier:` field could drift out of sync with the folder.
The reports (`[[aois-deep-research-claude]]`, `[[aois-deep-research-gpt]]`) converge on a
hand-capture-first, automate-retrieval-later progression, which this lifecycle encodes directly
(and which the §3.7 build plan sequences).

**Alternatives considered.** Explicit `tier:` frontmatter field (more queryable but duplicates
the folder and can desync); flat single-folder with tags only (loses stable per-tier paths and
makes the glue's placement decision ambiguous).

### 3.5 Frontmatter schema — unified, filename = identity (REQ-MEM-02, SC-3)

**Decision.** One schema across all note types, keyed by `type:`, with a small required core; the
**filename is the note's identity** (Obsidian-native). See §4 for the full schema. Required core
= `type`, `tags` (≥1 `status/*`), `created`. The **title is the note's H1 heading**, which equals
the filename slug (§4.4) — it is *not* a frontmatter field, avoiding duplication of the identity
(the same anti-duplication rationale that rejected a `tier:` field in §3.4). The existing three
templates express the title as an H1 but are **not yet aligned** to the required core and must be
**normalized during migration** (§6.5) so notes authored from them pass `verify`: `Source Note`
adds `created`; `Concept Note` adds `type: concept` + `created`; `Question Note` adds
`type: question` + `created` **and drops the `❓` emoji from its H1** (`# {{title}}`) so
`slug(H1) == filename` holds (§4.4). A fourth `Capture Note` template (already conformant) is added
for the glue.

**Rationale.** A single required-field set makes the SC-3 predicate unambiguous and easy to
machine-check; filename/H1-as-identity avoids minting/uniqueness-checking a separate `id` and
avoids carrying the title twice.

**Domain neutrality (REQ-MEM-04).** No field, note type, folder, or tag is specialized to any one
of the three domains (coding, work, personal). Domain is expressed *only* via optional `theme/*`
tags, which span all three. `knowledge/CONVENTIONS.md` states this property explicitly and
includes at least one example `theme/*` tag per domain so the neutrality is concrete.

**Alternatives considered.** Keep the 3 templates' divergent frontmatter and add a 4th
(per-type required sets complicate the SC-3 predicate); a richer schema with `id`/`updated`
(more audit power, more hand-fill ceremony and a uniqueness invariant the glue must enforce).

### 3.6 Minimal glue — Python 3 stdlib CLI (REQ-GLUE-01/02, OQ-2, SC-4)

**Decision.** A single file `tools/memory.py`, **Python 3 stdlib only** (no `pip`), exposing
`capture`, `recall`, and `verify` subcommands (§5). Runnable as
`python3 tools/memory.py <cmd>` on the Linux host with no setup step (REQ-GLUE-02).

**Rationale.** The reports prescribe no glue language; the converged pattern is "coding-agent
harness = kernel, MCP = syscall layer," leaving the bootstrap proof free to be the simplest thing
that exercises the conventions. Python 3 is present on the host (3.10.12 verified); our flat
frontmatter parses without PyYAML, so the script stays zero-dependency. Capture+recall proves the
full lifecycle loop; `verify` provides the SC-3 predicate (§3.8).

**Alternatives considered.** Bash (fragile structured-frontmatter handling; not native on the
Windows desktop, though REQ-GLUE-02 only requires the Linux host); Python + PyYAML (robust YAML
but adds an install step, breaking the one-command/no-setup goal).

**Bootstrap glue, not the permanent memory-engine contract (C-6).** `tools/memory.py`'s parser,
slug logic, and flat-frontmatter handling are a **conventions proof**, not a durable engine
contract. A future memory implementation may replace the CLI internals, parser, or index backend
(e.g., SQLite FTS5, an embedded vector store) **as long as it preserves the documented vault
conventions (§4) or migrates them deliberately**. The durable contract is the §4 convention and the
`verify` predicate — not this script's implementation.

### 3.7 Automated-memory build plan (REQ-MEM-03, REQ-MEM-05)

**Decision.** `architecture/pillars/1-memory.md`'s `## Build Plan` records the ordered,
*deferred* automation work (implementation out of scope for bootstrap, §6): e.g.
(1) frontmatter linter hardening, (2) local full-text recall (SQLite FTS5, the Open Second Brain
pattern), (3) embeddings/semantic recall (embedded vector store; local embedding model optional),
(4) MCP exposure of the vault, with `graphify --obsidian`/`--mcp` noted as an existing tool the
storage/retrieval phase can leverage. Each item is framed so it can become a future forge feature
(REQ-ROAD-01).

**Rationale / provenance.** Sequencing mirrors the reports' hand-first→automate progression
(`[[aois-deep-research-claude]]` Open Second Brain / Contextual Retrieval;
`[[aois-deep-research-gpt]]` consolidation/decay).

**Memory-eval gate (REQ-MEM-05).** Before any semantic/vector recall is built (build-plan item 3),
the memory pillar must define recall **evaluation criteria** — usefulness (not text-match),
precision/noise, provenance, freshness/staleness, conflict handling, retention/decay, and **negative
memory** (secrets/credentials/transient/sensitive data never indexed) — and local text recall
(item 2) must ship with a small **eval set** (expected results + failure examples). This is also a
roadmap phase gate (§3.13, REQ-ROAD-03). Grounded in `[[aois-deep-research-claude]]` (LongMemEval,
Deep Memory Retrieval) and `[[aois-deep-research-gpt]]` (temporal/conflict failure modes).

**Default first roadmap feature (SC-5 tiebreaker).** Unless Gary directs otherwise, `roadmap.md`
should name as the first follow-on forge feature the phase that most directly unblocks **automated
recall** over the already-hand-captured vault — i.e. build-plan item (2), local full-text recall
(SQLite FTS5). It delivers the soonest leverage on the existing notes and is the smallest credible
step beyond the bootstrap glue. forge-3 may override with explicit rationale.

### 3.8 SC-3 harness — `verify` subcommand (SC-3, REQ-NFR-AGENT-01)

**Decision.** `tools/memory.py verify <note>` machine-checks a note against the convention spec.
`meta/sc3-check.md` documents the procedure: give a fresh agent only `AGENTS.md` + a sample
source → it writes a note → run `verify` → assert **zero violations** and that the path matches
the convention. The PRD's fixed pass/fail predicate becomes an automated check that reuses the
glue rather than a separate harness.

**Checks performed by `verify`** (§5.3, scoped to lifecycle folders per §4.1): frontmatter parses;
all required fields (`type`, `tags`, `created`) present and non-empty; `type` in enum; `tags`
contains ≥1 `status/*`; folder ↔ status consistency; an H1 title is present and its slug equals the
filename.

**Alternatives considered.** Manual by-hand check (no machine predicate, lower repeatability);
a separate `check_sc3.py` (duplicates frontmatter parsing).

### 3.9 Security posture — sensitivity tiers + minimum threat model (REQ-SEC-01/02, OQ-4)

**Decision.** `meta/security-posture.md` (superset of the former `sensitivity.md`) documents three
sensitivity tiers **and** the minimum-threat-model requirement for future executable specs —
**posture only, no enforcement in bootstrap** (§6):

| Tier | Meaning |
|---|---|
| `open`      | fine to send to any hosted model |
| `sensitive` | personal/business; trusted frontier providers only; no retention/training |
| `secret`    | credentials/keys; never leaves the host; local-only (the **negative-memory** floor, REQ-MEM-05) |

A future `sensitivity:` frontmatter field + enforcement are noted as roadmap work.

**Minimum threat model for future executable pillars (REQ-SEC-02).** The doc records — as an
*acceptance dimension* every future tooling/MCP/automation spec must address — the threat categories:
prompt injection (direct + **indirect** from retrieved notes/web/email/docs/tool output); tool
poisoning / changed descriptors; confused-deputy + token/authz misuse; secret handling + redaction;
local MCP/command-exec trust + filesystem scope; **approval boundaries** for file writes, shell,
network, and external sharing; and audit logging (→ §3.14). Enforcement (semantic firewall /
taint-aware memory / microVM isolation / HITL gates the reports describe) is future work.

**Rationale / provenance.** Three tiers are actionable later without over-engineering; a 2-tier
split would lump personal-sensitive data with secret credentials. Threat categories grounded in
`[[aois-deep-research-claude]]`/`[[aois-deep-research-gemini]]` (CVSS-10 indirect-injection incident,
semantic firewall, microVM) and `[[aois-deep-research-gpt]]` (confused-deputy / approval tiers),
plus MCP security guidance and the NIST GenAI profile. Consistent with the cloud-first mandate (C-1)
and the reports' "local-default, frontier opt-in and audited" framing.

### 3.10 Integration boundary (REQ-INT-01/02/03) — see §6 of this spec / `meta/integration.md`

**Decision.** `meta/integration.md` documents the seam to the `~/.claude` ecosystem, the
precedence/approval model (REQ-INT-03), and the future source-of-truth path; no config is migrated
now (§6 Out of Scope). Detail in §6.1 below.

### 3.11 Operating model — planes & authority flow (REQ-DEF-07)

**Decision.** `architecture/overview.md` carries an **operating-model** section that maps the five
pillars onto the system's planes and shows **how authority and data flow**: where context is
assembled, where actions are approved (HITL boundaries), where state changes are logged (→ §3.14),
and what makes behavior "OS-like" vs a helper script. It reconciles the reports' own framings rather
than inventing a taxonomy: the GPT report's **"five runtime planes"** (memory · retrieval ·
orchestration · routing · deployment ≈ the five pillars) and the Claude report's **OS analogy**
(memory = brain/RAM+disk; storage/retrieval = filesystem; orchestration = kernel; routing =
CPU/scheduler; MCP = syscall). It adds an explicit **authority/approval lens** on top (which actions
auto-run, which require approval). This is a *definitional* section authored in forge-3 — bootstrap
only fixes that it exists and its required shape (SC-7).

**Provenance.** `[[aois-deep-research-gpt]]` (five runtime planes); `[[aois-deep-research-claude]]`
(OS-component analogy); HITL/approval framing across all three.

### 3.12 Future-spec contract — thin addendum on feature-forge (REQ-SPEC-01)

**Decision.** `meta/spec-addendum.md` is a **thin project layer on the feature-forge pipeline**, not
a standalone template. Forge already mandates (verified): fixed spec archetypes
(`00-core-definitions`, `01-architecture-layout`, `NN-testing-strategy` + conditional
subsystem/integration/migration docs), per-doc Dependencies + Verification sections, and
**bidirectional REQ-ID traceability** (`TRACEABILITY.md`, per-doc Requirement Coverage tables,
`validate-traceability.py`). The addendum adds **only what forge lacks** for executable pillar
features:
1. a **minimum threat model + trust/approval boundaries** (REQ-SEC-02, §3.9);
2. an **eval / acceptance plan beyond unit tests** (the REQ-MEM-05 pattern);
3. **stability markers** — stable principle vs volatile detail (REQ-MAINT-03, §3.3);
4. **roadmap entry/exit gates** (REQ-ROAD-03, §3.13).

**Rationale.** Avoids duplicating (and drifting from) forge. The addendum's forge-independent content
(items 1–4 are pipeline-agnostic) is called out so it survives if OQ-5 resolves away from forge.

### 3.13 Roadmap phase gates (REQ-ROAD-03)

**Decision.** `roadmap/roadmap.md` frames each phase as a future forge feature **and** carries a
fixed gate block so the roadmap is executable, not aspirational:

```markdown
### Phase N — {pillar / capability}
- Entry prerequisites: …
- Deliverable / runnable capability: …
- Acceptance test: …
- Security / trust review: …  (ties REQ-SEC-02)
- Docs update required: …
- Next phase unblocked when: …
```

Worked example (the default first feature, §3.7): *local recall* is "done" only when a documented
command indexes the vault, returns **cited** results for a test set, **avoids exempt folders**
(§4.3), and passes the REQ-MEM-05 recall-quality eval.

### 3.14 Observability & audit (REQ-OBS-02)

**Decision.** `meta/observability.md` records the **planned** (not enforced) audit/observability
stance for future executable capabilities: log which model was called, what context was sent, which
tools were exposed, which tool calls ran, what files changed, what memory was read/written, and which
approvals were requested/bypassed. Lightweight **Markdown/JSONL** logs suffice at personal scale —
no enterprise telemetry. Nothing is built in bootstrap. Grounded in the reports' trace/eval tooling
and the NIST GenAI profile.

## 4. Data Model

### 4.1 Unified note frontmatter (REQ-MEM-02, SC-3)

```yaml
---
# ---- REQUIRED CORE (frontmatter) ----
type:     <source | concept | question | capture>
tags:     [<type-tag>, status/<seed|developing|stable|open|archived>, theme/<topic>...]
created:  <YYYY-MM-DD>
# ---- OPTIONAL ----
up:        "[[Parent MOC]]"          # hierarchy link
source:    "[[aois-deep-research-…]]" # provenance link
source-url:                           # external URL when applicable
# (Source Notes additionally use: source-kind, author, date-published, date-ingested, raw-file)
---
# <Note Title>                        # the title is the H1 heading == filename slug (§4.4)
```

**Required-field predicate (the SC-3 bar):** a *lifecycle-folder* note (see scope below) is
conformant iff `type`, `tags`, `created` are all present and non-empty; `type` ∈ enum; `tags`
contains ≥1 `status/*` tag; the note has an H1 title whose slug equals its filename (§4.4).

**Predicate scope (REQ-NFR-AGENT-01, SC-3).** This predicate — and the `verify` checks in §5.3 —
apply only to notes in the **lifecycle folders** (`knowledge/inbox/`, `knowledge/notes/`,
`knowledge/archive/`). Notes in `knowledge/sources/` and `knowledge/maps/` are exempt (§4.3): the
relocated research reports carry no frontmatter, and legacy MOC/seed titles may contain spaces or
emoji. Because `capture` always writes into a lifecycle folder, the SC-3 check (an agent-captured
note) is unaffected by this scoping.

### 4.2 Tag taxonomy

- **Type tags:** `source`, `concept`, `question`, `capture`, plus `moc`, `vision` (legacy/MOC).
- **Status tags (lifecycle):** `status/seed`, `status/developing`, `status/stable`,
  `status/open` (questions), `status/archived`.
- **Theme tags (topic):** `theme/memory`, `theme/agents`, … (free, optional).

### 4.3 Folder ↔ status invariant (enforced by `verify` on lifecycle folders)

| Folder | Allowed `status/*` |
|---|---|
| `knowledge/inbox/`   | `status/seed` |
| `knowledge/notes/`   | `status/developing`, `status/stable`, `status/open` (questions are durable) |
| `knowledge/archive/` | `status/archived` |
| `knowledge/sources/`, `knowledge/maps/` | **exempt** — not lifecycle-constrained |

`sources/` and `maps/` notes are exempt from `verify`'s required-field, folder↔status, and
filename-slug checks (§4.1 scope): the relocated reports have no frontmatter, and MOC/source titles
may use spaces/emoji. `verify` skips these folders rather than reporting violations on them.

### 4.4 Filename / identity rule

Filename = `slug(H1 title) + ".md"`, where `slug` = lowercase, non-alphanumeric runs → single `-`,
trimmed. The note's title is its H1 heading (not a frontmatter field); the filename is the note's
stable identity and wikilinks reference it by name. `capture` derives the slug from its `--title`
argument, which it also writes as the H1. The glue refuses to overwrite an existing file (errors
with the colliding path).

### 4.5 Storage

Plain Markdown files in git. No database, no index file, no binary store. (Automated FTS/vector
indexing is deferred — §3.7.)

## 5. API Design — `tools/memory.py`

Invocation: `python3 tools/memory.py <subcommand> [args]`. Stdlib only
(`argparse`, `datetime`, `os`, `re`, `sys`, `dataclasses`, `enum`, `pathlib`; plus `from __future__ import annotations`). Vault root resolved relative to the script
(`<repo>/knowledge`). All commands exit `0` on success, non-zero on error (§7).

### 5.1 `capture` (REQ-GLUE-01)

```
capture --type {source|concept|question|capture} --title TITLE
        [--tags T[,T...]] [--source "[[..]]"] [--up "[[..]]"]
        [BODY ...]   # positional body text; or --stdin to read body from stdin
```
Behavior: builds required frontmatter (`type`; `created` = today; `tags` = given theme/type tags +
auto-added `status/seed`) — **no `title:` field** — writes the `--title` text as the note's H1
heading, and writes `knowledge/inbox/<slug>.md` where `<slug>` = `slug(--title)`. Prints the
written path. Refuses to overwrite. The written note is guaranteed to pass `verify`.

### 5.2 `recall` (REQ-GLUE-01)

```
recall [QUERY] [--tag TAG] [--type TYPE] [--status STATUS]
```
Behavior: walks `knowledge/{inbox,notes,archive,sources,maps}/**/*.md`, parses frontmatter,
filters by `--tag/--type/--status`, matches QUERY (case-insensitive substring over title + tags +
body). Prints one line per hit: `path  [type, status]` (+ optional snippet). No matches → exit 0,
"no matches" on stderr.

### 5.3 `verify` (SC-3, REQ-NFR-AGENT-01)

```
verify NOTE_PATH
```
Behavior: if the note is in an exempt folder (`sources/`, `maps/` — §4.1/§4.3), `verify` reports
`exempt` and exits 0. Otherwise it validates against §4: frontmatter parses; required fields
(`type`, `tags`, `created`) present/non-empty; `type` ∈ enum; ≥1 `status/*` tag; folder↔status
invariant (§4.3); an H1 title is present and `slug(H1) == filename`. Prints each check with ✓/✗; on
any failure exits non-zero and lists violations. Zero violations → exit 0 (**SC-3 PASS**).

### 5.4 Frontmatter parser (internal)

Minimal hand-rolled reader: if file begins with `---\n`, read lines until the next `---`; parse
`key: value`; recognize `tags: [a, b]` → list and strip quotes from string values. Sufficient for
the flat schema; a parse failure is surfaced as a `verify` violation (or a skipped/​warned note in
`recall`). No third-party YAML dependency.

## 6. Integration Points

This feature is mostly documents + one stdlib script, so integration surface is small but
explicit.

### 6.1 `~/.claude` ecosystem — integrate, not absorb (REQ-INT-01/02/03, C-3)

Documented in `meta/integration.md`. The seams (verified from `~/.claude`):
- **Skills** (`~/.claude/skills/`: `graphify`, `diagram-generator`, `playwright-cli`,
  `starlight-docs`, and symlinks `feature-forge`, `rauf`, `find-skills`). The repo *references*
  these by convention; it does not copy them in.
- **`feature-forge`** is a symlink to `/home/gary/workspace/feature-forge`. **Data-flow
  direction:** the ai-os repo is *consumed by* feature-forge (the pipeline operates on
  `specs/`), not vice-versa. No import risk; documented for clarity.
- **`graphify`** (trigger `/graphify`): can write into an Obsidian vault (`--obsidian`) and serve
  the graph over MCP (`--mcp`). Cited in the §3.7 storage/retrieval build plan as an existing tool
  to leverage later — **not** wired up in bootstrap.
- **Per-project agent memory** (`~/.claude/projects/-home-gary-workspace-ai-os/memory/`) and the
  in-repo `.claude/agent-memory/` (forge verifier) use the `name`/`description`/`metadata.type`
  schema. This is a **distinct layer** from the vault's `tags`/`up`/`type` schema: agent
  per-session working memory vs. the durable knowledge substrate. `meta/integration.md` states the
  relationship; the schemas intentionally do **not** merge.
- **Future source-of-truth path (REQ-INT-02):** `meta/integration.md` notes how the repo *could*
  later host `~/.claude` config — documented only, **no migration now** (§ Out of Scope).
- **Precedence & approval model (REQ-INT-03):** `meta/integration.md` states which source wins on
  conflict — **repo-local conventions govern this repository's substrate and artifacts**; `~/.claude`
  provides reusable agent capabilities and global defaults; **agent tools may assist but must not
  silently rewrite repo conventions or memory schemas**; a future source-of-truth migration must
  specify sync direction + conflict handling. It also records **approval boundaries**: which agents
  may write to `knowledge/`, `architecture/`, `roadmap/`, `meta/`, and which actions need human
  approval even for a single-user system.

### 6.2 Python runtime

`tools/memory.py` depends only on the CPython 3 standard library (≥3.8; host has 3.10.12). No
internal package imports. Contract with the vault is the §4 convention, not code.

### 6.3 Obsidian

Wikilinks resolve by note name post-restructure (§3.1). `.obsidian/` (gitignored) is untouched.
`assets/` stays at root for default attachment resolution.

### 6.4 Forge pipeline / VCS (C-5)

`specs/` is unchanged. Work proceeds on `forge/bootstrap`; commits use the `forge` prefix;
`gitCommitAfterStage` is honored. No conflicts with other in-progress features (only `bootstrap`
exists under `specs/`).

### 6.5 Restructure / migration steps (REQ-SCAF-04/05)

Executed during implementation (forge-5), via `git mv` to preserve history. Every currently-tracked
file has an explicit destination below:
- `01-sources/reports/*` → `knowledge/sources/reports/` (the 3 research reports)
- `00-inbox/` → `knowledge/inbox/`; `templates/*` → `knowledge/templates/`
- **Folder READMEs:** `00-inbox/README.md` → rewritten as `knowledge/inbox/README.md`, and
  `01-sources/README.md` → rewritten as `knowledge/sources/README.md` (adapted to the new layout,
  not archived — they document their folder).
- **`02-notes/` holds the seed note** `concepts/What is an AI OS.md` (archived below) plus empty
  `architecture/` and `questions/` placeholder subdirs (each just a `.gitkeep`). There are no
  "non-seed" content files to migrate; `knowledge/notes/` starts empty, seeded with a brief
  `README.md`.
- **Provenance files → `meta/archive/`:** `plans/review-specs-bootstrap-codex-prd-spec-fe-squishy-teapot.md`
  (the forge plan) and `specs/bootstrap/codex-prd-spec-feedback.md` (the external review that drove
  the v3/v2 changes) move to `meta/archive/` as feedback provenance.
- **Placeholder `.gitkeep` files** in the emptied source dirs (`01-sources/reports/`,
  `02-notes/{architecture,concepts,questions}/`) are dropped when those dirs are removed (the new
  `knowledge/*` dirs are seeded with `README.md` instead); `assets/.gitkeep` is retained.
- **Archive seed notes** (author new definition fresh, REQ-SCAF-05):
  `03-maps/AI-OS — Master MOC.md`, `04-vision/Vision — One Pager.md`,
  `02-notes/concepts/What is an AI OS.md` → `meta/archive/`
- New dirs: `architecture/`, `architecture/pillars/`, `roadmap/`, `tools/`, `meta/`,
  `meta/archive/`, `knowledge/{notes,archive,maps}/`
- New files: `AGENTS.md`, `CLAUDE.md` (stub), `knowledge/CONVENTIONS.md`,
  `knowledge/notes/README.md`, `architecture/overview.md` (incl. operating-model section) + 5 pillar
  docs, `roadmap/roadmap.md`, `meta/integration.md`, `meta/security-posture.md` (supersedes the
  former `sensitivity.md`), `meta/observability.md`, `meta/spec-addendum.md`, `meta/glossary.md`,
  `meta/sc3-check.md`, `tools/memory.py`, `tools/test_memory.py`
- Remove (after their contents move per the steps above) the emptied `plans/`, `00-inbox/`,
  `01-sources/`, `02-notes/` (incl. its `architecture/`/`questions/` placeholders), `03-maps/`,
  `04-vision/` directories.

## 7. Error Handling

The only executable artifact is `memory.py`. Conventions:
- **Argument/usage errors** → `argparse` message on stderr, exit `2`.
- **`capture`:** missing required field → error + exit 1; target path exists → refuse (no
  overwrite) + exit 1, printing the colliding path.
- **`recall`:** no matches → exit 0 with a stderr note; an unparseable note is skipped with a
  stderr warning (does not abort the run).
- **`verify`:** any violation → enumerate all violations on stdout, exit 1; clean → exit 0. Parse
  failure is itself a violation.
- **Document artifacts** carry no runtime error handling; their "errors" are convention
  violations, surfaced by `verify` and by the SC-3 procedure (`meta/sc3-check.md`).

## 8. Testing Approach

Proportional to a documents-plus-one-script bootstrap (REQ-NFR-NA-01: performance/scale are not
drivers).

- **Unit (stdlib `unittest`):** `tools/test_memory.py` covers the frontmatter parser (incl.
  `tags: [..]` and quoted values), `slug()`, `capture` (writes conformant frontmatter, refuses
  overwrite), and `verify` (passes a good note; flags each violation class). Run:
  `python3 -m unittest tools.test_memory` (or `python3 tools/test_memory.py`).
- **Acceptance / SC-4:** one-command smoke run documented in `tools/`’s usage —
  `capture` a note, `recall` it, `verify` it — succeeds on the Linux host.
- **Acceptance / SC-3:** the `meta/sc3-check.md` procedure: fresh agent given only `AGENTS.md` +
  a sample source writes a note; `memory.py verify` reports **zero violations** and the path
  matches. This is the agent-actionable done-bar.
- No CI is set up in bootstrap (none exists; out of proportion for this stage). The test command
  is recorded in `forge.config.json` for later use.
- **Traceability (no bespoke mechanism added).** Future pillar specs rely on feature-forge's existing
  traceability — `TRACEABILITY.md`, per-doc Requirement Coverage tables, and
  `feature-forge/scripts/validate-traceability.py` (REQ-ID ↔ spec linkage, both directions). This
  bootstrap spec already does inline REQ traceability, so the project adds no parallel
  traceability-table format; `meta/spec-addendum.md` (REQ-SPEC-01) simply points future specs at
  forge's mechanism.

## 9. Dependencies

- **Runtime:** CPython 3 standard library only (host: 3.10.12). Modules: `argparse`, `datetime`,
  `os`, `re`, `sys`, `dataclasses`, `enum`, `pathlib` (plus `from __future__ import annotations`).
  **No external packages**, no `requirements.txt`, no venv.
- **Authoring/UX:** Obsidian (desktop) for reading/editing the vault; git for VCS.
- **External (referenced, not depended on):** `~/.claude` skills/plugins, notably `graphify`
  (cited in the build plan, not invoked by bootstrap).
- **Version constraints:** Python ≥ 3.8 (uses only long-stable stdlib APIs).

## 10. Open Technical Questions

- **OQ-1 (name):** resolved here as *descriptive* "Personal AI OS (PAI-OS)"; a codename may still
  be chosen later without rework.
- **OQ-2 (glue), OQ-3 (layout), OQ-4 (sensitivity tiers):** resolved in §3.6, §3.1, §3.9.
- **OQ-5 (is feature-forge the permanent pillar mechanism):** unresolved — a roadmap/process
  question, deferred to `roadmap/roadmap.md` (REQ-ROAD), not a code decision. The future-spec
  addendum (§3.12) is forge-complementary; its four additions are pipeline-agnostic so they survive
  if this resolves away from forge.
- **Operating-model framing (§3.11):** reconciles the GPT report's "five runtime planes" with the
  Claude report's OS analogy; the precise authority/approval-flow wording is forge-3 authoring.
- **Remaining for authoring (forge-3 specs, not blockers here):** the exact rejected alternatives
  and citations per pillar; the precise wording of the is/is-not boundary; which concrete "next
  forge feature" the roadmap names first (SC-5) — **default = build-plan item (2) local FTS5 recall**
  per §3.7, to be confirmed/overridden when `roadmap.md` is authored.
```
