# Handoff — M6.2 COMPLETE (explicit publication); M6.3 next

**Last updated:** 2026-08-21

## Current state

**Milestone 6 (shared knowledge and bounded coordination) is IN PROGRESS on
`codex/foundation`.** Its first two tasks — **M6.1 (shared entity schema)** and
**M6.2 (explicit publication)** — are **done**. Milestones 0–5 remain complete (the
M5 gate is MET). **M6.2 is NOT a milestone gate**, so AGENTS.md rule 13 does **not**
apply — continue in this session/branch on **M6.3 (search and freshness)**. The
paste-ready M6.3 prompt is at the bottom of this file.

## What M6.2 built

**Key decision — a new package `@paios/knowledge-publication` (rule 9 justified).**
The source-node publisher holds the *local* documentation inventory (content digest
source, exact byte size, local path map) and the *explicit publish policy*, and
emits only the redacted shared shell. `@paios/shared-entities` (M6.1) is the pure
shared-plane schema and deliberately models **no** local field — its
structural-redaction guarantee depends on carrying no content/size/path. Folding a
local inventory into it would break that guarantee (the M5.2 reasoning), so
publication is its own package that imports shared-entities and validates its
output through `projectSharedEntity`.

**Key decision — the redaction split keeps content, size, and path local (rules 4,
5, 8).** A `LocalDocument` carries shared fields (documentId, collectionId, title,
node/workspace refs, opaque `contentDigest`) and **local-only** `byteSize`/
`localPathId` that never cross. Publication emits a `document` shell + a **coarse
`sizeClass`** bucket derived from `byteSize` — the M5.1/M1.3 split, local half
explicit. The package never sees content and imports no crypto/filesystem (the
digest is the node's to compute, like path resolution in M5.2).

**Key decision — publication is explicit, opt-in, fail-closed (rule 5).** The input
is an explicit `PublicationSelection` allow-list; an unselected document is never
published (default unpublished), an empty selection publishes nothing, and
`unknown-document` / `collection-mismatch` / `invalid-selection` (duplicate/bad-ref/
non-`shared` classification) fail closed. Every emitted shell is round-tripped
through M6.1's `projectSharedEntity` — the single guard against an invalid or
leak-shaped record.

**Key decision — pure and rebuildable (rules 3, 8).** `publishCollection(inventory,
selection)` is a pure function: identical inputs ⇒ byte-identical snapshots + a
node-owned `PublicationManifest` (the ordered documentIds published for a
collection at a revision, with provenance), order-independent over the inventory.
The node re-derives the exact publication from its kept inventory + selection after
any loss. `classification: 'shared'` only (M6.5 widens); emits `published` records
only (M6.6 adds the `withdrawn` tombstone).

## Artifacts changed

- **New package (rule 9 justified):** `packages/knowledge-publication/` —
  `src/document.ts` (limits/thresholds/validators; the `LocalDocument` schema with
  local-only `byteSize`/`localPathId`; `sizeClassOf`; `KnowledgePublicationError`),
  `src/publication.ts` (`PublicationSelection`; `publishCollection` → validated
  `DocumentSnapshot[]` + `PublicationManifest`), `src/index.ts`, `package.json`
  (depends on `@paios/shared-entities`), `tsconfig.json`.
- **Additions:** `tests/knowledge-publication.test.ts` — a 9-test offline suite.
- **Edits:** none to existing source/packages.
- **Docs:** `reference/findings/M6.2-explicit-publication.md`;
  `plans/m6.2-explicit-publication.md`; `plans/README.md`; `ROADMAP.md` (M6.2 →
  done); `packages/README.md` (new package); this handoff.
- **Lockfile:** the only change is the new workspace importer
  (`@paios/shared-entities`, zod/@types/node/typescript — no new external
  dependency).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3);
the unpushed commits above it are M3.4–M3.6, M4.1–M4.8, M5.1–M5.6, their handoff
notes, and M6.1 (`2e01e34`), plus the new M6.2 commit.

## Validation

- `pnpm test`: **35 files / 422 tests pass** (M6.1 baseline 34 / 413; +1 file /
  +9 tests, all in `knowledge-publication`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, host
  path, runtime state, socket, timer, `createHash`, `node:fs`, or `node:crypto` in
  source or test.

## Next task (paste-ready prompt for M6.3 — continue on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 6 (shared
knowledge and bounded coordination) is IN PROGRESS — M6.1 (shared entity schema)
and M6.2 (explicit publication) are COMPLETE (@paios/shared-entities: the schema +
rebuildable SharedEntityCatalog; @paios/knowledge-publication: publishCollection
turning an explicit selection into provenance-stamped `document` records; 35 files
/ 422 tests). Milestones 0–5 are complete. Begin M6.3 — Search and freshness
("Metadata/full-text query with authorization and source revision").

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M6.3 is the READ/query side of the shared plane, so rule
   5 (security stays on — "Search results are filtered by caller identity before
   retrieval"; "A shared summary does not grant access to its underlying source"),
   rule 9 (keep it small — metadata + ordinary full-text query only; NO embedding/
   vector store, ranking model, or ingestion pipeline — knowledge.md MVP restraint),
   rule 8 (one source of truth — query results carry provenance + source revision +
   freshness; stale is shown as stale, never silently current), rule 4 (local
   authority stays local — search returns the shared shell + a pointer, never
   content or a grant to the source), rule 10 (evidence completes work), and rule 1
   (no dsh fork/patch/vendor) all govern.
2. HANDOFF.md — current state; M6.1+M6.2 complete, M6.3 next.
3. ROADMAP.md — the Milestone 6 rows (M6.3 … through M6.7) and the M6 Gate. Read
   M6.4 (coordinator tools discover a source), M6.5 (destination authorization
   widens `classification` + filters retrieval by caller), and M6.6 (revocation via
   the `withdrawn` tombstone) so M6.3's query leaves room: results must carry the
   provenance/source-revision M6.4 delegates on, honor the `classification` M6.5
   will filter by, and drop `withdrawn` tombstones.
4. docs/architecture/knowledge.md ("shared discovery/search" in the query flow;
   "Search results are filtered by caller identity before retrieval"; "Stale
   context is shown as stale rather than silently treated as current"; the MVP
   restraint: "metadata and full-text retrieval" BEFORE semantic indexing) and
   docs/architecture/overview.md (Shared knowledge plane; Protocol separation item
   4 "Knowledge access: search, retrieval, provenance, and source refresh").
   docs/mvp.md step 7 (consult a small shared homelab knowledge collection) is the
   flow M6.3 advances.
5. The seams M6.3 builds on: the M6.1 @paios/shared-entities SharedEntityCatalog +
   freshnessOf + provenance + the reserved `classification`/`lifecycle`; the M6.2
   @paios/knowledge-publication `document` records it queries; the M3.1 bounded,
   fail-closed query style (reachabilityOf-like classifiers; bounded result sets);
   and the M6.1 redaction stance (opaque ids, digests, no content). Decide M6.3 as a
   PURE, DETERMINISTIC, OFFLINE contract — a bounded metadata + full-text query over
   the shared catalog that (a) filters by a caller-scope/classification predicate
   (authorization), (b) carries provenance + source revision + freshness on every
   hit, (c) drops `withdrawn` tombstones, and (d) returns only the shared shell +
   a pointer, never content or a grant — WITHOUT a real dsh runtime, database,
   network, socket, timer, embedding model, vector store, or ranking ML. Confirm
   whether M6.3 lands in @paios/shared-entities (query is the read-side of the same
   catalog datum — likely a new module there) or a new sibling package (only if a
   genuinely new boundary emerges); record the rationale before deciding.

FIRST ACTION: create plans/m6.3-search-and-freshness.md following plans/README.md's
template and the M6.1/M6.2 plan style. Decide: the bounded query shape (kind/
collection/text terms + a caller-scope predicate); how full-text matches a bounded
`title` (and any other bounded metadata) WITHOUT an index engine (a deterministic
substring/term match over the in-memory catalog is fine — rule 9); how each hit
carries provenance + source revision + a freshness verdict (reusing freshnessOf);
how authorization filters results by caller identity/classification before they are
returned (rule 5); that a `withdrawn` tombstone is never a hit; the redaction stance
(shell + pointer only, no content/grant); and the offline acceptance (query
matches, caller-filtering, freshness/staleness on hits, tombstone exclusion,
bounded/fail-closed, deterministic/order-independent, and no leak/no grant).

NON-GOALS (do not implement): M6.4–M6.7 (coordinator tools, destination
authorization, revocation, MVP integration); any embedding/vector store, semantic
or ML ranking, or automatic ingestion pipeline; a real full-text index engine,
database, network, socket, or timer; retrieving or relaying document content;
granting access to a source; centralizing node credentials/logs/repositories; stock
dsh HTTP exposure; forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 5, 8, 10, 11): write
reference/findings/M6.3-search-and-freshness.md; update ROADMAP.md (M6.3 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 35 files / 422 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan. Commit
with a conventional prefix (knowledge:/docs: as fits). NOTE: M6.3 is NOT a milestone
gate, so rule 13 does not apply — continue through Milestone 6. DO NOT rewrite
existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M6.2 commits
are the only unpushed commits above it.

Work only on M6.3 this session.
```
