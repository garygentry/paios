import { describe, expect, it } from 'vitest'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  Router,
  RoutingError,
  isRoutable,
  resolveRoute,
  type RoutingViews,
} from '../packages/routing/src/index.js'

// Shared clock. The node and session observations are both fresh at `now` within
// the 60s horizon, so a routable target is genuinely current on both seams.
const nodeObservedAt = '2026-08-20T12:00:00.000Z'
const sessionObservedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const maxAgeMs = 60_000
const options = { now, maxAgeMs }

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

interface NodeOverrides {
  credentialExpiresAt?: string
  lifecycle?: 'active' | 'revoked'
  observedAt?: string
}

function nodeSnapshot(nodeId: string, overrides: NodeOverrides = {}): Record<string, unknown> {
  const revoked = overrides.lifecycle === 'revoked'
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId,
      fingerprint: fingerprint(nodeId.length + 1),
      keyGeneration: 1,
      enrolledAt: '2026-08-20T10:00:00.000Z',
      credentialExpiresAt: overrides.credentialExpiresAt ?? '2026-08-20T18:00:00.000Z',
      lifecycle: overrides.lifecycle ?? 'active',
      ...(revoked ? { revokedAt: '2026-08-20T11:45:00.000Z' } : {}),
      revocationEpoch: revoked ? 1 : 0,
    },
    descriptor: {
      protocolVersion: 1,
      nodeId,
      label: `Node ${nodeId}`,
      lifecycle: 'alive',
      health: 'alive',
      observedAt: overrides.observedAt ?? nodeObservedAt,
      supportedProtocolVersions: [1],
      capabilities: [{ id: 'coding', version: 1 }],
      healthIssues: [],
    },
    endpoints: [
      { endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${nodeId.replace(/_/g, '-')}.internal:8443` },
    ],
    revision: 1,
    observedAt: overrides.observedAt ?? nodeObservedAt,
  }
}

interface SessionOverrides {
  sessionId?: string
  nodeId?: string
  workspaceId?: string
  kind?: 'coding' | 'knowledge' | 'operations' | 'general'
  lifecycle?: 'open' | 'archived'
  createdAt?: string
  lastActivityAt?: string
  observedAt?: string
}

function sessionSnapshot(overrides: SessionOverrides = {}): Record<string, unknown> {
  const kind = overrides.kind ?? 'coding'
  const workspaceId = overrides.workspaceId ?? (kind === 'coding' ? 'ws_main' : undefined)
  const descriptor: Record<string, unknown> = {
    protocolVersion: 1,
    sessionId: overrides.sessionId ?? 'session_alpha',
    nodeId: overrides.nodeId ?? 'node_alpha',
    ...(workspaceId === undefined ? {} : { workspaceId }),
    kind,
    createdAt: overrides.createdAt ?? '2026-08-20T11:00:00.000Z',
    lastActivityAt: overrides.lastActivityAt ?? '2026-08-20T11:30:00.000Z',
    lifecycle: overrides.lifecycle ?? 'open',
    activation: 'cold',
    lastEventSeq: null,
  }
  return {
    directoryVersion: 1,
    descriptor,
    revision: 1,
    observedAt: overrides.observedAt ?? sessionObservedAt,
  }
}

// A live control plane: two registered reachable nodes, and a directory of their
// sessions. `resolver` reconciles directory entries against the registry exactly
// as production would; routing reads both as structural views.
function control(): { nodes: NodeRegistry; sessions: SessionDirectory; views: RoutingViews } {
  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot('node_alpha'))
  nodes.ingest(nodeSnapshot('node_bravo'))
  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot({ sessionId: 'session_alpha', nodeId: 'node_alpha', workspaceId: 'ws_repo' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_arch', nodeId: 'node_alpha', workspaceId: 'ws_repo', lifecycle: 'archived' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_bravo', nodeId: 'node_bravo', workspaceId: 'ws_bravo' }))
  return { nodes, sessions, views: { nodes, sessions } }
}

function expectRoutingError(operation: () => unknown, code: string): void {
  try {
    operation()
    throw new Error('expected routing error')
  } catch (error) {
    expect(error).toBeInstanceOf(RoutingError)
    expect(error).toMatchObject({ code })
  }
}

describe('routing — resolves to the owning node', () => {
  it('routes a session intent to its authoritative node with the registry endpoints', () => {
    const { nodes, views } = control()
    const router = new Router(views)
    const decision = router.resolve({ routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, options)
    expect(decision.outcome).toBe('routable')
    expect(isRoutable(decision)).toBe(true)
    expect(decision.nodeId).toBe('node_alpha')
    // The destination is exactly the registry record's endpoints — routing copies
    // no address and adds no destination of its own.
    expect(decision.endpoints).toEqual(nodes.getNode('node_alpha')!.endpoints)
    expect(Object.isFrozen(decision)).toBe(true)
  })

  it('routes a workspace intent to the one node that published a session in it', () => {
    const { views } = control()
    const router = new Router(views)
    const decision = router.resolve({ routingVersion: 1, target: 'workspace', workspaceId: 'ws_bravo' }, options)
    expect(decision.outcome).toBe('routable')
    expect(decision.nodeId).toBe('node_bravo')
    // Ownership is lifecycle-independent: a workspace whose only live session is
    // archived still resolves to its owning node (the node decides what to run).
    const archivedOnly = router.resolve({ routingVersion: 1, target: 'workspace', workspaceId: 'ws_repo', node: 'node_alpha' }, options)
    expect(archivedOnly.outcome).toBe('routable')
    expect(archivedOnly.nodeId).toBe('node_alpha')
  })
})

describe('routing — fail-closed outcomes (no destination unless routable)', () => {
  it('reports unknown-session and unknown-workspace without a destination', () => {
    const { views } = control()
    const router = new Router(views)
    const noSession = router.resolve({ routingVersion: 1, target: 'session', sessionId: 'session_ghost' }, options)
    expect(noSession).toMatchObject({ outcome: 'unknown-session' })
    expect(noSession.nodeId).toBeUndefined()
    expect(noSession.endpoints).toBeUndefined()
    const noWorkspace = router.resolve({ routingVersion: 1, target: 'workspace', workspaceId: 'ws_absent' }, options)
    expect(noWorkspace).toMatchObject({ outcome: 'unknown-workspace' })
    expect(noWorkspace.endpoints).toBeUndefined()
  })

  it('fails closed on a workspace two nodes claim, and a node scope disambiguates it', () => {
    const { views, sessions } = control()
    // node_bravo also publishes a session in ws_repo — the workspaceId is now
    // shared, which must never be silently resolved to one node.
    sessions.ingest(sessionSnapshot({ sessionId: 'session_cross', nodeId: 'node_bravo', workspaceId: 'ws_repo' }))
    const router = new Router(views)
    expect(router.resolve({ routingVersion: 1, target: 'workspace', workspaceId: 'ws_repo' }, options).outcome).toBe('ambiguous')
    // A node-scoped intent disambiguates to exactly one owner.
    const scoped = router.resolve({ routingVersion: 1, target: 'workspace', workspaceId: 'ws_repo', node: 'node_bravo' }, options)
    expect(scoped).toMatchObject({ outcome: 'routable', nodeId: 'node_bravo' })
  })

  it('refuses an archived session as a live target', () => {
    const { views } = control()
    const decision = resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_arch' }, options)
    expect(decision).toMatchObject({ outcome: 'archived', nodeId: 'node_alpha' })
    expect(decision.endpoints).toBeUndefined()
  })

  it('refuses a stale or future-dated session observation', () => {
    const { views, sessions } = control()
    sessions.ingest(sessionSnapshot({
      sessionId: 'session_stale',
      nodeId: 'node_alpha',
      workspaceId: 'ws_stale',
      lastActivityAt: '2026-08-20T11:35:00.000Z',
      observedAt: '2026-08-20T11:40:00.000Z',
    }))
    const stale = resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_stale' }, options)
    expect(stale).toMatchObject({ outcome: 'stale', nodeId: 'node_alpha' })
    // A future-dated observation (now before the snapshot) is fail-closed too.
    const future = resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, { now: '2026-08-20T11:59:00.000Z', maxAgeMs })
    expect(future.outcome).toBe('stale')
  })

  it('refuses a session whose owning node is unregistered', () => {
    // A directory with no resolver accepts an orphan session; the routing registry
    // view does not know its node.
    const nodes = new NodeRegistry()
    nodes.ingest(nodeSnapshot('node_alpha'))
    const sessions = new SessionDirectory()
    sessions.ingest(sessionSnapshot({ sessionId: 'session_orphan', nodeId: 'node_ghost', workspaceId: 'ws_orphan' }))
    const decision = resolveRoute({ nodes, sessions }, { routingVersion: 1, target: 'session', sessionId: 'session_orphan' }, options)
    expect(decision).toMatchObject({ outcome: 'unregistered-node', nodeId: 'node_ghost' })
    expect(decision.endpoints).toBeUndefined()
  })

  it('refuses a session whose owning node is unreachable (expired or revoked)', () => {
    const nodes = new NodeRegistry()
    nodes.ingest(nodeSnapshot('node_alpha', { credentialExpiresAt: '2026-08-20T11:30:00.000Z' }))
    const sessions = new SessionDirectory({ nodes })
    sessions.ingest(sessionSnapshot({ sessionId: 'session_alpha', nodeId: 'node_alpha', workspaceId: 'ws_repo' }))
    const expired = resolveRoute({ nodes, sessions }, { routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, options)
    expect(expired).toMatchObject({ outcome: 'unreachable', nodeId: 'node_alpha' })
    expect(expired.endpoints).toBeUndefined()

    const revokedNodes = new NodeRegistry()
    revokedNodes.ingest(nodeSnapshot('node_alpha', { lifecycle: 'revoked' }))
    const revoked = resolveRoute({ nodes: revokedNodes, sessions }, { routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, options)
    expect(revoked.outcome).toBe('unreachable')
  })

  it('throws on a malformed intent or an invalid query time/horizon', () => {
    const { views } = control()
    const router = new Router(views)
    expectRoutingError(() => router.resolve({ target: 'session', sessionId: 'session_alpha' }, options), 'invalid-intent')
    expectRoutingError(() => router.resolve({ routingVersion: 1, target: 'session', sessionId: 'bad id!' }, options), 'invalid-intent')
    expectRoutingError(() => router.resolve({ routingVersion: 1, target: 'workspace' }, options), 'invalid-intent')
    expectRoutingError(() => router.resolve({ routingVersion: 1, target: 'device', deviceId: 'x' }, options), 'invalid-intent')
    expectRoutingError(() => router.resolve({ routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, { now: 'not-a-time', maxAgeMs }), 'invalid-query')
    expectRoutingError(() => router.resolve({ routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, { now, maxAgeMs: -1 }), 'invalid-query')
  })
})

describe('routing — no execution authority, no leakage', () => {
  it('adds no authority: the destination is resolvable directly from the registry, and carries no command or payload', () => {
    const { nodes, sessions, views } = control()
    const decision = resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, options)

    // The destination is derivable directly from node-owned projections without a
    // Router: locate the owning node in the directory, read its endpoints from the
    // registry. Routing only *located* it; the node still owns execution.
    const entry = sessions.getSession('session_alpha')!
    const direct = nodes.getNode(entry.nodeId)!.endpoints
    expect(decision.endpoints).toEqual(direct)

    // The decision is a pure locator: no command, dispatch, execution, or payload
    // field, and only the resolved location leaves the resolver.
    expect(Object.keys(decision).sort()).toEqual(['endpoints', 'intent', 'nodeId', 'outcome', 'routingVersion'])
  })

  it('does not leak any session log, message, or approval sentinel in a decision', () => {
    const { views } = control()
    const decisions = [
      resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_alpha' }, options),
      resolveRoute(views, { routingVersion: 1, target: 'workspace', workspaceId: 'ws_bravo' }, options),
      resolveRoute(views, { routingVersion: 1, target: 'session', sessionId: 'session_arch' }, options),
    ]
    const serialised = JSON.stringify(decisions)
    for (const sentinel of ['message', 'transcript', 'text', 'event', 'approval', 'secret', 'BEGIN']) {
      expect(serialised.includes(sentinel)).toBe(false)
    }
  })

  it('the Router is a thin binder equal to the pure resolver', () => {
    const { views } = control()
    const router = new Router(views)
    const intent = { routingVersion: 1, target: 'session', sessionId: 'session_alpha' } as const
    expect(router.resolve(intent, options)).toEqual(resolveRoute(views, intent, options))
  })
})
