import { protocolEventSchema, type ProtocolEvent } from '@paios/protocol'
import {
  PROJECTION_STORE_LIMITS,
  PROJECTION_STORE_VERSION,
  ProjectionStoreError,
  activityFreshnessOf,
  activitySummarySchema,
  foldActivitySummary,
  type ActivitySummary,
  type NodeResolver,
} from './record.js'
import { foldOpenApprovals, type OpenApprovalsProjection } from './approvals.js'
import { foldNotifications, type NotificationsProjection } from './notifications.js'

export type IngestStatus = 'applied' | 'duplicate'

export interface IngestOutcome {
  readonly sessionId: string
  readonly sourceSeq: number
  readonly status: IngestStatus
}

export interface RebuildOutcome {
  readonly summaries: number
  readonly applied: number
}

export interface ProjectionIngestInput {
  readonly storeVersion: 1
  readonly nodeId: string
  readonly sessionId: string
  readonly events: readonly unknown[]
}

export interface ProjectionStoreQuery {
  readonly now: string
  readonly maxAgeMs: number
  readonly node?: string
  readonly lifecycle?: 'open' | 'archived'
  readonly activation?: 'cold' | 'live'
  readonly activity?: 'idle' | 'running'
  readonly include?: 'fresh' | 'all'
}

export interface ProjectionStoreOptions {
  readonly nodes?: NodeResolver
}

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/

function canonical(summary: ActivitySummary): string {
  return JSON.stringify(summary)
}

/**
 * A bounded, queryable cache of activity/session summaries. It is a projection,
 * not an authority: every summary is exactly the pure fold of node-owned
 * projected events, the whole store rebuilds byte-identically from node-owned
 * summaries after total loss, and it holds no event log, message text, or
 * approval payload. It never drives session lifecycle — its `lifecycle`/
 * `activation`/`activity` fields are a cached reflection of the last node event.
 * An optional `NodeResolver` reconciles each summary against the node registry
 * without copying node records.
 */
export class ProjectionStore {
  private readonly summaries = new Map<string, ActivitySummary>()
  private readonly openApprovals = new Map<string, OpenApprovalsProjection>()
  private readonly notifications = new Map<string, NotificationsProjection>()
  private readonly nodes?: NodeResolver

  constructor(options: ProjectionStoreOptions = {}) {
    this.nodes = options.nodes
  }

  get size(): number {
    return this.summaries.size
  }

  has(sessionId: string): boolean {
    return this.summaries.has(sessionId)
  }

  getSummary(sessionId: string): ActivitySummary | undefined {
    return this.summaries.get(sessionId)
  }

  /**
   * The session's currently-open approvals with per-approval detail (operation
   * tier, requested-at, expiry horizon), folded from the same node events as the
   * summary. Distinct from the count-only summary. Absent until first ingest and,
   * after a `rebuild` from node-owned summaries (which carry no detail), until the
   * next live ingest repopulates it — a fail-safe under-count, never a phantom.
   */
  getOpenApprovals(sessionId: string): OpenApprovalsProjection | undefined {
    return this.openApprovals.get(sessionId)
  }

  /**
   * The session's most-recent completion/approval/failure notifications, folded from
   * the same node events as the summary. Distinct from the count-only summary and the
   * open-approvals projection. Absent until first ingest and, after a `rebuild` from
   * node-owned summaries (which carry no detail), until the next live ingest
   * repopulates it — a fail-safe under-count, never a phantom.
   */
  getNotifications(sessionId: string): NotificationsProjection | undefined {
    return this.notifications.get(sessionId)
  }

  /** All summaries, sorted by `sessionId`, frozen, with no time-derived field. */
  list(): readonly ActivitySummary[] {
    return Object.freeze(
      [...this.summaries.values()].sort((left, right) => left.sessionId.localeCompare(right.sessionId)),
    )
  }

  /**
   * Fold the live projected event stream into the session's summary. Monotonic
   * and idempotent: any already-applied prefix (`seq <= current.sourceSeq`) is
   * discarded so an M2.4 reconnect replay is safe, and the summary advances only
   * when `sourceSeq` grows. Fail-closed on an unregistered node, a wrong-stream
   * event, malformed input, or capacity.
   */
  ingest(input: ProjectionIngestInput | unknown): IngestOutcome {
    const request = this.parseIngest(input)
    if (this.nodes && !this.nodes.has(request.nodeId)) {
      throw new ProjectionStoreError('unknown-node')
    }
    const existing = this.summaries.get(request.sessionId)
    if (existing && existing.nodeId !== request.nodeId) {
      throw new ProjectionStoreError('wrong-stream')
    }
    const baselineSeq = existing ? existing.sourceSeq : -1
    // Discard the already-applied prefix (idempotent on reconnect replay). Any
    // out-of-order event within the fresh remainder is rejected fail-closed.
    const fresh = request.events.filter(event => event.seq > baselineSeq)
    if (fresh.length === 0) {
      if (!existing) throw new ProjectionStoreError('invalid-source')
      return { sessionId: existing.sessionId, sourceSeq: existing.sourceSeq, status: 'duplicate' }
    }
    if (!existing && this.summaries.size >= PROJECTION_STORE_LIMITS.summaries) {
      throw new ProjectionStoreError('capacity-exceeded')
    }
    const ctx = { nodeId: request.nodeId, sessionId: request.sessionId }
    const summary = foldActivitySummary(existing ?? null, fresh, ctx)
    // Fold the sibling open-approvals projection from the same fresh window. Both
    // advance together, so they never desync in normal operation; after a rebuild
    // the open projection is absent and folds fresh from this window.
    const openApprovals = foldOpenApprovals(this.openApprovals.get(request.sessionId) ?? null, fresh, ctx)
    const notifications = foldNotifications(this.notifications.get(request.sessionId) ?? null, fresh, ctx)
    this.summaries.set(summary.sessionId, summary)
    this.openApprovals.set(openApprovals.sessionId, openApprovals)
    this.notifications.set(notifications.sessionId, notifications)
    return { sessionId: summary.sessionId, sourceSeq: summary.sourceSeq, status: 'applied' }
  }

  /**
   * Reconstruct the whole store from node-owned cumulative summaries after total
   * loss. Order-independent (keeps the max `sourceSeq` per session) and atomic
   * (the current store is left untouched if any summary is invalid, conflicts at
   * an equal revision, exceeds capacity, or maps to an unregistered node).
   * `rebuild(store.list())` reproduces the store byte-identically.
   */
  rebuild(inputs: Iterable<unknown>): RebuildOutcome {
    const next = new Map<string, ActivitySummary>()
    let applied = 0
    for (const input of inputs) {
      const summary = this.parseSummary(input)
      if (this.reconcile(next, summary) === 'applied') applied += 1
    }
    this.summaries.clear()
    // Node-owned summaries carry no per-approval or notification detail (the summary
    // is count-only), so those projections cannot be reconstructed here; they
    // repopulate from the next live node ingest (M3.6). Clear them to avoid stale
    // detail.
    this.openApprovals.clear()
    this.notifications.clear()
    for (const [sessionId, summary] of next) this.summaries.set(sessionId, summary)
    return { summaries: next.size, applied }
  }

  query(query: ProjectionStoreQuery): readonly ActivitySummary[] {
    const include = query.include ?? 'fresh'
    const results = this.list().filter(summary => {
      if (include === 'fresh'
        && activityFreshnessOf(summary, { now: query.now, maxAgeMs: query.maxAgeMs }) !== 'fresh') {
        return false
      }
      if (query.node && summary.nodeId !== query.node) return false
      if (query.lifecycle && summary.lifecycle !== query.lifecycle) return false
      if (query.activation && summary.activation !== query.activation) return false
      if (query.activity && summary.activity !== query.activity) return false
      return true
    })
    return Object.freeze(results)
  }

  /** A frozen, redaction-safe view of all summaries. */
  snapshot(): Readonly<{ version: 1; summaries: readonly ActivitySummary[] }> {
    return Object.freeze({ version: PROJECTION_STORE_VERSION, summaries: this.list() })
  }

  private parseIngest(input: unknown): {
    nodeId: string
    sessionId: string
    events: readonly ProtocolEvent[]
  } {
    if (!input || typeof input !== 'object') throw new ProjectionStoreError('invalid-source')
    const candidate = input as Record<string, unknown>
    if (candidate.storeVersion !== PROJECTION_STORE_VERSION
      || typeof candidate.nodeId !== 'string' || !ID.test(candidate.nodeId)
      || typeof candidate.sessionId !== 'string' || !ID.test(candidate.sessionId)
      || !Array.isArray(candidate.events)
      || candidate.events.length > PROJECTION_STORE_LIMITS.ingestEvents) {
      throw new ProjectionStoreError('invalid-source')
    }
    const events = candidate.events.map(event => {
      const parsed = protocolEventSchema.safeParse(event)
      if (!parsed.success) throw new ProjectionStoreError('invalid-source')
      return parsed.data
    })
    return { nodeId: candidate.nodeId, sessionId: candidate.sessionId, events }
  }

  private parseSummary(input: unknown): ActivitySummary {
    const result = activitySummarySchema.safeParse(input)
    if (!result.success) throw new ProjectionStoreError('invalid-source')
    return result.data
  }

  private reconcile(
    into: Map<string, ActivitySummary>,
    incoming: ActivitySummary,
  ): IngestStatus {
    if (this.nodes && !this.nodes.has(incoming.nodeId)) {
      throw new ProjectionStoreError('unknown-node')
    }
    const existing = into.get(incoming.sessionId)
    if (!existing) {
      if (into.size >= PROJECTION_STORE_LIMITS.summaries) {
        throw new ProjectionStoreError('capacity-exceeded')
      }
      into.set(incoming.sessionId, incoming)
      return 'applied'
    }
    if (existing.nodeId !== incoming.nodeId) throw new ProjectionStoreError('wrong-stream')
    if (incoming.sourceSeq > existing.sourceSeq) {
      into.set(incoming.sessionId, incoming)
      return 'applied'
    }
    if (incoming.sourceSeq < existing.sourceSeq) return 'duplicate'
    if (canonical(incoming) !== canonical(existing)) throw new ProjectionStoreError('source-conflict')
    return 'duplicate'
  }
}
