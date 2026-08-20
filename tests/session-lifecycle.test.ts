import { mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, {
  LlmAdapter,
  type GenerateOptions,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import SettingsProvider, { type SettingsNamespace } from '@deepseek-ai/dsh-settings'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import nodeCore from '../packages/node-core/src/index.js'
import sessionLifecycle, {
  SessionLifecycleError,
  type SessionSummary,
} from '../packages/session-lifecycle/src/index.js'
import workspaceCatalog from '../packages/workspace-catalog/src/index.js'

const temporaryRoots: string[] = []

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'paios-session-test-'))
  temporaryRoots.push(root)
  return root
}

function repository(root: string, name = 'repository'): string {
  const path = join(root, name)
  mkdirSync(join(path, '.git'), { recursive: true })
  return path
}

class DeterministicAdapter extends LlmAdapter {
  calls: GenerateOptions[] = []

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'deterministic reply' }
    yield {
      type: 'block-end',
      index: 0,
      block: { type: 'text', text: 'deterministic reply' },
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

class MemorySettings extends SettingsProvider {
  readonly writable = false
  protected override async load(): Promise<Record<string, unknown>> { return {} }
  protected override async persist(
    _ns: SettingsNamespace,
    _section: Record<string, unknown>,
  ): Promise<void> {
    throw new Error('test settings are read-only')
  }
}

async function mount(options?: { path?: string; workspacePath?: string }) {
  const root = temporaryRoot()
  const workspacePath = options?.workspacePath ?? repository(root)
  const ctx = new Context()
  await ctx.plugin(nodeCore, { nodeId: 'node_alpha', label: 'Alpha node' })
  const catalogFiber = ctx.plugin(workspaceCatalog, {
    workspaces: [{
      id: 'workspace_alpha',
      label: 'Alpha workspace',
      path: workspacePath,
      profile: { id: 'coding', version: 1 },
    }],
  })
  await catalogFiber
  await ctx.plugin(SessionStore)
  await ctx.plugin(SqliteSessionPersistence, { path: options?.path ?? ':memory:' })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(MemorySettings)
  const fake = new DeterministicAdapter()
  ctx.llm.registerAdapter(['paios-fake'], fake)
  await ctx.plugin(AgentLoop, { agents: [] })
  const lifecycleFiber = ctx.plugin(sessionLifecycle, {
    agentOptions: { provider: 'paios-fake', model: 'deterministic', maxTokens: 64 },
  })
  await lifecycleFiber
  return { ctx, fake, lifecycleFiber, catalogFiber, root, workspacePath }
}

function prompt(text: string) {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  })
}

async function expectCode(operation: Promise<unknown> | (() => unknown), code: string) {
  const promise = typeof operation === 'function'
    ? Promise.resolve().then(operation)
    : operation
  await expect(promise).rejects.toMatchObject({ code })
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0).reverse()) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('@paios/session-lifecycle portable cold and live values', () => {
  it('keeps stable workspace association and shared live identity across disposal and resume', async () => {
    const { ctx } = await mount()
    const created = await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha',
      workspaceId: 'workspace_alpha',
    })
    const firstAgent = ctx.agents.get(SessionId('session_alpha'))
    expect(created).toMatchObject({
      sessionId: 'session_alpha',
      workspaceId: 'workspace_alpha',
      activation: 'live',
      activity: 'idle',
    })
    expect(firstAgent?.session).toBe(ctx.sessions.get(SessionId('session_alpha')))
    expect(firstAgent?.id).toBe(firstAgent?.session.id)

    const cold = await ctx.sessionLifecycle.dispose('session_alpha')
    expect(cold).toMatchObject({ activation: 'cold', workspaceId: 'workspace_alpha' })
    expect(ctx.agents.get(SessionId('session_alpha'))).toBeUndefined()
    expect(ctx.sessions.get(SessionId('session_alpha'))).toBeUndefined()

    const resumed = await ctx.sessionLifecycle.resume('session_alpha')
    const secondAgent = ctx.agents.get(SessionId('session_alpha'))
    expect(resumed).toMatchObject({ activation: 'live', workspaceId: 'workspace_alpha' })
    expect(secondAgent?.session).toBe(ctx.sessions.get(SessionId('session_alpha')))
    expect(secondAgent?.session.header.agentPreset).toBe(
      'paios.session-lifecycle.v1:workspace_alpha',
    )
    await ctx.fiber.dispose()
  })

  it('lists and inspects cold sessions deterministically without activating Agents', async () => {
    const { ctx } = await mount()
    await ctx.sessionLifecycle.create({ sessionId: 'session_zeta', workspaceId: 'workspace_alpha' })
    await ctx.sessionLifecycle.dispose('session_zeta')
    await ctx.sessionLifecycle.create({ sessionId: 'session_alpha', workspaceId: 'workspace_alpha' })
    await ctx.sessionLifecycle.dispose('session_alpha')

    const listed = await ctx.sessionLifecycle.list()
    expect(listed.map(value => value.sessionId)).toEqual(['session_alpha', 'session_zeta'])
    expect(listed.every(value => value.activation === 'cold')).toBe(true)
    expect(ctx.agents.list()).toEqual([])
    expect(ctx.sessions.list()).toEqual([])
    expect(await ctx.sessionLifecycle.inspect('session_alpha')).toEqual(listed[0])
    await ctx.fiber.dispose()
  })

  it('returns immutable serializable summaries with no sensitive session data', async () => {
    const { ctx, root, workspacePath } = await mount()
    const summary = await ctx.sessionLifecycle.create({
      sessionId: 'session_alpha', workspaceId: 'workspace_alpha',
    })
    const serialized = JSON.stringify(summary)
    expect(Object.isFrozen(summary)).toBe(true)
    expect(JSON.parse(serialized)).toEqual(summary)
    expect(Object.keys(summary).sort()).toEqual([
      'activation', 'activity', 'createdAt', 'nodeId', 'schemaVersion',
      'sessionId', 'workspace', 'workspaceId',
    ])
    expect(serialized).not.toContain(root)
    expect(serialized).not.toContain(workspacePath)
    expect(serialized).not.toContain('paios-fake')
    expect(serialized).not.toContain('deterministic')
    expect(serialized).not.toContain('prompt')
    await ctx.fiber.dispose()
  })
})

describe('@paios/session-lifecycle failure and concurrency boundaries', () => {
  it('rejects duplicate live and concurrent materialization without adopting conflicts', async () => {
    const { ctx } = await mount()
    const first = ctx.sessionLifecycle.create({
      sessionId: 'session_race', workspaceId: 'workspace_alpha',
    })
    await expectCode(ctx.sessionLifecycle.create({
      sessionId: 'session_race', workspaceId: 'workspace_alpha',
    }), 'materialization-conflict')
    await first
    await expectCode(ctx.sessionLifecycle.resume('session_race'), 'already-live')

    const foreign = ctx.sessions.create(SessionId('session_foreign'))
    expect(foreign.id).toBe('session_foreign')
    await expectCode(ctx.sessionLifecycle.create({
      sessionId: 'session_foreign', workspaceId: 'workspace_alpha',
    }), 'ownership-conflict')
    await ctx.fiber.dispose()
  })

  it('maps unknown and unavailable workspaces without leaking local paths', async () => {
    const { ctx, workspacePath } = await mount()
    await expectCode(ctx.sessionLifecycle.create({
      sessionId: 'session_unknown', workspaceId: 'workspace_missing',
    }), 'unknown-workspace')

    const marker = join(workspacePath, '.git')
    const unavailable = join(workspacePath, '.git-away')
    renameSync(marker, unavailable)
    const error = await ctx.sessionLifecycle.create({
      sessionId: 'session_unavailable', workspaceId: 'workspace_alpha',
    }).then(() => undefined, reason => reason as SessionLifecycleError)
    expect(error).toMatchObject({ code: 'workspace-unavailable' })
    expect(error?.message).not.toContain(workspacePath)
    await ctx.fiber.dispose()
  })

  it('rejects a workspace that becomes unavailable before resume', async () => {
    const { ctx, workspacePath } = await mount()
    await ctx.sessionLifecycle.create({
      sessionId: 'session_resume_unavailable', workspaceId: 'workspace_alpha',
    })
    await ctx.sessionLifecycle.dispose('session_resume_unavailable')
    renameSync(join(workspacePath, '.git'), join(workspacePath, '.git-away'))

    const summary = await ctx.sessionLifecycle.inspect('session_resume_unavailable')
    expect(summary).toMatchObject({ activation: 'cold', workspace: 'unavailable' })
    await expectCode(
      ctx.sessionLifecycle.resume('session_resume_unavailable'),
      'workspace-unavailable',
    )
    await ctx.fiber.dispose()
  })

  it('rejects removed and mismatched workspace association on resume', async () => {
    const { ctx, root, workspacePath } = await mount()
    const removed = ctx.sessions.prepare(SessionId('session_removed'), {
      meta: {
        cwd: workspacePath,
        agentPreset: 'paios.session-lifecycle.v1:workspace_removed',
      },
    })
    const detachRemoved = ctx.sessions.enter(removed)
    ctx.sessions.announce(removed)
    removed.append('turn/start', { turn: 1 })
    removed.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await ctx.sessions.flush(removed)
    detachRemoved()
    await expectCode(ctx.sessionLifecycle.resume('session_removed'), 'unknown-workspace')

    const otherPath = repository(root, 'other-repository')
    const mismatched = ctx.sessions.prepare(SessionId('session_mismatch'), {
      meta: {
        cwd: otherPath,
        agentPreset: 'paios.session-lifecycle.v1:workspace_alpha',
      },
    })
    const detachMismatch = ctx.sessions.enter(mismatched)
    ctx.sessions.announce(mismatched)
    mismatched.append('turn/start', { turn: 1 })
    mismatched.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    await ctx.sessions.flush(mismatched)
    detachMismatch()
    await expectCode(ctx.sessionLifecycle.resume('session_mismatch'), 'workspace-mismatch')
    await ctx.fiber.dispose()
  })

  it('resolves the local path at create and resume publication boundaries', async () => {
    const { ctx } = await mount()
    const catalog = ctx.workspaceCatalog
    const original = catalog.resolveLocal.bind(catalog)
    let calls = 0
    catalog.resolveLocal = ((id: string) => {
      calls += 1
      return original(id)
    }) as typeof catalog.resolveLocal

    await ctx.sessionLifecycle.create({ sessionId: 'session_alpha', workspaceId: 'workspace_alpha' })
    expect(calls).toBeGreaterThanOrEqual(2)
    await ctx.sessionLifecycle.dispose('session_alpha')
    const beforeResume = calls
    await ctx.sessionLifecycle.resume('session_alpha')
    expect(calls - beforeResume).toBeGreaterThanOrEqual(2)
    await ctx.fiber.dispose()
  })
})

describe('@paios/session-lifecycle concrete loop and teardown', () => {
  it('runs deterministic fake-model turns with contiguous durable history across resume', async () => {
    const { ctx, fake } = await mount()
    await ctx.sessionLifecycle.create({ sessionId: 'session_loop', workspaceId: 'workspace_alpha' })
    const first = ctx.agents.get(SessionId('session_loop'))
    first?.followup(prompt('first private prompt'))
    await first?.whenIdle()
    if (first) await ctx.sessions.flush(first.session)
    const firstLength = first?.session.events.length ?? 0
    expect(fake.calls).toHaveLength(1)

    await ctx.sessionLifecycle.dispose('session_loop')
    await ctx.sessionLifecycle.resume('session_loop')
    const second = ctx.agents.get(SessionId('session_loop'))
    second?.followup(prompt('second private prompt'))
    await second?.whenIdle()
    if (second) await ctx.sessions.flush(second.session)
    expect(fake.calls).toHaveLength(2)
    expect(second?.session.events.length).toBeGreaterThan(firstLength)
    expect(second?.session.events.map(event => event.seq)).toEqual(
      Array.from({ length: second?.session.events.length ?? 0 }, (_, index) => index),
    )
    expect(second?.session.header.agentPreset).toBe(
      'paios.session-lifecycle.v1:workspace_alpha',
    )
    await ctx.fiber.dispose()
  })

  it('disposes each activation once and stops with no services, contributions, or resources', async () => {
    const { ctx, lifecycleFiber } = await mount()
    let disposed = 0
    ctx.on('agent/disposed', ({ agent }) => {
      if (agent.id === 'session_alpha') disposed += 1
    })
    await ctx.sessionLifecycle.create({ sessionId: 'session_alpha', workspaceId: 'workspace_alpha' })
    const service = ctx.sessionLifecycle
    await Promise.all([
      service.dispose('session_alpha'),
      service.dispose('session_alpha'),
    ])
    expect(disposed).toBe(1)

    await service.create({ sessionId: 'session_beta', workspaceId: 'workspace_alpha' })
    await lifecycleFiber.dispose()
    expect(ctx.get('sessionLifecycle')).toBeUndefined()
    expect(ctx.agents.get(SessionId('session_beta'))).toBeUndefined()
    expect(ctx.sessions.get(SessionId('session_beta'))).toBeUndefined()
    expect(ctx.nodeCore.metadata.capabilities).not.toContainEqual({
      id: 'session.lifecycle', version: 1,
    })
    expect(ctx.nodeCore.health.issues).toEqual([])
    expect(lifecycleFiber.getEffects()).toEqual([])
    await expectCode(service.list(), 'stopping')
    await ctx.fiber.dispose()
  })
})
