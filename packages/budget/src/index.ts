// @paios/budget — the per-wake budget guard (decision D8).
//
// An always-on resident woken on a timer burns subscription quota unattended,
// and a runaway cadence blew the model context window once (finding 05 §6).
// This plugin bounds the cost a trigger firing may incur: it accounts EVERY
// turn's tokens (via the session/event firehose) into a rolling-window ledger
// and provides a gate the @paios/triggers waker consults before firing. Past the
// budget, the waker refuses the wake before it drives a turn; the window
// self-heals, re-allowing firings as spend ages out.
//
// It is a dsh function-plugin (name / apply) that touches dsh only through
// public service seams — the `session/event` event and `ctx.provide`, the same
// seam pattern @paios/resident uses for `agentPresets`. Every type below is a
// local minimal interface (see types.ts), so the compiled `lib/` carries no dsh
// import at all. Hard rule 1.

import { BudgetLedger } from './ledger.js'
import type { BudgetConfig, BudgetContext, BudgetGate } from './types.js'

export { BudgetLedger } from './ledger.js'
export type { BudgetLimits, WakeDecision, BudgetSnapshot } from './ledger.js'
export type { BudgetConfig, BudgetGate, BudgetContext, SessionLike, SessionEventLike } from './types.js'

/** Cordis function-plugin name; also the log tag. */
export const name = 'paios-budget'

/** Default rolling window: one hour. */
export const DEFAULT_WINDOW_MS = 3_600_000
/** Default rate cap: 12 firings/hour — a safe always-on ceiling even with no token cap. */
export const DEFAULT_MAX_WAKES = 12
/** Default cordis service name the gate is provided under. */
export const DEFAULT_SERVICE_NAME = 'paiosBudget'

export function apply(ctx: BudgetContext, config: BudgetConfig = {}): void {
  const windowMs = config.windowMs ?? DEFAULT_WINDOW_MS
  const maxWakes = config.maxWakes ?? DEFAULT_MAX_WAKES
  const maxTokens = config.maxTokens // undefined → no token cap (rate cap still guards)
  const serviceName = config.serviceName ?? DEFAULT_SERVICE_NAME
  const target = config.sessionId

  const ledger = new BudgetLedger({ windowMs, maxTokens, maxWakes })

  const log = (message: string): void => {
    // eslint-disable-next-line no-console
    console.log(`[${name}] ${message}`)
  }

  // (1) Account EVERY turn's tokens. The post-commit `session/event` firehose
  //     delivers each appended event; `assistant/message` carries the step's
  //     usage. Summing across steps and turns — trigger-driven AND autonomous
  //     goal rounds — is what makes the ledger reflect real spend, not just
  //     what the waker gated (finding 06 caveat: only firings can be *refused*).
  ctx.on('session/event', (session, event) => {
    if (target !== undefined && session.id !== target) return
    if (event.type !== 'assistant/message') return
    const usage = event.data?.usage
    if (usage === undefined) return
    // Billed input + output. cacheRead/Write are DISJOINT from inputTokens (see
    // SessionEventLike) and cacheRead dominates a resident turn's cost — counting
    // only uncached input+output would undercount ~25× and never trip the cap.
    const tokens =
      (usage.inputTokens ?? 0) +
      (usage.cacheReadTokens ?? 0) +
      (usage.cacheWriteTokens ?? 0) +
      (usage.outputTokens ?? 0)
    if (tokens > 0) ledger.record(tokens)
  })

  // (2) Provide the gate the waker consults. tryConsume both decides AND logs the
  //     visible skip line on refusal, so the "why did it not wake" reason lives
  //     with the component that owns the budget.
  const gate: BudgetGate = {
    tryConsume(sourceKind) {
      const decision = ledger.tryConsume()
      if (!decision.allowed) log(`skipped ${sourceKind} wake — ${decision.reason}`)
      return decision
    },
  }
  ctx.provide(serviceName, gate)

  log(
    `armed — window ${windowMs}ms, maxWakes ${maxWakes}, maxTokens ${maxTokens ?? '∞'}` +
      `${target !== undefined ? `, session ${target}` : ' (all sessions)'} → service "${serviceName}"`,
  )
}
