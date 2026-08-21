import { z } from 'zod'
import { SERVICE_LIMITS, SERVICE_LIFECYCLE_API_VERSION, isInstant, isToken } from './identity.js'

// The operational phase a node service moves through.
//
//   starting → ready → draining → stopped
//                 ↘ (any live phase) ↘ failed
//
// `starting`/`ready`/`draining` are live; `stopped` is a clean terminal; `failed`
// is terminal until an explicit fresh `start` opens a new epoch (a new
// `generation`) under the stable service id. A clean shutdown is `drain` then
// `stop`; there is no abrupt kill edge — `stop` requires a prior `drain` so the
// M1.2 quiescent-disposal contract always runs first.
export type ServicePhase = 'starting' | 'ready' | 'draining' | 'stopped' | 'failed'

// The kind of node-owned lifecycle transition record. Each corresponds to a
// state edge; `started` opens (or re-opens) the service.
export type ServiceLifecycleRecordKind =
  | 'started'
  | 'ready'
  | 'draining'
  | 'stopped'
  | 'failed'

// A bounded, redaction-safe reason the service failed. Never a message, stack,
// path, or signal detail — only a coarse code the node classified.
export type ServiceFailureReason = 'start-failed' | 'drain-failed' | 'aborted'

export type ServiceLifecycleRegistryFailureCode =
  | 'invalid-record'
  | 'service-mismatch'
  | 'seq-gap'
  | 'illegal-transition'
  | 'too-many-records'
  | 'too-many-services'

export class ServiceLifecycleRegistryError extends Error {
  override readonly name = 'ServiceLifecycleRegistryError'

  constructor(readonly code: ServiceLifecycleRegistryFailureCode) {
    super(code)
  }
}

const tokenSchema = z.string().refine(isToken)
const instantSchema = z.string().refine(isInstant)
const seqSchema = z.number().int().safe().positive()
const reasonSchema = z.enum(['start-failed', 'drain-failed', 'aborted'])

/**
 * A single node-owned service lifecycle transition. The records are the source
 * of truth: the current registry is a pure fold of them, and the node needs
 * nothing else (no control plane, no UI) to reconstruct its service phase after
 * a reboot (rules 3, 8). A record carries only the opaque `serviceId`, a kind, a
 * per-service monotonic `seq`, one instant, and — for a failure — a bounded
 * reason code. Never a message, path, signal, or log body.
 */
export const serviceLifecycleRecordSchema = z
  .object({
    schemaVersion: z.literal(SERVICE_LIFECYCLE_API_VERSION),
    serviceId: tokenSchema,
    kind: z.enum(['started', 'ready', 'draining', 'stopped', 'failed']),
    seq: seqSchema,
    at: instantSchema,
    reason: reasonSchema.optional(),
  })
  .strict()
  .superRefine((record, ctx) => {
    if (record.kind === 'failed' && record.reason === undefined) {
      ctx.addIssue({ code: 'custom', message: 'missing-reason' })
    }
    if (record.kind !== 'failed' && record.reason !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'unexpected-reason' })
    }
  })

export type ServiceLifecycleRecord = z.infer<typeof serviceLifecycleRecordSchema>

/**
 * The redaction-safe projection of a service's current lifecycle. Rebuildable
 * from records and safe to relay: the opaque `serviceId`, the current `phase`, a
 * `generation` epoch (bumped each fresh `start` under the stable id), the source
 * revision (`seq`) it was folded to, its first/last instants, and — when
 * `failed` — a bounded reason. No message, path, signal, or log detail.
 */
export interface ServiceSummary {
  readonly schemaVersion: typeof SERVICE_LIFECYCLE_API_VERSION
  readonly serviceId: string
  readonly phase: ServicePhase
  readonly generation: number
  readonly seq: number
  readonly startedAt: string
  readonly updatedAt: string
  readonly reason?: ServiceFailureReason
}

/** A frozen, node-owned registry of every service seen, keyed by service id. */
export interface ServiceLifecycleRegistry {
  readonly schemaVersion: typeof SERVICE_LIFECYCLE_API_VERSION
  readonly services: readonly Readonly<ServiceSummary>[]
}

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

// The allowed state edges. A `started` is special: it opens the service from
// nothing and re-opens a terminal one (a fresh epoch), so it is validated
// separately in `applyRecord`.
const EDGE: Record<Exclude<ServiceLifecycleRecordKind, 'started'>, readonly ServicePhase[]> = {
  ready: ['starting'],
  draining: ['starting', 'ready'],
  stopped: ['draining'],
  failed: ['starting', 'ready', 'draining'],
}

const NEXT: Record<Exclude<ServiceLifecycleRecordKind, 'started'>, ServicePhase> = {
  ready: 'ready',
  draining: 'draining',
  stopped: 'stopped',
  failed: 'failed',
}

const TERMINAL: readonly ServicePhase[] = ['stopped', 'failed']

export interface Accumulator {
  readonly phase: ServicePhase
  readonly generation: number
  readonly seq: number
  readonly startedAt: string
  readonly updatedAt: string
  readonly reason?: ServiceFailureReason
}

/** Project one service's accumulator into its frozen redaction-safe summary. */
export function summarize(serviceId: string, acc: Accumulator): Readonly<ServiceSummary> {
  return freeze({
    schemaVersion: SERVICE_LIFECYCLE_API_VERSION,
    serviceId,
    phase: acc.phase,
    generation: acc.generation,
    seq: acc.seq,
    startedAt: acc.startedAt,
    updatedAt: acc.updatedAt,
    ...(acc.reason === undefined ? {} : { reason: acc.reason }),
  })
}

/**
 * Apply one record to a service's accumulator, enforcing the phase machine.
 * Throws `ServiceLifecycleRegistryError('illegal-transition')` on an edge the
 * lifecycle does not allow. Shared by the fold and the manager so both agree
 * exactly. A `started` opens a new `generation` from nothing or a terminal phase
 * (`stopped`/`failed`); a `started` on a live service is a collision (the manager
 * reuses instead of emitting one, so a live re-`start` reaching the fold is
 * corruption).
 */
export function applyRecord(
  current: Accumulator | undefined,
  record: ServiceLifecycleRecord,
): Accumulator {
  if (record.kind === 'started') {
    if (current && !TERMINAL.includes(current.phase)) {
      throw new ServiceLifecycleRegistryError('illegal-transition')
    }
    return {
      phase: 'starting',
      generation: (current?.generation ?? 0) + 1,
      seq: record.seq,
      startedAt: record.at,
      updatedAt: record.at,
    }
  }
  if (!current) throw new ServiceLifecycleRegistryError('illegal-transition')
  if (!EDGE[record.kind].includes(current.phase)) {
    throw new ServiceLifecycleRegistryError('illegal-transition')
  }
  return {
    ...current,
    phase: NEXT[record.kind],
    seq: record.seq,
    updatedAt: record.at,
    ...(record.kind === 'failed' ? { reason: record.reason } : { reason: undefined }),
  }
}

/**
 * Fold node-owned records into the current registry. Order-independent: records
 * are grouped by service and applied in `seq` order, so shuffling the input
 * yields a byte-identical registry (reboot survival / rebuild-after-loss, rules
 * 3, 8). Fail-closed on a malformed record, a per-service `seq` gap, an illegal
 * transition, or exceeding the record/service bounds.
 */
export function foldServiceLifecycle(
  records: readonly unknown[],
): Readonly<ServiceLifecycleRegistry> {
  if (!Array.isArray(records)) throw new ServiceLifecycleRegistryError('invalid-record')
  if (records.length > SERVICE_LIMITS.maxRecords) {
    throw new ServiceLifecycleRegistryError('too-many-records')
  }

  const byService = new Map<string, ServiceLifecycleRecord[]>()
  for (const candidate of records) {
    const parsed = serviceLifecycleRecordSchema.safeParse(candidate)
    if (!parsed.success) throw new ServiceLifecycleRegistryError('invalid-record')
    const record = parsed.data
    const bucket = byService.get(record.serviceId)
    if (bucket) bucket.push(record)
    else byService.set(record.serviceId, [record])
  }
  if (byService.size > SERVICE_LIMITS.maxServices) {
    throw new ServiceLifecycleRegistryError('too-many-services')
  }

  const summaries: Readonly<ServiceSummary>[] = []
  for (const [serviceId, bucket] of byService) {
    const ordered = [...bucket].sort((left, right) => left.seq - right.seq)
    let acc: Accumulator | undefined
    let expected = 1
    for (const record of ordered) {
      if (record.seq !== expected) throw new ServiceLifecycleRegistryError('seq-gap')
      expected += 1
      acc = applyRecord(acc, record)
    }
    if (!acc) continue
    summaries.push(summarize(serviceId, acc))
  }

  return freeze({
    schemaVersion: SERVICE_LIFECYCLE_API_VERSION,
    services: summaries.sort((left, right) => left.serviceId.localeCompare(right.serviceId)),
  })
}
