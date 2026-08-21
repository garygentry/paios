# Handoff — M3.1 node registry complete (M3 opened)

**Last updated:** 2026-08-20

## Current state

M3.1 is complete on `codex/foundation`, opening **Milestone 3 — thin control
plane**. The branch began this task clean at the M2.7 commit (which sits above
`origin/codex/foundation` at `6a30ae7`); the protected history through M2.7 was
preserved without rewriting or pushing. M3.1 is committed with a `control:`
prefix; resolve its hash from Git.

The new private `@paios/node-registry` package is a **rebuildable node
registry** — a bounded, queryable directory of node enrollment records,
reachable endpoints, protocol versions, health, and advertised capabilities that
is a **projection of node-owned data, never an authority over it**. A node keeps
operating and stays directly reachable when the registry is absent, stale, or
rebuilt from scratch (AGENTS.md rules 3, 4, 8).

## Proven contract

- **Source snapshot (node-owned).** `NodeSourceSnapshot` reuses the M2.1
  `protocolNodeSchema` (descriptor) and M2.2 `nodeIdentitySchema` (enrollment
  record) verbatim — one source of truth — plus bounded, sorted-unique,
  redaction-safe endpoints (`transport: 'paios-node-protocol@1'` + a network
  authority whose regex cannot match embedded credentials), a monotonic
  node-owned `revision`, and an `observedAt` no older than the descriptor's own
  health observation.
- **Record projection.** `projectRegistryRecord(snapshot)` is pure,
  deterministic, and frozen — the single source of truth for a record; the
  registry stores exactly its output, so anything the registry reports is
  derivable directly from the node's own snapshot without the registry. The
  record carries `source: { revision, observedAt }` so it is rebuildable and its
  staleness detectable by revision **and** age. No key, credential, token, trust
  bundle, signature, session log, or personal path is present.
- **Ingest/rebuild.** `ingest` reconciles by monotonic revision: higher ⇒
  applied, lower ⇒ `superseded` (expected, not thrown), equal+identical ⇒
  idempotent, equal+divergent ⇒ `source-conflict` (fail-closed); new node beyond
  the cap ⇒ `capacity-exceeded`; invalid ⇒ `invalid-source`. `rebuild` keeps the
  max-revision record per node, is order-independent, and atomically replaces the
  directory only if every snapshot is valid.
- **Queries.** `list()` is sorted, frozen, time-free (rebuild-comparable).
  `query({ now, maxAgeMs, capability?, health?, include? })` defaults to
  `include: 'reachable'` (**fail-closed**), excluding stale, expired, revoked,
  and future-dated sources; `include: 'all'` surfaces everything for operators.
  `reachabilityOf` is exported and pure (`revoked` → `expired` → `stale` →
  `reachable`), keeping freshness/validity separate from node health.
- **Cache seam (node autonomy).** `projectRegistryRecord(snapshot)` with no
  registry deep-equals `registry.getNode(nodeId)`. The suite discards the
  `NodeRegistry` instance and still resumes a session directly from a node's own
  snapshot, then rebuilds the pre-loss directory exactly from node data.

The reference suite (`tests/node-registry.test.ts`) covers projection
determinism/freezing, ingest applied/superseded/idempotent/conflict, capacity
and validation fail-closed (userinfo address, out-of-range port, strict extra
field, `nodeId` mismatch), capability/health queries, fail-closed exclusion of
stale/expired/revoked/future sources, rebuild-after-total-loss with
order-independence and atomic conflict handling, the registry-as-cache /
node-autonomy demonstration, and a no-secret-leak serialisation check.

M3.1 adds no session directory (M3.2), connection manager (M3.3), projection
store (M3.4), routing API (M3.5), remote execution, routing authority, UI,
scheduler, event bus, agent hierarchy, external model/credential/runtime state,
or stock dsh HTTP exposure. It imports only `@paios/protocol` and
`@paios/identity`; credentials, trust, and revocation stay node/transport owned.

## Immediate next task

**M3.2 Session directory** — map session IDs to their authoritative nodes
without copying full logs, as a rebuildable projection over the
`@paios/node-registry` directory and node-owned session descriptors (the M2.1
`protocolSessionSchema`). See the paste-ready prompt below.

## Repository state to preserve

The completed history beneath M3.1 is unchanged and must not be rewritten:

- (M3.1) `control: add rebuildable node registry` — this session
- (M2.7) `protocol: add node conformance test kit`
- `80f6219` `security: enforce destination-node capabilities` (M2.6)
- `8f47f25` `protocol: add idempotent session commands` (M2.5)
- `0e77579` `protocol: add durable session stream` (M2.4)
- `78a0559` `security: add authenticated transport` (M2.3)
- `38d908a` `identity: add enrollment state machine` (M2.2)
- `6a30ae7` `protocol: specify versioned node values` (M2.1, `origin` head)

M2.2 through M3.1 have not been pushed by this session; `origin/codex/foundation`
remains at `6a30ae7`.

## Validation

- `pnpm typecheck`: passes for root contracts and all thirteen private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 15 files, 144 tests pass (M2.7 baseline was 14 / 132)
- Targeted M3.1 evidence: 1 file, 12 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/raw-event/queue scan:
  passes; the only sensitive-looking strings are synthetic test fingerprints and
  a `user:secret@host` fixture asserting the redaction-safe address regex
  rejects embedded credentials; no private material, portable path, runtime
  state, or unbounded queue is tracked. The only lockfile change links the new
  `@paios/node-registry` workspace package with no dependency drift.

## Next session (paste-ready prompt for M3.2)

```
Continue the paios roadmap on branch codex/foundation. Execute the next task:
M3.2 — Session directory. This is the second Milestone 3 (thin control plane)
task.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules (especially rule 4 "local authority stays local",
   rule 8 "one source of truth per datum", rule 9 "keep the system small"),
   execution conventions, and commit conventions.
2. HANDOFF.md — current state; M3.1 is complete.
3. ROADMAP.md (M3.2 row + the M3 "Outcome" and "Gate" paragraphs) and
   plans/README.md ("Next plan").
4. docs/architecture/overview.md (source-of-truth table: "Node/session
   directory — Authoritative for routing only") and
   docs/architecture/session-model.md — the directory maps sessions to
   authoritative nodes and must never copy or merge node session logs; it is a
   rebuildable projection.
5. The packages it builds on: @paios/node-registry (M3.1 node directory,
   projection/ingest/rebuild/query patterns to mirror), @paios/protocol (M2.1
   protocolSessionSchema — sessionId, nodeId, workspaceId?, kind, lifecycle,
   activation, lastEventSeq), and @paios/identity.

WHAT M3.2 IS: a rebuildable session directory mapping each session ID to its one
authoritative node (session-model: "owned by exactly one node"), carrying only
routing-level session metadata (kind, lifecycle, activation, last-activity
revision) and NEVER the session event log or conversation content. It is a
PROJECTION of node-owned session descriptors, rebuildable from node data after
total loss, and must not become an authority over session lifecycle (the control
plane may cache but never drive it).

FIRST ACTION: create plans/m3.2-session-directory.md following plans/README.md's
template and the style of plans/m3.1-node-registry.md. BEFORE writing code,
specify the session-entry contract (versioned, bounded, redaction-safe; reuses
the M2.1 session descriptor; carries source revisions so it is rebuildable and
staleness detectable; references a registered node), how an entry is ingested
from a node and how the whole directory is rebuilt after loss, query/list
semantics (by node, by workspace, by lifecycle/activation) with bounds and
fail-closed staleness, and the seam proving direct session resumption does not
depend on the directory (registry/directory-loss test). Reconcile against the
M3.1 node registry (an entry's node must be resolvable) without copying node
records.

NON-GOALS (do not implement): full session log copying/merge, connection manager
(M3.3), projection store (M3.4), routing API (M3.5), remote execution, UI,
scheduler, event bus, external models/credentials/runtime state, or stock dsh
HTTP exposure. Do not fork/patch/vendor dsh internals. Do not bump the
toolchain. Keep the system small (AGENTS.md rule 9).

IMPLEMENTATION: likely a new private @paios/* package (e.g.
@paios/session-directory) exporting the entry schema, an ingest/rebuild API, and
bounded queries, with deterministic offline tests including a rebuild-after-loss
test proving the directory reconstructs from node data alone and a test proving
direct session resumption survives directory loss.

EVIDENCE & CLOSE-OUT (AGENTS.md rule 10):
- Write reference/findings/M3.2-session-directory.md
- Update ROADMAP.md (M3.2 -> done), plans/README.md, packages/README.md, and
  HANDOFF.md
- Run: pnpm typecheck, pnpm build, pnpm test (baseline is currently green:
  15 files / 144 tests). Run link checks, `git diff --check`, and the
  active-change credential/private-key/runtime/path/raw-event/queue scan.
- Commit with a conventional prefix (control: or protocol:). DO NOT rewrite or
  push existing history; M2.2–M3.1 remain unpushed local commits above
  origin/codex/foundation at 6a30ae7.

Work only on M3.2 this session.
```
