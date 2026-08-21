import { describe, expect, it } from 'vitest'
import {
  SEARCH_LIMITS,
  SharedEntityCatalog,
  SharedEntityError,
  freshnessOf,
  searchSharedEntities,
  type SearchRequest,
} from '../packages/shared-entities/src/index.js'

// Deterministic, offline: no index engine, database, network, socket, timer, or
// clock. Every timestamp and window is an explicit input.
const NODE_A = 'node.alpha'
const OLD = '2026-08-20T12:00:00.000Z'
const T0 = '2026-08-21T12:00:00.000Z'
const NOW = '2026-08-21T12:00:30.000Z'
const LATER = '2026-08-22T12:00:00.000Z'

function snap(entity: Record<string, unknown>, over: Record<string, unknown> = {}): unknown {
  return {
    schemaVersion: 1,
    entity,
    classification: 'shared',
    lifecycle: over.lifecycle ?? 'published',
    provenance: {
      sourceNodeId: NODE_A,
      sourceRevision: (over.sourceRevision as number) ?? 1,
      observedAt: over.observedAt ?? T0,
    },
  }
}

function repo(entityId: string, label: string, observedAt?: string): unknown {
  return snap(
    { kind: 'repo', entityId, workspaceId: 'ws.coding', nodeId: NODE_A, vcs: 'git', label },
    observedAt ? { observedAt } : {},
  )
}

function doc(entityId: string, title: string, over: Record<string, unknown> = {}): unknown {
  return snap(
    {
      kind: 'document',
      entityId,
      collectionId: (over.collectionId as string) ?? 'col.docs',
      nodeId: NODE_A,
      workspaceId: 'ws.coding',
      title,
      contentDigest: '0123456789abcdef0123456789abcdef',
      sizeClass: 'small',
    },
    over,
  )
}

function catalogOf(...snapshots: unknown[]): SharedEntityCatalog {
  const catalog = new SharedEntityCatalog()
  catalog.rebuild(snapshots)
  return catalog
}

const SCOPE = { classifications: ['shared'] as const }
function request(over: Partial<SearchRequest> = {}): SearchRequest {
  return { scope: SCOPE, now: NOW, maxAgeMs: 60_000, ...over }
}

describe('M6.3 search — metadata/full-text match', () => {
  const catalog = catalogOf(
    repo('repo.paios', 'paios core'),
    repo('repo.web', 'paios web frontend'),
    doc('doc.readme', 'README guide'),
    doc('doc.api', 'API reference'),
  )

  it('matches a single case-insensitive term over label and title', () => {
    expect(searchSharedEntities(catalog, request({ text: 'PAIOS' })).hits.map(h => h.entity.entityId))
      .toEqual(['repo.paios', 'repo.web'])
    expect(searchSharedEntities(catalog, request({ text: 'guide' })).hits.map(h => h.entity.entityId))
      .toEqual(['doc.readme'])
  })

  it('requires every term (AND) and returns nothing on a non-match', () => {
    expect(searchSharedEntities(catalog, request({ text: 'paios web' })).hits.map(h => h.entity.entityId))
      .toEqual(['repo.web'])
    expect(searchSharedEntities(catalog, request({ text: 'nonexistent' })).hits).toEqual([])
  })

  it('narrows by kind and collection, deterministically ordered by entityId', () => {
    expect(searchSharedEntities(catalog, request({ kind: 'document' })).hits.map(h => h.entity.entityId))
      .toEqual(['doc.api', 'doc.readme'])
    expect(searchSharedEntities(catalog, request({ collectionId: 'col.docs' })).hits.map(h => h.entity.entityId))
      .toEqual(['doc.api', 'doc.readme'])
    // A collection filter never matches a non-document kind.
    expect(searchSharedEntities(catalog, request({ collectionId: 'col.docs', kind: 'repo' })).hits)
      .toEqual([])
  })

  it('is order-independent w.r.t. ingest order', () => {
    const reversed = catalogOf(
      doc('doc.api', 'API reference'),
      doc('doc.readme', 'README guide'),
      repo('repo.web', 'paios web frontend'),
      repo('repo.paios', 'paios core'),
    )
    expect(JSON.stringify(searchSharedEntities(reversed, request({ text: 'paios' }))))
      .toBe(JSON.stringify(searchSharedEntities(catalog, request({ text: 'paios' }))))
  })
})

describe('M6.3 search — authorization before retrieval (rule 5)', () => {
  const catalog = catalogOf(repo('repo.paios', 'paios core'))

  it('returns shared records to a cleared caller and nothing to an empty scope', () => {
    expect(searchSharedEntities(catalog, request()).hits.map(h => h.entity.entityId)).toEqual(['repo.paios'])
    // Default deny: an empty scope is authorized for nothing.
    expect(searchSharedEntities(catalog, request({ scope: { classifications: [] } })).hits).toEqual([])
  })
})

describe('M6.3 search — provenance, source revision, freshness (rule 8)', () => {
  it('carries provenance on every hit and labels stale without filtering it', () => {
    const catalog = catalogOf(
      repo('repo.fresh', 'fresh core', T0),
      repo('repo.stale', 'stale core', OLD),
    )
    const hits = searchSharedEntities(catalog, request({ text: 'core', maxAgeMs: 60_000 })).hits
    const byId = Object.fromEntries(hits.map(h => [h.entity.entityId, h]))
    expect(byId['repo.fresh']!.freshness).toBe('fresh')
    expect(byId['repo.stale']!.freshness).toBe('stale') // returned, not filtered
    expect(byId['repo.fresh']!.entity.provenance.sourceNodeId).toBe(NODE_A)
    expect(typeof byId['repo.fresh']!.entity.provenance.sourceRevision).toBe('number')
    // A future-dated observation is stale.
    const future = catalogOf(repo('repo.future', 'future core', LATER))
    expect(searchSharedEntities(future, request({ text: 'core' })).hits[0]!.freshness).toBe('stale')
    // Agreement with freshnessOf.
    expect(freshnessOf(byId['repo.stale']!.entity, { now: NOW, maxAgeMs: 60_000 })).toBe('stale')
  })
})

describe('M6.3 search — tombstone exclusion and bounds', () => {
  it('never surfaces a withdrawn record even when it matches and is in scope', () => {
    const catalog = catalogOf(
      doc('doc.live', 'shared notes'),
      doc('doc.dead', 'shared notes', { lifecycle: 'withdrawn' }),
    )
    expect(searchSharedEntities(catalog, request({ text: 'notes' })).hits.map(h => h.entity.entityId))
      .toEqual(['doc.live'])
  })

  it('bounds the result set and reports truncation (no silent cap)', () => {
    const many = Array.from({ length: 5 }, (_u, i) => repo(`repo.${i}`, 'paios lib'))
    const catalog = catalogOf(...many)
    const result = searchSharedEntities(catalog, request({ text: 'paios', limit: 2 }))
    expect(result.hits).toHaveLength(2)
    expect(result.truncated).toBe(true)
    expect(searchSharedEntities(catalog, request({ text: 'paios', limit: 5 })).truncated).toBe(false)
  })

  it('fails closed on a malformed request', () => {
    const catalog = catalogOf(repo('repo.paios', 'paios core'))
    const bad: Array<Partial<SearchRequest>> = [
      { now: 'not-a-date' },
      { maxAgeMs: -1 },
      { limit: SEARCH_LIMITS.maxLimit + 1 },
      { text: 'x'.repeat(SEARCH_LIMITS.textCharacters + 1) },
      { text: Array.from({ length: SEARCH_LIMITS.maxTerms + 1 }, (_u, i) => `t${i}`).join(' ') },
    ]
    for (const over of bad) {
      expect(() => searchSharedEntities(catalog, request(over))).toThrowError(SharedEntityError)
    }
    // A malformed clock fails closed even when nothing matches.
    expect(() => searchSharedEntities(catalog, request({ text: 'nomatch', now: 'bad' })))
      .toThrowError(new SharedEntityError('invalid-query'))
    // A non-array scope is invalid.
    expect(() => searchSharedEntities(catalog, { ...request(), scope: {} as never }))
      .toThrowError(new SharedEntityError('invalid-query'))
  })
})

describe('M6.3 search — no leak, no grant', () => {
  it('a hit carries only the redacted shell + a freshness enum', () => {
    const SECRET = 'sk-supersecret-0000'
    const catalog = catalogOf(doc('doc.readme', 'README guide'))
    const result = searchSharedEntities(catalog, request({ text: 'guide' }))
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(SECRET)
    expect(serialized).not.toContain('grant')
    expect(serialized).not.toContain('token')
    const hit = result.hits[0]!
    expect(new Set(Object.keys(hit))).toEqual(new Set(['entity', 'freshness']))
    expect(new Set(Object.keys(hit.entity))).toEqual(new Set([
      'kind', 'entityId', 'collectionId', 'nodeId', 'workspaceId', 'title', 'contentDigest', 'sizeClass',
      'schemaVersion', 'classification', 'lifecycle', 'provenance',
    ]))
    expect(Object.isFrozen(hit)).toBe(true)
    expect(Object.isFrozen(result)).toBe(true)
  })
})
