import {
  OBS_LIMITS,
  OBSERVABILITY_API_VERSION,
  type ObservabilityRecord,
  ObservabilityError,
  freeze,
  parseRecords,
} from './record.js'

/**
 * A frozen, rebuildable audit log — the durable observability deliverable. It is
 * a node-owned projection (rule 4), keyed by `recordId`, so the whole log rebuilds
 * byte-identically from the kept records after loss (rule 8). It generalizes the
 * M6.5 `DelegationAuditTrail` shape across every observability source.
 */
export interface AuditLog {
  readonly obsVersion: typeof OBSERVABILITY_API_VERSION
  readonly entries: readonly Readonly<ObservabilityRecord>[]
}

function canonical(record: ObservabilityRecord): string {
  return JSON.stringify(record)
}

/**
 * Fold node-owned records into the durable audit log. Order-independent: entries
 * are keyed by `recordId` and returned sorted, so a shuffled input yields a
 * byte-identical log. Idempotent on an identical re-record; fail-closed
 * `audit-conflict` on a conflicting reuse of a `recordId` (the same id recorded
 * two different ways is corruption) and `capacity` past the bound.
 */
export function foldAuditLog(records: readonly unknown[]): Readonly<AuditLog> {
  const parsed = parseRecords(records)
  const byId = new Map<string, Readonly<ObservabilityRecord>>()
  for (const record of parsed) {
    const existing = byId.get(record.recordId)
    if (!existing) {
      if (byId.size >= OBS_LIMITS.maxRecords) throw new ObservabilityError('capacity')
      byId.set(record.recordId, record)
      continue
    }
    if (canonical(existing) !== canonical(record)) {
      throw new ObservabilityError('audit-conflict')
    }
  }
  const entries = [...byId.values()].sort((left, right) =>
    left.recordId.localeCompare(right.recordId))
  return freeze({ obsVersion: OBSERVABILITY_API_VERSION, entries })
}
