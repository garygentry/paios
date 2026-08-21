# Handoff — M6.3 COMPLETE (search and freshness); M6.4 next

**Last updated:** 2026-08-21

## Current state

**Milestone 6 (shared knowledge and bounded coordination) is IN PROGRESS on
`codex/foundation`.** Its first three tasks — **M6.1 (shared entity schema)**,
**M6.2 (explicit publication)**, and **M6.3 (search and freshness)** — are **done**.
Milestones 0–5 remain complete (the M5 gate is MET). **M6.3 is NOT a milestone
gate**, so AGENTS.md rule 13 does **not** apply — continue in this session/branch on
**M6.4 (coordinator tools)**. The paste-ready M6.4 prompt is at the bottom of this
file.

## What M6.3 built

**Key decision — no new package; a search module in `@paios/shared-entities`
(rule 9).** Search is the **read-side of the same catalog datum** M6.1 defines: it
reads `SharedEntityCatalog` and reuses `freshnessOf`, the M6.1 record, and the
reserved `classification`/`lifecycle`. No new local datum/boundary emerges, so —
following the M4.5/M4.7 sibling-read-model precedent — it lands as `src/search.ts`,
not a new package. `packages/README.md` is unchanged.

**Key decision — authorization is a caller scope applied before retrieval,
fail-closed (rule 5).** The request carries a `CallerScope` — the `classification`s
the caller is cleared to see. A record is a candidate only if its `classification`
is in the scope; an **empty scope returns nothing** (default deny). Today
`classification` is only `'shared'`, so the *mechanism* (caller-scoped,
filter-before-return, default-deny) is what M6.3 selects; **M6.5 widens** the scope
(richer classifications, per-destination scope, an audit trail). Authorization is
kept distinct from query narrowing (`kind`/`collectionId`/`text` are *what to
find*; the scope is *what you may see*).

**Key decision — full-text without an index; freshness on every hit (rules 9, 8).**
`text` splits into bounded terms; a record matches if **every** term appears (AND,
case-insensitive substring) in its `title` (document) or `label` (other kinds) — a
deterministic containment test, no index/vector/ranking engine. Results order by
`entityId` (deterministic, order-independent). Each `SearchHit` carries the M6.1
record (with provenance + source revision) plus a `freshness` verdict; a **stale**
record is **returned and labelled stale**, never silently current. A `withdrawn`
tombstone is **never** a hit. The freshness window validates up front (a shared
`isFreshnessWindow`), so a malformed `now`/`maxAgeMs` fails closed even on an empty
match. Bounded + fail-closed (`invalid-query`), with `truncated` reported (no
silent cap). A hit is the redacted shell + a freshness enum only — no content,
token, or grant.

## Artifacts changed

- **`@paios/shared-entities` (existing package, no new package):**
  - `src/search.ts` (new) — `SEARCH_LIMITS`, `CallerScope`/`SearchRequest`/
    `SearchHit`/`SearchResult`, `searchSharedEntities`.
  - `src/entity.ts` — extracted `isFreshnessWindow(now, maxAgeMs)`, reused by
    `freshnessOf` and search.
  - `src/index.ts` — search + `isFreshnessWindow` exports.
- **Additions:** `tests/shared-entities-search.test.ts` — a 10-test offline suite.
- **Docs:** `reference/findings/M6.3-search-and-freshness.md`;
  `plans/m6.3-search-and-freshness.md`; `plans/README.md`; `ROADMAP.md` (M6.3 →
  done); this handoff. `packages/README.md` unchanged (no new package).
- **Lockfile:** unchanged (no new package/dependency).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3);
the unpushed commits above it are M3.4–M3.6, M4.1–M4.8, M5.1–M5.6, their handoff
notes, M6.1 (`2e01e34`), and M6.2 (`3278510`), plus the new M6.3 commit.

## Validation

- `pnpm test`: **36 files / 432 tests pass** (M6.2 baseline 35 / 422; +1 file /
  +10 tests, all in `shared-entities-search`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean; no lockfile change. Active-change scan: no credential,
  private key, host path, runtime state, socket, timer, `createHash`, `node:fs`, or
  `node:crypto`; the only secret literal is the synthetic sentinel the no-leak
  assertion proves absent.

## Next task (paste-ready prompt for M6.4 — continue on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 6 (shared
knowledge and bounded coordination) is IN PROGRESS — M6.1 (shared entity schema),
M6.2 (explicit publication), and M6.3 (search and freshness) are COMPLETE
(@paios/shared-entities: schema + SharedEntityCatalog + searchSharedEntities;
@paios/knowledge-publication: publishCollection; 36 files / 432 tests). Milestones
0–5 are complete. Begin M6.4 — Coordinator tools ("Discover source, delegate
bounded request, collect result").

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M6.4 is the first CROSS-NODE COORDINATION step, so rule 4
   (local authority stays local — the coordinator records references, never
   centralizes execution; "Cross-node task record: Coordinator; Central copy:
   Node-local execution references"), rule 5 (security stays on — a delegation is
   BOUNDED and read-only; the DESTINATION node independently authorizes, which is
   M6.5 — M6.4 forms the request and collects a provenance-stamped result but grants
   nothing and executes nothing), rule 9 (keep it small — ONE bounded delegation, no
   general agent hierarchy, scheduler, or event bus), rule 3 (node autonomy — the
   coordinator is optional; nodes execute), rule 8 (one source of truth — the result
   carries source node/session provenance), rule 10 (evidence), and rule 1 (no dsh
   fork/patch/vendor) all govern.
2. HANDOFF.md — current state; M6.1–M6.3 complete, M6.4 next.
3. ROADMAP.md — the Milestone 6 rows (M6.4 … through M6.7) and the M6 Gate. Read
   M6.5 (destination authorization — the remote node independently approves scope +
   records an audit trail; M6.4 must NOT do the destination's authorization) and
   M6.7 (MVP integration). docs/mvp.md steps 7–8 (delegate one bounded read-only
   question to node B's local agent; display the remote result with node/session
   provenance and effective policy) are the flow M6.4 builds.
4. docs/architecture/overview.md (Protocol separation item 3 "Agent delegation: one
   agent asking another agent to perform bounded work" — "ACP or dsh subagent
   providers MAY satisfy agent delegation … not assumed … until an explicit spike
   proves the contract"; the source-of-truth row "Cross-node task record:
   Coordinator; Node-local execution references") and docs/architecture/knowledge.md
   (the query flow: "delegate to local node → result/summary + provenance").
5. The seams M6.4 builds on: M6.3 searchSharedEntities (discover a source — the
   SearchHit's sourceNodeId pointer + provenance), M3.5 @paios/routing resolveRoute
   (resolve a source/session intent to its owning node — NO remote execution
   authority), M2.6 @paios/capability (the bounded, read-only privilege tier a
   delegation may carry, and the destination-authorization boundary M6.5 completes),
   and M2.5 idempotent-command discipline. Decide M6.4 as a PURE, DETERMINISTIC,
   OFFLINE contract — a coordinator that (a) discovers a source from a search hit,
   (b) forms ONE bounded, read-only, capability-scoped delegation request bound to
   that source (opaque ids, no host detail, no grant), and (c) collects and validates
   a provenance-stamped result (source node/session + revision), recording a
   cross-node task reference — WITHOUT real remote execution, a dsh runtime, network,
   socket, timer, agent hierarchy, or scheduler. The destination's independent
   approval + audit trail is M6.5, NOT M6.4. Confirm whether M6.4 is a new package
   (e.g. @paios/coordinator or @paios/knowledge-delegation — likely, a genuinely new
   cross-node coordination datum) or a module on an existing seam; record the
   rationale before adding it.

FIRST ACTION: create plans/m6.4-coordinator-tools.md following plans/README.md's
template and the M6.1/M6.2/M6.3 plan style. Decide: the bounded delegation REQUEST
shape (source node/session ref from a search hit, a read-only capability tier, a
bounded question payload, an idempotency/request id — no grant, no host detail); how
the coordinator discovers the source (reuse M6.3 search + M3.5 routing, no invented
mapping); the RESULT shape it collects (a bounded summary/answer + source node/
session provenance + source revision + effective policy, redaction-safe); the
cross-node task RECORD it keeps (node-local execution references, rebuildable, rule
4/8); the non-authority boundary (forms + collects, never executes/grants — the
destination authorizes in M6.5); and the offline acceptance (discover → form bounded
request → collect provenance-stamped result → record the task; fail-closed on an
unroutable/unauthorized/over-broad request; deterministic/rebuildable; no leak/no
grant).

NON-GOALS (do not implement): M6.5–M6.7 (destination authorization + audit trail,
revocation, MVP integration); the destination node's independent approval (that is
M6.5); any real remote execution, cross-node agent loop, subagent provider wiring, a
general agent hierarchy, scheduler, or event bus; a real dsh runtime, network,
socket, or timer; retrieving or relaying document/source content; granting access or
widening a capability; centralizing node credentials/logs/repositories/execution;
stock dsh HTTP exposure; forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 4, 5, 8, 10, 11): write
reference/findings/M6.4-coordinator-tools.md; update ROADMAP.md (M6.4 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 36 files / 432 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan. Commit
with a conventional prefix (knowledge:/control:/docs: as fits). NOTE: M6.4 is NOT a
milestone gate, so rule 13 does not apply — continue through Milestone 6. DO NOT
rewrite existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M6.3
commits are the only unpushed commits above it.

Work only on M6.4 this session.
```
