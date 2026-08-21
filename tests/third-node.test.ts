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
import { resolveRoute } from '../packages/routing/src/index.js'
import {
  SharedEntityCatalog,
  searchSharedEntities,
} from '../packages/shared-entities/src/index.js'
import { publishCollection } from '../packages/knowledge-publication/src/index.js'
import {
  READ_ONLY_TIER,
  collectResult,
  planDelegation,
  routeResolverFor,
} from '../packages/coordinator/src/index.js'
import {
  DelegationAuditTrail,
  authorizeDelegation,
  type DestinationPolicy,
  type EffectivePolicy,
} from '../packages/delegation-authorization/src/index.js'
import {
  parseCallerContext,
  projectUiSnapshot,
  type CallerContext,
  type ConnectionView,
  type ActivityView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'

// M7.6 — third-node test. "Add a node without UI rebuild or topology change" (the
// M7-gate clause "no architecture change required for a third node"). A deterministic,
// offline, integrated scenario in the M3.6 / M6.7 composition-proof style (rule 9: NO
// new package/surface) that adds a THIRD node C to the shipped two-node fixtures.
//
// Thesis (rules 8, 9): the control plane and UI are N-agnostic PROJECTIONS of
// node-owned records. There is no central topology — no fixed node list, cluster
// membership, or hardcoded-2 structure. Node C enters through the SAME ingest path as
// A and B, producing records of the SAME shape; projectUiSnapshot maps over
// views.nodes.list()/views.sessions.list(), so a third node APPENDS a nav entry and
// never changes the structure. No dsh runtime, network, socket, timer, or wall clock.

// ---------------------------------------------------------------------------
// Deterministic clock layout (the M6.7 horizon: fresh at `now`).
// ---------------------------------------------------------------------------
const enrolledAt = '2026-08-21T11:00:00.000Z'
const certStart = '2026-08-21T11:00:00.000Z'
const observedAt = '2026-08-21T12:00:00.000Z'
const now = '2026-08-21T12:00:30.000Z'
const nodeExpiry = '2026-08-22T10:00:00.000Z'
const maxAgeMs = 60_000
const routingOptions = { now, maxAgeMs }
const snapshotOptions = { now, maxAgeMs }

const SIGNATURE = 'valid-signature-value'
const rootFingerprint = fingerprint(100)

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// ---------------------------------------------------------------------------
// A node's spec: its enrollment seed, its sessions, and an optional shared
// documentation collection it publishes. The control-plane builder is
// parameterized by a LIST of these — never hardcoded to two — so "no topology
// change" is structural: A, B, and C all enter through the identical path.
// ---------------------------------------------------------------------------
interface SessionSpec {
  readonly sessionId: string
  readonly workspaceId: string
  readonly kind: 'coding' | 'knowledge'
  readonly lastEventSeq: number
}
interface DocSpec {
  readonly documentId: string
  readonly title: string
  readonly seed: number
}
interface PublicationSpec {
  readonly collectionId: string
  readonly workspaceId: string
  readonly sourceRevision: number
  readonly docs: readonly DocSpec[]
  readonly localPath: string
  readonly localBytes: number
}
interface NodeSpec {
  readonly nodeId: string
  readonly seed: number
  readonly sessions: readonly SessionSpec[]
  readonly publication?: PublicationSpec
}

// Node A — a coding node (owns a repo coding session).
const NODE_A: NodeSpec = {
  nodeId: 'node_alpha',
  seed: 1,
  sessions: [{ sessionId: 'session_alpha_code', workspaceId: 'ws_alpha_repo', kind: 'coding', lastEventSeq: 5 }],
}
// Node B — a knowledge node (publishes a collection; owns a knowledge session).
const NODE_B: NodeSpec = {
  nodeId: 'node_bravo',
  seed: 2,
  sessions: [{ sessionId: 'session_bravo_notes', workspaceId: 'ws_bravo_notes', kind: 'knowledge', lastEventSeq: 7 }],
  publication: {
    collectionId: 'collection_bravo', workspaceId: 'ws_bravo_notes', sourceRevision: 7,
    docs: [{ documentId: 'doc_bravo_runbook', title: 'Bravo NAS backup runbook', seed: 0xabc }],
    localPath: 'path_bravo_donotleak', localBytes: 424_242,
  },
}
// Node C — THE THIRD NODE. A new homelab node added later: a coding node that ALSO
// shares a runbook (a knowledge session bound to its notes workspace makes that
// runbook a delegation destination). It enters every plane exactly like A and B.
const NODE_C: NodeSpec = {
  nodeId: 'node_charlie',
  seed: 3,
  sessions: [
    { sessionId: 'session_charlie_code', workspaceId: 'ws_charlie_repo', kind: 'coding', lastEventSeq: 4 },
    { sessionId: 'session_charlie_notes', workspaceId: 'ws_charlie_notes', kind: 'knowledge', lastEventSeq: 3 },
  ],
  publication: {
    collectionId: 'collection_charlie', workspaceId: 'ws_charlie_notes', sourceRevision: 3,
    docs: [{ documentId: 'doc_charlie_runbook', title: 'Charlie GPU host runbook', seed: 0xc0f }],
    localPath: 'path_charlie_donotleak', localBytes: 515_151,
  },
}

const TWO_NODES: readonly NodeSpec[] = [NODE_A, NODE_B]
const THREE_NODES: readonly NodeSpec[] = [NODE_A, NODE_B, NODE_C]

// ---------------------------------------------------------------------------
// Node-owned snapshot builders (the M6.7 shape). Every node/session/document
// record is produced by the SAME function regardless of how many nodes exist.
// ---------------------------------------------------------------------------
function nodeSnapshot(spec: NodeSpec): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId: spec.nodeId, fingerprint: fingerprint(spec.seed),
      keyGeneration: 1, enrolledAt, credentialExpiresAt: nodeExpiry, lifecycle: 'active', revocationEpoch: 1,
    },
    descriptor: {
      protocolVersion: 1, nodeId: spec.nodeId, label: `Node ${spec.nodeId}`, lifecycle: 'alive', health: 'alive',
      observedAt, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${spec.nodeId.replace(/_/g, '-')}.internal:8443` }],
    revision: 1, observedAt,
  }
}

function sessionSnapshot(nodeId: string, session: SessionSpec): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: session.sessionId, nodeId, workspaceId: session.workspaceId, kind: session.kind,
      createdAt: '2026-08-21T11:00:00.000Z', lastActivityAt: '2026-08-21T12:00:05.000Z',
      lifecycle: 'open', activation: 'live', activity: 'idle', lastEventSeq: session.lastEventSeq,
    },
    revision: 1, observedAt: now,
  }
}

function publicationInventory(spec: NodeSpec): readonly Record<string, unknown>[] {
  const pub = spec.publication!
  return pub.docs.map(doc => ({
    documentId: doc.documentId, collectionId: pub.collectionId, nodeId: spec.nodeId, workspaceId: pub.workspaceId,
    title: doc.title, contentDigest: doc.seed.toString(16).padStart(40, '0'),
    byteSize: pub.localBytes, localPathId: pub.localPath,
  }))
}

function publicationSnapshots(spec: NodeSpec) {
  const pub = spec.publication!
  return publishCollection(publicationInventory(spec), {
    collectionId: pub.collectionId,
    publish: pub.docs.map(d => d.documentId),
    classification: 'shared',
    provenance: { sourceNodeId: spec.nodeId, sourceRevision: pub.sourceRevision, observedAt },
  }).snapshots
}

// ---------------------------------------------------------------------------
// The N-agnostic control-plane builder. The ONLY difference between the two-node
// and three-node planes is the length of `specs`.
// ---------------------------------------------------------------------------
interface ControlPlane {
  nodes: NodeRegistry
  sessions: SessionDirectory
  catalog: SharedEntityCatalog
}
function controlPlane(specs: readonly NodeSpec[], order?: (s: readonly NodeSpec[]) => readonly NodeSpec[]): ControlPlane {
  const ordered = order ? order(specs) : specs
  const nodes = new NodeRegistry()
  for (const spec of ordered) nodes.ingest(nodeSnapshot(spec))
  const sessions = new SessionDirectory({ nodes })
  for (const spec of ordered) for (const session of spec.sessions) sessions.ingest(sessionSnapshot(spec.nodeId, session))
  const catalog = new SharedEntityCatalog()
  for (const spec of ordered) if (spec.publication) for (const snap of publicationSnapshots(spec)) catalog.ingest(snap)
  return { nodes, sessions, catalog }
}

// The UI read surface (M4.2). connections/activity are empty stubs — the "no UI
// rebuild" proof is about the nav/session structure, which derives purely from the
// registry + directory lists.
function uiViews(cp: ControlPlane): UiRuntimeViews {
  const connections: ConnectionView = { getConnection: () => undefined, getSubscription: () => undefined }
  const activity: ActivityView = { getSummary: () => undefined, getOpenApprovals: () => undefined, getNotifications: () => undefined }
  return { nodes: cp.nodes, sessions: cp.sessions, connections, activity, routing: { nodes: cp.nodes, sessions: cp.sessions } }
}
const caller: CallerContext = parseCallerContext({
  uiRuntimeVersion: 1, userId: 'user_gary', deviceId: 'device_phone', requestId: 'req_0001',
})

// ---------------------------------------------------------------------------
// M2.2/M2.3 identity + transport helpers (the M6.7 shape), so node C is a
// first-class AUTHENTICATED peer, not a trusted-by-topology entry.
// ---------------------------------------------------------------------------
function nodeIdentity(spec: NodeSpec): NodeIdentity {
  return parseNodeIdentity({
    identityVersion: 1, kind: 'node', nodeId: spec.nodeId, fingerprint: fingerprint(spec.seed),
    keyGeneration: 1, enrolledAt, credentialExpiresAt: nodeExpiry, lifecycle: 'active', revocationEpoch: 1,
  })
}
function nodeCertificate(spec: NodeSpec, overrides: Record<string, unknown> = {}): CertificateView {
  return parseCertificateView({
    transportVersion: 1, profile: 'node@1', principalId: spec.nodeId, keyGeneration: 1, fingerprint: fingerprint(spec.seed),
    issuerKeyId: 'root_a', audience: 'paios.node-protocol', notBefore: certStart, notAfter: nodeExpiry, ...overrides,
  })
}
function sharedTrust(): TransportTrustState {
  const verifier = { verify: (keyId: string, _v: string, sig: string) => keyId === 'root_a' && sig === SIGNATURE }
  const state = new TransportTrustState(verifier)
  state.acceptTrustBundle({ transportVersion: 1, trustDomainId: 'paios_test', generation: 1, active: { keyId: 'root_a', fingerprint: rootFingerprint } })
  state.acceptRevocationStatus({
    transportVersion: 1, trustDomainId: 'paios_test', signerKeyId: 'root_a', epoch: 4,
    issuedAt: certStart, nextUpdate: '2026-08-21T18:00:00.000Z', revoked: [], signature: SIGNATURE,
  }, now)
  return state
}

// Node C's OWN destination policy (M6.5): a LOCAL check, not a central credential
// store. It recognizes node A as a peer and shares its runbook at the read-only
// ceiling; everything else is unavailable.
const CHARLIE_DOC = 'doc_charlie_runbook'
const policyC: DestinationPolicy = {
  nodeId: 'node_charlie',
  recognizesPeer: peerNodeId => peerNodeId === 'node_alpha',
  sharingCeiling: (peerNodeId, ref) => (peerNodeId === 'node_alpha' && ref.entityId === CHARLIE_DOC ? READ_ONLY_TIER : undefined),
  isSharingEnabled: () => true,
}
function charlieResult(effective: EffectivePolicy): Record<string, unknown> {
  return {
    coordinationVersion: 1, requestId: 'req_to_charlie', sourceNodeId: 'node_charlie',
    sourceSessionId: 'session_charlie_notes', sourceRevision: 3, producedAt: now,
    summary: 'GPU host reboots nightly; models re-pinned from the local cache.',
    effectivePolicy: { tier: effective.tier },
  }
}

// ===========================================================================
// NO TOPOLOGY CHANGE — the control plane is an N-agnostic projection
// ===========================================================================
describe('M7.6 — a third node needs no topology change', () => {
  it('node C enters via the identical ingest path; the record SHAPE is invariant with 2 vs 3 nodes', () => {
    const cp2 = controlPlane(TWO_NODES)
    const cp3 = controlPlane(THREE_NODES)

    // Only the COUNT grows — no schema field, no special case.
    expect(cp2.nodes.list().map(r => r.nodeId)).toEqual(['node_alpha', 'node_bravo'])
    expect(cp3.nodes.list().map(r => r.nodeId)).toEqual(['node_alpha', 'node_bravo', 'node_charlie'])

    // Every registry record has the SAME keys — C's record is shaped like A's and B's.
    const keysOf = (record: unknown) => Object.keys(record as object).sort()
    const nodeKeys = cp3.nodes.list().map(keysOf)
    expect(nodeKeys[2]).toEqual(nodeKeys[0])
    expect(nodeKeys[2]).toEqual(nodeKeys[1])

    // The existing A/B records are BYTE-IDENTICAL whether or not C exists.
    expect(JSON.stringify(cp3.nodes.getNode('node_alpha'))).toBe(JSON.stringify(cp2.nodes.getNode('node_alpha')))
    expect(JSON.stringify(cp3.nodes.getNode('node_bravo'))).toBe(JSON.stringify(cp2.nodes.getNode('node_bravo')))

    // C's directory entries have the SAME shape as A's; only the count grows.
    const sessionKeys = cp3.sessions.list().map(keysOf)
    expect(new Set(sessionKeys.map(k => k.join(',')))).toEqual(new Set([sessionKeys[0]!.join(',')]))
    expect(cp3.sessions.list().length).toBe(cp2.sessions.list().length + NODE_C.sessions.length)
  })

  it('C’s session and workspace route to C with the same-shaped decision as A and B — no new mapping', () => {
    const cp = controlPlane(THREE_NODES)
    const views = { nodes: cp.nodes, sessions: cp.sessions }

    const decisions = [
      resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_alpha_code' }, routingOptions),
      resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_charlie_code' }, routingOptions),
    ]
    // The routing decision for C is the same SHAPE as for A, resolving to C's own node.
    expect(Object.keys(decisions[0]!).sort()).toEqual(Object.keys(decisions[1]!).sort())
    expect(decisions[1]).toMatchObject({ outcome: 'routable', nodeId: 'node_charlie' })
    const ws = resolveRoute(views, { routingVersion: 1, target: 'workspace', workspaceId: 'ws_charlie_repo' }, routingOptions)
    expect(ws).toMatchObject({ outcome: 'routable', nodeId: 'node_charlie' })
  })
})

// ===========================================================================
// NO UI REBUILD — the UI read model is structurally invariant
// ===========================================================================
describe('M7.6 — a third node needs no UI rebuild', () => {
  it('projectUiSnapshot has the same structure for 2 and 3 nodes; C’s entry only APPENDS', () => {
    const snap2 = projectUiSnapshot(uiViews(controlPlane(TWO_NODES)), caller, snapshotOptions)
    const snap3 = projectUiSnapshot(uiViews(controlPlane(THREE_NODES)), caller, snapshotOptions)

    // Identical top-level structure — the UI binds the same snapshot shape.
    expect(Object.keys(snap3).sort()).toEqual(Object.keys(snap2).sort())
    expect(snap3.uiRuntimeVersion).toBe(snap2.uiRuntimeVersion)

    // The third node APPENDS one nav entry; the existing A/B entries are byte-identical.
    expect(snap2.nodes.map(n => n.nodeId)).toEqual(['node_alpha', 'node_bravo'])
    expect(snap3.nodes.map(n => n.nodeId)).toEqual(['node_alpha', 'node_bravo', 'node_charlie'])
    expect(JSON.stringify(snap3.nodes.filter(n => n.nodeId !== 'node_charlie'))).toBe(JSON.stringify(snap2.nodes))

    // C's nav entry has EXACTLY the same keys as A's — no new UI field.
    expect(Object.keys(snap3.nodes[2]!).sort()).toEqual(Object.keys(snap3.nodes[0]!).sort())

    // The same holds for the session navigation: C's sessions only append, and the
    // A/B session entries are byte-identical across 2 vs 3 nodes.
    const charlieSessions = new Set(['session_charlie_code', 'session_charlie_notes'])
    expect(JSON.stringify(snap3.sessions.filter(s => !charlieSessions.has(s.sessionId)))).toBe(JSON.stringify(snap2.sessions))
    expect(snap3.sessions.length).toBe(snap2.sessions.length + NODE_C.sessions.length)
  })
})

// ===========================================================================
// THIRD NODE IS A FIRST-CLASS AUTHENTICATED PEER (M2.2 / M2.3 / M3.1 / M3.5)
// ===========================================================================
describe('M7.6 — the third node is a first-class authenticated peer', () => {
  it('C enrolls and validates as a peer exactly like A and B; an impostor is rejected', () => {
    const trust = sharedTrust()
    for (const spec of THREE_NODES) {
      expect(identityStateAt(nodeIdentity(spec), now)).toBe('active')
      const context = validateNodePeer({
        certificate: nodeCertificate(spec), identity: nodeIdentity(spec),
        intendedNodeId: spec.nodeId, connectionId: `connection_${spec.nodeId}`, now, trust,
      })
      expect(context).toMatchObject({ peerKind: 'node', peerId: spec.nodeId })
    }
    // Security stays on for the new node too (rule 5): an impersonating C is rejected.
    expect(() => validateNodePeer({
      certificate: nodeCertificate(NODE_C, { principalId: 'node_impostor' }), identity: nodeIdentity(NODE_C),
      intendedNodeId: 'node_charlie', connectionId: 'connection_x', now, trust,
    })).toThrow(TransportError)
  })
})

// ===========================================================================
// THIRD NODE PARTICIPATES IN THE KNOWLEDGE/COORDINATION PLANE AS A PEER (M6.1–M6.5)
// ===========================================================================
describe('M7.6 — the third node is a peer in the knowledge/coordination plane', () => {
  it('C publishes into the same shared catalog; search finds both B’s and C’s runbooks', () => {
    const cp = controlPlane(THREE_NODES)
    const hits = searchSharedEntities(cp.catalog, { scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'runbook' }).hits
    const ids = new Set(hits.map(h => h.entity.entityId))
    expect(ids.has('doc_bravo_runbook')).toBe(true)
    expect(ids.has('doc_charlie_runbook')).toBe(true)
    // Each hit carries its own node's provenance — C's runbook is provenance-stamped to C.
    const charlieHit = hits.find(h => h.entity.entityId === CHARLIE_DOC)!
    expect(charlieHit.entity.provenance).toMatchObject({ sourceNodeId: 'node_charlie', sourceRevision: 3 })
  })

  it('a coordinator on A delegates a bounded read-only request to C; C authorizes on its OWN policy', () => {
    const cp = controlPlane(THREE_NODES)
    const hit = searchSharedEntities(cp.catalog, { scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'GPU host' })
      .hits.find(h => h.entity.entityId === CHARLIE_DOC)!

    // The destination C is derived from node data (the hit's provenance + M3.5 routing) —
    // no coordinator authority, no invented mapping.
    const plan = planDelegation(
      hit, { requestId: 'req_to_charlie', question: 'When does the GPU host reboot?', issuedAt: now, tier: READ_ONLY_TIER },
      routeResolverFor({ nodes: cp.nodes, sessions: cp.sessions }), routingOptions,
    )
    expect(plan.status).toBe('planned')
    if (plan.status !== 'planned') return
    expect(plan.request.target.nodeId).toBe('node_charlie')
    expect(plan.request.target.workspaceId).toBe('ws_charlie_notes')

    // C INDEPENDENTLY authorizes on its own policy; the scope narrows to exactly its entity.
    const decision = authorizeDelegation(plan.request, 'node_alpha', policyC, now)
    expect(decision.decision).toBe('allow')
    if (decision.decision !== 'allow') return
    expect(decision.effectivePolicy).toEqual({ tier: READ_ONLY_TIER, resource: { entityId: CHARLIE_DOC, kind: 'document' } })

    // A collects the provenance-stamped result; the effective policy IS C's decision.
    const outcome = collectResult(plan.request, charlieResult(decision.effectivePolicy), now)
    expect(outcome.result.sourceNodeId).toBe('node_charlie')
    expect(outcome.result.effectivePolicy.tier).toBe(READ_ONLY_TIER)
    expect(outcome.record).toMatchObject({ targetNodeId: 'node_charlie', tier: READ_ONLY_TIER, status: 'collected' })

    // Security stays on: C DENIES an unrecognized peer, and its audit is rebuildable.
    const denied = authorizeDelegation(plan.request, 'node_stranger', policyC, now)
    expect(denied.decision).toBe('deny')
    if (denied.decision === 'deny') expect(denied.code).toBe('peer-unrecognized')
    const trail = new DelegationAuditTrail()
    trail.record(decision.audit)
    expect(trail.get(plan.request.requestId)!.decision).toBe('allow')
  })
})

// ===========================================================================
// CONTROL-PLANE LOSS WITH THREE NODES (M3.6 generalized)
// ===========================================================================
describe('M7.6 — control-plane loss rebuilds byte-identically with three nodes', () => {
  it('registry, directory, and catalog rebuild from node data alone, order-independent', () => {
    const live = controlPlane(THREE_NODES)
    const registryBefore = JSON.stringify(live.nodes.list())
    const directoryBefore = JSON.stringify(live.sessions.list())
    const catalogBefore = JSON.stringify(live.catalog.list())

    // TOTAL LOSS: rebuild from node-owned snapshots in REVERSED order.
    const reversed = (s: readonly NodeSpec[]) => [...s].reverse()
    const nodes = new NodeRegistry()
    nodes.rebuild(reversed(THREE_NODES).map(nodeSnapshot))
    const sessions = new SessionDirectory({ nodes })
    sessions.rebuild(reversed(THREE_NODES).flatMap(spec => spec.sessions.map(s => sessionSnapshot(spec.nodeId, s))))
    const catalog = new SharedEntityCatalog()
    catalog.rebuild(reversed(THREE_NODES).filter(s => s.publication).flatMap(publicationSnapshots))

    expect(JSON.stringify(nodes.list())).toBe(registryBefore)
    expect(JSON.stringify(sessions.list())).toBe(directoryBefore)
    expect(JSON.stringify(catalog.list())).toBe(catalogBefore)
  })

  it('routing over the rebuilt three-node plane resolves every session identically', () => {
    const before = controlPlane(THREE_NODES)
    const beforeViews = { nodes: before.nodes, sessions: before.sessions }
    const allSessions = THREE_NODES.flatMap(spec => spec.sessions.map(s => s.sessionId))
    const beforeDecisions = allSessions.map(id =>
      resolveRoute(beforeViews, { routingVersion: 1, target: 'session', sessionId: id }, routingOptions))

    const after = controlPlane(THREE_NODES, s => [...s].reverse())
    const afterViews = { nodes: after.nodes, sessions: after.sessions }
    for (let i = 0; i < allSessions.length; i++) {
      expect(resolveRoute(afterViews, { routingVersion: 1, target: 'session', sessionId: allSessions[i]! }, routingOptions))
        .toEqual(beforeDecisions[i])
    }
  })
})

// ===========================================================================
// NODE AUTONOMY FOR C (rule 3) — independent of A, B, and the control plane
// ===========================================================================
describe('M7.6 — the third node is autonomous of the others and the control plane', () => {
  it('with A, B, and the control plane discarded, C alone stays routable and rebuildable', () => {
    // A "control plane" containing ONLY node C — the others are gone entirely.
    const soloC = controlPlane([NODE_C])
    const views = { nodes: soloC.nodes, sessions: soloC.sessions }

    // C's coding session still resolves to C from C's own data alone.
    expect(resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_charlie_code' }, routingOptions))
      .toMatchObject({ outcome: 'routable', nodeId: 'node_charlie' })

    // C's session is resumable directly from its own descriptor cursor (rule 3).
    expect(soloC.sessions.getSession('session_charlie_code')!.lastEventSeq).toBe(4)

    // C's shared runbook is re-derivable from C's own publication, byte-identically to
    // its entry in the full three-node catalog — C owns its data.
    const fromThree = controlPlane(THREE_NODES).catalog.list().filter(e => e.entityId === CHARLIE_DOC)
    const fromSolo = soloC.catalog.list().filter(e => e.entityId === CHARLIE_DOC)
    expect(JSON.stringify(fromSolo)).toBe(JSON.stringify(fromThree))
  })
})

// ===========================================================================
// NO LEAK / NO ADDED AUTHORITY (rules 4, 5, 8)
// ===========================================================================
describe('M7.6 — adding the third node leaks nothing node-owned and adds no authority', () => {
  it('the 3-node UI snapshot, catalog, and delegation artifacts carry no local source, credential, or address', () => {
    const cp = controlPlane(THREE_NODES)
    const hit = searchSharedEntities(cp.catalog, { scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'GPU host' })
      .hits.find(h => h.entity.entityId === CHARLIE_DOC)!
    const plan = planDelegation(
      hit, { requestId: 'req_to_charlie', question: 'When does the GPU host reboot?', issuedAt: now, tier: READ_ONLY_TIER },
      routeResolverFor({ nodes: cp.nodes, sessions: cp.sessions }), routingOptions,
    )
    if (plan.status !== 'planned') throw new Error('expected planned')
    const decision = authorizeDelegation(plan.request, 'node_alpha', policyC, now)
    if (decision.decision !== 'allow') throw new Error('expected allow')

    // (a) The CROSS-NODE artifacts (shared catalog + the delegation request/decision that
    // travel between nodes) carry nothing node-private — not C's local source, not a
    // credential/fingerprint, and not even C's authenticated address (M6.4 carries no
    // endpoint; the destination is derived from node data, never relayed).
    const crossNodeBlob = [
      JSON.stringify(cp.catalog.list()),
      JSON.stringify(plan.request),
      JSON.stringify(decision),
    ].join('|')
    for (const sentinel of ['donotleak', String(NODE_C.publication!.localBytes), 'path_charlie',
      'sha256:', '.internal:8443', SIGNATURE]) {
      expect(crossNodeBlob).not.toContain(sentinel)
    }
    expect(crossNodeBlob).not.toMatch(/\/home\/|\/Users\/|\/var\//)

    // (b) The UI nav snapshot legitimately carries each node's OWN endpoint (its
    // reachability surface), but never a credential/fingerprint, C's local source, or a
    // filesystem path — a third node adds a nav row, not a leak.
    const uiBlob = JSON.stringify(projectUiSnapshot(uiViews(cp), caller, snapshotOptions))
    for (const sentinel of ['donotleak', String(NODE_C.publication!.localBytes), 'path_charlie', 'sha256:', SIGNATURE]) {
      expect(uiBlob).not.toContain(sentinel)
    }
    expect(uiBlob).not.toMatch(/\/home\/|\/Users\/|\/var\//)
  })
})
