import {
  SESSION_DIRECTORY_LIMITS,
  SessionDirectoryError,
  projectSessionEntry,
  routabilityOf,
  type NodeResolver,
  type SessionDirectoryEntry,
} from './record.js'

export type IngestStatus = 'applied' | 'superseded'

export interface IngestOutcome {
  readonly sessionId: string
  readonly revision: number
  readonly status: IngestStatus
}

export interface RebuildOutcome {
  readonly sessions: number
  readonly applied: number
}

export interface SessionDirectoryQuery {
  readonly now: string
  readonly maxAgeMs: number
  readonly node?: string
  readonly workspace?: string
  readonly kind?: 'coding' | 'knowledge' | 'operations' | 'general'
  readonly lifecycle?: 'open' | 'archived'
  readonly include?: 'routable' | 'all'
}

export interface SessionDirectoryOptions {
  readonly nodes?: NodeResolver
}

function canonical(entry: SessionDirectoryEntry): string {
  return JSON.stringify(entry)
}

/**
 * A bounded, queryable map from session IDs to their authoritative nodes. It is
 * a cache, not an authority: every entry is exactly `projectSessionEntry(
 * snapshot)`, the whole directory is rebuildable from node snapshots after total
 * loss, and it never holds a session's event log. An optional `NodeResolver`
 * reconciles each entry against the node registry without copying node records.
 */
export class SessionDirectory {
  private readonly entries = new Map<string, SessionDirectoryEntry>()
  private readonly nodes?: NodeResolver

  constructor(options: SessionDirectoryOptions = {}) {
    this.nodes = options.nodes
  }

  get size(): number {
    return this.entries.size
  }

  has(sessionId: string): boolean {
    return this.entries.has(sessionId)
  }

  getSession(sessionId: string): SessionDirectoryEntry | undefined {
    return this.entries.get(sessionId)
  }

  /** All entries, sorted by `sessionId`, frozen, with no time-derived field. */
  list(): readonly SessionDirectoryEntry[] {
    return Object.freeze(
      [...this.entries.values()].sort((left, right) => left.sessionId.localeCompare(right.sessionId)),
    )
  }

  /** Reconcile one node-owned session snapshot by monotonic revision. */
  ingest(input: unknown): IngestOutcome {
    const entry = projectSessionEntry(input)
    const status = this.reconcile(this.entries, entry)
    return { sessionId: entry.sessionId, revision: entry.source.revision, status }
  }

  /**
   * Reconstruct the whole directory from node-owned snapshots after total loss.
   * Order-independent (keeps the max revision per session) and atomic (the
   * current directory is left untouched if any snapshot is invalid, conflicts,
   * exceeds capacity, or maps to an unregistered node).
   */
  rebuild(inputs: Iterable<unknown>): RebuildOutcome {
    const next = new Map<string, SessionDirectoryEntry>()
    let applied = 0
    for (const input of inputs) {
      const entry = projectSessionEntry(input)
      if (this.reconcile(next, entry) === 'applied') applied += 1
    }
    this.entries.clear()
    for (const [sessionId, entry] of next) this.entries.set(sessionId, entry)
    return { sessions: next.size, applied }
  }

  query(query: SessionDirectoryQuery): readonly SessionDirectoryEntry[] {
    const include = query.include ?? 'routable'
    const results = this.list().filter(entry => {
      if (include === 'routable'
        && routabilityOf(entry, { now: query.now, maxAgeMs: query.maxAgeMs }) !== 'routable') {
        return false
      }
      if (query.node && entry.nodeId !== query.node) return false
      if (query.workspace && entry.workspaceId !== query.workspace) return false
      if (query.kind && entry.kind !== query.kind) return false
      if (query.lifecycle && entry.lifecycle !== query.lifecycle) return false
      return true
    })
    return Object.freeze(results)
  }

  private reconcile(
    into: Map<string, SessionDirectoryEntry>,
    incoming: SessionDirectoryEntry,
  ): IngestStatus {
    if (this.nodes && !this.nodes.has(incoming.nodeId)) {
      throw new SessionDirectoryError('unknown-node')
    }
    const existing = into.get(incoming.sessionId)
    if (!existing) {
      if (into.size >= SESSION_DIRECTORY_LIMITS.sessions) {
        throw new SessionDirectoryError('capacity-exceeded')
      }
      into.set(incoming.sessionId, incoming)
      return 'applied'
    }
    if (incoming.source.revision > existing.source.revision) {
      into.set(incoming.sessionId, incoming)
      return 'applied'
    }
    if (incoming.source.revision < existing.source.revision) return 'superseded'
    if (canonical(incoming) !== canonical(existing)) throw new SessionDirectoryError('source-conflict')
    return 'superseded'
  }
}
