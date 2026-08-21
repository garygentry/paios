import { describe, expect, it } from 'vitest'
import {
  SharedEntityCatalog,
  freshnessOf,
  projectSharedEntity,
} from '../packages/shared-entities/src/index.js'
import {
  KnowledgePublicationError,
  PUBLICATION_LIMITS,
  SIZE_CLASS_THRESHOLDS,
  publishCollection,
  sizeClassOf,
  type DocumentSnapshot,
} from '../packages/knowledge-publication/src/index.js'

// Deterministic, offline: no filesystem, content, hashing, database, network,
// socket, timer, or clock. Every digest/size is an explicit input; the node's fs
// layer would compute them (out of scope, like path resolution in M5.2).
const NODE_A = 'node.alpha'
const WS = 'ws.knowledge'
const COL = 'col.handbook'
const T0 = '2026-08-21T12:00:00.000Z'
const T2 = '2026-08-21T12:00:02.000Z'

function localDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    documentId: 'doc.intro',
    collectionId: COL,
    nodeId: NODE_A,
    workspaceId: WS,
    title: 'Intro',
    contentDigest: '0123456789abcdef0123456789abcdef',
    byteSize: 1_024,
    localPathId: 'path.local.intro',
    ...over,
  }
}

function selection(publish: string[], over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    collectionId: COL,
    publish,
    classification: 'shared',
    provenance: { sourceNodeId: NODE_A, sourceRevision: 1, observedAt: T0 },
    ...over,
  }
}

const INVENTORY = [
  localDoc({ documentId: 'doc.intro', title: 'Intro' }),
  localDoc({ documentId: 'doc.guide', title: 'Guide', contentDigest: 'aaaa1111bbbb2222cccc3333', byteSize: 200_000 }),
  localDoc({ documentId: 'doc.secret', title: 'Secret notes', localPathId: 'path.local.secret' }),
]

describe('M6.2 explicit publication — selection to shared records', () => {
  it('publishes only the selected documents and they round-trip through the catalog', () => {
    const result = publishCollection(INVENTORY, selection(['doc.intro', 'doc.guide']))
    expect(result.snapshots.map(s => s.entity.entityId)).toEqual(['doc.guide', 'doc.intro'])
    // doc.secret was withheld — it never crosses.
    expect(result.snapshots.some(s => s.entity.entityId === 'doc.secret')).toBe(false)

    const catalog = new SharedEntityCatalog()
    catalog.rebuild(result.snapshots)
    expect(catalog.byKind('document').map(r => r.entityId)).toEqual(['doc.guide', 'doc.intro'])
    // Single source of truth: the ingested record equals the M6.1 projection.
    for (const snapshot of result.snapshots) {
      expect(JSON.stringify(catalog.get(snapshot.entity.entityId)))
        .toBe(JSON.stringify(projectSharedEntity(snapshot)))
    }
  })

  it('records a rebuildable manifest of exactly what crossed', () => {
    const result = publishCollection(INVENTORY, selection(['doc.guide', 'doc.intro']))
    expect(result.manifest.documentIds).toEqual(['doc.guide', 'doc.intro'])
    expect(result.manifest.collectionId).toBe(COL)
    expect(result.manifest.classification).toBe('shared')
    expect(result.manifest.provenance).toEqual({ sourceNodeId: NODE_A, sourceRevision: 1, observedAt: T0 })
  })

  it('publishes nothing for an empty selection (default is unpublished, rule 5)', () => {
    const result = publishCollection(INVENTORY, selection([]))
    expect(result.snapshots).toEqual([])
    expect(result.manifest.documentIds).toEqual([])
  })
})

describe('M6.2 explicit publication — fail-closed policy gate', () => {
  it('fails closed on unknown, cross-collection, duplicated, or malformed input', () => {
    expect(() => publishCollection(INVENTORY, selection(['doc.missing'])))
      .toThrowError(new KnowledgePublicationError('unknown-document'))
    const foreign = [...INVENTORY, localDoc({ documentId: 'doc.other', collectionId: 'col.other' })]
    expect(() => publishCollection(foreign, selection(['doc.other'])))
      .toThrowError(new KnowledgePublicationError('collection-mismatch'))
    expect(() => publishCollection(INVENTORY, selection(['doc.intro', 'doc.intro'])))
      .toThrowError(new KnowledgePublicationError('invalid-selection'))
    expect(() => publishCollection('not-an-array', selection(['doc.intro'])))
      .toThrowError(new KnowledgePublicationError('invalid-source'))
    expect(() => publishCollection([localDoc({ byteSize: -1 })], selection(['doc.intro'])))
      .toThrowError(new KnowledgePublicationError('invalid-source'))
    expect(() => publishCollection([localDoc(), localDoc()], selection(['doc.intro'])))
      .toThrowError(new KnowledgePublicationError('invalid-source')) // duplicate inventory id
    expect(() => publishCollection(INVENTORY, selection(['doc.intro'], { classification: 'restricted' })))
      .toThrowError(new KnowledgePublicationError('invalid-selection'))
    expect(() => publishCollection(INVENTORY, selection(['bad ref'])))
      .toThrowError(new KnowledgePublicationError('invalid-selection'))
  })

  it('enforces capacity bounds', () => {
    const big = Array.from({ length: PUBLICATION_LIMITS.documents + 1 }, (_unused, i) =>
      localDoc({ documentId: `doc.${i}` }))
    expect(() => publishCollection(big, selection(['doc.0'])))
      .toThrowError(new KnowledgePublicationError('capacity-exceeded'))
    const overSelect = Array.from({ length: PUBLICATION_LIMITS.documents + 1 }, (_unused, i) => `doc.${i}`)
    expect(() => publishCollection(INVENTORY, selection(overSelect)))
      .toThrowError(new KnowledgePublicationError('invalid-selection'))
  })
})

describe('M6.2 explicit publication — provenance, freshness, redaction split', () => {
  it('stamps provenance and reconciles a higher revision in the catalog', () => {
    const catalog = new SharedEntityCatalog()
    catalog.rebuild(publishCollection(INVENTORY, selection(['doc.intro'])).snapshots)
    expect(catalog.get('doc.intro')?.provenance.sourceRevision).toBe(1)
    const republished = publishCollection(
      [localDoc({ title: 'Intro (revised)' })],
      selection(['doc.intro'], { provenance: { sourceNodeId: NODE_A, sourceRevision: 4, observedAt: T2 } }),
    )
    republished.snapshots.forEach(s => catalog.ingest(s))
    const record = catalog.get('doc.intro')
    expect(record?.provenance.sourceRevision).toBe(4)
    expect(record?.kind === 'document' && record.title).toBe('Intro (revised)')
    expect(freshnessOf(record!, { now: T2, maxAgeMs: 60_000 })).toBe('fresh')
    expect(freshnessOf(record!, { now: '2026-08-21T13:00:00.000Z', maxAgeMs: 1_000 })).toBe('stale')
  })

  it('emits only a coarse size class, never the exact byte size', () => {
    expect(sizeClassOf(SIZE_CLASS_THRESHOLDS.small)).toBe('small')
    expect(sizeClassOf(SIZE_CLASS_THRESHOLDS.small + 1)).toBe('medium')
    expect(sizeClassOf(SIZE_CLASS_THRESHOLDS.medium)).toBe('medium')
    expect(sizeClassOf(SIZE_CLASS_THRESHOLDS.medium + 1)).toBe('large')
    const result = publishCollection(
      [localDoc({ documentId: 'doc.big', byteSize: 5_000_000 })],
      selection(['doc.big']),
    )
    expect(result.snapshots[0]!.entity.sizeClass).toBe('large')
  })
})

describe('M6.2 explicit publication — deterministic and rebuildable', () => {
  it('is a pure function: identical inputs and shuffled inventory yield identical output', () => {
    const a = publishCollection(INVENTORY, selection(['doc.intro', 'doc.guide']))
    const b = publishCollection([...INVENTORY].reverse(), selection(['doc.guide', 'doc.intro']))
    expect(JSON.stringify(b)).toBe(JSON.stringify(a))
    // Canonical order by documentId regardless of selection/inventory order.
    expect(a.snapshots.map(s => s.entity.entityId)).toEqual(['doc.guide', 'doc.intro'])
  })
})

describe('M6.2 explicit publication — no leak', () => {
  it('carries no local size, path, or content in any snapshot, manifest, or catalog', () => {
    const LOCAL_PATH = 'path.local.secret'
    const HUGE = 987_654_321
    const inventory = [localDoc({ documentId: 'doc.secret', localPathId: LOCAL_PATH, byteSize: HUGE })]
    const result = publishCollection(inventory, selection(['doc.secret']))
    const catalog = new SharedEntityCatalog()
    catalog.rebuild(result.snapshots)
    const serialized = JSON.stringify({ result, catalog: catalog.list() })
    expect(serialized).not.toContain(LOCAL_PATH)
    expect(serialized).not.toContain(String(HUGE))
    // The published shell's key set is exactly the M6.1 document fields.
    for (const snapshot of result.snapshots as DocumentSnapshot[]) {
      expect(new Set(Object.keys(snapshot.entity))).toEqual(new Set([
        'kind', 'entityId', 'collectionId', 'nodeId', 'workspaceId', 'title', 'contentDigest', 'sizeClass',
      ]))
      expect(Object.keys(snapshot.entity)).not.toContain('byteSize')
      expect(Object.keys(snapshot.entity)).not.toContain('localPathId')
      expect(Object.isFrozen(snapshot)).toBe(true)
    }
  })
})
