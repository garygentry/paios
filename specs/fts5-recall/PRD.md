# fts5-recall — Product Requirements Document

> Feature: `fts5-recall` · Forge pipeline stage 1 · Status: v1
> Roadmap home: **Phase 1 — Local full-text recall** (`roadmap/roadmap.md`); build-plan item (2)
> in `architecture/pillars/1-memory.md`. This is the SC-5 designated next feature after `bootstrap`.

## 1. Problem Statement

The `bootstrap` feature established the `knowledge/` vault, its convention contract, and a
minimal `tools/memory.py` glue whose `recall` is a **deterministic case-insensitive substring
scan**. That scan is enough to prove the conventions but is not real recall: it cannot rank by
relevance, cannot tell a current note from a superseded one, cannot surface contradictions, and
gives no cited, trustworthy answer beyond "this word appears here."

As the vault grows, the operator needs to **find the right notes, with citations, fast** — and
to trust that recall reflects what is *current and true*, not just what contains a keyword. The
memory pillar's **Recall Evaluation Criteria** (`architecture/pillars/1-memory.md`) already
define what "good recall" means (usefulness, precision/noise, provenance, freshness, conflict
handling, retention/decay, negative memory); nothing yet meets that bar.

**fts5-recall solves the first credible recall step.** It indexes the vault into a **local,
no-egress, dependency-free full-text store** and answers queries with **ranked, cited hits**,
while actively respecting freshness, conflicts, retention, and the negative-memory floor. It
ships with the **REQ-MEM-05 recall-quality eval set** (queries with expected results *and*
failure examples) and a **seed corpus** of real notes so the eval runs against genuine content.
It is the smallest step beyond the substring scan and the **gate** that unblocks semantic/vector
recall (Phase 2).

**Why now.** `bootstrap` is complete and the convention contract is stable (SC-1/SC-2/SC-3 met).
Real recall is the soonest high-leverage capability on the already-curated vault, and the
roadmap names it the next phase.

## 2. User Stories

**Primary actor — Gary (operator, sole user):**
- As the operator, I want to query my vault and get the **most relevant** notes first, with a
  path and a matched snippet, so I can find and cite the right note in seconds instead of
  scanning substring hits.
- As the operator, I want recall to **prefer current notes over superseded ones** and tell me
  when a hit is stale, so I don't act on out-of-date memory.
- As the operator, when two notes **contradict**, I want recall to return both and flag the
  disagreement, so a real conflict is never silently blended into a confident wrong answer.
- As the operator, I want recall to **never surface secret-tier material**, so the
  negative-memory floor holds in practice, not just on paper.
- As the operator, I want recall to **stay current automatically** — detect when the vault
  changed and refresh the index — so I never query stale results by forgetting to reindex.
- As the operator, I want to **narrow results by note metadata** (tag, type, status) on top of
  full-text search, so I can scope a query the way the conventions already let me think.

**Secondary actor — a script or agent (machine consumer):**
- As an automated caller, I want an **opt-in machine-readable output** of recall hits, so a
  script (and, later, an MCP tool) can consume cited results without scraping human text.

**Operator-as-evaluator:**
- As the builder, I want a **named eval set with expected and failure examples** that exercises
  the seven recall-quality criteria, so "good recall" is measured, not assumed — and so the
  Phase 2 gate has an objective bar to beat.

## 3. Functional Requirements

### 3.1 Indexing

- **REQ-IDX-01:** The system MUST build a searchable index over the `knowledge/` vault's note
  content and metadata (frontmatter fields + body + H1 title).
  - Priority: P0
- **REQ-IDX-02:** The index MUST be a **derived artifact** — fully rebuildable from the vault,
  never a second source of truth — and MUST NOT be required in version control (the vault stays
  the authority; the index is disposable).
  - Priority: P0
- **REQ-IDX-03:** The system MUST detect when the vault has changed since the last index build
  and refresh automatically (rebuild or update) before answering a query, so the operator never
  queries a stale index by forgetting to reindex.
  - Priority: P0
  - Notes: detection signal (mtime/content-hash) and full-vs-incremental rebuild are tech-spec
    decisions; the requirement is "queries never silently run against a stale index."
- **REQ-IDX-04:** The operator MUST be able to choose whether the **exempt folders**
  (`knowledge/sources/`, `knowledge/maps/`) are included in or excluded from the index; the
  feature MUST support both, with a single documented default.
  - Priority: P0
  - Notes: divergence from the roadmap's "exclude exempt folders" line is intentional and
    recorded here (Open Question OQ-1). Provenance (the deep-research reports in `sources/`) is
    valuable to recall; the operator decides per use.
- **REQ-IDX-05:** Material at the **secret tier (negative-memory floor)** MUST NEVER be indexed
  or recalled, regardless of folder or configuration.
  - Priority: P0
  - Notes: outcome requirement; the enforcement mechanism (e.g. honoring a `sensitivity:` field,
    a denylist, or content heuristics) is deferred to forge-2-tech (OQ-2). No `sensitivity:`
    field exists in the convention yet.
  - Defended scenario: by posture the vault SHOULD contain **no** secret-tier material at all
    (`meta/security-posture.md` §2 — secret data never enters the vault). REQ-IDX-05 is therefore
    a **defense-in-depth backstop** for content that is mis-captured or later marked secret, not
    the primary control. Its negative-memory eval case (SC-3) is constructed by **deliberately
    planting** a secret-shaped note (e.g. a fake credential under a sensitivity marker) in an
    indexable folder and asserting it is excluded from both the index and recall output.

### 3.2 Query & Results

- **REQ-RECALL-01:** The system MUST answer a full-text query over indexed notes and return hits
  ordered by **relevance** (most relevant first).
  - Priority: P0
- **REQ-RECALL-02:** Each hit MUST be a **cited result**: the note's repo-relative path, its H1
  title, and a **matched snippet** showing why it matched.
  - Priority: P0
- **REQ-RECALL-03:** Full-text query MUST be combinable with **structured metadata filters** at
  least at parity with today's recall: by `tag`, by `type`, and by `status`.
  - Priority: P1
  - Notes: the parity **baseline is the existing `tools/memory.py recall` flags `--tag`/`--type`/
    `--status`**. If fts5-recall supersedes that recall surface (see C-4/OQ-4), dropping any of
    these flags would be a user-visible **regression**; resolve the priority-vs-regression
    tension when OQ-4 settles the recall surface.
- **REQ-RECALL-04:** The system MUST produce **human-readable** cited output by default and MUST
  offer an **opt-in machine-readable** output mode (e.g. structured/JSON) carrying the same hits
  for scripts/agents.
  - Priority: P1
- **REQ-RECALL-05:** A query with **no matches** MUST be a normal, non-error outcome that clearly
  reports "no results" (recall "ran"); empty/whitespace queries and malformed input MUST be
  handled gracefully without crashing.
  - Priority: P0

### 3.3 Recall Quality (active behaviors)

These make recall reflect what is *current and true*, not just keyword-present. They map to the
memory pillar's Recall Evaluation Criteria and MUST be actively performed, not only measured.

- **REQ-QUAL-01 (freshness):** Recall MUST **surface staleness** — prefer current notes over
  superseded ones and make stale hits detectable (e.g. via `status`/`created`), so a
  `status/archived` note never outranks the `status/stable` note that superseded it without a
  visible marker.
  - Priority: P1
- **REQ-QUAL-02 (conflict handling):** When results include **contradictory** notes on the same
  question, recall MUST return **both, flagged** as a disagreement, rather than silently choosing
  or blending one.
  - Priority: P1
  - Notes: the hardest active behavior (requires conflict detection). If the eval shows it cannot
    be met within v1, it is the first candidate to drop to a fast-follow — see OQ-3.
- **REQ-QUAL-03 (retention/decay):** Recall MUST make explicit what is kept vs. allowed to age
  out of active recall — demoting or excluding aged-out working-tier notes (and demoting
  archived notes) per the retention rule, so unbounded stale `status/seed` captures don't keep
  ranking as if durable.
  - Priority: P1

### 3.4 Evaluation & Seed Corpus

- **REQ-EVAL-01:** The feature MUST ship a **named recall-quality eval set** (the REQ-MEM-05
  pattern): a small set of queries, each with **expected results** AND **failure examples**,
  exercising **all seven** Recall Evaluation Criteria (usefulness, precision/noise, provenance,
  freshness, conflict handling, retention/decay, negative memory).
  - Priority: P0
- **REQ-EVAL-02:** The feature MUST provide a **repeatable way to run** the eval set against the
  recall tool and report pass/fail per criterion, so the Phase 2 gate has an objective bar.
  - Priority: P0
  - Notes: a criterion **passes iff** every `expected` case returns its expected note(s)/ordering
    AND every `failure example` case is correctly avoided/flagged. The harness reports
    per-criterion pass/fail on that basis — keeping the bar an existence/structure check (defined
    by the eval cases themselves) rather than a subjective score, including for the active/fuzzy
    criteria (freshness ordering, conflict-both-flagged, retention demotion).
- **REQ-EVAL-03:** The feature MUST include a **seed corpus of real notes** in indexable
  lifecycle folders, captured from genuine content (e.g. distilled from the deep-research
  reports), so the eval set runs against real material rather than only fixtures.
  - Priority: P0
  - Notes: the seed corpus MUST conform to the convention contract (pass `memory.py verify`) and
    MUST include at least one staleness pair and one conflict pair so REQ-QUAL-01/02 are testable.

## 4. Non-Functional Requirements

### 4.1 Performance

- **REQ-PERF-01:** For a **personal-scale vault (up to a few thousand notes)**, a recall query —
  including the staleness check of REQ-IDX-03 — MUST feel **interactive** (sub-second; target
  < 500 ms on the operator's Linux host).
  - Priority: P0
- **REQ-PERF-02:** A **full index rebuild** of a personal-scale vault MUST complete within a few
  seconds; staleness refresh on an unchanged vault MUST add no perceptible latency.
  - Priority: P1

### 4.2 Security

- **REQ-SEC-01 (no egress):** Indexing and recall MUST run **entirely on the local host** with
  **no hosted-model or network egress** of vault content.
  - Priority: P0
- **REQ-SEC-02 (negative-memory floor):** Secret-tier material MUST never be indexed, stored in
  the index, or returned by recall (reinforces REQ-IDX-05 across the index artifact and output).
  - Priority: P0
- **REQ-SEC-03 (minimum threat model + approval boundaries):** The downstream spec MUST carry a
  minimum threat model and declare approval boundaries (per `meta/spec-addendum.md` addition 1,
  `meta/security-posture.md` §3, `meta/integration.md`). For this feature: recall is **read-only**
  over the vault; the only writes are to the **derived index** and the **local audit log**, both
  outside `knowledge/`, and MAY run autonomously (no human approval gate) — but MUST never modify,
  move, or delete vault notes.
  - Priority: P0

### 4.3 Observability

- **REQ-OBS-01:** The feature MUST keep a **basic local audit log** of recall queries and index
  rebuilds (timestamps, operation, result counts) — local-only, **no content egress** — as a
  first concrete step toward the `meta/observability.md` posture.
  - Priority: P1
  - Notes: log location/rotation/format are tech-spec details. What is logged MUST avoid recording
    secret-tier content **and MUST treat the query text itself as potentially sensitive** — a
    recall query can contain sensitive terms, so query text is logged only in a form consistent
    with the negative-memory posture (verbatim, hashed, or omitted is a tech-spec decision). The
    log MUST also have a **bounded growth/retention story** (a bound must exist; the exact
    rotation/retention mechanism is deferred to forge-2-tech), consistent with the retention/decay
    philosophy of REQ-QUAL-03.
- **REQ-OBS-02:** Recall MUST give the operator **operational transparency**: an indication of
  index **freshness** (when it was last built / whether it just refreshed) and what was indexed
  vs. skipped (e.g. exempt/secret exclusions).
  - Priority: P1

### 4.4 Maintainability

- **REQ-MAINT-01 (stable vs volatile):** The spec MUST mark decisions as **stable principle** vs
  **volatile implementation detail** (per `meta/spec-addendum.md` addition 3). The recall
  *engine* (SQLite FTS5) is a **volatile implementation detail**; the stable principles are
  "local, no-egress, dependency-free, ranked, cited recall" and "the index is a derived
  artifact." Provider/engine-specific claims MUST cite current official docs (C-7), not only the
  mid-2026 research reports.
  - Priority: P0

### 4.5 Scalability

- **REQ-SCALE-01:** The design MUST remain correct (if not maximally fast) as the vault grows
  beyond the personal-scale target, degrading gracefully rather than failing; large-vault
  optimization is explicitly a later concern.
  - Priority: P2

## 5. Constraints

- **C-1 (local, dependency-free):** Recall MUST use only the **Python standard library** — no
  third-party runtime dependency. A local embedded full-text index is required; SQLite/FTS5 (in
  the stdlib `sqlite3` module) is the expected mechanism, recorded as volatile (REQ-MAINT-01).
  This is a hard constraint, not a preference (preserves the `bootstrap` no-setup property).
- **C-2 (no egress):** No hosted-model calls or network egress of vault content — local-only
  (mirrors `meta/security-posture.md` and C-1's "egress is about model calls, not the substrate").
- **C-3 (convention compatibility):** Must operate over the existing `knowledge/` convention
  contract (note schema, lifecycle folders, exempt folders, status tags) defined in
  `knowledge/CONVENTIONS.md` and `specs/bootstrap/00-core-definitions.md`. It MUST NOT require
  changing the note schema, except possibly introducing a `sensitivity:` field if chosen for
  REQ-IDX-05 (an additive, optional field — see OQ-2).
- **C-4 (integrates with `tools/memory.py`):** The recall capability extends/relates to the
  existing `memory.py` recall surface. Whether it replaces `recall`'s engine, adds a new
  subcommand, or layers behind it is a **tech-spec decision** (deferred by interview).
- **C-5 (single-user, local):** Single-user, single-host. No multi-user, sync, or hosted variant.
- **C-6 (roadmap gate block — REQ-ROAD-01):** The downstream spec MUST carry the six-field
  roadmap entry/exit gate block (per `meta/spec-addendum.md` addition 4). For reference, the
  Phase 1 block from `roadmap/roadmap.md`:
  - *Entry prerequisites:* bootstrap conventions stable (SC-1/SC-2/SC-3 met); a hand-captured
    vault with notes to index; the REQ-MEM-05 recall evaluation criteria authored in
    `architecture/pillars/1-memory.md`.
  - *Deliverable:* a documented one-command tool that indexes `knowledge/` into a local SQLite
    FTS5 store and answers recall queries with cited results.
  - *Acceptance test:* on a defined test set, returns the expected notes with citations, avoids
    the exempt folders (subject to REQ-IDX-04 configurability), and passes the REQ-MEM-05 eval.
  - *Security / trust review:* index reads local files only; no hosted-model egress; respects the
    negative-memory floor (`meta/security-posture.md` §2).
  - *Docs update required:* `architecture/pillars/1-memory.md` `## Build Plan` marks item (2)
    done; `meta/glossary.md` gains/links an "FTS5 recall" entry if needed.
  - *Next phase unblocked when:* cited local recall passes its eval set, clearing the REQ-MEM-05
    gate that blocks semantic/vector recall (build-plan item 3).
- **C-7 (currency of cited docs):** Engine/provider-specific claims (e.g. SQLite/FTS5 behavior,
  flags, limits) MUST cite **current official documentation**, not only the mid-2026 deep-research
  reports. The reports are a starting point; the authoritative source is the live upstream docs.

## 6. Out of Scope

- **Semantic / vector / embeddings recall** — that is roadmap **Phase 2**, gated *behind* this
  feature's eval set. fts5-recall is full-text only.
- **MCP / tool exposure of recall to harnesses** — roadmap **Phase 3**.
- **Write / edit / move / distill operations on notes** and any lifecycle transitions — recall is
  **read-only** over the vault.
- **Multi-user, remote sync, and any hosted-service variant** — single-user, local-only.
- **Enforced sensitivity tiers / posture enforcement beyond the negative-memory exclusion** —
  full posture enforcement (taint-aware memory, microVM isolation, etc.) is a later roadmap phase;
  this feature only guarantees secret-tier material is not indexed/recalled.

## 7. Open Questions

- **OQ-1 (exempt-folder default):** Given REQ-IDX-04 makes exempt-folder inclusion configurable,
  what is the **default** — include `sources/`/`maps/` (richer recall, diverges from the roadmap
  line) or exclude them (matches the roadmap)? Resolve in forge-2-tech; also reconcile with the
  fact that today's `memory.py recall` walks `sources/`/`maps/`.
- **OQ-2 (secret-tier mechanism):** How is "secret-tier" identified for REQ-IDX-05 when no
  `sensitivity:` field exists? Options: introduce an optional `sensitivity:` frontmatter field, a
  path/denylist convention, or content heuristics. Tech-spec decision; coordinate with
  `meta/security-posture.md`.
- **OQ-3 (conflict-flagging feasibility):** REQ-QUAL-02 (return-both-flagged on contradiction) is
  the most complex behavior. Confirm in tech spec whether reliable conflict *detection* is
  achievable in v1 or whether it drops to a fast-follow with the eval measuring it meanwhile.
- **OQ-4 (recall surface):** Replace `memory.py recall`'s engine, add a new subcommand, or layer
  behind it (C-4)? Tech-spec decision.

## 8. Success Criteria

- **SC-1 (cited, ranked recall):** For a defined query set over the seed corpus, recall returns
  the **expected notes**, ordered by relevance, each with a path + title + matched snippet
  (REQ-RECALL-01/02).
- **SC-2 (eval passes):** The **REQ-MEM-05 eval set** runs via a repeatable harness and **passes**
  across all seven criteria (usefulness, precision/noise, provenance, freshness, conflict
  handling, retention/decay, negative memory), with expected *and* failure examples exercised
  (REQ-EVAL-01/02). This is the Phase-2 gate.
- **SC-3 (negative-memory holds):** No secret-tier material appears in the index or any recall
  output, demonstrated by a negative-memory eval case (REQ-IDX-05, REQ-SEC-02).
- **SC-4 (exempt-folder control):** Recall demonstrably includes or excludes `sources/`/`maps/`
  per the operator's choice, with the documented default behavior (REQ-IDX-04).
- **SC-5a (freshness surfaced):** On the staleness pair in the seed corpus, recall surfaces the
  current-over-stale ordering with a staleness marker (REQ-QUAL-01). Unconditional v1 criterion.
- **SC-5b (conflict surfaced):** On the conflict pair in the seed corpus, recall returns both
  conflicting notes flagged as a disagreement (REQ-QUAL-02). **Applies if OQ-3 resolves to keep
  conflict-flagging in v1.** If conflict-flagging drops to a fast-follow (per REQ-QUAL-02 Notes),
  SC-5b is deferred with it and the eval set still *measures* conflict handling (informational),
  so the gate stays satisfiable under either OQ-3 outcome.
- **SC-6 (interactive & local):** A query over a personal-scale vault returns in under ~500 ms
  including the staleness check, with no network egress observed (REQ-PERF-01, REQ-SEC-01).
- **SC-7 (auto-fresh):** After a note is added/changed, the next query reflects it without a
  manual reindex step (REQ-IDX-03).
- **SC-8 (no-setup, dependency-free):** The tool runs with stdlib Python only — no install, no
  third-party packages, no network — on a clean checkout (C-1).
