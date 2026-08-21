import { describe, expect, it } from 'vitest'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import type { SessionEventBatch } from '../packages/session-stream/src/index.js'
import {
  PROJECTION_STORE_LIMITS,
  ProjectionStore,
  ProjectionStoreError,
  activityFreshnessOf,
  foldActivitySummary,
  foldNotifications,
  foldOpenApprovals,
  parseProjectedEvent,
  projectActivitySummary,
  projectNotifications,
  projectOpenApprovals,
  type ActivitySummary,
  type ProjectionInput,
} from '../packages/projection-store/src/index.js'

const nodeId = 'node_alpha'
const sessionId = 'session_alpha'
const base = '2026-08-20T12:00:00.000Z'

function at(offsetSeconds: number): string {
  return new Date(Date.parse(base) + offsetSeconds * 1000).toISOString()
}

type EventOverrides = {
  nodeId?: string
  sessionId?: string
  occurredAt?: string
}

// Minimal M2.4 projected events (exactly the @paios/protocol ProtocolEvent shape
// that a SessionEventBatch carries). Data payloads exist only to prove the fold
// never retains them.
function stateEvent(
  seq: number,
  state: { lifecycle: 'open' | 'archived'; activation: 'cold' | 'live'; activity?: 'idle' | 'running' },
  overrides: EventOverrides = {},
): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId: overrides.nodeId ?? nodeId,
    sessionId: overrides.sessionId ?? sessionId,
    seq,
    occurredAt: overrides.occurredAt ?? at(seq),
    type: 'session.state',
    data: state,
  }
}

function userMessage(seq: number, text: string, overrides: EventOverrides = {}): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId: overrides.nodeId ?? nodeId,
    sessionId: overrides.sessionId ?? sessionId,
    seq,
    occurredAt: overrides.occurredAt ?? at(seq),
    type: 'message.user',
    data: { text, truncated: false },
  }
}

function assistantMessage(seq: number, text: string): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId,
    sessionId,
    seq,
    occurredAt: at(seq),
    type: 'message.assistant',
    data: { text, truncated: false },
  }
}

function approvalRequested(seq: number, approvalId: string): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId,
    sessionId,
    seq,
    occurredAt: at(seq),
    type: 'approval.requested',
    data: { approvalId, operation: 'workspace.write', expiresAt: at(seq + 60) },
  }
}

function approvalOutcome(seq: number, approvalId: string, outcome: 'approved' | 'denied'): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId,
    sessionId,
    seq,
    occurredAt: at(seq),
    type: 'approval.outcome',
    data: { approvalId, outcome },
  }
}

function protocolError(seq: number): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId,
    sessionId,
    seq,
    occurredAt: at(seq),
    type: 'protocol.error',
    data: { code: 'internal', retryable: false },
  }
}

function commandOutcome(
  seq: number,
  outcome: 'accepted' | 'completed' | 'rejected' | 'conflict',
): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId,
    sessionId,
    seq,
    occurredAt: at(seq),
    type: 'command.outcome',
    data: { requestId: `req_${seq}`, outcome },
  }
}

function ingestInput(events: Record<string, unknown>[], overrides: { nodeId?: string; sessionId?: string } = {}) {
  const envelopeNode = overrides.nodeId ?? nodeId
  const envelopeSession = overrides.sessionId ?? sessionId
  // Keep each event bound to the envelope's stream so the fold's wrong-stream
  // guard is exercised only by tests that mismatch it deliberately.
  return {
    storeVersion: 1 as const,
    nodeId: envelopeNode,
    sessionId: envelopeSession,
    events: events.map(event => ({ ...event, nodeId: envelopeNode, sessionId: envelopeSession })),
  }
}

function projectionInput(
  events: Record<string, unknown>[],
  previous?: ActivitySummary | null,
): ProjectionInput {
  return {
    storeVersion: 1,
    nodeId,
    sessionId,
    ...(previous === undefined ? {} : { previous }),
    events,
  }
}

function expectStoreError(operation: () => unknown, code: string): void {
  try {
    operation()
    throw new Error('expected projection store error')
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectionStoreError)
    expect(error).toMatchObject({ code })
  }
}

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

function nodeSnapshot(id: string): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId: id,
      fingerprint: fingerprint(id.length + 1),
      keyGeneration: 1,
      enrolledAt: '2026-08-20T10:00:00.000Z',
      credentialExpiresAt: '2026-08-20T18:00:00.000Z',
      lifecycle: 'active',
      revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1,
      nodeId: id,
      label: `Node ${id}`,
      lifecycle: 'alive',
      health: 'alive',
      observedAt: '2026-08-20T11:00:00.000Z',
      supportedProtocolVersions: [1],
      capabilities: [{ id: 'coding', version: 1 }],
      healthIssues: [],
    },
    endpoints: [
      { endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${id.replace(/_/g, '-')}.internal:8443` },
    ],
    revision: 1,
    observedAt: '2026-08-20T11:00:00.000Z',
  }
}

function registryOf(...ids: string[]): NodeRegistry {
  const registry = new NodeRegistry()
  for (const id of ids) registry.ingest(nodeSnapshot(id))
  return registry
}

// A full projected event stream folded into one summary, reused across tests.
const stream = [
  stateEvent(0, { lifecycle: 'open', activation: 'cold' }),
  userMessage(2, 'add a feature'),
  stateEvent(3, { lifecycle: 'open', activation: 'live', activity: 'running' }),
  assistantMessage(5, 'working on it'),
  approvalRequested(6, 'ap_write'),
  approvalOutcome(8, 'ap_write', 'approved'),
  stateEvent(9, { lifecycle: 'open', activation: 'live', activity: 'idle' }),
  protocolError(11),
]

describe('projection-store fold', () => {
  it('folds a projected event stream into a bounded, redaction-safe summary carrying its source revision', () => {
    const summary = projectActivitySummary(projectionInput(stream))
    expect(Object.isFrozen(summary)).toBe(true)
    expect(summary).toEqual({
      storeVersion: 1,
      sessionId,
      nodeId,
      firstSeq: 0,
      sourceSeq: 11,
      lastActivityAt: at(11),
      lifecycle: 'open',
      activation: 'live',
      activity: 'idle',
      userMessages: 1,
      assistantMessages: 1,
      commands: 0,
      approvalsRequested: 1,
      approvalsResolved: 1,
      openApprovals: 0,
      errors: 1,
    })
    // Pure: identical input, identical output.
    expect(projectActivitySummary(projectionInput(stream))).toEqual(summary)
    // Redaction-safe: no message text or approval id enters the summary.
    const serialised = JSON.stringify(summary)
    for (const sentinel of ['add a feature', 'working on it', 'ap_write', 'text', 'message']) {
      expect(serialised.includes(sentinel)).toBe(false)
    }
  })

  it('tracks open approvals as a clamped running counter (outcome-before-request never goes negative)', () => {
    const summary = projectActivitySummary(projectionInput([
      approvalOutcome(1, 'ap_prior', 'approved'),
      approvalRequested(2, 'ap_a'),
      approvalRequested(3, 'ap_b'),
    ]))
    expect(summary).toMatchObject({ approvalsRequested: 2, approvalsResolved: 1, openApprovals: 2 })
  })

  it('continuation from a previous summary equals a from-scratch fold of the union', () => {
    const firstHalf = projectActivitySummary(projectionInput(stream.slice(0, 4)))
    const continued = projectActivitySummary(projectionInput(stream.slice(4), firstHalf))
    const whole = projectActivitySummary(projectionInput(stream))
    expect(continued).toEqual(whole)
    // firstSeq is preserved across the continuation; sourceSeq advances.
    expect(continued.firstSeq).toBe(0)
    expect(continued.sourceSeq).toBe(11)
  })

  it('rejects wrong-stream events, non-monotonic seq, stale continuation, and oversized input fail-closed', () => {
    expectStoreError(() => projectActivitySummary(projectionInput([userMessage(1, 'x', { nodeId: 'node_other' })])), 'wrong-stream')
    expectStoreError(() => projectActivitySummary(projectionInput([userMessage(2, 'a'), userMessage(2, 'b')])), 'invalid-source')
    expectStoreError(() => projectActivitySummary(projectionInput([userMessage(3, 'a'), userMessage(1, 'b')])), 'invalid-source')
    const prior = projectActivitySummary(projectionInput([userMessage(5, 'a')]))
    expectStoreError(() => projectActivitySummary(projectionInput([userMessage(5, 'again')], prior)), 'stale-source')
    // An empty fold with no baseline is not a summary.
    expectStoreError(() => projectActivitySummary(projectionInput([])), 'invalid-source')
    // Bounded per-fold event count.
    const many = Array.from({ length: PROJECTION_STORE_LIMITS.ingestEvents + 1 }, (_, index) => userMessage(index, 'x'))
    expectStoreError(() => projectActivitySummary(projectionInput(many)), 'invalid-source')
    // A raw (non-projected) dsh payload is refused — only the M2.4 contract folds.
    expectStoreError(() => projectActivitySummary(projectionInput([{ type: 'user/message', seq: 0, data: { secret: 'x' } }])), 'invalid-source')
  })
})

describe('projection-store ingest', () => {
  it('advances the summary monotonically and is idempotent on already-applied replay', () => {
    const store = new ProjectionStore()
    // slice(0, 4) covers projected seqs [0, 2, 3, 5] — sparse, so sourceSeq is 5.
    expect(store.ingest(ingestInput(stream.slice(0, 4)))).toEqual({ sessionId, sourceSeq: 5, status: 'applied' })
    // Replaying an already-applied prefix is discarded idempotently (M2.4 reconnect).
    expect(store.ingest(ingestInput(stream.slice(0, 4)))).toEqual({ sessionId, sourceSeq: 5, status: 'duplicate' })
    // An overlapping-but-forward batch drops the covered prefix (seqs 3, 5) and advances.
    expect(store.ingest(ingestInput(stream.slice(2)))).toEqual({ sessionId, sourceSeq: 11, status: 'applied' })
    expect(store.getSummary(sessionId)).toEqual(projectActivitySummary(projectionInput(stream)))
  })

  it('refuses an unregistered node and a second node claiming a session fail-closed', () => {
    const store = new ProjectionStore({ nodes: registryOf('node_alpha') })
    expect(store.ingest(ingestInput([userMessage(1, 'a')])).status).toBe('applied')
    expectStoreError(() => store.ingest(ingestInput([userMessage(1, 'a')], { nodeId: 'node_ghost', sessionId: 'session_orphan' })), 'unknown-node')
    // session_alpha is owned by node_alpha; another node cannot claim it.
    const twoNodes = new ProjectionStore()
    twoNodes.ingest(ingestInput([userMessage(1, 'a')]))
    expectStoreError(() => twoNodes.ingest({ storeVersion: 1, nodeId: 'node_bravo', sessionId, events: [userMessage(2, 'b')] }), 'wrong-stream')
  })

  it('bounds the total number of summaries', () => {
    const store = new ProjectionStore()
    for (let index = 0; index < PROJECTION_STORE_LIMITS.summaries; index += 1) {
      store.ingest(ingestInput([userMessage(0, 'x')], { sessionId: `session_${index.toString().padStart(5, '0')}` }))
    }
    expect(store.size).toBe(PROJECTION_STORE_LIMITS.summaries)
    expectStoreError(() => store.ingest(ingestInput([userMessage(0, 'x')], { sessionId: 'session_overflow' })), 'capacity-exceeded')
  })
})

describe('projection-store query', () => {
  const now = at(120)

  function seeded(): ProjectionStore {
    const store = new ProjectionStore()
    store.ingest(ingestInput([stateEvent(1, { lifecycle: 'open', activation: 'live', activity: 'running' })], { sessionId: 'session_running' }))
    store.ingest(ingestInput([stateEvent(1, { lifecycle: 'open', activation: 'cold' })], { sessionId: 'session_cold' }))
    store.ingest(ingestInput([stateEvent(1, { lifecycle: 'archived', activation: 'cold' })], { sessionId: 'session_archived' }))
    return store
  }

  it('resolves by node, lifecycle, activation, and activity', () => {
    const store = seeded()
    expect(store.query({ now, maxAgeMs: 3_600_000 }).map(s => s.sessionId)).toEqual(['session_archived', 'session_cold', 'session_running'])
    expect(store.query({ now, maxAgeMs: 3_600_000, activation: 'live' }).map(s => s.sessionId)).toEqual(['session_running'])
    expect(store.query({ now, maxAgeMs: 3_600_000, activity: 'running' }).map(s => s.sessionId)).toEqual(['session_running'])
    expect(store.query({ now, maxAgeMs: 3_600_000, lifecycle: 'archived' }).map(s => s.sessionId)).toEqual(['session_archived'])
    expect(store.query({ now, maxAgeMs: 3_600_000, node: nodeId }).length).toBe(3)
  })

  it('excludes stale and future-dated summaries by default, never asserting liveness', () => {
    const store = seeded()
    // A tight horizon marks everything stale (last activity was at +1s, now is +120s).
    expect(store.query({ now, maxAgeMs: 1_000 }).length).toBe(0)
    expect(store.query({ now, maxAgeMs: 1_000, include: 'all' }).length).toBe(3)
    // Future-dated observation (now before lastActivityAt) is fail-closed stale.
    expect(activityFreshnessOf(store.getSummary('session_running')!, { now: at(0), maxAgeMs: 3_600_000 })).toBe('stale')
    expect(activityFreshnessOf(store.getSummary('session_running')!, { now, maxAgeMs: 3_600_000 })).toBe('fresh')
  })

  it('rejects invalid query time and horizon', () => {
    const store = seeded()
    expectStoreError(() => store.query({ now: 'not-a-time', maxAgeMs: 1_000 }), 'invalid-query')
    expectStoreError(() => store.query({ now, maxAgeMs: -1 }), 'invalid-query')
  })
})

describe('projection-store rebuild and store autonomy', () => {
  function liveStore(): ProjectionStore {
    const store = new ProjectionStore()
    store.ingest(ingestInput(stream))
    store.ingest(ingestInput([userMessage(1, 'other')], { sessionId: 'session_beta' }))
    store.ingest(ingestInput([stateEvent(2, { lifecycle: 'archived', activation: 'cold' })], { sessionId: 'session_gamma' }))
    return store
  }

  it('reconstructs a byte-identical store from node-owned summaries after total loss, order-independent', () => {
    const live = liveStore()
    const before = live.list()

    const rebuilt = new ProjectionStore()
    const outcome = rebuilt.rebuild([...before].reverse())
    expect(outcome).toEqual({ summaries: 3, applied: 3 })
    expect(rebuilt.list()).toEqual(before)
    expect(JSON.stringify(rebuilt.list())).toBe(JSON.stringify(before))

    // Older revisions of the same session are superseded by max sourceSeq.
    const partial = projectActivitySummary(projectionInput(stream.slice(0, 4)))
    const mixed = new ProjectionStore()
    expect(mixed.rebuild([...before, partial]).summaries).toBe(3)
    expect(mixed.getSummary(sessionId)).toEqual(live.getSummary(sessionId))
  })

  it('is atomic and detects same-revision conflicts without disturbing the live store', () => {
    const live = liveStore()
    const before = live.list()
    const canonical = live.getSummary(sessionId)!
    const conflicting = { ...canonical, userMessages: canonical.userMessages + 1 }
    expectStoreError(() => live.rebuild([...before, conflicting]), 'source-conflict')
    expect(live.list()).toEqual(before)
  })

  it('adds no authority: the summary is re-derivable directly from node events with the store discarded', () => {
    // Wire a real M3.1 NodeRegistry as the resolver — reconciliation without
    // copying node records.
    const nodes = registryOf('node_alpha')
    let store: ProjectionStore | undefined = new ProjectionStore({ nodes })
    store.ingest(ingestInput(stream))
    const projected = store.getSummary(sessionId)

    // The store holds exactly the pure fold of node-owned events. A node derives
    // the identical summary directly from its own projected events — both via the
    // input-parsing projection and the bare fold over pre-parsed events — with no
    // store present.
    const directSummary = projectActivitySummary(projectionInput(stream))
    const bareFold = foldActivitySummary(null, stream.map(parseProjectedEvent), { nodeId, sessionId })
    expect(directSummary).toEqual(projected)
    expect(bareFold).toEqual(projected)

    // Discard the store entirely: the node still derives the summary from its
    // own events, and a re-seeded store reproduces it byte-identically.
    store = undefined
    const recovered = new ProjectionStore({ nodes })
    recovered.rebuild([directSummary])
    expect(recovered.getSummary(sessionId)).toEqual(projected)
  })

  it('does not leak any message, approval, or event payload sentinel in a serialised store', () => {
    const store = liveStore()
    const snapshot = store.snapshot()
    expect(Object.isFrozen(snapshot)).toBe(true)
    const serialised = JSON.stringify(snapshot)
    for (const sentinel of ['message', 'approvalId', 'ap_write', 'operation', 'text', 'content', 'secret', 'BEGIN', 'workspace.write']) {
      expect(serialised.includes(sentinel)).toBe(false)
    }
  })
})

describe('projection-store open-approvals projection (M4.5)', () => {
  it('the store projects open-approval detail alongside the count-only summary, and the count agrees', () => {
    const store = new ProjectionStore({ nodes: registryOf(nodeId) })
    // ap_a opens, ap_b opens then resolves, ap_c opens → open = { ap_a, ap_c }.
    store.ingest(ingestInput([
      approvalRequested(0, 'ap_a'),
      approvalRequested(1, 'ap_b'),
      approvalOutcome(2, 'ap_b', 'approved'),
      approvalRequested(3, 'ap_c'),
    ]))
    const open = store.getOpenApprovals(sessionId)!
    expect(open.open.map(a => a.approvalId)).toEqual(['ap_a', 'ap_c'])
    expect(open.open[0]!.operation).toBe('workspace.write')
    // The count-only summary and the detail projection agree on how many are open.
    expect(store.getSummary(sessionId)!.openApprovals).toBe(open.open.length)
    // The store reproduces exactly the pure fold of the same node events.
    expect(JSON.stringify(open)).toBe(JSON.stringify(projectOpenApprovals(projectionInput([
      approvalRequested(0, 'ap_a'), approvalRequested(1, 'ap_b'), approvalOutcome(2, 'ap_b', 'approved'), approvalRequested(3, 'ap_c'),
    ]))))
  })

  it('the count-only summary snapshot still carries no approval id, and rebuild clears the detail', () => {
    const store = new ProjectionStore({ nodes: registryOf(nodeId) })
    store.ingest(ingestInput([approvalRequested(0, 'ap_a')]))
    // The summary snapshot is the node-owned rebuild surface — count only, no detail.
    expect(JSON.stringify(store.snapshot())).not.toContain('ap_a')
    // Rebuild restores summaries from node-owned summaries; the detail (absent from
    // summaries) clears and repopulates on the next live ingest (fail-safe).
    store.rebuild(store.list())
    expect(store.getOpenApprovals(sessionId)).toBeUndefined()
    expect(store.getSummary(sessionId)!.openApprovals).toBe(1)
  })

  it('is bounded: more than the open-approvals limit fails closed', () => {
    const events = Array.from({ length: PROJECTION_STORE_LIMITS.openApprovals + 1 }, (_, index) => approvalRequested(index, `ap_${index}`))
    expect(() => foldOpenApprovals(null, events.map(parseProjectedEvent), { nodeId, sessionId }))
      .toThrowError(ProjectionStoreError)
  })
})

describe('projection-store notifications projection (M4.7)', () => {
  it('the store projects redacted completion/approval/failure signals from the same events', () => {
    const store = new ProjectionStore({ nodes: registryOf(nodeId) })
    store.ingest(ingestInput([
      commandOutcome(0, 'accepted'),   // — not terminal
      commandOutcome(1, 'completed'),  // completion
      approvalRequested(2, 'ap_a'),    // approval
      commandOutcome(3, 'rejected'),   // failure
      protocolError(4),                // failure
    ]))
    const projected = store.getNotifications(sessionId)!
    expect(projected.notifications.map(n => ({ seq: n.seq, kind: n.kind })))
      .toEqual([
        { seq: 1, kind: 'completion' },
        { seq: 2, kind: 'approval' },
        { seq: 3, kind: 'failure' },
        { seq: 4, kind: 'failure' },
      ])
    // The store reproduces exactly the pure fold of the same node events (one source).
    expect(JSON.stringify(projected)).toBe(JSON.stringify(projectNotifications(projectionInput([
      commandOutcome(0, 'accepted'), commandOutcome(1, 'completed'), approvalRequested(2, 'ap_a'), commandOutcome(3, 'rejected'), protocolError(4),
    ]))))
  })

  it('carries no requestId, outcome sub-type, or error body — and rebuild clears the detail', () => {
    const store = new ProjectionStore({ nodes: registryOf(nodeId) })
    store.ingest(ingestInput([commandOutcome(0, 'rejected'), approvalRequested(1, 'ap_a')]))
    const blob = JSON.stringify(store.getNotifications(sessionId))
    for (const sentinel of ['req_0', 'req_1', 'rejected', 'ap_a', 'internal', 'retryable']) {
      expect(blob).not.toContain(sentinel)
    }
    // The node-owned rebuild surface (summaries) carries no notification detail, so
    // rebuild clears it; it repopulates on the next live ingest (fail-safe, M3.6).
    store.rebuild(store.list())
    expect(store.getNotifications(sessionId)).toBeUndefined()
  })

  it('is order-independent and fail-closed on a re-delivered prefix', () => {
    const events = [commandOutcome(0, 'completed'), approvalRequested(1, 'ap_a'), protocolError(2)]
    const whole = foldNotifications(null, events.map(parseProjectedEvent), { nodeId, sessionId })
    const first = foldNotifications(null, events.slice(0, 2).map(parseProjectedEvent), { nodeId, sessionId })
    const second = foldNotifications(first, events.slice(2).map(parseProjectedEvent), { nodeId, sessionId })
    expect(second).toEqual(whole)
    expectStoreError(() => foldNotifications(first, events.map(parseProjectedEvent), { nodeId, sessionId }), 'stale-source')
  })
})

describe('projection-store M2.4 compatibility', () => {
  it('accepts a real session-stream projected event (structural, type-only)', () => {
    // Compile-time proof that a SessionEventBatch's events are exactly the
    // projected events the fold consumes, so the store projects the M2.4 stream
    // without depending on the session-stream runtime.
    const asInput = (batch: SessionEventBatch): ProjectionInput => ({
      storeVersion: 1,
      nodeId: batch.nodeId,
      sessionId: batch.sessionId,
      events: batch.events,
    })
    expect(typeof asInput).toBe('function')
    const store = new ProjectionStore()
    const wire = { storeVersion: 1 as const, nodeId, sessionId, events: [userMessage(0, 'hi')] }
    expect(store.ingest(wire)).toEqual({ sessionId, sourceSeq: 0, status: 'applied' })
  })
})
