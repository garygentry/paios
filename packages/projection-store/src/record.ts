import { parseProtocolEvent, protocolEventSchema, type ProtocolEvent } from '@paios/protocol'
import { z } from 'zod'

export const PROJECTION_STORE_VERSION = 1 as const

export const PROJECTION_STORE_LIMITS = Object.freeze({
  summaries: 4096,
  ingestEvents: 256,
  openApprovals: 64,
  notifications: 128,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type ProjectionStoreFailureCode =
  | 'invalid-source'
  | 'invalid-query'
  | 'source-conflict'
  | 'capacity-exceeded'
  | 'unknown-node'
  | 'wrong-stream'
  | 'stale-source'

export class ProjectionStoreError extends Error {
  override readonly name = 'ProjectionStoreError'

  constructor(readonly code: ProjectionStoreFailureCode) {
    super(code)
  }
}

const idSchema = z.string().regex(ID)
const countSchema = z.number().int().safe().nonnegative()
const seqSchema = z.number().int().safe().nonnegative()
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})

/**
 * A frozen, self-contained cumulative projection of one session's projected
 * event stream. It carries the source revision it was folded from (`sourceSeq`,
 * the highest M2.4 projected-event `seq`) and holds only counts, the last cached
 * state, one timestamp, and IDs — never message text, approval detail, an error
 * body, or any other event payload.
 */
export interface ActivitySummary {
  readonly storeVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly firstSeq: number
  readonly sourceSeq: number
  readonly lastActivityAt: string
  readonly lifecycle: 'open' | 'archived'
  readonly activation: 'cold' | 'live'
  readonly activity?: 'idle' | 'running'
  readonly userMessages: number
  readonly assistantMessages: number
  readonly commands: number
  readonly approvalsRequested: number
  readonly approvalsResolved: number
  readonly openApprovals: number
  readonly errors: number
}

const activitySummaryValueSchema = z.strictObject({
  storeVersion: z.literal(PROJECTION_STORE_VERSION),
  sessionId: idSchema,
  nodeId: idSchema,
  firstSeq: seqSchema,
  sourceSeq: seqSchema,
  lastActivityAt: timestampSchema,
  lifecycle: z.enum(['open', 'archived']),
  activation: z.enum(['cold', 'live']),
  activity: z.enum(['idle', 'running']).optional(),
  userMessages: countSchema,
  assistantMessages: countSchema,
  commands: countSchema,
  approvalsRequested: countSchema,
  approvalsResolved: countSchema,
  openApprovals: countSchema,
  errors: countSchema,
}).superRefine((value, context) => {
  if (value.firstSeq > value.sourceSeq) {
    context.addIssue({ code: 'custom', path: ['sourceSeq'], message: 'sourceSeq before firstSeq' })
  }
  // The cached state mirrors the last session.state event, keeping the protocol
  // live⟺activity invariant (M2.1). No summary can assert live without activity.
  if (value.activation === 'live' && value.activity === undefined) {
    context.addIssue({ code: 'custom', path: ['activity'], message: 'live activity required' })
  }
  if (value.activation === 'cold' && value.activity !== undefined) {
    context.addIssue({ code: 'custom', path: ['activity'], message: 'cold activity forbidden' })
  }
  // Never more open than ever requested in the folded window (openApprovals is a
  // clamped-at-zero running counter, so an outcome seen before its request never
  // pushes it negative).
  if (value.openApprovals > value.approvalsRequested) {
    context.addIssue({ code: 'custom', path: ['openApprovals'], message: 'more open than requested' })
  }
})

export const activitySummarySchema = activitySummaryValueSchema.transform(deepFreeze)

interface SummaryAccumulator {
  firstSeq: number | null
  sourceSeq: number | null
  lastActivityAt: string | null
  lifecycle: 'open' | 'archived'
  activation: 'cold' | 'live'
  activity?: 'idle' | 'running'
  userMessages: number
  assistantMessages: number
  commands: number
  approvalsRequested: number
  approvalsResolved: number
  openApprovals: number
  errors: number
}

function accumulatorFrom(previous: ActivitySummary | null): SummaryAccumulator {
  if (!previous) {
    return {
      firstSeq: null,
      sourceSeq: null,
      lastActivityAt: null,
      lifecycle: 'open',
      activation: 'cold',
      activity: undefined,
      userMessages: 0,
      assistantMessages: 0,
      commands: 0,
      approvalsRequested: 0,
      approvalsResolved: 0,
      openApprovals: 0,
      errors: 0,
    }
  }
  return {
    firstSeq: previous.firstSeq,
    sourceSeq: previous.sourceSeq,
    lastActivityAt: previous.lastActivityAt,
    lifecycle: previous.lifecycle,
    activation: previous.activation,
    activity: previous.activity,
    userMessages: previous.userMessages,
    assistantMessages: previous.assistantMessages,
    commands: previous.commands,
    approvalsRequested: previous.approvalsRequested,
    approvalsResolved: previous.approvalsResolved,
    openApprovals: previous.openApprovals,
    errors: previous.errors,
  }
}

function applyEvent(acc: SummaryAccumulator, event: ProtocolEvent): void {
  switch (event.type) {
    case 'session.state':
      acc.lifecycle = event.data.lifecycle
      acc.activation = event.data.activation
      acc.activity = event.data.activation === 'live' ? event.data.activity : undefined
      break
    case 'message.user':
      acc.userMessages += 1
      break
    case 'message.assistant':
      acc.assistantMessages += 1
      break
    case 'command.outcome':
      acc.commands += 1
      break
    case 'approval.requested':
      acc.approvalsRequested += 1
      acc.openApprovals += 1
      break
    case 'approval.outcome':
      acc.approvalsResolved += 1
      acc.openApprovals = Math.max(0, acc.openApprovals - 1)
      break
    case 'protocol.error':
      acc.errors += 1
      break
  }
}

function freezeSummary(
  acc: SummaryAccumulator,
  ctx: { nodeId: string; sessionId: string },
): ActivitySummary {
  return deepFreeze({
    storeVersion: PROJECTION_STORE_VERSION,
    sessionId: ctx.sessionId,
    nodeId: ctx.nodeId,
    firstSeq: acc.firstSeq!,
    sourceSeq: acc.sourceSeq!,
    lastActivityAt: acc.lastActivityAt!,
    lifecycle: acc.lifecycle,
    activation: acc.activation,
    ...(acc.activity === undefined ? {} : { activity: acc.activity }),
    userMessages: acc.userMessages,
    assistantMessages: acc.assistantMessages,
    commands: acc.commands,
    approvalsRequested: acc.approvalsRequested,
    approvalsResolved: acc.approvalsResolved,
    openApprovals: acc.openApprovals,
    errors: acc.errors,
  })
}

/**
 * The pure, deterministic fold from M2.4 projected events into a cumulative
 * activity summary. Every summary is cumulative from the session's first folded
 * projected event, so a higher-`sourceSeq` summary is a strict superset of a
 * lower one — which is what makes max-`sourceSeq` reconciliation correct and
 * order-independent. Events must belong to `(nodeId, sessionId)` and be strictly
 * increasing in `seq` (projected `seq` is sparse, so contiguity is not required);
 * with a `previous` baseline every event must post-date its `sourceSeq`. No event
 * content is read beyond the discriminant, `seq`, and `occurredAt`.
 */
export function foldActivitySummary(
  previous: ActivitySummary | null,
  events: readonly ProtocolEvent[],
  ctx: { nodeId: string; sessionId: string },
): ActivitySummary {
  if (!ID.test(ctx.nodeId) || !ID.test(ctx.sessionId)) {
    throw new ProjectionStoreError('invalid-source')
  }
  if (previous && (previous.nodeId !== ctx.nodeId || previous.sessionId !== ctx.sessionId)) {
    throw new ProjectionStoreError('wrong-stream')
  }
  if (events.length === 0) {
    if (!previous) throw new ProjectionStoreError('invalid-source')
    return previous
  }
  const acc = accumulatorFrom(previous)
  const baselineSeq = previous ? previous.sourceSeq : -1
  let last = baselineSeq
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!
    if (event.nodeId !== ctx.nodeId || event.sessionId !== ctx.sessionId) {
      throw new ProjectionStoreError('wrong-stream')
    }
    if (previous && index === 0 && event.seq <= previous.sourceSeq) {
      throw new ProjectionStoreError('stale-source')
    }
    if (event.seq <= last) throw new ProjectionStoreError('invalid-source')
    last = event.seq
    if (acc.firstSeq === null) acc.firstSeq = event.seq
    applyEvent(acc, event)
    acc.sourceSeq = event.seq
    acc.lastActivityAt = event.occurredAt
  }
  return freezeSummary(acc, ctx)
}

export interface ProjectionInput {
  readonly storeVersion: 1
  readonly nodeId: string
  readonly sessionId: string
  readonly previous?: ActivitySummary | null
  readonly events: readonly unknown[]
}

const projectionInputSchema = z.strictObject({
  storeVersion: z.literal(PROJECTION_STORE_VERSION),
  nodeId: idSchema,
  sessionId: idSchema,
  previous: activitySummarySchema.nullish(),
  events: z.array(protocolEventSchema).max(PROJECTION_STORE_LIMITS.ingestEvents),
})

/**
 * Project a batch of M2.4 projected events into a cumulative activity summary,
 * validating the input envelope and every event against the protocol contract.
 * This is the single source of truth for a summary: a node reproduces the exact
 * same summary directly from its own projected events with no store present.
 */
export function projectActivitySummary(input: unknown): ActivitySummary {
  const result = projectionInputSchema.safeParse(input)
  if (!result.success) throw new ProjectionStoreError('invalid-source')
  const { nodeId, sessionId, previous, events } = result.data
  return foldActivitySummary(previous ?? null, events, { nodeId, sessionId })
}

/**
 * Parse one already-trusted projected event, re-validating it against the M2.4
 * projected event contract. Exposed so a caller can pre-parse events before
 * folding without importing `@paios/protocol` directly.
 */
export function parseProjectedEvent(input: unknown): ProtocolEvent {
  try {
    return parseProtocolEvent(input)
  } catch {
    throw new ProjectionStoreError('invalid-source')
  }
}

export type SummaryFreshness = 'fresh' | 'stale'

export interface FreshnessOptions {
  readonly now: string
  readonly maxAgeMs: number
}

/**
 * Classify a summary's freshness at `now`, fail-closed. Stale if the last folded
 * activity is future-dated (untrusted) or older than `maxAgeMs`. This is a
 * staleness horizon on a cached observation — never an assertion that the session
 * is currently live, which is node-owned truth surfaced by M2.4.
 */
export function activityFreshnessOf(
  summary: ActivitySummary,
  options: FreshnessOptions,
): SummaryFreshness {
  if (!timestampSchema.safeParse(options.now).success) throw new ProjectionStoreError('invalid-query')
  if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new ProjectionStoreError('invalid-query')
  }
  const age = Date.parse(options.now) - Date.parse(summary.lastActivityAt)
  if (age < 0 || age > options.maxAgeMs) return 'stale'
  return 'fresh'
}

/**
 * Minimal structural view of a node registry: enough to reconcile that a summary
 * maps to a registered node without importing or copying node records.
 * `@paios/node-registry`'s `NodeRegistry` satisfies this shape directly.
 */
export interface NodeResolver {
  has(nodeId: string): boolean
}
