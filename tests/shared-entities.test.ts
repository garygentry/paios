import { describe, expect, it } from 'vitest'
import {
  SHARED_ENTITIES_API_VERSION,
  SHARED_ENTITY_LIMITS,
  SharedEntityCatalog,
  SharedEntityError,
  freshnessOf,
  projectSharedEntity,
  referencesOf,
  type EntitySourceSnapshot,
  type SharedEntity,
} from '../packages/shared-entities/src/index.js'

// Deterministic, offline: no database, network, socket, timer, or clock. Every
// timestamp is an explicit input; every id is an opaque token; nothing here reads
// wall time or reaches a real dsh runtime.
const NODE_A = 'node.alpha'
const NODE_B = 'node.beta'
const T0 = '2026-08-21T12:00:00.000Z'
const T1 = '2026-08-21T12:00:01.000Z'
const T2 = '2026-08-21T12:00:02.000Z'

type SnapshotOverrides = {
  entity?: Record<string, unknown>
  classification?: unknown
  lifecycle?: unknown
  provenance?: Record<string, unknown>
  schemaVersion?: unknown
}

function snapshot(entity: Record<string, unknown>, over: SnapshotOverrides = {}): unknown {
  return {
    schemaVersion: over.schemaVersion ?? SHARED_ENTITIES_API_VERSION,
    entity: { ...entity, ...(over.entity ?? {}) },
    classification: over.classification ?? 'shared',
    lifecycle: over.lifecycle ?? 'published',
    provenance: {
      sourceNodeId: NODE_A,
      sourceRevision: 1,
      observedAt: T0,
      ...(over.provenance ?? {}),
    },
  }
}

const nodeEntity = { kind: 'node', entityId: NODE_A, role: 'compute', label: 'Alpha node' }
const workspaceEntity = {
  kind: 'workspace',
  entityId: 'ws.coding',
  nodeId: NODE_A,
  workspaceKind: 'coding',
  label: 'Coding workspace',
}
const repoEntity = {
  kind: 'repo',
  entityId: 'repo.paios',
  workspaceId: 'ws.coding',
  nodeId: NODE_A,
  vcs: 'git',
  label: 'paios',
}
const serviceEntity = {
  kind: 'service',
  entityId: 'svc.gateway',
  nodeId: NODE_A,
  serviceKind: 'http',
  label: 'Gateway',
}
const projectEntity = {
  kind: 'project',
  entityId: 'proj.mvp',
  memberRepoIds: ['repo.paios'],
  memberWorkspaceIds: ['ws.coding'],
  label: 'MVP',
}
const documentEntity = {
  kind: 'document',
  entityId: 'doc.readme',
  collectionId: 'col.docs',
  nodeId: NODE_A,
  workspaceId: 'ws.coding',
  title: 'README',
  contentDigest: '0123456789abcdef0123456789abcdef',
  sizeClass: 'small',
}

const ALL_KINDS = [
  nodeEntity,
  workspaceEntity,
  repoEntity,
  serviceEntity,
  projectEntity,
  documentEntity,
]

describe('M6.1 shared entity schema — parse and round-trip', () => {
  it('projects each of the six kinds to a frozen record that round-trips', () => {
    for (const entity of ALL_KINDS) {
      const record = projectSharedEntity(snapshot(entity))
      expect(record.kind).toBe(entity.kind)
      expect(record.entityId).toBe(entity.entityId)
      expect(Object.isFrozen(record)).toBe(true)
      expect(Object.isFrozen(record.provenance)).toBe(true)
      // Round-trip: re-projecting a snapshot built from the record is byte-identical.
      const reprojected = projectSharedEntity(
        snapshot(entity, { provenance: { ...record.provenance } }),
      )
      expect(JSON.stringify(reprojected)).toBe(JSON.stringify(record))
    }
  })

  it('carries provenance and the reserved assertion metadata', () => {
    const record = projectSharedEntity(snapshot(repoEntity))
    expect(record.provenance).toEqual({ sourceNodeId: NODE_A, sourceRevision: 1, observedAt: T0 })
    expect(record.classification).toBe('shared')
    expect(record.lifecycle).toBe('published')
    expect(record.schemaVersion).toBe(SHARED_ENTITIES_API_VERSION)
  })

  it('fails closed on an unknown kind, bad label, non-token id/ref, or missing provenance', () => {
    const bad: unknown[] = [
      snapshot({ ...nodeEntity, kind: 'cluster' }),
      snapshot({ ...nodeEntity, label: '' }),
      snapshot({ ...nodeEntity, label: 'a'.repeat(SHARED_ENTITY_LIMITS.labelCharacters + 1) }),
      snapshot({ ...nodeEntity, label: 'line\nbreak' }),
      snapshot({ ...nodeEntity, entityId: 'has space' }),
      snapshot({ ...workspaceEntity, nodeId: 'bad/ref' }),
      snapshot({ ...documentEntity, contentDigest: 'NOTHEX' }),
      snapshot({ ...documentEntity, contentDigest: 'sha256:0123456789abcdef' }),
      snapshot(nodeEntity, { provenance: { observedAt: 'not-a-date' } }),
      snapshot(nodeEntity, { provenance: { sourceRevision: -1 } }),
      snapshot(nodeEntity, { classification: 'restricted' }),
      snapshot(nodeEntity, { lifecycle: 'deleted' }),
      snapshot(nodeEntity, { schemaVersion: 2 }),
      { ...(snapshot(nodeEntity) as object), entity: { kind: 'node' } },
      // A structural leak field must be rejected by the strict object.
      snapshot({ ...repoEntity, remoteUrl: 'https://example.com/x.git' }),
      snapshot({ ...repoEntity, path: '/home/user/x' }),
    ]
    for (const input of bad) {
      expect(() => projectSharedEntity(input)).toThrowError(SharedEntityError)
    }
    try {
      projectSharedEntity(snapshot({ ...nodeEntity, kind: 'cluster' }))
    } catch (error) {
      expect((error as SharedEntityError).code).toBe('invalid-source')
    }
  })
})

describe('M6.1 shared entity schema — single source of truth and rebuild', () => {
  it('stores exactly the projection (catalog is a cache, not an authority)', () => {
    const catalog = new SharedEntityCatalog()
    const input = snapshot(repoEntity)
    catalog.ingest(input)
    expect(JSON.stringify(catalog.get('repo.paios'))).toBe(
      JSON.stringify(projectSharedEntity(input)),
    )
  })

  it('rebuilds byte-identically and is order-independent (max revision wins)', () => {
    const snapshots: unknown[] = [
      snapshot(nodeEntity),
      snapshot(workspaceEntity),
      snapshot(repoEntity),
      snapshot(repoEntity, { entity: { label: 'paios (renamed)' }, provenance: { sourceRevision: 3, observedAt: T2 } }),
      snapshot(serviceEntity),
    ]
    const forward = new SharedEntityCatalog()
    forward.rebuild(snapshots)
    const shuffled = new SharedEntityCatalog()
    shuffled.rebuild([...snapshots].reverse())
    expect(JSON.stringify(shuffled.list())).toBe(JSON.stringify(forward.list()))
    // The higher-revision assertion wins regardless of order.
    const repo = forward.get('repo.paios')
    expect(repo?.kind === 'repo' && repo.label).toBe('paios (renamed)')
    expect(repo?.provenance.sourceRevision).toBe(3)
  })

  it('supersedes a lower revision and reports it', () => {
    const catalog = new SharedEntityCatalog()
    expect(catalog.ingest(snapshot(repoEntity, { provenance: { sourceRevision: 5, observedAt: T2 } })).status)
      .toBe('applied')
    const outcome = catalog.ingest(snapshot(repoEntity, { provenance: { sourceRevision: 2 } }))
    expect(outcome.status).toBe('superseded')
    expect(catalog.get('repo.paios')?.provenance.sourceRevision).toBe(5)
  })

  it('fails closed on same-revision conflict, kind change, or provenance change', () => {
    const catalog = new SharedEntityCatalog()
    catalog.ingest(snapshot(repoEntity))
    // Same revision, different content.
    expect(() => catalog.ingest(snapshot(repoEntity, { entity: { label: 'different' } })))
      .toThrowError(new SharedEntityError('source-conflict'))
    // A stable entityId whose kind changes is corruption.
    expect(() => catalog.ingest(snapshot({ ...serviceEntity, entityId: 'repo.paios' }, { provenance: { sourceRevision: 9 } })))
      .toThrowError(new SharedEntityError('source-conflict'))
    // A stable entityId claimed by a different source node is corruption.
    expect(() => catalog.ingest(snapshot(repoEntity, { provenance: { sourceNodeId: NODE_B, sourceRevision: 9 } })))
      .toThrowError(new SharedEntityError('provenance-conflict'))
  })

  it('rebuild is atomic — an invalid or conflicting snapshot leaves the catalog untouched', () => {
    const catalog = new SharedEntityCatalog()
    catalog.ingest(snapshot(nodeEntity))
    expect(() => catalog.rebuild([snapshot(repoEntity), snapshot({ ...nodeEntity, kind: 'bogus' })]))
      .toThrowError(SharedEntityError)
    // The pre-existing node record survives the failed rebuild.
    expect(catalog.size).toBe(1)
    expect(catalog.has(NODE_A)).toBe(true)
    expect(catalog.has('repo.paios')).toBe(false)
  })

  it('enforces capacity', () => {
    const catalog = new SharedEntityCatalog()
    const inputs: unknown[] = []
    for (let i = 0; i <= SHARED_ENTITY_LIMITS.entities; i += 1) {
      inputs.push(snapshot({ ...nodeEntity, entityId: `node.${i}` }))
    }
    expect(() => catalog.rebuild(inputs)).toThrowError(new SharedEntityError('capacity-exceeded'))
  })
})

describe('M6.1 shared entity schema — relationships, freshness, lifecycle, queries', () => {
  it('exposes typed references and reports unresolved ones without failing', () => {
    expect(referencesOf(projectSharedEntity(snapshot(repoEntity)))).toEqual([
      { from: 'repo.paios', fromKind: 'repo', to: 'ws.coding', toKind: 'workspace' },
      { from: 'repo.paios', fromKind: 'repo', to: NODE_A, toKind: 'node' },
    ])
    const catalog = new SharedEntityCatalog()
    catalog.rebuild([snapshot(nodeEntity), snapshot(workspaceEntity), snapshot(repoEntity)])
    expect(catalog.unresolvedRefs()).toEqual([])
    // Drop the workspace: the repo's workspace ref (and the project's) now dangle,
    // but the records still project fine — integrity is reported, not enforced.
    const partial = new SharedEntityCatalog()
    partial.rebuild([snapshot(nodeEntity), snapshot(repoEntity)])
    expect(partial.get('repo.paios')).toBeDefined()
    expect(partial.unresolvedRefs()).toEqual([
      { from: 'repo.paios', fromKind: 'repo', to: 'ws.coding', toKind: 'workspace' },
    ])
  })

  it('classifies freshness fail-closed, treating a future observation as stale', () => {
    const record = projectSharedEntity(snapshot(repoEntity, { provenance: { observedAt: T1 } }))
    expect(freshnessOf(record, { now: T2, maxAgeMs: 60_000 })).toBe('fresh')
    expect(freshnessOf(record, { now: T2, maxAgeMs: 500 })).toBe('stale')
    expect(freshnessOf(record, { now: T0, maxAgeMs: 60_000 })).toBe('stale') // future-dated
    expect(() => freshnessOf(record, { now: 'nope', maxAgeMs: 1 })).toThrowError(new SharedEntityError('invalid-query'))
    expect(() => freshnessOf(record, { now: T2, maxAgeMs: -1 })).toThrowError(new SharedEntityError('invalid-query'))
  })

  it('retains a withdrawn tombstone that supersedes by revision but never resurrects', () => {
    const catalog = new SharedEntityCatalog()
    catalog.ingest(snapshot(repoEntity))
    catalog.ingest(snapshot(repoEntity, { lifecycle: 'withdrawn', provenance: { sourceRevision: 4, observedAt: T2 } }))
    expect(catalog.get('repo.paios')?.lifecycle).toBe('withdrawn')
    // A lower-revision published assertion does not resurrect the tombstone.
    expect(catalog.ingest(snapshot(repoEntity, { provenance: { sourceRevision: 2 } })).status).toBe('superseded')
    expect(catalog.get('repo.paios')?.lifecycle).toBe('withdrawn')
    // A withdrawn target no longer satisfies an inbound reference.
    catalog.ingest(snapshot(projectEntity))
    expect(catalog.unresolvedRefs()).toContainEqual(
      { from: 'proj.mvp', fromKind: 'project', to: 'repo.paios', toKind: 'repo' },
    )
  })

  it('supports bounded kind / source / lifecycle / freshness queries', () => {
    const catalog = new SharedEntityCatalog()
    catalog.rebuild([
      snapshot(nodeEntity),
      snapshot(workspaceEntity),
      snapshot(repoEntity, { provenance: { observedAt: T0 } }),
      snapshot({ ...serviceEntity }, { provenance: { sourceNodeId: NODE_B } }),
    ])
    expect(catalog.byKind('workspace').map(r => r.entityId)).toEqual(['ws.coding'])
    expect(catalog.query({ sourceNodeId: NODE_B }).map(r => r.entityId)).toEqual(['svc.gateway'])
    expect(catalog.query({ kind: 'repo', fresh: { now: T1, maxAgeMs: 60_000 } }).map(r => r.entityId))
      .toEqual(['repo.paios'])
    expect(catalog.query({ kind: 'repo', fresh: { now: '2026-08-21T13:00:00.000Z', maxAgeMs: 1_000 } }))
      .toEqual([])
    expect(catalog.query({ lifecycle: 'withdrawn' })).toEqual([])
  })
})

describe('M6.1 shared entity schema — no leak', () => {
  it('carries no host-derived structural field and drops any leak-shaped input', () => {
    const SECRET = 'sk-supersecret-0000'
    const URL = 'https://git.internal.example/paios.git'
    const PATH = '/home/gary/workspace/paios'
    const ADDR = '10.0.0.4:8443'
    const FINGERPRINT = 'ab:cd:ef:12:34:56'
    // A strict object rejects any extra field, so a leak-shaped snapshot fails closed.
    for (const injected of [
      { remoteUrl: URL },
      { path: PATH },
      { address: ADDR },
      { fingerprint: FINGERPRINT },
      { token: SECRET },
    ]) {
      expect(() => projectSharedEntity(snapshot({ ...repoEntity, ...injected }))).toThrowError(SharedEntityError)
    }
    // Nothing sensitive appears in any record, query result, or the frozen catalog.
    const catalog = new SharedEntityCatalog()
    catalog.rebuild(ALL_KINDS.map(entity => snapshot(entity)))
    const serialized = JSON.stringify(catalog.list())
    for (const sensitive of [SECRET, URL, PATH, ADDR, FINGERPRINT]) {
      expect(serialized).not.toContain(sensitive)
    }
    // The allowed field set is exactly enumerated per kind — no content/path/etc.
    const allowed: Record<string, readonly string[]> = {
      node: ['kind', 'entityId', 'role', 'label', 'schemaVersion', 'classification', 'lifecycle', 'provenance'],
      workspace: ['kind', 'entityId', 'nodeId', 'workspaceKind', 'label', 'schemaVersion', 'classification', 'lifecycle', 'provenance'],
      repo: ['kind', 'entityId', 'workspaceId', 'nodeId', 'vcs', 'label', 'schemaVersion', 'classification', 'lifecycle', 'provenance'],
      service: ['kind', 'entityId', 'nodeId', 'serviceKind', 'label', 'schemaVersion', 'classification', 'lifecycle', 'provenance'],
      project: ['kind', 'entityId', 'memberRepoIds', 'memberWorkspaceIds', 'label', 'schemaVersion', 'classification', 'lifecycle', 'provenance'],
      document: ['kind', 'entityId', 'collectionId', 'nodeId', 'workspaceId', 'title', 'contentDigest', 'sizeClass', 'schemaVersion', 'classification', 'lifecycle', 'provenance'],
    }
    for (const record of catalog.list() as SharedEntity[]) {
      expect(new Set(Object.keys(record))).toEqual(new Set(allowed[record.kind]))
      expect(new Set(Object.keys(record.provenance))).toEqual(
        new Set(['sourceNodeId', 'sourceRevision', 'observedAt']),
      )
    }
  })

  it('parses a fully-typed snapshot through the exported schema type', () => {
    const typed: EntitySourceSnapshot = projectSharedEntitySnapshot()
    expect(typed.entity.kind).toBe('document')
    expect(typed.provenance.sourceNodeId).toBe(NODE_A)
  })
})

// A helper that exercises the exported snapshot type explicitly.
function projectSharedEntitySnapshot(): EntitySourceSnapshot {
  return {
    schemaVersion: SHARED_ENTITIES_API_VERSION,
    entity: {
      kind: 'document',
      entityId: 'doc.readme',
      collectionId: 'col.docs',
      nodeId: NODE_A,
      workspaceId: 'ws.coding',
      title: 'README',
      contentDigest: '0123456789abcdef0123456789abcdef',
      sizeClass: 'small',
    },
    classification: 'shared',
    lifecycle: 'published',
    provenance: { sourceNodeId: NODE_A, sourceRevision: 1, observedAt: T0 },
  }
}
