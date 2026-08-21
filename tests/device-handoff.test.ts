import { describe, expect, it } from 'vitest'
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
  type CallerContext,
  type ConnectionView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'
import {
  ConversationError,
  deriveHandoff,
  meetsHandoffFloor,
  parseHandoffTicket,
  planConversationCommand,
  projectConversationView,
  type ConversationOptions,
  type Viewport,
} from '../packages/conversation/src/index.js'

// M4.4 — device handoff (Milestone 4 cross-device requirement).
//
// A session started on one device (mobile) is continued on another (desktop)
// under ONE node-owned session event order. Two device clients — each an
// independent projection consumer with its OWN ConnectionManager + ProjectionStore
// over a SHARED registry/directory — fold the SAME node events and converge
// (M3.4 order-independence). Handoff carries the M2.4 reconnect cursor across a
// device boundary as a bounded ticket, not a second copy of the log (rule 8).
//
// Deterministic and offline: opaque IDs, an injected clock, real M2.4/M3.x
// instances. No network, socket, timer, model, credential, or DOM.

const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const nowMs = Date.parse(now)
const clockMs = nowMs - 5_000 // last contact 5s ago — fresh within the 60s horizon
const maxAgeMs = 60_000
const options: ConversationOptions = { now, maxAgeMs }
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1440 }
const NODE = 'node_alpha'
const SESSION = 'session_code'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// The single node-owned event order for the session. It ends on an IN-FLIGHT
// (unresolved) approval, mid-turn, so both devices must show it open and running.
type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return { protocolVersion: 1, nodeId: NODE, sessionId: SESSION, seq, occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString() }
}
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'cold' } },
  { ...base(1), type: 'message.user', data: { text: 'start-on-phone-body', truncated: false } },
  { ...base(2), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } },
  { ...base(3), type: 'message.assistant', data: { text: 'assistant-working-body', truncated: false } },
  { ...base(4), type: 'approval.requested', data: { approvalId: 'ap_write', operation: 'workspace.write', expiresAt: '2026-08-20T12:10:00.000Z' } },
]
const LATEST = 4

function nodeSnapshot(): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId: NODE, fingerprint: fingerprint(7),
      keyGeneration: 1, enrolledAt: '2026-08-20T10:00:00.000Z', credentialExpiresAt: '2026-08-20T18:00:00.000Z',
      lifecycle: 'active', revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1, nodeId: NODE, label: `Node ${NODE}`, lifecycle: 'alive', health: 'alive',
      observedAt, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'node-alpha.internal:8443' }],
    revision: 1, observedAt,
  }
}

// The node-owned session descriptor reflects the folded final state and highest seq.
function sessionSnapshot(): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: SESSION, nodeId: NODE, workspaceId: 'ws_repo', kind: 'coding',
      createdAt: '2026-08-20T11:00:00.000Z', lastActivityAt: '2026-08-20T11:30:00.000Z',
      lifecycle: 'open', activation: 'live', activity: 'running', lastEventSeq: LATEST,
    },
    revision: 1, observedAt,
  }
}

function sharedControlPlane(): { nodes: NodeRegistry; sessions: SessionDirectory } {
  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot())
  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot())
  return { nodes, sessions }
}

class FakeClock implements Clock {
  constructor(private ms = clockMs) {}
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

// One device client: an independent projection consumer over the shared control
// plane, with its own connection manager (its own cursor) and its own store.
class Device {
  readonly manager = new ConnectionManager({ clock: new FakeClock(), transport: new RecordingTransport() })
  readonly store: ProjectionStore
  readonly caller: CallerContext

  constructor(
    private readonly cp: { nodes: NodeRegistry; sessions: SessionDirectory },
    deviceId: string,
    private readonly viewport: Viewport,
  ) {
    this.store = new ProjectionStore({ nodes: cp.nodes })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId, requestId: 'req_0001' })
  }

  open(afterSeq: number | null): void {
    this.manager.openConnection(NODE)
    this.manager.subscribe(NODE, SESSION, afterSeq)
    this.manager.recordConnected(NODE)
  }

  // Apply the node-owned range (afterSeq, throughSeq] to BOTH the M2.4 cursor and
  // the activity projection — the whole point is that they advance together.
  apply(afterSeq: number | null, throughSeq: number, caughtUp = true) {
    const outcome = this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    const ingest = this.store.ingest({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: eventsBetween(afterSeq, throughSeq) })
    return { outcome, ingest }
  }

  disconnect(): void { this.manager.recordDisconnected(NODE) }
  reconnect(): void { this.manager.recordConnected(NODE) }

  private views(): UiRuntimeViews {
    const connections: ConnectionView = {
      getConnection: nodeId => this.manager.connectionOf(nodeId),
      getSubscription: (nodeId, sessionId) => {
        const s = this.manager.subscriptionOf(sessionId)
        return s && s.nodeId === nodeId ? s : undefined
      },
    }
    return { nodes: this.cp.nodes, sessions: this.cp.sessions, connections, activity: this.store, routing: { nodes: this.cp.nodes, sessions: this.cp.sessions } }
  }

  view(sessionId = SESSION) {
    return projectConversationView(this.views(), this.caller, sessionId, this.viewport, options)
  }

  plan(command: unknown) {
    return planConversationCommand(this.views(), this.caller, command, options)
  }
}

function respondCommand(deviceCaller: CallerContext): Record<string, unknown> {
  return { protocolVersion: 1, requestId: deviceCaller.requestId, nodeId: NODE, sessionId: SESSION, type: 'approval.respond', payload: { approvalId: 'ap_write', decision: 'approve' } }
}

describe('M4.4 — start on mobile, continue on desktop under one event order', () => {
  it('a phone applies the session, hands off a ticket, and a desktop continues it', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone', PHONE)
    phone.open(null)
    phone.apply(null, LATEST)

    // The phone shows a live, running turn with an open approval.
    const a = phone.view()
    expect(a.stream.activity).toBe('running')
    expect(a.approvals.open).toBe(1)
    expect(a.resume).toEqual({ lastAppliedSeq: LATEST, caughtUp: true })

    // Hand off — a bounded ticket naming the session, its owner, and the reached
    // revision. No events, no caller, no endpoint (rule 8).
    const ticket = deriveHandoff(a)!
    expect(ticket).toEqual({ handoffVersion: 1, sessionId: SESSION, nodeId: NODE, lastAppliedSeq: LATEST })

    // The desktop parses the ticket and continues — routing through the SAME
    // directory/registry, cold-replaying the node's one event order. No desktop
    // step the phone did not have.
    const carried = parseHandoffTicket(JSON.parse(JSON.stringify(ticket)))
    const desktop = new Device(cp, 'device_desktop', DESKTOP)
    desktop.open(null) // a fresh device replays from the start, not the sender's cursor
    desktop.apply(null, LATEST)

    const b = desktop.view()
    expect(meetsHandoffFloor(carried, desktop.store.getSummary(SESSION)!.sourceSeq)).toBe(true)

    // One event order → byte-identical activity projection on both devices.
    expect(JSON.stringify(desktop.store.getSummary(SESSION))).toBe(JSON.stringify(phone.store.getSummary(SESSION)))
    // Same stream, errors, and progress (only the viewport differs).
    expect(b.stream).toEqual(a.stream)
    expect(b.errors).toBe(a.errors)
    expect(b.progress).toBe(a.progress)
    // Same approval CONTENT on both devices — open count and pending detail are
    // node-owned and viewport-independent (M4.5). Only the touch presentation, a
    // width concession, differs between phone and desktop.
    expect(b.approvals.open).toBe(a.approvals.open)
    expect(b.approvals.pending).toEqual(a.approvals.pending)
    expect(a.approvals.presentation).toBe('composer-takeover')
    expect(b.approvals.presentation).toBe('inline-panel')
    // Different device carries a different layout — that is the only difference.
    expect(a.layout.breakpoint).toBe('compact')
    expect(b.layout.breakpoint).toBe('expanded')
  })

  it('gives both devices identical controllability, with the in-flight approval actionable on each', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, LATEST)
    const desktop = new Device(cp, 'device_desktop', DESKTOP); desktop.open(null); desktop.apply(null, LATEST)

    // Identical controls: same planCommand outcome and destination, no desktop-only step.
    expect(desktop.view().controls).toEqual(phone.view().controls)
    expect(phone.view().controls.prompt.enabled).toBe(true)

    // The open approval is visible AND actionable on both — approval.respond plans
    // to the owning node on each device. (The approval SURFACE detail is M4.5.)
    for (const device of [phone, desktop]) {
      expect(device.view().approvals.open).toBe(1)
      expect(device.plan(respondCommand(device.caller)).outcome).toBe('dispatchable')
    }
  })
})

describe('M4.4 — resume with no gap or duplicate, including reconnect mid-turn', () => {
  it('advances the cursor and projection together across a mid-turn disconnect, idempotently', () => {
    const cp = sharedControlPlane()
    const device = new Device(cp, 'device_phone', PHONE)
    device.open(null)

    // Apply the first half of the turn, then drop mid-turn (cursor retained).
    expect(device.apply(null, 2).outcome.status).toBe('applied')
    expect(device.manager.subscriptionOf(SESSION)!.lastAppliedSeq).toBe(2)
    device.disconnect()

    // A batch that starts BEYOND the retained cursor is a fail-closed gap.
    expect(() => device.manager.applyBatch(batchOf(3, 4))).toThrowError(/gap/)

    // Reconnect and resume from the retained revision — the durable gap (2, 4].
    device.reconnect()
    expect(device.apply(2, LATEST).outcome.status).toBe('applied')
    expect(device.manager.subscriptionOf(SESSION)!.lastAppliedSeq).toBe(LATEST)

    // Re-delivering the same range is discarded idempotently — no duplicate.
    const dup = device.apply(2, LATEST)
    expect(dup.outcome.status).toBe('duplicate')
    expect(dup.ingest.status).toBe('duplicate')
    expect(device.store.getSummary(SESSION)!.sourceSeq).toBe(LATEST)

    // The reconnected device matches a device that applied the turn in one shot.
    const oneShot = new Device(cp, 'device_desktop', DESKTOP); oneShot.open(null); oneShot.apply(null, LATEST)
    expect(JSON.stringify(device.store.getSummary(SESSION))).toBe(JSON.stringify(oneShot.store.getSummary(SESSION)))
  })
})

describe('M4.4 — the ticket carries no authority and no log', () => {
  it('re-derives the projection from node events alone and routes to the node’s own endpoints', () => {
    const cp = sharedControlPlane()
    const desktop = new Device(cp, 'device_desktop', DESKTOP); desktop.open(null); desktop.apply(null, LATEST)

    // The activity summary is exactly the fold of the node's own events — derivable
    // without either device's store.
    expect(JSON.stringify(desktop.store.getSummary(SESSION)))
      .toBe(JSON.stringify(projectActivitySummary({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: EVENTS })))

    // A dispatchable plan's destination is the node's own registry endpoints.
    const plan = desktop.plan({ protocolVersion: 1, requestId: 'req_0001', nodeId: NODE, sessionId: SESSION, type: 'session.interrupt', payload: {} })
    expect(plan.outcome).toBe('dispatchable')
    if (plan.outcome === 'dispatchable') expect(plan.endpoints).toEqual(cp.nodes.getNode(NODE)!.endpoints)
  })

  it('deriveHandoff yields nothing for an unknown session', () => {
    const cp = sharedControlPlane()
    const device = new Device(cp, 'device_phone', PHONE); device.open(null); device.apply(null, LATEST)
    expect(deriveHandoff(device.view('session_missing'))).toBeUndefined()
  })
})

describe('M4.4 — fail-closed ticket parsing and no leak', () => {
  it('rejects a malformed, oversized, extra, or credential-bearing ticket', () => {
    expect(() => parseHandoffTicket({ handoffVersion: 1, nodeId: NODE, lastAppliedSeq: 4 })).toThrowError(ConversationError) // missing sessionId
    expect(() => parseHandoffTicket({ handoffVersion: 1, sessionId: SESSION, nodeId: NODE, lastAppliedSeq: 4, token: 'bearer-xyz' })).toThrowError(ConversationError)
    expect(() => parseHandoffTicket({ handoffVersion: 1, sessionId: SESSION, nodeId: NODE, lastAppliedSeq: -1 })).toThrowError(ConversationError)
    expect(() => parseHandoffTicket({ handoffVersion: 2, sessionId: SESSION, nodeId: NODE, lastAppliedSeq: 4 })).toThrowError(ConversationError)
  })

  it('leaks no message body, credential, fingerprint, or address across ticket + both views', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, LATEST)
    const desktop = new Device(cp, 'device_desktop', DESKTOP); desktop.open(null); desktop.apply(null, LATEST)
    const blob = JSON.stringify(deriveHandoff(phone.view())) + JSON.stringify(phone.view()) + JSON.stringify(desktop.view())
    // An open approval's opaque id and operation tier ARE surfaced (M4.5) — they are
    // required to present and respond, and are the same redaction class as the
    // session/node ids. No message body, credential, fingerprint, or address leaks.
    for (const sentinel of ['start-on-phone-body', 'assistant-working-body', 'sha256:', '.internal:8443', 'bearer']) {
      expect(blob).not.toContain(sentinel)
    }
  })
})
