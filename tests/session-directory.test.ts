import { describe, expect, it } from 'vitest'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import {
  SESSION_DIRECTORY_LIMITS,
  SessionDirectory,
  SessionDirectoryError,
  projectSessionEntry,
  routabilityOf,
  type NodeResolver,
} from '../packages/session-directory/src/index.js'

const createdAt = '2026-08-20T11:00:00.000Z'
const lastActivityAt = '2026-08-20T11:30:00.000Z'
const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'

interface Overrides {
  sessionId?: string
  nodeId?: string
  revision?: number
  observedAt?: string
  createdAt?: string
  lastActivityAt?: string
  kind?: 'coding' | 'knowledge' | 'operations' | 'general'
  workspaceId?: string
  lifecycle?: 'open' | 'archived'
  activation?: 'cold' | 'live'
  activity?: 'idle' | 'running'
  lastEventSeq?: number | null
  extra?: Record<string, unknown>
}

function snapshot(overrides: Overrides = {}): Record<string, unknown> {
  const kind = overrides.kind ?? 'general'
  const activation = overrides.activation ?? 'cold'
  const workspaceId = overrides.workspaceId
    ?? (kind === 'coding' ? 'ws_main' : undefined)
  const descriptor: Record<string, unknown> = {
    protocolVersion: 1,
    sessionId: overrides.sessionId ?? 'session_alpha',
    nodeId: overrides.nodeId ?? 'node_alpha',
    ...(workspaceId === undefined ? {} : { workspaceId }),
    kind,
    createdAt: overrides.createdAt ?? createdAt,
    lastActivityAt: overrides.lastActivityAt ?? lastActivityAt,
    lifecycle: overrides.lifecycle ?? 'open',
    activation,
    ...(activation === 'live' ? { activity: overrides.activity ?? 'idle' } : {}),
    lastEventSeq: overrides.lastEventSeq === undefined ? null : overrides.lastEventSeq,
  }
  return {
    directoryVersion: 1,
    descriptor,
    revision: overrides.revision ?? 1,
    observedAt: overrides.observedAt ?? observedAt,
    ...(overrides.extra ?? {}),
  }
}

function resolverOf(...ids: string[]): NodeResolver {
  const set = new Set(ids)
  return { has: id => set.has(id) }
}

function expectDirectoryError(operation: () => unknown, code: string): void {
  try {
    operation()
    throw new Error('expected session directory error')
  } catch (error) {
    expect(error).toBeInstanceOf(SessionDirectoryError)
    expect(error).toMatchObject({ code })
  }
}

// A direct client that resumes a session using ONLY the node-owned descriptor.
// It never references a SessionDirectory, modelling session autonomy: the
// directory is a cache, not an authority over session lifecycle.
function resumeSessionDirect(sessionSnapshot: Record<string, unknown>) {
  const entry = projectSessionEntry(sessionSnapshot)
  return { sessionId: entry.sessionId, nodeId: entry.nodeId, resumed: true }
}

describe('session-directory projection', () => {
  it('projects a frozen, deterministic entry carrying only routing metadata', () => {
    const entry = projectSessionEntry(snapshot({ kind: 'coding', activation: 'live', activity: 'running', lastEventSeq: 42 }))
    expect(Object.isFrozen(entry)).toBe(true)
    expect(entry).toEqual(projectSessionEntry(snapshot({ kind: 'coding', activation: 'live', activity: 'running', lastEventSeq: 42 })))
    expect(entry).toMatchObject({
      directoryVersion: 1,
      sessionId: 'session_alpha',
      nodeId: 'node_alpha',
      workspaceId: 'ws_main',
      kind: 'coding',
      lifecycle: 'open',
      activation: 'live',
      activity: 'running',
      lastEventSeq: 42,
      source: { revision: 1, observedAt },
    })
    // A cold, workspace-less general session omits the optional fields entirely.
    const general = projectSessionEntry(snapshot())
    expect('workspaceId' in general).toBe(false)
    expect('activity' in general).toBe(false)
    expect(general.lastEventSeq).toBeNull()
  })

  it('rejects invalid, inconsistent, and node-detail-bearing sources (fail-closed)', () => {
    // Strict schema drops any node-owned session detail (message log, etc.).
    expectDirectoryError(() => projectSessionEntry(snapshot({ extra: { messages: ['secret transcript'] } })), 'invalid-source')
    expectDirectoryError(
      () => projectSessionEntry(snapshot({ observedAt: '2026-08-20T11:15:00.000Z' })),
      'invalid-source',
    )
    expectDirectoryError(
      () => projectSessionEntry(snapshot({ createdAt: '2026-08-20T11:45:00.000Z', lastActivityAt: '2026-08-20T11:30:00.000Z' })),
      'invalid-source',
    )
    // Descriptor-level consistency is inherited from @paios/protocol: a coding
    // session with no workspace is invalid.
    const codingNoWorkspace = {
      directoryVersion: 1,
      descriptor: {
        protocolVersion: 1,
        sessionId: 'session_alpha',
        nodeId: 'node_alpha',
        kind: 'coding',
        createdAt,
        lastActivityAt,
        lifecycle: 'open',
        activation: 'cold',
        lastEventSeq: null,
      },
      revision: 1,
      observedAt,
    }
    expectDirectoryError(() => projectSessionEntry(codingNoWorkspace), 'invalid-source')
  })
})

describe('session-directory ingest', () => {
  it('applies newer revisions, supersedes older ones, and is idempotent on replay', () => {
    const directory = new SessionDirectory()
    expect(directory.ingest(snapshot({ revision: 1 }))).toEqual({ sessionId: 'session_alpha', revision: 1, status: 'applied' })
    expect(directory.ingest(snapshot({ revision: 2, lifecycle: 'archived' }))).toEqual({ sessionId: 'session_alpha', revision: 2, status: 'applied' })
    expect(directory.ingest(snapshot({ revision: 1 })).status).toBe('superseded')
    expect(directory.getSession('session_alpha')?.lifecycle).toBe('archived')
    expect(directory.ingest(snapshot({ revision: 2, lifecycle: 'archived' })).status).toBe('superseded')
  })

  it('rejects divergent data at the same revision (fail-closed integrity)', () => {
    const directory = new SessionDirectory()
    directory.ingest(snapshot({ revision: 5 }))
    expectDirectoryError(() => directory.ingest(snapshot({ revision: 5, activation: 'live', activity: 'running' })), 'source-conflict')
  })

  it('refuses a session mapping to an unregistered node when a resolver is set', () => {
    const directory = new SessionDirectory({ nodes: resolverOf('node_alpha') })
    expect(directory.ingest(snapshot({ nodeId: 'node_alpha' })).status).toBe('applied')
    expectDirectoryError(() => directory.ingest(snapshot({ sessionId: 'session_orphan', nodeId: 'node_ghost' })), 'unknown-node')
    expect(directory.has('session_orphan')).toBe(false)
  })

  it('bounds the total number of sessions', () => {
    const directory = new SessionDirectory()
    for (let index = 0; index < SESSION_DIRECTORY_LIMITS.sessions; index += 1) {
      directory.ingest(snapshot({ sessionId: `session_${index.toString().padStart(5, '0')}` }))
    }
    expect(directory.size).toBe(SESSION_DIRECTORY_LIMITS.sessions)
    expectDirectoryError(() => directory.ingest(snapshot({ sessionId: 'session_overflow' })), 'capacity-exceeded')
  })
})

describe('session-directory query', () => {
  function seeded(): SessionDirectory {
    const directory = new SessionDirectory()
    directory.ingest(snapshot({ sessionId: 'session_a', nodeId: 'node_alpha', kind: 'coding', workspaceId: 'ws_repo' }))
    directory.ingest(snapshot({ sessionId: 'session_b', nodeId: 'node_bravo', kind: 'knowledge' }))
    directory.ingest(snapshot({ sessionId: 'session_c', nodeId: 'node_alpha', kind: 'general', lifecycle: 'archived' }))
    return directory
  }

  it('resolves by node, workspace, kind, and lifecycle', () => {
    const directory = seeded()
    expect(directory.list().map(entry => entry.sessionId)).toEqual(['session_a', 'session_b', 'session_c'])
    expect(directory.query({ now, maxAgeMs: 60_000, node: 'node_alpha' }).map(e => e.sessionId)).toEqual(['session_a'])
    expect(directory.query({ now, maxAgeMs: 60_000, workspace: 'ws_repo' }).map(e => e.sessionId)).toEqual(['session_a'])
    expect(directory.query({ now, maxAgeMs: 60_000, kind: 'knowledge' }).map(e => e.sessionId)).toEqual(['session_b'])
    // session_c is archived, so it is excluded from routable queries by default.
    expect(directory.query({ now, maxAgeMs: 60_000, node: 'node_alpha', include: 'all' }).map(e => e.sessionId)).toEqual(['session_a', 'session_c'])
  })

  it('excludes archived, stale, and future-dated sessions by default (fail-closed)', () => {
    const directory = new SessionDirectory()
    directory.ingest(snapshot({ sessionId: 'session_fresh' }))
    directory.ingest(snapshot({ sessionId: 'session_stale', observedAt: '2026-08-20T11:45:00.000Z', lastActivityAt: '2026-08-20T11:40:00.000Z' }))
    directory.ingest(snapshot({ sessionId: 'session_archived', lifecycle: 'archived' }))

    expect(directory.query({ now, maxAgeMs: 60_000 }).map(e => e.sessionId)).toEqual(['session_fresh'])
    expect(directory.query({ now, maxAgeMs: 60_000, include: 'all' }).length).toBe(3)

    expect(routabilityOf(directory.getSession('session_stale')!, { now, maxAgeMs: 60_000 })).toBe('stale')
    expect(routabilityOf(directory.getSession('session_archived')!, { now, maxAgeMs: 60_000 })).toBe('archived')
    expect(routabilityOf(directory.getSession('session_fresh')!, { now: '2026-08-20T11:59:00.000Z', maxAgeMs: 60_000 })).toBe('stale')
  })

  it('rejects invalid query time and horizon', () => {
    const directory = new SessionDirectory()
    directory.ingest(snapshot())
    expectDirectoryError(() => directory.query({ now: 'not-a-time', maxAgeMs: 60_000 }), 'invalid-query')
    expectDirectoryError(() => directory.query({ now, maxAgeMs: -1 }), 'invalid-query')
  })
})

describe('session-directory rebuild and session autonomy', () => {
  const sessions = [
    snapshot({ sessionId: 'session_a', nodeId: 'node_alpha', revision: 3, kind: 'coding', workspaceId: 'ws_repo' }),
    snapshot({ sessionId: 'session_b', nodeId: 'node_bravo', revision: 7, activation: 'live', activity: 'running', lastEventSeq: 12 }),
    snapshot({ sessionId: 'session_c', nodeId: 'node_alpha', revision: 1, lifecycle: 'archived' }),
  ]

  it('reconstructs a byte-identical directory from node data after total loss, order-independent', () => {
    const live = new SessionDirectory()
    live.ingest(snapshot({ sessionId: 'session_a', nodeId: 'node_alpha', revision: 1, kind: 'coding', workspaceId: 'ws_repo' }))
    for (const session of sessions) live.ingest(session)
    live.ingest(snapshot({ sessionId: 'session_b', nodeId: 'node_bravo', revision: 4, activation: 'live', activity: 'running', lastEventSeq: 8 }))
    const before = live.list()

    const rebuilt = new SessionDirectory()
    const outcome = rebuilt.rebuild([...sessions].reverse())
    expect(outcome).toEqual({ sessions: 3, applied: 3 })
    expect(rebuilt.list()).toEqual(before)
    expect(JSON.stringify(rebuilt.list())).toBe(JSON.stringify(before))
  })

  it('keeps a session resolvable and resumable directly when the directory is absent', () => {
    // Wire a real NodeRegistry as the structural resolver, proving M3.1
    // reconciliation without copying node records.
    const nodes = new NodeRegistry()
    for (const nodeId of ['node_alpha', 'node_bravo']) {
      nodes.ingest(nodeSnapshot(nodeId))
    }
    let directory: SessionDirectory | undefined = new SessionDirectory({ nodes })
    for (const session of sessions) directory.ingest(session)
    const projected = directory.getSession('session_a')

    // The directory adds no authority: the same entry is derivable directly.
    expect(projectSessionEntry(sessions[0]!)).toEqual(projected)

    // Discard the directory entirely, then resume session_a using only the
    // node-owned descriptor — session autonomy does not depend on it.
    directory = undefined
    expect(resumeSessionDirect(sessions[0]!)).toEqual({ sessionId: 'session_a', nodeId: 'node_alpha', resumed: true })

    const recovered = new SessionDirectory({ nodes })
    recovered.rebuild(sessions)
    expect(recovered.getSession('session_a')).toEqual(projected)
  })

  it('rebuild is atomic and detects same-revision conflicts without disturbing the live directory', () => {
    const live = new SessionDirectory()
    for (const session of sessions) live.ingest(session)
    const before = live.list()
    const conflicting = [
      snapshot({ sessionId: 'session_a', nodeId: 'node_alpha', revision: 9, kind: 'coding', workspaceId: 'ws_repo' }),
      snapshot({ sessionId: 'session_a', nodeId: 'node_alpha', revision: 9, kind: 'coding', workspaceId: 'ws_other' }),
    ]
    expectDirectoryError(() => live.rebuild(conflicting), 'source-conflict')
    expect(live.list()).toEqual(before)
  })

  it('does not leak any session log or message sentinel in a serialised directory', () => {
    const directory = new SessionDirectory()
    for (const session of sessions) directory.ingest(session)
    const serialised = JSON.stringify(directory.list())
    for (const sentinel of ['message', 'transcript', 'text', 'event', 'secret', 'BEGIN']) {
      expect(serialised.includes(sentinel)).toBe(false)
    }
  })
})

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// Minimal valid node snapshot for the M3.1 registry used as a resolver.
function nodeSnapshot(nodeId: string): Record<string, unknown> {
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
      lifecycle: 'active',
      revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1,
      nodeId,
      label: `Node ${nodeId}`,
      lifecycle: 'alive',
      health: 'alive',
      observedAt: '2026-08-20T11:00:00.000Z',
      supportedProtocolVersions: [1],
      capabilities: [{ id: 'coding', version: 1 }],
      healthIssues: [],
    },
    endpoints: [
      { endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${nodeId.replace(/_/g, '-')}.internal:8443` },
    ],
    revision: 1,
    observedAt: '2026-08-20T11:00:00.000Z',
  }
}
