import {
  planCommand,
  type CallerContext,
  type CommandOptions,
  type CommandPlan,
  type UiRuntimeViews,
} from '@paios/ui-runtime'

/**
 * Plan a conversation command's destination. A thin pass-through to the M4.2
 * `planCommand`: it re-implements no routing and adds no authority, so the
 * destination is exactly routing's and derivable without this package. The surface
 * plans; the node authorizes (capability) and dedupes (requestId) and executes.
 * Re-exported so a UI holds one conversation import.
 */
export function planConversationCommand(
  views: UiRuntimeViews,
  caller: CallerContext | null,
  command: unknown,
  options: CommandOptions,
): CommandPlan {
  return planCommand(views, caller, command, options)
}

export { isDispatchable } from '@paios/ui-runtime'
export type { CommandOptions, CommandOutcome, CommandPlan, DispatchablePlan } from '@paios/ui-runtime'
