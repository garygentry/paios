# 04 — Architecture Definition (overview + 5 pillar decision docs)

> Feature: `bootstrap` · Based on PRD v3, tech-spec v2 · Forge implementation spec
>
> This is the **authoring contract** for the opinionated paios definition: the master
> `architecture/overview.md` and the five `architecture/pillars/*.md` decision deep-dives.
> It fixes the **required structure**, the **per-pillar content obligations**, the
> **substance floors**, the **constraint binding**, and the **traceability** so the
> authoring step (forge-5) is unambiguous. It does **not** contain the final prose
> decisions — the exact rejected alternatives, citations, and is/is-not wording are
> authored later (tech-spec §10, "Remaining for authoring"). This document is an
> **existence + structure** contract; the loop authors content that satisfies it, and
> `06-testing-strategy.md` verifies the structure.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-DEF-01 | Opinionated per-pillar decision + rejected alternatives + rationale | 3, 4 |
| REQ-DEF-02 | Cover all five pillars; 5-pillar summary table in overview | 2, 3 |
| REQ-DEF-03 | "Is / is-not" boundary (vs chatbot / agent framework / traditional OS) | 2 |
| REQ-DEF-04 | Decisions reflect constraints C-1/C-2/C-3 (`## Constraints Honored`) | 3, 5 |
| REQ-DEF-05 | Grounded in + traceable to the 3 reports (`## Sources` + inline wikilinks) | 3, 6 |
| REQ-DEF-06 | Master overview + vault-native linked deep-dives; NOT formal ADRs | 2, 3, 6 |
| REQ-MAINT-01 | Cheap single-pillar revision: linked per-pillar deep-dives, not a monolith | 2, 3 |
| REQ-DEF-07 | Operating-model section: planes + authority/data flow + HITL + logging | 2 |
| REQ-DEF-08 | Model-routing enumerates routing policy dimensions | 4.4 |
| REQ-MAINT-02 | Enough "why" to revisit without re-running research (`## Why`) | 3 |
| REQ-MAINT-03 | Each claim marked stable-principle vs volatile-detail (`## Stability`) | 3 |
| REQ-MEM-01 | Memory pillar specified deepest (model + lifecycle + decision) | 4.1 |
| REQ-MEM-03 | Memory `## Build Plan` (ordered deferred automation) | 4.1 |
| REQ-MEM-05 | Recall evaluation criteria (signal + failure example each) + eval gate | 4.1 |
| REQ-UX-01 | Deployment Given/When/Then operator acceptance criteria | 4.5 |
| REQ-OBS-01 | Definition claims traceable to source (provenance via wikilinks) | 6 |
| SC-1 | Per-pillar: decision + ≥1 rejected alt + ≥1 source citation | 3, 7 |
| SC-7 | Operating-model section exists in overview, structurally conformant | 2, 7 |

## Dependencies

- `00-core-definitions.md` — the convention contract (frontmatter, exempt-folder rule for
  `maps/` where `Sources.md` lives) and the secret-tier / negative-memory floor (§5) that
  the memory pillar's negative-memory criterion ties to (§4.1).
- `01-architecture-layout.md` — the `architecture/` tree (`overview.md` +
  `pillars/1-memory.md … 5-deployment-interface.md`), the `knowledge/maps/Sources.md` MOC
  home, the relocated report paths/wikilink names, and the SC-7 existence checklist (§4).
- Cross-refs to `05-meta-foundation-roadmap.md` — roadmap phase gates (the memory-eval gate
  is also a roadmap gate, REQ-ROAD-03), `meta/security-posture.md` (secret tier / threat
  model), `meta/integration.md` (precedence/approval; orchestration references it), and
  `meta/observability.md` (where state changes are logged; the operating-model section ties
  to it). The glossary (`meta/glossary.md`) is the canonical home for domain terms used
  here (kernel, harness, MCP, router, RAG/GraphRAG, substrate); these docs link, not
  redefine.

This document specifies **what every authored architecture doc must contain**. It does not
author the prose; it constrains it.

## 1. Scope and non-goals

In scope: the structure and content obligations of `architecture/overview.md` and the five
`architecture/pillars/*.md` docs.

Not in scope (lives in the named sibling spec instead): the on-disk layout / migration of
`architecture/` (`01`); `knowledge/CONVENTIONS.md`, templates, the memory frontmatter
schema itself (`00`, `03`); the `tools/memory.py` glue (`02`); the roadmap and `meta/*`
docs (`05`); tests / the SC-3 procedure (`06`). The memory pillar's `## Build Plan`
*sequences* the automation that those later specs/features will implement, but authors no
implementation here.

## 2. `architecture/overview.md` contract

`overview.md` is the master document of the definition (REQ-DEF-06: master overview +
linked deep-dives, **not** a monolith and **not** formal ADRs). It carries the
system-level material; pillar specifics live in the five linked pillar docs (§3, §4). It
must contain the following **required sections**, each with the obligations below.

**Maintainability (REQ-MAINT-01).** This master-overview + one-doc-per-pillar structure
(together with the domain-split layout in `01-architecture-layout.md`) is the mechanism that
makes it **cheap to revise a single pillar decision without rewriting the whole set**: each
pillar lives in its own `architecture/pillars/*.md` file with a self-contained decision +
rationale, so editing one pillar touches one file. The authoring must preserve this property —
overview stays a thin index over the pillar docs; cross-pillar coupling is via `[[wikilink]]`,
not duplicated prose.

### 2.1 `## What paios Is / Is Not` (REQ-DEF-03)

The boundary section. It must state, in an explicit and readable form (a two-column
is / is-not table is acceptable; prose is acceptable if both sides are explicit), where
paios sits relative to **three** named comparators:

| Comparator | The contract |
|------------|--------------|
| a **chatbot** | name ≥1 thing paios is that a chatbot is not (e.g. durable cross-session memory, a versioned substrate) AND ≥1 thing it deliberately is not (e.g. not a turn-by-turn conversational product). |
| an **agent framework** | distinguish "a personal operating substrate that *uses* agents/harnesses" from "a framework for building agents." |
| a **traditional OS** | state which OS analogies hold (the brain/filesystem/kernel/CPU/syscall mapping §2.3) and where the analogy breaks (no kernel scheduler/process isolation in the literal sense; it is an *analogy*, not an implementation claim). |

Substance floor: each comparator row states **both** an "is" and an "is-not" assertion
(not a single hedge). This section is strengthened by, and must stay consistent with, the
operating-model section (§2.3) — REQ-DEF-07 strengthens REQ-DEF-03.

### 2.2 `## The Five Pillars` — summary table (REQ-DEF-02)

A summary table with **one row per pillar**, all five present, each linking to its pillar
deep-dive via `[[wikilink]]`:

| Pillar | OS analogy | One-line role | Deep-dive |
|--------|-----------|---------------|-----------|
| Memory / Context | brain (RAM + disk) | … | `[[1-memory]]` |
| Storage & Retrieval | filesystem | … | `[[2-storage-retrieval]]` |
| Orchestration & Harness | kernel | … | `[[3-orchestration]]` |
| Model Routing | CPU / scheduler | … | `[[4-model-routing]]` |
| Deployment & Interface | I/O + syscall surface | … | `[[5-deployment-interface]]` |

The pillar set and OS-analogy column are **fixed** (they match REQ-DEF-02 and the §2.3
mapping); the "role" cells are authored. Each deep-dive link must resolve to an existing
pillar doc (§3).

### 2.3 `## Operating Model` (REQ-DEF-07, SC-7)

The operating-model section. This is the SC-7 existence/structure target: it must **exist**
in `overview.md` and be structurally conformant. Required content:

1. **Plane ↔ pillar mapping.** Map the five pillars onto the system's planes. It must
   **reconcile the reports' own framings rather than invent a taxonomy**:
   - the GPT report's **"five runtime planes"** (memory · retrieval · orchestration ·
     routing · deployment ≈ the five pillars) — cite `[[aois-deep-research-gpt]]`;
   - the Claude report's **OS analogy** (memory = brain/RAM+disk; storage-retrieval =
     filesystem; orchestration = kernel; routing = CPU/scheduler; MCP = syscall) — cite
     `[[aois-deep-research-claude]]`.
   Present the reconciliation as a mapping (table or list) showing the two framings line up
   onto the same five pillars. Inventing a third, novel taxonomy is a structure violation.
2. **Authority & data flow.** Show **how authority and data flow** through the planes:
   - **where context is assembled** (which plane gathers/assembles context before a model
     call — the memory + retrieval planes);
   - **where actions are approved** — the **human-in-the-loop (HITL) boundaries**: which
     actions auto-run vs. which require human approval (ties the approval boundaries in
     `meta/integration.md` and `meta/security-posture.md`, per `05`);
   - **where state changes are logged** — ties `meta/observability.md` (REQ-OBS-02) as the
     canonical home of the logging stance (per `05`).
3. **Authority / approval lens.** An explicit statement, layered on the plane mapping, of
   what auto-runs vs. what needs approval (a short table of action class → auto / approval
   is the expected shape). This lens is the value-add **on top of** the reconciled
   taxonomy, not a restatement of it.
4. **OS-like vs helper-script.** State **what makes the behavior "OS-like" vs a helper
   script** — at minimum: persistent durable state across sessions, an assembled-context
   plane, explicit authority/approval boundaries, and logged state mutations; a helper
   script has none of these. This must be a concrete contrast (≥3 distinguishing
   properties), not a one-line gesture.

Provenance: this section cites `[[aois-deep-research-gpt]]` (five runtime planes) and
`[[aois-deep-research-claude]]` (OS analogy) at minimum; HITL/approval framing draws on all
three reports.

### 2.4 `## Sources` (overview)

`overview.md` carries its own `## Sources` section listing the report(s) it draws on
(`[[wikilink]]` form), and links the `[[Sources]]` MOC (§6). The overview's cross-pillar
claims (is/is-not, operating model) cite reports inline.

## 3. Pillar decision template (fixed)

Every pillar doc under `architecture/pillars/` uses the **identical** section template
below (tech-spec §3.3). Section headings appear in this order; all are mandatory **except**
`## Build Plan`, which is **memory-pillar-only**.

```markdown
# {Pillar name}

## Decision                  # the chosen approach (committal, opinionated — REQ-DEF-01)
## Why                       # rationale sufficient to revisit later (REQ-MAINT-02)
## Alternatives Considered    # ≥1 credible rejected alternative + why rejected (REQ-DEF-01, SC-1)
## Constraints Honored        # which C-n / posture this decision satisfies (REQ-DEF-04, §5)
## Stability                  # per claim: stable principle vs volatile detail (REQ-MAINT-03)
## Sources                    # ≥1 [[wikilink]] to a grounding report (REQ-DEF-05, SC-1, §6)
## Open Questions             # unresolved decisions / deferrals
## Build Plan                 # MEMORY PILLAR ONLY (REQ-MEM-03) — ordered deferred automation
```

### 3.1 Section obligations (apply to every pillar)

- **`## Decision`** — names a single committed approach. Opinionated, not a survey
  (REQ-DEF-01).
- **`## Why`** — records enough rationale that the decision can be revisited later **without
  re-running the original research** (REQ-MAINT-02). A bare assertion is insufficient.
- **`## Alternatives Considered`** — at least **one credible rejected alternative** with a
  stated reason for rejection (REQ-DEF-01; the SC-1 floor, §3.2). "Credible" = a real option
  a reasonable person would weigh, not a strawman.
- **`## Constraints Honored`** — **mandatory** (REQ-DEF-04). Names the governing
  constraint(s) by ID per the binding in §5.
- **`## Stability`** — **mandatory** (REQ-MAINT-03). For each load-bearing claim in the doc,
  mark it **stable principle** vs **volatile implementation detail**. Stable principles are
  durable bets (e.g. harness-as-kernel, MCP-as-syscall, tiered memory, local-default
  routing posture). Volatile details are the reports' mid-2026 tool/model names (C-7).
  Each volatile claim must note: (a) it is a snapshot, (b) the **review cadence** for
  re-checking it, and (c) that future provider-specific specs cite **current official
  docs**, not only the original reports.
- **`## Sources`** — **mandatory**, lists ≥1 grounding report by `[[wikilink]]` (REQ-DEF-05,
  SC-1, §6).
- **`## Open Questions`** — records deferrals / unresolved sub-decisions (may be empty, but
  the heading is present).

### 3.2 SC-1 floor (per pillar — verifiable)

Each of the five pillar docs **must** record, at minimum:

(a) the **chosen approach** (`## Decision`);
(b) **≥1 credible rejected alternative + rationale** (`## Alternatives Considered`);
(c) **≥1 citation to a source report** (`## Sources`, `[[wikilink]]`).

This is the SC-1 done-bar (PRD §8). It is structurally checkable: each pillar doc has a
non-empty `## Decision`, a non-empty `## Alternatives Considered` naming ≥1 alternative,
and a `## Sources` with ≥1 `[[aois-deep-research-*]]` link.

## 4. Per-pillar authoring rules

One subsection per pillar with its **specific** obligations layered on the fixed template
(§3). All five use the §3 template; the rules below add per-pillar substance.

### 4.1 `1-memory.md` — Memory / Context (deepest pillar)

Specified to **greater depth than any other pillar** (REQ-MEM-01). Beyond the §3 template,
it must contain:

**Memory model + lifecycle (REQ-MEM-01).** The `## Decision`/`## Why` must articulate the
tiered memory model (working / durable / archival) and the **capture → distill → recall**
lifecycle, referencing — not redefining — the convention contract (`00-core-definitions.md`
§3, authored canonically in `knowledge/CONVENTIONS.md` per `03`). The pillar is the
*decision/rationale* layer; the schema itself is `00`/`03`.

**Recall evaluation criteria (REQ-MEM-05) — substance floor.** A dedicated subsection (e.g.
`### Recall Evaluation Criteria`) defining the recall quality criteria **before any
automated recall is built**. Each criterion below must state **a concrete observable
signal** AND **≥1 failure example** (a one-line gesture is a violation):

| Criterion | What it measures |
|-----------|------------------|
| **Usefulness** | recall *helps answer the task*, not mere text-match. |
| **Precision / noise** | returned notes are on-point; low irrelevant-hit rate. |
| **Provenance** | answers point back to source notes/reports. |
| **Freshness / staleness** | current notes surfaced over stale; staleness detectable. |
| **Conflict handling** | contradictory notes **surfaced, not silently merged**. |
| **Retention / decay** | what is kept vs. allowed to decay/age out. |
| **Negative memory** | what must **not** be remembered — secrets, credentials, transient chat, sensitive personal data. **Ties `00-core-definitions.md` §5 secret tier** (the negative-memory floor) and `meta/security-posture.md` (per `05`). |

Each row, when authored, expands to: criterion → observable signal → ≥1 failure example.
(E.g. *conflict handling*: signal = a query touching two contradictory notes returns both
with a flag; failure example = the recall returns a single silently-merged answer that
hides the contradiction.)

Grounding: the criteria are grounded in the reports — `[[aois-deep-research-claude]]`
(LongMemEval, Deep Memory Retrieval) and `[[aois-deep-research-gpt]]` (temporal/conflict
failure modes, decay/validity windows). Cite inline.

**`## Build Plan` (REQ-MEM-03) — memory-pillar only.** An **ordered, deferred** automation
backlog (implementation out of scope for bootstrap, PRD §6). The order is fixed:

1. **Frontmatter linter hardening** — strengthen `verify` beyond the bootstrap glue.
2. **Local full-text recall** — SQLite **FTS5** index over the vault (the "Open Second
   Brain" pattern). *This is the default first roadmap feature* (tech-spec §3.7; SC-5
   tiebreaker) — the soonest leverage over the already-hand-captured vault.
3. **Embeddings / semantic recall** — embedded vector store; local embedding model
   optional.
4. **MCP exposure** of the vault.

Note `graphify --obsidian` / `graphify --mcp` as an **existing** `~/.claude` tool the
storage/retrieval phase can leverage (referenced, not wired up — C-3). Each item must be
**framable as a future forge feature** (REQ-ROAD-01) — a one-line scope sketch per item is
sufficient here; the gated roadmap entry is authored in `roadmap/roadmap.md` (`05`).

**Memory-eval GATE (REQ-MEM-05, cross-ref REQ-ROAD-03).** State explicitly: **no
semantic/vector recall (build-plan item 3) is built until local text recall (item 2) ships
with a small eval set** — expected results **and** failure examples — exercising the recall
evaluation criteria above. This is also a **roadmap phase gate** (`05` §9.2/§9.3, REQ-ROAD-03);
the pillar doc states the gate and cross-references the roadmap (`[[roadmap]]`).

### 4.2 `2-storage-retrieval.md` — Storage & Retrieval ("filesystem")

Beyond the §3 template:

- Frame the pillar via the **filesystem analogy** (the vault is the filesystem; retrieval is
  the read path).
- Cite the **graphify / RAG / GraphRAG** patterns from the reports as the retrieval
  approaches considered (`[[aois-deep-research-claude]]` / `[[aois-deep-research-gemini]]`
  for RAG/GraphRAG; `graphify` as the existing tool). `## Alternatives Considered` should
  weigh at least one retrieval approach set aside (e.g. naive full-vault embedding vs.
  staged FTS-first).
- `## Stability`: the *staged-retrieval, hand-first-then-automate* principle is stable;
  specific index/store choices (FTS5, a particular vector store) are volatile.

### 4.3 `3-orchestration.md` — Orchestration & Harness ("kernel")

Beyond the §3 template:

- Frame via the **kernel / coding-agent harness** analogy (the harness is the kernel; MCP is
  the syscall layer).
- **Constraint C-3 — integrate-with-not-absorb `~/.claude`** is the governing constraint
  (§5); `## Constraints Honored` names C-3.
- Reference the **operating-model planes** (`overview.md` §2.3) and the **precedence /
  approval** model in `meta/integration.md` (`05`, REQ-INT-03) — the orchestration pillar is
  where the "agent tools may assist but must not silently rewrite repo conventions" rule and
  the per-area write/approval boundaries are *referenced* (not redefined; canonical home is
  `meta/integration.md`).

### 4.4 `4-model-routing.md` — Model Routing ("CPU")

Beyond the §3 template:

- **Constraint C-1 — pragmatic cloud-first frontier default** is the governing constraint
  (§5); `## Constraints Honored` names C-1.
- **Routing policy dimensions (REQ-DEF-08) — substance floor.** The pillar must **enumerate
  the routing policy dimensions an agent can inspect**. The required set:

  | Dimension | Meaning |
  |-----------|---------|
  | **Task type** | what kind of work (codegen, summarize, reason, classify…). |
  | **Sensitivity tier** | `open` / `sensitive` / `secret` (ties `00` §5 / `meta/security-posture.md`). |
  | **Tool access required** | whether the call needs tools/MCP. |
  | **Context / cost / latency budget** | size, spend, and speed constraints. |
  | **Reliability / eval history** | the model's track record for this task class. |
  | **Fallback** | behavior when the primary model/route fails. |
  | **Human-approval before sensitive egress** | approval gate before sending sensitive context to a hosted model (ties HITL boundaries §2.3 / `meta/security-posture.md`). |

- **The concrete deterministic routing table is DEFERRED** to the routing implementation
  feature (REQ-DEF-08; record this as an `## Open Questions` deferral). The pillar enumerates
  the *dimensions a policy would weigh*, not a filled-in policy.
- `## Stability`: the *policy-dimension set* and *local-default / frontier-opt-in-and-audited*
  posture are stable; specific model names/prices are volatile (C-7).

### 4.5 `5-deployment-interface.md` — Deployment & Interface

Beyond the §3 template:

- **Constraint C-2 — single-machine now; multi-machine + phone directional** is the
  governing constraint (§5); `## Constraints Honored` names C-2 (and notes the Linux-server /
  Windows-desktop / phone split).
- **Human-operator workflow acceptance criteria (REQ-UX-01) — substance floor.** A dedicated
  subsection expressing each operator workflow as a **Given / When / Then** acceptance
  criterion (not a narrative; **no UI design**). The required workflows:

  | Workflow | Acceptance criterion (Given/When/Then shape) |
  |----------|----------------------------------------------|
  | **Start a session** | Given the repo, When the operator opens it, Then the agent-facing entry (`AGENTS.md`) + conventions are reachable without prompting. |
  | **Capture a thought** | Given a raw thought, When the operator captures it, Then it lands in `knowledge/inbox/` as a conformant note. |
  | **Ask for recall** | Given a question, When the operator asks for recall, Then matching notes are returned with provenance. |
  | **Review proposed memory writes** | Given an agent-proposed memory write, When it is surfaced, Then the operator can approve/reject before it persists (HITL). |
  | **Distinguish working vs durable** | Given a note, When the operator inspects it, Then its tier (working/durable) is unambiguous from folder + status. |

  Each row, when authored, is a full Given/When/Then statement. The **Windows / phone**
  experience is stated as *directional* acceptance ("once those phases arrive…") — no
  implementation now (C-2 directional).
- `## Stability`: the single-machine-now / multi-machine-phone-directional split is a stable
  principle; specific transports (a future phone bridge, remote access mechanism) are
  volatile / deferred (`## Open Questions`).

## 5. Constraint binding (REQ-DEF-04)

`## Constraints Honored` is **mandatory** in every pillar doc. The governing-constraint map
(tech-spec §3.3):

| Pillar | Governing constraint |
|--------|---------------------|
| `4-model-routing.md` | **C-1** — pragmatic cloud-first frontier default |
| `5-deployment-interface.md` | **C-2** — single-machine now; multi-machine + phone directional |
| `3-orchestration.md` | **C-3** — integrate-with (not absorb) the `~/.claude` ecosystem |
| `1-memory.md`, `2-storage-retrieval.md` | their model-posture-bearing decisions |

**Additionally, every pillar cites C-1 wherever model posture bears on the decision** — e.g.
memory's negative-memory floor, routing's egress posture, storage's embedding-provider
choice. A pillar whose decision touches what data goes to which model must name C-1 in
`## Constraints Honored`.

## 6. Provenance & Sources MOC (REQ-DEF-05, REQ-OBS-01, REQ-DEF-06)

- **Inline citation.** Claims in the overview and pillar docs cite the relevant report(s)
  **inline** via `[[wikilink]]` so the reasoning trail is auditable (REQ-OBS-01).
- **Per-pillar `## Sources`.** Each pillar's `## Sources` section lists the **specific**
  report(s) that ground its decision, by their relocated filenames:
  `[[aois-deep-research-claude]]`, `[[aois-deep-research-gemini]]`,
  `[[aois-deep-research-gpt]]` (paths per `01` §1; names are slug-clean so wikilinks
  resolve). ≥1 per pillar satisfies SC-1(c).
- **NOT formal ADRs (REQ-DEF-06).** These are vault-native linked deep-dives with `## Why` /
  `## Alternatives Considered`, **not** numbered ADR records. The authoring must not adopt an
  ADR template (status/context/decision/consequences boilerplate).

### 6.1 `knowledge/maps/Sources.md` MOC — required shape

A Map-of-Content that **indexes all three reports**. It lives in `knowledge/maps/` (an
**exempt** folder per `00` §1.1 — no frontmatter predicate applies; legacy MOC titles may
use spaces). Required shape:

- One entry per report, each a `[[wikilink]]` to the relocated report:
  `[[aois-deep-research-claude]]`, `[[aois-deep-research-gemini]]`,
  `[[aois-deep-research-gpt]]`.
- Each entry carries a **one-line description** of what the report covers / what it is cited
  for, so the MOC is a usable index, not a bare link list.
- It is the citation hub the pillar `## Sources` sections and the overview point back to
  (`[[Sources]]`).

This MOC is authored in this spec's scope (it indexes the reports the definition cites);
its existence is also tracked by `01` §4.2 (REQ-SCAF-04, REQ-DEF-05, SC-6).

## 7. Verification

- [ ] **SC-1 per pillar:** each of the five `architecture/pillars/*.md` has a non-empty
      `## Decision`, an `## Alternatives Considered` naming **≥1 credible rejected
      alternative + rationale**, and a `## Sources` with **≥1 `[[aois-deep-research-*]]`**
      citation.
- [ ] **Overview completeness (SC-7):** `architecture/overview.md` contains the **is / is-not**
      section (3 comparators, each with both an "is" and an "is-not"), the **5-pillar summary
      table** (all five pillars, each linked), and the **`## Operating Model`** section.
- [ ] **Operating-model structure (SC-7):** the operating-model section maps the five pillars
      onto planes, **reconciles** the GPT "five runtime planes" and Claude OS-analogy framings
      (cites both, invents no third taxonomy), shows where context is assembled / where actions
      are approved (HITL) / where state changes are logged (ties `meta/observability.md`), and
      states ≥3 OS-like-vs-helper-script distinguishing properties.
- [ ] **Fixed template:** every pillar doc uses the §3 section template in order; only
      `1-memory.md` carries `## Build Plan`.
- [ ] **Memory pillar (REQ-MEM-01/03/05):** has the recall **evaluation criteria** (all seven
      criteria, **each with a signal AND ≥1 failure example**), the negative-memory criterion
      tied to `00` §5 secret tier, the ordered `## Build Plan` (linter → FTS5 → embeddings →
      MCP, graphify noted), and the **memory-eval gate** (no semantic recall until item-2 ships
      an eval set) cross-referencing the roadmap.
- [ ] **Routing pillar (REQ-DEF-08):** enumerates all seven routing **policy dimensions**; the
      deterministic table is recorded as **deferred** in `## Open Questions`.
- [ ] **Deployment pillar (REQ-UX-01):** the five operator workflows are each expressed as a
      **Given/When/Then** acceptance criterion; no UI design; Windows/phone marked directional.
- [ ] **`## Constraints Honored` mandatory + bound (REQ-DEF-04):** present in every pillar;
      model-routing names C-1, deployment names C-2, orchestration names C-3; every pillar with
      a model-posture-bearing decision additionally names C-1.
- [ ] **Stability (REQ-MAINT-03):** every pillar's `## Stability` marks each load-bearing claim
      **stable-vs-volatile**; volatile claims note snapshot + review cadence + "future specs
      cite current official docs."
- [ ] **Provenance (REQ-DEF-05/06, REQ-OBS-01):** claims cite reports inline; each pillar
      `## Sources` lists specific report(s); `knowledge/maps/Sources.md` indexes all three
      reports with a one-line description each; **no ADR template** is used.
- [ ] **Why depth (REQ-MAINT-02):** each `## Why` records rationale sufficient to revisit the
      decision without re-running the research.
