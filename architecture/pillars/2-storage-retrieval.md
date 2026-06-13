# Storage & Retrieval

> The "filesystem" pillar. If [[1-memory]] decides *what* memory is and *how* it lives in
> tiers, this pillar decides the **substrate it sits on** (storage) and the **read path back
> out of it** (retrieval). The two are deliberately split from memory so the *retrieval
> mechanism* can evolve — hand search → text index → semantic — without disturbing the memory
> model. The frontmatter schema and folder layout are owned by [[CONVENTIONS]]; this pillar is
> the *decision and rationale* layer over them.

## Decision

**The plain-text vault on the local filesystem is the storage layer; retrieval is a staged,
hand-first read path that is progressively automated — never a standing service.**

- **Storage is the filesystem, literally.** The unit of storage is a Markdown file in the
  `knowledge/` tree; the directory hierarchy *is* the storage structure. There is no database,
  no document store, no object bucket sitting between the vault and the reader. `git` is the
  versioning layer; Obsidian, `grep`, and a text editor are all first-class readers of the
  same bytes. Storage durability is a property of the filesystem + plain text, not of any
  running process.
- **Retrieval is a read path, staged by increasing cost.** Recall over the vault advances
  through fixed stages, each earning the next:
  1. **By hand** — Obsidian tag/text search, MOC traversal, and `[[wikilink]]` following.
     This works today with zero new code (SC-2).
  2. **Local full-text index** — a SQLite **FTS5** index over the vault (the next forge
     feature; see [[1-memory]] Build Plan / [[roadmap]] Phase 1). Cheap, local, inspectable.
  3. **Semantic / embedding retrieval** — an embedded vector store, **gated** behind a proven
     text-recall eval set (the memory-eval gate in [[1-memory]]).
- **Retrieval is invoked, not always-on.** Each stage is a *tool the operator or harness
  calls*, not a daemon indexing in the background. The index is a derived cache over the
  source-of-truth files; it can be deleted and rebuilt and nothing of value is lost.
- **The files are the source of truth; every index is derivative.** No retrieval layer is ever
  allowed to become the authoritative store. If the index and the files disagree, the files
  win and the index is rebuilt.

This is the storage/retrieval expression of the same bet [[1-memory]] makes: *the cheapest
durable thing that works by hand today, with retrieval automation deferred and sequenced.*

## Why

Retrieval — not storage — is where personal-knowledge systems actually fail, so the
load-bearing decision is to **keep storage boring and stage retrieval carefully**.

- **Plain files on the filesystem make storage a non-problem.** There is no schema to migrate,
  no service to keep alive, no proprietary format to be locked into. The vault is `git`-diffable,
  `grep`-able, and survives any single tool — the same durability/inspectability argument the
  memory pillar makes, applied to the substrate. Spending complexity budget on a storage engine
  would buy nothing a directory of Markdown doesn't already give a single-user vault.
- **Staging retrieval defers irreversible, opaque commitments.** A vector store is an opaque
  index and a volatile tool choice (C-7); building it first optimizes the *mechanism* before
  "good recall" is defined (the criteria live in [[1-memory]]). Full-text search is the cheapest
  thing that materially beats hand search, it stays inspectable (you can read the index, the
  query, and the hit), and it is reversible (drop the `.db`, rebuild from files). So FTS comes
  before embeddings, and embeddings come only behind the eval gate.
- **Index-as-derived-cache keeps the filesystem authoritative.** Because every retrieval layer
  is rebuildable from the files, retrieval can be swapped, upgraded, or thrown away without
  risking the memory. This is what lets the *mechanism* be volatile while the *substrate* stays
  stable — the split that makes single-pillar revision cheap (REQ-MAINT-01).
- **It composes with existing ecosystem tools instead of re-implementing them.** `graphify
  --obsidian` / `graphify --mcp` already turns the vault into a queryable graph; the
  storage/retrieval phase can leverage it by reference (C-3) rather than vendoring a graph
  engine.

Recorded so the decision is revisitable **without re-running the research**: if a future
maintainer wants to jump to embeddings-first, the reasoning (storage is cheap and solved;
retrieval is staged by cost and gated by an eval set; the index must stay a derived cache) is
written here, not merely implied.

## Alternatives Considered

- **Naive full-vault embedding (RAG-first) (rejected for bootstrap).** Embed every note into a
  vector store up front and make semantic similarity the primary read path. This is the
  archetypal RAG design in [[aois-deep-research-gemini]] and [[aois-deep-research-claude]].
  Rejected for the same reason the memory pillar defers embeddings: it stands up an opaque,
  volatile index *before* recall quality is defined, it indexes a vault that is still small
  enough for FTS to serve well, and it pays embedding cost/complexity for a leverage the cheaper
  text index largely captures. It is not discarded — it is the **gated third stage**, behind a
  proven text-recall eval set.
- **GraphRAG / knowledge-graph retrieval as the primary path (rejected for now).** Build a
  knowledge graph over the vault (entities + relations) and retrieve by graph traversal, per the
  GraphRAG pattern in [[aois-deep-research-gemini]]. Genuinely powerful for multi-hop questions,
  but rejected as the *bootstrap* retrieval substrate: it is the heaviest mechanism, it duplicates
  what `git`/MOC/wikilinks + a future FTS index already give for the current vault size, and the
  ecosystem already offers `graphify` for exactly this — so PAI-OS *references* it (C-3) rather
  than building a graph store. Revisit when multi-hop recall demonstrably beats FTS + hand
  traversal on a real eval set.
- **A database/document store as the storage substrate (rejected).** Put notes in SQLite/Postgres
  or a document DB and treat the filesystem as an export target. Rejected because it inverts
  source-of-truth: the store becomes authoritative and the plain-text files become a lossy
  mirror, breaking the inspect-with-any-tool and `git`-diff properties that make the vault
  durable. A SQLite **FTS5** index is acceptable precisely because it is a *derived cache* over
  the files, never the store of record.

## Constraints Honored

- **C-1 — pragmatic cloud-first frontier default.** Named because the **embedding-provider
  choice** is a model-posture decision: if semantic retrieval (stage 3) ever uses a hosted
  embedding model, secret-tier note content must never be sent off-host to be embedded. Per the
  §5 binding, any storage/retrieval decision touching what data reaches which model cites C-1;
  the negative-memory floor in [[security-posture]] governs what may be indexed/embedded at all.
- **C-3 — integrate-with (not absorb) `~/.claude`.** The retrieval staging leverages existing
  ecosystem tools — `graphify --obsidian` / `graphify --mcp` — **by reference, not by
  vendoring** them into the repo.
- **Posture: filesystem-as-source-of-truth.** Every index is a derived cache; the plain-text
  files remain authoritative, consistent with the memory pillar's file-as-identity rule
  ([[CONVENTIONS]]).

## Stability

- **Stable principles** (durable bets, unlikely to change on a tool cycle):
  - The vault on the local filesystem is the storage substrate; the directory tree *is* the
    structure.
  - The plain-text files are the **source of truth**; every retrieval index is a derived,
    rebuildable cache.
  - **Staged, hand-first-then-automate retrieval** ordered by increasing cost (hand → FTS →
    semantic), with semantic behind an eval gate.
  - Retrieval is invoked as a tool, not run as a standing service.
- **Volatile details** (snapshots of the mid-2026 landscape — C-7):
  - The specific index/store technologies — **SQLite FTS5** for text recall, any particular
    vector store or embedding model for semantic recall, `graphify` as the graph tool. These are
    a **snapshot**; **review cadence: re-check each time a retrieval stage is promoted to a
    roadmap phase** (and at minimum once per major Obsidian/ecosystem shift). Future
    store/provider-specific specs must cite **current official docs**, not only the original
    reports.
  - The RAG / GraphRAG framings cited from the reports are a mid-2026 snapshot of retrieval
    practice; the *staged read-path principle* they inform is stable, the named patterns are not.

## Sources

- [[aois-deep-research-gemini]] — the RAG / GraphRAG retrieval patterns weighed as the candidate
  read-path approaches, and the case for graph retrieval on multi-hop questions.
- [[aois-deep-research-claude]] — the OS "filesystem" analogy for storage and the
  retrieval-quality framing that motivates staging text recall ahead of embeddings.

Indexed by the [[Sources]] map of content. These are vault-native deep-dives, not formal ADRs.

## Open Questions

- **FTS5 schema and index scope.** What gets indexed (body only vs. body + frontmatter + tags),
  and how exempt folders (`sources/`, `maps/`) are treated, is deferred to the FTS feature
  ([[roadmap]] Phase 1).
- **Index freshness / rebuild trigger.** Whether the derived index is rebuilt on demand, on a
  hook, or on a schedule is deferred to the retrieval implementation.
- **When (if ever) GraphRAG earns its place.** The concrete bar at which graph retrieval beats
  FTS + hand traversal on a real eval set is unresolved; until then `graphify` is referenced,
  not wired up.
- **Embedding provider/locality.** Whether stage-3 semantic recall uses a local or hosted
  embedding model (and the C-1 egress consequences) is deferred to that gated phase.
