import { z } from 'zod'

export const CONNECTION_MANAGER_VERSION = 1 as const

export const CONNECTION_MANAGER_LIMITS = Object.freeze({
  connections: 256,
  subscriptions: 4096,
  subscriptionsPerConnection: 512,
  minBaseDelayMs: 1,
  maxBaseDelayMs: 60_000,
  minFactor: 1,
  maxFactor: 16,
  maxDelayCeilingMs: 3_600_000,
  maxAttemptsCeiling: 1_024,
})

export const DEFAULT_BACKOFF_POLICY: ConnectionBackoffPolicy = Object.freeze({
  baseDelayMs: 1_000,
  factor: 2,
  maxDelayMs: 60_000,
  maxAttempts: 8,
})

// A monotonic, non-negative safe-integer identifier, matching the token shape
// used across the node protocol packages.
const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type ConnectionManagerFailureCode =
  | 'invalid-source'
  | 'invalid-query'
  | 'unknown-node'
  | 'unknown-subscription'
  | 'capacity-exceeded'
  | 'wrong-stream'
  | 'gap'

export class ConnectionManagerError extends Error {
  override readonly name = 'ConnectionManagerError'

  constructor(readonly code: ConnectionManagerFailureCode) {
    super(code)
  }
}

const idSchema = z.string().regex(ID)
const seqSchema = z.number().int().safe().nonnegative()
const cursorSchema = seqSchema.nullable()

/**
 * The reconnect/backoff policy. Every field is bounded so a misconfiguration
 * cannot produce an unbounded schedule or attempt count.
 */
export interface ConnectionBackoffPolicy {
  readonly baseDelayMs: number
  readonly factor: number
  readonly maxDelayMs: number
  readonly maxAttempts: number
}

const backoffPolicySchema = z.strictObject({
  baseDelayMs: z.number().int().min(CONNECTION_MANAGER_LIMITS.minBaseDelayMs).max(CONNECTION_MANAGER_LIMITS.maxBaseDelayMs),
  factor: z.number().min(CONNECTION_MANAGER_LIMITS.minFactor).max(CONNECTION_MANAGER_LIMITS.maxFactor),
  maxDelayMs: z.number().int().min(CONNECTION_MANAGER_LIMITS.minBaseDelayMs).max(CONNECTION_MANAGER_LIMITS.maxDelayCeilingMs),
  maxAttempts: z.number().int().min(1).max(CONNECTION_MANAGER_LIMITS.maxAttemptsCeiling),
}).superRefine((value, context) => {
  if (value.maxDelayMs < value.baseDelayMs) {
    context.addIssue({ code: 'custom', path: ['maxDelayMs'], message: 'maxDelayMs below baseDelayMs' })
  }
})

export function normalizeBackoffPolicy(input: unknown): ConnectionBackoffPolicy {
  const result = backoffPolicySchema.safeParse(input)
  if (!result.success) throw new ConnectionManagerError('invalid-source')
  return deepFreeze({ ...result.data })
}

/**
 * Pure, deterministic backoff delay for a 1-based attempt:
 * `min(maxDelayMs, baseDelayMs * factor^(attempt-1))`, integer milliseconds,
 * no jitter. Attempts past `maxAttempts` are rejected — the caller treats an
 * exhausted connection as terminal-transient, never as a lifecycle signal.
 */
export function computeBackoffDelay(policy: ConnectionBackoffPolicy, attempt: number): number {
  const normalized = normalizeBackoffPolicy(policy)
  if (!Number.isSafeInteger(attempt) || attempt < 1 || attempt > normalized.maxAttempts) {
    throw new ConnectionManagerError('invalid-query')
  }
  const raw = normalized.baseDelayMs * normalized.factor ** (attempt - 1)
  const bounded = Math.min(normalized.maxDelayMs, raw)
  return Math.max(normalized.baseDelayMs, Math.floor(bounded))
}

/**
 * An injected monotonic clock. `now()` returns non-negative milliseconds. The
 * package never reads a wall clock or sets a timer; the driver advances time.
 */
export interface Clock {
  now(): number
}

/**
 * Minimal structural view of a node registry: enough to reconcile that a
 * connection maps to a registered node without importing or copying node
 * records. `@paios/node-registry`'s `NodeRegistry` satisfies this shape directly.
 */
export interface NodeResolver {
  has(nodeId: string): boolean
}

/**
 * The envelope of an M2.4 session-stream batch: the half-open range
 * `(afterSeq, throughSeq]` it covers for one `(nodeId, sessionId)` stream. A
 * real `@paios/session-stream` `SessionEventBatch` satisfies this shape; the
 * manager advances a cursor from the envelope alone and never reads event
 * content. Structural, so the package carries no session-stream dependency.
 */
export interface AppliedBatch {
  readonly nodeId: string
  readonly sessionId: string
  readonly afterSeq: number | null
  readonly throughSeq: number | null
  readonly caughtUp?: boolean
}

// A non-strict object so a full M2.4 `SessionEventBatch` (with its
// `protocolVersion`, `type`, `events`, etc.) is accepted — but every field
// beyond the envelope is stripped, so no event content, message text, or
// approval can enter manager state.
export const appliedBatchSchema = z.object({
  nodeId: idSchema,
  sessionId: idSchema,
  afterSeq: cursorSchema,
  throughSeq: cursorSchema,
  caughtUp: z.boolean().optional(),
}).superRefine((value, context) => {
  if (value.afterSeq !== null && value.throughSeq === null) {
    context.addIssue({ code: 'custom', path: ['throughSeq'], message: 'cursor regressed' })
  }
  if (value.afterSeq !== null && value.throughSeq !== null && value.throughSeq < value.afterSeq) {
    context.addIssue({ code: 'custom', path: ['throughSeq'], message: 'cursor regressed' })
  }
})

/**
 * A resume request the driver feeds into M2.4: `afterSeq` is the subscription's
 * last-applied sequence (`null` for from-scratch). Reconnect resumes here.
 */
export interface ResumeRequest {
  readonly nodeId: string
  readonly sessionId: string
  readonly afterSeq: number | null
}

/** The connect intent the manager hands to the transport seam. */
export interface ConnectRequest {
  readonly nodeId: string
  readonly resume: readonly ResumeRequest[]
}

/**
 * The injected transport seam. The manager calls `open` when an attempt is due;
 * the implementation performs the (already-authenticated) I/O and reports the
 * outcome back through `ConnectionManager.recordConnected` /
 * `recordDisconnected`. It MUST NOT re-enter the manager synchronously inside
 * `open`. The package opens no socket itself.
 */
export interface ConnectionTransport {
  open(request: ConnectRequest): void
}

export type ConnectionPhase = 'connecting' | 'connected' | 'backoff' | 'exhausted'

export interface ConnectionState {
  readonly version: 1
  readonly nodeId: string
  readonly phase: ConnectionPhase
  readonly attempt: number
  readonly nextAttemptAtMs?: number
  readonly lastContactAtMs?: number
  readonly subscriptions: number
}

export interface SubscriptionState {
  readonly version: 1
  readonly nodeId: string
  readonly sessionId: string
  readonly lastAppliedSeq: number | null
  readonly caughtUp: boolean
}

export type ConnectionFreshness = 'fresh' | 'stale'

export interface FreshnessOptions {
  readonly nowMs: number
  readonly maxAgeMs: number
}

/**
 * Classify a connection's freshness at `nowMs`, fail-closed. Stale unless the
 * connection is `connected`, has a recorded contact, and that contact is neither
 * future-dated nor older than `maxAgeMs`. This is never an assertion that a
 * session is live — that is node-owned truth surfaced by M2.4.
 */
export function connectionFreshnessOf(
  state: ConnectionState,
  options: FreshnessOptions,
): ConnectionFreshness {
  if (!Number.isSafeInteger(options.nowMs) || options.nowMs < 0
    || !Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new ConnectionManagerError('invalid-query')
  }
  if (state.phase !== 'connected' || state.lastContactAtMs === undefined) return 'stale'
  const age = options.nowMs - state.lastContactAtMs
  if (age < 0 || age > options.maxAgeMs) return 'stale'
  return 'fresh'
}

export { deepFreeze as freezeState }
