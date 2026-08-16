// The waker — the heart of the seam.
//
// Every source funnels through here: resolve the target agent(s), skip any that
// aren't idle, build the wake message, and call followup(). This is the exact
// path proven in finding 01 (host plugin → ctx.agents → Agent.followup drives a
// full turn), generalized over a target policy.

import { buildWakeMessage } from './message.js'
import type { AgentsView, FireRequest, WakeableAgent, WakeTarget } from './types.js'

/** Wake the target(s) for one source firing. Returns the number woken. */
export type Waker = (sourceKind: string, req: FireRequest) => number

/**
 * Bind a waker to a target policy. Only idle agents are woken — a running agent
 * already has an open turn, and dsh's own schedule/ is likewise idle-gated
 * (finding 02); waking a busy agent is left to a future `send(..,'next-step')`
 * path if a trigger ever needs to interrupt.
 */
export function createWaker(agents: AgentsView, target: WakeTarget): Waker {
  return (sourceKind, req) => {
    const plugin = `paios-${sourceKind}`
    let woken = 0
    for (const agent of resolveTargets(agents, target)) {
      if (agent.status !== 'idle') continue
      agent.followup(buildWakeMessage(plugin, req.text))
      woken++
    }
    return woken
  }
}

/**
 * Resolve which agents a firing targets. A configured `sessionId` pins the
 * resident deterministically (finding 03); otherwise every root agent is a
 * candidate (each filtered to idle at wake time).
 */
function resolveTargets(agents: AgentsView, target: WakeTarget): WakeableAgent[] {
  if (target.sessionId !== undefined) {
    const resident = agents.get(target.sessionId)
    return resident ? [resident] : []
  }
  return agents.roots?.() ?? agents.list()
}
