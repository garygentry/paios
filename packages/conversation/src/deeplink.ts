import { ConversationError } from './errors.js'
import { handoffTicketSchema, type HandoffTicket } from './handoff.js'

/**
 * M4.6 — deep links. A deep link is the **URL form of the M4.4 handoff ticket**:
 * session + owning node + reached revision, and nothing more. It carries no caller,
 * credential, endpoint, or event body — it moves no authority and no log, so a lost,
 * stale, or forged link resolves to the same fail-closed routing outcome any device
 * sees, and the node authorizes every command (rules 3, 4, 8; ADR-0003).
 *
 * A cursor-bearing link (`seq` present) is "continue from here"; a bare link
 * (`seq` absent ⇒ `lastAppliedSeq: null`) is "open this session" (cold replay). Both
 * resolve through the same seams a receiver already uses: `parseDeepLink` →
 * `HandoffTicket` → `projectConversationView(sessionId)` + `meetsHandoffFloor`.
 */

export const DEEP_LINK_SCHEME = 'paios' as const

/** A conservative cap so a malformed or padded link is rejected before parsing. */
const MAX_DEEP_LINK_LENGTH = 512

/**
 * Serialize a handoff ticket into a canonical deep link
 * (`paios://session/<sessionId>?node=<nodeId>[&seq=<lastAppliedSeq>]`). The cursor is
 * omitted when `null` (a bare "open session" link). No credential or endpoint is ever
 * encoded — the ticket has none to carry.
 */
export function deepLinkFor(ticket: HandoffTicket): string {
  const url = new URL(`${DEEP_LINK_SCHEME}://session/${encodeURIComponent(ticket.sessionId)}`)
  url.searchParams.set('node', ticket.nodeId)
  if (ticket.lastAppliedSeq !== null) url.searchParams.set('seq', String(ticket.lastAppliedSeq))
  return url.toString()
}

/**
 * Parse a deep link back into a handoff ticket, fail-closed `invalid-deep-link` on a
 * wrong scheme/host, a malformed or oversized URL, an unexpected query parameter, or
 * a value that fails the shared `handoffTicketSchema`. Because it validates through
 * the *same* `strictObject` schema handoff uses, a deep link can carry no field a
 * handoff ticket cannot — a credential or endpoint smuggled into the link is refused,
 * never silently carried.
 */
export function parseDeepLink(input: string): HandoffTicket {
  if (typeof input !== 'string' || input.length === 0 || input.length > MAX_DEEP_LINK_LENGTH) {
    throw new ConversationError('invalid-deep-link')
  }
  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new ConversationError('invalid-deep-link')
  }
  if (url.protocol !== `${DEEP_LINK_SCHEME}:` || url.host !== 'session') {
    throw new ConversationError('invalid-deep-link')
  }

  const path = url.pathname.replace(/^\/+/, '')
  if (path === '' || path.includes('/')) throw new ConversationError('invalid-deep-link')
  const sessionId = decodeURIComponent(path)

  // Only `node` and `seq` are permitted; any other parameter is a fail-closed refusal
  // (a credential/token/endpoint cannot ride along).
  for (const key of url.searchParams.keys()) {
    if (key !== 'node' && key !== 'seq') throw new ConversationError('invalid-deep-link')
  }
  const nodeId = url.searchParams.get('node')
  if (nodeId === null) throw new ConversationError('invalid-deep-link')

  let lastAppliedSeq: number | null = null
  const rawSeq = url.searchParams.get('seq')
  if (rawSeq !== null) {
    if (!/^\d+$/.test(rawSeq)) throw new ConversationError('invalid-deep-link')
    lastAppliedSeq = Number(rawSeq)
  }

  const result = handoffTicketSchema.safeParse({ handoffVersion: 1, sessionId, nodeId, lastAppliedSeq })
  if (!result.success) throw new ConversationError('invalid-deep-link')
  return result.data
}
