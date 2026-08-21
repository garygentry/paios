import { z } from 'zod'
import { ConversationError } from './errors.js'
import type { ConversationView } from './view.js'

export const HANDOFF_VERSION = 1 as const

/**
 * A portable, bounded, credential-free ticket that lets a user continue a session
 * on another device. It carries **only** the session identity, its authoritative
 * owning node (M3.2), and the revision the sending device had reached — the exact
 * references a receiver needs to open the same session and resume with no gap or
 * duplicate (M2.4). No caller, credential, endpoint, or event body: handoff moves
 * no authority and no session log, so a stale or stolen ticket resolves to the same
 * fail-closed routing outcomes any device sees, and the node still authorizes every
 * command (rules 3, 4, 8; ADR-0003).
 */
export interface HandoffTicket {
  readonly handoffVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  /** The last event revision the sending device had applied; `null` if it had none. */
  readonly lastAppliedSeq: number | null
}

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const idSchema = z.string().regex(ID)

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * A `strictObject` that rejects any extra field, so a credential/token/endpoint
 * leaking into a ticket is a fail-closed `invalid-handoff`, never silently carried.
 */
const handoffTicketSchema = z.strictObject({
  handoffVersion: z.literal(HANDOFF_VERSION),
  sessionId: idSchema,
  nodeId: idSchema,
  lastAppliedSeq: z.number().int().safe().nonnegative().nullable(),
}).transform(value => deepFreeze(value))

export { handoffTicketSchema }

/** Parse and freeze a handoff ticket; fail-closed `invalid-handoff` on any malformed or extra field. */
export function parseHandoffTicket(input: unknown): HandoffTicket {
  const result = handoffTicketSchema.safeParse(input)
  if (!result.success) throw new ConversationError('invalid-handoff')
  return result.data
}

/**
 * Produce a handoff ticket from a device's current conversation view. Returns
 * `undefined` when the session is unresolved (no owner) — there is nothing to hand
 * off. The reached revision is the device's own reconnect cursor
 * (`resume.lastAppliedSeq`, M4.3), or `null` if it has applied nothing yet.
 */
export function deriveHandoff(view: ConversationView): HandoffTicket | undefined {
  if (view.nodeId === '' || view.notice === 'unknown-session') return undefined
  return Object.freeze({
    handoffVersion: HANDOFF_VERSION,
    sessionId: view.sessionId,
    nodeId: view.nodeId,
    lastAppliedSeq: view.resume?.lastAppliedSeq ?? null,
  })
}

/**
 * Whether a receiving device has caught up to at least the revision the handing-off
 * device had reached — the cross-device continuity floor (no gap in the human
 * sense: "I see everything you saw"). A receiver picks its own subscription
 * `afterSeq` from what it already holds (`null` to cold-replay a fresh session, its
 * own cursor to resume a warm one), folds the node's one event order (idempotent,
 * order-independent — M3.4), and confirms this floor. The ticket's cursor is a
 * floor to reach, never the receiver's `afterSeq`: handing a fresh device the
 * sender's cursor would skip the history before it.
 */
export function meetsHandoffFloor(ticket: HandoffTicket, sourceSeq: number | null): boolean {
  if (ticket.lastAppliedSeq === null) return true
  if (sourceSeq === null) return false
  return sourceSeq >= ticket.lastAppliedSeq
}
