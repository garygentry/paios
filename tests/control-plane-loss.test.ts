import { describe, expect, it } from 'vitest'
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../packages/connection-manager/src/index.js'
import {
  NodeRegistry,
  projectRegistryRecord,
  type NodeEndpoint,
} from '../packages/node-registry/src/index.js'
import {
  ProjectionStore,
  foldActivitySummary,
  parseProjectedEvent,
  projectActivitySummary,
  type ActivitySummary,
} from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import { Router, resolveRoute, type RoutingViews } from '../packages/routing/src/index.js'

// M3.6 — control-plane-loss test (the Milestone 3 exit gate).
//
// The whole thin control plane (M3.1 registry, M3.2 directory, M3.3 connection
// manager, M3.4 projection store, M3.5 routing) is a rebuildable projection of
// node-owned data. This integrated, deterministic, offline test proves the gate:
// "register two nodes, list their workspaces and sessions, restart the control
// plane, and reconstruct an accurate directory from node data" — plus M3.6's
// acceptance "nodes continue work and reconcile projections after recovery".
//
// The ONLY inputs to any rebuild are the node-owned SOURCE ARTIFACTS: a node
// snapshot (registry), session snapshots (directory), projected event streams
// (store), and the node-owned last event sequence (connection cursor). Every
// projection is derived from a single per-session description, so "the four
// projections agree" is structural, not coincidental.

// ---------------------------------------------------------------------------
// Deterministic clock layout. Everything is fresh within the 120s horizon.
// ---------------------------------------------------------------------------
const EVENT_BASE = '2026-08-20T11:59:00.000Z'
const NODE_OBSERVED = '2026-08-20T11:59:30.000Z'
const CREDENTIAL_EXPIRES = '2026-08-20T18:00:00.000Z'
const SESSION_OBSERVED_1 = '2026-08-20T11:59:30.000Z'
const SESSION_OBSERVED_2 = '2026-08-20T12:00:20.000Z'
const now1 = '2026-08-20T12:00:00.000Z'
const now2 = '2026-08-20T12:00:40.000Z'
const maxAgeMs = 120_000
const options1 = { now: now1, maxAgeMs }
const options2 = { now: now2, maxAgeMs }

function at(seq: number): string {
  return new Date(Date.parse(EVENT_BASE) + seq * 1000).toISOString()
}

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// ---------------------------------------------------------------------------
// Node-owned projected events (exactly the @paios/protocol ProtocolEvent shape a
// SessionEventBatch carries). Data payloads exist only to prove no projection
// retains them.
// ---------------------------------------------------------------------------
type Ev = Record<string, unknown>

interface StateData {
  lifecycle: 'open' | 'archived'
  activation: 'cold' | 'live'
  activity?: 'idle' | 'running'
}

function base(nodeId: string, sessionId: string, seq: number): Ev {
  return { protocolVersion: 1, nodeId, sessionId, seq, occurredAt: at(seq) }
}

function stateEvent(nodeId: string, sessionId: string, seq: number, data: StateData): Ev {
  return { ...base(nodeId, sessionId, seq), type: 'session.state', data }
}

function userMessage(nodeId: string, sessionId: string, seq: number, text: string): Ev {
  return { ...base(nodeId, sessionId, seq), type: 'message.user', data: { text, truncated: false } }
}

function assistantMessage(nodeId: string, sessionId: string, seq: number, text: string): Ev {
  return { ...base(nodeId, sessionId, seq), type: 'message.assistant', data: { text, truncated: false } }
}

function approvalRequested(nodeId: string, sessionId: string, seq: number, approvalId: string): Ev {
  return {
    ...base(nodeId, sessionId, seq),
    type: 'approval.requested',
    data: { approvalId, operation: 'workspace.write', expiresAt: at(seq + 60) },
  }
}

function approvalOutcome(nodeId: string, sessionId: string, seq: number, approvalId: string): Ev {
  return {
    ...base(nodeId, sessionId, seq),
    type: 'approval.outcome',
    data: { approvalId, outcome: 'approved' },
  }
}

// ---------------------------------------------------------------------------
// The single per-session node-owned description. All four projections derive
// from this; nothing is entered twice.
// ---------------------------------------------------------------------------
interface SessionFixture {
  readonly nodeId: string
  readonly sessionId: string
  readonly workspaceId: string
  readonly kind: 'coding' | 'operations'
  readonly events: readonly Ev[]
  readonly revision: number
  readonly observedAt: string
}

function seqOf(event: Ev): number {
  return event.seq as number
}

function lastEventSeqOf(session: SessionFixture): number {
  return seqOf(session.events[session.events.length - 1]!)
}

function lastActivityAtOf(session: SessionFixture): string {
  return session.events[session.events.length - 1]!.occurredAt as string
}

function finalStateOf(events: readonly Ev[]): StateData {
  let state: StateData = { lifecycle: 'open', activation: 'cold' }
  for (const event of events) {
    if (event.type === 'session.state') state = event.data as StateData
  }
  return state
}

// The node-owned session descriptor — the M2.1 protocol session the directory
// projects. Its lifecycle/activation/activity and lastEventSeq are exactly the
// folded final state and highest seq of the node's own event stream.
function descriptorOf(session: SessionFixture): Record<string, unknown> {
  const state = finalStateOf(session.events)
  return {
    protocolVersion: 1,
    sessionId: session.sessionId,
    nodeId: session.nodeId,
    workspaceId: session.workspaceId,
    kind: session.kind,
    createdAt: EVENT_BASE,
    lastActivityAt: lastActivityAtOf(session),
    lifecycle: state.lifecycle,
    activation: state.activation,
    ...(state.activity === undefined ? {} : { activity: state.activity }),
    lastEventSeq: lastEventSeqOf(session),
  }
}

function sessionSnapshot(session: SessionFixture): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: descriptorOf(session),
    revision: session.revision,
    observedAt: session.observedAt,
  }
}

function ingestInput(session: SessionFixture): Record<string, unknown> {
  return {
    storeVersion: 1,
    nodeId: session.nodeId,
    sessionId: session.sessionId,
    events: session.events,
  }
}

function nodeSummary(session: SessionFixture): ActivitySummary {
  return projectActivitySummary(ingestInput(session))
}

function nodeSnapshot(nodeId: string): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId,
      fingerprint: fingerprint(nodeId.length + 1),
      keyGeneration: 1,
      enrolledAt: '2026-08-20T10:00:00.000Z',
      credentialExpiresAt: CREDENTIAL_EXPIRES,
      lifecycle: 'active',
      revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1,
      nodeId,
      label: `Node ${nodeId}`,
      lifecycle: 'alive',
      health: 'alive',
      observedAt: NODE_OBSERVED,
      supportedProtocolVersions: [1],
      capabilities: [{ id: 'coding', version: 1 }],
      healthIssues: [],
    },
    endpoints: [
      { endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${nodeId.replace(/_/g, '-')}.internal:8443` },
    ],
    revision: 1,
    observedAt: NODE_OBSERVED,
  }
}

// ---------------------------------------------------------------------------
// The two-node fixture: three sessions, four distinct workspaces (no shared
// workspaceId, so every workspace intent resolves unambiguously).
// ---------------------------------------------------------------------------
const NODE_IDS = ['node_alpha', 'node_bravo'] as const

const alphaCode: SessionFixture = {
  nodeId: 'node_alpha',
  sessionId: 'session_alpha_code',
  workspaceId: 'ws_alpha_repo',
  kind: 'coding',
  events: [
    stateEvent('node_alpha', 'session_alpha_code', 0, { lifecycle: 'open', activation: 'cold' }),
    userMessage('node_alpha', 'session_alpha_code', 2, 'add a feature'),
    stateEvent('node_alpha', 'session_alpha_code', 3, { lifecycle: 'open', activation: 'live', activity: 'running' }),
    assistantMessage('node_alpha', 'session_alpha_code', 5, 'working on it'),
    stateEvent('node_alpha', 'session_alpha_code', 6, { lifecycle: 'open', activation: 'live', activity: 'idle' }),
  ],
  revision: 1,
  observedAt: SESSION_OBSERVED_1,
}

const alphaOps: SessionFixture = {
  nodeId: 'node_alpha',
  sessionId: 'session_alpha_ops',
  workspaceId: 'ws_alpha_ops',
  kind: 'operations',
  events: [
    stateEvent('node_alpha', 'session_alpha_ops', 0, { lifecycle: 'open', activation: 'cold' }),
    userMessage('node_alpha', 'session_alpha_ops', 1, 'restart the service'),
  ],
  revision: 1,
  observedAt: SESSION_OBSERVED_1,
}

const bravoCode: SessionFixture = {
  nodeId: 'node_bravo',
  sessionId: 'session_bravo_code',
  workspaceId: 'ws_bravo_repo',
  kind: 'coding',
  events: [
    stateEvent('node_bravo', 'session_bravo_code', 0, { lifecycle: 'open', activation: 'cold' }),
    userMessage('node_bravo', 'session_bravo_code', 2, 'fix the bug'),
    stateEvent('node_bravo', 'session_bravo_code', 3, { lifecycle: 'open', activation: 'live', activity: 'running' }),
    approvalRequested('node_bravo', 'session_bravo_code', 4, 'ap_write'),
    approvalOutcome('node_bravo', 'session_bravo_code', 6, 'ap_write'),
    stateEvent('node_bravo', 'session_bravo_code', 7, { lifecycle: 'open', activation: 'live', activity: 'idle' }),
  ],
  revision: 1,
  observedAt: SESSION_OBSERVED_1,
}

// node_bravo continues session_bravo_code WHILE the control plane is gone: two
// more node-owned events, a higher revision, and a later observation. This is the
// node-owned truth the recovered control plane must reconcile to.
const bravoCodeAfterWork: SessionFixture = {
  ...bravoCode,
  events: [
    ...bravoCode.events,
    userMessage('node_bravo', 'session_bravo_code', 9, 'and add a test'),
    stateEvent('node_bravo', 'session_bravo_code', 10, { lifecycle: 'open', activation: 'live', activity: 'idle' }),
  ],
  revision: 2,
  observedAt: SESSION_OBSERVED_2,
}

const REV1_SESSIONS = [alphaCode, alphaOps, bravoCode]

interface ControlPlane {
  registry: NodeRegistry
  directory: SessionDirectory
  store: ProjectionStore
  router: Router
  views: RoutingViews
}

function buildControlPlane(sessions: readonly SessionFixture[]): ControlPlane {
  const registry = new NodeRegistry()
  for (const nodeId of NODE_IDS) registry.ingest(nodeSnapshot(nodeId))
  const directory = new SessionDirectory({ nodes: registry })
  for (const session of sessions) directory.ingest(sessionSnapshot(session))
  const store = new ProjectionStore({ nodes: registry })
  for (const session of sessions) store.ingest(ingestInput(session))
  const views: RoutingViews = { nodes: registry, sessions: directory }
  return { registry, directory, store, router: new Router(views), views }
}

// Every session and every workspace intent, resolved and keyed for comparison.
function routeEverything(cp: ControlPlane, options: { now: string; maxAgeMs: number }, sessions: readonly SessionFixture[]) {
  const bySession: Record<string, unknown> = {}
  const byWorkspace: Record<string, unknown> = {}
  for (const session of sessions) {
    bySession[session.sessionId] = cp.router.resolve(
      { routingVersion: 1, target: 'session', sessionId: session.sessionId }, options,
    )
    byWorkspace[session.workspaceId] = cp.router.resolve(
      { routingVersion: 1, target: 'workspace', workspaceId: session.workspaceId }, options,
    )
  }
  return { bySession, byWorkspace }
}

function endpointsOf(nodeId: string): readonly NodeEndpoint[] {
  return projectRegistryRecord(nodeSnapshot(nodeId)).endpoints
}

// A deterministic, monotonic clock and a recording transport for the M3.3
// connection manager (no wall clock, socket, or timer is ever touched).
class FakeClock implements Clock {
  constructor(private ms = 1_000) {}
  now(): number { return this.ms }
}

class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}

// A direct client that resumes a session using ONLY the node-owned descriptor's
// last event sequence. It never references any control-plane object.
function resumeSessionDirect(session: SessionFixture) {
  return {
    nodeId: session.nodeId,
    sessionId: session.sessionId,
    afterSeq: lastEventSeqOf(session),
  }
}

describe('M3.6 — live control plane over two nodes', () => {
  it('registers two nodes and lists their workspaces and sessions, every one routable', () => {
    const cp = buildControlPlane(REV1_SESSIONS)

    // Register two nodes.
    expect(cp.registry.list().map(record => record.nodeId)).toEqual(['node_alpha', 'node_bravo'])

    // List their sessions and workspaces.
    expect(cp.directory.list().map(entry => entry.sessionId)).toEqual([
      'session_alpha_code', 'session_alpha_ops', 'session_bravo_code',
    ])
    const workspaces = new Set(cp.directory.list().map(entry => entry.workspaceId))
    expect([...workspaces].sort()).toEqual(['ws_alpha_ops', 'ws_alpha_repo', 'ws_bravo_repo'])

    // Every session and workspace resolves to its owning node with that node's
    // registry endpoints — routing copies no address of its own.
    for (const session of REV1_SESSIONS) {
      const decision = cp.router.resolve({ routingVersion: 1, target: 'session', sessionId: session.sessionId }, options1)
      expect(decision).toMatchObject({ outcome: 'routable', nodeId: session.nodeId })
      expect(decision.endpoints).toEqual(endpointsOf(session.nodeId))
      const wsDecision = cp.router.resolve({ routingVersion: 1, target: 'workspace', workspaceId: session.workspaceId }, options1)
      expect(wsDecision).toMatchObject({ outcome: 'routable', nodeId: session.nodeId })
    }
  })

  it('the four projections agree on one node-owned revision per session', () => {
    const cp = buildControlPlane(REV1_SESSIONS)
    for (const session of REV1_SESSIONS) {
      const entry = cp.directory.getSession(session.sessionId)!
      const summary = cp.store.getSummary(session.sessionId)!
      const state = finalStateOf(session.events)
      // Directory lastEventSeq === store sourceSeq === node-owned highest seq.
      expect(entry.lastEventSeq).toBe(lastEventSeqOf(session))
      expect(summary.sourceSeq).toBe(lastEventSeqOf(session))
      // Directory and store agree on the folded lifecycle/activation/activity...
      expect({ lifecycle: entry.lifecycle, activation: entry.activation, activity: entry.activity })
        .toEqual({ lifecycle: state.lifecycle, activation: state.activation, activity: state.activity })
      expect({ lifecycle: summary.lifecycle, activation: summary.activation, activity: summary.activity })
        .toEqual({ lifecycle: state.lifecycle, activation: state.activation, activity: state.activity })
      // ...and on the last node-owned activity time.
      expect(entry.lastActivityAt).toBe(lastActivityAtOf(session))
      expect(summary.lastActivityAt).toBe(lastActivityAtOf(session))
    }
  })
})

describe('M3.6 — node autonomy during control-plane loss', () => {
  it('a session stays resumable, its summary and destination derivable, directly from node-owned data with the control plane discarded', () => {
    // Build the plane only to prove we then need nothing from it.
    const cp = buildControlPlane(REV1_SESSIONS)
    const beforeCursor = resumeSessionDirect(bravoCode).afterSeq
    expect(cp.store.getSummary('session_bravo_code')!.sourceSeq).toBe(beforeCursor)

    // Control plane discarded (a gateway restart). node_bravo keeps working: its
    // own event log advances to rev2 with no control-plane involvement.
    const advanced = bravoCodeAfterWork

    // (1) The session resumes directly from its own descriptor — the node-owned
    // last event sequence, not any control-plane cursor.
    const direct = resumeSessionDirect(advanced)
    expect(direct).toEqual({ nodeId: 'node_bravo', sessionId: 'session_bravo_code', afterSeq: 10 })
    expect(direct.afterSeq).toBeGreaterThan(beforeCursor)

    // (2) The activity summary is re-derivable directly from the node's own
    // projected events — both via the input projection and the bare fold — with
    // no store present.
    const projected = projectActivitySummary(ingestInput(advanced))
    const bareFold = foldActivitySummary(
      null, advanced.events.map(parseProjectedEvent), { nodeId: advanced.nodeId, sessionId: advanced.sessionId },
    )
    expect(bareFold).toEqual(projected)
    expect(projected.sourceSeq).toBe(10)

    // (3) The destination endpoints are the node's OWN snapshot endpoints — the
    // node is reachable independent of the control plane.
    expect(endpointsOf('node_bravo')).toEqual(
      projectRegistryRecord(nodeSnapshot('node_bravo')).endpoints,
    )
  })
})

describe('M3.6 — byte-identical rebuild after total control-plane loss', () => {
  it('reconstructs an accurate registry, directory, and store from node data alone, order-independent', () => {
    const live = buildControlPlane(REV1_SESSIONS)
    const beforeRegistry = live.registry.list()
    const beforeDirectory = live.directory.list()
    const beforeStore = live.store.list()

    // TOTAL LOSS: every control-plane object is discarded. The only inputs to the
    // rebuild are the node-owned source artifacts.
    const nodeSnapshots = NODE_IDS.map(nodeSnapshot)
    const sessionSnapshots = REV1_SESSIONS.map(sessionSnapshot)
    const nodeSummaries = REV1_SESSIONS.map(nodeSummary)

    const registry = new NodeRegistry()
    registry.rebuild([...nodeSnapshots].reverse())
    const directory = new SessionDirectory({ nodes: registry })
    directory.rebuild([...sessionSnapshots].reverse())
    const store = new ProjectionStore({ nodes: registry })
    store.rebuild([...nodeSummaries].reverse())

    // Byte-identical to the pre-loss projections, despite reversed rebuild order.
    expect(JSON.stringify(registry.list())).toBe(JSON.stringify(beforeRegistry))
    expect(JSON.stringify(directory.list())).toBe(JSON.stringify(beforeDirectory))
    expect(JSON.stringify(store.list())).toBe(JSON.stringify(beforeStore))
  })

  it('routing over the rebuilt projections resolves identically to the pre-loss decisions', () => {
    const before = routeEverything(buildControlPlane(REV1_SESSIONS), options1, REV1_SESSIONS)

    // Rebuild the routing seams from node data, then resolve through the pure
    // resolver — no Router state carries over.
    const registry = new NodeRegistry()
    registry.rebuild(NODE_IDS.map(nodeSnapshot))
    const directory = new SessionDirectory({ nodes: registry })
    directory.rebuild(REV1_SESSIONS.map(sessionSnapshot))
    const views: RoutingViews = { nodes: registry, sessions: directory }

    for (const session of REV1_SESSIONS) {
      expect(resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: session.sessionId }, options1))
        .toEqual(before.bySession[session.sessionId])
      expect(resolveRoute(views, { routingVersion: 1, target: 'workspace', workspaceId: session.workspaceId }, options1))
        .toEqual(before.byWorkspace[session.workspaceId])
    }
  })

  it('a rebuilt connection manager re-seeded from node-owned cursors reproduces the identical resume requests', () => {
    // Pre-loss manager: connect both nodes, subscribe every session at its
    // node-owned last event sequence, and record the resume requests.
    const live = new ConnectionManager({ clock: new FakeClock(), transport: new RecordingTransport() })
    for (const nodeId of NODE_IDS) live.openConnection(nodeId)
    for (const session of REV1_SESSIONS) {
      live.subscribe(session.nodeId, session.sessionId, lastEventSeqOf(session))
    }
    const beforeResume = NODE_IDS.map(nodeId => live.recordConnected(nodeId))

    // TOTAL LOSS: a fresh manager re-seeded from the SAME node-owned cursors (the
    // session descriptors' lastEventSeq) reconstructs nothing a node does not own.
    const rebuilt = new ConnectionManager({ clock: new FakeClock(), transport: new RecordingTransport() })
    for (const nodeId of NODE_IDS) rebuilt.openConnection(nodeId)
    for (const session of REV1_SESSIONS) {
      const cursor = resumeSessionDirect(session).afterSeq
      rebuilt.subscribe(session.nodeId, session.sessionId, cursor)
    }
    const afterResume = NODE_IDS.map(nodeId => rebuilt.recordConnected(nodeId))

    expect(afterResume).toEqual(beforeResume)
    // The resume cursors are exactly the node-owned last event sequences.
    expect(rebuilt.subscriptionOf('session_bravo_code')!.lastAppliedSeq).toBe(lastEventSeqOf(bravoCode))
  })
})

describe('M3.6 — reconcile projections after recovery', () => {
  it('absorbs node-owned work done during the outage while leaving untouched projections identical', () => {
    const live = buildControlPlane(REV1_SESSIONS)
    const beforeRegistry = live.registry.list()

    // Recovery ingests the node-owned artifacts as they now stand: node_bravo's
    // session advanced to rev2 during the outage; everything else is unchanged.
    const recoveredSessions = [alphaCode, alphaOps, bravoCodeAfterWork]
    const recovered = buildControlPlane(recoveredSessions)

    // The registry (node records unchanged) is byte-identical to pre-loss.
    expect(JSON.stringify(recovered.registry.list())).toBe(JSON.stringify(beforeRegistry))

    // The untouched alpha sessions are byte-identical to pre-loss.
    for (const session of [alphaCode, alphaOps]) {
      expect(JSON.stringify(recovered.directory.getSession(session.sessionId)))
        .toBe(JSON.stringify(live.directory.getSession(session.sessionId)))
      expect(JSON.stringify(recovered.store.getSummary(session.sessionId)))
        .toBe(JSON.stringify(live.store.getSummary(session.sessionId)))
    }

    // The reconciled bravo session reflects the advanced node-owned revision:
    // directory lastEventSeq and store sourceSeq both moved from 7 to 10, and all
    // projections agree on the new node-owned truth.
    const entry = recovered.directory.getSession('session_bravo_code')!
    const summary = recovered.store.getSummary('session_bravo_code')!
    expect(entry.lastEventSeq).toBe(10)
    expect(entry.source.revision).toBe(2)
    expect(summary.sourceSeq).toBe(10)
    expect(summary.userMessages).toBe(2)

    // Routing still resolves every session and workspace to its owning node, and
    // remains fresh at recovery time.
    for (const session of recoveredSessions) {
      expect(recovered.router.resolve({ routingVersion: 1, target: 'session', sessionId: session.sessionId }, options2))
        .toMatchObject({ outcome: 'routable', nodeId: session.nodeId })
      expect(recovered.router.resolve({ routingVersion: 1, target: 'workspace', workspaceId: session.workspaceId }, options2))
        .toMatchObject({ outcome: 'routable', nodeId: session.nodeId })
    }
  })

  it('reconciliation is order-independent: max node-owned revision wins whatever order snapshots arrive', () => {
    // A recovering directory that sees both the stale rev1 and the fresh rev2
    // bravo snapshot, in either order, keeps the highest revision.
    const registry = new NodeRegistry()
    registry.rebuild(NODE_IDS.map(nodeSnapshot))

    const forward = new SessionDirectory({ nodes: registry })
    forward.rebuild([sessionSnapshot(bravoCode), sessionSnapshot(bravoCodeAfterWork)])
    const reverse = new SessionDirectory({ nodes: registry })
    reverse.rebuild([sessionSnapshot(bravoCodeAfterWork), sessionSnapshot(bravoCode)])

    expect(forward.getSession('session_bravo_code')!.lastEventSeq).toBe(10)
    expect(JSON.stringify(reverse.list())).toBe(JSON.stringify(forward.list()))

    // The store reconciles by max sourceSeq the same way.
    const store = new ProjectionStore({ nodes: registry })
    store.rebuild([nodeSummary(bravoCodeAfterWork), nodeSummary(bravoCode)])
    expect(store.getSummary('session_bravo_code')!.sourceSeq).toBe(10)
  })
})

describe('M3.6 — the rebuilt control plane leaks nothing node-owned', () => {
  it('serialises to IDs, counts, endpoints, and cached lifecycle only — no message, approval, or event payload', () => {
    const cp = buildControlPlane([alphaCode, alphaOps, bravoCodeAfterWork])
    const dump = JSON.stringify({
      registry: cp.registry.list(),
      directory: cp.directory.list(),
      store: cp.store.snapshot(),
    })
    for (const sentinel of [
      'add a feature', 'working on it', 'fix the bug', 'add a test', 'restart the service',
      'ap_write', 'workspace.write', 'transcript', 'text', 'content', 'secret', 'BEGIN',
    ]) {
      expect(dump.includes(sentinel)).toBe(false)
    }
  })
})
