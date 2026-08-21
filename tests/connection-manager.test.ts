import { describe, expect, it } from 'vitest'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import type { SessionEventBatch } from '../packages/session-stream/src/index.js'
import {
  CONNECTION_MANAGER_LIMITS,
  ConnectionManager,
  ConnectionManagerError,
  DEFAULT_BACKOFF_POLICY,
  computeBackoffDelay,
  connectionFreshnessOf,
  type AppliedBatch,
  type ConnectRequest,
  type ConnectionBackoffPolicy,
  type ConnectionState,
} from '../packages/connection-manager/src/index.js'

// A deterministic, monotonic clock the test advances explicitly. The package
// never reads a wall clock or sets a timer.
class FakeClock {
  constructor(private ms = 0) {}
  now(): number { return this.ms }
  advance(delta: number): void { this.ms += delta }
  set(ms: number): void { this.ms = ms }
}

// The transport seam, recorded. It never re-enters the manager synchronously;
// the test feeds outcomes back via recordConnected / recordDisconnected.
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
  takeLast(): ConnectRequest { return this.opens[this.opens.length - 1]! }
}

function managerOf(overrides: {
  clock?: FakeClock
  transport?: RecordingTransport
  nodes?: NodeRegistry
  policy?: ConnectionBackoffPolicy
} = {}) {
  const clock = overrides.clock ?? new FakeClock()
  const transport = overrides.transport ?? new RecordingTransport()
  const manager = new ConnectionManager({
    clock,
    transport,
    nodes: overrides.nodes,
    policy: overrides.policy,
  })
  return { clock, transport, manager }
}

function nodeSnapshot(nodeId: string): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId,
      fingerprint: `sha256:${'0'.padStart(64, '0')}`,
      keyGeneration: 1,
      enrolledAt: '2026-08-20T12:00:00.000Z',
      credentialExpiresAt: '2026-08-20T18:00:00.000Z',
      lifecycle: 'active',
      revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1,
      nodeId,
      label: `Node ${nodeId}`,
      lifecycle: 'alive',
      health: 'alive',
      observedAt: '2026-08-20T12:00:00.000Z',
      supportedProtocolVersions: [1],
      capabilities: [{ id: 'coding', version: 1 }],
      healthIssues: [],
    },
    endpoints: [
      { endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${nodeId.replace(/_/g, '-')}.internal:8443` },
    ],
    revision: 1,
    observedAt: '2026-08-20T12:00:00.000Z',
  }
}

function registryOf(...nodeIds: string[]): NodeRegistry {
  const registry = new NodeRegistry()
  for (const nodeId of nodeIds) registry.ingest(nodeSnapshot(nodeId))
  return registry
}

function batch(overrides: Partial<AppliedBatch> & { caughtUp?: boolean } = {}): Record<string, unknown> {
  return {
    nodeId: overrides.nodeId ?? 'node_alpha',
    sessionId: overrides.sessionId ?? 'session_alpha',
    afterSeq: overrides.afterSeq ?? null,
    throughSeq: overrides.throughSeq ?? null,
    ...(overrides.caughtUp === undefined ? {} : { caughtUp: overrides.caughtUp }),
  }
}

function expectManagerError(operation: () => unknown, code: string): void {
  try {
    operation()
    throw new Error('expected connection manager error')
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectionManagerError)
    expect(error).toMatchObject({ code })
  }
}

// A direct client that resumes a session using ONLY the node-owned descriptor's
// last event sequence (the M2.4 afterSeq). It never references a
// ConnectionManager, modelling node/session autonomy under manager loss.
function resumeSessionDirect(descriptor: { sessionId: string; nodeId: string; lastEventSeq: number | null }) {
  return { nodeId: descriptor.nodeId, sessionId: descriptor.sessionId, afterSeq: descriptor.lastEventSeq }
}

describe('connection-manager backoff', () => {
  it('computes a pure, deterministic, bounded backoff schedule', () => {
    const policy = DEFAULT_BACKOFF_POLICY
    const delays = Array.from({ length: policy.maxAttempts }, (_, index) => computeBackoffDelay(policy, index + 1))
    expect(delays).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000])
    // Pure: identical inputs, identical output.
    expect(computeBackoffDelay(policy, 3)).toBe(computeBackoffDelay(policy, 3))
    // Monotonic non-decreasing, capped at maxDelayMs.
    for (let index = 1; index < delays.length; index += 1) {
      expect(delays[index]!).toBeGreaterThanOrEqual(delays[index - 1]!)
      expect(delays[index]!).toBeLessThanOrEqual(policy.maxDelayMs)
    }
  })

  it('rejects out-of-range attempts and invalid policies fail-closed', () => {
    expectManagerError(() => computeBackoffDelay(DEFAULT_BACKOFF_POLICY, 0), 'invalid-query')
    expectManagerError(() => computeBackoffDelay(DEFAULT_BACKOFF_POLICY, DEFAULT_BACKOFF_POLICY.maxAttempts + 1), 'invalid-query')
    expectManagerError(
      () => computeBackoffDelay({ baseDelayMs: 100, factor: 2, maxDelayMs: 10, maxAttempts: 3 }, 1),
      'invalid-source',
    )
    expectManagerError(
      () => computeBackoffDelay({ baseDelayMs: 0, factor: 2, maxDelayMs: 1_000, maxAttempts: 3 }, 1),
      'invalid-source',
    )
  })
})

describe('connection-manager connections and subscriptions', () => {
  it('opens a connection to a registered node fail-closed and fires the transport', () => {
    const { manager, transport } = managerOf({ nodes: registryOf('node_alpha') })
    expectManagerError(() => manager.openConnection('node_ghost'), 'unknown-node')
    const state = manager.openConnection('node_alpha')
    expect(state).toMatchObject({ nodeId: 'node_alpha', phase: 'connecting', attempt: 0, subscriptions: 0 })
    expect(Object.isFrozen(state)).toBe(true)
    expect(transport.opens).toHaveLength(1)
    expect(transport.takeLast()).toEqual({ nodeId: 'node_alpha', resume: [] })
    // Idempotent: re-opening does not fire another attempt.
    manager.openConnection('node_alpha')
    expect(transport.opens).toHaveLength(1)
  })

  it('subscribes fail-closed on unknown node, wrong stream, and capacity', () => {
    const { manager } = managerOf({ nodes: registryOf('node_alpha', 'node_beta') })
    expectManagerError(() => manager.subscribe('node_alpha', 'session_alpha'), 'unknown-node')
    manager.openConnection('node_alpha')
    manager.openConnection('node_beta')
    const subscription = manager.subscribe('node_alpha', 'session_alpha')
    expect(subscription).toMatchObject({ nodeId: 'node_alpha', sessionId: 'session_alpha', lastAppliedSeq: null, caughtUp: false })
    // A session is owned by exactly one node: a second node claiming it is refused.
    expectManagerError(() => manager.subscribe('node_beta', 'session_alpha'), 'wrong-stream')
    // Idempotent for the same (node, session).
    expect(manager.subscribe('node_alpha', 'session_alpha')).toEqual(subscription)
    expect(manager.subscriptionCount).toBe(1)
    manager.unsubscribe('session_alpha')
    expect(manager.subscriptionOf('session_alpha')).toBeUndefined()
  })

  it('bounds subscriptions per connection fail-closed', () => {
    const policy = { ...DEFAULT_BACKOFF_POLICY }
    const { manager } = managerOf({ policy })
    manager.openConnection('node_alpha')
    for (let index = 0; index < CONNECTION_MANAGER_LIMITS.subscriptionsPerConnection; index += 1) {
      manager.subscribe('node_alpha', `session_${index}`)
    }
    expectManagerError(() => manager.subscribe('node_alpha', 'session_overflow'), 'capacity-exceeded')
  })
})

describe('connection-manager freshness (stale-state semantics)', () => {
  it('classifies fail-closed and never asserts liveness', () => {
    const base: ConnectionState = { version: 1, nodeId: 'node_alpha', phase: 'connected', attempt: 0, lastContactAtMs: 1_000, subscriptions: 1 }
    expect(connectionFreshnessOf(base, { nowMs: 1_500, maxAgeMs: 1_000 })).toBe('fresh')
    // Aged past maxAgeMs ⇒ stale.
    expect(connectionFreshnessOf(base, { nowMs: 3_000, maxAgeMs: 1_000 })).toBe('stale')
    // Future-dated contact ⇒ stale (fail-closed), never trusted.
    expect(connectionFreshnessOf(base, { nowMs: 500, maxAgeMs: 1_000 })).toBe('stale')
    // Not connected ⇒ stale regardless of any cached contact.
    expect(connectionFreshnessOf({ ...base, phase: 'backoff' }, { nowMs: 1_000, maxAgeMs: 1_000 })).toBe('stale')
    expect(connectionFreshnessOf({ version: 1, nodeId: 'n', phase: 'connecting', attempt: 0, subscriptions: 0 }, { nowMs: 0, maxAgeMs: 1 })).toBe('stale')
  })
})

describe('connection-manager resume-from-revision (no gaps or duplicates)', () => {
  it('advances a cursor only across contiguous ranges', () => {
    const { manager } = managerOf()
    manager.openConnection('node_alpha')
    manager.subscribe('node_alpha', 'session_alpha')
    manager.recordConnected('node_alpha')

    // From-scratch replay advances 0..2.
    expect(manager.applyBatch(batch({ afterSeq: null, throughSeq: 2 }))).toMatchObject({ status: 'applied', lastAppliedSeq: 2 })
    // A fully already-applied range is discarded idempotently (no duplicates).
    expect(manager.applyBatch(batch({ afterSeq: null, throughSeq: 2 }))).toMatchObject({ status: 'duplicate', lastAppliedSeq: 2 })
    // An overlapping-but-contiguous batch dedups and advances forward only.
    expect(manager.applyBatch(batch({ afterSeq: 1, throughSeq: 5, caughtUp: true }))).toMatchObject({ status: 'applied', lastAppliedSeq: 5 })
    expect(manager.subscriptionOf('session_alpha')).toMatchObject({ lastAppliedSeq: 5, caughtUp: true })
    // A batch starting beyond the cursor is a gap: refused, cursor held.
    expectManagerError(() => manager.applyBatch(batch({ afterSeq: 7, throughSeq: 9 })), 'gap')
    expect(manager.subscriptionOf('session_alpha')!.lastAppliedSeq).toBe(5)
  })

  it('reconnect resumes each subscription from its retained last-applied revision', () => {
    const clock = new FakeClock(1_000)
    const { manager, transport } = managerOf({ clock })
    manager.openConnection('node_alpha')
    manager.subscribe('node_alpha', 'session_alpha')
    manager.subscribe('node_alpha', 'session_beta')
    manager.recordConnected('node_alpha')
    manager.applyBatch(batch({ sessionId: 'session_alpha', afterSeq: null, throughSeq: 4, caughtUp: true }))
    manager.applyBatch(batch({ sessionId: 'session_beta', afterSeq: null, throughSeq: 9, caughtUp: true }))

    // Transport drops: cursors are retained, connection schedules a bounded backoff.
    const dropped = manager.recordDisconnected('node_alpha')
    expect(dropped).toMatchObject({ phase: 'backoff', attempt: 1, nextAttemptAtMs: 1_000 + computeBackoffDelay(DEFAULT_BACKOFF_POLICY, 1) })
    expect(manager.subscriptionOf('session_alpha')!.lastAppliedSeq).toBe(4)
    expect(manager.subscriptionOf('session_beta')!.caughtUp).toBe(false)

    // Not yet due: tick fires nothing.
    clock.set(1_500)
    expect(manager.tick()).toEqual([])
    // Due: tick fires exactly one connect attempt resuming from retained cursors.
    clock.set(1_000 + computeBackoffDelay(DEFAULT_BACKOFF_POLICY, 1))
    const fired = manager.tick()
    expect(fired).toEqual([
      { nodeId: 'node_alpha', resume: [
        { nodeId: 'node_alpha', sessionId: 'session_alpha', afterSeq: 4 },
        { nodeId: 'node_alpha', sessionId: 'session_beta', afterSeq: 9 },
      ] },
    ])
    expect(transport.takeLast()).toEqual(fired[0])
    expect(manager.connectionOf('node_alpha')!.phase).toBe('connecting')

    // On reconnect the resume requests carry the retained revisions, so the
    // node serves only the durable gap after each — no gaps, no duplicates.
    const resume = manager.recordConnected('node_alpha')
    expect(resume).toEqual([
      { nodeId: 'node_alpha', sessionId: 'session_alpha', afterSeq: 4 },
      { nodeId: 'node_alpha', sessionId: 'session_beta', afterSeq: 9 },
    ])
    // The live tail continues contiguously from the retained cursor.
    expect(manager.applyBatch(batch({ sessionId: 'session_alpha', afterSeq: 4, throughSeq: 6, caughtUp: true }))).toMatchObject({ status: 'applied', lastAppliedSeq: 6 })
  })

  it('rejects unknown, wrong-stream, and malformed batches fail-closed', () => {
    const { manager } = managerOf()
    manager.openConnection('node_alpha')
    manager.subscribe('node_alpha', 'session_alpha')
    expectManagerError(() => manager.applyBatch(batch({ sessionId: 'session_ghost', throughSeq: 1 })), 'unknown-subscription')
    expectManagerError(() => manager.applyBatch(batch({ nodeId: 'node_other', throughSeq: 1 })), 'wrong-stream')
    expectManagerError(() => manager.applyBatch({ nodeId: 'node_alpha', sessionId: 'session_alpha', afterSeq: 5, throughSeq: 2 }), 'invalid-source')
    expectManagerError(() => manager.applyBatch({ nodeId: 'node_alpha', sessionId: 'session_alpha', afterSeq: 1, throughSeq: null }), 'invalid-source')
  })
})

describe('connection-manager reconnect engine', () => {
  it('advances the backoff schedule only as the injected clock advances, then exhausts', () => {
    const clock = new FakeClock(0)
    const policy: ConnectionBackoffPolicy = { baseDelayMs: 10, factor: 2, maxDelayMs: 40, maxAttempts: 3 }
    const { manager, transport } = managerOf({ clock, policy })
    manager.openConnection('node_alpha')
    transport.opens.length = 0

    // Attempt 1: delay 10.
    manager.recordDisconnected('node_alpha')
    expect(manager.connectionOf('node_alpha')).toMatchObject({ phase: 'backoff', attempt: 1, nextAttemptAtMs: 10 })
    clock.set(9); expect(manager.tick()).toEqual([])
    clock.set(10); expect(manager.tick()).toHaveLength(1)

    // Attempt 2: delay 20.
    manager.recordDisconnected('node_alpha')
    expect(manager.connectionOf('node_alpha')).toMatchObject({ phase: 'backoff', attempt: 2, nextAttemptAtMs: 30 })
    clock.set(30); expect(manager.tick()).toHaveLength(1)

    // Attempt 3: delay 40.
    manager.recordDisconnected('node_alpha')
    expect(manager.connectionOf('node_alpha')).toMatchObject({ phase: 'backoff', attempt: 3, nextAttemptAtMs: 70 })
    clock.set(70); expect(manager.tick()).toHaveLength(1)

    // Attempts spent ⇒ terminal-transient exhausted; no further attempts fire.
    manager.recordDisconnected('node_alpha')
    const exhausted = manager.connectionOf('node_alpha')!
    expect(exhausted.phase).toBe('exhausted')
    expect('nextAttemptAtMs' in exhausted).toBe(false)
    clock.set(10_000)
    expect(manager.tick()).toEqual([])
  })

  it('drops straight to exhausted on a non-retryable disconnect without touching cursors', () => {
    const { manager } = managerOf()
    manager.openConnection('node_alpha')
    manager.subscribe('node_alpha', 'session_alpha', 3)
    manager.recordDisconnected('node_alpha', false)
    expect(manager.connectionOf('node_alpha')!.phase).toBe('exhausted')
    // The retained cursor is untouched — the node still owns the truth.
    expect(manager.subscriptionOf('session_alpha')!.lastAppliedSeq).toBe(3)
  })
})

describe('connection-manager M2.4 compatibility', () => {
  it('accepts a real session-stream batch envelope (structural, type-only)', () => {
    // Compile-time proof that an M2.4 SessionEventBatch satisfies AppliedBatch,
    // so the manager resumes from the same cursor contract without depending on
    // the session-stream runtime.
    const asApplied = (value: SessionEventBatch): AppliedBatch => value
    expect(typeof asApplied).toBe('function')
    const { manager } = managerOf()
    manager.openConnection('node_alpha')
    manager.subscribe('node_alpha', 'session_alpha')
    // A value shaped exactly like a caught-up live SessionEventBatch envelope.
    const wire = { nodeId: 'node_alpha', sessionId: 'session_alpha', afterSeq: null, throughSeq: 3, caughtUp: true }
    expect(manager.applyBatch(wire)).toMatchObject({ status: 'applied', lastAppliedSeq: 3 })
  })
})

describe('connection-manager loss and autonomy', () => {
  it('a session resumes directly from its node descriptor with the manager discarded', () => {
    const clock = new FakeClock(5_000)
    const { manager } = managerOf({ clock })
    manager.openConnection('node_alpha')
    manager.subscribe('node_alpha', 'session_alpha')
    manager.recordConnected('node_alpha')
    manager.applyBatch(batch({ afterSeq: null, throughSeq: 7, caughtUp: true }))
    const priorResume = manager.recordConnected('node_alpha')[0]!

    // The node's own descriptor carries the authoritative last event sequence.
    const descriptor = { sessionId: 'session_alpha', nodeId: 'node_alpha', lastEventSeq: 7 }
    // Manager lost (gateway restart): resume directly from node-owned data.
    const direct = resumeSessionDirect(descriptor)
    expect(direct).toEqual({ nodeId: 'node_alpha', sessionId: 'session_alpha', afterSeq: 7 })
    expect(direct.afterSeq).toBe(priorResume.afterSeq)

    // A rebuilt manager re-seeded with the client-owned cursor reproduces the
    // identical resume request — it reconstructs nothing a node does not own.
    const rebuilt = managerOf({ clock }).manager
    rebuilt.openConnection('node_alpha')
    rebuilt.subscribe('node_alpha', 'session_alpha', descriptor.lastEventSeq)
    expect(rebuilt.recordConnected('node_alpha')).toEqual([priorResume])
  })

  it('exposes only a redaction-safe snapshot (no event, message, or credential leak)', () => {
    const { manager } = managerOf()
    manager.openConnection('node_alpha')
    manager.subscribe('node_alpha', 'session_alpha')
    manager.recordConnected('node_alpha')
    manager.applyBatch(batch({ afterSeq: null, throughSeq: 4, caughtUp: true }))
    const snapshot = manager.snapshot()
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.connections)).toBe(true)
    const serialised = JSON.stringify(snapshot)
    for (const sentinel of ['message', 'content', 'secret', 'token', 'credential', 'key', 'address', 'certificate']) {
      expect(serialised).not.toContain(sentinel)
    }
    expect(snapshot).toMatchObject({
      version: 1,
      connections: [{ nodeId: 'node_alpha', phase: 'connected', subscriptions: 1 }],
      subscriptions: [{ nodeId: 'node_alpha', sessionId: 'session_alpha', lastAppliedSeq: 4 }],
    })
  })
})
