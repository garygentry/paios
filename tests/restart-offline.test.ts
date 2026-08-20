import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import LlmRuntime, {
  CallId, LlmAdapter, type GenerateOptions, type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import LocalSandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import SettingsProvider, { type SettingsNamespace } from '@deepseek-ai/dsh-settings'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import ShellExecutor, {
  type ShellExecRequest, type ShellExecSpec, type ShellProcess, type ShellRunResult,
} from '@deepseek-ai/dsh-shell'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { afterEach, describe, expect, it } from 'vitest'
import dynamicCodingPreset from '../packages/dynamic-coding-preset/src/index.js'
import nodeCore from '../packages/node-core/src/index.js'
import residentLifecycle from '../packages/resident-lifecycle/src/index.js'
import sessionLifecycle from '../packages/session-lifecycle/src/index.js'
import workspaceCatalog from '../packages/workspace-catalog/src/index.js'

const roots: string[] = []

class MemorySettings extends SettingsProvider {
  readonly writable = false
  protected override async load(): Promise<Record<string, unknown>> { return {} }
  protected override async persist(
    _ns: SettingsNamespace, _section: Record<string, unknown>,
  ): Promise<void> { throw new Error('read-only') }
}

class DeterministicShell extends ShellExecutor {
  override get sandboxMode() { return 'workspace-write' as const }
  resolve(request: ShellExecRequest): ShellExecSpec {
    return {
      command: request.command, workdir: request.workdir ?? process.cwd(),
      timeoutMs: request.timeoutMs ?? 5_000, stdoutMaxBytes: 16_384,
      signal: request.signal, sandboxPolicy: request.sandboxPolicy,
    }
  }
  async run(spec: ShellExecSpec): Promise<ShellRunResult> {
    return {
      exitCode: 0, signal: null, timedOut: false, aborted: false,
      timeoutMs: spec.timeoutMs,
      stdout: { text: 'offline check passed\n', truncated: false },
      stderr: { text: '', truncated: false },
      sandbox: { mode: 'workspace-write', enforcement: 'full', denied: false },
    }
  }
  start(_spec: ShellExecSpec): ShellProcess { throw new Error('background disabled') }
}

class DeterministicAdapter extends LlmAdapter {
  readonly calls: GenerateOptions[] = []
  private releaseCurrent?: () => void
  private enteredCurrent?: () => void
  readonly entered = new Promise<void>(resolve => { this.enteredCurrent = resolve })
  private readonly released: Promise<void>

  constructor(private readonly paused = false) {
    super()
    this.released = new Promise<void>(resolve => { this.releaseCurrent = resolve })
  }

  release(): void { this.releaseCurrent?.() }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options)
    this.enteredCurrent?.()
    if (this.paused) await this.released
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'offline reply' }
    yield {
      type: 'block-end', index: 0,
      block: { type: 'text', text: 'offline reply' },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

interface NodeMountOptions {
  readonly databasePath: string
  readonly workspacePath: string
  readonly adapter?: DeterministicAdapter
  readonly resident?: boolean
}

async function mountNode(options: NodeMountOptions) {
  const ctx = new Context()
  await ctx.plugin(nodeCore, { nodeId: 'node_alpha', label: 'Alpha' })
  await ctx.plugin(workspaceCatalog, { workspaces: [{
    id: 'workspace_alpha', label: 'Alpha', path: options.workspacePath,
    profile: { id: 'coding', version: 1 },
  }] })
  await ctx.plugin(SessionStore)
  await ctx.plugin(SqliteSessionPersistence, { path: options.databasePath })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(MemorySettings)
  await ctx.plugin(SandboxPolicy, {
    mode: 'workspace-write', workspaceRoot: options.workspacePath,
  })
  await ctx.plugin(ApprovalService, { policy: 'never' })
  await ctx.plugin(TokenMeter)
  await ctx.plugin(SandboxedFileSystem, { cwd: options.workspacePath })
  await ctx.plugin(LocalSandbox)
  await ctx.plugin(DeterministicShell)
  const adapter = options.adapter ?? new DeterministicAdapter()
  ctx.llm.registerAdapter(['paios-fake'], adapter)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(dynamicCodingPreset, { maxToolCalls: 1 })
  await ctx.plugin(sessionLifecycle, {
    agentOptions: { provider: 'paios-fake', model: 'workload', maxTokens: 64 },
    setup: agentCtx => ctx.dynamicCodingPreset.compose(agentCtx),
  })
  if (options.resident) {
    await ctx.plugin(residentLifecycle, {
      residentSessionId: 'resident_alpha', provider: 'paios-fake', model: 'resident',
      maxOutputTokens: 32, maxTurns: 1,
    })
  }
  return { ctx, adapter }
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'paios-restart-test-'))
  roots.push(root)
  const workspacePath = join(root, 'repository')
  mkdirSync(join(workspacePath, '.git'), { recursive: true })
  return { root, workspacePath, databasePath: join(root, 'sessions.sqlite') }
}

function prompt(text: string) {
  return createUserMessage({
    content: [{ type: 'text', text }], source: { kind: 'user' },
  })
}

async function executeGitInspect(ctx: Context, callId: string) {
  const agent = ctx.agents.get(SessionId('session_alpha'))
  if (!agent) throw new Error('missing workload')
  return agent.ctx.tools.execute({
    callId: CallId(callId), name: 'git_inspect', arguments: { operation: 'status' },
    agent, signal: new AbortController().signal,
  })
}

afterEach(() => {
  for (const root of roots.splice(0).reverse()) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('M1.7 process replacement', () => {
  it('resumes workload history and restores workspace policy in a fresh node composition', async () => {
    const paths = fixture()
    const first = await mountNode(paths)
    await first.ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const firstAgent = first.ctx.agents.get(SessionId('session_alpha'))
    if (!firstAgent) throw new Error('missing first workload')
    firstAgent.followup(prompt('first local turn'))
    await firstAgent.whenIdle()
    expect((await executeGitInspect(first.ctx, 'before_restart')).isError).toBe(false)
    await first.ctx.sessions.flush(firstAgent.session)
    const firstEvents = firstAgent.session.events.map(event => event.seq)
    expect(firstEvents.length).toBeGreaterThan(1)
    await first.ctx.fiber.dispose()

    const second = await mountNode(paths)
    expect(second.ctx.agents.list()).toEqual([])
    expect(await second.ctx.sessionLifecycle.inspect('session_alpha')).toMatchObject({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha', activation: 'cold',
    })
    await second.ctx.sessionLifecycle.resume('session_alpha')
    const resumed = second.ctx.agents.get(SessionId('session_alpha'))
    if (!resumed) throw new Error('missing resumed workload')
    expect(resumed.ctx.tools.schemas(scopeOf(resumed.ctx)).map(tool => tool.name)).toEqual(
      expect.arrayContaining(['read', 'write', 'edit', 'workspace_command', 'git_inspect']),
    )
    expect(second.ctx.dynamicCodingPreset.toolCallsUsed(resumed)).toBe(0)
    expect((await executeGitInspect(second.ctx, 'after_restart')).isError).toBe(false)
    resumed.followup(prompt('second local turn'))
    await resumed.whenIdle()
    await second.ctx.sessions.flush(resumed.session)
    expect(resumed.session.events.slice(0, firstEvents.length).map(event => event.seq))
      .toEqual(firstEvents)
    expect(resumed.session.events.map(event => event.seq)).toEqual(
      Array.from({ length: resumed.session.events.length }, (_, index) => index),
    )
    expect(second.adapter.calls).toHaveLength(1)
    await second.ctx.fiber.dispose()
  })

  it('strictly resumes the resident while resetting only its live admission counter', async () => {
    const paths = fixture()
    const first = await mountNode({ ...paths, resident: true })
    await first.ctx.residentLifecycle.start()
    const firstResident = first.ctx.agents.get(SessionId('resident_alpha'))
    if (!firstResident) throw new Error('missing first resident')
    firstResident.followup(prompt('resident before restart'))
    await firstResident.whenIdle()
    await first.ctx.sessions.flush(firstResident.session)
    const firstEvents = firstResident.session.events.map(event => event.seq)
    const firstLength = firstEvents.length
    expect(first.ctx.residentLifecycle.summary.turnsUsed).toBe(1)
    await first.ctx.fiber.dispose()

    const second = await mountNode({ ...paths, resident: true })
    expect(second.ctx.residentLifecycle.summary).toMatchObject({
      activation: 'inactive', turnsUsed: 0,
    })
    await second.ctx.residentLifecycle.start()
    const resumed = second.ctx.agents.get(SessionId('resident_alpha'))
    if (!resumed) throw new Error('missing resumed resident')
    expect(resumed.session.events.slice(0, firstLength).map(event => event.seq)).toEqual(firstEvents)
    expect(resumed.session.events.length).toBeGreaterThanOrEqual(firstLength)
    expect(resumed.session.header).toMatchObject({
      id: 'resident_alpha', agentPreset: 'paios.resident-lifecycle.v1',
    })
    expect(resumed.session.header.cwd).toBeUndefined()
    expect(resumed.ctx.tools.schemas(scopeOf(resumed.ctx)).map(tool => tool.name)).not.toEqual(
      expect.arrayContaining(['read', 'write', 'edit', 'workspace_command', 'git_inspect']),
    )
    resumed.followup(prompt('resident after restart'))
    await resumed.whenIdle()
    await second.ctx.sessions.flush(resumed.session)
    expect(resumed.session.events.length).toBeGreaterThan(firstLength)
    expect(resumed.session.events.map(event => event.seq)).toEqual(
      Array.from({ length: resumed.session.events.length }, (_, index) => index),
    )
    expect(second.ctx.residentLifecycle.summary.turnsUsed).toBe(1)
    await second.ctx.fiber.dispose()
  })

  it('refuses workspace-bound durable history at the resident identity', async () => {
    const paths = fixture()
    const first = await mountNode(paths)
    await first.ctx.sessionLifecycle.create({
      sessionId: 'resident_alpha', workspaceId: 'workspace_alpha',
    })
    const workload = first.ctx.agents.get(SessionId('resident_alpha'))
    if (!workload) throw new Error('missing colliding workload')
    workload.followup(prompt('durable workload identity'))
    await workload.whenIdle()
    await first.ctx.sessions.flush(workload.session)
    await first.ctx.fiber.dispose()

    const second = await mountNode({ ...paths, resident: true })
    await expect(second.ctx.residentLifecycle.start()).rejects.toMatchObject({
      code: 'ownership-conflict',
    })
    expect(second.ctx.residentLifecycle.summary.activation).toBe('inactive')
    expect(second.ctx.agents.get(SessionId('resident_alpha'))).toBeUndefined()
    await second.ctx.fiber.dispose()
  })
})

describe('M1.7 complete client loss', () => {
  it('finishes and persists an admitted local turn after its only observer disconnects', async () => {
    const paths = fixture()
    const paused = new DeterministicAdapter(true)
    const { ctx } = await mountNode({ ...paths, adapter: paused })
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const agent = ctx.agents.get(SessionId('session_alpha'))
    if (!agent) throw new Error('missing workload')
    const observed: string[] = []
    const disconnect = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent) observed.push(status)
    })

    agent.followup(prompt('already admitted local work'))
    await paused.entered
    expect(agent.status).toBe('running')
    await disconnect()
    const observedAtDisconnect = [...observed]
    paused.release()
    await agent.whenIdle()
    await ctx.sessions.flush(agent.session)

    expect(agent.status).toBe('idle')
    expect(observed).toEqual(observedAtDisconnect)
    expect(agent.session.events.map(event => event.seq)).toEqual(
      Array.from({ length: agent.session.events.length }, (_, index) => index),
    )
    expect(agent.ctx.tools.schemas(scopeOf(agent.ctx)).map(tool => tool.name)).toEqual(
      expect.arrayContaining(['read', 'write', 'edit', 'workspace_command', 'git_inspect']),
    )
    expect(await ctx.sessionLifecycle.inspect('session_alpha')).toMatchObject({
      activation: 'live', workspace: 'available', activity: 'idle',
    })
    await ctx.fiber.dispose()

    const replacement = await mountNode(paths)
    await replacement.ctx.sessionLifecycle.resume('session_alpha')
    expect(replacement.ctx.agents.get(SessionId('session_alpha'))?.session.events.length)
      .toBeGreaterThan(1)
    await replacement.ctx.fiber.dispose()
  })
})
