# Handoff — M6.4 COMPLETE (coordinator tools); M6.5 next

**Last updated:** 2026-08-21

## Current state

**Milestone 6 (shared knowledge and bounded coordination) is IN PROGRESS on
`codex/foundation`.** Its first four tasks — **M6.1 (shared entity schema)**,
**M6.2 (explicit publication)**, **M6.3 (search and freshness)**, and **M6.4
(coordinator tools)** — are **done**. Milestones 0–5 remain complete (the M5 gate
is MET). **M6.4 is NOT a milestone gate**, so AGENTS.md rule 13 does **not** apply —
continue in this session/branch on **M6.5 (destination authorization)**. The
paste-ready M6.5 prompt is at the bottom of this file.

## What M6.4 built

**Key decision — a new package `@paios/coordinator` (rule 9 justified).** The
**cross-node task record** is a control-plane datum overview.md assigns to the
coordinator ("Coordinator; Node-local execution references"). No existing package
models it — `@paios/routing` is stateless location, `@paios/capability` is
node-side authorization, `@paios/shared-entities` is discovery/read. Coordination
**composes** these into a new boundary: the coordinator that forms and collects
bounded delegations.

**Key decision — discovery reuses M3.5 routing; the coordinator holds no address
(rules 3, 4).** `planDelegation` derives the source `(nodeId, workspaceId)` from an
M6.3 hit, resolves it via an injected `RouteResolver` (`routeResolverFor` adapts
`resolveRoute`), and keeps only the resolved `nodeId` — never the endpoints/
addresses routing returns. A non-routable outcome is `unroutable` returned as data;
a `node`/`service`/`project` hit is `not-delegable`.

**Key decision — the request is bounded and read-only; collection validates
provenance (rules 5, 8).** A `DelegationRequest` may carry only `READ_ONLY_TIER`
(`PRIVILEGE_TIERS[0]` = `observe`; broader ⇒ `tier-too-broad`) and no grant/
credential/address. `collectResult` fail-closes unless a destination-produced
result **binds** (`requestId`, `sourceNodeId === target.nodeId`) and carries
provenance (`sourceSessionId`/`sourceRevision`) with an effective policy no broader
than read-only (`request-mismatch`/`effect-overreach`).

**Key decision — the task record keeps node-local references, rebuildable (rules 4,
8).** `deriveTaskRecord` is pure and body-free (no summary/log; the answer stays on
the source node); `CoordinationLedger` rebuilds records by `requestId`
(order-independent, fail-closed `record-conflict`/`capacity`). The coordinator
**forms and collects, never executes or grants** — the destination independently
authorizes in M6.5.

## Artifacts changed

- **New package (rule 9 justified):** `packages/coordinator/` — `src/delegation.ts`
  (request/result/outcome/record schemas; `planDelegation`, `collectResult`,
  `deriveTaskRecord`; the `RouteResolver` seam + `routeResolverFor`;
  `CoordinatorError`), `src/ledger.ts` (`CoordinationLedger`), `src/index.ts`,
  `package.json` (depends on `@paios/routing`, `@paios/shared-entities`,
  `@paios/capability`), `tsconfig.json`.
- **Additions:** `tests/coordinator.test.ts` — a 9-test offline suite.
- **Edits:** none to existing source/packages.
- **Docs:** `reference/findings/M6.4-coordinator-tools.md`;
  `plans/m6.4-coordinator-tools.md`; `plans/README.md`; `ROADMAP.md` (M6.4 → done);
  `packages/README.md` (new package); this handoff.
- **Lockfile:** the only change is the new workspace importer (no new external
  dependency).

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3);
the unpushed commits above it are M3.4–M3.6, M4.1–M4.8, M5.1–M5.6, their handoff
notes, M6.1 (`2e01e34`), M6.2 (`3278510`), and M6.3 (`a20b0f7`), plus the new M6.4
commit.

## Validation

- `pnpm test`: **37 files / 441 tests pass** (M6.3 baseline 36 / 432; +1 file /
  +9 tests, all in `coordinator`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages.
- `git diff --check`: clean. Active-change scan: no credential, private key, host
  path, runtime state, socket, timer, `createHash`, `node:fs`, or `node:crypto`;
  the only secret literal is the synthetic sentinel the no-leak assertion proves
  absent.

## Next task (paste-ready prompt for M6.5 — continue on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 6 (shared
knowledge and bounded coordination) is IN PROGRESS — M6.1 (shared entity schema),
M6.2 (explicit publication), M6.3 (search and freshness), and M6.4 (coordinator
tools) are COMPLETE (@paios/shared-entities: schema + catalog + search;
@paios/knowledge-publication: publishCollection; @paios/coordinator: planDelegation
/ collectResult forming and collecting one bounded read-only delegation; 37 files /
441 tests). Milestones 0–5 are complete. Begin M6.5 — Destination authorization
("Remote node independently approves scope and records audit trail").

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M6.5 is the DESTINATION-side independent approval of a
   cross-node delegation, so rule 5 (security stays on — the DESTINATION node, not
   the coordinator, authorizes; add a policy layer, never weaken enforcement; the
   audit trail is recorded), rule 4 (local authority stays local — the destination
   decides on its own policy/grant and records its own audit; nothing is centralized
   in the coordinator), rule 9 (keep it small — a scope-approval + audit contract,
   no new authorization engine beyond composing M2.6), rule 8 (one source of truth —
   the audit trail is authoritative-with-provenance and rebuildable), rule 10
   (evidence), and rule 1 (no dsh fork/patch/vendor) all govern.
2. HANDOFF.md — current state; M6.1–M6.4 complete, M6.5 next.
3. ROADMAP.md — the Milestone 6 rows (M6.5 … through M6.7) and the M6 Gate. Read
   M6.6 (revocation) and M6.7 (MVP integration) so M6.5's audit trail + scope
   approval leave room. docs/mvp.md steps 8–9 (display the remote result with
   effective policy; require a mobile approval for a separately authorized action
   whose grant expires after use) are the flow M6.5 completes on the destination
   side.
4. docs/architecture/overview.md (source-of-truth rows: "Cross-node task record:
   Coordinator; Node-local execution references"; the identity boundary +
   destination-node authorization) and docs/architecture/knowledge.md ("Search
   results are filtered by caller identity before retrieval"; "A shared summary does
   not grant access to its underlying source"; "Publishing is explicit and
   policy-controlled on the source node"). ADR-0004 (destination-node authorization,
   node-local grants) is the durable boundary.
5. The seams M6.5 builds on: the M6.4 @paios/coordinator DelegationRequest (the
   scope the destination approves), M2.6 @paios/capability (the CapabilityAuthorizer
   / NodeGrant / AuditEntry / AuditSink model — the destination's node-local
   authorization + audit shape; PRIVILEGE_TIERS, ApprovalFreshness), and M2.2/M2.3
   identity/transport (the caller assertion + destination binding). Decide M6.5 as a
   PURE, DETERMINISTIC, OFFLINE contract — the DESTINATION node independently
   deciding a delegation's scope (allow/deny against its own local policy + grant,
   fail-closed, never trusting the coordinator's intent) and recording a bounded,
   redaction-safe, rebuildable AUDIT TRAIL (decision, code, scope, provenance,
   decided-at) — WITHOUT a real dsh runtime, network, socket, timer, or remote
   execution. Reuse M2.6's authorizer/audit vocabulary rather than inventing a new
   engine (rule 9). Confirm whether M6.5 is a new module in @paios/coordinator (the
   destination side of the delegation datum) or a new package (only if a genuinely
   new boundary emerges — the destination's authorization+audit may warrant one);
   record the rationale before deciding.

FIRST ACTION: create plans/m6.5-destination-authorization.md following
plans/README.md's template and the M6.4 plan style. Decide: how the destination node
independently authorizes a DelegationRequest against its OWN local policy + grant
(reusing the M2.6 tier/scope/approval vocabulary; the coordinator's intent is input,
never trusted); the allow/deny decision + fail-closed denial codes; the bounded,
redaction-safe AUDIT ENTRY it records (decision, code, scope, caller/target
provenance, decided-at — no content/credential/host detail); the rebuildable audit
TRAIL (an order-independent, provenance-keyed projection like the M6.1 catalog / M6.4
ledger); the non-authority boundary (the destination decides and records; the
coordinator only carried the request); and the offline acceptance (independent
allow/deny, scope narrowing, fail-closed on over-broad/mismatched scope, the audit
entry per decision, rebuildable trail, deterministic, no leak).

NON-GOALS (do not implement): M6.6–M6.7 (revocation, MVP integration); a new
authorization engine beyond composing M2.6; real remote execution, a dsh runtime,
network, socket, or timer; the coordinator making the destination's decision;
centralizing the audit trail off the destination; granting access to source content;
stock dsh HTTP exposure; forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 4, 5, 8, 10, 11): write
reference/findings/M6.5-destination-authorization.md; update ROADMAP.md (M6.5 →
done), plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run
pnpm typecheck, pnpm build, pnpm test (baseline 37 files / 441 tests), link checks,
git diff --check, and the active-change credential/private-key/runtime/path scan.
Commit with a conventional prefix (security:/control:/knowledge: as fits). NOTE: M6.5
is NOT a milestone gate, so rule 13 does not apply — continue through Milestone 6. DO
NOT rewrite existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M6.4
commits are the only unpushed commits above it.

Work only on M6.5 this session.
```
