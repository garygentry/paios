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
 * The three notification categories the M4.7 adapter surfaces out of band: a unit of
 * node-owned work finished, an approval decision is needed, or something failed.
 */
export type NotificationKind = 'completion' | 'approval' | 'failure'

/**
 * One redacted notification, derived from a single node-owned terminal event. It is
 * the one paios datum designed to cross the authenticated boundary into an out-of-band
 * channel, so it carries **nothing actionable**: the session + node it belongs to, the
 * source event `seq` (its stable, idempotent id), the kind, the event timestamp, and —
 * for an `approval` only — the operation tier (the M4.5 redaction class). No message
 * body, tool output, error body/code/reason, credential, or address (docs/security.md:
 * "notifications are redacted"). Acting on it means opening the session, where the node
 * re-authorizes every command — so a leaked, stale, or forged notification grants
 * nothing.
 */
export interface Notification {
  readonly notificationVersion: 1
  readonly nodeId: string
  readonly sessionId: string
  readonly seq: number
  readonly kind: NotificationKind
  readonly occurredAt: string
  readonly operation?: ApprovalOperation
}

/**
 * A frozen projection of one session's most-recent notifications, folded from the
 * node's own terminal events and carrying the source revision it reached
 * (`sourceSeq`). Distinct from the count-only `ActivitySummary` (which discards the
 * discrete completion/approval/failure kinds) and from the open-approvals projection.
 * `notifications` is a bounded tray — the most-recent `PROJECTION_STORE_LIMITS.notifications`
 * by `seq`, ascending — so a long session keeps its latest signals without growing
 * unbounded.
 */
export interface NotificationsProjection {
  readonly storeVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly firstSeq: number
  readonly sourceSeq: number
  readonly notifications: readonly Notification[]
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
const kindSchema = z.enum(['completion', 'approval', 'failure'])

const notificationSchema = z.strictObject({
  notificationVersion: z.literal(1),
  nodeId: idSchema,
  sessionId: idSchema,
  seq: seqSchema,
  kind: kindSchema,
  occurredAt: timestampSchema,
  operation: operationSchema.optional(),
}).superRefine((value, context) => {
  // The operation tier rides only on an approval notification; no other kind carries
  // it, so a completion/failure can never smuggle a scope.
  if (value.kind === 'approval' && value.operation === undefined) {
    context.addIssue({ code: 'custom', path: ['operation'], message: 'approval operation required' })
  }
  if (value.kind !== 'approval' && value.operation !== undefined) {
    context.addIssue({ code: 'custom', path: ['operation'], message: 'operation forbidden' })
  }
})

const notificationsProjectionValueSchema = z.strictObject({
  storeVersion: z.literal(PROJECTION_STORE_VERSION),
  sessionId: idSchema,
  nodeId: idSchema,
  firstSeq: seqSchema,
  sourceSeq: seqSchema,
  notifications: z.array(notificationSchema).max(PROJECTION_STORE_LIMITS.notifications),
}).superRefine((value, context) => {
  if (value.firstSeq > value.sourceSeq) {
    context.addIssue({ code: 'custom', path: ['sourceSeq'], message: 'sourceSeq before firstSeq' })
  }
  for (let index = 0; index < value.notifications.length; index += 1) {
    const notification = value.notifications[index]!
    if (notification.seq < value.firstSeq || notification.seq > value.sourceSeq) {
      context.addIssue({ code: 'custom', path: ['notifications', index], message: 'seq out of window' })
      break
    }
    if (index > 0 && notification.seq <= value.notifications[index - 1]!.seq) {
      context.addIssue({ code: 'custom', path: ['notifications', index], message: 'not sorted by seq' })
      break
    }
  }
})

export const notificationsProjectionSchema = notificationsProjectionValueSchema.transform(deepFreeze)

/**
 * Map one node-owned event to the notification it produces, or `null` when the event
 * is not notification-worthy. Reads only the discriminant and the terminal outcome
 * enum — never a body. A `failure` carries the `failure` kind only; the outcome
 * sub-type, error code, and body are deliberately dropped.
 */
function notificationFor(event: ProtocolEvent, ctx: { nodeId: string; sessionId: string }): Notification | null {
  const make = (kind: NotificationKind, operation?: ApprovalOperation): Notification => deepFreeze({
    notificationVersion: 1,
    nodeId: ctx.nodeId,
    sessionId: ctx.sessionId,
    seq: event.seq,
    kind,
    occurredAt: event.occurredAt,
    ...(operation !== undefined ? { operation } : {}),
  })
  switch (event.type) {
    case 'command.outcome':
      if (event.data.outcome === 'completed') return make('completion')
      if (event.data.outcome === 'rejected' || event.data.outcome === 'conflict') return make('failure')
      return null // 'accepted' — not terminal
    case 'approval.requested':
      return make('approval', event.data.operation)
    case 'approval.outcome':
      if (event.data.outcome === 'expired' || event.data.outcome === 'unavailable') return make('failure')
      return null // approved / denied / cancelled — a resolved decision, not an alert
    case 'protocol.error':
      return make('failure')
    default:
      return null // session.state, message.user, message.assistant
  }
}

interface NotificationsAccumulator {
  firstSeq: number | null
  sourceSeq: number | null
  readonly notifications: Notification[]
}

function accumulatorFrom(previous: NotificationsProjection | null): NotificationsAccumulator {
  if (previous) {
    return { firstSeq: previous.firstSeq, sourceSeq: previous.sourceSeq, notifications: [...previous.notifications] }
  }
  return { firstSeq: null, sourceSeq: null, notifications: [] }
}

function freeze(
  acc: NotificationsAccumulator,
  ctx: { nodeId: string; sessionId: string },
): NotificationsProjection {
  // Bounded tray: keep the most-recent-N by seq. Notification seqs are strictly
  // increasing across the stream, so drop-oldest is order-independent — an incremental
  // fold keeps the identical tail as a whole-stream fold.
  const notifications = acc.notifications.length > PROJECTION_STORE_LIMITS.notifications
    ? acc.notifications.slice(acc.notifications.length - PROJECTION_STORE_LIMITS.notifications)
    : acc.notifications
  return deepFreeze({
    storeVersion: PROJECTION_STORE_VERSION,
    sessionId: ctx.sessionId,
    nodeId: ctx.nodeId,
    firstSeq: acc.firstSeq!,
    sourceSeq: acc.sourceSeq!,
    notifications,
  })
}

/**
 * The pure, deterministic fold from projected events into a session's notifications
 * projection. Mirrors `foldOpenApprovals`'s stream discipline: events must belong to
 * `(nodeId, sessionId)` and be strictly increasing in `seq`; with a `previous`
 * baseline every event must post-date its `sourceSeq`. Order-independent — the same
 * event set yields the same tray at a given `sourceSeq`, so max-`sourceSeq`
 * reconciliation is correct. Reads no event content beyond the discriminant, `seq`,
 * `occurredAt`, the terminal outcome enum, and (approvals) the operation tier.
 */
export function foldNotifications(
  previous: NotificationsProjection | null,
  events: readonly ProtocolEvent[],
  ctx: { nodeId: string; sessionId: string },
): NotificationsProjection {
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
    const notification = notificationFor(event, ctx)
    if (notification !== null) acc.notifications.push(notification)
    acc.sourceSeq = event.seq
  }
  return freeze(acc, ctx)
}

export interface NotificationsInput {
  readonly storeVersion: 1
  readonly nodeId: string
  readonly sessionId: string
  readonly previous?: NotificationsProjection | null
  readonly events: readonly unknown[]
}

const notificationsInputSchema = z.strictObject({
  storeVersion: z.literal(PROJECTION_STORE_VERSION),
  nodeId: idSchema,
  sessionId: idSchema,
  previous: notificationsProjectionSchema.nullish(),
  events: z.array(protocolEventSchema).max(PROJECTION_STORE_LIMITS.ingestEvents),
})

/**
 * Project a batch of projected events into a session's notifications projection,
 * validating the input envelope and every event against the protocol contract. The
 * single source of truth: a node reproduces the identical projection directly from its
 * own events with no store present.
 */
export function projectNotifications(input: unknown): NotificationsProjection {
  const result = notificationsInputSchema.safeParse(input)
  if (!result.success) throw new ProjectionStoreError('invalid-source')
  const { nodeId, sessionId, previous, events } = result.data
  return foldNotifications(previous ?? null, events, { nodeId, sessionId })
}
