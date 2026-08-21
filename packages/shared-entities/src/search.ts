// Bounded metadata/full-text search over the shared catalog, with authorization
// and source revision.
//
// Search is the read/discovery side of the shared plane. It filters candidates by
// the caller's authorization scope BEFORE returning them (rule 5, knowledge.md:
// "Search results are filtered by caller identity before retrieval"), matches a
// deterministic term-containment query over bounded metadata (no index engine —
// rule 9), attaches a freshness verdict + provenance to every hit (rule 8), and
// excludes `withdrawn` tombstones. A hit is the already-redacted M6.1 shell plus a
// freshness enum — never content, and never a grant to the source (rules 4, 5).

import { SharedEntityCatalog } from './catalog.js'
import {
  SharedEntityError,
  freshnessOf,
  isFreshnessWindow,
  type EntityClassification,
  type EntityFreshness,
  type SharedEntity,
  type SharedEntityKind,
} from './entity.js'

export const SEARCH_LIMITS = Object.freeze({
  defaultLimit: 50,
  maxLimit: 256,
  textCharacters: 200,
  maxTerms: 16,
})

// The caller's authorization: the classifications it is cleared to see. A record
// is a candidate only if its classification is in this set; an EMPTY scope returns
// nothing (default deny). M6.5 widens this into richer classifications, a
// per-destination scope, and an audit trail.
export interface CallerScope {
  readonly classifications: readonly EntityClassification[]
}

export interface SearchRequest {
  readonly scope: CallerScope
  readonly now: string
  readonly maxAgeMs: number
  readonly text?: string
  readonly kind?: SharedEntityKind
  readonly collectionId?: string
  readonly limit?: number
}

export interface SearchHit {
  readonly entity: SharedEntity
  readonly freshness: EntityFreshness
}

export interface SearchResult {
  readonly hits: readonly SearchHit[]
  readonly truncated: boolean
}

function searchableText(entity: SharedEntity): string {
  // `document` carries a `title`; every other kind carries a `label`. Both are
  // bounded, single-line, redaction-safe metadata.
  return entity.kind === 'document' ? entity.title : entity.label
}

function terms(text: string): readonly string[] {
  return text.split(/\s+/u).filter(term => term.length > 0).map(term => term.toLowerCase())
}

/**
 * Search the shared catalog. Pure and deterministic: authorize by caller scope,
 * drop `withdrawn` tombstones, match every query term (AND, case-insensitive
 * substring) over the record's metadata, attach a freshness verdict, order by
 * `entityId`, and bound to `limit` (reporting `truncated` — never a silent cap).
 * Fail-closed `invalid-query` on a malformed request.
 */
export function searchSharedEntities(
  catalog: SharedEntityCatalog,
  request: SearchRequest,
): SearchResult {
  if (!request || typeof request !== 'object') throw new SharedEntityError('invalid-query')
  if (!Array.isArray(request.scope?.classifications)) throw new SharedEntityError('invalid-query')

  const limit = request.limit ?? SEARCH_LIMITS.defaultLimit
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > SEARCH_LIMITS.maxLimit) {
    throw new SharedEntityError('invalid-query')
  }
  if (request.text !== undefined) {
    if (typeof request.text !== 'string' || request.text.length > SEARCH_LIMITS.textCharacters) {
      throw new SharedEntityError('invalid-query')
    }
  }
  const queryTerms = request.text ? terms(request.text) : []
  if (queryTerms.length > SEARCH_LIMITS.maxTerms) throw new SharedEntityError('invalid-query')

  // Validate the freshness window up front so a malformed clock/window fails
  // closed even when nothing matches (freshnessOf is only reached for hits).
  if (!isFreshnessWindow(request.now, request.maxAgeMs)) throw new SharedEntityError('invalid-query')

  const cleared = new Set<EntityClassification>(request.scope.classifications)
  const authorized: SharedEntity[] = []
  for (const entity of catalog.list()) {
    if (entity.lifecycle !== 'published') continue // never surface a tombstone
    if (!cleared.has(entity.classification)) continue // filter before retrieval
    if (request.kind && entity.kind !== request.kind) continue
    if (request.collectionId) {
      if (entity.kind !== 'document' || entity.collectionId !== request.collectionId) continue
    }
    const haystack = searchableText(entity).toLowerCase()
    if (!queryTerms.every(term => haystack.includes(term))) continue
    authorized.push(entity)
  }

  // `catalog.list()` is already ordered by `entityId`, so `authorized` is too.
  const selected = authorized.slice(0, limit)
  const hits = selected.map(entity => Object.freeze({
    entity,
    freshness: freshnessOf(entity, { now: request.now, maxAgeMs: request.maxAgeMs }),
  }))
  return Object.freeze({
    hits: Object.freeze(hits),
    truncated: authorized.length > selected.length,
  })
}
