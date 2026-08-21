import {
  DELEGATION_AUTH_LIMITS,
  DelegationAuthorizationError,
  type DelegationAuditEntry,
} from './authorization.js'

export type AuditRecordStatus = 'applied' | 'duplicate'

export interface AuditRecordOutcome {
  readonly requestId: string
  readonly status: AuditRecordStatus
}

export interface AuditRebuildOutcome {
  readonly entries: number
}

function canonical(entry: DelegationAuditEntry): string {
  return JSON.stringify(entry)
}

/**
 * A bounded, rebuildable audit trail of destination authorization decisions, keyed
 * by `requestId` (one decision per delegation request). It is NODE-LOCAL audit state
 * (rule 4), not an authority: each entry is a pure record of a decision, so the whole
 * trail is rebuildable from the kept entries after loss (rule 8). Idempotent on an
 * identical re-record; fail-closed `audit-conflict` on a conflicting reuse of a
 * `requestId` (the same request decided two different ways is corruption).
 */
export class DelegationAuditTrail {
  private readonly entries = new Map<string, DelegationAuditEntry>()

  get size(): number {
    return this.entries.size
  }

  has(requestId: string): boolean {
    return this.entries.has(requestId)
  }

  get(requestId: string): DelegationAuditEntry | undefined {
    return this.entries.get(requestId)
  }

  /** All entries, sorted by `requestId`, frozen. */
  list(): readonly DelegationAuditEntry[] {
    return Object.freeze(
      [...this.entries.values()].sort((left, right) => left.requestId.localeCompare(right.requestId)),
    )
  }

  record(entry: DelegationAuditEntry): AuditRecordOutcome {
    const status = this.reconcile(this.entries, entry)
    return { requestId: entry.requestId, status }
  }

  /**
   * Reconstruct the whole trail from a set of entries after loss. Order-independent
   * and atomic (the current trail is untouched if any entry conflicts or overflows).
   */
  rebuild(entries: Iterable<DelegationAuditEntry>): AuditRebuildOutcome {
    const next = new Map<string, DelegationAuditEntry>()
    for (const entry of entries) this.reconcile(next, entry)
    this.entries.clear()
    for (const [requestId, entry] of next) this.entries.set(requestId, entry)
    return { entries: next.size }
  }

  private reconcile(
    into: Map<string, DelegationAuditEntry>,
    incoming: DelegationAuditEntry,
  ): AuditRecordStatus {
    const existing = into.get(incoming.requestId)
    if (!existing) {
      if (into.size >= DELEGATION_AUTH_LIMITS.entries) throw new DelegationAuthorizationError('capacity')
      into.set(incoming.requestId, incoming)
      return 'applied'
    }
    if (canonical(existing) !== canonical(incoming)) throw new DelegationAuthorizationError('audit-conflict')
    return 'duplicate'
  }
}
