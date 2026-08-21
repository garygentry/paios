import { describe, expect, it } from 'vitest'
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore } from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  parseCallerContext,
  type CallerContext,
  type ConnectionView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'
import {
  ConversationError,
  MIN_TOUCH_TARGET_PX,
  projectAccessibilityView,
  projectConversationView,
  projectNotificationFeed,
  type AccessibilityView,
  type ConversationView,
  type Viewport,
} from '../packages/conversation/src/index.js'

// M4.8 — accessibility and mobile matrix.
//
// The accessibility view is a PROJECTION OF A PROJECTION: pure over the already-projected
// ConversationView (+ optional NotificationFeed). Touch and keyboard share ONE gate —
// each control's `operable` IS the M4.3 control's `enabled` — so an accessible affordance
// is operable exactly when it is dispatchable (rule 8). Accessible names and the one live
// region carry only a verb + the M4.5 operation tier; never a body or id (rule 8).
//
// Deterministic and offline: opaque IDs, an injected clock, real M2.4/M3.x/M4.x
// instances. No real DOM, React, browser, screen reader, network, socket, or timer.

const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const clockMs = Date.parse(now) - 5_000 // last contact 5s ago — fresh within the 60s horizon
const maxAgeMs = 60_000
const options = { now, maxAgeMs }
const NODE = 'node_alpha'
const SESSION = 'session_code'
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1280 }
// A suspended app's live link: last contact 90 min ago (past the 60s connection horizon),
// while the node registry observation (12:00) stays fresh vs `now` (12:00:30).
const suspendedClockMs = Date.parse('2026-08-20T11:00:00.000Z')

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return { protocolVersion: 1, nodeId: NODE, sessionId: SESSION, seq, occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString() }
}
// A running turn with one open approval and a completed + failed command in the tray.
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } },
  { ...base(1), type: 'message.user', data: { text: 'user-secret-body', truncated: false } },
  { ...base(2), type: 'command.outcome', data: { requestId: 'req_done', outcome: 'completed' } },              // completion
  { ...base(3), type: 'command.outcome', data: { requestId: 'req_bad', outcome: 'rejected', error: { code: 'forbidden', retryable: false } } }, // failure
  { ...base(4), type: 'approval.requested', data: { approvalId: 'ap_pub', operation: 'repository.publish', expiresAt: '2026-08-20T12:10:00.000Z' } }, // open approval
]
const LATEST = 4

class FakeClock implements Clock {
  constructor(private ms = clockMs) {}
  now(): number { return this.ms }
}
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}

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

function eventsBetween(afterSeq: number | null, throughSeq: number): readonly Ev[] {
  const lo = afterSeq === null ? 0 : afterSeq + 1
  return EVENTS.filter(e => (e.seq as number) >= lo && (e.seq as number) <= throughSeq)
}
function batchOf(afterSeq: number | null, throughSeq: number | null, caughtUp = true): Record<string, unknown> {
  return { nodeId: NODE, sessionId: SESSION, afterSeq, throughSeq, caughtUp }
}

class Device {
  readonly manager: ConnectionManager
  readonly store: ProjectionStore
  readonly caller: CallerContext
  constructor(
    private readonly cp: { nodes: NodeRegistry; sessions: SessionDirectory },
    deviceId: string,
    // An old connection clock models a suspended/backgrounded app: its live link ages
    // (connection not fresh) while the node registry observation stays fresh vs `now`.
    connectionClockMs = clockMs,
  ) {
    this.manager = new ConnectionManager({ clock: new FakeClock(connectionClockMs), transport: new RecordingTransport() })
    this.store = new ProjectionStore({ nodes: cp.nodes })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId, requestId: 'req_0001' })
  }
  open(afterSeq: number | null): void {
    this.manager.openConnection(NODE)
    this.manager.subscribe(NODE, SESSION, afterSeq)
    this.manager.recordConnected(NODE)
  }
  apply(afterSeq: number | null, throughSeq: number, caughtUp = true) {
    this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    this.store.ingest({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: eventsBetween(afterSeq, throughSeq) })
  }
  views(): UiRuntimeViews {
    const connections: ConnectionView = {
      getConnection: nodeId => this.manager.connectionOf(nodeId),
      getSubscription: (nodeId, sessionId) => {
        const s = this.manager.subscriptionOf(sessionId)
        return s && s.nodeId === nodeId ? s : undefined
      },
    }
    return { nodes: this.cp.nodes, sessions: this.cp.sessions, connections, activity: this.store, routing: { nodes: this.cp.nodes, sessions: this.cp.sessions } }
  }
  view(viewport: Viewport, opts = options): ConversationView {
    return projectConversationView(this.views(), this.caller, SESSION, viewport, opts)
  }
  a11y(viewport: Viewport, opts = options): AccessibilityView {
    return projectAccessibilityView(this.view(viewport, opts))
  }
}

function ids(view: AccessibilityView): string[] {
  return view.focusOrder.map(c => c.id)
}
function control(view: AccessibilityView, id: string, ordinal?: number) {
  return view.focusOrder.find(c => c.id === id && (ordinal === undefined || c.ordinal === ordinal))
}

describe('M4.8 — keyboard + touch operability equals dispatchability', () => {
  it('mirrors every M4.3 control enabled state onto its accessible node (one gate for touch and keyboard)', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const view = phone.view(DESKTOP)
    const a11y = projectAccessibilityView(view)

    expect(a11y.minTouchTargetPx).toBe(MIN_TOUCH_TARGET_PX)
    expect(a11y.minTouchTargetPx).toBe(44)
    // prompt/steer/interrupt operability === the conversation controls' enabled.
    expect(control(a11y, 'prompt')!.operable).toBe(view.controls.prompt.enabled)
    expect(control(a11y, 'steer')!.operable).toBe(view.controls.steer.enabled)
    expect(control(a11y, 'interrupt')!.operable).toBe(view.controls.interrupt.enabled)
    // The running-turn session: prompt is sendable; steer/interrupt operate the running turn.
    expect(control(a11y, 'prompt')!.operable).toBe(true)
    expect(control(a11y, 'interrupt')!.operable).toBe(true)
    // approve/deny operability === the approval card's respond state.
    const card = view.approvals.pending[0]!
    expect(control(a11y, 'approve', 0)!.operable).toBe(card.respond.approve.enabled)
    expect(control(a11y, 'deny', 0)!.operable).toBe(card.respond.deny.enabled)
  })

  it('keeps a disabled control focusable and announces why (aria-disabled hint)', () => {
    const cp = sharedControlPlane()
    // Node offline: past the freshness horizon ⇒ controls become inoperable, reason carried.
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const stale = { now: '2026-08-20T13:00:00.000Z', maxAgeMs } // 60min later — past the 60s horizon
    const a11y = phone.a11y(DESKTOP, stale) // desktop: inline panel, so the composer's prompt stays present

    const prompt = control(a11y, 'prompt')!
    expect(prompt.focusable).toBe(true)          // stays in the tab order
    expect(prompt.operable).toBe(false)          // but not operable
    expect(prompt.disabledReason).toBeDefined()  // and announces the reason
  })
})

describe('M4.8 — focus order and accessible names at phone and desktop', () => {
  it('leads with the conversation landmark and puts off-axis regions last on a phone', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)

    const desktop = phone.a11y(DESKTOP)
    expect(desktop.breakpoint).toBe('expanded')
    expect(desktop.landmarks.map(l => l.id)).toEqual(['conversation', 'composer', 'sidebar', 'details'])
    // Desktop keeps sidebar (fixed) and details (panel) inline.
    for (const l of desktop.landmarks) expect(l.onPrimaryAxis).toBe(true)

    const compact = phone.a11y(PHONE)
    expect(compact.breakpoint).toBe('compact')
    expect(compact.landmarks[0]!.id).toBe('conversation')      // conversation always primary
    const sidebar = compact.landmarks.find(l => l.id === 'sidebar')!
    const details = compact.landmarks.find(l => l.id === 'details')!
    expect(sidebar.onPrimaryAxis).toBe(false)                  // a compact drawer is off-axis
    expect(details.onPrimaryAxis).toBe(false)                  // a compact sheet is off-axis
    // Off-axis regions read after the primary conversation + composer.
    expect(compact.landmarks.map(l => l.id)).toEqual(['conversation', 'composer', 'sidebar', 'details'])
  })

  it('moves focus into the approval on a phone composer-takeover, keeps an inline panel on desktop', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)

    // Phone: the approval commandeers the docked composer — approve/deny lead, prompt drops out.
    const compact = phone.a11y(PHONE)
    expect(compact.managedFocus).toBe('approve')
    expect(ids(compact)).toEqual(['approve', 'deny', 'steer', 'interrupt'])
    expect(control(compact, 'prompt')).toBeUndefined()

    // Desktop: an inline panel — no managed move, the composer stays and the approval trails.
    const desktop = phone.a11y(DESKTOP)
    expect(desktop.managedFocus).toBeUndefined()
    expect(ids(desktop)).toEqual(['prompt', 'steer', 'interrupt', 'approve', 'deny'])
  })

  it('names controls with a verb plus the operation tier only', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const a11y = phone.a11y(DESKTOP)

    expect(control(a11y, 'prompt')!.accessibleName).toBe('Send')
    expect(control(a11y, 'steer')!.accessibleName).toBe('Steer')
    expect(control(a11y, 'interrupt')!.accessibleName).toBe('Interrupt')
    expect(control(a11y, 'approve', 0)!.accessibleName).toBe('Approve repository.publish')
    expect(control(a11y, 'deny', 0)!.accessibleName).toBe('Deny repository.publish')
  })
})

describe('M4.8 — the single screen-reader announcement', () => {
  it('announces the salient state with the right politeness and kind', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)

    // An open approval is the highest-priority actionable state — assertive, tier only.
    const withApproval = phone.a11y(PHONE)
    expect(withApproval.announcement).toEqual({
      politeness: 'assertive', kind: 'approval', message: 'Approval needed: repository.publish',
    })

    // A suspended app on a bare running turn (no approval) ⇒ a polite reconnecting announcement.
    const suspended = new Device(cp, 'device_suspended', suspendedClockMs)
    suspended.open(null); suspended.apply(null, 0) // only the running-state event; no approval/outcomes
    const reconnecting = suspended.a11y(PHONE)
    expect(reconnecting.announcement).toEqual({ politeness: 'polite', kind: 'reconnecting', message: 'Reconnecting' })

    // A node that has gone offline (registry observation past the horizon) ⇒ assertive degraded.
    const offline = { now: '2026-08-20T13:00:00.000Z', maxAgeMs }
    const degraded = phone.a11y(PHONE, offline)
    expect(degraded.announcement!.politeness).toBe('assertive')
    expect(degraded.announcement!.kind).toBe('degraded')
  })

  it('surfaces feed completion/failure when no higher-priority state is present', () => {
    const cp = sharedControlPlane()
    // A session with no open approval, just a completed + failed command in the tray.
    const nodes = cp.nodes
    const sessions = new SessionDirectory({ nodes })
    sessions.ingest({
      directoryVersion: 1,
      descriptor: {
        protocolVersion: 1, sessionId: SESSION, nodeId: NODE, workspaceId: 'ws_repo', kind: 'coding',
        createdAt: '2026-08-20T11:00:00.000Z', lastActivityAt: '2026-08-20T11:30:00.000Z',
        lifecycle: 'open', activation: 'live', activity: 'idle', lastEventSeq: 3,
      },
      revision: 1, observedAt,
    })
    const cp2 = { nodes, sessions }
    const device = new Device(cp2, 'device_phone'); device.open(null); device.apply(null, 3) // through the failure, no approval
    const view = device.view(DESKTOP)
    expect(view.approvals.open).toBe(0)
    const feed = projectNotificationFeed(device.views(), SESSION, options, null)

    // A failure in the unseen feed is assertive.
    const a11y = projectAccessibilityView(view, feed)
    expect(a11y.announcement).toEqual({ politeness: 'assertive', kind: 'failure', message: 'A command failed' })
  })
})

describe('M4.8 — suspension / reconnect / device-handoff matrix (mobile-ui.md)', () => {
  it('suspends and resumes: controls follow the connection while the node stays reachable', () => {
    const cp = sharedControlPlane()

    // A fresh device: the approval is operable.
    const fresh = new Device(cp, 'device_fresh'); fresh.open(null); fresh.apply(null, LATEST)
    expect(control(fresh.a11y(PHONE), 'approve', 0)!.operable).toBe(true)

    // A suspended device (stale live link, node still reachable) mid-turn: no operable
    // approve, the reason is precisely `connection-stale` (not node-offline), and the
    // approval is still the salient announcement so the user knows to reconnect to act.
    const suspended = new Device(cp, 'device_suspended', suspendedClockMs)
    suspended.open(null); suspended.apply(null, LATEST)
    const view = suspended.a11y(PHONE)
    expect(control(view, 'approve', 0)!.operable).toBe(false)
    expect(control(view, 'approve', 0)!.disabledReason).toBe('connection-stale')
    expect(view.announcement).toEqual({ politeness: 'assertive', kind: 'approval', message: 'Approval needed: repository.publish' })

    // Node offline (registry past the horizon): the approve is inoperable and the surface
    // announces a degraded state rather than an actionable one.
    const offline = { now: '2026-08-20T13:00:00.000Z', maxAgeMs }
    const down = fresh.a11y(PHONE, offline)
    expect(control(down, 'approve', 0)!.operable).toBe(false)
    expect(down.announcement!.kind).toBe('degraded')
  })

  it('yields a byte-identical accessibility view on the device that continues a handoff (rule 7)', () => {
    const cp = sharedControlPlane()
    // Start on mobile.
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    // Continue on desktop, resuming from the same node-owned order (M4.4).
    const desktop = new Device(cp, 'device_desktop'); desktop.open(null); desktop.apply(null, LATEST)

    // Identical accessible controllability at the same viewport — the surface is a pure
    // projection of the shared node-owned event order, not device-local state.
    expect(desktop.a11y(PHONE)).toEqual(phone.a11y(PHONE))
    expect(desktop.a11y(DESKTOP)).toEqual(phone.a11y(DESKTOP))
  })

  it('narrow viewport keeps the composer docked and every core control reachable', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const a11y = phone.a11y(PHONE)

    // The composer landmark stays present and on the primary axis (docked, no horizontal scroll).
    const composer = a11y.landmarks.find(l => l.id === 'composer')!
    expect(composer.onPrimaryAxis).toBe(true)
    // Steer and interrupt (the running-turn controls) stay in the focus order even under takeover.
    expect(ids(a11y)).toContain('steer')
    expect(ids(a11y)).toContain('interrupt')
  })
})

describe('M4.8 — fail-closed and no leak', () => {
  it('exposes nothing to operate on an unknown session', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const view = projectConversationView(phone.views(), phone.caller, 'session_missing', PHONE, options)
    const a11y = projectAccessibilityView(view)

    expect(a11y.nodeId).toBe('')
    expect(a11y.focusOrder).toEqual([])
    expect(a11y.landmarks.map(l => l.id)).toEqual(['conversation'])
    expect(a11y.announcement).toEqual({ politeness: 'assertive', kind: 'unknown-session', message: 'Session unavailable' })
    expect(a11y.managedFocus).toBeUndefined()
  })

  it('refuses a feed from a different session or node (invalid-query)', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const view = phone.view(DESKTOP)
    const otherFeed = projectNotificationFeed(phone.views(), SESSION, options, null)
    const mismatched = Object.freeze({ ...otherFeed, sessionId: 'session_other' })
    expect(() => projectAccessibilityView(view, mismatched)).toThrowError(ConversationError)
    const mismatchedNode = Object.freeze({ ...otherFeed, nodeId: 'node_other' })
    expect(() => projectAccessibilityView(view, mismatchedNode)).toThrowError(ConversationError)
  })

  it('leaks no message body, error body, credential, fingerprint, address, requestId, or approvalId', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const feed = projectNotificationFeed(phone.views(), SESSION, options, null)
    const blob = JSON.stringify(projectAccessibilityView(phone.view(PHONE), feed))
    for (const sentinel of [
      'user-secret-body', 'forbidden', 'retryable', 'sha256:', '.internal:8443', 'bearer', 'user_gary',
      'req_done', 'req_bad', 'ap_pub', 'rejected', 'completed',
    ]) {
      expect(blob).not.toContain(sentinel)
    }
    // What it DOES carry: ids, enums, the operation tier, fixed labels, and the touch constant.
    expect(blob).toContain('"role":"button"')
    expect(blob).toContain('repository.publish')
    expect(blob).toContain('"minTouchTargetPx":44')
  })
})
