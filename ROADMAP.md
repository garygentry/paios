# Paios implementation roadmap

This roadmap delivers the architecture in [`docs/`](./docs/) through small,
testable vertical increments. Task IDs are stable references for plans,
findings, commits, and handoffs.

Status vocabulary: `pending`, `in progress`, `blocked`, `done`, `deferred`.

## Milestone 0 — Foundation reset

**Outcome:** the repository cleanly separates canonical product work from the
experimental POC and gives a fresh agent an executable first task.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M0.1 Canonical documentation set | done | Vision, architecture, requirements, security, MVP, and roadmap agree |
| M0.2 Preserve experimental state | done | Final legacy commit `3f40802`; tag `experiment/dsh-rc6-poc-final` |
| M0.3 Archive useful evidence | done | Findings, charter, and legacy plans under `reference/experiments/dsh-rc6-poc/` |
| M0.4 Remove POC runtime baggage | done | Tracked spikes, scratch workspace, profiles, and experimental packages removed |
| M0.5 Sanitize repository | done | Tracked webhook literal removed before tag; active tree scanned for credential-like values |
| M0.6 Establish clean workspace | done | Minimal pnpm/TypeScript/vitest scaffold and CI are green |
| M0.7 Record baseline ADRs | done | ADR-0003 accepts gateway relay; ADR-0004 accepts OIDC users/devices, mTLS nodes/services, and node-local grants |

**Gate:** a new session can read `AGENTS.md` and `HANDOFF.md`, execute one task,
and run a clean validation suite without depending on the old resident POC.

## Milestone 1 — Dsh node kernel

**Outcome:** one autonomous paios node exposes a stable product-facing boundary
over pinned dsh seams.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M1.1 Dsh seam contract inventory | done | Public rc.6 session, persistence, projection, agent registry/inbox, approval, and subagent-value contracts selected and tested |
| M1.2 `@paios/node-core` | done | Private Cordis plugin proves stable node identity, per-process identity, immutable metadata, effect-scoped capabilities, bounded health, and quiescent disposal |
| M1.3 Workspace catalog | done | Private Cordis catalog proves strict explicit Git roots, stable path-independent IDs, local-only resolution, `coding@1` summaries, bounded health, and quiescent disposal |
| M1.4 Session lifecycle adapter | done | Private adapter proves stable workspace association, cold discovery, owned create/dispose/resume, conflicts, and deterministic concrete-loop recovery |
| M1.5 Dynamic coding preset | done | Workspace-scoped filesystem, shell, git, compaction, and budget policy |
| M1.6 Resident separation | done | Optional bounded resident coexists with dynamic workload sessions |
| M1.7 Restart and offline tests | done | Sessions resume and admitted work survives loss of all clients |

**Gate:** a local integration test creates a coding session, runs a bounded turn,
disposes its agent, resumes it, and proves durable history and workspace policy.

## Milestone 2 — Secure node protocol

**Outcome:** authorized clients can discover and operate a node without exposing
the stock unauthenticated web endpoint.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M2.1 Protocol specification | done | Versioned node, workspace, session, command, event, error, and descriptive capability schemas with bounds, redaction, and fail-closed compatibility |
| M2.2 Enrollment and identity | done | Stable node/user/device/service identities; enroll, rotate, revoke, expire |
| M2.3 Authenticated transport | done | Encrypted mutual authentication under ADR-0003/0004 |
| M2.4 Durable replay/live tail | done | Resume from revision with no gaps/duplicates, bounded payloads and backpressure |
| M2.5 Idempotent commands | done | Prompt/steer/interrupt/approve tolerate reconnect and retry |
| M2.6 Capability enforcement | done | Destination-node authorization for session and workspace operations |
| M2.7 Protocol test kit | done | Conformance runner usable against any node implementation |

**Gate:** a second process operates a node over the authenticated protocol,
disconnects during a turn, and reconnects from its last event revision safely.

## Milestone 3 — Thin control plane

**Outcome:** two independent nodes are discoverable through a rebuildable
session and capability directory.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M3.1 Node registry | done | Enrollment records, endpoints, versions, health, and capabilities |
| M3.2 Session directory | done | Maps session IDs to authoritative nodes without copying full logs |
| M3.3 Connection manager | done | Reconnect/backoff, stale-state semantics, and bounded subscriptions |
| M3.4 Projection store | done | Rebuildable activity/session summaries with source revisions |
| M3.5 Routing API | done | Resolve workspace/session intent to a node; no remote execution authority |
| M3.6 Control-plane-loss test | done | Nodes continue work and reconcile projections after recovery |

**Gate:** register two nodes, list their workspaces and sessions, restart the
control plane, and reconstruct an accurate directory from node data.

## Milestone 4 — Mobile-first application shell

**Outcome:** one responsive web shell connects to the control plane and operates
remote sessions across mobile and desktop.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M4.1 Dsh client-extension spike | done | Reuse the composition kernel (boot/modules/slots/renderer/atoms); replace the single-host wire and runtime; ADR-0005 |
| M4.2 Shared UI services | done | `@paios/ui-runtime`: caller context, node/session nav, connection state, event projection, and fail-closed command planning over the M3 read models |
| M4.3 Responsive conversation | done | `@paios/conversation`: a pure view-model over the M4.2 runtime — responsive layout, stream/progress/errors, reconnect and suspension state, and fail-closed prompt/steer/interrupt controls at phone widths, on the `SnapshotSource` renderer seam |
| M4.4 Device handoff | done | `@paios/conversation` handoff ticket (`deriveHandoff`/`parseHandoffTicket`/`meetsHandoffFloor`): start on mobile and continue on desktop under one node-owned event order, resuming from the M2.4 cursor with no gap/duplicate and identical controllability |
| M4.5 Approval surface | done | `@paios/conversation` `projectApprovalSurface` (+ `@paios/projection-store` `foldOpenApprovals` sibling projection): each in-flight node-owned approval shows operation tier, requested-at, and grant duration/expiry as a horizon, with a touch-friendly (composer-takeover) approve/deny gated by the existing `approval.respond` planner — a projection consumer that plans but never issues/widens a grant |
| M4.6 Installable web app | done | `@paios/ui-runtime` `appManifest` (host-free manifest + icon set), `cachePolicyFor`/`cachePolicyForResource` (fail-closed: only the static shell is cached; node-owned read models are `network-only` and authority/logs/credentials `never-store`), and `projectAppLifecycle` (suspend/resume/reconnect with `mustRederive`/`resumeFromSeq`); plus `@paios/conversation` `deepLinkFor`/`parseDeepLink` — a deep link is the URL form of the M4.4 handoff ticket, resolving to a session through the same routing/continuity seams and carrying no authority |
| M4.7 Notification adapter | done | `@paios/projection-store` `foldNotifications`/`projectNotifications` (a redacted sibling projection: completion/approval/failure signals keyed by source `seq`, a bounded most-recent tray, order-independent, cleared on rebuild) + `getNotifications`; `@paios/ui-runtime` `ActivityView.getNotifications`/`projectSessionNotifications`; and `@paios/conversation` `projectNotificationFeed` — a per-session adapter with an acknowledgment cursor (idempotent delivery across reconnect) and `mustRederive`, holding no authority and carrying no message/error body, credential, fingerprint, address, or requestId — safe to hand to a later out-of-band push transport |
| M4.8 Accessibility and mobile matrix | done | `@paios/conversation` `projectAccessibilityView` — a pure projection over the M4.3 `ConversationView` (+ optional M4.7 `NotificationFeed`): responsive focus order, per-control keyboard/touch operability equal to the M4.3 enabled gate (with the 44px touch target and mirrored `aria-disabled` reason), ARIA landmark roles/reading order, redaction-safe accessible names (verb + operation tier), an approval composer-takeover focus move (`managedFocus`), and one priority-ordered screen-reader `announcement`; fail-closed and holding no authority. Proves the mobile matrix (touch/keyboard operability, focus order + names at phone/desktop, announcements, and the suspension/reconnect/device-handoff cross-product) offline with no DOM/React/screen reader |

**Gate:** the same active remote session is fully controllable on mobile and
desktop, including reconnect and an approval, without desktop-only steps.
**Status: MET — Milestone 4 is fully complete (all of M4.1–M4.8 done).**

## Milestone 5 — Remote coding vertical slice

**Outcome:** the main MVP coding scenario works end to end against a repository
on a remote node.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M5.1 Coding workspace plugin | done | `@paios/ui-runtime` coding read contracts (`projectWorkspaceContext`/`projectDiffSummary`/`projectTestStatus` over node-owned snapshots — opaque `pathId`s, change/outcome counts, never content/hunk/output; optional `workspaces`/`coding` seams on `UiRuntimeViews`) + `projectRepoSelection` (repos with M3.1 reachability, coding sessions with M3.2 routability); `@paios/conversation` `projectCodingWorkspace` composing selection + the M4.3 `ConversationView` + the three panels in the `details` region (phone `sheet`/desktop `panel`, conversation primary). Projection-consumer, fail-closed, holds no execution authority; mobile matrix via the M4.8 accessibility contract. No new package (rule 9), event, or toolchain bump |
| M5.2 Worktree lifecycle | done | `@paios/worktree-lifecycle` — a pure, node-owned contract for isolated per-task Git worktrees. Stable, path-independent identity derived from `(workspaceId, taskId)` (idempotent create + deterministic recovery; distinct tasks ⇒ distinct worktrees/branches/paths — isolation); a `planned → active → releasing → removed` (+ `failed`) state machine; collision rules (same-task idempotent reuse, `identity-mismatch` fail-close, no silent reuse mid-teardown); cleanup on dispose/failure with terminal re-request as a fresh epoch under the stable id; `WorktreePlan` (create/remove/reuse) carrying only opaque ids the node maps to a path locally (never relayed); and `foldWorktreeRegistry` / `WorktreeManager.fromRecords` — a node-owned registry rebuildable from records (order-independent, fail-closed). Path-free, holds no execution authority, needs no control plane/UI. New package (rule 9 justified), no dsh dependency, no event, no toolchain bump |
| M5.3 Coding tool policy | done | `@paios/coding-tool-policy` — a pure, node-local contract classifying coding tools onto the M2.6 privilege tiers and gating commit/push/PR. Inspect/edit/test (`read`/`git-inspect`/`write`/`edit`/`test`) are node-authorized inside an **active** M5.2 worktree; commit/push/PR map to `repository.publish` at the `publish` tier and require a fresh, worktree-bound approval (M2.6 `ApprovalFreshnessState`). Every tool is worktree-bound (isolation — a non-active/unknown worktree denies `worktree-inactive`; approval never rescues it). `authorizeCodingTool` is a pure, fail-closed decision (composes capability's tier vocabulary × worktree-lifecycle state via seams) that executes nothing, grants nothing, and weakens no enforcement (rule 5). New package (rule 9 justified — a distinct enforcement point keeping capability's and the preset's charters intact), no dsh dependency, no event, no toolchain bump |
| M5.4 Structured activity | done | `@paios/ui-runtime` `projectToolActivity` over a node-owned tool-activity snapshot → a bounded, redaction-safe `ToolActivityView` (opaque `activityId`/`pathId`, `kind`/`phase` enums, `seq`, timestamps — never a tool argument, output, content, hunk, or path; the M5.3 gate rides as the `awaiting-approval` phase), seq-ordered/order-independent/single-source/fail-closed, on the optional `CodingContextView.getActivity` seam; `@paios/conversation` `projectCodingWorkspace` embeds the `activity` feed in the M4.3 `details` region (phone `sheet`/desktop `panel`, conversation primary), dropping a mismatched-session/node snapshot. **Decision: node-owned snapshot, not a new protocol event** (M2.1 deliberately excludes tool results; the snapshot refreshes per revision as a `network-only` read; a streaming event stays future protocol work). Projection-consumer, holds no execution authority; mobile matrix via M4.8. No new package (rule 9), no event, no toolchain bump |
| M5.5 Mobile-to-desktop scenario | done | The first six steps of `docs/mvp.md` reproduced as one deterministic, offline, integrated scenario test (`tests/mobile-to-desktop-scenario.test.ts`, M3.6/M4.4 style) composing real seam instances — no new package (rule 9), event, or toolchain bump. A single node-owned event order + coding snapshots advance to a higher revision **while the mobile is disconnected** (M3.6 precedent); both devices fold the same order and converge byte-identically (M3.4/M4.4). Step 1 authenticated enrollment via M2.2/M2.3 (`validateNodePeer`, `paios-node-protocol@1` only — rule 6); step 2 phone discovery via M4.2 `projectRepoSelection`; step 3 a durable node-owned session + an active isolated M5.2 worktree as the workspace-scoped agent; step 4 a planned `session.prompt` + the M5.4 activity feed + M5.1 diff/test panels, with **no host-wide privilege** proven by M5.3 (`authorizeCodingTool` allows inspect/edit/test in the active worktree, denies commit/push/PR `approval-required`); step 5 node autonomy records the result during the disconnect (M2.4/rule 3); step 6 desktop replay-then-live with no gap/duplicate via M2.4 + M4.4 handoff. Holds no execution authority; leaks nothing node-owned |
| M5.6 Failure recovery | done | Node/UI/process interruption produces explicit, recoverable outcomes, demonstrated as one deterministic, offline, integrated scenario test (`tests/failure-recovery.test.ts`, M3.6/M5.5 style) hardening the same six-step flow — no new package (rule 9), event, ADR, dsh dependency, or toolchain bump. Four faults each resolve to a typed, bounded, recoverable outcome: (1) a **node crash/restart mid-turn** rebuilds the worktree registry (`WorktreeManager.fromRecords`) and session projection (`projectActivitySummary`) byte-identically from node-owned records/events — same `active` worktree/`generation`, same cursor, identical coding panels (rules 3, 8); (2) a **UI/control-plane loss** lets node A advance its own order while a reconnecting device cold-replays with no gap/duplicate (M2.4/M3.3, byte-identical to a one-shot consumer); (3) a **command interruption/retry** is idempotent — a retry has an identical `canonicalCommandDigest` (dedup ⇒ no duplicate message), a conflicting reuse is an explicit `conflict`, and an interrupt yields an explicit typed `interrupted`/`cancelled` closed value (M2.5, built through the public `parseSessionCommandValue` schema — the sqlite store is not instantiated); (4) a **worktree teardown failure** drives the explicit terminal `failed` state with a bounded reason (never a leaked git error), every coding tool then denies `worktree-inactive` (rule 5 — approval never rescues it), and recovery is a fresh epoch (new `generation`) under the stable id that re-activates and re-admits tools, with a crash-mid-`releasing` variant recovering as `releasing`. Holds no execution authority; leaks nothing node-owned |

**Gate:** remote coding works as a coherent product flow, not a collection of
manual dsh commands.
**Status: MET — Milestone 5 is fully complete (all of M5.1–M5.6 done).**

## Milestone 6 — Shared knowledge and bounded coordination

**Outcome:** a coding session can use shared homelab context and obtain one
provenance-rich result from another node.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M6.1 Shared entity schema | done | `@paios/shared-entities` — a pure, deterministic, offline schema/contract for the shared knowledge plane: a discriminated `SharedEntity` over six kinds (`node`/`workspace`/`repo`/`service`/`project`/`document`) with bounded typed fields and typed opaque-id references (relationships without a graph engine), plus **provenance** (`sourceNodeId` + `sourceRevision` + `observedAt`) on every record. `projectSharedEntity` is the single source of truth (a strict, fail-closed `invalid-source` projection → a frozen record); `SharedEntityCatalog` ingests/rebuilds by source revision (max wins, order-independent, atomic, capacity-bounded; `source-conflict`/`provenance-conflict` fail-closed) and is rebuildable byte-identically from node snapshots with the catalog discarded (rule 8). Structural redaction is guaranteed (no field for content/URL/path/branch/address/port/credential/fingerprint/key/log); the shared plane references a node by opaque token only and imports **no** `@paios/identity` credential material (rule 4). `freshnessOf` reports stale/future-dated context; reserved `classification: 'shared'` (M6.5) and `lifecycle: published/withdrawn` tombstone (M6.6) leave room without a schema break. New package (rule 9 justified — a knowledge-service-owned, provenance-carrying, multi-kind inventory neither the node registry nor the session directory models), no dsh dependency, no event, no retrieval/index/vector engine, no toolchain bump |
| M6.2 Explicit publication | done | `@paios/knowledge-publication` — a pure, deterministic, offline, node-owned contract turning a source node's **explicit selection** of one documentation collection into bounded, provenance-stamped M6.1 `document` reference records. A `LocalDocument` inventory carries shared fields (documentId, collectionId, title, node/workspace refs, opaque `contentDigest`) and **local-only** `byteSize`/`localPathId` that never cross; `publishCollection` emits only the shell + a **coarse `sizeClass`** bucket + provenance, and is a **pure function** (identical inputs ⇒ byte-identical snapshots + a node-owned rebuildable `PublicationManifest`, order-independent). Publication is **opt-in and fail-closed** (rule 5): an unselected document is never published (default unpublished), and a selected id absent from the inventory (`unknown-document`), from another collection (`collection-mismatch`), or duplicated (`invalid-selection`) fails closed. Content, exact size, path, and index stay **local** (rule 4); every emitted shell is round-tripped through M6.1's `projectSharedEntity`, so nothing invalid or leak-shaped can cross. `classification: 'shared'` only (M6.5 widens); emits `published` records only (M6.6 adds the `withdrawn` tombstone). New package (rule 9 justified — the source-node publisher holds the local inventory + publish policy that `@paios/shared-entities` deliberately models none of), no dsh dependency, no event, no index/hash/filesystem, no toolchain bump |
| M6.3 Search and freshness | done | `@paios/shared-entities` `src/search.ts` (new module, no new package — the read-side of the same catalog datum, M4.5/M4.7 precedent) — `searchSharedEntities(catalog, request)`: a pure, deterministic, offline **metadata/full-text query** over the shared catalog. **Authorization before retrieval** (rule 5): a `CallerScope` of cleared `classification`s filters candidates before they are returned, an empty scope returns nothing (default deny; M6.5 widens the scope). **Full-text without an index** (rule 9): every query term must appear (AND, case-insensitive substring) in a record's `title`/`label` — a deterministic containment test, no index/vector/ranking engine. Every `SearchHit` carries **provenance + source revision + a `freshness` verdict** (rule 8); a stale record is returned **and labelled stale**, never silently current; `withdrawn` tombstones are never hits. Bounded + fail-closed (`invalid-query`), `truncated` reported (no silent cap), a hit is the redacted M6.1 shell + a freshness enum only — no content, token, or grant (rules 4, 5). Extracted `isFreshnessWindow` so a malformed window fails closed even on an empty match. No new package, no dsh dependency, no event, no toolchain bump |
| M6.4 Coordinator tools | done | `@paios/coordinator` — a pure, deterministic, offline contract to **discover a source, delegate one bounded request, and collect the result**, composing M6.3 search + M3.5 routing + M2.6 capability tiers. `planDelegation(hit, params, resolve, options)` derives the source `(nodeId, workspaceId)` from a search hit, resolves it via an injected `RouteResolver` (M3.5 `resolveRoute` through `routeResolverFor`), and forms one **bounded, read-only** `DelegationRequest` (tier may be only `observe` = `PRIVILEGE_TIERS[0]`; broader ⇒ `tier-too-broad`) — a `planned`/`not-delegable`/`unroutable` result, never inventing a mapping, never carrying an endpoint/address. `collectResult` validates a destination-produced result **binds** to the request (`requestId`, `sourceNodeId`) and carries provenance (`sourceSessionId`/`sourceRevision`) with an effective policy no broader than read-only (`request-mismatch`/`effect-overreach` fail closed). `deriveTaskRecord` yields a `CrossNodeTaskRecord` of **node-local references only** (no summary body/log), and `CoordinationLedger` rebuilds records by `requestId` (order-independent, fail-closed). The coordinator **forms and collects, never executes or grants** — the destination independently authorizes (M6.5); the answer stays on the source node (rules 4, 5, 8). New package (rule 9 justified — the cross-node task record is a control-plane datum no existing package models), no dsh dependency, no event, no remote execution/scheduler/agent hierarchy, no toolchain bump |
| M6.5 Destination authorization | done | `@paios/delegation-authorization` — a pure, deterministic, offline contract for the **destination node** to **independently approve the scope** of one bounded cross-node delegation against its OWN local policy and **record an audit trail**, composing the M2.6 tier/audit vocabulary (no new engine, rule 9). The destination **decides and records; the coordinator only carried the request** — the M6.4 `DelegationRequest` is **input, never trusted**: `authorizeDelegation(rawRequest, peerNodeId, policy, decidedAt)` re-parses it with the destination's OWN `destinationRequestSchema` (accepting **any** `PrivilegeTier`, not M6.4's `observe`-literal) precisely so an over-broad tier becomes an auditable `scope-too-broad` **deny** rather than being trusted (rule 5). A `DestinationPolicy` seam (the M2.6 `LocalPolicy` style) supplies `recognizesPeer` (a **local** check, not centralized credentials — rule 4), `sharingCeiling` (max shareable tier, or `undefined` ⇒ `entity-unavailable`), and `isSharingEnabled`; the delegating **peer node id** comes from the authenticated transport (M2.2/M2.3), passed explicitly. An **allow** yields `EffectivePolicy { tier, resource: entityRef }` — read-only tier capped by the policy ceiling (`minTier`, never widened) and scoped to **exactly the referenced entity**, narrower than the target workspace (knowledge.md: "a shared summary does not grant access to its underlying source"). Every decision — allow **and every deny** (`audience-mismatch`/`peer-unrecognized`/`scope-too-broad`/`entity-unavailable`/`policy-denied`) — is returned **as data** with a **bounded, redaction-safe** `DelegationAuditEntry` (ids/enums/timestamps only — no question text, summary, content, address, credential, or grant); only structural misuse it cannot key throws `invalid-input`. `DelegationAuditTrail` rebuilds entries by `requestId` (order-independent, idempotent, fail-closed `audit-conflict`/`capacity`), so the node-local audit is rebuildable after loss (rules 4, 8). It **executes nothing and issues no signed grant** — the `EffectivePolicy` is a scope decision, not a credential; `@paios/coordinator` does not depend on it (no cycle), and a type-only `DelegationRequest` compat assertion proves it authorizes exactly the M6.4 shape. New package (rule 9 justified — a distinct destination-side enforcement point + node-owned audit datum that neither the coordinator nor capability models), no dsh dependency, no event, no toolchain bump |
| M6.6 Revocation/deletion | done | `@paios/knowledge-publication` `src/withdrawal.ts` (new module, **no new package** — the M6.3 same-datum precedent: the source-node publisher that emits `published` records is exactly the owner that emits the `withdrawn` tombstone, the counterpart of `publishCollection`) — a source node's **explicit withdrawal** of a previously published record, propagated **predictably by revision through a tombstone** rather than best-effort cache expiry (knowledge.md). `withdrawCollection(published, selection)` takes the node's **kept published `DocumentSnapshot`s** (not the live inventory — so revocation works even when the underlying document is deleted locally) and emits `withdrawn` tombstones **reusing the exact published shell** (title/digest/sizeClass — all fields that already crossed), flipping only `lifecycle` and stamping a **higher** provenance revision; every tombstone is guarded by `projectSharedEntity` (rules 4, 8). The withdraw revision must **strictly supersede** each published record's revision or it throws `stale-withdrawal` — a tombstone that could not win in the catalog is refused at the source, so **no resurrection** holds both at emission and at the catalog's monotonic max-revision reconciliation. Pure/deterministic (order-independent, byte-identical), fail-closed (`unknown-document`/`collection-mismatch`/`invalid-selection`/`stale-withdrawal`/`invalid-source`). The **read-side already existed, reserved for M6.6**: `SharedEntityCatalog` retains the tombstone and reconciles by revision, M6.3 `searchSharedEntities` already excludes `withdrawn` tombstones, and a catalog-backed M6.5 `sharingCeiling` yields `entity-unavailable` — so the whole chain invalidates predictably from node data alone, with **no event bus, replicated log, or cache TTL** (rule 9). No dsh dependency, no protocol event, no toolchain bump |
| M6.7 MVP integration | done | Steps seven through ten of `docs/mvp.md` reproduced as one deterministic, offline, integrated scenario test (`tests/mvp-integration-scenario.test.ts`, M5.5/M5.6 style) composing real seam instances across **two nodes** (A coding, B knowledge) and **two devices** — **no new package** (rule 9), event, ADR, dsh dependency, or toolchain bump. **Step 7 consult+delegate:** node B `publishCollection`s a homelab collection into the M6.1 `SharedEntityCatalog`; the session `searchSharedEntities` (M6.3, `shared` scope) finds the runbook with provenance + a `fresh` verdict (empty scope ⇒ nothing, authorize-before-retrieve); the coordinator `planDelegation`s ONE bounded `observe`-tier request routed to node B via M3.5 (`tier-too-broad` refused), node B **independently** `authorizeDelegation`s on its OWN `DestinationPolicy` (scope narrowed to exactly the entity; can DENY `peer-unrecognized`/`entity-unavailable`) and records a `DelegationAuditTrail` entry, and node A `collectResult`s the provenance-stamped result. **Step 8 display:** the outcome carries node/session provenance (`targetNodeId`/`sourceNodeId`/`sourceSessionId`/`sourceRevision`) and an effective policy **that IS node B's own M6.5 `EffectivePolicy.tier`** flowing through `DelegationResult.effectivePolicy.tier` (`collectResult` fail-closes an over-broad policy `effect-overreach`); `CoordinationLedger` records it rebuildably. **Step 9 approve:** a `commit` on node A's active M5.2 worktree needs a **fresh, worktree-bound** `repository.publish` approval granted on the phone — **single-use** (a second commit denies `approval-required`) and time-bound (`approval-stale` past its horizon); inspect/edit/test never consult it; the publish approval is DISTINCT from the delegation authorization, neither widening the other (rule 5). **Step 10 restart:** every control-plane/UI object is discarded and rebuilt **byte-identically** from node data (registry, directory, shared catalog — order-independent; ledger + node-B audit trail from kept records); both nodes stay routable and both sessions resumable directly from node-owned cursors, and the delegation re-plans+re-collects identically (rules 3, 8). Cross-cutting: node B's underlying source (local path, exact byte size), enrollment credentials, and authenticated addresses never cross; the destination is derivable from node data with no coordinator authority. Delivered a 15-test offline scenario (40 files / 472 tests) — **completing Milestone 6**. Rule 13 **applies** (M6.7 is the M6 gate) |

**Gate:** the complete MVP demonstration passes on two nodes and two devices.
**Status: MET — Milestone 6 is fully complete (all of M6.1–M6.7 done).**

## Milestone 7 — Pilot hardening

**Outcome:** the MVP can run continuously in the homelab with measured failure
behavior and a documented upgrade path.

| Task | Status | Deliverable / acceptance |
|---|---|---|
| M7.1 Service management | pending | Clean startup/shutdown, reboot survival, health checks, log retention |
| M7.2 Observability | pending | Metrics/traces/audit for node, session, task, policy, and transport state |
| M7.3 Resource governance | pending | Durable rate/token/tool/delegation budgets and backpressure |
| M7.4 Security review | pending | Threat tests in `docs/security.md`; secrets scan and recovery exercise |
| M7.5 Upgrade drill | pending | Next dsh pin upgrade through compatibility and vertical tests |
| M7.6 Third-node test | pending | Add a node without UI rebuild or topology change |
| M7.7 Second workspace type | pending | Knowledge UI validates shared platform contracts beyond coding |

**Gate:** sustained pilot operation with documented SLOs, recovery procedures,
and no architecture change required for a third node or second UI workspace.

## Beyond the MVP

Possible later tracks include richer IDE features, semantic/graph knowledge,
native mobile clients, multi-user separation, remote execution providers,
additional UI workspaces, offline/local models, and wider integrations. None is
scheduled until the MVP gates show which abstractions are genuinely needed.
