# semantic-recall — Product Requirements Document

> Epic member of **paios-daily-driver** (roadmap Phase 2 / memory-pillar build-plan item 3).
> Charter and contracts are defined in `specs/paios-daily-driver/epic-manifest.json`; this PRD
> captures the requirements that satisfy them. Builds directly on the shipped `fts5-recall`
> feature (Phase 1) and is gated by the memory-eval gate (REQ-MEM-05) in
> `architecture/pillars/1-memory.md`.

## 1. Problem Statement

The paios vault now has cited, ranked **local full-text recall** (SQLite FTS5, shipped in
Phase 1). Text recall only matches notes that share **words** with the query: a question
phrased differently from how the note was written ("how do we pick which model runs a task?"
vs. a note titled "Model Routing policy") silently misses, even though the relevant note
exists. The memory pillar identifies retrieval quality — not storage — as where personal
memory systems fail, and names **semantic / embedding recall** as the next automation step,
**gated** behind a proven text-recall baseline.

This feature adds **semantic recall** over the vault: an on-host embedding index that retrieves
notes by **meaning**, fused with the existing lexical results into a single cited, ranked
answer. It must measurably beat the Phase-1 baseline on paraphrase/semantic queries text recall
misses, without regressing the recall-quality properties (provenance, freshness, conflict
handling) the FTS5 feature already guarantees, and without weakening the negative-memory floor
or the no-egress / files-are-source-of-truth posture.

## 2. User Stories

- **As the operator**, I run a single `recall` query in my own words and get the relevant
  notes back — even when they don't share my exact wording — each citing its source note, so
  recall *helps* answer the task rather than just word-matching.
- **As the operator**, I see lexical and semantic hits in **one ranked list** with the same
  freshness/conflict/provenance markers I already trust from FTS5, so I don't have to run two
  tools or learn a second output format.
- **As the operator**, when the embedding model or vector index isn't available, recall still
  works (falling back to lexical results) and tells me semantic was unavailable, so memory
  recall never hard-fails on a missing model.
- **As the operator / security owner**, I am assured that no note content or query ever leaves
  the host for embedding, and that secret-tier material is never embedded or indexed — the same
  floor FTS5 honors.
- **As a downstream feature author** (`mcp-vault-server`), I consume a stable `recall` function
  returning cited `RecallResult` hits, so I can expose recall over MCP without reaching into the
  retrieval internals.

## 3. Functional Requirements

### 3.1 Semantic Index (derived, on-host)

- **REQ-IDX-01:** The system MUST build a **vector/embedding index** over the `knowledge/`
  vault, embedding note content so notes can be retrieved by semantic similarity to a query.
  - Priority: P0
- **REQ-IDX-02:** The vector index MUST be a **derived cache** — stored outside `knowledge/`
  (alongside the FTS5 index under the gitignored `.cache/` tree), fully rebuildable from the
  source files, and never the authoritative store. If the index and the files disagree, the
  files win and the index is rebuilt (mirrors the FTS5 contract; pillar 2 "index-as-derived-cache").
  - Priority: P0
- **REQ-IDX-03:** The index MUST **auto-detect staleness and refresh before serving a query**,
  using the same content-hash freshness mechanism the FTS5 index uses, so the operator never
  has to manually rebuild after editing the vault.
  - Priority: P0
- **REQ-IDX-04:** The same **exempt-folder** rule as FTS5 MUST hold: `knowledge/sources/` and
  `knowledge/maps/` are excluded by default (per [[CONVENTIONS]] / core-definitions §1.1).
  - Priority: P1
- **REQ-IDX-05:** Building/refreshing the index MUST be invokable as a one-command operation
  (extending the existing `index` subcommand surface), not a background daemon.
  - Priority: P0

### 3.2 Semantic + Hybrid Recall

- **REQ-RECALL-01:** Recall MUST retrieve notes by **semantic similarity** between the query
  and indexed note content, returning notes that are relevant in meaning even when they share
  no query terms.
  - Priority: P0
- **REQ-RECALL-02 (charter `recall` contract):** The `recall` operation MUST return a **single
  fused, ranked list** combining semantic and lexical (FTS5) hits — semantic recall is **on by
  default**, not a separate mode the operator must opt into.
  - Priority: P0
- **REQ-RECALL-03:** Every returned hit MUST be **cited** — point back to its source note
  (path + matched note) — preserving the Provenance criterion. No synthesized answer without a
  source link.
  - Priority: P0
- **REQ-RECALL-04 (charter `RecallResult` contract):** Each hit MUST carry the established
  `RecallResult` shape — path, title, snippet, relevance score, and freshness/conflict markers —
  so output is uniform across lexical and semantic origins and consumable by downstream
  features unchanged.
  - Priority: P0
- **REQ-RECALL-05:** The existing structured filters (`--tag` / `--type` / `--status`) and the
  human-default / `--json` output modes MUST work at **parity** over fused results, exactly as
  they do for FTS5 today.
  - Priority: P1
- **REQ-RECALL-06:** Fused ranking MUST **preserve the Phase-1 recall-quality behaviors**:
  current notes surface over superseded ones (Freshness), contradictory notes are returned
  **both, flagged**, never silently merged (Conflict handling), and aged/archived notes remain
  demoted/marked (Retention). Semantic recall MUST NOT regress these.
  - Priority: P1

### 3.3 Graceful Degradation

- **REQ-DEGRADE-01:** If the embedding model or vector index is **unavailable** (model missing,
  index not yet built, load failure), recall MUST **degrade to lexical-only FTS5 results** and
  still return cited, ranked hits — recall never hard-fails on a missing model.
  - Priority: P0
- **REQ-DEGRADE-02:** When degradation occurs, the system MUST **notify the operator**
  (a transparency notice, consistent with the existing stderr transparency footer) that
  semantic recall was unavailable and results are lexical-only.
  - Priority: P1

### 3.4 Recall-Quality Evaluation (the gate)

- **REQ-EVAL-01:** The **existing** eval harness (`tools/memory.py eval` over
  `tools/recall_eval.json`) MUST be **extended** with **paraphrase/semantic queries** — queries
  whose expected notes share meaning but not wording — including failure examples, exercising
  the [[1-memory]] Recall Evaluation Criteria. A single eval gate covers both lexical and
  semantic recall.
  - Priority: P0
- **REQ-EVAL-02 (acceptance gate, satisfies REQ-MEM-05):** To ship, fused recall MUST
  **(a)** still pass the existing Phase-1 eval set with **no regression** on provenance,
  freshness, precision, or conflict handling, **and (b)** **meet or beat** the Phase-1 baseline
  on the new paraphrase/semantic query set (usefulness + precision/noise). This is the memory-eval
  gate (REQ-MEM-05, cross-ref REQ-ROAD-03).
  - Priority: P0
- **REQ-EVAL-03:** Any net-new seed notes required to exercise the semantic queries MUST be real,
  conformant notes that pass `tools/memory.py verify` and the CI SC-3 gate (mirrors the Phase-1
  seed-corpus practice).
  - Priority: P1

## 4. Non-Functional Requirements

### 4.1 Performance
- **REQ-PERF-01:** An interactive semantic recall query (embedding the query + fused search)
  MUST complete in **~1s warm** on the personal-vault scale. (Higher than the FTS5 sub-500ms
  bar because query embedding adds cost.)
  - Priority: P1
- **REQ-PERF-02:** Initial index build / embedding of the vault MAY be slower (a one-time /
  refresh-time cost) but MUST complete a full embedding build of a **low-thousands-note vault
  (the REQ-SCALE-01 scale) within a small number of minutes** on the operator's Linux host, and
  MUST NOT block lexical recall while building (degradation per REQ-DEGRADE-01 applies). The
  exact budget may be refined in the tech spec, but a bound exists.
  - Priority: P2

### 4.2 Security
- **REQ-SEC-01 (no egress):** Embedding generation for both indexing and query-time MUST run
  **entirely on-host**. No note content and no query MAY leave the host for embedding. Recall
  remains fully offline. (Strengthens the FTS5 no-egress property; honors C-1 — C-1's cloud-first
  default is about *model calls*, not the substrate.)
  - Priority: P0
- **REQ-SEC-02 (negative-memory floor):** Secret-tier material MUST **never be embedded or
  indexed**, mirroring the FTS5 secret-exclusion contract, with the same defense-in-depth
  (excluded at index time **and** filtered at query time). `meta/security-posture.md` §2.
  - Priority: P0
- **REQ-SEC-03:** The vector store MUST stay on-host (under `.cache/`, gitignored) and MUST NOT
  be committed to version control.
  - Priority: P0

### 4.3 Observability
- **REQ-OBS-01:** Recall MUST extend the existing local audit log (queries + rebuilds, query
  stored as hash only, no egress) to cover semantic recall and index/embedding rebuilds, and the
  transparency footer MUST indicate when semantic recall was used vs. degraded to lexical-only.
  - Priority: P1

### 4.4 Maintainability
- **REQ-MAINT-01:** The specific embedding model and vector-store mechanism are **volatile
  details** (C-7) and MUST be recorded as such; the feature MUST keep the *substrate* (plain-text
  files) authoritative so the embedding mechanism can be swapped or rebuilt without risking
  memory. The chosen model/store MUST be documented and pinned.
  - Priority: P1

### 4.5 Scalability
- **REQ-SCALE-01:** The design targets a **single personal vault** (hundreds–low-thousands of
  notes). No multi-user, sharding, or hosted-scale requirement.
  - Priority: P2

## 5. Constraints

- **C-LOCAL — Local-only embeddings (hard constraint).** v1 MUST generate embeddings on-host
  with no network egress. A documented, **pinned local embedding model + minimal runtime
  dependency** is acceptable (the stdlib-only constraint that applied to the bootstrap glue is
  **relaxed for this feature**, since semantic recall inherently needs a model/runtime); the
  dependency MUST be offline-installable and treated as a derived/rebuildable concern.
  *This narrows the epic charter, which permitted a hosted embedding model for OPEN-tier data
  recorded against C-1; v1 defers any hosted-embedding path entirely (see §6 Out of Scope). The
  epic manifest/EPIC.md charter prose is updated to match (local-only for v1, hosted deferred).*
- **C-FTS5-BUILD — Builds on the shipped FTS5 feature.** Reuses the existing `tools/memory.py`
  CLI surface, the `.cache/` derived-index location, the content-hash freshness mechanism, the
  `RecallResult` output shape, the secret-exclusion filter, the audit log, and the
  `recall_eval.json` eval harness rather than re-implementing them.
- **C-1 — pragmatic cloud-first frontier default.** Honored: the negative-memory floor and the
  no-egress requirement bind what data may leave the host; embeddings stay local.
- **C-7 — volatile tool choice.** The embedding model / vector store is a mid-2026 snapshot;
  future specs MUST cite current official docs, not only the original reports.

## 6. Out of Scope

- **MCP exposure of recall** — serving recall as a harness-callable tool is the next epic member
  (`mcp-vault-server`, Phase 3).
- **GraphRAG / knowledge-graph retrieval** — graph-traversal retrieval stays deferred (pillar 2).
- **Cross-encoder / neural reranking** — v1 uses bi-encoder embedding similarity fused with
  FTS5; a second-stage reranker is deferred.
- **Write / distill / capture changes** — this feature is the **read path only**; no changes to
  capture or the human-owned distill lifecycle.
- **Hosted embedding models** — explicitly excluded by C-LOCAL for v1.

## 7. Open Questions

- **OQ-1 — Embedding model + vector store choice.** The specific local model and on-host vector
  mechanism (and how vectors are stored relative to the FTS5 `.db`) are deferred to the tech
  spec, against current official docs (C-7).
- **OQ-2 — Fusion algorithm.** How lexical and semantic scores are combined into one ranked list
  (e.g. reciprocal-rank fusion vs. weighted score blend) is a tech-spec decision; the PRD only
  requires a single fused, quality-preserving ranked list (REQ-RECALL-02/06).
- **OQ-3 — Embedding granularity.** Whether notes are embedded whole or chunked is deferred to
  the tech spec.
- **OQ-4 — Semantic eval-set size.** The exact number of new paraphrase/semantic queries and
  seed notes is fixed when the eval set is authored, subject to the REQ-EVAL-02 gate.

## 8. Success Criteria

- **SC-1:** `recall` returns a single cited, ranked, fused list that surfaces meaning-relevant
  notes the FTS5-only recall misses on paraphrase queries.
- **SC-2:** The extended eval passes the REQ-EVAL-02 gate — no regression on the Phase-1 set
  **and** meet-or-beat on the new semantic set (REQ-MEM-05 satisfied).
- **SC-3:** Recall degrades gracefully to lexical-only with an operator notice when semantic is
  unavailable (REQ-DEGRADE-01/02).
- **SC-4:** No note content or query leaves the host; secret-tier is never embedded or indexed
  (REQ-SEC-01/02), verifiable on the Linux host.
- **SC-5:** Interactive semantic recall meets the ~1s warm latency target on the personal vault
  (REQ-PERF-01).
- **SC-6:** The vector index is a rebuildable derived cache; deleting it and rebuilding from the
  files loses nothing (REQ-IDX-02).
- **SC-7:** The `recall` / `RecallResult` charter contracts are satisfied and stable for
  `mcp-vault-server` to consume.
- **SC-8:** The audit log records semantic recall queries (as hash only) and index/embedding
  rebuilds with no content egress, and the transparency footer states whether semantic recall
  was used or degraded to lexical-only (REQ-OBS-01).
