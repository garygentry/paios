import { Context, Service } from '@deepseek-ai/cordis'
import type { AgentHandle, AgentOptions } from '@deepseek-ai/dsh-agent'
import { SessionId, type Session, type SessionHeader } from '@deepseek-ai/dsh-session'
import type { SessionPersistenceSnapshot } from '@deepseek-ai/dsh-session-persistence'
import type { HealthContribution } from '@paios/node-core'
import {
  UnknownWorkspaceError,
  WorkspaceUnavailableError,
} from '@paios/workspace-catalog'

export const SESSION_LIFECYCLE_API_VERSION = 1 as const
export const SESSION_LIFECYCLE_CAPABILITY = Object.freeze({
  id: 'session.lifecycle',
  version: 1,
})
export const SESSION_LIFECYCLE_HEALTH_ID = 'session.lifecycle' as const
export const SESSION_DISPOSAL_FAILED = 'session-disposal-failed' as const

const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
// A model id is a PROVIDER-owned string, not a paios identifier. Real providers and
// OpenAI-compatible gateways name models `vendor/model` (e.g. `deepseek/deepseek-chat`),
// so the model field additionally admits `/` — a superset of TOKEN kept separate so the
// slash never loosens the paios sessionId/workspaceId/provider identifier constraints.
// (M8.4 real-I/O finding: a real gateway surfaced that the offline TOKEN was too strict
// for model ids; identity constraints are unchanged.)
const MODEL_TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:/-]{0,127})$/
const ASSOCIATION_PREFIX = 'paios.session-lifecycle.v1:'

export type SessionActivationState = 'cold' | 'materializing' | 'live' | 'conflicting'
export type SessionWorkspaceState = 'available' | 'unavailable'
export type SessionActivityState = 'idle' | 'running'

export interface SessionSummary {
  readonly schemaVersion: 1
  readonly sessionId: string
  readonly workspaceId: string
  readonly nodeId: string
  readonly createdAt: number
  readonly activation: SessionActivationState
  readonly workspace: SessionWorkspaceState
  readonly activity?: SessionActivityState
}

export interface CreateSessionInput {
  readonly sessionId: string
  readonly workspaceId: string
}

export type SessionLifecycleFailure =
  | 'invalid-input'
  | 'unknown-session'
  | 'unknown-workspace'
  | 'workspace-unavailable'
  | 'workspace-mismatch'
  | 'already-live'
  | 'materialization-conflict'
  | 'ownership-conflict'
  | 'incompatible-session'
  | 'persistence-unavailable'
  | 'stopping'

export class SessionLifecycleError extends Error {
  override readonly name = 'SessionLifecycleError'
  constructor(readonly code: SessionLifecycleFailure) {
    super(code)
  }
}

export interface SessionLifecycleConfig {
  readonly agentOptions?: Readonly<AgentOptions>
  readonly setup?: (agentCtx: Context) => void | Promise<void>
}

interface Association {
  readonly workspaceId: string
}

interface OwnedActivation {
  readonly handle: AgentHandle
  disposal?: Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionLifecycle: SessionLifecycle
  }
}

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

function strictToken(value: unknown): string {
  if (typeof value !== 'string' || !TOKEN.test(value)) {
    throw new SessionLifecycleError('invalid-input')
  }
  return value
}

function validateConfig(config: SessionLifecycleConfig): Readonly<AgentOptions> {
  const root = config as Record<string, unknown>
  if (!config || typeof config !== 'object' || Array.isArray(config)
    || Object.keys(root).some(key => !['agentOptions', 'setup'].includes(key))
    || (config.setup !== undefined && typeof config.setup !== 'function')) {
    throw new SessionLifecycleError('invalid-input')
  }
  const options = config.agentOptions ?? {}
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Object.keys(options).some(key => !['provider', 'model', 'maxTokens'].includes(key))
    || (options.provider !== undefined && !TOKEN.test(options.provider))
    || (options.model !== undefined && !MODEL_TOKEN.test(options.model))
    || (options.maxTokens !== undefined
      && (!Number.isSafeInteger(options.maxTokens) || options.maxTokens < 1))) {
    throw new SessionLifecycleError('invalid-input')
  }
  return freeze({ ...options })
}

function associationMarker(workspaceId: string): string {
  return `${ASSOCIATION_PREFIX}${workspaceId}`
}

function associationFrom(header: SessionHeader): Association | undefined {
  const marker = header.agentPreset
  if (!marker?.startsWith(ASSOCIATION_PREFIX)) return undefined
  const workspaceId = marker.slice(ASSOCIATION_PREFIX.length)
  if (!TOKEN.test(workspaceId)) return undefined
  return freeze({ workspaceId })
}

export class SessionLifecycle extends Service {
  static readonly provide = 'sessionLifecycle'

  private readonly owned = new Map<string, OwnedActivation>()
  private readonly materializing = new Set<string>()
  private readonly agentOptions: Readonly<AgentOptions>
  private readonly compositionSetup?: (agentCtx: Context) => void | Promise<void>
  private readonly healthContribution: HealthContribution
  private stopping = false

  constructor(ctx: Context, config: SessionLifecycleConfig) {
    super(ctx, SessionLifecycle.provide)
    this.agentOptions = validateConfig(config)
    this.compositionSetup = config.setup
    ctx.nodeCore.contributeCapability(ctx, SESSION_LIFECYCLE_CAPABILITY)
    this.healthContribution = ctx.nodeCore.contributeHealth(ctx, {
      id: SESSION_LIFECYCLE_HEALTH_ID,
      state: 'healthy',
    })
  }

  async list(): Promise<readonly Readonly<SessionSummary>[]> {
    this.assertRunning()
    let snapshots: SessionPersistenceSnapshot[]
    try {
      snapshots = await this.ctx.sessionPersistence.listSnapshots()
    } catch {
      throw new SessionLifecycleError('persistence-unavailable')
    }
    const summaries: Readonly<SessionSummary>[] = []
    for (const snapshot of snapshots) {
      try {
        const inspection = await this.ctx.sessionPersistence.inspect(snapshot.header.id)
        const association = associationFrom(inspection.meta)
        if (association) summaries.push(this.summary(inspection.meta, association))
      } catch {
        throw new SessionLifecycleError('persistence-unavailable')
      }
    }
    return freeze(summaries.sort((left, right) => left.sessionId.localeCompare(right.sessionId)))
  }

  async inspect(sessionIdInput: string): Promise<Readonly<SessionSummary>> {
    this.assertRunning()
    const sessionId = strictToken(sessionIdInput)
    const inspection = await this.inspectKnown(sessionId)
    const association = associationFrom(inspection.meta)
    if (!association) throw new SessionLifecycleError('incompatible-session')
    return this.summary(inspection.meta, association)
  }

  async create(input: CreateSessionInput): Promise<Readonly<SessionSummary>> {
    this.assertRunning()
    if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(key => !['sessionId', 'workspaceId'].includes(key))) {
      throw new SessionLifecycleError('invalid-input')
    }
    const sessionId = strictToken(input.sessionId)
    const workspaceId = strictToken(input.workspaceId)
    this.reserve(sessionId, true)
    try {
      const workspace = this.resolve(workspaceId)
      const handle = await this.ctx.agents.create({
        sessionId: SessionId(sessionId),
        meta: {
          cwd: workspace.path,
          agentPreset: associationMarker(workspaceId),
        },
        agentOptions: this.agentOptions,
        setup: async agentCtx => {
          const session = this.setupSession(agentCtx, sessionId)
          await this.compositionSetup?.(agentCtx)
          // SQLite and JSONL intentionally materialize a header only with the
          // first durable event. An empty log-only snapshot makes a newly
          // created lifecycle discoverable without fabricating a prompt/turn.
          session.append('todo/write', { todos: [] })
          return { commit: () => this.revalidate(workspaceId, workspace.path) }
        },
      }).catch(error => {
        if (error instanceof SessionLifecycleError) throw error
        throw new SessionLifecycleError('persistence-unavailable')
      })
      this.owned.set(sessionId, { handle })
      if (!await this.ctx.sessions.flush(handle.agent.session)) {
        await this.disposeOwned(sessionId)
        throw new SessionLifecycleError('persistence-unavailable')
      }
      this.materializing.delete(sessionId)
      return this.summary(handle.agent.session.header, { workspaceId })
    } finally {
      this.materializing.delete(sessionId)
    }
  }

  async resume(sessionIdInput: string): Promise<Readonly<SessionSummary>> {
    this.assertRunning()
    const sessionId = strictToken(sessionIdInput)
    this.reserve(sessionId, false)
    try {
      const inspection = await this.inspectKnown(sessionId)
      const association = associationFrom(inspection.meta)
      if (!association) throw new SessionLifecycleError('incompatible-session')
      const workspace = this.resolve(association.workspaceId)
      if (inspection.meta.cwd !== workspace.path) {
        throw new SessionLifecycleError('workspace-mismatch')
      }
      const handle = await this.ctx.agents.resume({
        resumeSessionId: SessionId(sessionId),
        agentOptions: this.agentOptions,
        setup: async agentCtx => {
          const session = this.setupSession(agentCtx, sessionId)
          const liveAssociation = associationFrom(session.header)
          if (liveAssociation?.workspaceId !== association.workspaceId) {
            throw new SessionLifecycleError('incompatible-session')
          }
          await this.compositionSetup?.(agentCtx)
          return { commit: () => this.revalidate(association.workspaceId, workspace.path) }
        },
      }).catch(error => {
        if (error instanceof SessionLifecycleError) throw error
        throw new SessionLifecycleError('persistence-unavailable')
      })
      this.owned.set(sessionId, { handle })
      this.materializing.delete(sessionId)
      return this.summary(handle.agent.session.header, association)
    } finally {
      this.materializing.delete(sessionId)
    }
  }

  async dispose(sessionIdInput: string): Promise<Readonly<SessionSummary>> {
    this.assertRunning()
    const sessionId = strictToken(sessionIdInput)
    if (this.materializing.has(sessionId)) {
      throw new SessionLifecycleError('materialization-conflict')
    }
    if (!this.owned.has(sessionId)) {
      if (this.hasDshConflict(sessionId)) throw new SessionLifecycleError('ownership-conflict')
      throw new SessionLifecycleError('unknown-session')
    }
    await this.disposeOwned(sessionId)
    return this.inspect(sessionId)
  }

  async stop(): Promise<void> {
    if (this.stopping) return
    this.stopping = true
    const ids = [...this.owned.keys()].sort()
    const results = await Promise.allSettled(ids.map(id => this.disposeOwned(id)))
    if (results.some(result => result.status === 'rejected')) {
      this.healthContribution.update({
        id: SESSION_LIFECYCLE_HEALTH_ID,
        state: 'degraded',
        code: SESSION_DISPOSAL_FAILED,
      })
    }
  }

  private assertRunning(): void {
    if (this.stopping) throw new SessionLifecycleError('stopping')
  }

  private reserve(sessionId: string, creating: boolean): void {
    if (this.materializing.has(sessionId)) {
      throw new SessionLifecycleError('materialization-conflict')
    }
    if (this.owned.has(sessionId)) throw new SessionLifecycleError('already-live')
    if (this.hasDshConflict(sessionId)) throw new SessionLifecycleError('ownership-conflict')
    if (creating && this.ctx.sessions.get(SessionId(sessionId))) {
      throw new SessionLifecycleError('ownership-conflict')
    }
    this.materializing.add(sessionId)
  }

  private hasDshConflict(sessionId: string): boolean {
    const id = SessionId(sessionId)
    return this.ctx.agents.get(id) !== undefined || this.ctx.sessions.get(id) !== undefined
  }

  private setupSession(agentCtx: Context, expectedId: string): Session {
    const session = agentCtx.agent?.session
    if (!session || session.id !== expectedId) {
      throw new SessionLifecycleError('ownership-conflict')
    }
    return session
  }

  private resolve(workspaceId: string) {
    try {
      return this.ctx.workspaceCatalog.resolveLocal(workspaceId)
    } catch (error) {
      if (error instanceof UnknownWorkspaceError
        || (error as { name?: unknown })?.name === 'UnknownWorkspaceError') {
        throw new SessionLifecycleError('unknown-workspace')
      }
      if (error instanceof WorkspaceUnavailableError
        || (error as { code?: unknown })?.code === 'repository-unavailable') {
        throw new SessionLifecycleError('workspace-unavailable')
      }
      throw new SessionLifecycleError('workspace-unavailable')
    }
  }

  private revalidate(workspaceId: string, expectedPath: string): void {
    const current = this.resolve(workspaceId)
    if (current.path !== expectedPath) throw new SessionLifecycleError('workspace-mismatch')
  }

  private async inspectKnown(sessionId: string) {
    let snapshots: SessionPersistenceSnapshot[]
    try {
      snapshots = await this.ctx.sessionPersistence.listSnapshots()
    } catch {
      throw new SessionLifecycleError('persistence-unavailable')
    }
    if (!snapshots.some(snapshot => snapshot.header.id === sessionId)) {
      throw new SessionLifecycleError('unknown-session')
    }
    try {
      return await this.ctx.sessionPersistence.inspect(SessionId(sessionId))
    } catch {
      throw new SessionLifecycleError('persistence-unavailable')
    }
  }

  private summary(
    header: { readonly id: SessionId; readonly createdAt: number },
    association: Association,
  ): Readonly<SessionSummary> {
    const id = String(header.id)
    const owned = this.owned.get(id)
    const agent = this.ctx.agents.get(header.id)
    const session = this.ctx.sessions.get(header.id)
    let activation: SessionActivationState = 'cold'
    let activity: SessionActivityState | undefined
    if (this.materializing.has(id)) activation = 'materializing'
    else if (owned && agent === owned.handle.agent && session === owned.handle.agent.session) {
      activation = 'live'
      activity = agent.status
    } else if (agent || session || owned) activation = 'conflicting'

    let workspace: SessionWorkspaceState = 'available'
    try {
      this.ctx.workspaceCatalog.resolveLocal(association.workspaceId)
    } catch {
      workspace = 'unavailable'
    }
    return freeze({
      schemaVersion: SESSION_LIFECYCLE_API_VERSION,
      sessionId: id,
      workspaceId: association.workspaceId,
      nodeId: this.ctx.nodeCore.metadata.nodeId,
      createdAt: header.createdAt,
      activation,
      workspace,
      ...(activity === undefined ? {} : { activity }),
    })
  }

  private async disposeOwned(sessionId: string): Promise<void> {
    const owned = this.owned.get(sessionId)
    if (!owned) return
    owned.disposal ??= owned.handle.dispose()
    try {
      await owned.disposal
    } finally {
      if (this.owned.get(sessionId) === owned) this.owned.delete(sessionId)
    }
  }
}

const sessionLifecycle = Object.assign(
  (ctx: Context, config: SessionLifecycleConfig = {}): (() => Promise<void>) => {
    const service = new SessionLifecycle(ctx, config)
    return () => service.stop()
  },
  {
    inject: [
      'nodeCore',
      'workspaceCatalog',
      'agents',
      'sessions',
      'sessionPersistence',
    ],
  },
)

export default sessionLifecycle
