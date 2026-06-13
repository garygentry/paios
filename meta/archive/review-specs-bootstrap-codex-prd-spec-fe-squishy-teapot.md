# Plan: Apply Codex Foundation Feedback to Bootstrap PRD + Tech-Spec

## Context

An external review (`specs/bootstrap/codex-prd-spec-feedback.md`) assessed the bootstrap
`PRD.md` and `tech-spec.md` as "unusually strong for a bootstrap stage" but flagged that they
**do not yet define the contract for the next layer of detailed implementation specs**. The 13
findings cluster into foundation gaps (spec contract, operating model, threat model, memory-eval
criteria, routing policy, orchestration precedence, roadmap gates) and editorial improvements
(label glue, observability, research-aging, human UX, glossary, traceability).

**Why act now:** bootstrap is the source material for every downstream pillar feature. Capturing
these as obligations/contracts now prevents later specs from varying in rigor or rediscovering the
same decisions. All additions stay in bootstrap's lane — **definitions, requirements, contracts,
and scaffold specification only; zero new pillar implementation** (preserves C-6 and §6 Out of
Scope). The user chose the **full warranted set** and a **thin spec-addendum layered on forge**.

**Two research findings shape the approach:**
1. **feature-forge already guarantees most of codex #1/#13.** forge-3-specs mandates fixed spec
   archetypes (`00-core-definitions`, `01-architecture-layout`, `NN-testing-strategy` + conditional
   subsystem/integration/migration docs) with Dependencies + Verification sections, and **enforces
   bidirectional REQ-ID traceability** via `feature-forge/scripts/validate-traceability.py` +
   `TRACEABILITY.md` + per-doc Requirement Coverage tables. It does **not** provide threat-model
   slots, eval-plans beyond tests, phase/lifecycle gates, or stability markers. → The bootstrap
   addition is a **thin addendum** filling only those gaps; it must not duplicate forge.
2. **The 3 research reports already ground every conceptual addition** (so additions reconcile with
   existing evidence, not invent vocabulary): the GPT report frames *"five runtime planes"*
   (memory/retrieval/orchestration/routing/deployment ≈ the 5 pillars); the Claude report has the
   OS analogy (Brain/Filesystem/Kernel/CPU/syscall); all three name routing dimensions, memory-eval
   (LongMemEval/DMR/decay/conflict/validity-windows), security patterns (prompt injection incl.
   indirect, confused deputy, HITL, taint-aware/semantic firewall, microVM), observability, and the
   **stable-principle-vs-volatile-tool** distinction (codex #10).

**Scope guardrail:** This plan edits **only** `PRD.md` and `tech-spec.md` (+ `.pipeline-state.json`
for versioning). The new `meta/*.md` scaffold docs are *specified* in the tech-spec's layout and
migration, but **authored later** (forge-3 / forge-5), not created now.

## Disposition of the 13 Findings

| # | Finding | Decision | Lands in |
|---|---|---|---|
| 1 | Future-spec contract | Adopt as **thin addendum** on forge | PRD REQ-SPEC-01 (new §3.7); tech-spec §2.1/§6.5 specify `meta/spec-addendum.md` |
| 2 | Operating model (planes/authority flow) | Adopt | PRD REQ-DEF-07; tech-spec new §3.11 + overview.md section |
| 3 | Security / minimum threat model | Adopt (documented, not enforced) | PRD REQ-SEC-02 + amend REQ-SEC-01; tech-spec §3.9 → security-posture |
| 4 | Memory quality / eval criteria | Adopt + roadmap gate | PRD REQ-MEM-05; tech-spec §3.7 build-plan gate + pillar template |
| 5 | Model-routing policy dimensions | Adopt (high-level) | PRD REQ-DEF-08; tech-spec pillar-template routing slot |
| 6 | Orchestration / `~/.claude` precedence | Adopt | PRD REQ-INT-03 + amend REQ-INT-01; tech-spec §6.1 precedence + approval boundaries |
| 7 | Roadmap phase gates | Adopt | PRD REQ-ROAD-03 + amend REQ-ROAD-01; tech-spec roadmap gate structure |
| 8 | Label `memory.py` as bootstrap glue | Adopt (trivial) | tech-spec §3.6/§5 |
| 9 | Observability / audit (cross-cutting) | Adopt (planned, lightweight) | PRD REQ-OBS-02; tech-spec note + `meta/observability.md` spec |
| 10 | How external research ages | Adopt | PRD REQ-MAINT-03; tech-spec pillar-template `## Stability` marker |
| 11 | Human operator UX beyond file layout | Adopt | PRD user story + REQ-UX-01; tech-spec deployment-pillar slot |
| 12 | Glossary | Adopt | PRD REQ-SCAF-07; tech-spec §2.1/§6.5 specify `meta/glossary.md` |
| 13 | Systematic traceability table | **Mostly satisfied by forge** — note only | tech-spec §8 note (rely on forge `TRACEABILITY.md`); referenced by REQ-SPEC-01 |

## PRD.md Changes (→ v3)

Add/amend the following. Keep each requirement tight; mark priorities. Most are **P1** (foundation
obligations for future features), a few **P2**. Each cites its grounding report where relevant.

**§3.1 Definition & Architecture**
- **REQ-DEF-07 (Operating model)** — P1. The architecture must include an operating-model view that
  maps the five pillars onto the system's planes and shows **how authority and data flow**: where
  context is assembled, where actions are approved (HITL boundaries), where state changes are
  logged, and what makes behavior "OS-like" vs a helper script. Reconcile the reports' own framing
  (GPT "five runtime planes"; Claude OS analogy) rather than inventing a taxonomy. Strengthens
  REQ-DEF-03.
- **REQ-DEF-08 (Routing policy dimensions)** — P1. The model-routing pillar decision must enumerate
  routing **policy dimensions** (task type, sensitivity tier, tool access, context/cost/latency,
  reliability, fallback, human-approval-before-sensitive-egress). The deterministic routing table is
  deferred to the routing implementation feature. Grounded in all three reports (RouteLLM/semantic-
  router/PII-gate).

**§3.2 Scaffold & Conventions**
- **REQ-SCAF-07 (Glossary)** — P2. A short `meta/glossary.md` defines the recurring domain terms
  (kernel, harness, MCP, substrate, vault, memory tiers, RAG/GraphRAG, router, glue, forge feature,
  …) with a single canonical home (consistent with REQ-NFR-AGENT-01).

**§3.3 Memory**
- **REQ-MEM-05 (Memory quality / evaluation)** — P1. The memory pillar must define evaluation
  criteria before automated recall: recall usefulness (not text-match), precision/noise, provenance,
  freshness/staleness, conflict handling, retention/decay, and **negative memory** (what must not be
  remembered — secrets, credentials, transient chat, sensitive personal data; ties to REQ-SEC tiers).
  Includes a **roadmap gate**: no semantic/vector recall until local text recall has a small eval set
  with expected results + failure examples. Grounded in reports (LongMemEval, DMR, decay, validity
  windows).

**New §3.7 Future Implementation Spec Contract**
- **REQ-SPEC-01 (Future-spec addendum)** — P1. Every future executable pillar feature must satisfy a
  project-level `meta/spec-addendum.md` **layered on the feature-forge pipeline** (which already
  mandates interfaces, tests, error-handling, and REQ-ID traceability via `TRACEABILITY.md`). The
  addendum adds only what forge lacks: a minimum threat model + trust/approval boundaries (→ REQ-SEC-
  02), an eval/acceptance plan beyond unit tests (→ REQ-MEM-05 pattern), stable-vs-volatile stability
  markers (→ REQ-MAINT-03), and roadmap entry/exit gates (→ REQ-ROAD-03). Note OQ-5 (whether forge is
  permanent) — the addendum is forge-complementary, with its forge-independent content callable out.

**§3.5 Roadmap**
- **REQ-ROAD-03 (Phase gates)** — P1, amend REQ-ROAD-01. Each future roadmap phase must carry: entry
  prerequisites, a concrete deliverable/runnable capability, an acceptance test, a security/trust
  review, a required docs update, and a "next phase unblocked when…" statement. Example baked in:
  local recall is "done" only when a documented command indexes the vault, returns cited results for
  a test set, avoids exempt folders, and passes a small recall-quality eval (ties REQ-MEM-05).

**§3.6 Integration Boundary**
- **REQ-INT-03 (Precedence & approval boundaries)** — P1, amend REQ-INT-01. Define the precedence
  model: repo-local conventions govern this repository's substrate and artifacts; `~/.claude`
  provides reusable agent capabilities and global defaults; agent tools may assist but **must not
  silently rewrite repo conventions or memory schemas**; future source-of-truth migration must specify
  sync direction + conflict handling. Define approval boundaries: which agents may write to
  `knowledge/`, `architecture/`, `roadmap/`, `meta/`, and which actions need human approval even for
  a single-user system.

**§4 Non-Functional Requirements**
- **REQ-SEC-02 (Minimum threat model for executable specs)** — P1, under §4.5. Future executable/
  tooling pillar specs must include a minimum threat model covering: prompt injection (direct +
  indirect from retrieved notes/web/email/docs/tool output), tool poisoning / changed descriptors,
  confused-deputy + token/authz misuse, secret handling + redaction, local MCP/command-exec trust +
  filesystem scope, approval boundaries (file writes, shell, network, external sharing), and audit
  logging. Documented as an acceptance dimension; **no enforcement built in bootstrap**. Amend
  REQ-SEC-01 to cross-link and to add the negative-memory stance. Grounded in reports (CVSS-10
  indirect-injection incident, semantic firewall, HITL, microVM) + MCP security guidance + NIST GenAI
  profile (cite the 3 URLs from the feedback doc).
- **REQ-OBS-02 (Observability / audit)** — P1/P2, under §4.3. Future executable capabilities must plan
  lightweight audit/observability: which model was called, what context was sent, which tools were
  exposed, which tool calls ran, what files changed, what memory was read/written, which approvals
  were requested/bypassed. Markdown/JSONL logs, **planned not enforced** now. Grounded (LangSmith/
  Langfuse/thread-state/AG-UI) + NIST GenAI profile.
- **REQ-MAINT-03 (Research aging)** — P1, under §4.2. Each architecture decision must be marked
  **"stable principle" vs "volatile implementation detail"**; define a periodic review cadence for
  model/provider/MCP/tool assumptions; future provider-specific specs must cite current official docs,
  not only the original reports. Operationalizes C-7. The reports self-flag this ("durable bets are
  the patterns, not specific tools").
- **REQ-UX-01 (Human operator UX)** — P1, under a new §4.7 (or fold into Portability §4.4). The
  deployment/interface pillar must define workflow-level acceptance criteria for the human operator:
  starting a session, capturing a thought, asking for recall, reviewing proposed memory writes,
  distinguishing working vs durable notes, and how Windows/phone access should feel once those phases
  arrive. No UI design now — workflow acceptance criteria only.

**§2 User Stories** — add one primary-actor story: "As the operator, I want defined day-to-day
workflows (capture, recall, review memory writes) so the system optimizes for my use, not only agent
readability." (supports REQ-UX-01)

**§7 Open Questions** — note that REQ-SPEC-01's forge-coupling interacts with OQ-5; no new OQ needed.

**§8 Success Criteria** — keep additions **existence/structure-based** to avoid inflating bootstrap's
done-bar:
- Amend **SC-5** to require each roadmap phase carry the REQ-ROAD-03 gate fields.
- Add **SC-7**: the foundation artifacts exist and are linked — operating-model section in
  `overview.md`, `meta/spec-addendum.md`, `meta/glossary.md`, the expanded security-posture doc, and
  the observability note — each a stable, single-home document (not content-complete, just present
  and structurally conformant).

## tech-spec.md Changes (→ v2)

**§1 Overview** — add the new foundation/contract decisions to the key-decisions list.

**§2.1 Module Structure (layout)** — add to the `meta/` subtree:
`meta/spec-addendum.md`, `meta/glossary.md`, `meta/observability.md`, and rename/extend
`meta/sensitivity.md` → `meta/security-posture.md` (superset: keeps the 3 tiers, adds threat
categories + approval boundaries). `architecture/overview.md` gains an **operating-model** section
(no new file).

**§3.3 Pillar deep-dive template** — extend the fixed template (already has `## Constraints Honored`):
- add **`## Stability`** (stable principle vs volatile detail per decision, REQ-MAINT-03);
- add authoring rules: **routing** pillar → enumerate routing dimensions (REQ-DEF-08); **memory**
  pillar → eval criteria (REQ-MEM-05); **deployment/interface** → human operator UX criteria
  (REQ-UX-01); **orchestration/deployment** → reference operating-model planes + approval boundaries.

**New §3.11 Operating model** — `overview.md` carries a section mapping the 5 pillars onto the
planes (reports' five runtime planes + OS analogy) and showing authority/approval/audit flow
(REQ-DEF-07). Cite GPT "five runtime planes" + Claude OS analogy.

**§3.6 + §5 (glue)** — add an explicit statement: `tools/memory.py`'s parser, slug logic, and flat-
frontmatter handling are **bootstrap glue, not the permanent memory-engine contract**; future memory
implementations may replace the CLI internals/parser/index backend **as long as they preserve the
documented vault conventions or migrate them deliberately** (REQ-MEM-03 / codex #8).

**§3.7 Build plan** — add the memory-eval **roadmap gate** (no semantic/vector recall before a local-
recall eval set with expected results + failure examples), aligned with the §3.7 "default first
roadmap feature = local FTS5 recall" already present.

**§3.9 Security posture** — expand into the `meta/security-posture.md` decision: keep the 3 tiers, add
the threat categories + approval-boundary posture + the future-spec threat-model requirement
(REQ-SEC-02). No enforcement.

**§6.1 Integration** — add the precedence/ownership model + approval boundaries (REQ-INT-03) to the
`meta/integration.md` description.

**New §3.x Roadmap gate structure** (or extend §3.7) — define the per-phase gate fields reflected in
`roadmap/roadmap.md` (REQ-ROAD-03).

**New §3.x Observability** (brief) + `meta/observability.md` spec — the lightweight audit log fields
(REQ-OBS-02), planned not built.

**§6.5 Migration** — add the new `meta/*.md` files to the "New files" list and the `sensitivity.md`→
`security-posture.md` rename; keep every-file-has-a-destination invariant intact.

**§8 Testing / §6 note (traceability, codex #13)** — state that future pillar specs rely on forge's
`TRACEABILITY.md` + per-doc Requirement Coverage tables + `validate-traceability.py`
(`/home/gary/workspace/feature-forge/scripts/validate-traceability.py`); the bootstrap tech-spec
already does inline REQ traceability, so **no bespoke traceability mechanism is added** — referenced
by REQ-SPEC-01.

**§10 Open Technical Questions** — note the operating-model framing reconciliation and the spec-
addendum's forge-coupling (OQ-5).

## Critical Files

- `/home/gary/workspace/ai-os/specs/bootstrap/PRD.md` — requirement additions/amends, user story, SCs
- `/home/gary/workspace/ai-os/specs/bootstrap/tech-spec.md` — sections, layout, migration, template
- `/home/gary/workspace/ai-os/specs/bootstrap/.pipeline-state.json` — version + verify-state ripple
- Reference (read-only, for citations): `01-sources/reports/aois-deep-research-{claude,gemini,gpt}.md`;
  feature-forge spec archetypes + `validate-traceability.py` (to keep the addendum non-duplicative)
- Housekeeping: `specs/bootstrap/codex-prd-spec-feedback.md` is currently untracked — keep it as the
  provenance for these changes (optionally move under `.verification/`); the 3 research reports remain
  untracked (relocation is the forge-5 restructure).

## Pipeline / Version Ripple (sequencing)

1. Edit `PRD.md` → **v3** (the new/amended requirements above).
2. Edit `tech-spec.md` → **v2**, `basedOnVersions {forge-1-prd: 3}`.
3. Update `.pipeline-state.json`: set `forge-1-prd.version=3`; `forge-2-tech.version=2` +
   `basedOnVersions.forge-1-prd=3`; reset `forge-verify-tech` to `pending` (tech-spec changed) and
   mark `forge-verify-prd` for re-run (PRD changed); refresh `notes` + `updatedAt`. Do **not** create
   the `meta/*.md` files (forge-3/5 work).
4. Re-run `/feature-forge:forge-verify bootstrap` (PRD then tech mode) to verify the amended docs.
5. Commit with the `forge` prefix (gitCommitAfterStage honored), e.g.
   `forge(bootstrap): fold codex foundation feedback into PRD v3 + tech-spec v2`.

## Verification

- **Self-consistency:** re-run forge-verify (prd + tech) — expect the new requirements to trace to
  tech-spec homes and no orphaned tech-spec sections; the SC-7 artifacts must be named in §2.1/§6.5.
- **Non-duplication check:** confirm `meta/spec-addendum.md` (as specified) adds only threat-model /
  eval-plan / stability-markers / gates, and explicitly defers interfaces/tests/traceability to forge.
- **Grounding check:** each new conceptual requirement cites at least one report (operating-model →
  GPT planes / Claude OS analogy; routing → RouteLLM/PII-gate; memory-eval → LongMemEval/DMR;
  security → indirect-injection/HITL + MCP/NIST URLs).
- **Scope check (C-6 / §6):** confirm no requirement mandates building a pillar; all are
  definition/contract/scaffold-spec, enforcement explicitly deferred.
- **Render check:** PRD + tech-spec still render as Markdown/Obsidian (REQ-SCAF-06).
