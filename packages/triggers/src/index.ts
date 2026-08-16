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
import type { AgentsView, TriggerRuntime, TriggerSource, WakeTarget } from './types.js'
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
}

/** Cordis function-plugin name; also the log tag. */
export const name = 'paios-triggers'

/** Wait for the agent registry before starting sources (so wakes have a target). */
export const inject = ['agents']

export function apply(ctx: Context, config: TriggersConfig = {}): void {
  const log = (message: string, ...args: unknown[]): void => {
    ctx.logger?.info?.(`[${name}]`, message, ...args) ?? console.log(`[${name}]`, message, ...args)
  }

  const wake = createWaker(adaptAgents(ctx), config.target ?? {})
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
  log(`ready — ${sources.length} source(s), target: ${target ? `session ${target}` : 'all idle roots'}`)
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
