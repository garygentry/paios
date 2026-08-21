import {
  planCommand,
  type CallerContext,
  type CommandOptions,
  type CommandOutcome,
  type UiRuntimeViews,
} from '@paios/ui-runtime'
import { ConversationError } from './errors.js'

/** Why a dispatch control is disabled. Absent reason ⇒ the control is enabled. */
export type ControlReason =
  | 'no-caller'
  | 'unknown-session'
  | 'archived'
  | 'stale'
  | 'unreachable'
  | 'connection-stale'
  | 'not-running'
  | 'expired'

export interface ControlState {
  readonly enabled: boolean
  readonly reason?: ControlReason
}

/** Parse the shared freshness clock, fail-closed `invalid-query` on a malformed value. */
export function requireClock(options: CommandOptions): number {
  const nowMs = Date.parse(options.now)
  if (!Number.isSafeInteger(nowMs) || nowMs < 0
    || !Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new ConversationError('invalid-query')
  }
  return nowMs
}

/** Map a non-dispatchable routing outcome to the control reason it disables with. */
export function reasonOf(outcome: CommandOutcome): ControlReason {
  switch (outcome) {
    case 'no-caller': return 'no-caller'
    case 'unknown-session': return 'unknown-session'
    case 'archived': return 'archived'
    case 'stale': return 'stale'
    default: return 'unreachable' // unregistered-node / unreachable / any residual routing refusal
  }
}

/**
 * The one shared routing outcome for a session, via the exact M4.2 planner the UI
 * dispatches through. Routing resolves a destination by `sessionId` alone
 * (command-type agnostic), so a neutral `session.interrupt` probe yields the same
 * outcome — and destination — as `approval.respond` or any other session command.
 * This is why the conversation controls and the approval surface can never diverge
 * in their gating. Returns `'no-caller'` without probing when unauthenticated.
 */
export function routingBase(
  views: UiRuntimeViews,
  caller: CallerContext | null,
  nodeId: string,
  sessionId: string,
  options: CommandOptions,
): CommandOutcome {
  if (caller === null) return 'no-caller'
  return planCommand(views, caller, {
    protocolVersion: 1,
    requestId: caller.requestId ?? 'conversation-probe',
    nodeId,
    sessionId,
    type: 'session.interrupt',
    payload: {},
  }, options).outcome
}
