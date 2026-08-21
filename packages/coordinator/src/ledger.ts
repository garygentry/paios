import {
  COORDINATOR_LIMITS,
  CoordinatorError,
  type CrossNodeTaskRecord,
} from './delegation.js'

export type LedgerStatus = 'applied' | 'duplicate'

export interface LedgerOutcome {
  readonly requestId: string
  readonly status: LedgerStatus
}

export interface LedgerRebuildOutcome {
  readonly records: number
}

function canonical(record: CrossNodeTaskRecord): string {
  return JSON.stringify(record)
}

/**
 * A bounded, rebuildable ledger of cross-node task records, keyed by `requestId`.
 * It is node-local coordination state, not an authority: each record is a pure
 * projection of a request + result (`deriveTaskRecord`), so the whole ledger is
 * rebuildable from the kept records after loss. Idempotent on an identical
 * re-ingest; fail-closed on a conflicting reuse of a `requestId`.
 */
export class CoordinationLedger {
  private readonly records = new Map<string, CrossNodeTaskRecord>()

  get size(): number {
    return this.records.size
  }

  has(requestId: string): boolean {
    return this.records.has(requestId)
  }

  get(requestId: string): CrossNodeTaskRecord | undefined {
    return this.records.get(requestId)
  }

  /** All records, sorted by `requestId`, frozen. */
  list(): readonly CrossNodeTaskRecord[] {
    return Object.freeze(
      [...this.records.values()].sort((left, right) => left.requestId.localeCompare(right.requestId)),
    )
  }

  ingest(record: CrossNodeTaskRecord): LedgerOutcome {
    const status = this.reconcile(this.records, record)
    return { requestId: record.requestId, status }
  }

  /**
   * Reconstruct the whole ledger from a set of records after loss.
   * Order-independent and atomic (the current ledger is untouched if any record
   * conflicts or overflows capacity).
   */
  rebuild(records: Iterable<CrossNodeTaskRecord>): LedgerRebuildOutcome {
    const next = new Map<string, CrossNodeTaskRecord>()
    for (const record of records) this.reconcile(next, record)
    this.records.clear()
    for (const [requestId, record] of next) this.records.set(requestId, record)
    return { records: next.size }
  }

  private reconcile(
    into: Map<string, CrossNodeTaskRecord>,
    incoming: CrossNodeTaskRecord,
  ): LedgerStatus {
    const existing = into.get(incoming.requestId)
    if (!existing) {
      if (into.size >= COORDINATOR_LIMITS.records) throw new CoordinatorError('capacity')
      into.set(incoming.requestId, incoming)
      return 'applied'
    }
    // A requestId is unique to one delegation: an identical re-ingest is
    // idempotent, a conflicting reuse is corruption.
    if (canonical(existing) !== canonical(incoming)) throw new CoordinatorError('record-conflict')
    return 'duplicate'
  }
}
