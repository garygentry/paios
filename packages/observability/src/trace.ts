import {
  OBS_LIMITS,
  OBSERVABILITY_API_VERSION,
  type ObservabilityDimension,
  type ObservabilityOutcome,
  ObservabilityError,
  freeze,
  isToken,
  parseRecords,
} from './record.js'

/**
 * One step in a correlated request flow — a redaction-safe span. `elapsedMs` is
 * the gap from the previous span, derived by a pure parse of the record instants
 * (no clock). It carries only the dimension/outcome/code and timing, never a
 * payload.
 */
export interface TraceSpan {
  readonly seq: number
  readonly dimension: ObservabilityDimension
  readonly outcome: ObservabilityOutcome
  readonly code: string
  readonly at: string
  readonly elapsedMs: number
}

/**
 * A correlation-scoped ordered timeline — a real causal trace of one request
 * flow, without a trace backend (rule 9). It is a pure fold of the node-owned
 * record stream (rule 8): the records sharing one `correlationId`, ordered by
 * `seq` (tie-broken by instant then recordId), with a total `durationMs`.
 */
export interface Trace {
  readonly obsVersion: typeof OBSERVABILITY_API_VERSION
  readonly correlationId: string
  readonly spans: readonly Readonly<TraceSpan>[]
  readonly startedAt?: string
  readonly endedAt?: string
  readonly durationMs: number
}

/**
 * Fold the records of one correlated flow into an ordered trace. An unknown
 * correlation yields an empty trace (`durationMs: 0`); foreign records are
 * excluded; the span count is bounded (`capacity` past `OBS_LIMITS.maxSpans`).
 * Fail-closed `invalid-query` on a malformed correlation id.
 */
export function foldTrace(records: readonly unknown[], correlationId: unknown): Readonly<Trace> {
  if (!isToken(correlationId)) throw new ObservabilityError('invalid-query')
  const parsed = parseRecords(records).filter(record => record.correlationId === correlationId)
  if (parsed.length > OBS_LIMITS.maxSpans) throw new ObservabilityError('capacity')

  const ordered = parsed.sort((left, right) => {
    if (left.seq !== right.seq) return left.seq - right.seq
    if (left.at !== right.at) return left.at < right.at ? -1 : 1
    return left.recordId.localeCompare(right.recordId)
  })

  let previousMs: number | undefined
  const spans = ordered.map(record => {
    const ms = Date.parse(record.at)
    const elapsedMs = previousMs === undefined ? 0 : ms - previousMs
    previousMs = ms
    return freeze({
      seq: record.seq,
      dimension: record.dimension,
      outcome: record.outcome,
      code: record.code,
      at: record.at,
      elapsedMs,
    })
  })

  const startedAt = ordered[0]?.at
  const endedAt = ordered[ordered.length - 1]?.at
  const durationMs = startedAt !== undefined && endedAt !== undefined
    ? Date.parse(endedAt) - Date.parse(startedAt)
    : 0

  return freeze({
    obsVersion: OBSERVABILITY_API_VERSION,
    correlationId,
    spans,
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
    durationMs,
  })
}
