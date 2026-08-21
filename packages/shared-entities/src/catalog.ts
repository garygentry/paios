import {
  SHARED_ENTITY_LIMITS,
  SharedEntityError,
  freshnessOf,
  projectSharedEntity,
  referencesOf,
  type EntityRef,
  type SharedEntity,
  type SharedEntityKind,
} from './entity.js'

export type IngestStatus = 'applied' | 'superseded'

export interface IngestOutcome {
  readonly entityId: string
  readonly kind: SharedEntityKind
  readonly sourceRevision: number
  readonly status: IngestStatus
}

export interface RebuildOutcome {
  readonly entities: number
  readonly applied: number
}

export interface CatalogQuery {
  readonly kind?: SharedEntityKind
  readonly sourceNodeId?: string
  readonly lifecycle?: 'published' | 'withdrawn'
  readonly fresh?: { readonly now: string; readonly maxAgeMs: number }
}

function canonical(entity: SharedEntity): string {
  return JSON.stringify(entity)
}

/**
 * A bounded, queryable catalog of node-owned shared-entity projections. It is a
 * cache, not an authority: every record is exactly `projectSharedEntity(snapshot)`,
 * and the whole catalog is rebuildable from node snapshots after total loss
 * (rule 8). A `withdrawn` record is retained as a tombstone — deletion propagates
 * by revision, not cache expiry (M6.6 consumes it; `knowledge.md`).
 */
export class SharedEntityCatalog {
  private readonly records = new Map<string, SharedEntity>()

  get size(): number {
    return this.records.size
  }

  has(entityId: string): boolean {
    return this.records.has(entityId)
  }

  get(entityId: string): SharedEntity | undefined {
    return this.records.get(entityId)
  }

  /** All records, sorted by `entityId`, frozen, with no time-derived field. */
  list(): readonly SharedEntity[] {
    return Object.freeze(
      [...this.records.values()].sort((left, right) => left.entityId.localeCompare(right.entityId)),
    )
  }

  byKind(kind: SharedEntityKind): readonly SharedEntity[] {
    return Object.freeze(this.list().filter(record => record.kind === kind))
  }

  /** Reconcile one node-owned snapshot by monotonic source revision. */
  ingest(input: unknown): IngestOutcome {
    const record = projectSharedEntity(input)
    const status = this.reconcile(this.records, record)
    return {
      entityId: record.entityId,
      kind: record.kind,
      sourceRevision: record.provenance.sourceRevision,
      status,
    }
  }

  /**
   * Reconstruct the whole catalog from a set of node-owned snapshots after total
   * loss. Order-independent (keeps the max source revision per entity) and atomic
   * (the current catalog is left untouched if any snapshot is invalid or conflicts).
   */
  rebuild(inputs: Iterable<unknown>): RebuildOutcome {
    const next = new Map<string, SharedEntity>()
    let applied = 0
    for (const input of inputs) {
      const record = projectSharedEntity(input)
      if (this.reconcile(next, record) === 'applied') applied += 1
    }
    this.records.clear()
    for (const [entityId, record] of next) this.records.set(entityId, record)
    return { entities: next.size, applied }
  }

  query(query: CatalogQuery): readonly SharedEntity[] {
    const results = this.list().filter(record => {
      if (query.kind && record.kind !== query.kind) return false
      if (query.sourceNodeId && record.provenance.sourceNodeId !== query.sourceNodeId) return false
      if (query.lifecycle && record.lifecycle !== query.lifecycle) return false
      if (query.fresh && freshnessOf(record, query.fresh) !== 'fresh') return false
      return true
    })
    return Object.freeze(results)
  }

  /**
   * Report references that resolve to no entity of the expected kind. Referential
   * integrity is reported, never enforced: a source node may publish a repo before
   * its workspace is observed, and freshness/order is the projection's concern.
   * `withdrawn` targets count as unresolved (a tombstone no longer satisfies a ref).
   */
  unresolvedRefs(): readonly EntityRef[] {
    const present = new Map<string, SharedEntityKind>()
    for (const record of this.records.values()) {
      if (record.lifecycle === 'published') present.set(record.entityId, record.kind)
    }
    const dangling: EntityRef[] = []
    for (const record of this.list()) {
      if (record.lifecycle !== 'published') continue
      for (const ref of referencesOf(record)) {
        if (present.get(ref.to) !== ref.toKind) dangling.push(ref)
      }
    }
    return Object.freeze(dangling)
  }

  private reconcile(
    into: Map<string, SharedEntity>,
    incoming: SharedEntity,
  ): IngestStatus {
    const existing = into.get(incoming.entityId)
    if (!existing) {
      if (into.size >= SHARED_ENTITY_LIMITS.entities) throw new SharedEntityError('capacity-exceeded')
      into.set(incoming.entityId, incoming)
      return 'applied'
    }
    // An entity's kind and asserting node are stable identity: a change to either
    // for a stable `entityId` is corruption, not an update — fail closed.
    if (incoming.kind !== existing.kind) throw new SharedEntityError('source-conflict')
    if (incoming.provenance.sourceNodeId !== existing.provenance.sourceNodeId) {
      throw new SharedEntityError('provenance-conflict')
    }
    if (incoming.provenance.sourceRevision > existing.provenance.sourceRevision) {
      into.set(incoming.entityId, incoming)
      return 'applied'
    }
    if (incoming.provenance.sourceRevision < existing.provenance.sourceRevision) return 'superseded'
    if (canonical(incoming) !== canonical(existing)) throw new SharedEntityError('source-conflict')
    return 'superseded'
  }
}
