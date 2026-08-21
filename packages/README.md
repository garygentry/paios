# Product packages

This directory contains the deliberately small private node-kernel packages
selected by completed roadmap tasks. New `@paios/*` packages land only after
their roadmap task defines:

- The paios-owned contract
- The documented dsh seam or compatibility adapter beneath it
- Security and mobile implications
- Unit and vertical integration acceptance tests

Current packages are `@paios/node-core`, `@paios/workspace-catalog`,
`@paios/session-lifecycle`, `@paios/dynamic-coding-preset`,
`@paios/resident-lifecycle`, `@paios/protocol`, `@paios/identity`,
`@paios/transport`, `@paios/session-stream`, `@paios/session-commands`,
`@paios/capability`, `@paios/protocol-test-kit`, `@paios/node-registry`,
`@paios/session-directory`, `@paios/connection-manager`,
`@paios/projection-store`, `@paios/routing`, `@paios/ui-runtime`,
`@paios/conversation`, `@paios/worktree-lifecycle`,
`@paios/coding-tool-policy`, `@paios/shared-entities`,
`@paios/knowledge-publication`, `@paios/coordinator`,
`@paios/delegation-authorization`, `@paios/service-lifecycle`,
`@paios/observability`, and `@paios/resource-governance`.
`@paios/resource-governance` (M7.3, rule 9 justified) is a pure, deterministic,
offline, node-owned contract for **durable rate/token/tool/delegation budgets and
an explicit backpressure decision** (`allow`/`throttle`/`exhausted`). It is a new
package for the M6.4/M6.5/M5.2 reasons: a durable, rebuildable, multi-dimension
budget datum that neither `@paios/capability` (in-flight per-grant in-memory use
counting) nor `@paios/dynamic-coding-preset` (a live tool counter) nor the
read-only `@paios/observability` models — **not** the M6.3/M6.6 same-datum
precedent. A `BudgetRecord` (scopeId/dimension/amount/seq/instant — **no payload**)
folds via `foldBudgetLedger` into a rebuildable per-scope `BudgetLedger` (cumulative
token/tool/delegation totals + a bounded recent rate window; order-independent,
fail-closed — rules 4, 8). `evaluateBudget(ledger, scopeId, request, policy, now)`
returns a decision **as data** (the M6.5 pattern): a spent cumulative cap is
`exhausted` carrying `code: 'usage-exhausted'` (the M2.6 map, pinned by a
**type-only compat assertion** as a `CapabilityDenyCode`, erased at build — rule 5);
a full rate window is `throttle` with a `retryAfterMs` backpressure hint derived by
pure comparison of the injected `now`; an absent policy dimension is ungoverned. It
enforces nothing — the capability authorizer / preset / coordinator remain the
enforcement points; node-owned, never a wire endpoint (rule 6); no scheduler or
distributed limiter (rule 9).
`@paios/observability` (M7.2, rule 9 justified) is a pure, deterministic, offline,
node-owned contract projecting **one normalized, redaction-safe record stream**
into **metrics, traces, and a rebuildable audit log** across
node/session/task/policy/transport. It is a new package for the M6.4/M6.5/M5.2
reasons: a unified operational observability datum with an operator/SLO consumer
that neither `@paios/projection-store` (the UI-facing session projection) nor the
single-enforcement-point audit records of `@paios/capability`/
`@paios/delegation-authorization` model as a whole — **not** the M6.3/M6.6
same-datum precedent. It **composes** those sources rather than re-implementing
audit: `fromCapabilityAudit`/`fromDelegationAudit`/`fromLifecycleRecord` normalize
the M2.6 `AuditEntry`, M6.5 `DelegationAuditEntry`, and M7.1 `ServiceLifecycleRecord`
into the single `ObservabilityRecord` (ids/enums/a bounded code/a seq/an instant —
**no payload**), each pinned by a **type-only compat assertion** (erased at build;
`dist` imports only zod). Three sibling folds of that one stream: `foldAuditLog` (a
rebuildable, keyed, order-independent, fail-closed trail generalizing the M6.5
`DelegationAuditTrail`); `projectMetrics` (bounded counts by dimension/outcome + a
sorted deny-code breakdown + the latest node lifecycle **phase gauge**); and
`foldTrace` (a correlation-scoped ordered timeline with per-step `elapsedMs`/total
`durationMs` by **pure parse** — a real trace without a backend). All are node-owned
read models, never a new wire endpoint (rule 6); the canonical records stay with
their enforcement points (rule 4); no metrics/trace/log platform (rule 9).
`@paios/service-lifecycle` (M7.1, rule 9 justified) is a pure, deterministic,
offline, node-owned contract wrapping the M1.2 node kernel with **clean
startup/shutdown, reboot survival, health checks, and log retention** — the
service-level generalization of M1.7's node autonomy. It is a new package for the
M6.4/M6.5/M5.2 reasons: a distinct node-owned datum **and** purity that neither
`@paios/node-core` (a live cordis kernel modeling only `alive|stopping` node
health) nor the dsh-coupled `@paios/session-lifecycle` models — **not** the
M6.3/M6.6 same-datum precedent, since the datum, charter, and purity all differ. A
`starting → ready → draining → stopped` (+ `failed`) **phase machine** with
idempotent transitions and a `generation` epoch (the M5.2 fresh-epoch rule); a
clean `stop` requires a prior `drain` (no abrupt-kill edge) **and** a quiesced
`QuiescenceProbe` seam, reusing the M1.2 quiescent-disposal contract as a pure
injected probe. **Reboot survival** (`foldServiceLifecycle`/`fromRecords`) is a
byte-identical, order-independent, fail-closed fold of node-owned records (the
M5.6/M3.6 precedent, rules 3, 8). The **health check** `projectServiceHealth`
**extends** M1.2 bounded health with the operational `phase` (the kernel
`state`/`issues` carried verbatim, proven node-core's by a **type-only compat
assertion**, erased at build so `dist` imports only zod) as a redaction-safe read
model — never a new wire endpoint (the M5.4 node-owned-snapshot precedent, rule 6).
**Log retention** `planRetention` is a bounded, node-local retain/prune decision
over the node's OWN log-segment **metadata** (opaque ids + coarse `sizeUnits`,
never a path/body) at an injected `now` — a decision not a deletion, no centralized
log platform (rule 9), no session-log copy (rule 4). The manager **executes
nothing**: an opaque `LifecyclePlan` grants nothing.
`@paios/delegation-authorization` (M6.5, rule 9 justified) is a pure,
deterministic, offline contract for the **destination node** to independently
approve the scope of one bounded cross-node delegation against its OWN local
policy and record an audit trail — the destination-side counterpart of the M6.4
coordinator. `authorizeDelegation(rawRequest, peerNodeId, policy, decidedAt)`
treats the coordinator's request as **input, never trusted**: it re-parses it with
the destination's own schema (accepting **any** tier, not M6.4's `observe`-literal)
so an over-broad tier becomes an auditable `scope-too-broad` **deny** (rule 5). A
`DestinationPolicy` seam (the M2.6 `LocalPolicy` style) supplies `recognizesPeer`
(a **local** check, not centralized credentials — rule 4), `sharingCeiling`, and
`isSharingEnabled`; an allow yields `EffectivePolicy { tier, resource: entityRef }`
capped by the ceiling and scoped to exactly the referenced entity — narrower than
the target workspace, never its source. Every decision (allow and every deny) is
returned as data with a bounded, redaction-safe `DelegationAuditEntry` (ids/enums/
timestamps only), and `DelegationAuditTrail` rebuilds entries by `requestId`
(order-independent, fail-closed) so the node-local audit is rebuildable after loss
(rules 4, 8). It **composes** M2.6's tier/audit vocabulary (no new authorization
engine, rule 9), **executes nothing and issues no signed grant** (the effective
policy is a scope decision, not a credential), and `@paios/coordinator` does not
depend on it (no cycle). It is a distinct destination-side enforcement point +
node-owned audit datum that neither the coordinator (which "forms and collects,
never executes or grants") nor `@paios/capability` (which authorizes a
`ProtocolCommand` with a signed grant over a transport context) models.
`@paios/coordinator` (M6.4, rule 9 justified) is a pure, deterministic, offline
contract to discover a source from an M6.3 search hit, form one bounded,
read-only delegation request bound to that source (reusing M3.5 routing to
resolve it and the M2.6 `observe` tier as the read-only floor), and collect a
provenance-stamped result as a node-local cross-node task **reference**. The
coordinator forms and collects but never executes or grants — the destination
independently authorizes (M6.5) — and keeps references only (ids, revision,
timestamps), never an endpoint/address, grant, content, or log. The cross-node
task record is a control-plane datum (`Coordinator; Node-local execution
references`) that `@paios/routing` (stateless location), `@paios/capability`
(node-side authorization), and `@paios/shared-entities` (discovery/read) each
model no part of. `CoordinationLedger` rebuilds it by `requestId`.
`@paios/knowledge-publication` (M6.2, rule 9
justified) is a pure, deterministic, offline, node-owned contract turning a
source node's **explicit selection** of one documentation collection into
bounded, provenance-stamped M6.1 `document` reference records — the write-side of
the shared-entities datum. A `LocalDocument` inventory carries shared fields plus
**local-only** `byteSize`/`localPathId` that never cross; `publishCollection`
emits only the shell + a coarse `sizeClass` + provenance, opt-in and fail-closed
(rule 5), pure and rebuildable (rule 8). It holds the local inventory and publish
policy that `@paios/shared-entities` deliberately models none of (folding them in
would break that package's structural-redaction guarantee), and validates every
emitted shell through `projectSharedEntity`. It imports no filesystem, hashing,
index, database, network, socket, or clock. Its `src/withdrawal.ts` module (M6.6)
adds `withdrawCollection` — the **revocation counterpart** of `publishCollection`:
the source node explicitly withdraws a previously published record by emitting a
`withdrawn` **tombstone** (reusing the kept published shell, so revocation works even
when the underlying document is deleted locally) that **supersedes by a higher
revision** (`stale-withdrawal` fail-closed, so no resurrection is possible). The
read-side tombstone propagation already lives in `@paios/shared-entities`
(`SharedEntityCatalog` reconciles by revision and retains tombstones;
`searchSharedEntities` excludes them), so invalidation propagates predictably by
revision with no event bus, replicated log, or cache TTL (rules 8, 9).
`@paios/shared-entities` (M6.1, rule 9 justified) is a pure, deterministic,
offline schema/contract for the shared knowledge plane — a discriminated
`SharedEntity` over nodes, workspaces, repos, services, projects, and documents
with bounded typed fields, typed opaque-id references (relationships without a
graph engine), and **provenance** (source node + source revision + observed-at)
on every record; a `projectSharedEntity` single-source-of-truth projection and a
`SharedEntityCatalog` rebuildable byte-identically from node snapshots (rule 8).
It is knowledge-service-owned and authoritative-with-provenance — a datum neither
`@paios/node-registry` (a control-plane routing directory keyed to one node kind,
carrying credential lifecycle) nor `@paios/session-directory` (session→node
routing) models — and it references a node by opaque token only, importing **no**
`@paios/identity` credential material (rule 4). Schema/contract and bounded
catalog only: no retrieval index, full-text/vector store, ingestion pipeline,
graph engine, database, network, socket, or clock (rule 9).
`@paios/worktree-lifecycle` (M5.2, rule 9 justified)
is a pure, node-owned contract for ephemeral per-task Git worktrees — stable
path-independent identity, a create/collide/cleanup state machine, and a
rebuildable registry — that neither the immutable `@paios/workspace-catalog`
(configured repo roots) nor the dsh-runtime-coupled `@paios/session-lifecycle`
(dsh `AgentHandle`s) models. `@paios/coding-tool-policy` (M5.3, rule 9 justified)
is a pure, node-local contract classifying coding tools onto the M2.6 privilege
tiers and gating commit/push/PR behind a fresh, worktree-bound approval — a
distinct enforcement point (node-local tool gating) that composes
`@paios/capability` (tier vocabulary) × `@paios/worktree-lifecycle` (worktree
state), keeping capability's remote-command-authorization charter and the preset's
live-composition charter intact. The experimental `triggers`,
`resident`, and `budget`
packages are available from `experiment/dsh-rc6-poc-final` but are not product
dependencies by default.
