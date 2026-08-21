import type { ApprovalOperation } from '@paios/projection-store'
import { ConversationError } from './errors.js'
import type { ControlReason } from './gate.js'
import type { Breakpoint } from './layout.js'
import type { NotificationFeed } from './notification.js'
import type { ApprovalCard, ApprovalSurface } from './approval.js'
import type { ControlState, ConversationView } from './view.js'

export type { ControlReason }

/**
 * The comfortable touch-target edge in CSS pixels (WCAG 2.5.5). The accessibility view
 * declares it as an invariant every operable affordance meets; a real renderer honors
 * it. Sizing lives in CSS, so this is the one value the pure contract can carry.
 */
export const MIN_TOUCH_TARGET_PX = 44 as const

/** WCAG landmark role for a layout region. */
export type LandmarkRole = 'main' | 'navigation' | 'complementary' | 'form'
/** Every conversation affordance is a button (no hover-only or pointer-only gesture). */
export type ControlRole = 'button'
/** ARIA live-region politeness for the single announcement channel. */
export type Politeness = 'polite' | 'assertive'

/** The four layout regions the slot topology declares (mirrors `LayoutPlan`). */
export type LandmarkId = 'conversation' | 'composer' | 'sidebar' | 'details'
/** The five dispatch affordances (mirrors `ConversationView.controls` + the approval pair). */
export type ControlId = 'prompt' | 'steer' | 'interrupt' | 'approve' | 'deny'

/** What the live-region message is about — the salient state a screen reader is told. */
export type A11yAnnouncementKind =
  | 'unknown-session'
  | 'degraded'
  | 'approval'
  | 'failure'
  | 'reconnecting'
  | 'catching-up'
  | 'completion'
  | 'working'

/**
 * One layout region as a screen-reader landmark. `onPrimaryAxis` is false for a region
 * the responsive layout defers to an off-axis disclosure (a compact drawer/sheet), which
 * a screen reader reaches after the primary conversation content.
 */
export interface Landmark {
  readonly id: LandmarkId
  readonly role: LandmarkRole
  /** Redaction-safe region name — a fixed label, never session content. */
  readonly accessibleName: string
  readonly onPrimaryAxis: boolean
}

/**
 * One focusable control as an accessible node. `operable` is the identical gate for
 * keyboard (Enter/Space) and touch (tap) — exactly the M4.3 `ControlState.enabled`, so
 * the accessible surface can never expose an operable-but-undispatchable affordance. A
 * disabled control stays `focusable` (aria-disabled) so assistive tech announces *why*
 * it is unavailable via `disabledReason`.
 */
export interface A11yControl {
  readonly id: ControlId
  readonly role: ControlRole
  /** Redaction-safe: an action verb plus, for an approval, the operation tier. Never a body. */
  readonly accessibleName: string
  readonly focusable: boolean
  readonly operable: boolean
  readonly disabledReason?: ControlReason
  /** For `approve`/`deny`: which pending approval (0-based), so simultaneous approvals get stable ids. */
  readonly ordinal?: number
}

/** The single ARIA live-region message for the surface's most salient state. */
export interface A11yAnnouncement {
  readonly politeness: Politeness
  readonly kind: A11yAnnouncementKind
  /** Redaction-safe: a fixed phrase, with the operation tier the only variable substring. */
  readonly message: string
}

/**
 * One session's accessibility surface as a bounded, presentation-neutral view-model — the
 * M4.8 contract. It is a **projection of the already-projected `ConversationView`** (and
 * optional `NotificationFeed`): the responsive focus order, keyboard/touch operability,
 * ARIA landmark roles, redaction-safe accessible names, and one screen-reader
 * announcement. It re-derives no routing, freshness, or gating — a control is operable
 * exactly when the M4.3 control is enabled — so the accessible surface cannot diverge
 * from the dispatchable one (rule 8). It holds no authority: no grant, no dispatch, no
 * caller. Every field is an id, enum, count, or fixed label — no message/approval body,
 * event payload, credential, fingerprint, address, `requestId`, or `approvalId` (rule 8).
 */
export interface AccessibilityView {
  readonly conversationVersion: 1
  readonly sessionId: string
  /** The owning node, or `''` when the session is unknown (no owner). */
  readonly nodeId: string
  readonly breakpoint: Breakpoint
  readonly minTouchTargetPx: typeof MIN_TOUCH_TARGET_PX
  /** Region structure and reading order at this viewport. */
  readonly landmarks: readonly Landmark[]
  /** The keyboard tab sequence, reflecting an approval composer-takeover. */
  readonly focusOrder: readonly A11yControl[]
  /** Present when the surface must move focus (approval composer-takeover): the target control. */
  readonly managedFocus?: ControlId
  /** The single live-region message; absent ⇒ nothing salient to announce. */
  readonly announcement?: A11yAnnouncement
}

const CONVERSATION_LANDMARK: Landmark = Object.freeze({
  id: 'conversation',
  role: 'main',
  accessibleName: 'Conversation',
  onPrimaryAxis: true,
})

function controlNode(
  id: ControlId,
  accessibleName: string,
  state: ControlState,
  ordinal?: number,
): A11yControl {
  return Object.freeze({
    id,
    role: 'button',
    accessibleName,
    focusable: true,
    operable: state.enabled,
    ...(state.enabled ? {} : state.reason !== undefined ? { disabledReason: state.reason } : {}),
    ...(ordinal !== undefined ? { ordinal } : {}),
  })
}

function approvalControls(surface: ApprovalSurface): A11yControl[] {
  const nodes: A11yControl[] = []
  surface.pending.forEach((card: ApprovalCard, ordinal: number) => {
    nodes.push(controlNode('approve', `Approve ${card.operation}`, card.respond.approve, ordinal))
    nodes.push(controlNode('deny', `Deny ${card.operation}`, card.respond.deny, ordinal))
  })
  return nodes
}

function landmarksFor(view: ConversationView): Landmark[] {
  const { layout } = view
  const composer: Landmark = Object.freeze({
    id: 'composer',
    role: 'form',
    accessibleName: 'Message composer',
    onPrimaryAxis: true,
  })
  const sidebar: Landmark = Object.freeze({
    id: 'sidebar',
    role: 'navigation',
    accessibleName: 'Sessions',
    onPrimaryAxis: layout.sidebar !== 'drawer',
  })
  const details: Landmark = Object.freeze({
    id: 'details',
    role: 'complementary',
    accessibleName: 'Details',
    onPrimaryAxis: layout.details === 'panel',
  })
  // Conversation leads (always primary); the composer follows; secondary regions last,
  // with any off-axis disclosure sorted after the inline ones (its reading position).
  const secondary = [sidebar, details].sort(
    (a, b) => Number(b.onPrimaryAxis) - Number(a.onPrimaryAxis),
  )
  return [CONVERSATION_LANDMARK, composer, ...secondary]
}

function announcementFor(view: ConversationView, feed: NotificationFeed | undefined): A11yAnnouncement | undefined {
  const say = (politeness: Politeness, kind: A11yAnnouncementKind, message: string): A11yAnnouncement =>
    Object.freeze({ politeness, kind, message })

  if (view.nodeId === '') return say('assertive', 'unknown-session', 'Session unavailable')
  if (view.notice === 'unreachable') return say('assertive', 'degraded', 'Node unreachable')
  if (view.notice === 'stale') return say('assertive', 'degraded', 'Session data is stale')
  if (view.notice === 'archived') return say('assertive', 'degraded', 'Session archived')

  const pending = view.approvals.pending[0]
  if (view.approvals.open > 0 && pending !== undefined) {
    return say('assertive', 'approval', `Approval needed: ${pending.operation as ApprovalOperation}`)
  }
  if (feed !== undefined && feed.byKind.failure > 0) return say('assertive', 'failure', 'A command failed')

  if (view.progress === 'reconnecting') return say('polite', 'reconnecting', 'Reconnecting')
  if (view.progress === 'catching-up') return say('polite', 'catching-up', 'Catching up')
  if (feed !== undefined && feed.byKind.completion > 0) return say('polite', 'completion', 'A command completed')
  if (view.progress === 'running') return say('polite', 'working', 'Working')
  return undefined
}

/**
 * Project one session's accessibility view from the conversation view and, optionally, its
 * notification feed. Pure and total; the only throw is fail-closed `invalid-query` when a
 * supplied `feed` names a different session or node than `view` (never blend two
 * sessions' state).
 *
 * Unknown session (`view.nodeId === ''`) ⇒ a conversation-only landmark, an empty focus
 * order, and an `unknown-session` announcement — the UI exposes nothing to operate on a
 * session it cannot resolve. Otherwise the focus order is `[prompt, steer, interrupt,
 * ...approval pairs]`, except under an approval composer-takeover (phone/tablet with an
 * open approval), where the commandeered `prompt` drops out, the `approve`/`deny` pairs
 * lead, and `managedFocus` moves focus into the approval (rule 7).
 */
export function projectAccessibilityView(
  view: ConversationView,
  feed?: NotificationFeed,
): AccessibilityView {
  if (feed !== undefined && (feed.sessionId !== view.sessionId || feed.nodeId !== view.nodeId)) {
    throw new ConversationError('invalid-query')
  }

  const breakpoint = view.layout.breakpoint

  if (view.nodeId === '') {
    return Object.freeze({
      conversationVersion: view.conversationVersion,
      sessionId: view.sessionId,
      nodeId: '',
      breakpoint,
      minTouchTargetPx: MIN_TOUCH_TARGET_PX,
      landmarks: Object.freeze([CONVERSATION_LANDMARK]) as readonly Landmark[],
      focusOrder: Object.freeze([]) as readonly A11yControl[],
      announcement: announcementFor(view, feed),
    })
  }

  const takeover = view.approvals.presentation === 'composer-takeover' && view.approvals.open > 0

  const prompt = controlNode('prompt', 'Send', view.controls.prompt)
  const steer = controlNode('steer', 'Steer', view.controls.steer)
  const interrupt = controlNode('interrupt', 'Interrupt', view.controls.interrupt)
  const approvals = approvalControls(view.approvals)

  // Composer-takeover: the approval commandeers the docked composer, so `prompt` (send)
  // drops out and the approval leads; the turn controls (steer/interrupt) stay reachable.
  const focusOrder: A11yControl[] = takeover
    ? [...approvals, steer, interrupt]
    : [prompt, steer, interrupt, ...approvals]

  const announcement = announcementFor(view, feed)

  return Object.freeze({
    conversationVersion: view.conversationVersion,
    sessionId: view.sessionId,
    nodeId: view.nodeId,
    breakpoint,
    minTouchTargetPx: MIN_TOUCH_TARGET_PX,
    landmarks: Object.freeze(landmarksFor(view)) as readonly Landmark[],
    focusOrder: Object.freeze(focusOrder) as readonly A11yControl[],
    ...(takeover ? { managedFocus: 'approve' as ControlId } : {}),
    ...(announcement !== undefined ? { announcement } : {}),
  })
}
