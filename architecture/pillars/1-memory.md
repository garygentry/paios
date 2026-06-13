# Memory / Context

> The deepest pillar. PAI-OS exists to give one person a durable memory; this doc commits
> the memory model, the lifecycle, the bar recall must clear, and the ordered plan for
> automating it. The frontmatter schema and tag taxonomy are **not** redefined here — they
> are owned by [[CONVENTIONS]] (canonical) and the core-definitions contract. This pillar is
> the *decision and rationale* layer over that schema.

## Decision

PAI-OS memory is a **tiered, plain-text, file-as-identity vault** operated through an
explicit **capture → distill → recall** lifecycle, **hand-usable before it is automated**.

- **Three tiers, expressed as folders + status, not as a database.**
  - **Working** — `knowledge/inbox/`, `status/seed`. Fast, low-stakes capture; reversible.
  - **Durable** — `knowledge/notes/`, `status/developing → status/stable → status/open`.
    Distilled, load-bearing knowledge.
  - **Archival** — `knowledge/archive/`, `status/archived`. Kept for provenance, aged out of
    active recall.
- **Identity is the file.** A note's identity is its path; its filename is `slug(H1) + ".md"`.
  There is no `id:` field and no database primary key. The title is the H1, never a
  frontmatter field. (Rule owned by [[CONVENTIONS]].)
- **Lifecycle is explicit and human-first.** *Capture* lands a raw note in the working tier
  (by hand, or via `tools/memory.py capture`). *Distill* promotes and refines it into the
  durable tier — a step surfaced for human approval before it persists. *Recall* retrieves
  across tiers — initially by hand (Obsidian tag/text search, MOC traversal, wikilink
  following), then progressively automated per the `## Build Plan`.
- **The vault owns the state.** Conversations are transient operators over a durable
  substrate; nothing important lives only in a chat session.

The decision is deliberately *for the cheapest durable thing that works by hand today*, with
automation deferred and sequenced — not a vector store or a memory service on day one.

## Why

The system has to be **trustworthy and revisitable by one person over years**, on commodity
hardware, with no operational team. That pushes every load-bearing choice toward plain text
and away from opaque infrastructure:

- **Plain-text, file-as-identity** means the memory survives any tool. Obsidian, `grep`,
  `git`, a future FTS index, and a human with a text editor all read the same files. There is
  no schema migration, no service to keep alive, no proprietary export. Durability and
  inspectability are the product.
- **Tiers as folders + status** make the working/durable distinction legible without
  tooling: where a note lives *is* its tier. This is what lets recall and review work by hand
  (SC-2) and keeps the working tier cheap (auto-captured, reversible) while gating the durable
  tier behind a distill step.
- **Hand-first, then automate** is the central bet. The reports show that retrieval quality —
  not storage — is where personal-memory systems fail (stale hits, silent merges of
  contradictory notes, recall that text-matches but doesn't *help*). Building a vector store
  before defining what "good recall" means optimizes the wrong thing. So we define the recall
  evaluation criteria *first* (below), ship the cheapest useful recall (local FTS) next, and
  only then consider embeddings — behind an eval gate.
- **Capture → distill → recall** mirrors how the grounding reports frame durable agent memory
  (a working buffer that is periodically consolidated into long-term store), adapted to a
  single human operator who owns the distill decision.

This rationale is recorded so the decision can be revisited **without re-running the
research**: if a future maintainer wants to jump straight to embeddings, the gate and its
reasoning (define recall quality → prove text recall against it → only then add semantic
recall) are written down here, not just implied.

### Memory model + lifecycle

The tiered model and the capture → distill → recall lifecycle above are the *decision*; the
**schema that makes a note conformant** (required frontmatter core `type`/`tags`/`created`,
the closed tag taxonomy, the folder↔status invariant, the slug/filename rule) is authored
canonically in [[CONVENTIONS]]. This pillar references that contract and does not restate it.
`tools/memory.py verify` is the executable predicate for "is this note conformant."

### Recall Evaluation Criteria

These criteria define **what good recall means before any automated recall is built**. They
are the eval target the `## Build Plan` gate (below) checks against. Each criterion states an
**observable signal** and **≥1 concrete failure example**. Grounded in
[[aois-deep-research-claude]] (LongMemEval, Deep Memory Retrieval benchmarks) and
[[aois-deep-research-gpt]] (temporal/conflict failure modes, decay/validity windows).

| Criterion | Observable signal | Failure example |
|-----------|-------------------|-----------------|
| **Usefulness** | Recalled notes let the task be answered better than without recall — recall changes the answer, it doesn't just decorate it. | A query returns three notes that all contain the search word but none of which actually answer the question; recall "hit" but did not help. |
| **Precision / noise** | High share of returned notes are on-point; low irrelevant-hit rate. | A query for "routing policy" returns every note tagged `theme/agents`, burying the two relevant ones in twenty near-misses. |
| **Provenance** | Every recalled answer points back to the source note(s)/report(s) it came from. | Recall produces a synthesized paragraph with no link back to the notes, so the claim can't be verified or corrected at its source. |
| **Freshness / staleness** | Current notes surface over superseded ones; staleness is detectable (e.g. via `created`/status). | A `status/archived` note from a year ago is returned ahead of the `status/stable` note that superseded it, with nothing marking it stale. |
| **Conflict handling** | A query touching two contradictory notes returns **both, flagged** — contradictions are surfaced, never silently merged. | Two notes disagree on a decision; recall returns a single blended answer that hides the disagreement and looks authoritative. |
| **Retention / decay** | It is explicit what is kept vs. allowed to age out of active recall (working → distilled-or-dropped; archived demoted). | The working tier grows without bound; six-month-old seed captures that were never distilled keep ranking in recall as if durable. |
| **Negative memory** | Material that must **never** be remembered is never captured or recalled: secrets, credentials, transient chat, sensitive personal data. Ties the **secret tier** (the negative-memory floor) in [[security-posture]] (core-definitions §5). | An API key pasted into a chat gets captured into `knowledge/inbox/` and later surfaces in recall — a negative-memory breach. |

## Alternatives Considered

- **Vector database / embeddings-first memory (rejected for bootstrap).** Standing up an
  embedded vector store (e.g. a local Chroma/LanceDB plus an embedding model) as the primary
  memory substrate. Rejected because it inverts the risk: it optimizes storage/retrieval
  *mechanism* before "good recall" is even defined, it adds an opaque index that no longer
  reads as plain text, and it commits to a volatile tool choice (C-7) on day one. It is not
  discarded — it is **build-plan item 3**, gated behind a proven text-recall eval set.
- **Hosted "memory" SaaS / managed agent-memory service (rejected).** Offload memory to a
  third-party memory API. Rejected on durability and sensitivity grounds: it puts the user's
  durable memory behind a service that can disappear or change terms, breaks the
  inspect-with-any-tool property, and conflicts with the negative-memory floor (secret-tier
  data must never leave the host). C-1's cloud-first default is about *model calls*, not about
  exporting the substrate.
- **Single flat note store, no tiers (rejected).** One folder, distinction by tags only.
  Rejected because the working/durable boundary then becomes invisible without tooling — you
  cannot tell a half-formed capture from a load-bearing durable note by looking, which breaks
  hand-usable recall and review (SC-2) and removes the natural gate for the distill step.
- **Database-backed identity (`id:` field + index) (rejected).** Give each note a stable ID
  decoupled from its filename. Rejected because file-as-identity is what keeps the vault
  portable and `git`-diffable; an ID layer is a parallel source of truth that has to be kept
  in sync and adds nothing a path + slug doesn't already give a single-user vault.

## Constraints Honored

- **C-1 — pragmatic cloud-first frontier default.** Named here because the memory pillar's
  **negative-memory floor** is precisely the boundary on *what data may go to a hosted model*:
  secret-tier material is never captured, never recalled outward, never sent off-host. Memory
  decisions that touch what data reaches which model are bound by C-1, so C-1 is cited per the
  §5 binding.
- **C-3 — integrate-with (not absorb) `~/.claude`.** The `## Build Plan` leverages existing
  ecosystem tools (`graphify --obsidian` / `graphify --mcp`) by reference rather than vendoring
  or rewriting them.
- **Posture: negative memory / secret tier.** The pillar's negative-memory criterion is the
  decision-layer expression of the secret tier defined canonically in [[security-posture]]
  (core-definitions §5).

## Stability

- **Stable principles** (durable bets, unlikely to change on a tool cycle):
  - Tiered memory (working / durable / archival) expressed as folders + status.
  - Plain-text, file-as-identity vault; no database primary key.
  - The capture → distill → recall lifecycle with a human-owned distill gate.
  - Hand-first-then-automate, and the recall **evaluation criteria** as the bar automation
    must clear.
  - The negative-memory floor.
- **Volatile details** (snapshots of the mid-2026 landscape — C-7):
  - The specific recall *mechanisms* named in the `## Build Plan` — **SQLite FTS5** for text
    recall, and any particular embedding model / vector store for semantic recall. These are
    a **snapshot**; **review cadence: re-check each time a build-plan item is promoted to a
    roadmap phase** (and at minimum once per major Obsidian/ecosystem shift). Future
    provider/tool-specific specs must cite **current official docs**, not only the original
    reports.
  - Benchmark names (LongMemEval, Deep Memory Retrieval) cited as grounding for the criteria
    are a mid-2026 snapshot; the *criteria* they justify are stable, the benchmarks are not.

## Sources

- [[aois-deep-research-claude]] — durable agent-memory model (working buffer → long-term
  consolidation), the OS "brain (RAM + disk)" analogy, and recall benchmarks (LongMemEval,
  Deep Memory Retrieval) grounding the evaluation criteria.
- [[aois-deep-research-gpt]] — the memory runtime plane, and the temporal / conflict /
  decay failure modes that shape the freshness, conflict-handling, and retention criteria.

Indexed by the [[Sources]] map of content. These are vault-native deep-dives, not formal ADRs.

## Open Questions

- **Distill trigger.** What prompts a working-tier note to be distilled — manual review only,
  or a scheduled/agent-proposed sweep (surfaced for approval)? Deferred.
- **Archival demotion policy.** The concrete rule for moving a durable note to `archive/`
  (age, supersession, explicit decision) is not yet fixed.
- **Eval-set size and contents.** The memory-eval gate (below) requires a small eval set; its
  exact size and the specific query/expected-result/failure pairs are authored when
  build-plan item 2 ships.
- **Conflict-surfacing mechanism.** *How* contradictory notes get flagged in automated recall
  (a UI affordance, a tool annotation) is deferred to the recall implementation.

## Build Plan

The ordered, **deferred** automation backlog for the memory layer. Implementation is out of
scope for bootstrap; this sequences the work and each item is framable as a future forge
feature (a one-line scope sketch each; the gated roadmap entries are authored in
[[roadmap]]). The order is fixed:

1. **Frontmatter linter hardening.** Strengthen `tools/memory.py verify` beyond the bootstrap
   glue (richer checks, batch linting across the vault) so conformance is enforced as the
   vault grows.
2. **Local full-text recall — SQLite FTS5 index over the vault.** *This is the next forge
   feature* — the soonest leverage over the already-hand-captured vault (the "Open Second
   Brain" pattern). It is the SC-5 default first roadmap phase ([[roadmap]] Phase 1) and the
   soonest place automated recall earns its keep without any opaque infrastructure.
3. **Embeddings / semantic recall.** An embedded vector store over the vault; local embedding
   model optional. **Gated** — see the memory-eval gate below.
4. **MCP exposure of the vault.** Expose recall over MCP so harnesses can call it as a tool.

`graphify --obsidian` / `graphify --mcp` is noted as an **existing** `~/.claude` tool the
storage/retrieval phase can leverage — **referenced, not wired up** (C-3, integrate-not-absorb).

### Memory-eval gate (REQ-MEM-05, cross-ref REQ-ROAD-03)

**No semantic/vector recall (build-plan item 3) is built until local text recall (item 2)
ships with a small eval set** — expected results **and** failure examples — exercising the
[Recall Evaluation Criteria](#recall-evaluation-criteria) above (usefulness, precision,
provenance, freshness, conflict handling, retention, negative memory). This is also a
**roadmap phase gate** (REQ-ROAD-03); the canonical gated entry lives in [[roadmap]] (§9.2/§9.3).
The principle: prove recall quality on the cheap text index before paying for opaque semantic
machinery.
