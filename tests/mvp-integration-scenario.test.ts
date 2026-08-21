import { describe, expect, it } from 'vitest'
import {
  identityStateAt,
  parseNodeIdentity,
  type NodeIdentity,
} from '../packages/identity/src/index.js'
import {
  TransportError,
  TransportTrustState,
  parseCertificateView,
  validateNodePeer,
  type CertificateView,
} from '../packages/transport/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  SharedEntityCatalog,
  searchSharedEntities,
  type SearchHit,
} from '../packages/shared-entities/src/index.js'
import {
  publishCollection,
  type DocumentSnapshot,
} from '../packages/knowledge-publication/src/index.js'
import {
  CoordinationLedger,
  READ_ONLY_TIER,
  collectResult,
  planDelegation,
  routeResolverFor,
  type CrossNodeTaskRecord,
  type DelegationRequest,
  type DelegationResult,
} from '../packages/coordinator/src/index.js'
import {
  DelegationAuditTrail,
  authorizeDelegation,
  type DestinationPolicy,
  type EffectivePolicy,
  type EntityRef,
} from '../packages/delegation-authorization/src/index.js'
import {
  authorizeCodingTool,
  type CodingPolicyDeps,
  type WorktreeGateState,
} from '../packages/coding-tool-policy/src/index.js'
import { WorktreeManager, type WorktreeState } from '../packages/worktree-lifecycle/src/index.js'
import type { ApprovalFreshnessState } from '../packages/capability/src/index.js'

// M6.7 — MVP integration (the Milestone 6 GATE). Steps SEVEN through TEN of
// docs/mvp.md, reproduced as one deterministic, offline, integrated scenario in the
// M5.5 / M5.6 style. Every seam is a REAL instance — M2.2/M2.3 identity+transport,
// the M3.1/M3.2/M3.5 control plane, M6.2 publishCollection, M6.1 SharedEntityCatalog,
// M6.3 searchSharedEntities, M6.4 planDelegation/collectResult/CoordinationLedger,
// M6.5 authorizeDelegation/DelegationAuditTrail, and the M5.2/M5.3 worktree + coding
// policy with an M2.6 expiring approval. No dsh runtime, network, socket, timer, or
// wall clock; opaque IDs and injected timestamps throughout.
//
// A COMPOSITION PROOF, not new surface (rule 9): steps 7–10 are already covered by
// shipped seams, so M6.7 wires them and demonstrates the acceptance — it invents no
// package, event, or engine.
//
// The two-node spine:
//   node A (coding) owns the session and gates step 9's local commit;
//   node B (knowledge) PUBLISHES the shared collection and, as the delegation
//   DESTINATION, INDEPENDENTLY authorizes the read (M6.5) and produces the result.

// ---------------------------------------------------------------------------
// Deterministic clock layout. Enrollment credentials are fresh at `now`.
// ---------------------------------------------------------------------------
const enrolledAt = '2026-08-21T11:00:00.000Z'
const certStart = '2026-08-21T11:00:00.000Z'
const observedAt = '2026-08-21T12:00:00.000Z'
const now = '2026-08-21T12:00:30.000Z'
const nodeExpiry = '2026-08-22T10:00:00.000Z' // 23h credential lifetime (≤ 24h cap)
const maxAgeMs = 60_000
const routingOptions = { now, maxAgeMs }

const NODE_A = 'node_alpha'
const NODE_B = 'node_bravo'
const SESSION_A = 'session_code' // node A's coding session (steps 1–6 carried this)
const SESSION_B = 'session_knowledge' // node B's local knowledge agent session
const WS_REPO_A = 'ws_fixture_repo' // node A's coding workspace
const WS_KNOWLEDGE_B = 'ws_homelab_notes' // node B's knowledge workspace
const TASK_A = 'task_fixture'
const rootA = fingerprint(100)

// The collection node B publishes, and the one runbook document the session asks about.
const COLLECTION = 'collection_homelab'
const RUNBOOK_DOC = 'doc_backup_runbook'
const OTHER_DOC = 'doc_network_map'

// Node B's LOCAL-ONLY source that must NEVER cross into the shared plane.
const LOCAL_PATH = 'path_nas_runbook_donotleak' // an opaque local path map token
const LOCAL_BYTES = 424_242 // the exact byte size (only its coarse sizeClass may cross)
const SIGNATURE = 'valid-signature-value'

// The bounded question the session delegates, and the bounded answer node B returns.
// These are the deliberately-SHARED Q&A — not a leak of node B's underlying source.
const QUESTION = 'What is the homelab NAS backup schedule and retention?'
const ANSWER = 'Nightly at 02:00; 14 daily snapshots retained, then weekly for a quarter.'

const REQUEST_ID = 'req_delegation_1'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// ---------------------------------------------------------------------------
// STEP-1 CARRYOVER — M2.2 enrollment identities + M2.3 authenticated transport.
// Steps 1–6 (M5.5) already enrolled both nodes; M6.7 re-establishes node B's
// authenticated peer identity because it is the source of the M6.5 `peerNodeId`.
// ---------------------------------------------------------------------------
function nodeIdentity(nodeId: string, seed: number): NodeIdentity {
  return parseNodeIdentity({
    identityVersion: 1,
    kind: 'node',
    nodeId,
    fingerprint: fingerprint(seed),
    keyGeneration: 1,
    enrolledAt,
    credentialExpiresAt: nodeExpiry,
    lifecycle: 'active',
    revocationEpoch: 1,
  })
}

function nodeCertificate(nodeId: string, seed: number, overrides: Record<string, unknown> = {}): CertificateView {
  return parseCertificateView({
    transportVersion: 1,
    profile: 'node@1',
    principalId: nodeId,
    keyGeneration: 1,
    fingerprint: fingerprint(seed),
    issuerKeyId: 'root_a',
    audience: 'paios.node-protocol',
    notBefore: certStart,
    notAfter: nodeExpiry,
    ...overrides,
  })
}

function sharedTrust(): TransportTrustState {
  const verifier = { verify: (keyId: string, _v: string, sig: string) => keyId === 'root_a' && sig === SIGNATURE }
  const state = new TransportTrustState(verifier)
  state.acceptTrustBundle({ transportVersion: 1, trustDomainId: 'paios_test', generation: 1, active: { keyId: 'root_a', fingerprint: rootA } })
  state.acceptRevocationStatus({
    transportVersion: 1, trustDomainId: 'paios_test', signerKeyId: 'root_a', epoch: 4,
    issuedAt: certStart, nextUpdate: '2026-08-21T18:00:00.000Z', revoked: [], signature: SIGNATURE,
  }, now)
  return state
}

const ENROLLED = [
  { nodeId: NODE_A, seed: 1 },
  { nodeId: NODE_B, seed: 2 },
] as const

// ---------------------------------------------------------------------------
// The node registry snapshots — the M2.2 identity + the AUTHENTICATED node
// transport endpoint (rule 6: never a stock unauthenticated dsh HTTP url).
// ---------------------------------------------------------------------------
function nodeSnapshot(nodeId: string, seed: number): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId, fingerprint: fingerprint(seed),
      keyGeneration: 1, enrolledAt, credentialExpiresAt: nodeExpiry, lifecycle: 'active', revocationEpoch: 1,
    },
    descriptor: {
      protocolVersion: 1, nodeId, label: `Node ${nodeId}`, lifecycle: 'alive', health: 'alive',
      observedAt, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${nodeId.replace(/_/g, '-')}.internal:8443` }],
    revision: 1, observedAt,
  }
}

// Node A's coding session and node B's knowledge session. Node B's session binds
// WS_KNOWLEDGE_B so M3.5 routing can resolve that workspace to node B.
function codingSessionSnapshot(): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: SESSION_A, nodeId: NODE_A, workspaceId: WS_REPO_A, kind: 'coding',
      createdAt: '2026-08-21T11:00:00.000Z', lastActivityAt: '2026-08-21T12:00:05.000Z',
      lifecycle: 'open', activation: 'live', activity: 'idle', lastEventSeq: 5,
    },
    revision: 2, observedAt: now,
  }
}
function knowledgeSessionSnapshot(): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: SESSION_B, nodeId: NODE_B, workspaceId: WS_KNOWLEDGE_B, kind: 'knowledge',
      createdAt: '2026-08-21T11:00:00.000Z', lastActivityAt: '2026-08-21T11:45:00.000Z',
      lifecycle: 'open', activation: 'live', activity: 'idle', lastEventSeq: 7,
    },
    revision: 1, observedAt: now,
  }
}
// Node B's own session revision, the provenance stamped onto its result.
const NODE_B_REVISION = 7

// ---------------------------------------------------------------------------
// Node B's LOCAL documentation inventory (M6.2). `byteSize`/`localPathId` are
// LOCAL-ONLY — publication emits only the shell + a coarse sizeClass.
// ---------------------------------------------------------------------------
function localDocument(documentId: string, title: string, seed: number): Record<string, unknown> {
  return {
    documentId,
    collectionId: COLLECTION,
    nodeId: NODE_B,
    workspaceId: WS_KNOWLEDGE_B,
    title,
    contentDigest: seed.toString(16).padStart(40, '0'),
    byteSize: LOCAL_BYTES,
    localPathId: LOCAL_PATH,
  }
}
const NODE_B_INVENTORY = [
  localDocument(RUNBOOK_DOC, 'Homelab NAS backup runbook', 0xabc),
  localDocument(OTHER_DOC, 'Homelab network map', 0xdef),
]
// The explicit publish selection (M6.2 is opt-in): both docs of the collection.
const PUBLICATION_SELECTION = {
  collectionId: COLLECTION,
  publish: [RUNBOOK_DOC, OTHER_DOC],
  classification: 'shared' as const,
  provenance: { sourceNodeId: NODE_B, sourceRevision: NODE_B_REVISION, observedAt },
}

// Node B publishes its collection; the snapshots are node-owned and rebuildable.
function nodeBPublication(): readonly DocumentSnapshot[] {
  return publishCollection(NODE_B_INVENTORY, PUBLICATION_SELECTION).snapshots
}

// The shared, node-owned control plane: both nodes registered, both sessions in the
// directory, and the shared catalog seeded from node B's publication.
function controlPlane(): {
  nodes: NodeRegistry
  sessions: SessionDirectory
  catalog: SharedEntityCatalog
} {
  const nodes = new NodeRegistry()
  for (const { nodeId, seed } of ENROLLED) nodes.ingest(nodeSnapshot(nodeId, seed))
  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(codingSessionSnapshot())
  sessions.ingest(knowledgeSessionSnapshot())
  const catalog = new SharedEntityCatalog()
  for (const snapshot of nodeBPublication()) catalog.ingest(snapshot)
  return { nodes, sessions, catalog }
}

// ---------------------------------------------------------------------------
// Node B's DESTINATION policy (M6.5): a LOCAL check, not a central credential
// store. It recognizes node A as a peer and shares the runbook at the read-only
// ceiling; everything else is unavailable.
// ---------------------------------------------------------------------------
const policyB: DestinationPolicy = {
  nodeId: NODE_B,
  recognizesPeer: peerNodeId => peerNodeId === NODE_A,
  sharingCeiling: (peerNodeId, ref) =>
    peerNodeId === NODE_A && ref.entityId === RUNBOOK_DOC ? READ_ONLY_TIER : undefined,
  isSharingEnabled: () => true,
}

// Node B runs the authorized read and returns a bounded, provenance-stamped result.
// Its `effectivePolicy.tier` IS the M6.5 EffectivePolicy tier (step 8's effective policy).
function nodeBResult(effective: EffectivePolicy, producedAt: string): Record<string, unknown> {
  return {
    coordinationVersion: 1,
    requestId: REQUEST_ID,
    sourceNodeId: NODE_B,
    sourceSessionId: SESSION_B,
    sourceRevision: NODE_B_REVISION,
    producedAt,
    summary: ANSWER,
    effectivePolicy: { tier: effective.tier },
  }
}

// Run the full step-7 delegation over a live control plane, returning every artifact
// the later steps and reconstruction assert over.
function runDelegation(cp: ReturnType<typeof controlPlane>): {
  hit: SearchHit
  request: DelegationRequest
  decisionAudit: ReturnType<typeof authorizeDelegation>
  result: DelegationResult
  record: CrossNodeTaskRecord
} {
  // Consult: the session searches the shared collection under a `shared` scope.
  const search = searchSharedEntities(cp.catalog, {
    scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'backup runbook',
  })
  const hit = search.hits.find(h => h.entity.entityId === RUNBOOK_DOC)!

  // Delegate: form one bounded, read-only request to node B (M6.4 + M3.5 routing).
  const plan = planDelegation(
    hit,
    { requestId: REQUEST_ID, question: QUESTION, issuedAt: now, tier: READ_ONLY_TIER },
    routeResolverFor({ nodes: cp.nodes, sessions: cp.sessions }),
    routingOptions,
  )
  if (plan.status !== 'planned') throw new Error(`expected planned, got ${plan.status}`)
  const request = plan.request

  // Node B INDEPENDENTLY authorizes on its OWN policy (the peer id comes from the
  // authenticated transport). The coordinator's request is input, never trusted.
  const decision = authorizeDelegation(request, NODE_A, policyB, now)
  if (decision.decision !== 'allow') throw new Error(`expected allow, got ${decision.code}`)

  // Node B produces the result; node A collects it (binding + provenance validated).
  const outcome = collectResult(request, nodeBResult(decision.effectivePolicy, now), now)
  return { hit, request, decisionAudit: decision, result: outcome.result, record: outcome.record }
}

// ---------------------------------------------------------------------------
// Node A's step-9 publishing gate: an active M5.2 worktree + an M2.6 expiring,
// single-use publish approval granted on the phone.
// ---------------------------------------------------------------------------
function activeWorktree(): { manager: WorktreeManager; id: string } {
  const manager = new WorktreeManager()
  const { worktree } = manager.request({ workspaceId: WS_REPO_A, taskId: TASK_A, at: observedAt })
  manager.activate(worktree.worktreeId, now)
  return { manager, id: worktree.worktreeId }
}

// A fresh, worktree-bound `repository.publish` approval that EXPIRES AFTER USE: it is
// `fresh` until the commit consumes it (then `absent`), and `stale` past its horizon.
// This is the M2.6 ApprovalFreshnessState the M5.3 policy consults — the "grant
// expires after use" requirement made concrete.
class ExpiringApproval {
  private consumed = false
  constructor(private readonly grantedAt: string, private readonly expiresAt: string) {}
  consume(): void { this.consumed = true }
  status(at: string): ApprovalFreshnessState {
    if (this.consumed) return 'absent'
    const t = Date.parse(at)
    if (t < Date.parse(this.grantedAt)) return 'absent'
    if (t >= Date.parse(this.expiresAt)) return 'stale'
    return 'fresh'
  }
}

function policyDeps(manager: WorktreeManager, approval: ExpiringApproval): CodingPolicyDeps {
  return {
    worktreeStateOf(worktreeId): WorktreeGateState | undefined {
      const state: WorktreeState | undefined = manager.summaryOf(worktreeId)?.state
      return state
    },
    publishApprovalStatus(_worktreeId, at) { return approval.status(at) },
  }
}

const APPROVAL_HORIZON = '2026-08-21T12:05:30.000Z' // 5 minutes after the grant at `now`

// ===========================================================================
// STEP 7 — consult the shared collection and delegate one bounded read-only question
// ===========================================================================
describe('M6.7 step 7 — consult shared knowledge and delegate one bounded read-only question', () => {
  it('the session finds the runbook in the shared collection with provenance + a fresh verdict', () => {
    const cp = controlPlane()
    const search = searchSharedEntities(cp.catalog, {
      scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'backup runbook',
    })
    const hit = search.hits.find(h => h.entity.entityId === RUNBOOK_DOC)
    expect(hit).toBeDefined()
    expect(hit!.entity.kind).toBe('document')
    // Provenance (rule 8) + a freshness verdict travel with every hit.
    expect(hit!.entity.provenance).toMatchObject({ sourceNodeId: NODE_B, sourceRevision: NODE_B_REVISION })
    expect(hit!.freshness).toBe('fresh')
    // Authorization-before-retrieval (rule 5): an empty scope returns nothing.
    const denied = searchSharedEntities(cp.catalog, { scope: { classifications: [] }, now, maxAgeMs, text: 'backup' })
    expect(denied.hits).toHaveLength(0)
  })

  it('the coordinator plans ONE bounded, read-only request routed to node B — never broader', () => {
    const cp = controlPlane()
    const { request } = runDelegation(cp)
    expect(request.target.nodeId).toBe(NODE_B)
    expect(request.target.workspaceId).toBe(WS_KNOWLEDGE_B)
    expect(request.entityRef).toEqual({ entityId: RUNBOOK_DOC, kind: 'document' })
    expect(request.tier).toBe(READ_ONLY_TIER)
    // A broader tier is refused at planning — the coordinator forms only read-only.
    const hit = searchSharedEntities(cp.catalog, { scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'backup runbook' })
      .hits.find(h => h.entity.entityId === RUNBOOK_DOC)!
    expect(() => planDelegation(
      hit, { requestId: 'req_x', question: QUESTION, issuedAt: now, tier: 'publish' },
      routeResolverFor({ nodes: cp.nodes, sessions: cp.sessions }), routingOptions,
    )).toThrowError(/tier-too-broad/)
  })

  it('node B INDEPENDENTLY authorizes the read on its OWN policy and records an audit entry', () => {
    const cp = controlPlane()
    const { request, decisionAudit } = runDelegation(cp)
    expect(decisionAudit.decision).toBe('allow')
    if (decisionAudit.decision !== 'allow') return
    // The scope narrows to EXACTLY the referenced entity at the read-only tier —
    // never the workspace or its underlying source (knowledge.md).
    expect(decisionAudit.effectivePolicy).toEqual({ tier: READ_ONLY_TIER, resource: { entityId: RUNBOOK_DOC, kind: 'document' } })

    // The decision is recorded in a rebuildable, node-local audit trail (rule 8).
    const trail = new DelegationAuditTrail()
    trail.record(decisionAudit.audit)
    expect(trail.get(request.requestId)!.decision).toBe('allow')

    // Node B can DENY (security stays on): an unrecognized peer or an unshared entity.
    const unknownPeer = authorizeDelegation(request, 'node_stranger', policyB, now)
    expect(unknownPeer.decision).toBe('deny')
    if (unknownPeer.decision === 'deny') expect(unknownPeer.code).toBe('peer-unrecognized')
    const otherRef: EntityRef = { entityId: OTHER_DOC, kind: 'document' }
    const unshared = authorizeDelegation({ ...request, entityRef: otherRef }, NODE_A, policyB, now)
    expect(unshared.decision).toBe('deny')
    if (unshared.decision === 'deny') expect(unshared.code).toBe('entity-unavailable')
  })
})

// ===========================================================================
// STEP 8 — display the remote result with node/session provenance + effective policy
// ===========================================================================
describe('M6.7 step 8 — the collected remote result carries provenance and effective policy', () => {
  it('the result binds to the request, carries node/session provenance, and the answer', () => {
    const { request, result } = runDelegation(controlPlane())
    expect(result.requestId).toBe(request.requestId)
    expect(result.sourceNodeId).toBe(NODE_B)
    expect(result.sourceSessionId).toBe(SESSION_B)
    expect(result.sourceRevision).toBe(NODE_B_REVISION)
    // The bounded answer is the deliberately-shared datum the UI displays.
    expect(result.summary).toBe(ANSWER)
  })

  it('the displayed effective policy IS node B’s independent M6.5 decision, no broader than read-only', () => {
    const { request, decisionAudit, result, record } = runDelegation(controlPlane())
    if (decisionAudit.decision !== 'allow') throw new Error('expected allow')
    // The effective policy the UI shows flows straight from the destination's decision.
    expect(result.effectivePolicy.tier).toBe(decisionAudit.effectivePolicy.tier)
    expect(result.effectivePolicy.tier).toBe(READ_ONLY_TIER)
    // The task record the UI renders carries node/session provenance as references only.
    expect(record).toMatchObject({
      requestId: REQUEST_ID, targetNodeId: NODE_B, sourceSessionId: SESSION_B,
      sourceRevision: NODE_B_REVISION, tier: READ_ONLY_TIER, status: 'collected',
    })
    // collectResult fail-closes an over-broad effective policy (defense in depth).
    expect(() => collectResult(
      request, { ...(result as unknown as Record<string, unknown>), effectivePolicy: { tier: 'publish' } }, now,
    )).toThrowError(/effect-overreach/)
  })

  it('the outcome is recorded in a rebuildable coordination ledger (node-local reference)', () => {
    const { record } = runDelegation(controlPlane())
    const ledger = new CoordinationLedger()
    expect(ledger.ingest(record).status).toBe('applied')
    expect(ledger.get(REQUEST_ID)!.targetNodeId).toBe(NODE_B)
    // Re-ingesting the identical record is idempotent — no duplicate display entry.
    expect(ledger.ingest(record).status).toBe('duplicate')
  })
})

// ===========================================================================
// STEP 9 — a mobile approval for one separately authorized commit; expires after use
// ===========================================================================
describe('M6.7 step 9 — a separately authorized, expiring mobile approval gates the local commit', () => {
  it('inspect/edit/test run under node authority; commit needs the fresh publish approval', () => {
    const { manager, id } = activeWorktree()
    const approval = new ExpiringApproval(now, APPROVAL_HORIZON)
    const deps = policyDeps(manager, approval)
    // Read-only + node-authorized coding tools never consult the approval.
    for (const tool of ['read', 'git-inspect', 'write', 'edit', 'test'] as const) {
      expect(authorizeCodingTool({ tool, worktreeId: id, at: now }, deps).allowed).toBe(true)
    }
    // The commit is the separately authorized publishing action — gated on the approval.
    expect(authorizeCodingTool({ tool: 'commit', worktreeId: id, at: now }, deps).allowed).toBe(true)
  })

  it('the grant EXPIRES AFTER USE: a second commit is denied approval-required', () => {
    const { manager, id } = activeWorktree()
    const approval = new ExpiringApproval(now, APPROVAL_HORIZON)
    const deps = policyDeps(manager, approval)

    // The phone grants the approval; the node authorizes and performs ONE commit,
    // consuming the single-use grant.
    const first = authorizeCodingTool({ tool: 'commit', worktreeId: id, at: now }, deps)
    expect(first.allowed).toBe(true)
    approval.consume() // the commit used the grant

    // A second commit finds no fresh grant — it is denied, not silently re-authorized.
    const second = authorizeCodingTool({ tool: 'commit', worktreeId: id, at: now }, deps)
    expect(second.allowed).toBe(false)
    expect(second.code).toBe('approval-required')
  })

  it('the grant also expires by time horizon (stale), and never rescues an inactive worktree', () => {
    const { manager, id } = activeWorktree()
    const approval = new ExpiringApproval(now, APPROVAL_HORIZON)
    const deps = policyDeps(manager, approval)
    // Past the horizon the approval is stale — the commit is denied approval-stale.
    const late = authorizeCodingTool({ tool: 'commit', worktreeId: id, at: '2026-08-21T12:06:00.000Z' }, deps)
    expect(late.code).toBe('approval-stale')
    // Isolation (rule 5): a fresh approval never rescues an unknown/inactive worktree.
    const fresh = policyDeps(manager, new ExpiringApproval(now, APPROVAL_HORIZON))
    expect(authorizeCodingTool({ tool: 'commit', worktreeId: 'wt-0000000000000000', at: now }, fresh).code).toBe('worktree-inactive')
  })

  it('the publish approval is DISTINCT from the delegation authorization — neither widens the other', () => {
    // The M6.5 delegation authorization (read node B) and the step-9 publish approval
    // (write a commit on node A) are two independent grants. The delegation's
    // read-only EffectivePolicy authorizes no local commit; the commit approval
    // authorizes no cross-node read.
    const { decisionAudit } = runDelegation(controlPlane())
    if (decisionAudit.decision !== 'allow') throw new Error('expected allow')
    expect(decisionAudit.effectivePolicy.tier).toBe(READ_ONLY_TIER)
    const { manager, id } = activeWorktree()
    // With NO publish approval, the commit is denied even though the delegation allowed.
    const noApproval = policyDeps(manager, new ExpiringApproval(APPROVAL_HORIZON, APPROVAL_HORIZON)) // never fresh at `now`
    expect(authorizeCodingTool({ tool: 'commit', worktreeId: id, at: now }, noApproval).allowed).toBe(false)
  })
})

// ===========================================================================
// STEP 10 — restart the UI/control plane; both nodes + the session reconstruct
// ===========================================================================
describe('M6.7 step 10 — restart the control plane; both nodes and the session reconstruct from node data', () => {
  it('the registry, directory, and shared catalog rebuild byte-identically from node-owned snapshots', () => {
    const before = controlPlane()
    // Snapshot the pre-restart projections.
    const nodesBefore = [NODE_A, NODE_B].map(id => JSON.stringify(before.nodes.getNode(id)))
    const sessionsBefore = [SESSION_A, SESSION_B].map(id => JSON.stringify(before.sessions.getSession(id)))
    const catalogBefore = JSON.stringify(before.catalog.list())

    // RESTART: every control-plane/UI object is discarded. Rebuild from node data —
    // registry from node snapshots, directory from session snapshots, catalog from
    // node B's publication (re-derived deterministically), order-independent.
    const nodes = new NodeRegistry()
    for (const { nodeId, seed } of [...ENROLLED].reverse()) nodes.ingest(nodeSnapshot(nodeId, seed))
    const sessions = new SessionDirectory({ nodes })
    sessions.ingest(knowledgeSessionSnapshot())
    sessions.ingest(codingSessionSnapshot())
    const catalog = new SharedEntityCatalog()
    catalog.rebuild([...nodeBPublication()].reverse())

    expect([NODE_A, NODE_B].map(id => JSON.stringify(nodes.getNode(id)))).toEqual(nodesBefore)
    expect([SESSION_A, SESSION_B].map(id => JSON.stringify(sessions.getSession(id)))).toEqual(sessionsBefore)
    expect(JSON.stringify(catalog.list())).toBe(catalogBefore)
  })

  it('both nodes stay routable and both sessions resumable directly from node data (rules 3, 8)', () => {
    const cp = controlPlane()
    // Node A's coding session remains routable to node A on its OWN authenticated endpoint.
    const routeA = routeResolverFor({ nodes: cp.nodes, sessions: cp.sessions })(
      { routingVersion: 1, target: 'session', sessionId: SESSION_A }, routingOptions,
    )
    expect(routeA.outcome).toBe('routable')
    expect(routeA.nodeId).toBe(NODE_A)
    // Node B's knowledge workspace remains routable to node B.
    const routeB = routeResolverFor({ nodes: cp.nodes, sessions: cp.sessions })(
      { routingVersion: 1, target: 'workspace', workspaceId: WS_KNOWLEDGE_B, node: NODE_B }, routingOptions,
    )
    expect(routeB.outcome).toBe('routable')
    expect(routeB.nodeId).toBe(NODE_B)
    // Both sessions are resumable directly from the node-owned descriptor cursor.
    expect(cp.sessions.getSession(SESSION_A)!.lastEventSeq).toBe(5)
    expect(cp.sessions.getSession(SESSION_B)!.lastEventSeq).toBe(7)
  })

  it('the delegation ledger and node B’s audit trail rebuild from kept records after loss', () => {
    const { record, decisionAudit } = runDelegation(controlPlane())
    if (decisionAudit.decision !== 'allow') throw new Error('expected allow')

    const ledger = new CoordinationLedger(); ledger.ingest(record)
    const trail = new DelegationAuditTrail(); trail.record(decisionAudit.audit)
    const ledgerBefore = JSON.stringify(ledger.list())
    const trailBefore = JSON.stringify(trail.list())

    // RESTART: rebuild both node-local stores from their kept records, byte-identically.
    const rebuiltLedger = new CoordinationLedger(); rebuiltLedger.rebuild([record])
    const rebuiltTrail = new DelegationAuditTrail(); rebuiltTrail.rebuild([decisionAudit.audit])
    expect(JSON.stringify(rebuiltLedger.list())).toBe(ledgerBefore)
    expect(JSON.stringify(rebuiltTrail.list())).toBe(trailBefore)

    // The delegation itself re-plans + re-collects identically against the rebuilt plane —
    // the flow does not depend on the control plane's continuity (rule 3).
    const replayed = runDelegation(controlPlane())
    expect(JSON.stringify(replayed.record)).toBe(JSON.stringify(record))
  })
})

// ===========================================================================
// Cross-cutting — no leak, no added authority (rules 4, 5, 8)
// ===========================================================================
describe('M6.7 — the whole scenario leaks nothing node-owned and adds no authority', () => {
  it('node B’s underlying source (local path, exact size, digest secret), credentials, and addresses never cross', () => {
    const cp = controlPlane()
    const { request, result, record, decisionAudit } = runDelegation(cp)
    const blob = [
      JSON.stringify(cp.catalog.list()),
      JSON.stringify(searchSharedEntities(cp.catalog, { scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'homelab' })),
      JSON.stringify(request),
      JSON.stringify(result),
      JSON.stringify(record),
      JSON.stringify(decisionAudit),
    ].join('|')
    // Node B's LOCAL-ONLY source never leaves the node (rule 4): not the path map,
    // not the exact byte size.
    for (const sentinel of ['donotleak', String(LOCAL_BYTES)]) {
      expect(blob).not.toContain(sentinel)
    }
    // No enrollment credential / fingerprint / authenticated address crosses.
    for (const sentinel of ['sha256:', '.internal:8443', SIGNATURE]) {
      expect(blob).not.toContain(sentinel)
    }
    expect(blob).not.toMatch(/\/home\/|\/Users\/|\/var\//)
  })

  it('every enrolled node is authenticated and the destination is derivable from node data alone', () => {
    const trust = sharedTrust()
    for (const { nodeId, seed } of ENROLLED) {
      const identity = nodeIdentity(nodeId, seed)
      expect(identityStateAt(identity, now)).toBe('active')
      const context = validateNodePeer({
        certificate: nodeCertificate(nodeId, seed), identity,
        intendedNodeId: nodeId, connectionId: `connection_${nodeId}`, now, trust,
      })
      expect(context).toMatchObject({ peerKind: 'node', peerId: nodeId })
    }
    // An impersonating peer is rejected (rule 5).
    expect(() => validateNodePeer({
      certificate: nodeCertificate(NODE_B, 2, { principalId: 'node_impostor' }), identity: nodeIdentity(NODE_B, 2),
      intendedNodeId: NODE_B, connectionId: 'connection_x', now, trust,
    })).toThrow(TransportError)

    // The delegation destination (node B) is derivable from the registry + directory
    // with no coordinator authority: routing carries only node B's own endpoints.
    const nodes = new NodeRegistry(); nodes.ingest(nodeSnapshot(NODE_B, 2))
    expect(nodes.getNode(NODE_B)!.endpoints[0]!.transport).toBe('paios-node-protocol@1')
  })
})
