# Handoff — M6.5 COMPLETE (destination authorization); M6.6 next

**Last updated:** 2026-08-21

## Current state

**Milestone 6 (shared knowledge and bounded coordination) is IN PROGRESS on
`codex/foundation`.** Its first five tasks — **M6.1 (shared entity schema)**,
**M6.2 (explicit publication)**, **M6.3 (search and freshness)**, **M6.4
(coordinator tools)**, and **M6.5 (destination authorization)** — are **done**.
Milestones 0–5 remain complete (the M5 gate is MET). **M6.5 is NOT a milestone
gate**, so AGENTS.md rule 13 does **not** apply — continue in this session/branch on
**M6.6 (revocation/deletion)**. The paste-ready M6.6 prompt is at the bottom of this
file.

## What M6.5 built

**Key decision — a new package `@paios/delegation-authorization` (rule 9 justified,
the M5.3 reasoning).** M6.5 is the **destination node's independent authorization of a
delegation** plus its **node-local audit trail** — a distinct enforcement point with a
distinct owner. It is **not** the coordinator's (M6.4 `@paios/coordinator` "forms and
collects, never executes or grants"; the destination is a *node*, not the control
plane) and **not** M2.6 `@paios/capability` (which authorizes a `ProtocolCommand` from
an enrolled caller carrying a signed `NodeGrant` over a transport context — a different
input surface). It **composes** capability's tier/audit vocabulary (no new engine).

**Key decision — the coordinator's intent is input, never trusted (rule 5).**
`authorizeDelegation(rawRequest, peerNodeId, policy, decidedAt)` re-parses the raw
request with the destination's OWN `destinationRequestSchema`, which accepts **any**
`PrivilegeTier` (not M6.4's `observe`-literal) precisely so an over-broad tier becomes
an auditable `scope-too-broad` **deny** rather than being trusted. Only structural
misuse it cannot key to a `requestId` throws `invalid-input`; every genuine outcome —
allow **and every deny** — is returned as data with an audit entry.

**Key decision — decide on OWN policy; allow narrows to exactly the entity (rules 4,
5).** A `DestinationPolicy` seam (the M2.6 `LocalPolicy` style) supplies
`recognizesPeer` (a **local** check, not centralized credentials), `sharingCeiling`
(or `undefined` ⇒ `entity-unavailable`), and `isSharingEnabled`; the delegating **peer
node id** comes from the authenticated transport (M2.2/M2.3), passed explicitly. An
allow yields `EffectivePolicy { tier, resource: entityRef }` — read-only tier capped by
the policy ceiling (`minTier`, never widened) and scoped to the **single referenced
entity**, narrower than the target workspace (knowledge.md: "a shared summary does not
grant access to its underlying source"). Deny codes: `audience-mismatch`,
`peer-unrecognized`, `scope-too-broad`, `entity-unavailable`, `policy-denied`.

**Key decision — bounded, rebuildable audit (rules 4, 8).** A `DelegationAuditEntry`
carries only ids/enums/timestamps (no question text, summary, content, address,
credential, or grant); `DelegationAuditTrail` rebuilds entries by `requestId`
(order-independent, idempotent, fail-closed `audit-conflict`/`capacity`), mirroring the
M6.4 ledger / M6.1 catalog, so the node-local audit is rebuildable after loss. The
package **executes nothing and issues no signed grant** — the `EffectivePolicy` is a
scope decision, not a credential; `@paios/coordinator` does **not** depend on it (no
cycle), and a type-only `DelegationRequest` compat assertion proves it authorizes
exactly the M6.4 shape.

## Artifacts changed

- **New package (rule 9 justified):** `packages/delegation-authorization/` —
  `src/authorization.ts` (`DELEGATION_AUTH_VERSION`/`_LIMITS`/`DELEGATION_DENY_CODES`;
  the `EntityRef`/`EffectivePolicy`/`DelegationDecision`/`DelegationAuditEntry` types;
  the `DestinationPolicy` seam; `destinationRequestSchema` + the type-only compat
  assertion; `authorizeDelegation`; `minTier`; `DelegationAuthorizationError`),
  `src/trail.ts` (`DelegationAuditTrail`), `src/index.ts`, `package.json` (depends on
  `@paios/capability`, `@paios/coordinator`, `@paios/shared-entities`), `tsconfig.json`.
- **Additions:** `tests/delegation-authorization.test.ts` — a 9-test offline suite.
- **Edits:** none to existing source/packages.
- **Docs:** `reference/findings/M6.5-destination-authorization.md`;
  `plans/m6.5-destination-authorization.md`; `plans/README.md`; `ROADMAP.md` (M6.5 →
  done); `packages/README.md` (new package); this handoff.
- **Lockfile:** the only change is the new workspace importer (no new external
  dependency).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3);
the unpushed commits above it are M3.4–M3.6, M4.1–M4.8, M5.1–M5.6, their handoff
notes, M6.1 (`2e01e34`), M6.2 (`3278510`), M6.3 (`a20b0f7`), and M6.4
(`69b9a80`), plus the new M6.5 commit.

## Validation

- `pnpm test`: **38 files / 450 tests pass** (M6.4 baseline 37 / 441; +1 file /
  +9 tests, all in `delegation-authorization`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, host
  path, runtime state, socket, timer, `createHash`, `node:fs`, or `node:crypto`;
  the only secret literal is the synthetic sentinel the no-leak assertion proves
  absent.

## Next task (paste-ready prompt for M6.6 — continue on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 6 (shared
knowledge and bounded coordination) is IN PROGRESS — M6.1 (shared entity schema),
M6.2 (explicit publication), M6.3 (search and freshness), M6.4 (coordinator tools),
and M6.5 (destination authorization) are COMPLETE (@paios/shared-entities: schema +
catalog + search; @paios/knowledge-publication: publishCollection;
@paios/coordinator: planDelegation / collectResult; @paios/delegation-authorization:
authorizeDelegation forming a destination-side allow/deny + audit trail; 38 files /
450 tests). Milestones 0–5 are complete. Begin M6.6 — Revocation/deletion ("Shared
records invalidate predictably").

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M6.6 is how a shared/published record is INVALIDATED
   predictably, so rule 8 (one source of truth — the source node owns the record and
   its withdrawal; the catalog/search/coordinator projections rebuild from it, and a
   withdrawal must propagate by revision, never by best-effort cache expiry), rule 4
   (local authority stays local — the SOURCE node decides withdrawal on its own
   authority; nothing centralized), rule 5 (security stays on — a withdrawn record
   grants nothing; a delegation for a withdrawn entity fails closed), rule 9 (keep it
   small — a tombstone + revision-propagation contract, no new engine, reusing the
   M6.1 `lifecycle: withdrawn` field already reserved), rule 10 (evidence), and rule 1
   (no dsh fork/patch/vendor) govern.
2. HANDOFF.md — current state; M6.1–M6.5 complete, M6.6 next.
3. ROADMAP.md — the Milestone 6 rows (M6.6, then M6.7 MVP integration) and the M6
   Gate. Read M6.7 so M6.6's tombstone/revocation leaves room. docs/architecture/
   knowledge.md ("Deletion or revocation propagates through tombstones/revisions
   rather than relying on best-effort cache expiry") is the durable requirement M6.6
   satisfies.
4. docs/architecture/overview.md (source-of-truth rows: "Shared knowledge records:
   Knowledge service; Authoritative with source provenance") and knowledge.md.
5. The seams M6.6 builds on, ALREADY RESERVED for it: the M6.1 @paios/shared-entities
   `lifecycle: 'published' | 'withdrawn'` field (the tombstone) + `SharedEntityCatalog`
   revision reconciliation (max-revision-wins, order-independent) + `freshnessOf`; the
   M6.3 `searchSharedEntities` which ALREADY excludes `withdrawn` tombstones from hits;
   the M6.2 @paios/knowledge-publication `publishCollection` (which today emits
   `published` records only — M6.6 adds the withdrawal path); and the M6.5
   `sharingCeiling` seam (a withdrawn entity authorizes to `entity-unavailable`).
   Decide M6.6 as a PURE, DETERMINISTIC, OFFLINE contract — a source node's EXPLICIT
   WITHDRAWAL of a previously published record emitted as a `withdrawn` tombstone that
   propagates through the catalog BY REVISION (a later revision withdraws an earlier
   publish; order-independent; the catalog/search rebuild identically with the
   tombstone applied), fail-closed, WITHOUT a real dsh runtime, network, socket,
   timer, or clock. Confirm whether M6.6 is new modules in the EXISTING packages
   (@paios/knowledge-publication withdrawal + @paios/shared-entities tombstone
   propagation — the M6.3 same-datum precedent) or a new package (only if a genuinely
   new boundary emerges); record the rationale before deciding.

FIRST ACTION: create plans/m6.6-revocation-deletion.md following plans/README.md's
template and the M6.5 plan style. Decide: how a source node withdraws a published
record (a `withdrawCollection`/`withdrawDocument` counterpart to `publishCollection`,
emitting `withdrawn` tombstone records with a higher source revision); how the
tombstone propagates through `SharedEntityCatalog` by revision (a later `withdrawn`
supersedes an earlier `published`; a stale re-publish at a lower revision does not
resurrect it; order-independent, rebuildable); that search/coordinator/authorizer
already exclude/deny a withdrawn entity (M6.3 excludes hits; M6.5 `entity-unavailable`
via `sharingCeiling`); the fail-closed rules; and the offline acceptance (explicit
withdrawal, revision-ordered propagation, no-resurrection, rebuildable-with-tombstone,
deterministic, no leak).

NON-GOALS (do not implement): M6.7 (MVP integration); a new event bus, replicated log,
or cache-invalidation engine (rule 9); real remote execution, a dsh runtime, network,
socket, or timer; best-effort cache expiry (withdrawal is by revision/tombstone, not a
TTL); centralizing withdrawal off the source node; stock dsh HTTP exposure;
forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 4, 5, 8, 10, 11): write
reference/findings/M6.6-revocation-deletion.md; update ROADMAP.md (M6.6 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 38 files / 450 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan. Commit
with a conventional prefix (knowledge:/security: as fits). NOTE: M6.6 is NOT a
milestone gate, so rule 13 does not apply — continue through Milestone 6. DO NOT
rewrite existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M6.5
commits are the only unpushed commits above it.

Work only on M6.6 this session.
```
