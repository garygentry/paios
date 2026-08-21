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
`@paios/knowledge-publication`, and `@paios/coordinator`.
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
index, database, network, socket, or clock.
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
