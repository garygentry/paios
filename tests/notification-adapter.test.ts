import { describe, expect, it } from 'vitest'
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import {
  ProjectionStore,
  foldNotifications,
  parseProjectedEvent,
  projectNotifications,
  type NotificationsProjection,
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
  projectNotificationFeed,
} from '../packages/conversation/src/index.js'

// M4.7 — notification adapter.
//
// A notification is the one paios datum designed to cross the authenticated boundary
// into an out-of-band channel (in the later shell, OS/Web Push), so it carries NOTHING
// actionable: session + node + source seq, a kind (completion/approval/failure), an
// approval operation TIER, and a timestamp — never a body, error detail, credential,
// or address. It is a PURE, redacted, rebuildable projection over the same node-owned
// events the summary folds. Acting on it means opening the session, where the node
// re-authorizes every command — so a leaked/stale/forged notification grants nothing.
//
// Deterministic and offline: opaque IDs, an injected clock, real M2.4/M3.x/M4.x
// instances. No network, socket, timer, model, credential, or DOM.

const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const clockMs = Date.parse(now) - 5_000 // last contact 5s ago — fresh within the 60s horizon
const maxAgeMs = 60_000
const options = { now, maxAgeMs }
const NODE = 'node_alpha'
const SESSION = 'session_code'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// One node-owned event order producing each notification kind, plus non-notifying
// events (state, messages, an `accepted` command, an `approved`/`cancelled` approval
// outcome) that must yield nothing.
type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return { protocolVersion: 1, nodeId: NODE, sessionId: SESSION, seq, occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString() }
}
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'cold' } },        // —
  { ...base(1), type: 'message.user', data: { text: 'user-secret-body', truncated: false } },     // —
  { ...base(2), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } }, // —
  { ...base(3), type: 'command.outcome', data: { requestId: 'req_accept', outcome: 'accepted' } }, // — (not terminal)
  { ...base(4), type: 'command.outcome', data: { requestId: 'req_done', outcome: 'completed' } },  // completion
  { ...base(5), type: 'message.assistant', data: { text: 'assistant-secret-body', truncated: false } }, // —
  { ...base(6), type: 'approval.requested', data: { approvalId: 'ap_pub', operation: 'repository.publish', expiresAt: '2026-08-20T12:10:00.000Z' } }, // approval
  { ...base(7), type: 'command.outcome', data: { requestId: 'req_bad', outcome: 'rejected', error: { code: 'forbidden', retryable: false } } }, // failure
  { ...base(8), type: 'approval.outcome', data: { approvalId: 'ap_pub', outcome: 'expired' } },   // failure
  { ...base(9), type: 'approval.requested', data: { approvalId: 'ap_net', operation: 'network.access', expiresAt: '2026-08-20T12:10:00.000Z' } }, // approval
  { ...base(10), type: 'approval.outcome', data: { approvalId: 'ap_net', outcome: 'approved' } },  // — (decision)
  { ...base(11), type: 'protocol.error', data: { code: 'internal', retryable: false } }, // failure
]
const LATEST = 11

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
      lifecycle: 'open', activation: 'live', activity: 'idle', lastEventSeq: LATEST,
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

// Re-validate an event through the protocol contract so foldNotifications receives a
// ProtocolEvent (the store's projectNotifications does this internally).
function parse(ev: Ev) { return parseProjectedEvent(ev) }

function eventsBetween(afterSeq: number | null, throughSeq: number): readonly Ev[] {
  const lo = afterSeq === null ? 0 : afterSeq + 1
  return EVENTS.filter(e => (e.seq as number) >= lo && (e.seq as number) <= throughSeq)
}
function batchOf(afterSeq: number | null, throughSeq: number | null, caughtUp = true): Record<string, unknown> {
  return { nodeId: NODE, sessionId: SESSION, afterSeq, throughSeq, caughtUp }
}

class Device {
  readonly manager = new ConnectionManager({ clock: new FakeClock(), transport: new RecordingTransport() })
  readonly store: ProjectionStore
  readonly caller: CallerContext
  constructor(
    private readonly cp: { nodes: NodeRegistry; sessions: SessionDirectory },
    deviceId: string,
  ) {
    this.store = new ProjectionStore({ nodes: cp.nodes })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId, requestId: 'req_0001' })
  }
  open(afterSeq: number | null): void {
    this.manager.openConnection(NODE)
    this.manager.subscribe(NODE, SESSION, afterSeq)
    this.manager.recordConnected(NODE)
  }
  apply(afterSeq: number | null, throughSeq: number, caughtUp = true) {
    const outcome = this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    const ingest = this.store.ingest({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: eventsBetween(afterSeq, throughSeq) })
    return { outcome, ingest }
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
  feed(acknowledgedSeq: number | null, sessionId = SESSION) {
    return projectNotificationFeed(this.views(), sessionId, options, acknowledgedSeq)
  }
}

// The seqs that produce a notification, and their kinds.
const EXPECTED: readonly { seq: number; kind: string; operation?: string }[] = [
  { seq: 4, kind: 'completion' },
  { seq: 6, kind: 'approval', operation: 'repository.publish' },
  { seq: 7, kind: 'failure' },
  { seq: 8, kind: 'failure' },
  { seq: 9, kind: 'approval', operation: 'network.access' },
  { seq: 11, kind: 'failure' },
]

describe('M4.7 — the notifications fold (source of truth)', () => {
  it('produces exactly one notification per terminal event, and nothing for the rest', () => {
    const projection = projectNotifications({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: EVENTS })
    expect(projection.notifications.map(n => ({ seq: n.seq, kind: n.kind, ...(n.operation ? { operation: n.operation } : {}) })))
      .toEqual(EXPECTED)
    // The approval tier rides only on approval notifications; no other kind carries it.
    for (const n of projection.notifications) {
      if (n.kind === 'approval') expect(n.operation).toBeDefined()
      else expect(n.operation).toBeUndefined()
    }
    expect(projection.firstSeq).toBe(0)
    expect(projection.sourceSeq).toBe(LATEST)
  })

  it('is rebuildable from node events, order-independent, and fail-closed on a re-delivered prefix', () => {
    const whole = projectNotifications({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: EVENTS })
    // A two-batch incremental fold equals a whole fold — one source of truth (M3.4).
    const first = foldNotifications(null, EVENTS.slice(0, 8).map(parse), { nodeId: NODE, sessionId: SESSION })
    const second = foldNotifications(first, EVENTS.slice(8).map(parse), { nodeId: NODE, sessionId: SESSION })
    expect(second).toEqual(whole)
    // A re-delivered prefix is refused (stale-source).
    expect(() => foldNotifications(first, EVENTS.slice(0, 9).map(parse), { nodeId: NODE, sessionId: SESSION }))
      .toThrowError(/stale-source/)
  })

  it('bounds the tray to the most-recent-N by seq (drop-oldest, order-independent)', () => {
    // Build far more failure events than the cap; only the most-recent-N survive.
    const many: Ev[] = []
    for (let seq = 0; seq < 400; seq += 1) {
      many.push({ ...base(seq), type: 'protocol.error', data: { code: 'internal', retryable: false } })
    }
    const whole = projectNotifications({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: many.slice(0, 256) })
    expect(whole.notifications.length).toBe(128)
    // The retained tray is the highest-seq window.
    expect(whole.notifications[0]!.seq).toBe(256 - 128)
    expect(whole.notifications.at(-1)!.seq).toBe(255)
    // Incremental drop-oldest == whole-stream: fold 0..127 then 128..255 keeps the same tail.
    const a = foldNotifications(null, many.slice(0, 128).map(parse), { nodeId: NODE, sessionId: SESSION })
    const b = foldNotifications(a, many.slice(128, 256).map(parse), { nodeId: NODE, sessionId: SESSION })
    expect(b.notifications).toEqual(whole.notifications)
  })
})

describe('M4.7 — the notification feed adapter', () => {
  it('delivers the unseen notifications past the acknowledgment cursor with per-kind counts', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)

    // Nothing acknowledged yet — the whole tray is unseen.
    const all = phone.feed(null)
    expect(all.nodeId).toBe(NODE)
    expect(all.mustRederive).toBe(false)
    expect(all.unseen.map(n => n.seq)).toEqual([4, 6, 7, 8, 9, 11])
    expect(all.unseenCount).toBe(6)
    expect(all.byKind).toEqual({ completion: 1, approval: 2, failure: 3 })

    // Acknowledge through seq 7 — only the later notifications remain unseen.
    const later = phone.feed(7)
    expect(later.acknowledgedSeq).toBe(7)
    expect(later.unseen.map(n => n.seq)).toEqual([8, 9, 11])
    expect(later.byKind).toEqual({ completion: 0, approval: 1, failure: 2 })

    // Acknowledge through the latest — nothing unseen.
    const caught = phone.feed(LATEST)
    expect(caught.unseen).toEqual([])
    expect(caught.unseenCount).toBe(0)
    expect(caught.byKind).toEqual({ completion: 0, approval: 0, failure: 0 })
  })

  it('re-delivers nothing already acknowledged across a reconnect (idempotent, rule 7)', () => {
    const cp = sharedControlPlane()

    // A one-shot device sees the whole stream in one go.
    const oneShot = new Device(cp, 'device_oneshot'); oneShot.open(null); oneShot.apply(null, LATEST)

    // A phone applies a prefix, acknowledges it, disconnects, then resumes from its cursor.
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, 7)
    const acknowledged = phone.feed(null).unseen.at(-1)!.seq // acknowledge everything seen so far (seq 7)
    expect(acknowledged).toBe(7)
    // Reconnect: fold the replayed tail from the retained cursor (no gap/duplicate).
    phone.open(7); phone.apply(7, LATEST)

    const resumed = phone.feed(acknowledged)
    // No notification at or below the acknowledged seq is re-delivered.
    expect(resumed.unseen.every(n => n.seq > acknowledged)).toBe(true)
    expect(resumed.unseen.map(n => n.seq)).toEqual([8, 9, 11])
    // Matches the one-shot device acknowledging the same cursor.
    expect(resumed.unseen).toEqual(oneShot.feed(acknowledged).unseen)
  })

  it('is fail-closed: unknown session, stale connection, and malformed inputs', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)

    // Unknown session ⇒ empty feed, no owner, mustRederive (nothing to trust).
    const unknown = phone.feed(null, 'session_missing')
    expect(unknown.nodeId).toBe('')
    expect(unknown.unseen).toEqual([])
    expect(unknown.mustRederive).toBe(true)

    // A not-fresh connection ⇒ mustRederive true, but already-folded unseen stay valid.
    const stalePhone = new Device(cp, 'device_stale')
    stalePhone.open(null); stalePhone.apply(null, LATEST)
    const stale = { now: '2026-08-20T13:00:00.000Z', maxAgeMs } // 60min later — past the 60s horizon
    const feed = projectNotificationFeed(stalePhone.views(), SESSION, stale, null)
    expect(feed.mustRederive).toBe(true)
    expect(feed.unseen.length).toBe(6) // the folded notifications are still deliverable

    // A malformed clock or a bad acknowledgment cursor throws invalid-query.
    expect(() => phone.feed(-1)).toThrowError(ConversationError)
    expect(() => phone.feed(1.5)).toThrowError(ConversationError)
    expect(() => projectNotificationFeed(phone.views(), SESSION, { now: 'not-a-date', maxAgeMs }, null))
      .toThrowError(ConversationError)
  })

  it('leaks no message body, error body, credential, fingerprint, address, or requestId', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone'); phone.open(null); phone.apply(null, LATEST)
    const blob = JSON.stringify(phone.feed(null))
    for (const sentinel of [
      'user-secret-body', 'assistant-secret-body',
      'forbidden', 'retryable', 'sha256:', '.internal:8443', 'bearer', 'user_gary',
      'req_done', 'req_bad', 'req_accept', 'ap_pub', 'ap_net',
      'rejected', 'expired', 'completed', // a failure carries no outcome sub-type
    ]) {
      expect(blob).not.toContain(sentinel)
    }
    // What it DOES carry: opaque session/node ids, the kind + operation enums, seq, timestamps.
    expect(blob).toContain('"kind":"failure"')
    expect(blob).toContain('"kind":"approval"')
    expect(blob).toContain('"operation":"repository.publish"')
  })
})

// Type-only: NotificationsProjection is a distinct, redacted projection.
const _typecheck: NotificationsProjection | undefined = undefined
void _typecheck
