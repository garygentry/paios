# Roadmap

> The phased, pillar-by-pillar plan for paios. **Bootstrap is stage 0**; every subsequent
> pillar or major capability is framed as **its own forge feature** (`forge-1-prd → …`), so
> there is always a concrete next-action path. Deferred items (the bootstrap non-goals) appear
> here as **future phases, not walled-off non-goals** — nothing is dropped, only sequenced.
>
> Each future phase carries the fixed six-field **gate block** (§ "Gate block shape"). Every
> field is a verifiable statement, not a placeholder: a phase is "done" only when all six are
> satisfied. The next forge feature is named with a scope sketch sufficient to start its
> `forge-1-prd`.

## Gate block shape

Every future phase carries this block verbatim in shape; each field is a verifiable statement:

- **Entry prerequisites** — what must be true/built before this phase can start.
- **Deliverable / runnable capability** — the concrete, runnable thing the phase ships.
- **Acceptance test** — the observable pass condition (the done-bar).
- **Security / trust review** — the `meta/security-posture.md` §3 threat-model dimensions the
  phase must address (ties REQ-SEC-02).
- **Docs update required** — which canonical doc(s) the phase must update (a pillar decision in
  `architecture/pillars/`, a glossary term, a posture note, etc.).
- **Next phase unblocked when** — the condition that clears the gate for the following phase.

---

## Stage 0 — Bootstrap (this feature) ✅

Definition + scaffold + the minimal memory glue. This stage reorganized the repo into the
substrate layout (`architecture/` · `knowledge/` · `tools/` · `meta/` · `roadmap/`), authored
the opinionated architecture definition and the memory-layer convention contract
([[CONVENTIONS]]), and shipped one stdlib-only capture/recall/verify script (`tools/memory.py`)
with a test suite — a *conventions proof*, not a pillar implementation.

**"Done" = the seven success criteria** (PRD §8): SC-1 opinionated architecture with grounded
alternatives; SC-2 hand-usable memory conventions; SC-3 a fresh agent can place a conformant
note checked by `tools/memory.py verify`; SC-4 the three-command smoke runs on the Linux host;
SC-5 this roadmap names the next forge feature (below); SC-6 history-preserving migration;
SC-7 the foundation artifacts exist in their single canonical homes.

No forward gate block is needed for the completed stage. It is the entry prerequisite for
Phase 1.

---

## Phase 1 — Local full-text recall (SQLite FTS5) ✅

**Shipped.** This was build-plan item (2) in the memory pillar
([[1-memory]] `## Build Plan`) and the SC-5 default first roadmap phase. It is now
delivered: `tools/memory.py recall` is backed by a local SQLite **FTS5** index, with
`index` (build/refresh the derived store) and `eval` (the REQ-MEM-05 recall-quality gate)
subcommands alongside it. Recall returns ranked, cited hits with freshness/conflict
markers, never indexes the exempt folders or secret-tier data, and passes the REQ-MEM-05
eval set (`tools/recall_eval.json`) at 7/7. **Phase 2 (below) is the next forge feature.**

**Scope sketch (sufficient to start `forge-1-prd`).** A documented one-command tool that indexes
the `knowledge/` vault into a **local SQLite FTS5** store and answers recall queries with
**cited** hits (path + matched note), running entirely on the Linux host with no hosted-model
egress. It **excludes the exempt folders** (`knowledge/sources/`, `knowledge/maps/`, per
[[CONVENTIONS]] / core-definitions §1.1) and **respects the negative-memory floor** (secret-tier
data is never indexed — `meta/security-posture.md` §2). It ships with the REQ-MEM-05
recall-quality eval set (a small set of queries with expected results **and** failure examples)
exercising the [[1-memory]] Recall Evaluation Criteria. It is the smallest credible step beyond
the bootstrap glue's substring scan (`tools/memory.py recall`) and delivers the soonest leverage
on the already-hand-captured vault.

- **Entry prerequisites:** bootstrap conventions stable (SC-1/SC-2/SC-3 met); a hand-captured
  vault with notes to index; the REQ-MEM-05 recall evaluation criteria authored in
  `architecture/pillars/1-memory.md`.
- **Deliverable / runnable capability:** a documented one-command tool that indexes `knowledge/`
  into a local SQLite FTS5 store and answers recall queries with cited results.
- **Acceptance test:** on a defined test set, the command returns the expected notes with
  citations (path + note), avoids the exempt folders (`sources/`, `maps/`), and passes the
  REQ-MEM-05 recall-quality eval (usefulness + precision/noise + provenance, with failure
  examples).
- **Security / trust review:** index reads local files only; no hosted-model egress; respects the
  negative-memory floor (secret-tier data is never indexed) — `meta/security-posture.md` §2.
- **Docs update required:** `architecture/pillars/1-memory.md` `## Build Plan` marks item (2)
  done; `meta/glossary.md` gains/links an "FTS5 recall" note if needed.
- **Next phase unblocked when:** cited local recall passes its eval set, clearing the REQ-MEM-05
  gate that blocks semantic/vector recall (build-plan item 3).

---

## Phase 2 — Semantic / vector recall (eval-gated)

**The next forge feature (SC-5).** Build-plan item (3) in [[1-memory]]: an embedded vector store over the vault (local embedding
model optional), adding semantic recall on top of the text index. **Gated behind Phase 1** — no
semantic recall is built until cited text recall ships and passes the REQ-MEM-05 eval set, so the
new machinery is measured against a proven baseline rather than optimizing storage before "good
recall" is defined.

- **Entry prerequisites:** Phase 1 shipped and passing its REQ-MEM-05 eval set; an agreed eval
  baseline (text-recall scores) to beat.
- **Deliverable / runnable capability:** a documented command that builds a local vector index
  over the vault and answers recall queries semantically, returning cited hits, fused with or
  fronting the FTS5 results.
- **Acceptance test:** on the same REQ-MEM-05 eval set (extended with paraphrase/semantic
  queries text recall misses), semantic recall **meets or beats** the Phase 1 baseline on
  usefulness and precision/noise without regressing provenance, freshness, or conflict handling.
- **Security / trust review:** embedding generation runs local (or, if a hosted embedding model
  is used, only OPEN-tier data is sent and the choice is recorded against C-1); secret-tier data
  is never embedded or indexed; the vector store stays on-host — `meta/security-posture.md` §2.
- **Docs update required:** `architecture/pillars/1-memory.md` `## Build Plan` marks item (3)
  done and records the chosen embedding model/vector store as a volatile detail (C-7);
  `architecture/pillars/2-storage-retrieval.md` updated if the retrieval decision shifts;
  `meta/glossary.md` links the embedding/vector terms.
- **Next phase unblocked when:** semantic recall passes its eval gate, so recall is good enough
  to expose as a callable tool.

---

## Phase 3 — MCP exposure of the vault

Build-plan item (4) in [[1-memory]]: expose recall over **MCP** so harnesses (Claude Code and
others) can call it as a tool, rather than only a human running the CLI.

- **Entry prerequisites:** Phase 1 (and ideally Phase 2) recall shipped and eval-passing; the
  MCP threat surface reviewed (`meta/security-posture.md` §3 items 2, 5).
- **Deliverable / runnable capability:** a local MCP server exposing a recall tool over the
  vault, returning cited results, runnable from a harness.
- **Acceptance test:** a harness can call the recall tool and receive the same cited results the
  CLI returns; the server refuses to index/serve exempt folders and secret-tier data; tool
  descriptors are pinned/reviewed (no silent descriptor change).
- **Security / trust review:** tool-poisoning / changed-descriptor risk (item 2), local
  MCP/command-execution + filesystem-scope trust (item 5), and the negative-memory floor — the
  server MUST honor the exempt-folder rule and never serve secret-tier data over MCP
  (`meta/integration.md` §1, `meta/security-posture.md` §2).
- **Docs update required:** `architecture/pillars/3-orchestration.md` (the harness/MCP seam);
  `meta/integration.md` (the `~/.claude` / MCP boundary); `meta/glossary.md` MCP entry.
- **Next phase unblocked when:** recall is callable as a trusted tool, so model routing has a
  memory tool to route against.

---

## Phase 4 — Model routing

Implement the Model Routing pillar ([[4-model-routing]]): a router that picks which model handles
a task by the policy dimensions named in the pillar decision (sensitivity, task complexity,
latency/cost, locality), honoring the cloud-first frontier default (C-1).

- **Entry prerequisites:** the routing policy dimensions in `architecture/pillars/4-model-routing.md`
  are stable; the sensitivity posture (`meta/security-posture.md`) is the binding input for the
  sensitivity dimension.
- **Deliverable / runnable capability:** a documented routing layer that, given a task + its
  sensitivity tier, selects a model per policy and records the choice.
- **Acceptance test:** for a defined set of (task, sensitivity) inputs the router selects the
  expected model; secret-tier tasks are never routed to a hosted model; the decision is auditable.
- **Security / trust review:** secret-handling/redaction (item 4) and the sensitivity-to-egress
  binding — the router is the enforcement point for the negative-memory floor on *model calls*;
  approval boundaries for any hosted egress (item 6).
- **Docs update required:** `architecture/pillars/4-model-routing.md` (concrete routing table);
  `meta/security-posture.md` if enforcement of tiers begins here; `meta/observability.md` if
  routing decisions become audited events.
- **Next phase unblocked when:** routing is policy-driven and sensitivity-safe, so the
  deployment/interface layer can drive real model-backed work.

---

## Phase 5 — Deployment & interface

Implement the Deployment & Interface pillar ([[5-deployment-interface]]): the operator UX across
the Linux host / Windows desktop / phone (C-2), satisfying the REQ-UX-01 Given/When/Then
operator criteria.

- **Entry prerequisites:** the pillars that supply capability (memory recall, routing) are
  shipped; the operator UX criteria in `architecture/pillars/5-deployment-interface.md` are stable.
- **Deliverable / runnable capability:** a documented deployment + operator interface meeting the
  pillar's Given/When/Then criteria, reachable from the supported surfaces.
- **Acceptance test:** the Given/When/Then operator scenarios pass on the Linux host with the
  documented reach to Windows desktop / phone (read/UX where specified).
- **Security / trust review:** approval boundaries at the interface (item 6); confused-deputy /
  token-misuse for any remote reach (item 3); secret handling across surfaces (item 4).
- **Docs update required:** `architecture/pillars/5-deployment-interface.md`;
  `meta/integration.md` (multi-surface reach); `meta/observability.md` (operator-action audit).
- **Next phase unblocked when:** the operator can drive the system across surfaces within the
  approval boundaries.

---

## Deferred-item phases (PRD §6 — recorded, not walled off)

These bootstrap non-goals are **future phases, not dead ends** (REQ-ROAD-02). Each is sketched
here and gets its full six-field gate block when it is promoted to an active phase and its
`forge-1-prd` starts.

### Phase D1 — Frontmatter linter hardening

Build-plan item (1): strengthen `tools/memory.py verify` beyond the bootstrap glue (richer
checks, batch linting across the vault) so conformance is enforced as the vault grows. Small and
near-term; may land alongside Phase 1.

- **Entry prerequisites:** bootstrap `verify` shipped; a vault large enough that batch linting
  earns its keep.
- **Deliverable / runnable capability:** a documented batch-lint command that verifies the whole
  vault and reports all violations.
- **Acceptance test:** running it over a vault with known-bad notes enumerates every violation by
  stable `ViolationCode` and exits non-zero; a clean vault exits zero.
- **Security / trust review:** local-only file reads; no egress; respects exempt folders.
- **Docs update required:** `architecture/pillars/1-memory.md` `## Build Plan` item (1);
  `knowledge/CONVENTIONS.md` if new checks add rules.
- **Next phase unblocked when:** vault-wide conformance is enforceable.

### Phase D2 — `~/.claude` source-of-truth migration

The future source-of-truth path documented (only) in `meta/integration.md` §2 — the repo could
later become the source of truth for `~/.claude` config. A migration phase must specify **sync
direction + conflict handling** (`meta/integration.md` §3) before any config moves.

- **Entry prerequisites:** a stable convention/ownership model; a decided sync direction +
  conflict-handling policy.
- **Deliverable / runnable capability:** a documented, reversible sync between repo conventions
  and `~/.claude` config.
- **Acceptance test:** a round-trip sync preserves both sides with conflicts surfaced (never
  silently merged); precedence rules (`meta/integration.md` §3) hold.
- **Security / trust review:** approval boundaries for config writes (item 6); no secret-tier
  leakage into version control.
- **Docs update required:** `meta/integration.md` §2/§3.
- **Next phase unblocked when:** the repo can safely own global config.

### Phase D3 — Posture enforcement

Turn the documented-only security/observability posture into enforcement: a `sensitivity:`
frontmatter field, taint-aware memory / semantic firewall, microVM isolation, and
human-in-the-loop gates — the mitigations `meta/security-posture.md` flags as roadmap, not
bootstrap.

- **Entry prerequisites:** the sensitivity tiers and threat model are stable; routing (Phase 4)
  provides an egress enforcement point.
- **Deliverable / runnable capability:** enforced sensitivity tiers (a `sensitivity:` field the
  glue/router reads) plus at least one mitigation from the threat model.
- **Acceptance test:** secret-tier notes are blocked from capture-to-vault and from hosted egress
  by tooling, not just by documentation; the seven threat categories each have a tested control.
- **Security / trust review:** the full `meta/security-posture.md` §3 threat model becomes
  enforced, not just documented.
- **Docs update required:** `meta/security-posture.md` (enforcement now exists);
  `knowledge/CONVENTIONS.md` (`sensitivity:` field); `meta/observability.md` (audit enforcement).
- **Next phase unblocked when:** posture is enforced, not only documented.

### Phase D4 — Multi-machine / phone reach & infrastructure

Multi-machine sync, phone reach beyond read/UX, and any infrastructure provisioning — the
portability and hosting non-goals (C-2). Sequenced after the deployment/interface pillar
(Phase 5) establishes the operator surfaces.

- **Entry prerequisites:** Phase 5 deployment/interface shipped; a decided sync/hosting model.
- **Deliverable / runnable capability:** documented multi-surface reach (sync + interaction)
  across host, desktop, and phone.
- **Acceptance test:** the operator can capture/recall/act from each supported surface with state
  consistent across them.
- **Security / trust review:** remote-integration confused-deputy/token misuse (item 3); secret
  handling across surfaces (item 4); approval boundaries (item 6).
- **Docs update required:** `architecture/pillars/5-deployment-interface.md`;
  `meta/integration.md`.
- **Next phase unblocked when:** the system is reachable and consistent across the C-2 surfaces.

---

> **On sequencing.** Phases 1–5 build the pillars in dependency order (memory recall → routing →
> deployment); the D-phases fold the deferred non-goals back in where they fit. Each phase is its
> own forge feature: it does not start until its entry prerequisites hold, and it is not "done"
> until all six gate fields are satisfied. The fixed gate block keeps this roadmap **executable,
> not aspirational** (REQ-ROAD-03).
