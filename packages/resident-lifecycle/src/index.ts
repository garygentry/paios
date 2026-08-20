import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent, AgentHandle, AgentOptions } from '@deepseek-ai/dsh-agent'
import { SessionId } from '@deepseek-ai/dsh-session'
import '@deepseek-ai/dsh-session-persistence'
import '@paios/node-core'

export const RESIDENT_LIFECYCLE_API_VERSION = 1 as const
export const RESIDENT_LIFECYCLE_CAPABILITY = Object.freeze({
  id: 'resident.lifecycle', version: 1,
})
export const RESIDENT_PRESET = 'paios.resident-lifecycle.v1' as const

const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/

export type ResidentActivationState = 'inactive' | 'activating' | 'live' | 'stopping'
export type ResidentLifecycleFailure =
  | 'invalid-config'
  | 'already-live'
  | 'activation-conflict'
  | 'ownership-conflict'
  | 'budget-exhausted'
  | 'stopping'

export interface ResidentLifecycleConfig {
  readonly residentSessionId: string
  readonly provider?: string
  readonly model?: string
  readonly maxOutputTokens?: number
  readonly maxTurns?: number
}

export interface ResidentSummary {
  readonly schemaVersion: 1
  readonly nodeId: string
  readonly residentSessionId: string
  readonly activation: ResidentActivationState
  readonly turnsUsed: number
  readonly maxTurns: number
}

interface ResolvedConfig {
  readonly residentSessionId: string
  readonly agentOptions: Readonly<AgentOptions>
  readonly maxTurns: number
}

export class ResidentLifecycleError extends Error {
  override readonly name = 'ResidentLifecycleError'
  constructor(readonly code: ResidentLifecycleFailure) {
    super(code)
  }
}

function positive(value: unknown, fallback: number): number {
  const result = value ?? fallback
  if (!Number.isSafeInteger(result) || (result as number) < 1) {
    throw new ResidentLifecycleError('invalid-config')
  }
  return result as number
}

function resolveConfig(config: ResidentLifecycleConfig): ResolvedConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new ResidentLifecycleError('invalid-config')
  }
  const root = config as unknown as Record<string, unknown>
  if (Object.keys(root).some(key => ![
    'residentSessionId', 'provider', 'model', 'maxOutputTokens', 'maxTurns',
  ].includes(key))
    || typeof config.residentSessionId !== 'string'
    || !TOKEN.test(config.residentSessionId)
    || (config.provider !== undefined && (typeof config.provider !== 'string' || !config.provider))
    || (config.model !== undefined && (typeof config.model !== 'string' || !config.model))) {
    throw new ResidentLifecycleError('invalid-config')
  }
  const maxOutputTokens = positive(config.maxOutputTokens, 256)
  return Object.freeze({
    residentSessionId: config.residentSessionId,
    agentOptions: Object.freeze({
      ...(config.provider === undefined ? {} : { provider: config.provider }),
      ...(config.model === undefined ? {} : { model: config.model }),
      maxTokens: maxOutputTokens,
    }),
    maxTurns: positive(config.maxTurns, 32),
  })
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value)
}

export class ResidentLifecycle extends Service {
  static readonly provide = 'residentLifecycle'
  static readonly inject = ['nodeCore', 'agents', 'sessions', 'sessionPersistence']

  private readonly config: ResolvedConfig
  private handle?: AgentHandle
  private activation?: Promise<Readonly<ResidentSummary>>
  private stopping = false
  private turnsUsed = 0

  constructor(ctx: Context, config: ResidentLifecycleConfig) {
    const resolved = resolveConfig(config)
    super(ctx, ResidentLifecycle.provide)
    this.config = resolved
    ctx.nodeCore.contributeCapability(ctx, RESIDENT_LIFECYCLE_CAPABILITY)
  }

  get summary(): Readonly<ResidentSummary> {
    const activation: ResidentActivationState = this.stopping
      ? 'stopping'
      : this.handle ? 'live' : this.activation ? 'activating' : 'inactive'
    return freeze({
      schemaVersion: RESIDENT_LIFECYCLE_API_VERSION,
      nodeId: this.ctx.nodeCore.metadata.nodeId,
      residentSessionId: this.config.residentSessionId,
      activation,
      turnsUsed: this.turnsUsed,
      maxTurns: this.config.maxTurns,
    })
  }

  start(): Promise<Readonly<ResidentSummary>> {
    if (this.stopping) return Promise.reject(new ResidentLifecycleError('stopping'))
    if (this.handle) return Promise.reject(new ResidentLifecycleError('already-live'))
    if (this.activation) {
      return Promise.reject(new ResidentLifecycleError('activation-conflict'))
    }
    const operation = this.activate()
    this.activation = operation
    void operation.finally(() => {
      if (this.activation === operation) this.activation = undefined
    }).catch(() => undefined)
    return operation
  }

  async stop(): Promise<Readonly<ResidentSummary>> {
    const pending = this.activation
    if (pending) await pending.catch(() => undefined)
    const handle = this.handle
    if (handle) {
      await handle.dispose()
      if (this.handle === handle) this.handle = undefined
    }
    return this.summary
  }

  async shutdown(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    await this.stop()
  }

  private async activate(): Promise<Readonly<ResidentSummary>> {
    const id = SessionId(this.config.residentSessionId)
    if (this.ctx.agents.get(id) || this.ctx.sessions.get(id)) {
      throw new ResidentLifecycleError('ownership-conflict')
    }
    let handle: AgentHandle
    try {
      const snapshots = await this.ctx.sessionPersistence.listSnapshots()
      const durable = snapshots.some(snapshot => snapshot.header.id === id)
      if (durable) {
        const inspection = await this.ctx.sessionPersistence.inspect(id)
        if (inspection.meta.agentPreset !== RESIDENT_PRESET
          || inspection.meta.cwd !== undefined) {
          throw new ResidentLifecycleError('ownership-conflict')
        }
        handle = await this.ctx.agents.resume({
          resumeSessionId: id,
          agentOptions: this.config.agentOptions,
          setup: agentCtx => this.setup(agentCtx),
        })
      } else {
        handle = await this.ctx.agents.create({
          sessionId: id,
          meta: { agentPreset: RESIDENT_PRESET },
          agentOptions: this.config.agentOptions,
          setup: agentCtx => this.setup(agentCtx),
        })
      }
    } catch (error) {
      if (error instanceof ResidentLifecycleError) throw error
      throw new ResidentLifecycleError('ownership-conflict')
    }
    if (this.stopping) {
      await handle.dispose()
      throw new ResidentLifecycleError('stopping')
    }
    this.handle = handle
    return this.summary
  }

  private setup(agentCtx: Context): void {
    const agent = agentCtx.agent
    if (!agent
      || agent.id !== this.config.residentSessionId
      || agent.session.header.agentPreset !== RESIDENT_PRESET
      || agent.session.header.cwd !== undefined) {
      throw new ResidentLifecycleError('ownership-conflict')
    }
    agentCtx.on('agent/pre-step', async ({ agent: subject, step }, next) => {
      if (subject !== agent) return next()
      if (step === 1) {
        if (this.turnsUsed >= this.config.maxTurns) return { kind: 'reject' }
        this.turnsUsed += 1
      }
      return next()
    })
    agentCtx.effect(() => () => {
      this.turnsUsed = 0
    })
  }

  isResident(agent: Agent): boolean {
    return this.handle?.agent === agent
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context { residentLifecycle: ResidentLifecycle }
}

const residentLifecycle = Object.assign(
  (ctx: Context, config: ResidentLifecycleConfig): (() => Promise<void>) => {
    const service = new ResidentLifecycle(ctx, config)
    return () => service.shutdown()
  },
  { inject: ResidentLifecycle.inject },
)

export default residentLifecycle
