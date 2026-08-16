// @paios/triggers — the unified trigger seam (decision D4).
//
// A dsh function-plugin (name / inject / apply) that wires configured
// TriggerSources to the finding-01 wakeup path. It touches dsh only through
// public service seams (ctx.agents) and never at runtime through a dsh module
// import — every dsh import below is `import type`, so the compiled lib has zero
// dsh runtime dependencies (finding 01's transitive-dep lesson). Hard rule 1.
//
// Config (cordis passes it as apply's second arg; supply via a profile bundle or
// --patch `config:` block):
//
//   config:
//     target: { sessionId: <resident session id> }   # omit → all idle roots
//     schedule: { everyMs: 60000 }
//     fswatch:  { path: ./inbox }
//     webhook:  { port: 3099, token: <secret> }
//
// Each source key also accepts an array for multiple instances of that kind.

import { createWaker } from './wake.js'
import { scheduleSource, type ScheduleOptions } from './sources/schedule.js'
import { fsWatchSource, type FsWatchOptions } from './sources/fswatch.js'
import { webhookSource, type WebhookOptions } from './sources/webhook.js'
import type { AgentsView, TriggerRuntime, TriggerSource, WakeGate, WakeTarget } from './types.js'
import type { Context } from '@deepseek-ai/cordis'
// Type-only side-effect import: pulls in dsh-agent's `Context.agents` augmentation
// (and, transitively, the SessionId brand) without a runtime import.
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-agent'

export type { TriggerSource, TriggerRuntime, FireRequest, WakeTarget, AgentsView, WakeableAgent } from './types.js'
export { createWaker, type Waker } from './wake.js'
export { buildWakeMessage } from './message.js'
export { scheduleSource, type ScheduleOptions } from './sources/schedule.js'
export { fsWatchSource, type FsWatchOptions } from './sources/fswatch.js'
export { webhookSource, type WebhookOptions } from './sources/webhook.js'

export interface TriggersConfig {
  /** Which agent(s) each firing wakes. Omit to wake all idle root agents. */
  target?: WakeTarget
  /** One or more host-cadence timers. */
  schedule?: ScheduleOptions | ScheduleOptions[]
  /** One or more watched paths. */
  fswatch?: FsWatchOptions | FsWatchOptions[]
  /** One or more loopback HTTP listeners. */
  webhook?: WebhookOptions | WebhookOptions[]
  /**
   * Cordis service name of the optional per-wake budget gate (`@paios/budget`,
   * decision D8). Looked up lazily per firing; when the service is absent, every
   * firing is allowed (original behavior). Default `paiosBudget`.
   */
  budgetService?: string
}

/** The gate service shape the waker consults (a superset of `@paios/budget`'s gate). */
interface BudgetGateService {
  tryConsume(sourceKind: string): { allowed: boolean; reason?: string }
}

/** The subset of `ctx` used to resolve an optional provided service by name. */
interface ServiceLookup {
  get(name: string): unknown
}

/** Default service name `@paios/budget` provides its gate under. */
const DEFAULT_BUDGET_SERVICE = 'paiosBudget'

/** Cordis function-plugin name; also the log tag. */
export const name = 'paios-triggers'

/** Wait for the agent registry before starting sources (so wakes have a target). */
export const inject = ['agents']

export function apply(ctx: Context, config: TriggersConfig = {}): void {
  const log = (message: string, ...args: unknown[]): void => {
    ctx.logger?.info?.(`[${name}]`, message, ...args) ?? console.log(`[${name}]`, message, ...args)
  }

  const wake = createWaker(adaptAgents(ctx), config.target ?? {}, budgetGate(ctx, config.budgetService))
  const sources = buildSources(config)

  if (sources.length === 0) {
    log('no trigger sources configured — nothing to do')
    return
  }

  for (const source of sources) {
    const controller = new AbortController()
    const rt: TriggerRuntime = {
      fire: (req) => {
        const woken = wake(source.kind, req)
        log(`[${source.kind}] fired${req.note ? ` (${req.note})` : ''} → woke ${woken} agent(s)`)
        return woken
      },
      log: (message, ...args) => log(`[${source.kind}] ${message}`, ...args),
      signal: controller.signal,
    }
    const disposer = source.start(rt)
    // Release the source's resources (and signal it) when the plugin unloads.
    ctx.effect(() => () => {
      controller.abort()
      disposer?.()
    })
    log(`started source: ${source.kind}`)
  }

  const target = config.target?.sessionId
  const budget = config.budgetService ?? DEFAULT_BUDGET_SERVICE
  log(
    `ready — ${sources.length} source(s), target: ${target ? `session ${target}` : 'all idle roots'}, ` +
      `budget gate: "${budget}" (consulted if provided)`,
  )
}

/**
 * Build the pre-wake budget gate. The `@paios/budget` service is resolved
 * LAZILY per firing (like @paios/resident's `ctx.get('agentPresets')`): it may
 * be provided after this plugin's apply, and it need not be composed at all —
 * when absent, every firing is allowed, preserving the original behavior. The
 * budget plugin owns logging its own refusals, so this closure just relays.
 */
function budgetGate(ctx: Context, serviceName: string | undefined): WakeGate {
  const name = serviceName ?? DEFAULT_BUDGET_SERVICE
  const lookup = ctx as unknown as ServiceLookup
  return (sourceKind) => {
    let service: unknown
    try {
      service = lookup.get(name)
    } catch {
      service = undefined // never let a lookup hiccup wedge a firing
    }
    if (!isBudgetGate(service)) return { allowed: true }
    return service.tryConsume(sourceKind)
  }
}

function isBudgetGate(value: unknown): value is BudgetGateService {
  return typeof value === 'object' && value !== null && typeof (value as BudgetGateService).tryConsume === 'function'
}

/** Adapt the live `ctx.agents` to the minimal `AgentsView` the waker needs. */
function adaptAgents(ctx: Context): AgentsView {
  return {
    get: (id) => ctx.agents.get(id as SessionId),
    list: () => ctx.agents.list(),
    roots: () => ctx.agents.roots(),
  }
}

/** Instantiate every configured source. Each key accepts a single object or an array. */
function buildSources(config: TriggersConfig): TriggerSource[] {
  const sources: TriggerSource[] = []
  for (const opts of asArray(config.schedule)) sources.push(scheduleSource(opts))
  for (const opts of asArray(config.fswatch)) sources.push(fsWatchSource(opts))
  for (const opts of asArray(config.webhook)) sources.push(webhookSource(opts))
  return sources
}

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}
