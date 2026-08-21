import { protocolEventSchema, type ApprovalOperation, type ProtocolEvent } from '@paios/protocol'
import { z } from 'zod'
import {
  PROJECTION_STORE_LIMITS,
  PROJECTION_STORE_VERSION,
  ProjectionStoreError,
} from './record.js'

export type { ApprovalOperation }

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * One requested-but-unresolved approval, projected redaction-safely: the opaque
 * approval id needed to respond, the node-owned operation tier (the scope it binds
 * to), and the requested/expiry timestamps. No rationale, parameters, or any event
 * payload — the same redaction class the activity summary already holds.
 */
export interface OpenApproval {
  readonly approvalId: string
  readonly operation: ApprovalOperation
  readonly requestedSeq: number
  readonly requestedAt: string
  readonly expiresAt: string
}

/**
 * A frozen projection of one session's currently-open approvals, folded from the
 * node's own `approval.requested`/`approval.outcome` events and carrying the source
 * revision it reached (`sourceSeq`). Distinct from the count-only `ActivitySummary`
 * so that projection keeps its "no approval id" invariant; this projection carries
 * the bounded per-approval detail the M4.5 surface presents.
 */
export interface OpenApprovalsProjection {
  readonly storeVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly firstSeq: number
  readonly sourceSeq: number
  readonly open: readonly OpenApproval[]
}

const idSchema = z.string().regex(ID)
const seqSchema = z.number().int().safe().nonnegative()
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})
const operationSchema = z.enum([
  'workspace.write',
  'process.execute',
  'network.access',
  'external.effect',
  'repository.publish',
  'service.operate',
])

const openApprovalSchema = z.strictObject({
  approvalId: idSchema,
  operation: operationSchema,
  requestedSeq: seqSchema,
  requestedAt: timestampSchema,
  expiresAt: timestampSchema,
})

const openApprovalsProjectionValueSchema = z.strictObject({
  storeVersion: z.literal(PROJECTION_STORE_VERSION),
  sessionId: idSchema,
  nodeId: idSchema,
  firstSeq: seqSchema,
  sourceSeq: seqSchema,
  open: z.array(openApprovalSchema).max(PROJECTION_STORE_LIMITS.openApprovals),
}).superRefine((value, context) => {
  if (value.firstSeq > value.sourceSeq) {
    context.addIssue({ code: 'custom', path: ['sourceSeq'], message: 'sourceSeq before firstSeq' })
  }
  for (let index = 1; index < value.open.length; index += 1) {
    if (value.open[index]!.requestedSeq <= value.open[index - 1]!.requestedSeq) {
      context.addIssue({ code: 'custom', path: ['open', index], message: 'open not sorted by requestedSeq' })
      break
    }
  }
})

export const openApprovalsProjectionSchema = openApprovalsProjectionValueSchema.transform(deepFreeze)

interface OpenApprovalsAccumulator {
  firstSeq: number | null
  sourceSeq: number | null
  readonly open: Map<string, OpenApproval>
}

function accumulatorFrom(previous: OpenApprovalsProjection | null): OpenApprovalsAccumulator {
  const open = new Map<string, OpenApproval>()
  if (previous) {
    for (const approval of previous.open) open.set(approval.approvalId, approval)
    return { firstSeq: previous.firstSeq, sourceSeq: previous.sourceSeq, open }
  }
  return { firstSeq: null, sourceSeq: null, open }
}

function applyEvent(acc: OpenApprovalsAccumulator, event: ProtocolEvent): void {
  if (event.type === 'approval.requested') {
    if (acc.open.has(event.data.approvalId)) return
    if (acc.open.size >= PROJECTION_STORE_LIMITS.openApprovals) {
      throw new ProjectionStoreError('capacity-exceeded')
    }
    acc.open.set(event.data.approvalId, deepFreeze({
      approvalId: event.data.approvalId,
      operation: event.data.operation,
      requestedSeq: event.seq,
      requestedAt: event.occurredAt,
      expiresAt: event.data.expiresAt,
    }))
  } else if (event.type === 'approval.outcome') {
    acc.open.delete(event.data.approvalId)
  }
}

function freeze(
  acc: OpenApprovalsAccumulator,
  ctx: { nodeId: string; sessionId: string },
): OpenApprovalsProjection {
  const open = [...acc.open.values()].sort((left, right) => left.requestedSeq - right.requestedSeq)
  return deepFreeze({
    storeVersion: PROJECTION_STORE_VERSION,
    sessionId: ctx.sessionId,
    nodeId: ctx.nodeId,
    firstSeq: acc.firstSeq!,
    sourceSeq: acc.sourceSeq!,
    open,
  })
}

/**
 * The pure, deterministic fold from projected events into a session's open-approvals
 * projection. Mirrors `foldActivitySummary`'s stream discipline: events must belong
 * to `(nodeId, sessionId)` and be strictly increasing in `seq`; with a `previous`
 * baseline every event must post-date its `sourceSeq`. Order-independent — the same
 * event set yields the same open set at a given `sourceSeq`, so max-`sourceSeq`
 * reconciliation is correct. Reads no event content beyond the discriminant, `seq`,
 * `occurredAt`, and the redaction-safe approval fields. Fail-closed
 * `capacity-exceeded` past `PROJECTION_STORE_LIMITS.openApprovals`.
 */
export function foldOpenApprovals(
  previous: OpenApprovalsProjection | null,
  events: readonly ProtocolEvent[],
  ctx: { nodeId: string; sessionId: string },
): OpenApprovalsProjection {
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
  }
  return freeze(acc, ctx)
}

export interface OpenApprovalsInput {
  readonly storeVersion: 1
  readonly nodeId: string
  readonly sessionId: string
  readonly previous?: OpenApprovalsProjection | null
  readonly events: readonly unknown[]
}

const openApprovalsInputSchema = z.strictObject({
  storeVersion: z.literal(PROJECTION_STORE_VERSION),
  nodeId: idSchema,
  sessionId: idSchema,
  previous: openApprovalsProjectionSchema.nullish(),
  events: z.array(protocolEventSchema).max(PROJECTION_STORE_LIMITS.ingestEvents),
})

/**
 * Project a batch of projected events into a session's open-approvals projection,
 * validating the input envelope and every event against the protocol contract. The
 * single source of truth: a node reproduces the identical projection directly from
 * its own events with no store present.
 */
export function projectOpenApprovals(input: unknown): OpenApprovalsProjection {
  const result = openApprovalsInputSchema.safeParse(input)
  if (!result.success) throw new ProjectionStoreError('invalid-source')
  const { nodeId, sessionId, previous, events } = result.data
  return foldOpenApprovals(previous ?? null, events, { nodeId, sessionId })
}
