import {
  type Accumulator,
  type ServiceFailureReason,
  type ServiceLifecycleRecord,
  type ServiceLifecycleRegistry,
  type ServicePhase,
  type ServiceSummary,
  ServiceLifecycleRegistryError,
  applyRecord,
  serviceLifecycleRecordSchema,
  summarize,
} from './registry.js'
import { SERVICE_LIMITS, SERVICE_LIFECYCLE_API_VERSION, isInstant, isToken } from './identity.js'

// The intent the node executes locally under its existing disposal/sandbox
// policy. `boot` → compose the kernel plugins; `serve` → admit local work;
// `drain` → quiesce (the M1.2 disposal contract); `halt` → finalize a clean
// stop; `abort` → tear down after a fault. The plan is opaque intent — it grants
// nothing and carries no process, signal, or handle.
export type LifecyclePlanIntent = 'boot' | 'serve' | 'drain' | 'halt' | 'abort'

export interface LifecyclePlan {
  readonly schemaVersion: typeof SERVICE_LIFECYCLE_API_VERSION
  readonly intent: LifecyclePlanIntent
  readonly serviceId: string
  readonly generation: number
}

export interface LifecycleResult {
  readonly service: Readonly<ServiceSummary>
  readonly plan: Readonly<LifecyclePlan>
}

/**
 * The quiescence seam. A clean `stop` finalizes only after the node reports its
 * in-flight admitted work has quiesced — the M1.2 quiescent-disposal contract,
 * modeled as an injected pure probe so this package starts no timer and disposes
 * no real effect.
 */
export interface QuiescenceProbe {
  isQuiesced(): boolean
}

export type ServiceLifecycleFailure =
  | 'invalid-input'
  | 'illegal-transition'
  | 'not-quiesced'

export class ServiceLifecycleError extends Error {
  override readonly name = 'ServiceLifecycleError'

  constructor(readonly code: ServiceLifecycleFailure) {
    super(code)
  }
}

const INTENT: Record<ServiceLifecycleRecord['kind'], LifecyclePlanIntent> = {
  started: 'boot',
  ready: 'serve',
  draining: 'drain',
  stopped: 'halt',
  failed: 'abort',
}

const TERMINAL: readonly ServicePhase[] = ['stopped', 'failed']

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * The node-owned authority driving one service through
 * `starting → ready → draining → stopped` (+ `failed`). It is rebuildable from
 * its records (`fromRecords`) so the node reconstructs its lifecycle after a
 * reboot with nothing external (rules 3, 8), and it **executes nothing**: each
 * transition emits a node-owned record plus an opaque `LifecyclePlan` the node
 * carries out under its own policy.
 */
export class ServiceLifecycle {
  readonly serviceId: string

  private acc: Accumulator | undefined
  private readonly log: ServiceLifecycleRecord[] = []
  private nextSeq = 1

  constructor(serviceId: string) {
    if (!isToken(serviceId)) throw new ServiceLifecycleError('invalid-input')
    this.serviceId = serviceId
  }

  /** Rebuild a manager from kept node-owned records (reboot / loss recovery). */
  static fromRecords(serviceId: string, records: readonly unknown[]): ServiceLifecycle {
    if (!isToken(serviceId)) throw new ServiceLifecycleError('invalid-input')
    if (!Array.isArray(records)) throw new ServiceLifecycleError('invalid-input')
    if (records.length > SERVICE_LIMITS.maxRecords) {
      throw new ServiceLifecycleError('invalid-input')
    }
    const parsed: ServiceLifecycleRecord[] = []
    for (const candidate of records) {
      const result = serviceLifecycleRecordSchema.safeParse(candidate)
      if (!result.success || result.data.serviceId !== serviceId) {
        throw new ServiceLifecycleError('invalid-input')
      }
      parsed.push(result.data)
    }
    const ordered = [...parsed].sort((left, right) => left.seq - right.seq)
    const manager = new ServiceLifecycle(serviceId)
    let expected = 1
    for (const record of ordered) {
      if (record.seq !== expected) throw new ServiceLifecycleError('invalid-input')
      expected += 1
      try {
        manager.acc = applyRecord(manager.acc, record)
      } catch (error) {
        if (error instanceof ServiceLifecycleRegistryError) {
          throw new ServiceLifecycleError('illegal-transition')
        }
        throw error
      }
      manager.log.push(record)
      manager.nextSeq = record.seq + 1
    }
    return manager
  }

  get phase(): ServicePhase | undefined {
    return this.acc?.phase
  }

  get summary(): Readonly<ServiceSummary> | undefined {
    return this.acc ? summarize(this.serviceId, this.acc) : undefined
  }

  /** A defensive copy of the node-owned records, in emission order. */
  get records(): readonly Readonly<ServiceLifecycleRecord>[] {
    return this.log.map(record => freeze({ ...record }))
  }

  /** The single-service registry projection (composes with `foldServiceLifecycle`). */
  get registry(): Readonly<ServiceLifecycleRegistry> {
    return freeze({
      schemaVersion: SERVICE_LIFECYCLE_API_VERSION,
      services: this.acc ? [summarize(this.serviceId, this.acc)] : [],
    })
  }

  private result(kind: ServiceLifecycleRecord['kind']): LifecycleResult {
    const acc = this.acc
    if (!acc) throw new ServiceLifecycleError('illegal-transition')
    return {
      service: summarize(this.serviceId, acc),
      plan: freeze({
        schemaVersion: SERVICE_LIFECYCLE_API_VERSION,
        intent: INTENT[kind],
        serviceId: this.serviceId,
        generation: acc.generation,
      }),
    }
  }

  private emit(
    kind: ServiceLifecycleRecord['kind'],
    at: string,
    reason?: ServiceFailureReason,
  ): LifecycleResult {
    if (!isInstant(at)) throw new ServiceLifecycleError('invalid-input')
    const record: ServiceLifecycleRecord = {
      schemaVersion: SERVICE_LIFECYCLE_API_VERSION,
      serviceId: this.serviceId,
      kind,
      seq: this.nextSeq,
      at,
      ...(reason === undefined ? {} : { reason }),
    }
    try {
      this.acc = applyRecord(this.acc, record)
    } catch (error) {
      if (error instanceof ServiceLifecycleRegistryError) {
        throw new ServiceLifecycleError('illegal-transition')
      }
      throw error
    }
    this.log.push(record)
    this.nextSeq += 1
    return this.result(kind)
  }

  /**
   * Start (or re-open) the service. Idempotent while live — a `start` on a
   * `starting`/`ready`/`draining` service is a reuse (no new record). From
   * nothing or a terminal phase it opens a fresh `generation`.
   */
  start(at: string): LifecycleResult {
    if (this.acc && !TERMINAL.includes(this.acc.phase)) {
      if (!isInstant(at)) throw new ServiceLifecycleError('invalid-input')
      return this.result('started')
    }
    return this.emit('started', at)
  }

  /** Become ready. Idempotent while already `ready`. */
  serve(at: string): LifecycleResult {
    if (this.acc?.phase === 'ready') {
      if (!isInstant(at)) throw new ServiceLifecycleError('invalid-input')
      return this.result('ready')
    }
    return this.emit('ready', at)
  }

  /** Begin a quiescent drain. Idempotent while already `draining`. */
  drain(at: string): LifecycleResult {
    if (this.acc?.phase === 'draining') {
      if (!isInstant(at)) throw new ServiceLifecycleError('invalid-input')
      return this.result('draining')
    }
    return this.emit('draining', at)
  }

  /**
   * Finalize a clean stop. Requires a prior `drain` (else `illegal-transition`)
   * and a quiesced probe (else `not-quiesced`) — the M1.2 quiescent-disposal
   * contract runs before the service stops. Idempotent while already `stopped`.
   */
  stop(at: string, probe: QuiescenceProbe): LifecycleResult {
    if (this.acc?.phase === 'stopped') {
      if (!isInstant(at)) throw new ServiceLifecycleError('invalid-input')
      return this.result('stopped')
    }
    if (this.acc?.phase !== 'draining') throw new ServiceLifecycleError('illegal-transition')
    if (!isInstant(at)) throw new ServiceLifecycleError('invalid-input')
    if (!probe.isQuiesced()) throw new ServiceLifecycleError('not-quiesced')
    return this.emit('stopped', at)
  }

  /** Fault the service. Idempotent while already `failed` (keeps the first reason). */
  fail(at: string, reason: ServiceFailureReason): LifecycleResult {
    if (this.acc?.phase === 'failed') {
      if (!isInstant(at)) throw new ServiceLifecycleError('invalid-input')
      return this.result('failed')
    }
    return this.emit('failed', at, reason)
  }
}
