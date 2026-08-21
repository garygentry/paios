import type { ApprovalOperation, OpenApproval } from '@paios/projection-store'
import {
  projectConnectionStatus,
  projectSessionApprovals,
  projectSessionNav,
  type CallerContext,
  type CommandOptions,
  type UiRuntimeViews,
} from '@paios/ui-runtime'
import {
  reasonOf,
  requireClock,
  routingBase,
  type ControlState,
} from './gate.js'
import { layoutFor, type Viewport } from './layout.js'

export type { ApprovalOperation }

/**
 * How the approval commandeers the frame at this width. Compact/regular take over
 * the docked composer so a phone user acts without hunting (the stock
 * `dsh-client-ui-conversation` composer-takeover, ADR-0005); expanded shows it in a
 * side panel.
 */
export type ApprovalPresentation = 'composer-takeover' | 'inline-panel'

/**
 * One in-flight approval as a bounded, redaction-safe, touch-friendly card. Every
 * field is an opaque id, an operation enum, or a timestamp/horizon — never an
 * approval body, event payload, credential, or address (rule 8). `respond` is gated
 * by the **same** `planCommand(approval.respond)` seam the UI dispatches through, so
 * an enabled affordance is always dispatchable; the surface plans, the node decides.
 */
export interface ApprovalCard {
  readonly approvalId: string
  /** The scope tier the grant binds to (docs/security.md). No finer node-owned resource exists. */
  readonly operation: ApprovalOperation
  readonly requestedAt: string
  readonly expiresAt: string
  /** `expiresAt - now`. A staleness horizon on the node-issued expiry, never a liveness claim. May be ≤ 0. */
  readonly expiresInMs: number
  /** `expiresInMs <= 0` at `now`. The node still enforces expiry; this only gates the affordance. */
  readonly expired: boolean
  readonly respond: {
    readonly approve: ControlState
    readonly deny: ControlState
  }
}

/**
 * One session's in-flight approvals as a bounded, presentation-neutral surface. It
 * carries the open count, the per-width touch presentation, and the redaction-safe
 * pending cards. Embedded on `ConversationView.approvals` and exported standalone.
 */
export interface ApprovalSurface {
  readonly open: number
  readonly presentation: ApprovalPresentation
  readonly pending: readonly ApprovalCard[]
}

function presentationFor(viewport: Viewport): ApprovalPresentation {
  return layoutFor(viewport).breakpoint === 'expanded' ? 'inline-panel' : 'composer-takeover'
}

const EMPTY = (presentation: ApprovalPresentation): ApprovalSurface =>
  Object.freeze({ open: 0, presentation, pending: Object.freeze([]) as readonly ApprovalCard[] })

/**
 * Project one session's approval surface: the node-owned open approvals (operation
 * tier, requested-at, and expiry horizon) with a touch presentation and an
 * approve/deny affordance gated by the real dispatch seam. Pure and deterministic;
 * fail-closed `invalid-viewport`/`invalid-query`. Absent projection ⇒ an empty
 * surface — the UI never invents an approval, and never shows one it cannot act on.
 *
 * The surface holds no authority: it issues no grant, carries no decision, and
 * cannot widen scope. `respond` is only a dispatch *plan*; the node issues the
 * approval, decides the outcome, dedupes by `requestId`, and enforces expiry
 * (rules 3, 4, 5; ADR-0004). A stale/expired attempt resolves to the same
 * fail-closed node outcome any device sees.
 */
export function projectApprovalSurface(
  views: UiRuntimeViews,
  caller: CallerContext | null,
  sessionId: string,
  viewport: Viewport,
  options: CommandOptions,
): ApprovalSurface {
  const nowMs = requireClock(options)
  const presentation = presentationFor(viewport)

  const nav = projectSessionNav(views, sessionId, options)
  if (nav === undefined) return EMPTY(presentation)
  const projection = projectSessionApprovals(views, sessionId)
  if (projection === undefined || projection.open.length === 0) return EMPTY(presentation)

  const nodeId = nav.nodeId
  const base = routingBase(views, caller, nodeId, sessionId, options)
  const routable = base === 'dispatchable'
  const connectionFresh = (projectConnectionStatus(views, nodeId, options)?.freshness ?? 'stale') === 'fresh'

  const respondFor = (expired: boolean): ControlState => {
    if (!routable) return Object.freeze({ enabled: false, reason: reasonOf(base) })
    if (!connectionFresh) return Object.freeze({ enabled: false, reason: 'connection-stale' })
    if (expired) return Object.freeze({ enabled: false, reason: 'expired' })
    return Object.freeze({ enabled: true })
  }

  const pending = projection.open.map((approval: OpenApproval): ApprovalCard => {
    const expiresInMs = Date.parse(approval.expiresAt) - nowMs
    const expired = expiresInMs <= 0
    const respondState = respondFor(expired)
    return Object.freeze({
      approvalId: approval.approvalId,
      operation: approval.operation,
      requestedAt: approval.requestedAt,
      expiresAt: approval.expiresAt,
      expiresInMs,
      expired,
      respond: Object.freeze({ approve: respondState, deny: respondState }),
    })
  })

  return Object.freeze({ open: pending.length, presentation, pending: Object.freeze(pending) })
}
