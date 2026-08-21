import { z } from 'zod'

// @paios/observability — the single normalized, node-owned observability datum.
//
// Observability is a *projection* of what the node already decided and did. The
// canonical decision records stay with their enforcement points (capability,
// delegation-authorization) and the canonical session state stays on the node;
// this package normalizes them into one redaction-safe record and folds that one
// stream into metrics, traces, and a rebuildable audit log (rules 4, 8). It reads
// no clock, timer, `Math.random`, filesystem, socket, or dsh runtime.

export const OBSERVABILITY_API_VERSION = 1 as const

export const OBS_LIMITS = Object.freeze({
  // A generous bound guards a corrupt/runaway record set without constraining
  // normal pilot operation.
  maxRecords: 8192,
  // A single trace (one correlated request flow) stays bounded.
  maxSpans: 1024,
  // The deny-code metric breakdown is bounded; the count of distinct codes past
  // this is reported, never silently dropped.
  maxDenyCodes: 256,
  // The longest bounded code/label carried through from a source vocabulary.
  maxCodeLength: 80,
})

// The five operational dimensions M7.2 covers.
export const OBSERVABILITY_DIMENSIONS = ['node', 'session', 'task', 'policy', 'transport'] as const
export type ObservabilityDimension = typeof OBSERVABILITY_DIMENSIONS[number]

// The normalized outcome used for metric rollups. `info` is a non-decision event
// (a lifecycle transition, a transport reconnect); `allow`/`deny` are decisions.
export const OBSERVABILITY_OUTCOMES = ['allow', 'deny', 'info'] as const
export type ObservabilityOutcome = typeof OBSERVABILITY_OUTCOMES[number]

export type ObservabilityFailureCode =
  | 'invalid-record'
  | 'invalid-query'
  | 'too-many-records'
  | 'capacity'
  | 'audit-conflict'

export class ObservabilityError extends Error {
  override readonly name = 'ObservabilityError'

  constructor(readonly code: ObservabilityFailureCode) {
    super(code)
  }
}

// The shared opaque-id token and UTC RFC-3339 instant used across the M3/M4/M7
// read models, so observability ids and instants compose with the rest of the
// system.
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const CODE = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,79})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function isToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value)
}

// A strict UTC instant, validated by shape and round-trip only. `Date.parse` here
// is a pure parse, not a wall-clock read (the M3/M4/M7.1 validator).
export function isInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_RFC3339.test(value)) return false
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
}

const tokenSchema = z.string().refine(isToken)
const codeSchema = z.string().regex(CODE)
const instantSchema = z.string().refine(isInstant)
const seqSchema = z.number().int().safe().positive()

/**
 * One normalized, redaction-safe, node-owned observability record. It carries
 * only opaque ids, the dimension/outcome enums, a bounded `code` (the source's
 * own code carried through — an authz/delegation deny code, a lifecycle phase, a
 * transport event kind), a `correlationId` (the trace key), a per-correlation
 * monotonic `seq`, and one instant. It carries NO payload: no message, tool
 * argument/output, path, address, credential, fingerprint, key, or log body.
 */
export const observabilityRecordSchema = z
  .object({
    obsVersion: z.literal(OBSERVABILITY_API_VERSION),
    recordId: tokenSchema,
    dimension: z.enum(OBSERVABILITY_DIMENSIONS),
    outcome: z.enum(OBSERVABILITY_OUTCOMES),
    code: codeSchema,
    correlationId: tokenSchema,
    seq: seqSchema,
    at: instantSchema,
  })
  .strict()

export type ObservabilityRecord = z.infer<typeof observabilityRecordSchema>

export function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * Parse and freeze an untrusted candidate into a node-owned record, fail-closed
 * `invalid-record`. Shared by every fold so all three projections agree exactly
 * on what a valid record is.
 */
export function parseRecord(candidate: unknown): Readonly<ObservabilityRecord> {
  const parsed = observabilityRecordSchema.safeParse(candidate)
  if (!parsed.success) throw new ObservabilityError('invalid-record')
  return freeze(parsed.data)
}

/** Parse a bounded array of records, fail-closed on a bad shape or overflow. */
export function parseRecords(records: readonly unknown[]): Readonly<ObservabilityRecord>[] {
  if (!Array.isArray(records)) throw new ObservabilityError('invalid-record')
  if (records.length > OBS_LIMITS.maxRecords) throw new ObservabilityError('too-many-records')
  return records.map(parseRecord)
}
