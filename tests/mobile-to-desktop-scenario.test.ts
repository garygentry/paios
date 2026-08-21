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
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore, projectActivitySummary } from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  parseCallerContext,
  projectDiffSummary,
  projectRepoSelection,
  projectTestStatus,
  projectToolActivity,
  projectWorkspaceContext,
  type CallerContext,
  type CodingContextView,
  type CodingWorkspaceEntry,
  type ConnectionView,
  type DiffSummary,
  type TestStatus,
  type ToolActivityView,
  type UiRuntimeViews,
  type WorkspaceCatalogView,
  type WorkspaceContext,
} from '../packages/ui-runtime/src/index.js'
import {
  deriveHandoff,
  meetsHandoffFloor,
  parseHandoffTicket,
  planConversationCommand,
  projectCodingWorkspace,
  projectConversationView,
  type ConversationOptions,
  type Viewport,
} from '../packages/conversation/src/index.js'
import {
  authorizeCodingTool,
  type CodingPolicyDeps,
  type WorktreeGateState,
} from '../packages/coding-tool-policy/src/index.js'
import { WorktreeManager, type WorktreeState } from '../packages/worktree-lifecycle/src/index.js'

// M5.5 — mobile-to-desktop scenario (the first SIX steps of docs/mvp.md).
//
// One deterministic, offline, integrated scenario in the M3.6 / M4.4 style: a
// fixture node A (plus an enrolled node B) whose SINGLE node-owned event order +
// coding snapshots + worktree state drive the whole flow. Every seam is a REAL
// instance — identity/transport (M2.2/M2.3), the M3 control plane, the M4.2/M4.3
// runtime + conversation, M4.4 handoff, M5.1 panels, the M5.2 WorktreeManager, the
// M5.3 policy, and the M5.4 activity feed. No dsh runtime, git, filesystem, test
// runner, network, socket, or timer; opaque IDs and an injected clock throughout.
//
// The spine (rules 3 and 8): node A's session is described ONCE and ADVANCES to a
// higher revision WHILE the mobile is disconnected. Both devices are independent
// projection consumers folding the same order and converge structurally (M3.4).

// ---------------------------------------------------------------------------
// Deterministic clock layout. Enrollment credentials are fresh at `now`.
// ---------------------------------------------------------------------------
const enrolledAt = '2026-08-20T11:00:00.000Z'
const certStart = '2026-08-20T11:00:00.000Z'
const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const nowMs = Date.parse(now)
const clockMs = nowMs - 5_000 // last contact 5s ago — fresh within the horizon
const nodeExpiry = '2026-08-21T10:00:00.000Z' // 23h credential lifetime (≤ 24h cap)
const maxAgeMs = 60_000
const options: ConversationOptions = { now, maxAgeMs }
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1440 }

const NODE_A = 'node_alpha'
const NODE_B = 'node_bravo'
const SESSION = 'session_code'
const WORKSPACE = 'ws_fixture_repo'
const TASK = 'task_fixture'
const rootA = fingerprint(100)
const SECRET = 'do-not-leak-this-message-body'
const TOOL_SECRET = 'do-not-leak-this-tool-output'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// ---------------------------------------------------------------------------
// STEP 1 fixtures — M2.2 enrollment identities + M2.3 authenticated transport.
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
  const verifier = { verify: (keyId: string, _v: string, sig: string) => keyId === 'root_a' && sig === 'valid-signature-value' }
  const state = new TransportTrustState(verifier)
  state.acceptTrustBundle({ transportVersion: 1, trustDomainId: 'paios_test', generation: 1, active: { keyId: 'root_a', fingerprint: rootA } })
  state.acceptRevocationStatus({
    transportVersion: 1, trustDomainId: 'paios_test', signerKeyId: 'root_a', epoch: 4,
    issuedAt: certStart, nextUpdate: '2026-08-20T18:00:00.000Z', revoked: [], signature: 'valid-signature-value',
  }, now)
  return state
}

const ENROLLED = [
  { nodeId: NODE_A, seed: 1 },
  { nodeId: NODE_B, seed: 2 },
] as const

// ---------------------------------------------------------------------------
// The node registry snapshot — carries the M2.2 identity and the AUTHENTICATED
// node transport endpoint (rule 6: never a stock unauthenticated dsh HTTP url).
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

// ---------------------------------------------------------------------------
// The single node-owned session event order, at two revisions. Rev 1 is mid-turn
// (the agent is working); rev 2 records the completed result. Both devices fold
// the SAME order (rule 8) — the desktop just reaches a later revision.
// ---------------------------------------------------------------------------
type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return { protocolVersion: 1, nodeId: NODE_A, sessionId: SESSION, seq, occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString() }
}
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'cold' } },
  { ...base(1), type: 'message.user', data: { text: `modify the fixture — ${SECRET}`, truncated: false } },
  { ...base(2), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } },
  { ...base(3), type: 'message.assistant', data: { text: `on it — ${SECRET}`, truncated: false } },
  // --- rev 2: the result node A records while the mobile is disconnected ---
  { ...base(4), type: 'message.assistant', data: { text: `done, tests pass — ${SECRET}`, truncated: false } },
  { ...base(5), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'idle' } },
]
const MID_TURN = 3 // rev 1 — the phone catches up to here, then disconnects
const RESULT = 5 // rev 2 — node A advances here with the mobile gone

// ---------------------------------------------------------------------------
// Node-owned coding snapshots, keyed by revision. The tool-activity feed and the
// diff/test panels advance in lockstep with the session revision (the M5.4
// decision: a node-owned snapshot refreshed per revision, not a wire event).
// ---------------------------------------------------------------------------
function contextSnapshot(): Record<string, unknown> {
  return {
    codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: RESULT,
    fileCount: 2, files: [{ pathId: 'path_fixture', state: 'in-context', label: 'fixture.ts' }, { pathId: 'path_readme', state: 'available' }],
    truncated: false,
  }
}

function activitySnapshot(rev: 1 | 2): Record<string, unknown> {
  const mid = [
    { activityId: 'act_1', kind: 'read', phase: 'succeeded', seq: 1, startedAt: '2026-08-20T12:00:05.000Z', pathId: 'path_fixture', label: 'fixture.ts' },
    { activityId: 'act_2', kind: 'edit', phase: 'succeeded', seq: 2, startedAt: '2026-08-20T12:00:10.000Z', pathId: 'path_fixture' },
    { activityId: 'act_3', kind: 'test', phase: 'running', seq: 3, startedAt: '2026-08-20T12:00:15.000Z' },
  ]
  const done = [
    { activityId: 'act_1', kind: 'read', phase: 'succeeded', seq: 1, startedAt: '2026-08-20T12:00:05.000Z', pathId: 'path_fixture', label: 'fixture.ts' },
    { activityId: 'act_2', kind: 'edit', phase: 'succeeded', seq: 2, startedAt: '2026-08-20T12:00:10.000Z', pathId: 'path_fixture' },
    { activityId: 'act_3', kind: 'test', phase: 'succeeded', seq: 3, startedAt: '2026-08-20T12:00:15.000Z' },
  ]
  const activities = rev === 1 ? mid : done
  return {
    codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE,
    sourceSeq: rev === 1 ? MID_TURN : RESULT, activityCount: activities.length, activities, truncated: false,
  }
}

function diffSnapshot(rev: 1 | 2): Record<string, unknown> {
  return {
    codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: rev === 1 ? MID_TURN : RESULT,
    filesChanged: 1, linesAdded: rev === 1 ? 3 : 5, linesRemoved: rev === 1 ? 1 : 2,
    files: [{ pathId: 'path_fixture', change: 'modified', linesAdded: rev === 1 ? 3 : 5, linesRemoved: rev === 1 ? 1 : 2, label: 'fixture.ts' }],
    truncated: false,
  }
}

function testSnapshot(rev: 1 | 2): Record<string, unknown> {
  return rev === 1
    ? { codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: MID_TURN, status: 'running', total: 0, passed: 0, failed: 0, skipped: 0 }
    : { codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: RESULT, status: 'passed', total: 12, passed: 11, failed: 0, skipped: 1, ranAt: '2026-08-20T12:00:20.000Z' }
}

function codingSeamAt(rev: 1 | 2): CodingContextView {
  const context = new Map<string, WorkspaceContext>([[SESSION, projectWorkspaceContext(contextSnapshot())]])
  const diff = new Map<string, DiffSummary>([[SESSION, projectDiffSummary(diffSnapshot(rev))]])
  const tests = new Map<string, TestStatus>([[SESSION, projectTestStatus(testSnapshot(rev))]])
  const activity = new Map<string, ToolActivityView>([[SESSION, projectToolActivity(activitySnapshot(rev))]])
  return {
    getContext: id => context.get(id),
    getDiff: id => diff.get(id),
    getTests: id => tests.get(id),
    getActivity: id => activity.get(id),
  }
}

// ---------------------------------------------------------------------------
// Node-owned session descriptor — its lifecycle/activation and lastEventSeq are
// the folded final state and highest seq of node A's own event stream.
// ---------------------------------------------------------------------------
function sessionSnapshot(through: number): Record<string, unknown> {
  const idle = through >= RESULT
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, kind: 'coding',
      createdAt: '2026-08-20T11:00:00.000Z', lastActivityAt: EVENTS[through]!.occurredAt as string,
      lifecycle: 'open', activation: 'live', activity: idle ? 'idle' : 'running', lastEventSeq: through,
    },
    revision: through >= RESULT ? 2 : 1, observedAt: now,
  }
}

function knowledgeSessionSnapshot(): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: 'session_notes', nodeId: NODE_A, kind: 'knowledge',
      createdAt: '2026-08-20T11:00:00.000Z', lastActivityAt: '2026-08-20T11:30:00.000Z',
      lifecycle: 'open', activation: 'cold', lastEventSeq: null,
    },
    revision: 1, observedAt: now,
  }
}

// The shared, node-owned control plane at a given session revision. Both devices
// read the SAME registry/directory; each holds its own connection + store.
function controlPlaneThrough(through: number): { nodes: NodeRegistry; sessions: SessionDirectory } {
  const nodes = new NodeRegistry()
  for (const { nodeId, seed } of ENROLLED) nodes.ingest(nodeSnapshot(nodeId, seed))
  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot(through))
  sessions.ingest(knowledgeSessionSnapshot())
  return { nodes, sessions }
}

const catalogEntries: readonly CodingWorkspaceEntry[] = Object.freeze([
  { workspaceId: WORKSPACE, nodeId: NODE_A, label: 'Fixture repo', profile: 'coding' },
])
const workspaces: WorkspaceCatalogView = {
  getWorkspace: id => catalogEntries.find(e => e.workspaceId === id),
  list: () => catalogEntries,
}

// ---------------------------------------------------------------------------
// One device client: an independent projection consumer over the shared control
// plane, with its own connection manager (its own cursor) and its own store. Its
// coding seam reflects the highest node revision it has caught up to.
// ---------------------------------------------------------------------------
class FakeClock implements Clock {
  constructor(private ms = clockMs) {}
  now(): number { return this.ms }
}
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}
function batchOf(afterSeq: number | null, throughSeq: number | null, caughtUp = true): Record<string, unknown> {
  return { nodeId: NODE_A, sessionId: SESSION, afterSeq, throughSeq, caughtUp }
}
function eventsBetween(afterSeq: number | null, throughSeq: number): readonly Ev[] {
  const lo = afterSeq === null ? 0 : afterSeq + 1
  return EVENTS.filter(e => (e.seq as number) >= lo && (e.seq as number) <= throughSeq)
}

class Device {
  readonly manager = new ConnectionManager({ clock: new FakeClock(), transport: new RecordingTransport() })
  readonly store: ProjectionStore
  readonly caller: CallerContext
  private caughtUpTo = -1

  constructor(
    private readonly cp: { nodes: NodeRegistry; sessions: SessionDirectory },
    deviceId: string,
    private readonly viewport: Viewport,
  ) {
    this.store = new ProjectionStore({ nodes: cp.nodes })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId, requestId: 'req_0001' })
  }

  open(afterSeq: number | null): void {
    this.manager.openConnection(NODE_A)
    this.manager.subscribe(NODE_A, SESSION, afterSeq)
    this.manager.recordConnected(NODE_A)
  }

  apply(afterSeq: number | null, throughSeq: number, caughtUp = true) {
    const outcome = this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    const ingest = this.store.ingest({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: eventsBetween(afterSeq, throughSeq) })
    if (outcome.status === 'applied') this.caughtUpTo = Math.max(this.caughtUpTo, throughSeq)
    return { outcome, ingest }
  }

  disconnect(): void { this.manager.recordDisconnected(NODE_A) }
  reconnect(): void { this.manager.recordConnected(NODE_A) }

  private codingRev(): 1 | 2 { return this.caughtUpTo >= RESULT ? 2 : 1 }

  private views(): UiRuntimeViews {
    const connections: ConnectionView = {
      getConnection: nodeId => this.manager.connectionOf(nodeId),
      getSubscription: (nodeId, sessionId) => {
        const s = this.manager.subscriptionOf(sessionId)
        return s && s.nodeId === nodeId ? s : undefined
      },
    }
    return {
      nodes: this.cp.nodes, sessions: this.cp.sessions, connections,
      activity: this.store, routing: { nodes: this.cp.nodes, sessions: this.cp.sessions },
      workspaces, coding: codingSeamAt(this.codingRev()),
    }
  }

  selection(workspaceId?: string) { return projectRepoSelection(this.views(), options, workspaceId) }
  conversation(sessionId = SESSION) { return projectConversationView(this.views(), this.caller, sessionId, this.viewport, options) }
  workspace(target: { workspaceId?: string; sessionId?: string }) { return projectCodingWorkspace(this.views(), this.caller, target, this.viewport, options) }
  plan(command: unknown) { return planConversationCommand(this.views(), this.caller, command, options) }
}

function promptCommand(caller: CallerContext, text: string): Record<string, unknown> {
  return { protocolVersion: 1, requestId: caller.requestId, nodeId: NODE_A, sessionId: SESSION, type: 'session.prompt', payload: { text } }
}

// A REAL active worktree for node A's workspace-scoped coding agent (step 3), and
// the M5.3 policy deps wired over it (step 4).
function activeWorktree(): { manager: WorktreeManager; id: string } {
  const manager = new WorktreeManager()
  const { worktree } = manager.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt })
  manager.activate(worktree.worktreeId, now)
  return { manager, id: worktree.worktreeId }
}
function policyDeps(manager: WorktreeManager, approval: 'fresh' | 'stale' | 'absent' = 'absent'): CodingPolicyDeps {
  return {
    worktreeStateOf(worktreeId): WorktreeGateState | undefined {
      const state: WorktreeState | undefined = manager.summaryOf(worktreeId)?.state
      return state
    },
    publishApprovalStatus() { return approval },
  }
}

// A direct client that resumes using ONLY the node-owned descriptor's last seq.
function resumeDirect(through: number) {
  return { nodeId: NODE_A, sessionId: SESSION, afterSeq: through }
}

// ===========================================================================
// STEP 1 — enroll both nodes over an authenticated transport (rule 6)
// ===========================================================================
describe('M5.5 step 1 — enroll both nodes over an authenticated transport', () => {
  it('both nodes hold an active enrollment and pass authenticated mutual peer validation', () => {
    const trust = sharedTrust()
    for (const { nodeId, seed } of ENROLLED) {
      const identity = nodeIdentity(nodeId, seed)
      expect(identityStateAt(identity, now)).toBe('active')
      const context = validateNodePeer({
        certificate: nodeCertificate(nodeId, seed), identity,
        intendedNodeId: nodeId, connectionId: `connection_${nodeId}`, now, trust,
      })
      expect(context).toMatchObject({ peerKind: 'node', peerProfile: 'node@1', peerId: nodeId })
    }
  })

  it('every advertised endpoint is the authenticated node transport, never a stock dsh HTTP endpoint', () => {
    const nodes = controlPlaneThrough(MID_TURN).nodes
    for (const { nodeId } of ENROLLED) {
      for (const endpoint of nodes.getNode(nodeId)!.endpoints) {
        expect(endpoint.transport).toBe('paios-node-protocol@1')
        expect(endpoint.address).not.toMatch(/^http:|127\.0\.0\.1|localhost/)
      }
    }
  })

  it('fail-closed: an impersonating peer or an expired credential is rejected', () => {
    const trust = sharedTrust()
    // A certificate whose principal does not match the intended node.
    expect(() => validateNodePeer({
      certificate: nodeCertificate(NODE_A, 1, { principalId: 'node_impostor' }), identity: nodeIdentity(NODE_A, 1),
      intendedNodeId: NODE_A, connectionId: 'connection_x', now, trust,
    })).toThrow(TransportError)
    // A credential already expired at `now`.
    const expired = parseNodeIdentity({
      identityVersion: 1, kind: 'node', nodeId: NODE_A, fingerprint: fingerprint(1), keyGeneration: 1,
      enrolledAt, credentialExpiresAt: '2026-08-20T12:00:00.000Z', lifecycle: 'active', revocationEpoch: 1,
    })
    expect(identityStateAt(expired, now)).toBe('expired')
  })
})

// ===========================================================================
// STEP 2 — from mobile, discover a Git repo advertised by node A
// ===========================================================================
describe('M5.5 step 2 — discover a repo advertised by node A from mobile', () => {
  it('a phone-viewport caller lists node A’s reachable coding repo with its session count', () => {
    const cp = controlPlaneThrough(MID_TURN)
    const phone = new Device(cp, 'device_phone', PHONE)
    const selection = phone.selection()
    const repo = selection.repos.find(r => r.workspaceId === WORKSPACE)!
    expect(repo).toMatchObject({ nodeId: NODE_A, label: 'Fixture repo', reachable: true })
    expect(repo.sessionCount).toBe(1)
    // The knowledge session is not a coding session and is not offered.
    expect(selection.sessions.map(s => s.sessionId)).toContain(SESSION)
    expect(selection.sessions.map(s => s.sessionId)).not.toContain('session_notes')
  })
})

// ===========================================================================
// STEP 3 — open a durable coding session + a workspace-scoped coding agent
// ===========================================================================
describe('M5.5 step 3 — node A owns a durable session and a workspace-scoped agent', () => {
  it('the session is routable to node A and resumable directly from node-owned data (rule 3)', () => {
    const cp = controlPlaneThrough(MID_TURN)
    const phone = new Device(cp, 'device_phone', PHONE)
    phone.open(null); phone.apply(null, MID_TURN)

    // Node A owns the session: it is in the directory and routes to node A.
    const entry = cp.sessions.getSession(SESSION)!
    expect(entry.nodeId).toBe(NODE_A)
    expect(entry.workspaceId).toBe(WORKSPACE)

    // Durable: resumable from the node-owned descriptor cursor with the control
    // plane discarded — the UI plan's destination is node A's OWN endpoints.
    expect(resumeDirect(entry.lastEventSeq!).afterSeq).toBe(MID_TURN)
    const plan = phone.plan({ protocolVersion: 1, requestId: 'req_0001', nodeId: NODE_A, sessionId: SESSION, type: 'session.interrupt', payload: {} })
    expect(plan.outcome).toBe('dispatchable')
    if (plan.outcome === 'dispatchable') expect(plan.endpoints).toEqual(cp.nodes.getNode(NODE_A)!.endpoints)
  })

  it('the coding agent is an isolated, active M5.2 worktree derived from (workspace, task)', () => {
    const { manager, id } = activeWorktree()
    expect(manager.summaryOf(id)!.state).toBe('active')
    // A distinct task yields a distinct worktree — the agent is scoped, not host-wide.
    const other = new WorktreeManager()
    const a = other.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt }).worktree.worktreeId
    const b = other.request({ workspaceId: WORKSPACE, taskId: 'task_other', at: observedAt }).worktree.worktreeId
    expect(a).not.toBe(b)
  })
})

// ===========================================================================
// STEP 4 — inspect/modify/test, present the diff, with NO host-wide privilege
// ===========================================================================
describe('M5.5 step 4 — the agent inspects/edits/tests inside its worktree, no host-wide privilege', () => {
  it('the phone plans the prompt to node A and reads the advancing tool-activity + panels', () => {
    const cp = controlPlaneThrough(RESULT)
    const phone = new Device(cp, 'device_phone', PHONE)
    phone.open(null); phone.apply(null, RESULT)

    // The user "asks the agent": a session.prompt planned to node A's own endpoints.
    const plan = phone.plan(promptCommand(phone.caller, 'inspect and modify fixture.ts, then run the tests'))
    expect(plan.outcome).toBe('dispatchable')
    if (plan.outcome === 'dispatchable') expect(plan.endpoints).toEqual(cp.nodes.getNode(NODE_A)!.endpoints)

    // The node-owned tool activity shows inspect → edit → test.
    const view = phone.workspace({ workspaceId: WORKSPACE, sessionId: SESSION })
    expect(view.activity!.activities.map(a => a.kind)).toEqual(['read', 'edit', 'test'])
    expect(view.activity!.activities.find(a => a.kind === 'test')!.phase).toBe('succeeded')
    // The diff and test panels present the result (counts only, never a hunk/output).
    expect(view.diff!.filesChanged).toBe(1)
    expect(view.tests!.status).toBe('passed')
  })

  it('every coding tool is worktree-bound: inspect/edit/test allowed active, commit/push/PR denied (no host-wide privilege)', () => {
    const { manager, id } = activeWorktree()
    const deps = policyDeps(manager, 'absent')
    for (const tool of ['read', 'git-inspect', 'write', 'edit', 'test'] as const) {
      expect(authorizeCodingTool({ tool, worktreeId: id, at: now }, deps).allowed).toBe(true)
    }
    for (const tool of ['commit', 'push', 'open-pull-request'] as const) {
      const decision = authorizeCodingTool({ tool, worktreeId: id, at: now }, deps)
      expect(decision.allowed).toBe(false)
      expect(decision.code).toBe('approval-required')
    }
    // Isolation: the very same tools against an unknown worktree deny closed.
    expect(authorizeCodingTool({ tool: 'read', worktreeId: 'wt-0000000000000000', at: now }, deps).code).toBe('worktree-inactive')
  })
})

// ===========================================================================
// STEP 5 — disconnect mobile mid-turn; node A continues and records the result
// ===========================================================================
describe('M5.5 step 5 — node A continues and records the result during the mobile disconnect (rule 3)', () => {
  it('the phone drops mid-turn while node A advances to the recorded result', () => {
    const cp = controlPlaneThrough(MID_TURN)
    const phone = new Device(cp, 'device_phone', PHONE)
    phone.open(null)

    // The phone catches up to the mid-turn, then disconnects (cursor retained).
    expect(phone.apply(null, MID_TURN).outcome.status).toBe('applied')
    expect(phone.manager.subscriptionOf(SESSION)!.lastAppliedSeq).toBe(MID_TURN)
    phone.disconnect()

    // With the mobile gone, node A's own event order + snapshots advance to the
    // result. This is node-owned truth, produced with no device involvement.
    const advanced = projectActivitySummary({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: EVENTS })
    expect(advanced.sourceSeq).toBe(RESULT)
    expect(advanced.sourceSeq).toBeGreaterThan(phone.store.getSummary(SESSION)!.sourceSeq)

    // The directory reflects the advanced, recorded result; it is resumable
    // directly from node-owned data.
    const recovered = controlPlaneThrough(RESULT)
    expect(recovered.sessions.getSession(SESSION)!.lastEventSeq).toBe(RESULT)
    expect(resumeDirect(RESULT).afterSeq).toBe(RESULT)
  })
})

// ===========================================================================
// STEP 6 — open on desktop; replay catches up, then follows live, no gap/dup
// ===========================================================================
describe('M5.5 step 6 — the desktop replays then follows live, no duplicated commands or messages (rule 8)', () => {
  it('a phone hands off; a fresh desktop cold-replays to the recorded result and converges byte-identically', () => {
    // The phone reached the mid-turn before disconnecting; it derives a handoff.
    const midCp = controlPlaneThrough(MID_TURN)
    const phone = new Device(midCp, 'device_phone', PHONE)
    phone.open(null); phone.apply(null, MID_TURN)
    const ticket = deriveHandoff(phone.conversation())!
    expect(ticket).toEqual({ handoffVersion: 1, sessionId: SESSION, nodeId: NODE_A, lastAppliedSeq: MID_TURN })

    // The desktop opens the SAME session against the now-advanced control plane and
    // cold-replays node A's one event order from the start to the result.
    const cp = controlPlaneThrough(RESULT)
    const carried = parseHandoffTicket(JSON.parse(JSON.stringify(ticket)))
    const desktop = new Device(cp, 'device_desktop', DESKTOP)
    desktop.open(null)
    expect(desktop.apply(null, RESULT).outcome.status).toBe('applied')

    // Replay caught up past the handoff floor; the projection follows live truth.
    expect(meetsHandoffFloor(carried, desktop.store.getSummary(SESSION)!.sourceSeq)).toBe(true)
    expect(desktop.store.getSummary(SESSION)!.sourceSeq).toBe(RESULT)

    // One event order → byte-identical activity summary vs a one-shot consumer.
    const oneShot = new Device(controlPlaneThrough(RESULT), 'device_other', DESKTOP)
    oneShot.open(null); oneShot.apply(null, RESULT)
    expect(JSON.stringify(desktop.store.getSummary(SESSION))).toBe(JSON.stringify(oneShot.store.getSummary(SESSION)))

    // The desktop now shows the recorded result: completed activity + passed tests.
    const view = desktop.workspace({ workspaceId: WORKSPACE, sessionId: SESSION })
    expect(view.activity!.activities.find(a => a.kind === 'test')!.phase).toBe('succeeded')
    expect(view.tests!.status).toBe('passed')
    expect(view.conversation!.layout.breakpoint).toBe('expanded')
  })

  it('re-delivering the replayed range is discarded idempotently — no duplicate command or message', () => {
    const cp = controlPlaneThrough(RESULT)
    const desktop = new Device(cp, 'device_desktop', DESKTOP)
    desktop.open(null)
    expect(desktop.apply(null, RESULT).outcome.status).toBe('applied')

    // A batch that starts beyond the cursor is a fail-closed gap, never a silent skip.
    expect(() => desktop.manager.applyBatch(batchOf(RESULT + 1, RESULT + 2))).toThrowError(/gap/)

    // Re-applying the same range is a duplicate on BOTH the cursor and the store.
    const dup = desktop.apply(null, RESULT)
    expect(dup.outcome.status).toBe('duplicate')
    expect(dup.ingest.status).toBe('duplicate')
    expect(desktop.store.getSummary(SESSION)!.sourceSeq).toBe(RESULT)
  })

  it('both devices, once caught up, have byte-identical coding panels and identical controllability', () => {
    // The reconnected phone catches up to the result too (resume from its cursor).
    const cp = controlPlaneThrough(RESULT)
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, RESULT)
    const desktop = new Device(cp, 'device_desktop', DESKTOP); desktop.open(null); desktop.apply(null, RESULT)

    const p = phone.workspace({ workspaceId: WORKSPACE, sessionId: SESSION })
    const d = desktop.workspace({ workspaceId: WORKSPACE, sessionId: SESSION })
    // Node-owned panels are viewport-independent; only placement differs.
    expect(p.files).toEqual(d.files)
    expect(p.diff).toEqual(d.diff)
    expect(p.tests).toEqual(d.tests)
    expect(p.activity).toEqual(d.activity)
    expect(p.panelPlacement).toBe('sheet')
    expect(d.panelPlacement).toBe('panel')
    // Identical controllability — no desktop-only step.
    expect(phone.conversation().controls).toEqual(desktop.conversation().controls)
  })
})

// ===========================================================================
// Cross-cutting — no leak, no authority (rules 5, 8)
// ===========================================================================
describe('M5.5 — the whole scenario leaks nothing node-owned and adds no authority', () => {
  it('no message body, credential, fingerprint, address, raw path, requestId, or tool output crosses any projection or ticket', () => {
    const cp = controlPlaneThrough(RESULT)
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, RESULT)
    const desktop = new Device(cp, 'device_desktop', DESKTOP); desktop.open(null); desktop.apply(null, RESULT)
    const blob = [
      JSON.stringify(phone.selection()),
      JSON.stringify(phone.workspace({ workspaceId: WORKSPACE, sessionId: SESSION })),
      JSON.stringify(desktop.workspace({ workspaceId: WORKSPACE, sessionId: SESSION })),
      JSON.stringify(deriveHandoff(phone.conversation())),
    ].join('|')
    for (const sentinel of [SECRET, TOOL_SECRET, 'sha256:', '.internal:8443', 'req_0001', 'valid-signature-value']) {
      expect(blob).not.toContain(sentinel)
    }
    expect(blob).not.toMatch(/\/home\/|\/Users\/|\/var\//)
  })

  it('the session summary and destination are derivable from node A’s data with every UI/control-plane object discarded (rule 8)', () => {
    // The activity summary is exactly the fold of node A's own events.
    const summary = projectActivitySummary({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: EVENTS })
    expect(summary.sourceSeq).toBe(RESULT)
    // The destination endpoints are node A's own registry endpoints — no control
    // plane needed to reach the node.
    const nodes = new NodeRegistry()
    nodes.ingest(nodeSnapshot(NODE_A, 1))
    expect(nodes.getNode(NODE_A)!.endpoints[0]!.transport).toBe('paios-node-protocol@1')
  })
})
