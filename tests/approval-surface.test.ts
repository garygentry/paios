import { describe, expect, it } from 'vitest'
import { ConnectionManager, type Clock, type ConnectRequest } from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import {
  ProjectionStore,
  foldOpenApprovals,
  projectOpenApprovals,
  type OpenApprovalsProjection,
} from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  parseCallerContext,
  type CallerContext,
  type ConnectionView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'
import {
  ConversationError,
  planConversationCommand,
  projectApprovalSurface,
  projectConversationView,
  type Viewport,
} from '../packages/conversation/src/index.js'

// M4.5 — approval surface (Milestone 4 gate's approval clause).
//
// An in-flight, node-owned approval is projected into a bounded, redaction-safe,
// touch-friendly view-model (operation tier, requested-at, expiry HORIZON) and its
// approve/deny is driven through the EXISTING fail-closed approval.respond dispatch
// seam (M4.2 planCommand). The surface is a projection CONSUMER: the node issues,
// decides, and enforces; the UI displays and plans. It never self-approves, widens
// scope, or invents a grant.
//
// Deterministic and offline: opaque IDs, an injected clock, real M2.4/M3.x/M4.x
// instances. No network, socket, timer, model, credential, or DOM.

const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const nowMs = Date.parse(now)
const maxAgeMs = 60_000
const options = { now, maxAgeMs }
const PHONE: Viewport = { width: 390 }
const TABLET: Viewport = { width: 820 }
const DESKTOP: Viewport = { width: 1440 }
const NODE = 'node_alpha'
const SESSION = 'session_code'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// One node-owned event order that ends with TWO open approvals of different tiers
// (one fresh, one already past its node-issued expiry) and ONE resolved approval
// (which must be absent from the surface). Times are derived from seq.
type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return { protocolVersion: 1, nodeId: NODE, sessionId: SESSION, seq, occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString() }
}
const FRESH_EXPIRY = '2026-08-20T12:10:00.000Z' // 570s after now
const PAST_EXPIRY = '2026-08-20T12:00:20.000Z' // 10s before now
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'cold' } },
  { ...base(1), type: 'message.user', data: { text: 'user-message-body', truncated: false } },
  { ...base(2), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } },
  { ...base(3), type: 'approval.requested', data: { approvalId: 'ap_write', operation: 'workspace.write', expiresAt: FRESH_EXPIRY } },
  { ...base(4), type: 'approval.requested', data: { approvalId: 'ap_net', operation: 'network.access', expiresAt: FRESH_EXPIRY } },
  { ...base(5), type: 'approval.outcome', data: { approvalId: 'ap_net', outcome: 'approved' } },
  { ...base(6), type: 'approval.requested', data: { approvalId: 'ap_pub', operation: 'repository.publish', expiresAt: PAST_EXPIRY } },
]
const LATEST = 6

function nodeSnapshot(reachable = true): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId: NODE, fingerprint: fingerprint(7),
      keyGeneration: 1, enrolledAt: '2026-08-20T10:00:00.000Z',
      // Unreachable nodes are modelled by an expired credential (reachabilityOf → 'expired').
      credentialExpiresAt: reachable ? '2026-08-20T18:00:00.000Z' : '2026-08-20T11:00:00.000Z',
      lifecycle: 'active', revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1, nodeId: NODE, label: `Node ${NODE}`,
      lifecycle: 'alive', health: 'alive',
      observedAt, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'node-alpha.internal:8443' }],
    revision: 1, observedAt,
  }
}
function sessionSnapshot(lifecycle: 'open' | 'archived' = 'open'): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: SESSION, nodeId: NODE, workspaceId: 'ws_repo', kind: 'coding',
      createdAt: '2026-08-20T11:00:00.000Z', lastActivityAt: '2026-08-20T11:30:00.000Z',
      lifecycle, activation: lifecycle === 'archived' ? 'cold' : 'live',
      ...(lifecycle === 'archived' ? {} : { activity: 'running' }), lastEventSeq: LATEST,
    },
    revision: 1, observedAt,
  }
}

class FakeClock implements Clock {
  constructor(private ms: number) {}
  now(): number { return this.ms }
}
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}
function batchOf(afterSeq: number | null, throughSeq: number | null, caughtUp = true): Record<string, unknown> {
  return { nodeId: NODE, sessionId: SESSION, afterSeq, throughSeq, caughtUp }
}
function eventsBetween(afterSeq: number | null, throughSeq: number): readonly Ev[] {
  const lo = afterSeq === null ? 0 : afterSeq + 1
  return EVENTS.filter(e => (e.seq as number) >= lo && (e.seq as number) <= throughSeq)
}

interface DeviceOptions {
  reachable?: boolean
  lifecycle?: 'open' | 'archived'
  lastContactMsAgo?: number
  viewport?: Viewport
}

// One device client: an independent projection consumer with its own connection
// manager (its own cursor + clock) and its own store, over a shared control plane.
class Device {
  readonly nodes = new NodeRegistry()
  readonly sessions: SessionDirectory
  readonly manager: ConnectionManager
  readonly store: ProjectionStore
  readonly caller: CallerContext
  private readonly viewport: Viewport

  constructor(opts: DeviceOptions = {}) {
    this.nodes.ingest(nodeSnapshot(opts.reachable ?? true))
    this.sessions = new SessionDirectory({ nodes: this.nodes })
    this.sessions.ingest(sessionSnapshot(opts.lifecycle ?? 'open'))
    this.store = new ProjectionStore({ nodes: this.nodes })
    this.manager = new ConnectionManager({ clock: new FakeClock(nowMs - (opts.lastContactMsAgo ?? 5_000)), transport: new RecordingTransport() })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId: 'device_phone', requestId: 'req_0001' })
    this.viewport = opts.viewport ?? PHONE
  }

  open(afterSeq: number | null = null): void {
    this.manager.openConnection(NODE)
    this.manager.subscribe(NODE, SESSION, afterSeq)
    this.manager.recordConnected(NODE)
  }
  apply(afterSeq: number | null, throughSeq: number, caughtUp = true) {
    this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    return this.store.ingest({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: eventsBetween(afterSeq, throughSeq) })
  }
  disconnect(): void { this.manager.recordDisconnected(NODE) }
  reconnect(): void { this.manager.recordConnected(NODE) }

  views(): UiRuntimeViews {
    const connections: ConnectionView = {
      getConnection: nodeId => this.manager.connectionOf(nodeId),
      getSubscription: (nodeId, sessionId) => {
        const s = this.manager.subscriptionOf(sessionId)
        return s && s.nodeId === nodeId ? s : undefined
      },
    }
    return { nodes: this.nodes, sessions: this.sessions, connections, activity: this.store, routing: { nodes: this.nodes, sessions: this.sessions } }
  }
  surface(caller: CallerContext | null = this.caller, viewport = this.viewport) {
    return projectApprovalSurface(this.views(), caller, SESSION, viewport, options)
  }
  plan(command: unknown) {
    return planConversationCommand(this.views(), this.caller, command, options)
  }
}
function respondCommand(caller: CallerContext, approvalId: string, decision: 'approve' | 'deny' = 'approve'): Record<string, unknown> {
  return { protocolVersion: 1, requestId: caller.requestId, nodeId: NODE, sessionId: SESSION, type: 'approval.respond', payload: { approvalId, decision } }
}
function projectionInput(events: readonly Ev[], previous?: OpenApprovalsProjection): Record<string, unknown> {
  return { storeVersion: 1, nodeId: NODE, sessionId: SESSION, ...(previous ? { previous } : {}), events }
}

describe('M4.5 — operation, requested-at, and grant duration are visible', () => {
  it('projects each OPEN approval with its tier, requested-at, and expiry horizon; a resolved one is absent', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)
    const surface = d.surface()

    expect(surface.open).toBe(2)
    expect(surface.pending.map(c => c.approvalId)).toEqual(['ap_write', 'ap_pub']) // sorted by requestedSeq; ap_net resolved → absent
    expect(surface.open).toBe(surface.pending.length)

    const write = surface.pending[0]!
    expect(write.operation).toBe('workspace.write')
    expect(write.requestedAt).toBe('2026-08-20T12:00:03.000Z')
    expect(write.expiresAt).toBe(FRESH_EXPIRY)
    // Grant DURATION as a horizon relative to `now` — never a liveness claim.
    expect(write.expiresInMs).toBe(Date.parse(FRESH_EXPIRY) - nowMs)
    expect(write.expired).toBe(false)

    const pub = surface.pending[1]!
    expect(pub.operation).toBe('repository.publish')
    expect(pub.expiresInMs).toBe(Date.parse(PAST_EXPIRY) - nowMs) // negative
    expect(pub.expired).toBe(true)
  })
})

describe('M4.5 — touch-friendly presentation across widths', () => {
  it('takes over the composer at phone/tablet widths and is an inline panel on desktop, with identical content', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)
    const phone = d.surface(d.caller, PHONE)
    const tablet = d.surface(d.caller, TABLET)
    const desktop = d.surface(d.caller, DESKTOP)

    expect(phone.presentation).toBe('composer-takeover')
    expect(tablet.presentation).toBe('composer-takeover')
    expect(desktop.presentation).toBe('inline-panel')
    // The approval CONTENT is node-owned and width-independent — only presentation changes.
    expect(desktop.pending).toEqual(phone.pending)
    expect(tablet.pending).toEqual(phone.pending)
  })
})

describe('M4.5 — approve/deny is gated by the real dispatch seam', () => {
  it('enables respond only when routable + fresh + not expired, and an enabled affordance is actually dispatchable', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)
    const surface = d.surface()
    const write = surface.pending[0]!
    const pub = surface.pending[1]!

    // Fresh, routable, not expired → enabled; approve and deny share the gate.
    expect(write.respond.approve).toEqual({ enabled: true })
    expect(write.respond.deny).toEqual({ enabled: true })
    // The enabled affordance is truly dispatchable through the SAME approval.respond seam.
    expect(d.plan(respondCommand(d.caller, 'ap_write', 'approve')).outcome).toBe('dispatchable')
    expect(d.plan(respondCommand(d.caller, 'ap_write', 'deny')).outcome).toBe('dispatchable')

    // Past its node-issued expiry → disabled 'expired' (a fact from the event, not liveness).
    expect(pub.respond.approve).toEqual({ enabled: false, reason: 'expired' })
    expect(pub.respond.deny).toEqual({ enabled: false, reason: 'expired' })
  })

  it('fail-closed: no caller, unknown session, archived, unreachable, and a reconnecting phone', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)

    // No caller → the surface still shows the request but cannot act (rule 7).
    const noCaller = d.surface(null)
    expect(noCaller.open).toBe(2)
    expect(noCaller.pending[0]!.respond.approve).toEqual({ enabled: false, reason: 'no-caller' })

    // Unknown session → empty surface; the UI never invents an approval.
    const unknown = projectApprovalSurface(d.views(), d.caller, 'session_missing', PHONE, options)
    expect(unknown).toEqual({ open: 0, presentation: 'composer-takeover', pending: [] })

    // Archived session → disabled 'archived'.
    const archived = new Device({ lifecycle: 'archived' }); archived.open(); archived.apply(null, LATEST)
    expect(archived.surface().pending[0]!.respond.approve).toEqual({ enabled: false, reason: 'archived' })

    // Unreachable node → disabled 'unreachable'.
    const lost = new Device({ reachable: false }); lost.open(); lost.apply(null, LATEST)
    expect(lost.surface().pending[0]!.respond.approve).toEqual({ enabled: false, reason: 'unreachable' })

    // Reconnecting phone (stale link) → routable but disabled 'connection-stale'.
    const stale = new Device({ lastContactMsAgo: 120_000 }); stale.open(); stale.apply(null, LATEST)
    expect(stale.surface().pending[0]!.respond.approve).toEqual({ enabled: false, reason: 'connection-stale' })
  })
})

describe('M4.5 — projection consumer: no authority, rebuildable, order-independent', () => {
  it('adds no authority — the destination is routing’s and the projection is re-derivable from node events', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)

    // The surface issues no grant and carries no decision — only a dispatch PLAN,
    // whose destination equals routing’s (derivable without the surface).
    const plan = d.plan(respondCommand(d.caller, 'ap_write'))
    expect(plan.outcome).toBe('dispatchable')
    expect(plan.nodeId).toBe(NODE)

    // The open-approvals projection is re-derivable directly from the node’s own
    // events with no store present (single source of truth, rule 8).
    const rederived = projectOpenApprovals(projectionInput(EVENTS))
    expect(JSON.stringify(rederived)).toBe(JSON.stringify(d.store.getOpenApprovals(SESSION)))
  })

  it('is order-independent — a two-batch fold equals a whole fold', () => {
    const whole = projectOpenApprovals(projectionInput(EVENTS))
    const firstHalf = projectOpenApprovals(projectionInput(EVENTS.slice(0, 4)))
    const continued = projectOpenApprovals(projectionInput(EVENTS.slice(4), firstHalf))
    expect(continued).toEqual(whole)
    // foldOpenApprovals refuses a re-delivered (stale) prefix fail-closed.
    expect(() => foldOpenApprovals(whole, EVENTS.slice(0, 1) as never, { nodeId: NODE, sessionId: SESSION }))
      .toThrowError()
  })
})

describe('M4.5 — reconnect while an approval is open', () => {
  it('resumes from the retained cursor with the same open set, matching a one-shot device', () => {
    const device = new Device(); device.open(); device.apply(null, 3) // through the first approval
    device.disconnect()
    device.reconnect()
    device.apply(3, LATEST) // resume from the retained cursor — no gap, no duplicate
    expect(device.store.getOpenApprovals(SESSION)!.sourceSeq).toBe(LATEST)

    const oneShot = new Device(); oneShot.open(); oneShot.apply(null, LATEST)
    expect(device.surface().pending).toEqual(oneShot.surface().pending)

    // Re-applying an overlapping range is discarded idempotently (no duplicate).
    expect(device.apply(2, LATEST).status).toBe('duplicate')
    expect(device.surface().pending.map(c => c.approvalId)).toEqual(['ap_write', 'ap_pub'])
  })
})

describe('M4.5 — redaction-safe, and the conversation view embeds the surface', () => {
  it('leaks no message body, credential, fingerprint, or address in the surface or projection', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)
    const blob = JSON.stringify(d.surface()) + JSON.stringify(d.store.getOpenApprovals(SESSION))
    for (const sentinel of ['user-message-body', 'sha256:', '.internal:8443', 'bearer', 'token']) {
      expect(blob).not.toContain(sentinel)
    }
    // Only opaque ids, the operation enum, and timestamps are present.
    expect(blob).toContain('ap_write')
    expect(blob).toContain('workspace.write')
  })

  it('the ConversationView.approvals field IS the approval surface', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)
    const view = projectConversationView(d.views(), d.caller, SESSION, PHONE, options)
    expect(view.approvals).toEqual(d.surface())
    expect(view.approvals.open).toBe(2)
  })

  it('malformed clock and viewport fail closed', () => {
    const d = new Device(); d.open(); d.apply(null, LATEST)
    expect(() => projectApprovalSurface(d.views(), d.caller, SESSION, PHONE, { now: 'not-a-date', maxAgeMs })).toThrowError(ConversationError)
    expect(() => projectApprovalSurface(d.views(), d.caller, SESSION, { width: -1 }, options)).toThrowError(ConversationError)
  })
})
