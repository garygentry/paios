// @paios/resident — join a declarative agent-loop resident to an agent preset.
//
// The residency mechanism (finding 03) is a declarative `agent-loop`
// `config.agents` entry: it brings a resident live+idle at boot with full memory
// restored, no browser. But in a preset-roster deployment (the stock `web`
// profile is one), every model-facing tool lives INSIDE an agent-preset
// composition. Browser sessions join a preset through the api-proxy, which calls
// `agentPresets.mount()` in the agent-factory setup — but the config resident is
// created directly by the loop fiber and never takes that path. So it boots with
// ZERO tools and can't act on a wake.
//
// This plugin closes that gap with the SAME public seam the api-proxy uses:
// on `agent/created`, for the target resident that has not already joined a
// preset, it calls `agentPresets.mount(agent.ctx, preset)`. Re-linking a live
// agent's preset is a supported operation (it is what the UI preset switcher
// does), so mounting just after creation — while the resident is still idle,
// before its first wake — takes effect for the first turn's tool assembly.
//
// Every type below is a local minimal interface: the real dsh `Context`,
// `Agent`, and `AgentPresets` service are structural supersets, so the compiled
// `lib/` carries no dsh runtime import (only what dsh injects at apply time).

/** Config for the resident preset-join. */
export interface ResidentPresetConfig {
  /**
   * The agent-preset id to mount for the resident. Must be discoverable by the
   * deployment's preset roster (a configured `agent-presets` root or the
   * `$DSH_HOME/agent-presets/` user root).
   */
  preset: string
  /**
   * When set, join ONLY the agent whose registry id (its stable session id)
   * matches — the deterministic target (finding 03). When omitted, every agent
   * that has not already joined a preset is joined, which in a headless resident
   * deployment is just the config resident (browser sessions have already joined
   * via the api-proxy by the time `agent/created` fires, so the guard skips
   * them).
   */
  sessionId?: string
}

/** The subset of the agent handed to an `agent/created` listener that we read. */
interface CreatedAgent {
  /** The agent's registry id — its stable session id. */
  readonly id: string
  /** The agent's scope context; what `mount`/`composedPreset` key the join on. */
  readonly ctx: unknown
}

/** The subset of `ctx.agentPresets` this plugin uses (the real service is a superset). */
interface AgentPresetsView {
  /** The preset an agent already joined, or `undefined` when it joined none. */
  composedPreset(agentCtx: unknown): string | undefined
  /** Ensure the preset's standing mount and parent the agent's scope to it. */
  mount(agentCtx: unknown, id: string): Promise<unknown>
}

/**
 * The subset of a dsh plugin `Context` this plugin needs.
 *
 * We register on the plain composition ctx (never a child `inject` scope): the
 * `agent/created` event is dispatched on a scoped *agent carrier*, and only a
 * listener whose registration scope is an ANCESTOR of that carrier receives it.
 * An `inject(['agentPresets'])` sub-context is a child of the presets service,
 * not an ancestor of the agent — so a listener there never fires. `agentPresets`
 * is instead resolved lazily with `ctx.get(...)` inside the listener, by which
 * point the service is composed.
 */
interface ResidentContext {
  on(event: 'agent/created', listener: (payload: { agent: CreatedAgent }) => void | Promise<void>): unknown
  get(service: 'agentPresets'): AgentPresetsView | undefined
}

/** Stdout tag, matching @paios/triggers' visible logging style. */
function log(message: string): void {
  // eslint-disable-next-line no-console
  console.log(`[paios-resident] ${message}`)
}

/** Cordis plugin name. */
export const name = 'paios-resident'

/**
 * Register the join. Idempotent per agent (guarded by `composedPreset`) and
 * contained: a mount failure is logged, never thrown, so a broken preset can't
 * take down the resident's creation.
 */
export function apply(ctx: ResidentContext, config: ResidentPresetConfig): void {
  log(
    `armed — will mount preset "${config.preset}"` +
      (config.sessionId !== undefined ? ` for session ${config.sessionId}` : ' for any preset-less agent'),
  )
  ctx.on('agent/created', async ({ agent }) => {
    if (config.sessionId !== undefined && agent.id !== config.sessionId) {
      log(`agent "${agent.id}" created — not the target, skipping`)
      return
    }
    const presets = ctx.get('agentPresets')
    if (presets === undefined) {
      log(`no agentPresets service composed — cannot mount for agent "${agent.id}"`)
      return
    }
    if (presets.composedPreset(agent.ctx) !== undefined) {
      log(`agent "${agent.id}" already joined a preset, skipping`)
      return
    }
    try {
      await presets.mount(agent.ctx, config.preset)
      log(`mounted preset "${config.preset}" for agent "${agent.id}"`)
    } catch (err) {
      log(`FAILED to mount preset "${config.preset}" for agent "${agent.id}": ${String(err)}`)
    }
  })
}
