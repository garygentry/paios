import { describe, expect, it } from 'vitest'
import type { ConnectionState, SubscriptionState } from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore } from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  isDispatchable,
  parseCallerContext,
  planCommand,
  type CallerContext,
  type ConnectionView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'
import {
  ConversationController,
  ConversationError,
  breakpointOf,
  layoutFor,
  planConversationCommand,
  projectConversationView,
  type ConversationOptions,
  type Viewport,
} from '../packages/conversation/src/index.js'

// One deterministic, offline clock. Nodes and sessions are observed 30s before
// `now`, inside the 60s horizon, so a reachable/routable target is genuinely
// current on every seam.
const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const nowMs = Date.parse(now)
const maxAgeMs = 60_000
const options: ConversationOptions = { now, maxAgeMs }
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1440 }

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
      workspaceId: 'ws_repo',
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

interface ControlKnobs {
  // alpha's live connection phase/contact. Default: fresh & connected.
  alphaConnected?: boolean
  // alpha's subscription cursor caught up. Default: true.
  alphaCaughtUp?: boolean
  // fold a running turn onto alpha's session. Default: true.
  alphaRunning?: boolean
}

// A live control plane: reachable nodes alpha (the session under test) and bravo,
// a revoked node ghost; alpha's session, an archived one, a stale one, and one on
// ghost; a projection store folding alpha's session; and a connection view.
function control(knobs: ControlKnobs = {}): UiRuntimeViews {
  const alphaConnected = knobs.alphaConnected ?? true
  const alphaCaughtUp = knobs.alphaCaughtUp ?? true
  const alphaRunning = knobs.alphaRunning ?? true

  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot('node_alpha'))
  nodes.ingest(nodeSnapshot('node_bravo'))
  nodes.ingest(nodeSnapshot('node_ghost', { revoked: true }))

  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot({ sessionId: 'session_alpha', nodeId: 'node_alpha' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_arch', nodeId: 'node_alpha', lifecycle: 'archived' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_bravo', nodeId: 'node_bravo' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_ghost', nodeId: 'node_ghost' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_stale', nodeId: 'node_alpha', sessionObservedAt: '2026-08-20T11:50:00.000Z' }))

  const store = new ProjectionStore({ nodes })
  store.ingest({
    storeVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    events: [
      event(1, 'session.state', { lifecycle: 'open', activation: 'live', activity: alphaRunning ? 'running' : 'idle' }, 'node_alpha', 'session_alpha'),
      event(2, 'message.user', { text: SECRET, truncated: false }, 'node_alpha', 'session_alpha'),
      event(3, 'message.assistant', { text: SECRET, truncated: false }, 'node_alpha', 'session_alpha'),
      event(4, 'approval.requested', { approvalId: 'appr_1', operation: 'workspace.write', expiresAt: '2026-08-20T12:10:00.000Z' }, 'node_alpha', 'session_alpha'),
      event(5, 'approval.outcome', { approvalId: 'appr_1', outcome: 'approved' }, 'node_alpha', 'session_alpha'),
    ],
  })

  const connections: ConnectionView = (() => {
    const conn = new Map<string, ConnectionState>([
      ['node_alpha', Object.freeze(
        alphaConnected
          ? { version: 1, nodeId: 'node_alpha', phase: 'connected', attempt: 0, lastContactAtMs: nowMs - 5_000, subscriptions: 1 }
          : { version: 1, nodeId: 'node_alpha', phase: 'backoff', attempt: 2, nextAttemptAtMs: nowMs + 4_000, subscriptions: 0 },
      ) as ConnectionState],
      ['node_bravo', Object.freeze({ version: 1, nodeId: 'node_bravo', phase: 'backoff', attempt: 2, nextAttemptAtMs: nowMs + 4_000, subscriptions: 0 }) as ConnectionState],
    ])
    const subs = new Map<string, SubscriptionState>([
      ['node_alpha/session_alpha', Object.freeze({ version: 1, nodeId: 'node_alpha', sessionId: 'session_alpha', lastAppliedSeq: alphaCaughtUp ? 5 : 2, caughtUp: alphaCaughtUp }) as SubscriptionState],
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

function view(sessionId: string, viewport: Viewport, knobs?: ControlKnobs, c: CallerContext | null = caller) {
  return projectConversationView(control(knobs), c, sessionId, viewport, options)
}

describe('responsive layout — the narrow-viewport concession chain', () => {
  it('classifies phone, tablet, and desktop widths', () => {
    expect(breakpointOf(390)).toBe('compact')
    expect(breakpointOf(768)).toBe('regular')
    expect(breakpointOf(1440)).toBe('expanded')
  })

  it('collapses sidebar and details off the primary axis at phone width', () => {
    const phone = layoutFor(PHONE)
    expect(phone.breakpoint).toBe('compact')
    expect(phone.primary).toBe('conversation')
    expect(phone.sidebar).toBe('drawer')
    expect(phone.details).toBe('sheet')
    expect(phone.composer).toBe('docked')
  })

  it('gives desktop a fixed sidebar and a details panel', () => {
    const desk = layoutFor(DESKTOP)
    expect(desk.sidebar).toBe('fixed')
    expect(desk.details).toBe('panel')
  })

  it('is fail-closed on a malformed width', () => {
    expect(() => layoutFor({ width: Number.NaN })).toThrowError(ConversationError)
    expect(() => layoutFor({ width: -1 })).toThrowError(ConversationError)
  })

  it('reflects the viewport in the conversation view', () => {
    expect(view('session_alpha', PHONE).layout.breakpoint).toBe('compact')
    expect(view('session_alpha', DESKTOP).layout.breakpoint).toBe('expanded')
  })
})

describe('stream, progress, and errors — redaction-safe', () => {
  it('surfaces stream counts and activity from the activity summary', () => {
    const v = view('session_alpha', PHONE)
    expect(v.stream.activation).toBe('live')
    expect(v.stream.activity).toBe('running')
    expect(v.stream.userMessages).toBe(1)
    expect(v.stream.assistantMessages).toBe(1)
    expect(v.stream.sourceSeq).toBe(5)
    expect(v.approvals.open).toBe(0)
    expect(v.errors).toBe(0)
    expect(v.progress).toBe('running')
  })

  it('leaks no message body when serialized', () => {
    const blob = JSON.stringify(view('session_alpha', PHONE))
    expect(blob).not.toContain(SECRET)
    expect(blob).not.toContain('sha256:')
    expect(blob).not.toContain('.internal:8443')
  })
})

describe('reconnect — a phone on a flaky link is fail-closed', () => {
  it('shows reconnecting and disables dispatch even on a routable session', () => {
    const v = view('session_alpha', PHONE, { alphaConnected: false })
    expect(v.connection.freshness).toBe('stale')
    expect(v.connection.reconnecting).toBe(true)
    expect(v.connection.nextAttemptInMs).toBe(4_000)
    expect(v.progress).toBe('reconnecting')
    expect(v.notice).toBe('reconnecting')
    expect(v.controls.prompt).toEqual({ enabled: false, reason: 'connection-stale' })
    expect(v.controls.steer.reason).toBe('connection-stale')
    expect(v.controls.interrupt.reason).toBe('connection-stale')
  })
})

describe('suspension / resume — the reconnect cursor', () => {
  it('shows catching-up while the cursor lags, then enables when caught up', () => {
    const lagging = view('session_alpha', PHONE, { alphaCaughtUp: false })
    expect(lagging.progress).toBe('catching-up')
    expect(lagging.resume).toEqual({ lastAppliedSeq: 2, caughtUp: false })
    // Catching up does not by itself disable dispatch — the link is fresh.
    expect(lagging.controls.prompt.enabled).toBe(true)

    const caught = view('session_alpha', PHONE)
    expect(caught.resume).toEqual({ lastAppliedSeq: 5, caughtUp: true })
    expect(caught.controls.prompt.enabled).toBe(true)
  })
})

describe('prompt / steer / interrupt controls', () => {
  it('enables all three on a live, fresh, routable session', () => {
    const v = view('session_alpha', PHONE)
    expect(v.controls.prompt.enabled).toBe(true)
    expect(v.controls.steer.enabled).toBe(true)
    expect(v.controls.interrupt.enabled).toBe(true)
  })

  it('disables steer and interrupt (not prompt) when the session is idle', () => {
    const v = view('session_alpha', PHONE, { alphaRunning: false })
    expect(v.progress).toBe('idle')
    expect(v.controls.prompt.enabled).toBe(true)
    expect(v.controls.steer).toEqual({ enabled: false, reason: 'not-running' })
    expect(v.controls.interrupt).toEqual({ enabled: false, reason: 'not-running' })
  })

  it('refuses everything without a caller', () => {
    const v = view('session_alpha', PHONE, {}, null)
    expect(v.controls.prompt).toEqual({ enabled: false, reason: 'no-caller' })
    expect(v.controls.interrupt.reason).toBe('no-caller')
  })
})

describe('fail-closed on absent / wrong-state sessions', () => {
  it('marks an unknown session with no owner and all controls disabled', () => {
    const v = view('session_missing', PHONE)
    expect(v.nodeId).toBe('')
    expect(v.notice).toBe('unknown-session')
    expect(v.controls.prompt.reason).toBe('unknown-session')
  })

  it('marks archived, stale, and unreachable sessions', () => {
    expect(view('session_arch', PHONE).notice).toBe('archived')
    expect(view('session_arch', PHONE).controls.prompt.reason).toBe('archived')
    expect(view('session_stale', PHONE).notice).toBe('stale')
    expect(view('session_stale', PHONE).controls.prompt.reason).toBe('stale')
    expect(view('session_ghost', PHONE).notice).toBe('unreachable')
    expect(view('session_ghost', PHONE).controls.prompt.reason).toBe('unreachable')
  })

  it('is fail-closed on a malformed clock', () => {
    expect(() => projectConversationView(control(), caller, 'session_alpha', PHONE, { now: 'nope', maxAgeMs }))
      .toThrowError(ConversationError)
  })
})

// The gate the surface renders must never offer an action the M4.2 planner refuses.
describe('controls agree with the M4.2 planCommand', () => {
  function promptCommand(sessionId: string, nodeId: string): Record<string, unknown> {
    return { protocolVersion: 1, requestId: 'req_0001', nodeId, sessionId, type: 'session.prompt', payload: { text: 'go' } }
  }

  it('an enabled prompt is dispatchable; a disabled routing reason is non-dispatchable', () => {
    const views = control()
    const enabled = projectConversationView(views, caller, 'session_alpha', PHONE, options)
    expect(enabled.controls.prompt.enabled).toBe(true)
    expect(isDispatchable(planCommand(views, caller, promptCommand('session_alpha', 'node_alpha'), options))).toBe(true)

    for (const [sessionId, node] of [['session_arch', 'node_alpha'], ['session_stale', 'node_alpha'], ['session_ghost', 'node_ghost'], ['session_missing', 'node_alpha']] as const) {
      const v = projectConversationView(views, caller, sessionId, PHONE, options)
      expect(v.controls.prompt.enabled).toBe(false)
      expect(isDispatchable(planCommand(views, caller, promptCommand(sessionId, node), options))).toBe(false)
    }
  })

  it('planConversationCommand delegates to routing — the destination is derivable without this package', () => {
    const views = control()
    const plan = planConversationCommand(views, caller, promptCommand('session_alpha', 'node_alpha'), options)
    const direct = planCommand(views, caller, promptCommand('session_alpha', 'node_alpha'), options)
    expect(plan).toEqual(direct)
    if (!isDispatchable(plan)) throw new Error('expected dispatchable')
    expect(plan.endpoints).toEqual(isDispatchable(direct) ? direct.endpoints : undefined)
  })
})

describe('projection consumer — the controller holds no authority', () => {
  it('reproduces the same view from the read models without the controller', () => {
    const views = control()
    const clock = () => options
    const controller = new ConversationController(views, caller, { sessionId: 'session_alpha', viewport: PHONE, clock })
    expect(projectConversationView(views, caller, 'session_alpha', PHONE, options)).toEqual(controller.getSnapshot())
  })

  it('is a SnapshotSource: getSnapshot reflects viewport and selection changes, and notifies', () => {
    const controller = new ConversationController(control(), caller, { sessionId: 'session_alpha', viewport: PHONE, clock: () => options })
    let ticks = 0
    const off = controller.subscribe(() => { ticks += 1 })
    expect(controller.getSnapshot().layout.breakpoint).toBe('compact')
    controller.setViewport(DESKTOP)
    expect(controller.getSnapshot().layout.breakpoint).toBe('expanded')
    controller.select('session_arch')
    expect(controller.getSnapshot().notice).toBe('archived')
    expect(ticks).toBe(2)
    off()
    controller.setViewport(PHONE)
    expect(ticks).toBe(2) // unsubscribed
  })

  it('leaks no credential, body, or address across a serialized controller snapshot', () => {
    const controller = new ConversationController(control(), caller, { sessionId: 'session_alpha', viewport: PHONE, clock: () => options })
    const blob = JSON.stringify(controller.getSnapshot())
    expect(blob).not.toContain(SECRET)
    expect(blob).not.toContain('sha256:')
    expect(blob).not.toContain('.internal:8443')
  })
})
