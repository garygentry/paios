import { describe, expect, it } from 'vitest'
import {
  NODE_REGISTRY_LIMITS,
  NodeRegistry,
  RegistryError,
  projectRegistryRecord,
  reachabilityOf,
} from '../packages/node-registry/src/index.js'

const enrolledAt = '2026-08-20T12:00:00.000Z'
const observedAt = '2026-08-20T12:00:00.000Z'
const credentialExpiresAt = '2026-08-20T18:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

interface Overrides {
  nodeId?: string
  seed?: number
  revision?: number
  observedAt?: string
  descriptorObservedAt?: string
  lifecycle?: 'alive' | 'stopping'
  health?: 'alive' | 'degraded' | 'stopping'
  healthIssues?: { id: string; code: string }[]
  capabilities?: { id: string; version: number }[]
  supportedProtocolVersions?: number[]
  identityLifecycle?: 'active' | 'revoked'
  credentialExpiresAt?: string
  endpoints?: { endpointId: string; transport: string; address: string }[]
  extra?: Record<string, unknown>
}

function snapshot(overrides: Overrides = {}): Record<string, unknown> {
  const nodeId = overrides.nodeId ?? 'node_alpha'
  const revoked = overrides.identityLifecycle === 'revoked'
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId,
      fingerprint: fingerprint(overrides.seed ?? 1),
      keyGeneration: 1,
      enrolledAt,
      credentialExpiresAt: overrides.credentialExpiresAt ?? credentialExpiresAt,
      lifecycle: revoked ? 'revoked' : 'active',
      revocationEpoch: revoked ? 1 : 0,
      ...(revoked ? { revokedAt: '2026-08-20T13:00:00.000Z' } : {}),
    },
    descriptor: {
      protocolVersion: 1,
      nodeId,
      label: `Node ${nodeId}`,
      lifecycle: overrides.lifecycle ?? 'alive',
      health: overrides.health ?? 'alive',
      observedAt: overrides.descriptorObservedAt ?? observedAt,
      supportedProtocolVersions: overrides.supportedProtocolVersions ?? [1],
      capabilities: overrides.capabilities ?? [{ id: 'coding', version: 1 }],
      healthIssues: overrides.healthIssues ?? [],
    },
    endpoints: overrides.endpoints ?? [
      {
        endpointId: 'primary',
        transport: 'paios-node-protocol@1',
        address: `${nodeId.replace(/_/g, '-')}.internal:8443`,
      },
    ],
    revision: overrides.revision ?? 1,
    observedAt: overrides.observedAt ?? observedAt,
    ...(overrides.extra ?? {}),
  }
}

function expectRegistryError(operation: () => unknown, code: string): void {
  try {
    operation()
    throw new Error('expected registry error')
  } catch (error) {
    expect(error).toBeInstanceOf(RegistryError)
    expect(error).toMatchObject({ code })
  }
}

// A direct client that resumes a session using ONLY node-owned snapshot data.
// It never references a NodeRegistry, modelling node autonomy: the registry is a
// cache, not an authority over reachability.
function resumeDirect(nodeSnapshot: Record<string, unknown>, sessionId: string) {
  const record = projectRegistryRecord(nodeSnapshot)
  const endpoint = record.endpoints[0]
  if (!endpoint) throw new Error('node advertises no endpoint')
  return { nodeId: record.nodeId, address: endpoint.address, sessionId, resumed: true }
}

describe('node-registry projection', () => {
  it('projects a frozen, deterministic record from a node-owned snapshot', () => {
    const record = projectRegistryRecord(snapshot())
    expect(Object.isFrozen(record)).toBe(true)
    expect(Object.isFrozen(record.capabilities)).toBe(true)
    expect(Object.isFrozen(record.endpoints)).toBe(true)
    expect(record).toEqual(projectRegistryRecord(snapshot()))
    expect(record).toMatchObject({
      registryVersion: 1,
      nodeId: 'node_alpha',
      fingerprint: fingerprint(1),
      identityLifecycle: 'active',
      label: 'Node node_alpha',
      health: 'alive',
      capabilities: [{ id: 'coding', version: 1 }],
      source: { revision: 1, observedAt },
    })
    expect(record.endpoints[0]).toEqual({
      endpointId: 'primary',
      transport: 'paios-node-protocol@1',
      address: 'node-alpha.internal:8443',
    })
  })

  it('rejects invalid, inconsistent, and non-redaction-safe sources (fail-closed)', () => {
    expectRegistryError(() => projectRegistryRecord(snapshot({ extra: { secret: 'x' } })), 'invalid-source')
    expectRegistryError(
      () => projectRegistryRecord({ ...snapshot(), descriptor: { ...(snapshot().descriptor as object), nodeId: 'node_other' } }),
      'invalid-source',
    )
    expectRegistryError(
      () => projectRegistryRecord(snapshot({ descriptorObservedAt: '2026-08-20T12:00:15.000Z', observedAt: '2026-08-20T12:00:00.000Z' })),
      'invalid-source',
    )
    // An address carrying userinfo (an embedded credential) cannot be stored.
    expectRegistryError(
      () => projectRegistryRecord(snapshot({ endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'user:secret@host:8443' }] })),
      'invalid-source',
    )
    expectRegistryError(
      () => projectRegistryRecord(snapshot({ endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'host:70000' }] })),
      'invalid-source',
    )
  })
})

describe('node-registry ingest', () => {
  it('applies newer revisions, supersedes older ones, and is idempotent on replay', () => {
    const registry = new NodeRegistry()
    expect(registry.ingest(snapshot({ revision: 1 }))).toEqual({ nodeId: 'node_alpha', revision: 1, status: 'applied' })
    expect(registry.ingest(snapshot({ revision: 2, health: 'degraded', healthIssues: [{ id: 'disk', code: 'low' }] })))
      .toEqual({ nodeId: 'node_alpha', revision: 2, status: 'applied' })
    // A lagging observation is expected, not an error, and does not roll back.
    expect(registry.ingest(snapshot({ revision: 1 })).status).toBe('superseded')
    expect(registry.getNode('node_alpha')?.health).toBe('degraded')
    // Replaying the current revision byte-identically is idempotent.
    expect(registry.ingest(snapshot({ revision: 2, health: 'degraded', healthIssues: [{ id: 'disk', code: 'low' }] })).status)
      .toBe('superseded')
  })

  it('rejects divergent data at the same revision (fail-closed integrity)', () => {
    const registry = new NodeRegistry()
    registry.ingest(snapshot({ revision: 5 }))
    expectRegistryError(() => registry.ingest(snapshot({ revision: 5, health: 'stopping', lifecycle: 'stopping' })), 'source-conflict')
  })

  it('bounds endpoints per node and total nodes', () => {
    const tooMany = Array.from({ length: NODE_REGISTRY_LIMITS.endpointsPerNode + 1 }, (_unused, index) => ({
      endpointId: `e${index.toString().padStart(2, '0')}`,
      transport: 'paios-node-protocol@1',
      address: `host-${index}.internal`,
    }))
    expectRegistryError(() => projectRegistryRecord(snapshot({ endpoints: tooMany })), 'invalid-source')

    const registry = new NodeRegistry()
    for (let index = 0; index < NODE_REGISTRY_LIMITS.nodes; index += 1) {
      registry.ingest(snapshot({ nodeId: `node_${index.toString().padStart(4, '0')}`, seed: index + 1 }))
    }
    expect(registry.size).toBe(NODE_REGISTRY_LIMITS.nodes)
    expectRegistryError(() => registry.ingest(snapshot({ nodeId: 'node_overflow', seed: 9999 })), 'capacity-exceeded')
  })
})

describe('node-registry query', () => {
  function seeded(): NodeRegistry {
    const registry = new NodeRegistry()
    registry.ingest(snapshot({ nodeId: 'node_alpha', seed: 1, capabilities: [{ id: 'coding', version: 2 }] }))
    registry.ingest(snapshot({ nodeId: 'node_bravo', seed: 2, health: 'degraded', healthIssues: [{ id: 'mem', code: 'high' }], capabilities: [{ id: 'knowledge', version: 1 }] }))
    return registry
  }

  it('lists sorted by nodeId and filters by capability and health', () => {
    const registry = seeded()
    expect(registry.list().map(record => record.nodeId)).toEqual(['node_alpha', 'node_bravo'])
    expect(registry.query({ now, maxAgeMs: 60_000, capability: { id: 'coding', minVersion: 2 } }).map(r => r.nodeId))
      .toEqual(['node_alpha'])
    expect(registry.query({ now, maxAgeMs: 60_000, capability: { id: 'coding', minVersion: 3 } })).toEqual([])
    expect(registry.query({ now, maxAgeMs: 60_000, health: 'degraded' }).map(r => r.nodeId)).toEqual(['node_bravo'])
  })

  it('excludes stale, expired, revoked, and future-dated sources by default (fail-closed)', () => {
    const registry = new NodeRegistry()
    registry.ingest(snapshot({ nodeId: 'node_fresh', seed: 1 }))
    registry.ingest(snapshot({ nodeId: 'node_stale', seed: 2, observedAt: '2026-08-20T11:00:00.000Z', descriptorObservedAt: '2026-08-20T11:00:00.000Z' }))
    registry.ingest(snapshot({ nodeId: 'node_expired', seed: 3, credentialExpiresAt: '2026-08-20T12:00:10.000Z' }))
    registry.ingest(snapshot({ nodeId: 'node_revoked', seed: 4, identityLifecycle: 'revoked' }))

    const reachable = registry.query({ now, maxAgeMs: 60_000 })
    expect(reachable.map(r => r.nodeId)).toEqual(['node_fresh'])
    // Everything remains visible for operators via include: 'all'.
    expect(registry.query({ now, maxAgeMs: 60_000, include: 'all' }).length).toBe(4)

    expect(reachabilityOf(registry.getNode('node_stale')!, { now, maxAgeMs: 60_000 })).toBe('stale')
    expect(reachabilityOf(registry.getNode('node_expired')!, { now, maxAgeMs: 60_000 })).toBe('expired')
    expect(reachabilityOf(registry.getNode('node_revoked')!, { now, maxAgeMs: 60_000 })).toBe('revoked')
    // A future-dated observation (clock inconsistency) is treated as stale.
    expect(reachabilityOf(registry.getNode('node_fresh')!, { now: '2026-08-20T11:59:00.000Z', maxAgeMs: 60_000 })).toBe('stale')
  })

  it('rejects invalid query time and horizon', () => {
    const registry = new NodeRegistry()
    registry.ingest(snapshot())
    expectRegistryError(() => registry.query({ now: 'not-a-time', maxAgeMs: 60_000 }), 'invalid-query')
    expectRegistryError(() => registry.query({ now, maxAgeMs: -1 }), 'invalid-query')
  })
})

describe('node-registry rebuild and node autonomy', () => {
  const nodes = [
    snapshot({ nodeId: 'node_alpha', seed: 1, revision: 3, capabilities: [{ id: 'coding', version: 2 }] }),
    snapshot({ nodeId: 'node_bravo', seed: 2, revision: 7, health: 'degraded', healthIssues: [{ id: 'mem', code: 'high' }] }),
    snapshot({ nodeId: 'node_charlie', seed: 3, revision: 1, lifecycle: 'stopping', health: 'stopping' }),
  ]

  it('reconstructs a byte-identical directory from node data after total loss, order-independent', () => {
    const live = new NodeRegistry()
    // Simulate a running directory that saw several revisions in arbitrary order.
    live.ingest(snapshot({ nodeId: 'node_alpha', seed: 1, revision: 1 }))
    for (const node of nodes) live.ingest(node)
    live.ingest(snapshot({ nodeId: 'node_bravo', seed: 2, revision: 4 }))
    const before = live.list()

    // Total registry loss: a brand-new empty registry rebuilt only from the
    // nodes' own current snapshots, fed in reverse order.
    const rebuilt = new NodeRegistry()
    const outcome = rebuilt.rebuild([...nodes].reverse())
    expect(outcome).toEqual({ nodes: 3, applied: 3 })
    expect(rebuilt.list()).toEqual(before)
    expect(JSON.stringify(rebuilt.list())).toBe(JSON.stringify(before))
  })

  it('keeps a node reachable directly from its own snapshot when the registry is absent', () => {
    let registry: NodeRegistry | undefined = new NodeRegistry()
    for (const node of nodes) registry.ingest(node)
    const projected = registry.getNode('node_alpha')

    // The registry adds no authority: the same record is derivable directly.
    expect(projectRegistryRecord(nodes[0]!)).toEqual(projected)

    // Discard the registry entirely, then resume against node_alpha using only
    // node-owned data — node autonomy and direct resumption do not depend on it.
    registry = undefined
    const resumed = resumeDirect(nodes[0]!, 'session_kit_1')
    expect(resumed).toEqual({
      nodeId: 'node_alpha',
      address: 'node-alpha.internal:8443',
      sessionId: 'session_kit_1',
      resumed: true,
    })

    // Rebuilding from node data reconstructs the same projection.
    const recovered = new NodeRegistry()
    recovered.rebuild(nodes)
    expect(recovered.getNode('node_alpha')).toEqual(projected)
  })

  it('rebuild is atomic and detects same-revision conflicts without disturbing the live directory', () => {
    const live = new NodeRegistry()
    for (const node of nodes) live.ingest(node)
    const before = live.list()
    const conflicting = [
      snapshot({ nodeId: 'node_alpha', seed: 1, revision: 9 }),
      snapshot({ nodeId: 'node_alpha', seed: 1, revision: 9, health: 'stopping', lifecycle: 'stopping' }),
    ]
    expectRegistryError(() => live.rebuild(conflicting), 'source-conflict')
    expect(live.list()).toEqual(before)
  })

  it('does not leak any secret sentinel in a serialised directory', () => {
    const registry = new NodeRegistry()
    for (const node of nodes) registry.ingest(node)
    const serialised = JSON.stringify(registry.list())
    for (const sentinel of ['privateKey', 'secret', 'BEGIN', 'password', 'token']) {
      expect(serialised.includes(sentinel)).toBe(false)
    }
  })
})
