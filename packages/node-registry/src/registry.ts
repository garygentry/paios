import {
  NODE_REGISTRY_LIMITS,
  RegistryError,
  projectRegistryRecord,
  reachabilityOf,
  type NodeRegistryRecord,
} from './record.js'

export type IngestStatus = 'applied' | 'superseded'

export interface IngestOutcome {
  readonly nodeId: string
  readonly revision: number
  readonly status: IngestStatus
}

export interface RebuildOutcome {
  readonly nodes: number
  readonly applied: number
}

export interface RegistryQuery {
  readonly now: string
  readonly maxAgeMs: number
  readonly capability?: { readonly id: string; readonly minVersion?: number }
  readonly health?: 'alive' | 'degraded' | 'stopping'
  readonly include?: 'reachable' | 'all'
}

function canonical(record: NodeRegistryRecord): string {
  return JSON.stringify(record)
}

function matchesCapability(
  record: NodeRegistryRecord,
  capability: { id: string; minVersion?: number },
): boolean {
  const minVersion = capability.minVersion ?? 1
  return record.capabilities.some(value => value.id === capability.id && value.version >= minVersion)
}

/**
 * A bounded, queryable directory of node-owned projections. It is a cache, not
 * an authority: every record is exactly `projectRegistryRecord(snapshot)`, and
 * the whole directory is rebuildable from node snapshots after total loss.
 */
export class NodeRegistry {
  private readonly records = new Map<string, NodeRegistryRecord>()

  get size(): number {
    return this.records.size
  }

  has(nodeId: string): boolean {
    return this.records.has(nodeId)
  }

  getNode(nodeId: string): NodeRegistryRecord | undefined {
    return this.records.get(nodeId)
  }

  /** All records, sorted by `nodeId`, frozen, with no time-derived field. */
  list(): readonly NodeRegistryRecord[] {
    return Object.freeze(
      [...this.records.values()].sort((left, right) => left.nodeId.localeCompare(right.nodeId)),
    )
  }

  /** Reconcile one node-owned snapshot by monotonic revision. */
  ingest(input: unknown): IngestOutcome {
    const record = projectRegistryRecord(input)
    const status = this.reconcile(this.records, record)
    return { nodeId: record.nodeId, revision: record.source.revision, status }
  }

  /**
   * Reconstruct the whole directory from a set of node-owned snapshots after
   * total loss. Order-independent (keeps the max revision per node) and atomic
   * (the current directory is left untouched if any snapshot is invalid).
   */
  rebuild(inputs: Iterable<unknown>): RebuildOutcome {
    const next = new Map<string, NodeRegistryRecord>()
    let applied = 0
    for (const input of inputs) {
      const record = projectRegistryRecord(input)
      if (this.reconcile(next, record) === 'applied') applied += 1
    }
    this.records.clear()
    for (const [nodeId, record] of next) this.records.set(nodeId, record)
    return { nodes: next.size, applied }
  }

  query(query: RegistryQuery): readonly NodeRegistryRecord[] {
    const include = query.include ?? 'reachable'
    const results = this.list().filter(record => {
      if (include === 'reachable'
        && reachabilityOf(record, { now: query.now, maxAgeMs: query.maxAgeMs }) !== 'reachable') {
        return false
      }
      if (query.capability && !matchesCapability(record, query.capability)) return false
      if (query.health && record.health !== query.health) return false
      return true
    })
    return Object.freeze(results)
  }

  private reconcile(
    into: Map<string, NodeRegistryRecord>,
    incoming: NodeRegistryRecord,
  ): IngestStatus {
    const existing = into.get(incoming.nodeId)
    if (!existing) {
      if (into.size >= NODE_REGISTRY_LIMITS.nodes) throw new RegistryError('capacity-exceeded')
      into.set(incoming.nodeId, incoming)
      return 'applied'
    }
    if (incoming.source.revision > existing.source.revision) {
      into.set(incoming.nodeId, incoming)
      return 'applied'
    }
    if (incoming.source.revision < existing.source.revision) return 'superseded'
    if (canonical(incoming) !== canonical(existing)) throw new RegistryError('source-conflict')
    return 'superseded'
  }
}
