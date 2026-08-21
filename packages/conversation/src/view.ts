import type { ConnectionPhase } from '@paios/connection-manager'
import type { ActivitySummary } from '@paios/projection-store'
import {
  planCommand,
  projectConnectionStatus,
  projectSessionActivity,
  projectSessionNav,
  projectSubscription,
  type CallerContext,
  type CommandOutcome,
  type UiRuntimeViews,
} from '@paios/ui-runtime'
import { CONVERSATION_VERSION, ConversationError } from './errors.js'
import { layoutFor, type LayoutPlan, type Viewport } from './layout.js'

export interface ConversationOptions {
  /** RFC3339 UTC instant used for registry/directory/connection freshness. */
  readonly now: string
  /** Staleness horizon on cached observations. Never a liveness claim. */
  readonly maxAgeMs: number
}

/** The one derived progress indicator the surface shows. */
export type ConversationProgress = 'idle' | 'running' | 'reconnecting' | 'catching-up'

/** A single top-line degraded/error banner. Absent ⇒ the surface is operable. */
export type ConversationNotice =
  | 'reconnecting'
  | 'stale'
  | 'archived'
  | 'unreachable'
  | 'no-caller'
  | 'unknown-session'

/** Why a dispatch control is disabled. Absent reason ⇒ the control is enabled. */
export type ControlReason =
  | 'no-caller'
  | 'unknown-session'
  | 'archived'
  | 'stale'
  | 'unreachable'
  | 'connection-stale'
  | 'not-running'

export interface ControlState {
  readonly enabled: boolean
  readonly reason?: ControlReason
}

/** The live-link state for the owning node. `phase` absent ⇒ never dialed (not invented). */
export interface ConnectionSummary {
  readonly phase?: ConnectionPhase
  readonly freshness: 'fresh' | 'stale'
  readonly reconnecting: boolean
  readonly nextAttemptInMs?: number
}

/** Redaction-safe stream/progress counters — never a message body or event payload. */
export interface StreamSummary {
  readonly activation: 'cold' | 'live'
  readonly activity?: 'idle' | 'running'
  readonly userMessages: number
  readonly assistantMessages: number
  readonly commands: number
  readonly lastActivityAt?: string
  readonly sourceSeq: number | null
}

/** The reconnect cursor — resume readiness after suspension, never a liveness claim. */
export interface ResumeCursor {
  readonly lastAppliedSeq: number | null
  readonly caughtUp: boolean
}

/**
 * One session's conversation surface as a bounded, presentation-neutral view-model.
 * Every field is an id, enum, count, or timestamp — no message/approval body, event
 * payload, credential, fingerprint, or node address (rule 8). The reused
 * `dsh-client-web-react` renderer binds hooks to this value through the M4.2
 * `SnapshotSource` seam; this package renders nothing.
 */
export interface ConversationView {
  readonly conversationVersion: 1
  readonly sessionId: string
  /** The owning node, or `''` when the session is unknown (no owner). */
  readonly nodeId: string
  readonly kind?: 'coding' | 'knowledge' | 'operations' | 'general'
  readonly lifecycle?: 'open' | 'archived'
  readonly layout: LayoutPlan
  readonly connection: ConnectionSummary
  readonly stream: StreamSummary
  readonly progress: ConversationProgress
  readonly resume?: ResumeCursor
  readonly approvals: { readonly open: number }
  readonly errors: number
  readonly controls: {
    readonly prompt: ControlState
    readonly steer: ControlState
    readonly interrupt: ControlState
  }
  readonly notice?: ConversationNotice
}

const EMPTY_STREAM: StreamSummary = Object.freeze({
  activation: 'cold',
  userMessages: 0,
  assistantMessages: 0,
  commands: 0,
  sourceSeq: null,
})

function requireClock(options: ConversationOptions): number {
  const nowMs = Date.parse(options.now)
  if (!Number.isSafeInteger(nowMs) || nowMs < 0
    || !Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new ConversationError('invalid-query')
  }
  return nowMs
}

function streamFrom(summary: ActivitySummary | undefined, activation: 'cold' | 'live', lastActivityAt?: string): StreamSummary {
  if (summary === undefined) {
    return Object.freeze({ ...EMPTY_STREAM, activation, ...(lastActivityAt !== undefined ? { lastActivityAt } : {}) })
  }
  return Object.freeze({
    activation: summary.activation,
    ...(summary.activity !== undefined ? { activity: summary.activity } : {}),
    userMessages: summary.userMessages,
    assistantMessages: summary.assistantMessages,
    commands: summary.commands,
    ...(summary.lastActivityAt !== undefined ? { lastActivityAt: summary.lastActivityAt } : {}),
    sourceSeq: summary.sourceSeq,
  })
}

/** Map a non-dispatchable routing outcome to the control reason it disables with. */
function reasonOf(outcome: CommandOutcome): ControlReason {
  switch (outcome) {
    case 'no-caller': return 'no-caller'
    case 'unknown-session': return 'unknown-session'
    case 'archived': return 'archived'
    case 'stale': return 'stale'
    default: return 'unreachable' // unregistered-node / unreachable / any residual routing refusal
  }
}

/**
 * Project one session's conversation view by composing the five M4.2 surfaces —
 * navigation, connection state, event projection, the reconnect cursor, and
 * fail-closed command planning — at a given viewport. Pure and deterministic;
 * fail-closed `invalid-query` on a malformed clock, `invalid-viewport` on a bad
 * width. The surface holds no authority; this is a read.
 *
 * Controls are gated by the **same** M4.2 `planCommand` the UI dispatches through
 * (an owner-targeted `session.interrupt` probe yields the shared routing outcome),
 * layered with the live connection-freshness and activity gates a mobile client
 * needs. So an enabled control is always dispatchable, and a reconnecting or
 * suspended phone is never handed an enabled Send against a stale node (rule 7).
 */
export function projectConversationView(
  views: UiRuntimeViews,
  caller: CallerContext | null,
  sessionId: string,
  viewport: Viewport,
  options: ConversationOptions,
): ConversationView {
  const nowMs = requireClock(options)
  const layout = layoutFor(viewport)

  const nav = projectSessionNav(views, sessionId, options)
  if (nav === undefined) {
    const disabled: ControlState = Object.freeze({ enabled: false, reason: 'unknown-session' })
    return Object.freeze({
      conversationVersion: CONVERSATION_VERSION,
      sessionId,
      nodeId: '',
      layout,
      connection: Object.freeze({ freshness: 'stale', reconnecting: true }),
      stream: EMPTY_STREAM,
      progress: 'reconnecting',
      approvals: Object.freeze({ open: 0 }),
      errors: 0,
      controls: Object.freeze({ prompt: disabled, steer: disabled, interrupt: disabled }),
      notice: 'unknown-session',
    })
  }

  const nodeId = nav.nodeId
  const status = projectConnectionStatus(views, nodeId, options)
  const summary = projectSessionActivity(views, sessionId)
  const cursor = projectSubscription(views, nodeId, sessionId)

  const freshness: 'fresh' | 'stale' = status?.freshness ?? 'stale'
  const connectionFresh = freshness === 'fresh'
  const nextAttemptInMs = status?.nextAttemptAtMs !== undefined && status.nextAttemptAtMs > nowMs
    ? status.nextAttemptAtMs - nowMs
    : undefined
  const connection: ConnectionSummary = Object.freeze({
    ...(status?.phase !== undefined ? { phase: status.phase } : {}),
    freshness,
    reconnecting: !connectionFresh,
    ...(nextAttemptInMs !== undefined ? { nextAttemptInMs } : {}),
  })

  const stream = streamFrom(summary, nav.activation, nav.lastActivityAt)
  const running = stream.activity === 'running'
  const caughtUp = cursor === undefined ? true : cursor.caughtUp

  // The one shared routing outcome, via the exact M4.2 planner the UI dispatches
  // through — so control state cannot diverge from what a real command would do.
  const base: CommandOutcome = caller === null
    ? 'no-caller'
    : planCommand(views, caller, {
        protocolVersion: 1,
        requestId: caller.requestId ?? 'conversation-probe',
        nodeId,
        sessionId,
        type: 'session.interrupt',
        payload: {},
      }, options).outcome
  const routable = base === 'dispatchable'

  const promptCtl: ControlState = routable
    ? (connectionFresh ? Object.freeze({ enabled: true }) : Object.freeze({ enabled: false, reason: 'connection-stale' }))
    : Object.freeze({ enabled: false, reason: reasonOf(base) })
  const activeCtl = (): ControlState => {
    if (!routable) return Object.freeze({ enabled: false, reason: reasonOf(base) })
    if (!connectionFresh) return Object.freeze({ enabled: false, reason: 'connection-stale' })
    if (!running) return Object.freeze({ enabled: false, reason: 'not-running' })
    return Object.freeze({ enabled: true })
  }
  const steerCtl = activeCtl()
  const interruptCtl = activeCtl()

  const progress: ConversationProgress = !connectionFresh
    ? 'reconnecting'
    : !caughtUp
      ? 'catching-up'
      : running
        ? 'running'
        : 'idle'

  let notice: ConversationNotice | undefined
  if (base === 'archived') notice = 'archived'
  else if (base === 'stale') notice = 'stale'
  else if (!routable) notice = 'unreachable'
  else if (!connectionFresh) notice = 'reconnecting'

  return Object.freeze({
    conversationVersion: CONVERSATION_VERSION,
    sessionId,
    nodeId,
    kind: nav.kind,
    lifecycle: nav.lifecycle,
    layout,
    connection,
    stream,
    progress,
    ...(cursor !== undefined ? { resume: Object.freeze({ lastAppliedSeq: cursor.lastAppliedSeq, caughtUp: cursor.caughtUp }) } : {}),
    approvals: Object.freeze({ open: summary?.openApprovals ?? 0 }),
    errors: summary?.errors ?? 0,
    controls: Object.freeze({ prompt: promptCtl, steer: steerCtl, interrupt: interruptCtl }),
    ...(notice !== undefined ? { notice } : {}),
  })
}
