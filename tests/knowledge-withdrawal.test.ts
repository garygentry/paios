import { describe, expect, it } from 'vitest'
import { SharedEntityCatalog, searchSharedEntities } from '../packages/shared-entities/src/index.js'
import {
  KnowledgePublicationError,
  publishCollection,
  withdrawCollection,
  type DocumentSnapshot,
} from '../packages/knowledge-publication/src/index.js'
import {
  authorizeDelegation,
  type DestinationPolicy,
  type EntityRef,
} from '../packages/delegation-authorization/src/index.js'

// Deterministic, offline: no filesystem, content, hashing, database, network,
// socket, timer, or clock. Withdrawal is derived from the node's kept published
// snapshots + an explicit withdraw selection; every revision/timestamp is an input.
const NODE_A = 'node.alpha'
const PEER = 'node.beta'
const WS = 'ws.knowledge'
const COL = 'col.handbook'
const T0 = '2026-08-21T12:00:00.000Z'
const T5 = '2026-08-21T12:00:05.000Z'

function localDoc(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    documentId: 'doc.intro',
    collectionId: COL,
    nodeId: NODE_A,
    workspaceId: WS,
    title: 'Rollback handbook intro',
    contentDigest: '0123456789abcdef0123456789abcdef',
    byteSize: 1_024,
    localPathId: 'path.local.intro',
    ...over,
  }
}

// Publish two docs at revision 3, returning the node's kept published snapshots.
function publishedAtRev3(): readonly DocumentSnapshot[] {
  const inventory = [localDoc(), localDoc({ documentId: 'doc.deep', title: 'Deep dive', localPathId: 'path.local.deep' })]
  const result = publishCollection(inventory, {
    collectionId: COL,
    publish: ['doc.intro', 'doc.deep'],
    classification: 'shared',
    provenance: { sourceNodeId: NODE_A, sourceRevision: 3, observedAt: T0 },
  })
  return result.snapshots
}

function withdrawSelection(withdraw: string[], over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    collectionId: COL,
    withdraw,
    classification: 'shared',
    provenance: { sourceNodeId: NODE_A, sourceRevision: 5, observedAt: T5 },
    ...over,
  }
}

describe('M6.6 withdrawal — explicit tombstone emission', () => {
  it('emits a withdrawn tombstone reusing the shell at a higher revision', () => {
    const result = withdrawCollection(publishedAtRev3(), withdrawSelection(['doc.intro']))
    expect(result.manifest.documentIds).toEqual(['doc.intro'])
    expect(result.snapshots).toHaveLength(1) // an unselected document is not withdrawn
    const tombstone = result.snapshots[0]!
    expect(tombstone.lifecycle).toBe('withdrawn')
    expect(tombstone.provenance.sourceRevision).toBe(5)
    // The shell is reused verbatim — only lifecycle + revision changed.
    expect(tombstone.entity).toEqual({
      kind: 'document', entityId: 'doc.intro', collectionId: COL, nodeId: NODE_A,
      workspaceId: WS, title: 'Rollback handbook intro',
      contentDigest: '0123456789abcdef0123456789abcdef', sizeClass: 'small',
    })
    expect(Object.isFrozen(tombstone)).toBe(true)
  })

  it('is pure and deterministic (order-independent, byte-identical)', () => {
    const forward = withdrawCollection(publishedAtRev3(), withdrawSelection(['doc.intro', 'doc.deep']))
    const reversed = withdrawCollection([...publishedAtRev3()].reverse(), withdrawSelection(['doc.deep', 'doc.intro']))
    expect(JSON.stringify(reversed)).toBe(JSON.stringify(forward))
    expect(forward.manifest.documentIds).toEqual(['doc.deep', 'doc.intro']) // canonical order
  })

  it('fails closed on a bad selection or a non-superseding revision', () => {
    const published = publishedAtRev3()
    expect(() => withdrawCollection(published, withdrawSelection(['doc.absent'])))
      .toThrowError(new KnowledgePublicationError('unknown-document'))
    expect(() => withdrawCollection(published, withdrawSelection(['doc.intro'], { collectionId: 'col.other' })))
      .toThrowError(new KnowledgePublicationError('collection-mismatch'))
    expect(() => withdrawCollection(published, withdrawSelection(['doc.intro', 'doc.intro'])))
      .toThrowError(new KnowledgePublicationError('invalid-selection'))
    // A withdraw revision equal to / below the publish revision would not supersede.
    expect(() => withdrawCollection(published, withdrawSelection(['doc.intro'], {
      provenance: { sourceNodeId: NODE_A, sourceRevision: 3, observedAt: T5 },
    }))).toThrowError(new KnowledgePublicationError('stale-withdrawal'))
    // An already-withdrawn input snapshot is not a published record to withdraw.
    const tombstone = withdrawCollection(published, withdrawSelection(['doc.intro'])).snapshots
    expect(() => withdrawCollection(tombstone, withdrawSelection(['doc.intro'], {
      provenance: { sourceNodeId: NODE_A, sourceRevision: 9, observedAt: T5 },
    }))).toThrowError(new KnowledgePublicationError('invalid-source'))
  })
})

describe('M6.6 withdrawal — revision-ordered propagation through the catalog', () => {
  it('supersedes the published record by revision, order-independently, no resurrection', () => {
    const published = publishedAtRev3()
    const [tombstone] = withdrawCollection(published, withdrawSelection(['doc.intro'])).snapshots
    const introPublished = published.find(s => s.entity.entityId === 'doc.intro')!

    // Publish then withdraw: the record becomes the tombstone.
    const catalog = new SharedEntityCatalog()
    catalog.ingest(introPublished)
    expect(catalog.get('doc.intro')!.lifecycle).toBe('published')
    expect(catalog.ingest(tombstone!).status).toBe('applied')
    expect(catalog.get('doc.intro')!.lifecycle).toBe('withdrawn')

    // Withdraw first, then the older publish arrives late: it is superseded.
    const reordered = new SharedEntityCatalog()
    reordered.ingest(tombstone!)
    expect(reordered.ingest(introPublished).status).toBe('superseded')
    expect(reordered.get('doc.intro')!.lifecycle).toBe('withdrawn')

    // A stale re-publish at a LOWER revision than the withdrawal never resurrects it.
    const stalePublish = { ...introPublished, provenance: { ...introPublished.provenance, sourceRevision: 4 } }
    expect(catalog.ingest(stalePublish).status).toBe('superseded')
    expect(catalog.get('doc.intro')!.lifecycle).toBe('withdrawn')

    // Rebuild over the shuffled set is byte-identical with the tombstone present.
    const rebuilt = new SharedEntityCatalog()
    rebuilt.rebuild([stalePublish, tombstone!, introPublished])
    expect(JSON.stringify(rebuilt.list())).toBe(JSON.stringify(catalog.list()))
  })
})

describe('M6.6 withdrawal — consumers converge on withdrawn', () => {
  function catalogWithWithdrawnIntro(): SharedEntityCatalog {
    const published = publishedAtRev3()
    const [tombstone] = withdrawCollection(published, withdrawSelection(['doc.intro'])).snapshots
    const catalog = new SharedEntityCatalog()
    for (const snapshot of published) catalog.ingest(snapshot)
    catalog.ingest(tombstone!)
    return catalog
  }

  it('M6.3 search drops the withdrawn tombstone but keeps the sibling', () => {
    const catalog = catalogWithWithdrawnIntro()
    const result = searchSharedEntities(catalog, {
      scope: { classifications: ['shared'] }, now: T5, maxAgeMs: 60_000, collectionId: COL,
    })
    const ids = result.hits.map(h => h.entity.entityId)
    expect(ids).toContain('doc.deep')
    expect(ids).not.toContain('doc.intro') // the tombstone is never a hit
  })

  it('M6.5 authorization denies entity-unavailable for a withdrawn entity', () => {
    const catalog = catalogWithWithdrawnIntro()
    // A destination policy backed by the catalog: a withdrawn entity is not shareable.
    const policy: DestinationPolicy = {
      nodeId: NODE_A,
      recognizesPeer: () => true,
      sharingCeiling: (_peer, ref: EntityRef) =>
        catalog.get(ref.entityId)?.lifecycle === 'withdrawn' ? undefined : 'observe',
      isSharingEnabled: () => true,
    }
    const rawRequest = (entityId: string): unknown => ({
      coordinationVersion: 1,
      requestId: `req.${entityId}`,
      target: { nodeId: NODE_A, workspaceId: WS },
      entityRef: { entityId, kind: 'document' },
      tier: 'observe',
      question: 'What does the handbook say?',
      issuedAt: T0,
    })
    expect(authorizeDelegation(rawRequest('doc.intro'), PEER, policy, T5).code).toBe('entity-unavailable')
    expect(authorizeDelegation(rawRequest('doc.deep'), PEER, policy, T5).decision).toBe('allow')
  })

  it('leaks nothing — the tombstone carries only the shared shell + provenance', () => {
    const SECRET = 'sk-supersecret-0000'
    const published = publishCollection([localDoc({ localPathId: `path.${SECRET}` })], {
      collectionId: COL, publish: ['doc.intro'], classification: 'shared',
      provenance: { sourceNodeId: NODE_A, sourceRevision: 3, observedAt: T0 },
    }).snapshots
    const result = withdrawCollection(published, withdrawSelection(['doc.intro']))
    const serialized = JSON.stringify(result)
    for (const sensitive of [SECRET, 'byteSize', 'localPathId', 'path.']) {
      expect(serialized).not.toContain(sensitive)
    }
  })
})
