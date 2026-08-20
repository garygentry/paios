import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import LlmRuntime, {
  LlmAdapter, type GenerateOptions, type StreamChunk,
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
import residentLifecycle, {
  RESIDENT_PRESET, ResidentLifecycle, ResidentLifecycleError,
} from '../packages/resident-lifecycle/src/index.js'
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

class DeterministicAdapter extends LlmAdapter {
  readonly calls: GenerateOptions[] = []
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'offline reply' }
    yield {
      type: 'block-end', index: 0,
      block: { type: 'text', text: 'offline reply' },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class RecordingShell extends ShellExecutor {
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
      stdout: { text: 'ok\n', truncated: false },
      stderr: { text: '', truncated: false },
      sandbox: { mode: 'workspace-write', enforcement: 'full', denied: false },
    }
  }
  start(_spec: ShellExecSpec): ShellProcess { throw new Error('background disabled') }
}

function prompt(text: string) {
  return createUserMessage({
    content: [{ type: 'text', text }], source: { kind: 'user' },
  })
}

async function mount(options: { maxResidentTurns?: number } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'paios-resident-test-'))
  roots.push(root)
  const workspace = join(root, 'repository')
  mkdirSync(join(workspace, '.git'), { recursive: true })
  const ctx = new Context()
  await ctx.plugin(nodeCore, { nodeId: 'node_alpha', label: 'Alpha' })
  await ctx.plugin(workspaceCatalog, { workspaces: [{
    id: 'workspace_alpha', label: 'Alpha', path: workspace,
    profile: { id: 'coding', version: 1 },
  }] })
  await ctx.plugin(SessionStore)
  await ctx.plugin(SqliteSessionPersistence, { path: ':memory:' })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(MemorySettings)
  await ctx.plugin(SandboxPolicy, { mode: 'workspace-write', workspaceRoot: workspace })
  await ctx.plugin(ApprovalService, { policy: 'never' })
  await ctx.plugin(TokenMeter)
  await ctx.plugin(SandboxedFileSystem, { cwd: workspace })
  await ctx.plugin(LocalSandbox)
  await ctx.plugin(RecordingShell)
  const fake = new DeterministicAdapter()
  ctx.llm.registerAdapter(['paios-fake'], fake)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(dynamicCodingPreset, { maxToolCalls: 1 })
  await ctx.plugin(sessionLifecycle, {
    agentOptions: { provider: 'paios-fake', model: 'workload', maxTokens: 64 },
    setup: agentCtx => ctx.dynamicCodingPreset.compose(agentCtx),
  })
  const residentFiber = ctx.plugin(residentLifecycle, {
    residentSessionId: 'resident_alpha', provider: 'paios-fake', model: 'resident',
    maxOutputTokens: 17, maxTurns: options.maxResidentTurns ?? 2,
  })
  await residentFiber
  return { ctx, fake, residentFiber, workspace }
}

async function expectCode(operation: Promise<unknown>, code: string) {
  await expect(operation).rejects.toMatchObject({ code })
}

afterEach(() => {
  for (const root of roots.splice(0).reverse()) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('@paios/resident-lifecycle identity and activation', () => {
  it('is disabled by default and activates one bounded identity explicitly', async () => {
    const { ctx } = await mount()
    expect(ctx.residentLifecycle.summary).toEqual({
      schemaVersion: 1, nodeId: 'node_alpha', residentSessionId: 'resident_alpha',
      activation: 'inactive', turnsUsed: 0, maxTurns: 2,
    })
    expect(ctx.agents.get(SessionId('resident_alpha'))).toBeUndefined()

    const live = await ctx.residentLifecycle.start()
    const resident = ctx.agents.get(SessionId('resident_alpha'))
    expect(live.activation).toBe('live')
    expect(resident?.session.header).toMatchObject({
      id: 'resident_alpha', agentPreset: RESIDENT_PRESET,
    })
    expect(resident?.session.header.cwd).toBeUndefined()
    expect(resident?.options).toMatchObject({ model: 'resident', maxTokens: 17 })
    await expectCode(ctx.residentLifecycle.start(), 'already-live')
    await ctx.fiber.dispose()
  })

  it('fails closed on workload identity collision without adopting it', async () => {
    const { ctx } = await mount()
    await ctx.sessionLifecycle.create({
      sessionId: 'resident_alpha', workspaceId: 'workspace_alpha',
    })
    const workload = ctx.agents.get(SessionId('resident_alpha'))
    await expectCode(ctx.residentLifecycle.start(), 'ownership-conflict')
    expect(ctx.agents.get(SessionId('resident_alpha'))).toBe(workload)
    expect(ctx.residentLifecycle.isResident(workload as never)).toBe(false)
    expect(ctx.residentLifecycle.summary.activation).toBe('inactive')
    await ctx.fiber.dispose()
  })

  it('rejects concurrent activation and rolls publication failure back', async () => {
    const concurrent = await mount()
    const first = concurrent.ctx.residentLifecycle.start()
    await expectCode(concurrent.ctx.residentLifecycle.start(), 'activation-conflict')
    await first
    await concurrent.ctx.fiber.dispose()

    const failed = await mount()
    failed.ctx.on('agent/created', ({ agent }) => {
      if (agent.id === 'resident_alpha') throw new Error('deterministic publication failure')
    })
    await expectCode(failed.ctx.residentLifecycle.start(), 'ownership-conflict')
    expect(failed.ctx.agents.get(SessionId('resident_alpha'))).toBeUndefined()
    expect(failed.ctx.sessions.get(SessionId('resident_alpha'))).toBeUndefined()
    expect(failed.ctx.residentLifecycle.summary.activation).toBe('inactive')
    await failed.ctx.fiber.dispose()
  })

  it('rejects invalid bounded configuration before contributing a service', async () => {
    const ctx = new Context()
    await ctx.plugin(nodeCore, { nodeId: 'node_alpha', label: 'Alpha' })
    let code: string | undefined
    try {
      new ResidentLifecycle(ctx, { residentSessionId: 'resident_alpha', maxTurns: 0 })
    } catch (error) {
      code = (error as ResidentLifecycleError).code
    }
    expect(code).toBe('invalid-config')
    expect(ctx.get('residentLifecycle')).toBeUndefined()
    expect(ctx.nodeCore.metadata.capabilities).not.toContainEqual({
      id: 'resident.lifecycle', version: 1,
    })
    await ctx.fiber.dispose()
  })
})

describe('@paios/resident-lifecycle workload separation', () => {
  it('coexists without sharing identity, workspace authority, tools, or composition', async () => {
    const { ctx, fake } = await mount()
    await ctx.residentLifecycle.start()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const resident = ctx.agents.get(SessionId('resident_alpha'))
    const workload = ctx.agents.get(SessionId('session_alpha'))
    if (!resident || !workload) throw new Error('missing test agents')

    const residentTools = resident.ctx.tools.schemas(scopeOf(resident.ctx)).map(tool => tool.name)
    const workloadTools = workload.ctx.tools.schemas(scopeOf(workload.ctx)).map(tool => tool.name)
    expect(residentTools).not.toEqual(expect.arrayContaining([
      'read', 'write', 'edit', 'workspace_command', 'git_inspect',
    ]))
    expect(workloadTools).toEqual(expect.arrayContaining([
      'read', 'write', 'edit', 'workspace_command', 'git_inspect',
    ]))
    expect(resident.session.header.cwd).toBeUndefined()
    expect(workload.session.header.cwd).toBeDefined()
    expect(resident.id).not.toBe(workload.id)

    resident.followup(prompt('resident local turn'))
    workload.followup(prompt('workload local turn'))
    await Promise.all([resident.whenIdle(), workload.whenIdle()])
    expect(fake.calls.map(call => call.model).sort()).toEqual(['resident', 'workload'])
    expect(ctx.residentLifecycle.summary.turnsUsed).toBe(1)
    expect(ctx.dynamicCodingPreset.toolCallsUsed(workload)).toBe(0)
    await ctx.fiber.dispose()
  })

  it('keeps disposal capabilities independent in both directions', async () => {
    const { ctx } = await mount()
    await ctx.residentLifecycle.start()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const resident = ctx.agents.get(SessionId('resident_alpha'))

    await ctx.sessionLifecycle.dispose('session_alpha')
    expect(ctx.agents.get(SessionId('resident_alpha'))).toBe(resident)
    expect(ctx.residentLifecycle.summary.activation).toBe('live')

    await ctx.sessionLifecycle.resume('session_alpha')
    const workload = ctx.agents.get(SessionId('session_alpha'))
    await ctx.residentLifecycle.stop()
    expect(ctx.agents.get(SessionId('resident_alpha'))).toBeUndefined()
    expect(ctx.agents.get(SessionId('session_alpha'))).toBe(workload)
    expect((await ctx.sessionLifecycle.inspect('session_alpha')).activation).toBe('live')
    await ctx.fiber.dispose()
  })

  it('exhausts only the resident turn budget', async () => {
    const { ctx, fake } = await mount({ maxResidentTurns: 1 })
    await ctx.residentLifecycle.start()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const resident = ctx.agents.get(SessionId('resident_alpha'))
    const workload = ctx.agents.get(SessionId('session_alpha'))
    if (!resident || !workload) throw new Error('missing test agents')

    resident.followup(prompt('resident admitted'))
    await resident.whenIdle()
    resident.followup(prompt('resident denied'))
    await resident.whenIdle()
    expect(fake.calls.filter(call => call.model === 'resident')).toHaveLength(1)
    expect(ctx.residentLifecycle.summary.turnsUsed).toBe(1)

    workload.followup(prompt('workload unaffected'))
    await workload.whenIdle()
    expect(fake.calls.filter(call => call.model === 'workload')).toHaveLength(1)
    expect(ctx.dynamicCodingPreset.toolCallsUsed(workload)).toBe(0)
    await ctx.fiber.dispose()
  })

  it('tears down only resident-owned state and descriptive capability', async () => {
    const { ctx, residentFiber } = await mount()
    await ctx.residentLifecycle.start()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const workload = ctx.agents.get(SessionId('session_alpha'))

    await residentFiber.dispose()
    expect(ctx.get('residentLifecycle')).toBeUndefined()
    expect(ctx.agents.get(SessionId('resident_alpha'))).toBeUndefined()
    expect(ctx.agents.get(SessionId('session_alpha'))).toBe(workload)
    expect(ctx.nodeCore.metadata.capabilities).not.toContainEqual({
      id: 'resident.lifecycle', version: 1,
    })
    expect(residentFiber.getEffects()).toEqual([])
    await ctx.fiber.dispose()
  })
})
