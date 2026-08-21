import type { Notification, NotificationKind } from '@paios/projection-store'
import {
  projectConnectionStatus,
  projectSessionNav,
  projectSessionNotifications,
  type CommandOptions,
  type UiRuntimeViews,
} from '@paios/ui-runtime'
import { CONVERSATION_VERSION, ConversationError } from './errors.js'
import { requireClock } from './gate.js'

export type { Notification, NotificationKind }

/**
 * One session's notification feed as a bounded, redaction-safe, delivery-ready
 * view-model — the M4.7 **adapter**. It turns the node-owned notifications projection
 * into what a shell hands to an out-of-band channel (in the later assembly, an OS/Web
 * Push message): the notifications a device has not yet surfaced, past its
 * acknowledgment cursor. Every field is an id, enum, count, or timestamp — no message
 * body, error detail, credential, fingerprint, or address (rule 8; docs/security.md).
 *
 * It holds **no authority**: no grant, no dispatch, no caller. Acting on a
 * notification means opening the session, where the node re-authorizes every command
 * (rule 3; ADR-0003/0004), so the feed is safe to deliver even outside the
 * authenticated in-app surface.
 */
export interface NotificationFeed {
  readonly conversationVersion: 1
  readonly sessionId: string
  /** The owning node, or `''` when the session is unknown (no owner). */
  readonly nodeId: string
  /** The highest `seq` this device has already surfaced; `null` if it has surfaced none. */
  readonly acknowledgedSeq: number | null
  /** Notifications with `seq > acknowledgedSeq`, seq-ascending — what to deliver now. */
  readonly unseen: readonly Notification[]
  readonly unseenCount: number
  /** Per-kind counts over `unseen`. */
  readonly byKind: {
    readonly completion: number
    readonly approval: number
    readonly failure: number
  }
  /**
   * True when the feed may be incomplete and the shell must re-derive from the node
   * cursor before trusting it: the owning node's connection is not fresh (a suspended/
   * backgrounded app whose tray may lag the node), or the session is unknown. The
   * already-folded `unseen` notifications remain valid to deliver (rules 3, 7, 8).
   */
  readonly mustRederive: boolean
}

const EMPTY_BY_KIND = Object.freeze({ completion: 0, approval: 0, failure: 0 })

function emptyFeed(sessionId: string, nodeId: string, acknowledgedSeq: number | null, mustRederive: boolean): NotificationFeed {
  return Object.freeze({
    conversationVersion: CONVERSATION_VERSION,
    sessionId,
    nodeId,
    acknowledgedSeq,
    unseen: Object.freeze([]) as readonly Notification[],
    unseenCount: 0,
    byKind: EMPTY_BY_KIND,
    mustRederive,
  })
}

/**
 * Project one session's notification feed from the node-owned notifications projection
 * and a device's acknowledgment cursor. Pure and deterministic; fail-closed
 * `invalid-query` on a malformed clock or a bad `acknowledgedSeq` (must be `null` or a
 * nonnegative safe integer).
 *
 * `unseen` is exactly the projected notifications with `seq > acknowledgedSeq`. Because
 * a notification's id is its source `seq` and the projection is rebuildable from node
 * events, an M2.4 reconnect replay never re-delivers an acknowledged notification —
 * idempotent delivery across suspension/reconnect (rule 7). Unknown session ⇒ an empty
 * feed; a not-fresh connection ⇒ `mustRederive` (the tray may lag the node), while the
 * notifications already folded stay valid to deliver.
 */
export function projectNotificationFeed(
  views: UiRuntimeViews,
  sessionId: string,
  options: CommandOptions,
  acknowledgedSeq: number | null,
): NotificationFeed {
  requireClock(options)
  if (acknowledgedSeq !== null && (!Number.isSafeInteger(acknowledgedSeq) || acknowledgedSeq < 0)) {
    throw new ConversationError('invalid-query')
  }

  const nav = projectSessionNav(views, sessionId, options)
  if (nav === undefined) return emptyFeed(sessionId, '', acknowledgedSeq, true)

  const nodeId = nav.nodeId
  const connectionFresh = (projectConnectionStatus(views, nodeId, options)?.freshness ?? 'stale') === 'fresh'
  const mustRederive = !connectionFresh

  const projection = projectSessionNotifications(views, sessionId)
  if (projection === undefined) return emptyFeed(sessionId, nodeId, acknowledgedSeq, mustRederive)

  const unseen = acknowledgedSeq === null
    ? projection.notifications
    : projection.notifications.filter(notification => notification.seq > acknowledgedSeq)

  const byKind = { completion: 0, approval: 0, failure: 0 }
  for (const notification of unseen) byKind[notification.kind] += 1

  return Object.freeze({
    conversationVersion: CONVERSATION_VERSION,
    sessionId,
    nodeId,
    acknowledgedSeq,
    unseen: Object.freeze([...unseen]) as readonly Notification[],
    unseenCount: unseen.length,
    byKind: Object.freeze(byKind),
    mustRederive,
  })
}
