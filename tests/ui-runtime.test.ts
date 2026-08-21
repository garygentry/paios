import { describe, expect, it } from 'vitest'
import type { ConnectionState, SubscriptionState } from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore } from '../packages/projection-store/src/index.js'
import {
  ROUTING_VERSION,
  parseRoutingIntent,
  resolveRoute,
} from '../packages/routing/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  UiRuntime,
  UiRuntimeError,
  isDispatchable,
  parseCallerContext,
  planCommand,
  projectUiSnapshot,
  type CallerContext,
  type ConnectionView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'

// One deterministic, offline clock. Nodes and sessions are observed 30s before
// `now`, inside the 60s horizon, so a reachable/routable target is genuinely
// current on every seam.
const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const nowMs = Date.parse(now)
const maxAgeMs = 60_000
const options = { now, maxAgeMs }

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

function nodeSnapshot(nodeId: string, opts: { revoked?: boolean } = {}): Record<string, unknown> {
  const revoked = opts.revoked === true
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId,
      fingerprint: fingerprint(nodeId.length + 1),
      keyGeneration: 1,
      enrolledAt: '2026-08-20T10:00:00.000Z',
      credentialExpiresAt: '2026-08-20T18:00:00.000Z',
      lifecycle: revoked ? 'revoked' : 'active',
      ...(revoked ? { revokedAt: '2026-08-20T11:45:00.000Z' } : {}),
      revocationEpoch: revoked ? 1 : 0,
    },
    descriptor: {
      protocolVersion: 1,
      nodeId,
      label: `Node ${nodeId}`,
      lifecycle: 'alive',
      health: 'alive',
      observedAt,
      supportedProtocolVersions: [1],
      capabilities: [{ id: 'coding', version: 1 }],
      healthIssues: [],
    },
    endpoints: [
      { endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${nodeId.replace(/_/g, '-')}.internal:8443` },
    ],
    revision: 1,
    observedAt,
  }
}

interface SessionOpts {
  sessionId: string
  nodeId: string
  workspaceId?: string
  lifecycle?: 'open' | 'archived'
  sessionObservedAt?: string
}

function sessionSnapshot(opts: SessionOpts): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1,
      sessionId: opts.sessionId,
      nodeId: opts.nodeId,
      workspaceId: opts.workspaceId ?? 'ws_repo',
      kind: 'coding',
      createdAt: '2026-08-20T11:00:00.000Z',
      lastActivityAt: '2026-08-20T11:30:00.000Z',
      lifecycle: opts.lifecycle ?? 'open',
      activation: 'cold',
      lastEventSeq: null,
    },
    revision: 1,
    observedAt: opts.sessionObservedAt ?? observedAt,
  }
}

function event(seq: number, type: string, data: unknown, nodeId: string, sessionId: string): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId,
    sessionId,
    seq,
    occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString(),
    type,
    data,
  }
}

const SECRET = 'do-not-leak-this-message-body'

// A live control plane: two reachable nodes (alpha, bravo), one revoked node
// (ghost), a directory of their sessions, a projection store folding alpha's
// session, and a connection view. Every read model is a real M3 instance; the
// connection view surfaces real M3 ConnectionState/SubscriptionState values.
function control(): UiRuntimeViews {
  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot('node_alpha'))
  nodes.ingest(nodeSnapshot('node_bravo'))
  nodes.ingest(nodeSnapshot('node_ghost', { revoked: true }))

  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot({ sessionId: 'session_alpha', nodeId: 'node_alpha' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_arch', nodeId: 'node_alpha', lifecycle: 'archived' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_bravo', nodeId: 'node_bravo' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_ghost', nodeId: 'node_ghost' }))
  // A session whose observation is 10 minutes old — stale beyond the 60s horizon.
  sessions.ingest(sessionSnapshot({ sessionId: 'session_stale', nodeId: 'node_alpha', sessionObservedAt: '2026-08-20T11:50:00.000Z' }))

  const store = new ProjectionStore({ nodes })
  store.ingest({
    storeVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    events: [
      event(1, 'session.state', { lifecycle: 'open', activation: 'live', activity: 'running' }, 'node_alpha', 'session_alpha'),
      event(2, 'message.user', { text: SECRET, truncated: false }, 'node_alpha', 'session_alpha'),
      event(3, 'message.assistant', { text: SECRET, truncated: false }, 'node_alpha', 'session_alpha'),
      event(4, 'approval.requested', { approvalId: 'appr_1', operation: 'workspace.write', expiresAt: '2026-08-20T12:10:00.000Z' }, 'node_alpha', 'session_alpha'),
      event(5, 'approval.outcome', { approvalId: 'appr_1', outcome: 'approved' }, 'node_alpha', 'session_alpha'),
    ],
  })

  const connections: ConnectionView = (() => {
    const conn = new Map<string, ConnectionState>([
      ['node_alpha', Object.freeze({ version: 1, nodeId: 'node_alpha', phase: 'connected', attempt: 0, lastContactAtMs: nowMs - 5_000, subscriptions: 1 }) as ConnectionState],
      ['node_bravo', Object.freeze({ version: 1, nodeId: 'node_bravo', phase: 'backoff', attempt: 2, nextAttemptAtMs: nowMs + 4_000, subscriptions: 0 }) as ConnectionState],
    ])
    const subs = new Map<string, SubscriptionState>([
      ['node_alpha/session_alpha', Object.freeze({ version: 1, nodeId: 'node_alpha', sessionId: 'session_alpha', lastAppliedSeq: 5, caughtUp: true }) as SubscriptionState],
    ])
    return {
      getConnection: nodeId => conn.get(nodeId),
      getSubscription: (nodeId, sessionId) => subs.get(`${nodeId}/${sessionId}`),
    }
  })()

  return { nodes, sessions, connections, activity: store, routing: { nodes, sessions } }
}

const caller: CallerContext = parseCallerContext({
  uiRuntimeVersion: 1,
  userId: 'user_gary',
  deviceId: 'device_phone',
  requestId: 'req_0001',
})

function promptCommand(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    protocolVersion: 1,
    requestId: 'req_0001',
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    type: 'session.prompt',
    payload: { text: 'run the build' },
    ...overrides,
  }
}

describe('auth — caller context', () => {
  it('parses a bounded, reference-only caller context', () => {
    expect(caller.userId).toBe('user_gary')
    expect(caller.deviceId).toBe('device_phone')
  })

  it('is fail-closed on a missing identity', () => {
    expect(() => parseCallerContext({ uiRuntimeVersion: 1, deviceId: 'device_phone' }))
      .toThrowError(UiRuntimeError)
  })

  it('rejects any credential-like field (strict, redaction-safe)', () => {
    expect(() => parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId: 'device_phone', token: 'secret-bearer' }))
      .toThrowError(UiRuntimeError)
  })
})

describe('navigation — nodes and sessions', () => {
  it('lists nodes with reachability and endpoints only when reachable', () => {
    const snapshot = new UiRuntime(control(), caller).snapshot(options)
    const alpha = snapshot.nodes.find(n => n.nodeId === 'node_alpha')!
    const ghost = snapshot.nodes.find(n => n.nodeId === 'node_ghost')!
    expect(alpha.reachability).toBe('reachable')
    expect(alpha.endpoints).toHaveLength(1)
    expect(ghost.reachability).toBe('revoked')
    expect(ghost.endpoints).toBeUndefined()
    // Deterministic, id-sorted.
    expect(snapshot.nodes.map(n => n.nodeId)).toEqual(['node_alpha', 'node_bravo', 'node_ghost'])
  })

  it('lists sessions with their owning node and routability', () => {
    const snapshot = new UiRuntime(control(), caller).snapshot(options)
    const byId = Object.fromEntries(snapshot.sessions.map(s => [s.sessionId, s]))
    expect(byId.session_alpha.nodeId).toBe('node_alpha')
    expect(byId.session_alpha.routable).toBe('routable')
    expect(byId.session_arch.routable).toBe('archived')
    expect(byId.session_stale.routable).toBe('stale')
  })
})

describe('connection state', () => {
  it('projects fresh and stale per node, reusing the M3 freshness classifier', () => {
    const snapshot = new UiRuntime(control(), caller).snapshot(options)
    const byId = Object.fromEntries(snapshot.connections.map(c => [c.nodeId, c]))
    expect(byId.node_alpha.phase).toBe('connected')
    expect(byId.node_alpha.freshness).toBe('fresh')
    expect(byId.node_bravo.phase).toBe('backoff')
    expect(byId.node_bravo.freshness).toBe('stale')
    // Only nodes with a connection appear (the revoked node has none).
    expect(byId.node_ghost).toBeUndefined()
  })
})

describe('event projection', () => {
  it('surfaces the redaction-safe activity summary and its source revision', () => {
    const runtime = new UiRuntime(control(), caller)
    const summary = runtime.sessionActivity('session_alpha')!
    expect(summary.sourceSeq).toBe(5)
    expect(summary.userMessages).toBe(1)
    expect(summary.assistantMessages).toBe(1)
    expect(summary.approvalsRequested).toBe(1)
    expect(summary.approvalsResolved).toBe(1)
    expect(summary.activity).toBe('running')
    // The fold retains no message body.
    expect(JSON.stringify(summary)).not.toContain(SECRET)
  })

  it('surfaces the reconnect cursor without asserting liveness', () => {
    const cursor = new UiRuntime(control(), caller).sessionSubscription('node_alpha', 'session_alpha')!
    expect(cursor.lastAppliedSeq).toBe(5)
    expect(cursor.caughtUp).toBe(true)
  })
})

describe('commands — fail-closed planning, no execution', () => {
  const runtime = () => new UiRuntime(control(), caller)

  it('plans a prompt to the owning node with endpoints and caller', () => {
    const plan = runtime().planCommand(promptCommand(), options)
    expect(isDispatchable(plan)).toBe(true)
    if (!isDispatchable(plan)) throw new Error('unreachable')
    expect(plan.nodeId).toBe('node_alpha')
    expect(plan.endpoints).toHaveLength(1)
    expect(plan.caller.userId).toBe('user_gary')
    expect(plan.command.type).toBe('session.prompt')
  })

  it('plans steer, interrupt, and approval.respond alike', () => {
    const steer = runtime().planCommand(promptCommand({ type: 'session.steer', payload: { text: 'wait' } }), options)
    const interrupt = runtime().planCommand(promptCommand({ type: 'session.interrupt', payload: {} }), options)
    const approve = runtime().planCommand(promptCommand({ type: 'approval.respond', payload: { approvalId: 'appr_2', decision: 'approve' } }), options)
    expect([steer.outcome, interrupt.outcome, approve.outcome]).toEqual(['dispatchable', 'dispatchable', 'dispatchable'])
  })

  it('refuses without a caller', () => {
    const plan = new UiRuntime(control(), null).planCommand(promptCommand(), options)
    expect(plan.outcome).toBe('no-caller')
    expect(plan.endpoints).toBeUndefined()
  })

  it('refuses a malformed command as data, not a throw', () => {
    expect(runtime().planCommand({ type: 'session.prompt' }, options).outcome).toBe('invalid-command')
  })

  it('refuses an unknown session, a wrong owner, an archived, a stale, and an unreachable target', () => {
    expect(runtime().planCommand(promptCommand({ sessionId: 'session_missing' }), options).outcome).toBe('unknown-session')
    expect(runtime().planCommand(promptCommand({ nodeId: 'node_bravo' }), options).outcome).toBe('node-mismatch')
    expect(runtime().planCommand(promptCommand({ sessionId: 'session_arch' }), options).outcome).toBe('archived')
    expect(runtime().planCommand(promptCommand({ sessionId: 'session_stale' }), options).outcome).toBe('stale')
    expect(runtime().planCommand(promptCommand({ sessionId: 'session_ghost', nodeId: 'node_ghost' }), options).outcome).toBe('unreachable')
  })

  it('throws invalid-query on a malformed clock', () => {
    expect(() => runtime().planCommand(promptCommand(), { now: 'not-a-time', maxAgeMs })).toThrowError(UiRuntimeError)
  })

  it('adds no execution authority — the destination is exactly routing’s, derivable without the runtime', () => {
    const views = control()
    const plan = new UiRuntime(views, caller).planCommand(promptCommand(), options)
    if (!isDispatchable(plan)) throw new Error('expected dispatchable')
    const intent = parseRoutingIntent({ routingVersion: ROUTING_VERSION, target: 'session', sessionId: 'session_alpha' })
    const decision = resolveRoute(views.routing, intent, options)
    expect(plan.endpoints).toEqual(decision.endpoints)
  })
})

describe('projection consumer — the runtime holds no authority', () => {
  it('reproduces the same snapshot and plan from the read models without the runtime', () => {
    const views = control()
    const runtime = new UiRuntime(views, caller)
    expect(projectUiSnapshot(views, caller, options)).toEqual(runtime.snapshot(options))
    expect(planCommand(views, caller, promptCommand(), options)).toEqual(runtime.planCommand(promptCommand(), options))
  })

  it('leaks no message body, credential, or event payload when serialized', () => {
    const runtime = new UiRuntime(control(), caller)
    const blob = JSON.stringify(runtime.snapshot(options)) + JSON.stringify(runtime.planCommand(promptCommand(), options))
    expect(blob).not.toContain(SECRET)
    expect(blob).not.toContain('secret-bearer')
    expect(blob).not.toContain('sha256:')
  })
})
