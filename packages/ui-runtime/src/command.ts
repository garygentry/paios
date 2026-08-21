import type { NodeEndpoint } from '@paios/node-registry'
import { ProtocolValidationError, parseProtocolCommand, type ProtocolCommand } from '@paios/protocol'
import {
  ROUTING_VERSION,
  parseRoutingIntent,
  resolveRoute,
  type RoutingOutcome,
} from '@paios/routing'
import { UI_RUNTIME_VERSION, UiRuntimeError, type CallerContext } from './caller.js'
import type { UiRuntimeViews } from './views.js'

export interface CommandOptions {
  /** RFC3339 UTC instant used for routing freshness. */
  readonly now: string
  /** Staleness horizon on cached observations. Never a liveness claim. */
  readonly maxAgeMs: number
}

/**
 * A command's destination outcome. `dispatchable` is the only one that yields a
 * destination and caller; everything else is a fail-closed refusal returned as
 * data. Malformed `now`/`maxAgeMs` throw `invalid-query` instead.
 */
export type CommandOutcome =
  | 'dispatchable'
  | 'invalid-command'
  | 'no-caller'
  | 'node-mismatch'
  | Exclude<RoutingOutcome, 'routable'>

export interface CommandPlan {
  readonly uiRuntimeVersion: 1
  readonly outcome: CommandOutcome
  /** Normalized command echo — present once the command validated. */
  readonly command?: ProtocolCommand
  /** Resolved owning node — present for routing outcomes that reached a node. */
  readonly nodeId?: string
  /** Destination endpoints — present IFF `dispatchable`. */
  readonly endpoints?: readonly NodeEndpoint[]
  /** Caller context to carry — present IFF `dispatchable`. */
  readonly caller?: CallerContext
}

export interface DispatchablePlan extends CommandPlan {
  readonly outcome: 'dispatchable'
  readonly command: ProtocolCommand
  readonly nodeId: string
  readonly endpoints: readonly NodeEndpoint[]
  readonly caller: CallerContext
}

/** Narrow to a plan carrying a destination and caller. */
export function isDispatchable(plan: CommandPlan): plan is DispatchablePlan {
  return plan.outcome === 'dispatchable'
}

function plan(outcome: CommandOutcome, extra: Partial<CommandPlan> = {}): CommandPlan {
  return Object.freeze({ uiRuntimeVersion: UI_RUNTIME_VERSION, outcome, ...extra })
}

/**
 * Locate and plan a session command's destination. Pure and fail-closed: it
 * validates the command, resolves the owning node from the M3 directory/registry
 * through `resolveRoute`, verifies the command's declared `nodeId` equals that
 * owner, and returns the destination endpoints plus the caller context **only**
 * when `dispatchable`. It performs no execution, issues no grant, and cannot widen
 * a node-issued grant: the node authorizes (capability) and dedupes (requestId).
 * The same destination is derivable directly from routing + caller without this
 * planner — the runtime adds no authority (rules 3, 4, 5; ADR-0003).
 */
export function planCommand(
  views: UiRuntimeViews,
  caller: CallerContext | null,
  command: unknown,
  options: CommandOptions,
): CommandPlan {
  let parsed: ProtocolCommand
  try {
    parsed = parseProtocolCommand(command)
  } catch (error) {
    if (error instanceof ProtocolValidationError) return plan('invalid-command')
    throw error
  }
  if (caller === null) return plan('no-caller', { command: parsed })

  const intent = parseRoutingIntent({
    routingVersion: ROUTING_VERSION,
    target: 'session',
    sessionId: parsed.sessionId,
  })
  // `resolveRoute` re-throws `invalid-query` on malformed now/maxAgeMs; surface it as ours.
  let decision
  try {
    decision = resolveRoute(views.routing, intent, options)
  } catch {
    throw new UiRuntimeError('invalid-query')
  }

  if (decision.outcome !== 'routable') {
    return plan(decision.outcome, {
      command: parsed,
      ...(decision.nodeId !== undefined ? { nodeId: decision.nodeId } : {}),
    })
  }
  if (decision.nodeId !== parsed.nodeId) {
    return plan('node-mismatch', { command: parsed, nodeId: decision.nodeId })
  }
  return plan('dispatchable', {
    command: parsed,
    nodeId: decision.nodeId,
    endpoints: decision.endpoints,
    caller,
  })
}
