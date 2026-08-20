import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SandboxedFileSystem from '@deepseek-ai/dsh-fs-sandbox'
import LlmRuntime, { CallId } from '@deepseek-ai/dsh-llm'
import LocalSandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import ShellExecutor, {
  type ShellExecRequest, type ShellExecSpec, type ShellProcess, type ShellRunResult,
} from '@deepseek-ai/dsh-shell'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import SettingsProvider, { type SettingsNamespace } from '@deepseek-ai/dsh-settings'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { afterEach, describe, expect, it } from 'vitest'
import dynamicCodingPreset from '../packages/dynamic-coding-preset/src/index.js'
import nodeCore from '../packages/node-core/src/index.js'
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

class RecordingShell extends ShellExecutor {
  readonly calls: ShellExecSpec[] = []
  override get sandboxMode() { return 'workspace-write' as const }
  resolve(request: ShellExecRequest): ShellExecSpec {
    return {
      command: request.command,
      workdir: request.workdir ?? process.cwd(),
      timeoutMs: request.timeoutMs ?? 5_000,
      stdoutMaxBytes: request.stdoutMaxBytes ?? 16_384,
      signal: request.signal,
      sandboxPolicy: request.sandboxPolicy,
    }
  }
  async run(spec: ShellExecSpec): Promise<ShellRunResult> {
    this.calls.push(spec)
    return {
      exitCode: 0, signal: null, timedOut: false, aborted: false,
      timeoutMs: spec.timeoutMs,
      stdout: { text: spec.command.startsWith('git ') ? '?? tracked.txt\n' : 'passed\n', truncated: false },
      stderr: { text: '', truncated: false },
      sandbox: { mode: 'workspace-write', enforcement: 'full', denied: false },
    }
  }
  start(_spec: ShellExecSpec): ShellProcess { throw new Error('background disabled') }
}

function repository(): { root: string; workspace: string } {
  const root = mkdtempSync(join(tmpdir(), 'paios-coding-test-'))
  roots.push(root)
  const workspace = join(root, 'repository')
  mkdirSync(workspace, { recursive: true })
  mkdirSync(join(workspace, '.git'), { recursive: true })
  writeFileSync(join(workspace, 'tracked.txt'), 'before\n')
  return { root, workspace }
}

async function mount(maxToolCalls = 8) {
  const { root, workspace } = repository()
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
  await ctx.plugin(AgentLoop, { agents: [] })
  const presetFiber = ctx.plugin(dynamicCodingPreset, {
    maxToolCalls, shellTimeoutMs: 5_000, toolResultThresholdChars: 64,
  })
  await presetFiber
  await ctx.plugin(sessionLifecycle, {
    setup: agentCtx => ctx.dynamicCodingPreset.compose(agentCtx),
  })
  return { ctx, root, workspace, presetFiber }
}

async function execute(
  ctx: Context, name: string, args: unknown, call = 'call_1',
) {
  const agent = ctx.agents.get(SessionId('session_alpha'))
  if (!agent) throw new Error('missing test agent')
  return agent.ctx.tools.execute({
    callId: CallId(call), name, arguments: args, agent,
    signal: new AbortController().signal,
  })
}

afterEach(() => {
  for (const root of roots.splice(0).reverse()) rmSync(root, { recursive: true, force: true })
})

describe('@paios/dynamic-coding-preset', () => {
  it('composes only onto the preserved durable workspace marker', async () => {
    const { ctx, presetFiber } = await mount()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const agent = ctx.agents.get(SessionId('session_alpha'))
    expect(agent?.session.header.agentPreset).toBe(
      'paios.session-lifecycle.v1:workspace_alpha',
    )
    expect(agent?.ctx.tools.schemas(agent && scopeOf(agent.ctx)).map(tool => tool.name)).toEqual(
      expect.arrayContaining(['read', 'write', 'edit', 'workspace_command', 'git_inspect']),
    )
    expect(ctx.nodeCore.metadata.capabilities).toContainEqual({ id: 'coding.preset', version: 1 })
    await ctx.sessionLifecycle.dispose('session_alpha')
    await presetFiber.dispose()
    expect(ctx.get('dynamicCodingPreset')).toBeUndefined()
    expect(ctx.nodeCore.metadata.capabilities).not.toContainEqual({ id: 'coding.preset', version: 1 })
    await ctx.fiber.dispose()
  })

  it('confines filesystem mutation to the session workspace including symlink escape', async () => {
    const { ctx, root, workspace } = await mount()
    const outside = join(root, 'outside.txt')
    writeFileSync(outside, 'private\n')
    symlinkSync(outside, join(workspace, 'escape.txt'))
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })

    const allowed = await execute(ctx, 'write', {
      file_path: 'created.txt', content: 'inside\n',
    }, 'write_inside')
    expect(allowed.isError).toBe(false)
    const denied = await execute(ctx, 'write', {
      file_path: 'escape.txt', content: 'changed\n',
    }, 'write_escape')
    expect(denied.isError).toBe(true)
    expect(denied.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining('outside workspace') }),
    ]))
    await ctx.fiber.dispose()
  })

  it('exposes exact shell checks and read-only Git operations, not raw command text', async () => {
    const { ctx } = await mount()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const git = await execute(ctx, 'git_inspect', { operation: 'status' }, 'git_status')
    expect(git.isError).toBe(false)
    expect(JSON.stringify(git.content)).toContain('tracked.txt')
    const rejected = await execute(ctx, 'git_inspect', {
      operation: 'push', command: 'git push',
    }, 'git_push')
    expect(rejected.isError).toBe(true)
    await ctx.fiber.dispose()
  })

  it('fails closed at the per-session tool budget and resets on disposal', async () => {
    const { ctx } = await mount(1)
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    expect((await execute(ctx, 'git_inspect', { operation: 'status' }, 'budget_1')).isError)
      .toBe(false)
    const denied = await execute(ctx, 'git_inspect', { operation: 'status' }, 'budget_2')
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied.content)).toContain('budget exhausted')
    await ctx.sessionLifecycle.dispose('session_alpha')
    expect(ctx.dynamicCodingPreset.toolCallsUsed({ id: SessionId('session_alpha') } as never))
      .toBe(0)
    await ctx.fiber.dispose()
  })

  it('prunes oversized tool context deterministically without rewriting durable history', async () => {
    const { ctx } = await mount()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const agent = ctx.agents.get(SessionId('session_alpha'))
    if (!agent) throw new Error('missing test agent')
    const before = agent.session.events.map(event => event.seq)
    const pruned = ctx.dynamicCodingPreset.pruneToolResult(agent, [{
      type: 'text', text: 'x'.repeat(256),
    }])
    expect(pruned).not.toBeNull()
    expect(JSON.stringify(pruned)).toContain('pruned')
    expect(agent.session.events.map(event => event.seq)).toEqual(before)

    await ctx.sessionLifecycle.dispose('session_alpha')
    await ctx.sessionLifecycle.resume('session_alpha')
    const resumed = ctx.agents.get(SessionId('session_alpha'))
    expect(resumed?.ctx.tools.schemas(resumed && scopeOf(resumed.ctx)).map(tool => tool.name))
      .toEqual(expect.arrayContaining(['read', 'write', 'edit', 'git_inspect']))
    await ctx.fiber.dispose()
  })
})
