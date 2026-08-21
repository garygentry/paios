import {
  OBS_LIMITS,
  OBSERVABILITY_API_VERSION,
  OBSERVABILITY_DIMENSIONS,
  OBSERVABILITY_OUTCOMES,
  type ObservabilityDimension,
  type ObservabilityOutcome,
  type ObservabilityRecord,
  freeze,
  parseRecords,
} from './record.js'

/** A bounded, redaction-safe deny-code count. */
export interface DenyCount {
  readonly code: string
  readonly count: number
}

/**
 * A frozen, bounded metric snapshot — counts and enums only, never a payload. It
 * is a pure fold of the node-owned record stream (rule 8), with a metrics
 * platform deliberately absent (rule 9): totals by dimension and outcome, a
 * bounded sorted deny-code breakdown, and the latest node lifecycle **phase**
 * gauge.
 */
export interface MetricSnapshot {
  readonly obsVersion: typeof OBSERVABILITY_API_VERSION
  readonly total: number
  readonly byDimension: Readonly<Record<ObservabilityDimension, number>>
  readonly byOutcome: Readonly<Record<ObservabilityOutcome, number>>
  readonly denials: readonly Readonly<DenyCount>[]
  readonly denialsTruncated: boolean
  readonly nodePhase?: string
}

function zeroed<K extends string>(keys: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>
  for (const key of keys) out[key] = 0
  return out
}

/**
 * Project node-owned records into a bounded metric snapshot. Deterministic and
 * order-independent (counts are commutative; the deny breakdown is sorted by
 * code); the node **phase** gauge is the `code` of the highest-`seq` `node`
 * record (tie-broken by instant then recordId). The deny-code breakdown is
 * bounded — the count of distinct codes past `OBS_LIMITS.maxDenyCodes` is
 * reported via `denialsTruncated`, never silently dropped.
 */
export function projectMetrics(records: readonly unknown[]): Readonly<MetricSnapshot> {
  const parsed = parseRecords(records)

  const byDimension = zeroed(OBSERVABILITY_DIMENSIONS)
  const byOutcome = zeroed(OBSERVABILITY_OUTCOMES)
  const denyCounts = new Map<string, number>()
  let latestNode: ObservabilityRecord | undefined

  for (const record of parsed) {
    byDimension[record.dimension] += 1
    byOutcome[record.outcome] += 1
    if (record.outcome === 'deny') {
      denyCounts.set(record.code, (denyCounts.get(record.code) ?? 0) + 1)
    }
    if (record.dimension === 'node') {
      if (
        !latestNode
        || record.seq > latestNode.seq
        || (record.seq === latestNode.seq && record.at > latestNode.at)
        || (record.seq === latestNode.seq && record.at === latestNode.at
          && record.recordId.localeCompare(latestNode.recordId) > 0)
      ) {
        latestNode = record
      }
    }
  }

  const allDenials = [...denyCounts.entries()]
    .map(([code, count]) => freeze({ code, count }))
    .sort((left, right) => left.code.localeCompare(right.code))
  const denialsTruncated = allDenials.length > OBS_LIMITS.maxDenyCodes
  const denials = denialsTruncated ? allDenials.slice(0, OBS_LIMITS.maxDenyCodes) : allDenials

  return freeze({
    obsVersion: OBSERVABILITY_API_VERSION,
    total: parsed.length,
    byDimension: freeze({ ...byDimension }),
    byOutcome: freeze({ ...byOutcome }),
    denials,
    denialsTruncated,
    ...(latestNode === undefined ? {} : { nodePhase: latestNode.code }),
  })
}
