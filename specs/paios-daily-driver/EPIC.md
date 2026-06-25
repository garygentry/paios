# paios-daily-driver — Epic

## Overall Goal

Take paios from a working memory-recall CLI to a genuinely usable Personal AI OS — a
system the operator drives day to day, not just a conventions proof with a hand-run
script. Bootstrap (Stage 0) and Phase 1 (FTS5 local cited recall) are already shipped;
this epic builds the next four roadmap pillars in dependency order so that memory
becomes *good* (semantic recall), *callable by the harness* (MCP exposure), *safe to act
on* (sensitivity-aware model routing), and *reachable* (a deployment + operator interface
across the Linux host, Windows desktop, and phone). The through-line: recall the agent
can actually call, routing that never leaks secret-tier data to a hosted model, and an
operator surface that drives real model-backed work within explicit approval boundaries.

## Decomposition Rationale

The split mirrors roadmap Phases 2→5 one-to-one (`roadmap/roadmap.md`), each phase a
single pipeline-sized forge feature carried end-to-end through `forge-1-prd → forge-5-loop`:

- **Ordering** follows the roadmap's pillar dependency chain: memory recall must be good
  before it is worth exposing; it must be exposed as a tool before routing has a memory
  tool to route against; routing must be the egress-enforcement point before the operator
  interface drives real model-backed work across surfaces.
- **Right-sizing:** `deployment-interface` is the heaviest member and was considered for a
  split into deployment-runtime + operator-interface, but it is kept as one pillar-sized
  feature to match the roadmap's single Deployment & Interface pillar; it can be
  re-decomposed at its `forge-1-prd` if it proves too large.
- **MCP scope** is deliberately recall-only in v1 (no write/capture tool), matching the
  Phase 3 gate block and keeping the write-path security surface out of this epic.
- Bootstrap and `fts5-recall` are completed **prerequisites**, not members — `semantic-recall`
  consumes the already-shipped FTS5 index externally, so it carries no in-epic `dependsOn`.

## Features

### semantic-recall

Add semantic/vector recall over the knowledge vault on top of the shipped FTS5 text index
(roadmap Phase 2 / memory-pillar build-plan item 3). It builds a local embedding index over
the vault (local embedding model preferred; a hosted embedding model may be used only for
OPEN-tier data, with the choice recorded against C-1) and answers recall queries
semantically, fused with or fronting the FTS5 results and returning cited hits. It must meet
or beat the Phase-1 REQ-MEM-05 eval baseline — extended with paraphrase/semantic queries that
text recall misses — on usefulness and precision/noise, without regressing provenance,
freshness, or conflict handling. Secret-tier data is never embedded or indexed, and the
vector store stays on-host (`meta/security-posture.md` §2). This is a charter only;
`forge-1-prd` captures the detailed requirements.

**Depends on:** nothing

#### Contracts
**Exposes:**
- `recall` (function) — Semantic + lexical recall returning cited, ranked hits (path + matched note) with freshness/conflict markers; fuses local vector results with the FTS5 index.
- `RecallResult` (type) — Cited recall-hit shape (path, title, snippet, score, freshness/conflict markers) consumed by downstream tool exposure.

**Consumes:**
- Nothing consumed.

### mcp-vault-server

A local MCP server that exposes the vault's recall capability as a harness-callable tool
returning cited results (roadmap Phase 3 / memory-pillar build-plan item 4), runnable from
Claude Code and other harnesses. It is recall-only in v1 (no write/capture tool). The server
honors the exempt-folder rule and never serves secret-tier data over MCP; tool descriptors
are pinned/reviewed so there is no silent descriptor change (tool-poisoning mitigation,
`meta/security-posture.md` §3 items 2 and 5). This is a charter only; `forge-1-prd` captures
the detailed requirements.

**Depends on:** semantic-recall

#### Contracts
**Exposes:**
- `recall-tool` (endpoint) — MCP tool surfacing semantic + lexical recall to harnesses, returning the same cited hits the CLI returns; pinned/reviewed descriptor.

**Consumes:**
- `recall` from `semantic-recall` — The recall function and RecallResult shape the MCP tool wraps and serves over the protocol.

### model-routing

A sensitivity-aware model router that, given a task and its sensitivity tier, selects which
model handles it per the policy dimensions in `architecture/pillars/4-model-routing.md`
(sensitivity, task complexity, latency/cost, locality), honoring the cloud-first frontier
default (C-1). It is the enforcement point for the negative-memory floor on model calls —
secret-tier tasks are never routed to a hosted model — and records each routing choice
auditably (`meta/security-posture.md` §3 items 4 and 6). This is a charter only;
`forge-1-prd` captures the detailed requirements.

**Depends on:** mcp-vault-server

#### Contracts
**Exposes:**
- `route` (function) — Selects a model for a (task, sensitivity-tier) input per policy and records the auditable decision; enforces secret-tier no-egress.
- `RoutingDecision` (type) — Audited routing record (task, sensitivity tier, chosen model, rationale) for observability.

**Consumes:**
- `recall-tool` from `mcp-vault-server` — Memory recall tool the router can route model-backed work against (roadmap: routing has a memory tool to route against).

### deployment-interface

The operator UX and deployment across the Linux host, Windows desktop, and phone (C-2),
satisfying the REQ-UX-01 Given/When/Then operator criteria in
`architecture/pillars/5-deployment-interface.md`. It is reachable from the supported surfaces
and drives real model-backed work through the router with memory recall, within the interface
approval boundaries (`meta/security-posture.md` §3 items 3, 4, and 6). This is a charter only;
`forge-1-prd` captures the detailed requirements.

**Depends on:** model-routing, mcp-vault-server

#### Contracts
**Exposes:**
- `operator-interface` (module) — Deployment + operator interface meeting pillar-5 Given/When/Then, reachable across host/desktop/phone within approval boundaries.

**Consumes:**
- `route` from `model-routing` — Routes operator-driven tasks to the appropriate model, sensitivity-safe.
- `recall-tool` from `mcp-vault-server` — Surfaces memory recall to the operator through the interface.
