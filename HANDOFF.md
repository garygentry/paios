# Handoff — M6.1 COMPLETE (shared entity schema); M6.2 next

**Last updated:** 2026-08-21

## Current state

**Milestone 6 (shared knowledge and bounded coordination) is IN PROGRESS on
`codex/foundation`.** Its first task, **M6.1 (shared entity schema), is done.**
Milestones 0–5 remain complete (the M5 gate is MET — two integrated offline
scenarios: `tests/mobile-to-desktop-scenario.test.ts` and
`tests/failure-recovery.test.ts`). **M6.1 is NOT a milestone gate**, so AGENTS.md
rule 13 does **not** apply — continue in this session/branch on **M6.2 (explicit
publication)**. The paste-ready M6.2 prompt is at the bottom of this file.

## What M6.1 built

**Key decision — a new package `@paios/shared-entities` (rule 9 justified).** The
shared knowledge plane is a *cross-node, provenance-carrying, redaction-bounded*
inventory that is **knowledge-service-owned** and **authoritative-with-provenance**
— a datum no existing package models. `@paios/node-registry` is a control-plane
routing directory (endpoints, health, capabilities, credential lifecycle) keyed to
one node kind; `@paios/session-directory` maps sessions → owning node. Neither
models a shared, publishable, multi-kind entity catalog with provenance. Following
the M3/M4 pure-package precedent, M6.1 is its own pure package (`zod` only — no
dsh, no protocol, no `@paios/identity`).

**Key decision — the shared plane points at node authority, never copies it
(rule 4).** Every node reference (`sourceNodeId`, `nodeId`/`workspaceId`/`repoId`
refs) is a plain opaque token — never a fingerprint, key, credential, endpoint, or
health. The package **deliberately does not depend on `@paios/identity`**;
centralizing node identity material in the shared inventory is what rule 4 forbids.
The shared record is a *pointer* to authority that lives on the node.

**Key decision — structural redaction guaranteed; semantic redaction is a policy
layer.** The type carries **no field** for repository content/URL/path/branch,
service config/log/address/port, document body, host name/IP, credential,
fingerprint, key, or log — only opaque ids, coarse kind enums, bounded typed refs,
a bounded `label`/`title`, provenance, and the reserved `classification`/
`lifecycle` enums. Each kind is a strict `zod` object, so a leak-shaped snapshot
fails closed. The free-text `label`/`title` is bounded (single-line, ≤120, no
control char); its secret-freedom is a publisher/M6.5 concern (the same stance
node-registry takes with `descriptor.label`).

**Key decision — reserved fields leave room for M6.5/M6.6 without a schema break.**
`classification: 'shared'` (M6.5 destination authorization widens it) and
`lifecycle: 'published' | 'withdrawn'` (a `withdrawn` tombstone M6.6 propagates by
revision, per `knowledge.md`) are first-class now so later tasks add behavior, not
schema fields.

**The schema and catalog.** A discriminated `SharedEntity` over six kinds:
- `node` (opaque nodeId, `role` ∈ compute/knowledge, label — no endpoint/health),
- `workspace` (nodeId ref, `workspaceKind` ∈ coding/knowledge/operations — no path),
- `repo` (workspace + node refs, `vcs: git` — no URL/path/branch),
- `service` (node ref, coarse `serviceKind` token — no config/log/address/port),
- `project` (sorted-unique member repo/workspace refs — relationships, no graph),
- `document` (collection + node + workspace refs, opaque `contentDigest`,
  `sizeClass` — a reference **shell**, never content; M6.2 publishes).

`projectSharedEntity(input)` is the single source of truth (strict, fail-closed
`invalid-source` → a frozen record). `SharedEntityCatalog` ingests/rebuilds by
`provenance.sourceRevision` (max wins, order-independent, atomic, capacity-bounded;
`source-conflict` on same-revision-different-content or kind change,
`provenance-conflict` on a `sourceNodeId` change for a stable id) and is
rebuildable byte-identically from node snapshots with the catalog discarded
(rule 8). `freshnessOf` reports stale/future-dated context; `referencesOf` +
`unresolvedRefs` report referential integrity without enforcing it.

## Artifacts changed

- **New package (rule 9 justified):** `packages/shared-entities/` —
  `src/entity.ts` (validators/limits; the six kind schemas + provenance + reserved
  enums + discriminated snapshot; `projectSharedEntity`; `referencesOf`;
  `freshnessOf`; `SharedEntityError`), `src/catalog.ts` (`SharedEntityCatalog`),
  `src/index.ts`, `package.json`, `tsconfig.json` (mirroring
  `@paios/worktree-lifecycle`).
- **Additions:** `tests/shared-entities.test.ts` — a 15-test offline suite.
- **Edits:** none to existing source/packages.
- **Docs:** `reference/findings/M6.1-shared-entity-schema.md`;
  `plans/m6.1-shared-entity-schema.md`; `plans/README.md`; `ROADMAP.md` (M6.1 →
  done); `packages/README.md` (new package); this handoff.
- **Lockfile:** the only change is the new workspace importer (zod/@types/node/
  typescript — no new external dependency).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3);
the unpushed commits above it are M3.4–M3.6, M4.1–M4.8, M5.1–M5.6, and their
handoff notes (through `df7f756`), plus the new M6.1 commit.

## Validation

- `pnpm test`: **34 files / 413 tests pass** (M5.6 baseline 33 / 398; +1 file /
  +15 tests, all in `shared-entities`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, host
  path, runtime state, socket, or timer in source; the only secret/URL/path/
  address/fingerprint literals are synthetic sentinels the no-leak assertions
  prove **rejected and absent**.

## Next task (paste-ready prompt for M6.2 — continue on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 6 (shared
knowledge and bounded coordination) is IN PROGRESS — M6.1 (shared entity schema)
is COMPLETE (@paios/shared-entities: a pure, offline, provenance-carrying schema
+ rebuildable SharedEntityCatalog over six entity kinds; tests/shared-entities.
test.ts, 34 files / 413 tests). Milestones 0–5 are complete. Begin M6.2 — Explicit
publication ("One node publishes one selected documentation collection").

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M6.2 is the first WRITE into the shared plane, so rule 5
   (security stays on — publishing is explicit and policy-controlled on the SOURCE
   node; a shared summary grants no access to its source), rule 4 (local authority
   stays local — document content/index stays on the owning node; the shared plane
   gets only the M6.1 `document` reference shell + provenance), rule 8 (one source
   of truth — the published record is authoritative-with-provenance and rebuildable),
   rule 9 (keep it small — one explicitly published collection, NO ingestion
   pipeline / full-text / vector engine), rule 6 (no unauthenticated exposure), rule
   10 (evidence completes work), and rule 1 (no dsh fork/patch/vendor) all govern.
2. HANDOFF.md — current state; M6.1 complete, M6.2 next.
3. ROADMAP.md — the Milestone 6 rows (M6.2 … through M6.7) and the M6 Gate. Read
   M6.3 (search/freshness) and M6.6 (revocation) so M6.2's publication leaves room:
   it must produce M6.1 `document` entities (with `contentDigest`, `sizeClass`,
   `collectionId`, `classification`, `lifecycle`) that M6.3 will query and M6.6 will
   withdraw via the reserved `withdrawn` tombstone.
4. docs/architecture/knowledge.md ("Publishing is explicit and policy-controlled on
   the source node"; "Shared indexes do not contain secrets or raw credentials"; "A
   shared summary does not grant access to its underlying source") and
   docs/architecture/overview.md (Shared knowledge plane; source-of-truth rules —
   "Repository and host files: Owning node; Central copy: Metadata or selected
   indexed content"). docs/mvp.md step 7 (consult a small shared homelab knowledge
   collection) is the flow M6.2 begins (NOT completes).
5. The seams M6.2 builds on: the M6.1 @paios/shared-entities schema (the `document`
   entity is the reference shell M6.2 fills; provenance carries source node +
   revision + observed-at; publish = a node-owned EntitySourceSnapshot the catalog
   ingests), the M3.1 node-owned-snapshot → rebuildable-projection style, and the
   M5.1/M1.3 redaction split (opaque ids + digests in the shared record; the content
   map stays local on the node). Decide M6.2 as a PURE, DETERMINISTIC, OFFLINE
   contract — one node's explicit selection of one documentation collection into
   bounded, provenance-stamped `document` reference records — WITHOUT a real dsh
   runtime, database, network, socket, timer, full-text index, or embedding/vector
   store, and WITHOUT relaying content. Confirm whether M6.2 lands in
   @paios/shared-entities (publication is the write-side of the same datum — likely)
   or a sibling package (only if a genuinely new boundary emerges); record the
   rationale before adding a package.

FIRST ACTION: create plans/m6.2-explicit-publication.md following plans/README.md's
template and the M6.1 plan style. Decide: how a source node SELECTS a collection
and turns each document into a bounded M6.1 `document` snapshot (opaque documentId/
collectionId, contentDigest, sizeClass, title, provenance) WITHOUT content/body/
path; the policy gate that makes publication explicit and source-controlled (rule
5); what stays LOCAL (the document bytes, the path/id map, the index — rule 4); the
redaction stance (no secret/credential/host detail in the published record — rule 5,
knowledge.md); and the offline acceptance (a selection → published snapshots →
catalog round-trip, provenance + freshness, rebuildable/order-independent, a
withheld/unselected document never published, fail-closed, and no content/secret
leak).

NON-GOALS (do not implement): M6.3–M6.7 (search/freshness query, coordinator tools,
destination authorization, revocation, MVP integration); any full-text index,
embedding/vector store, retrieval engine, or automatic ingestion pipeline; a real
database, network, socket, or timer; relaying document content across the shared
plane; centralizing node credentials/logs/repositories; stock dsh HTTP exposure;
forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 5, 8, 10, 11): write
reference/findings/M6.2-explicit-publication.md; update ROADMAP.md (M6.2 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 34 files / 413 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan. Commit
with a conventional prefix (knowledge:/docs: as fits). NOTE: M6.2 is NOT a milestone
gate, so rule 13 does not apply — continue through Milestone 6. DO NOT rewrite
existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M6.1 commits
are the only unpushed commits above it.

Work only on M6.2 this session.
```
