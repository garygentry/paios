import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { afterEach, describe, expect, it } from 'vitest'
import { PROTOCOL_LIMITS, parseProtocolCommand, type ProtocolCommand } from '../packages/protocol/src/index.js'
import {
  DshSessionCommandTarget,
  SESSION_COMMAND_LIMITS,
  SessionCommandService,
  SessionCommandTargetError,
  SqliteSessionCommandStore,
  canonicalCommandDigest,
  decodeSessionCommandFrame,
  encodeSessionCommandValue,
  parseSessionCommandValue,
  type SessionCommandExecutionTarget,
  type SessionCommandTarget,
  type SessionCommandValue,
} from '../packages/session-commands/src/index.js'
import type { TransportIdentityContext } from '../packages/transport/src/index.js'

const roots: string[] = []
const transportContext: Readonly<TransportIdentityContext> = Object.freeze({
  transportVersion: 1,
  peerKind: 'service',
  peerProfile: 'service.gateway@1',
  peerId: 'service_gateway',
  peerKeyGeneration: 1,
  destinationNodeId: 'node_alpha',
  trustBundleGeneration: 2,
  revocationEpoch: 7,
  certificateExpiresAt: '2026-08-20T20:00:00.000Z',
  connectionId: 'connection_commands',
})

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'paios-session-commands-'))
  roots.push(root)
  return {
    root,
    commands: join(root, 'commands.sqlite'),
    sessions: join(root, 'sessions.sqlite'),
  }
}

function command(
  requestId: string,
  text = 'reviewed command text',
  expectedEventSeq?: number,
): ProtocolCommand {
  return parseProtocolCommand({
    protocolVersion: 1,
    requestId,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    ...(expectedEventSeq === undefined ? {} : { expectedEventSeq }),
    type: 'session.prompt',
    payload: { text },
  })
}

function interrupt(requestId: string): ProtocolCommand {
  return parseProtocolCommand({
    protocolVersion: 1,
    requestId,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    type: 'session.interrupt',
    payload: {},
  })
}

function approval(requestId: string, approvalId: string): ProtocolCommand {
  return parseProtocolCommand({
    protocolVersion: 1,
    requestId,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    type: 'approval.respond',
    payload: { approvalId, decision: 'approve' },
  })
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

class FakeExecutionTarget implements SessionCommandExecutionTarget {
  readonly sessionId = 'session_alpha'
  last: number | null = 4
  executions = 0
  flushes = 0
  flushResult = true
  error?: unknown
  malformedSeq = false
  gate?: ReturnType<typeof deferred>
  entered = deferred()

  lastEventSeq(): number | null {
    return this.malformedSeq ? Number.NaN : this.last
  }

  async execute(_command: ProtocolCommand, _digest: string, signal: AbortSignal): Promise<void> {
    this.executions += 1
    if (this.last !== null) this.last += 1
    else this.last = 0
    this.entered.resolve()
    if (this.error) throw this.error
    if (this.gate) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(new Error('PRIVATE_ABORT_SENTINEL'))
        signal.addEventListener('abort', onAbort, { once: true })
        this.gate!.promise.then(() => {
          signal.removeEventListener('abort', onAbort)
          resolve()
        })
      })
    }
  }

  async flush(): Promise<boolean> {
    this.flushes += 1
    return this.flushResult
  }
}

class FakeTarget implements SessionCommandTarget {
  readonly execution = new FakeExecutionTarget()
  available = true
  disposed = 0

  resolve(): SessionCommandExecutionTarget | undefined {
    return this.available ? this.execution : undefined
  }

  dispose(): void { this.disposed += 1 }
}

function store(path: string, options: Partial<ConstructorParameters<typeof SqliteSessionCommandStore>[0]> = {}) {
  return new SqliteSessionCommandStore({ path, nodeId: 'node_alpha', ...options })
}

function service(path: string, target = new FakeTarget(), allow = true, storeOptions = {}) {
  return {
    target,
    service: new SessionCommandService(
      'node_alpha', store(path, storeOptions), target, () => allow,
    ),
  }
}

async function expectCode(value: Promise<SessionCommandValue>, code: string) {
  await expect(value).resolves.toMatchObject({ type: 'session.command.closed', code })
}

afterEach(() => {
  for (const root of roots.splice(0).reverse()) rmSync(root, { recursive: true, force: true })
})

describe('@paios/session-commands portable binding and bounded values', () => {
  it('binds exact canonical command content and round-trips only strict bounded values', () => {
    const first = command('request_alpha', 'same text')
    const reordered = {
      payload: { text: 'same text' }, type: 'session.prompt', sessionId: 'session_alpha',
      nodeId: 'node_alpha', requestId: 'request_alpha', protocolVersion: 1,
    }
    expect(canonicalCommandDigest(first)).toBe(canonicalCommandDigest(reordered))
    expect(canonicalCommandDigest(command('request_alpha', 'same  text')))
      .not.toBe(canonicalCommandDigest(first))

    const value = parseSessionCommandValue({
      protocolVersion: 1, commandVersion: 1, type: 'session.command.closed',
      nodeId: 'node_alpha', sessionId: 'session_alpha', requestId: 'request_alpha',
      code: 'conflict', retryable: false, retained: true,
    })
    expect(decodeSessionCommandFrame(encodeSessionCommandValue(value))).toEqual(value)
    expect(Object.isFrozen(value)).toBe(true)

    const privateValue = { ...value, raw: 'PRIVATE_RUNTIME_SENTINEL' }
    expect(() => parseSessionCommandValue(privateValue)).toThrow()
    expect(() => parseSessionCommandValue({
      ...value,
      raw: 'x'.repeat(SESSION_COMMAND_LIMITS.valueUtf8Bytes + 1),
    })).toThrow()
    try { parseSessionCommandValue(privateValue) } catch (error) {
      expect(JSON.stringify(error)).not.toContain('PRIVATE_RUNTIME_SENTINEL')
    }
  })

  it('rejects malformed and oversized commands before a durable claim', async () => {
    const paths = fixture()
    const mounted = service(paths.commands)
    await expectCode(mounted.service.submit({
      ...command('request_bad'), raw: 'PRIVATE_COMMAND_SENTINEL',
    }, transportContext), 'invalid-request')
    await expectCode(mounted.service.submit({
      ...command('request_large'),
      payload: { text: 'x'.repeat(PROTOCOL_LIMITS.commandTextUtf8Bytes + 1) },
    }, transportContext), 'invalid-request')
    expect(mounted.service.stats().records).toBe(0)
    expect(mounted.target.execution.executions).toBe(0)
    await mounted.service.dispose()
  })
})

describe('@paios/session-commands execution, duplicates, and session sequence', () => {
  it('executes once, flushes through the authoritative sequence, and returns the exact durable outcome', async () => {
    const paths = fixture()
    const mounted = service(paths.commands)
    const input = command('request_first')
    const first = await mounted.service.submit(input, transportContext)
    expect(first).toMatchObject({
      type: 'session.command.receipt', state: 'completed', outcome: 'completed',
      commandSeq: 1, throughEventSeq: 5,
    })
    const retry = await mounted.service.submit(input, transportContext)
    expect(retry).toEqual(first)
    expect(mounted.target.execution.executions).toBe(1)
    expect(mounted.target.execution.flushes).toBe(1)
    await mounted.service.dispose()

    const replacement = service(paths.commands)
    expect(await replacement.service.submit(input, transportContext)).toEqual(first)
    expect(replacement.target.execution.executions).toBe(0)
    await replacement.service.dispose()
  })

  it('coalesces concurrent duplicates and returns an accepted receipt during in-flight retry', async () => {
    const paths = fixture()
    const target = new FakeTarget()
    target.execution.gate = deferred()
    const mounted = service(paths.commands, target)
    const input = command('request_concurrent')
    const first = mounted.service.submit(input, transportContext)
    await target.execution.entered.promise
    const duplicate = await mounted.service.submit(input, transportContext)
    expect(duplicate).toMatchObject({
      type: 'session.command.receipt', state: 'in-flight', outcome: 'accepted', commandSeq: 1,
    })
    target.execution.gate.resolve(undefined)
    expect(await first).toMatchObject({ state: 'completed', commandSeq: 1 })
    expect(target.execution.executions).toBe(1)
    await mounted.service.dispose()
  })

  it('keeps admitted work running across client loss and reconnect while in flight', async () => {
    const paths = fixture()
    const target = new FakeTarget()
    target.execution.gate = deferred()
    const mounted = service(paths.commands, target)
    const controller = new AbortController()
    const input = command('request_reconnect')
    const first = mounted.service.submit(input, transportContext, { signal: controller.signal })
    await target.execution.entered.promise
    controller.abort()
    expect(await first).toMatchObject({ code: 'cancelled', retryable: true, retained: true })
    expect(await mounted.service.submit(input, transportContext)).toMatchObject({
      state: 'in-flight', outcome: 'accepted', commandSeq: 1,
    })
    target.execution.gate.resolve(undefined)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(await mounted.service.submit(input, transportContext)).toMatchObject({
      state: 'completed', outcome: 'completed', commandSeq: 1,
    })
    expect(target.execution.executions).toBe(1)
    await mounted.service.dispose()
  })

  it('rejects a reused request ID with different content without executing it', async () => {
    const paths = fixture()
    const mounted = service(paths.commands)
    await mounted.service.submit(command('request_binding', 'first'), transportContext)
    expect(await mounted.service.submit(command('request_binding', 'different'), transportContext))
      .toMatchObject({ code: 'conflict', retryable: false, retained: true })
    expect(mounted.target.execution.executions).toBe(1)
    await mounted.service.dispose()
  })

  it('checks expectedEventSeq at the serialized claim boundary', async () => {
    const paths = fixture()
    const mounted = service(paths.commands)
    expect(await mounted.service.submit(command('request_expected', 'ok', 4), transportContext))
      .toMatchObject({ outcome: 'completed', throughEventSeq: 5 })
    const conflict = await mounted.service.submit(
      command('request_stale', 'stale', 4), transportContext,
    )
    expect(conflict).toMatchObject({
      state: 'completed', outcome: 'conflict', throughEventSeq: 5,
      error: { code: 'stale-session', retryable: false },
    })
    expect(mounted.target.execution.executions).toBe(1)
    expect(mounted.service.stats()).toMatchObject({ records: 2, completed: 2 })
    await mounted.service.dispose()
  })
})

describe('@paios/session-commands durable bounds, expiry, and recovery', () => {
  it('fails closed at the configured record-count and logical-byte capacities', async () => {
    const countPaths = fixture()
    const count = service(countPaths.commands, new FakeTarget(), true, { maxRecords: 1 })
    expect(await count.service.submit(command('request_count_1'), transportContext))
      .toMatchObject({ outcome: 'completed' })
    expect(await count.service.submit(command('request_count_2'), transportContext))
      .toMatchObject({ code: 'unavailable', retryable: true, retained: false })
    expect(count.service.stats().records).toBe(1)
    await count.service.dispose()

    const bytePaths = fixture()
    const byte = service(bytePaths.commands, new FakeTarget(), true, {
      maxRecords: 10,
      maxRecordUtf8Bytes: SESSION_COMMAND_LIMITS.valueUtf8Bytes + 600,
    })
    expect(await byte.service.submit(command('request_bytes_1'), transportContext))
      .toMatchObject({ outcome: 'completed' })
    expect(await byte.service.submit(command('request_bytes_2'), transportContext))
      .toMatchObject({ code: 'unavailable' })
    expect(byte.service.stats().logicalUtf8Bytes)
      .toBeLessThanOrEqual(SESSION_COMMAND_LIMITS.valueUtf8Bytes + 600)
    await byte.service.dispose()
  })

  it('expires full outcomes to permanent bounded tombstones without silent re-execution', async () => {
    const paths = fixture()
    let now = 1_000
    const target = new FakeTarget()
    const mounted = service(paths.commands, target, true, {
      now: () => now,
      resultRetentionMilliseconds: 100,
    })
    const input = command('request_expiring')
    expect(await mounted.service.submit(input, transportContext)).toMatchObject({ outcome: 'completed' })
    now = 1_101
    expect(await mounted.service.submit(input, transportContext)).toMatchObject({
      code: 'stale-request', retryable: false, retained: true,
    })
    expect(target.execution.executions).toBe(1)
    expect(mounted.service.stats()).toMatchObject({ records: 1, expired: 1 })
    await mounted.service.dispose()
  })

  it('recovers crash-left in-flight records as retained interrupted outcomes', () => {
    const paths = fixture()
    const input = command('request_crashed')
    const digest = canonicalCommandDigest(input)
    const first = store(paths.commands)
    expect(first.claim({ command: input, digest, throughEventSeq: 4 })).toMatchObject({
      kind: 'claimed', value: { state: 'in-flight', commandSeq: 1 },
    })
    first.close()

    const replacement = store(paths.commands)
    expect(replacement.lookup(input.requestId, digest)).toMatchObject({
      kind: 'found', value: {
        type: 'session.command.closed', code: 'interrupted', retryable: false, retained: true,
      },
    })
    replacement.close()
  })

  it('aborts interrupted service execution quiescently and retains the binding', async () => {
    const paths = fixture()
    const target = new FakeTarget()
    target.execution.gate = deferred()
    const mounted = service(paths.commands, target)
    const input = command('request_disposed')
    const running = mounted.service.submit(input, transportContext)
    await target.execution.entered.promise
    const disposing = mounted.service.dispose()
    expect(await running).toMatchObject({ code: 'interrupted', retryable: false, retained: true })
    await disposing
    expect(target.disposed).toBe(1)

    const replacement = service(paths.commands)
    expect(await replacement.service.submit(input, transportContext)).toMatchObject({
      code: 'interrupted', retained: true,
    })
    expect(replacement.target.execution.executions).toBe(0)
    await replacement.service.dispose()
  })
})

describe('@paios/session-commands audit-safe admission and failure behavior', () => {
  it('denies by default and rejects wrong transport without creating records', async () => {
    const deniedPaths = fixture()
    const denied = service(deniedPaths.commands, new FakeTarget(), false)
    await expectCode(denied.service.submit(command('request_denied'), transportContext), 'forbidden')
    expect(denied.service.stats().records).toBe(0)
    await denied.service.dispose()

    const authPaths = fixture()
    const authenticated = service(authPaths.commands)
    await expectCode(authenticated.service.submit(command('request_auth'), {
      ...transportContext, destinationNodeId: 'node_other',
    }), 'unauthenticated')
    expect(authenticated.service.stats().records).toBe(0)
    await authenticated.service.dispose()
  })

  it('maps unavailable and private internal failures without sensitive echo', async () => {
    const unavailablePaths = fixture()
    const unavailableTarget = new FakeTarget()
    unavailableTarget.available = false
    const unavailable = service(unavailablePaths.commands, unavailableTarget)
    expect(await unavailable.service.submit(command('request_unavailable'), transportContext))
      .toMatchObject({ code: 'not-found', retryable: true, retained: false })
    await unavailable.service.dispose()

    const internalPaths = fixture()
    const internalTarget = new FakeTarget()
    internalTarget.execution.error = new Error('PRIVATE_ADAPTER_FAILURE_SENTINEL')
    const internal = service(internalPaths.commands, internalTarget)
    const result = await internal.service.submit(command('request_internal'), transportContext)
    expect(result).toMatchObject({ code: 'internal', retryable: false, retained: true })
    expect(JSON.stringify(result)).not.toContain('PRIVATE_ADAPTER_FAILURE_SENTINEL')
    expect(await internal.service.submit(command('request_internal'), transportContext)).toEqual(result)
    expect(internalTarget.execution.executions).toBe(1)
    await internal.service.dispose()
  })

  it('fails malformed target outcomes closed and never copies raw failure data', async () => {
    const paths = fixture()
    const target = new FakeTarget()
    target.execution.malformedSeq = true
    const mounted = service(paths.commands, target)
    const result = await mounted.service.submit(command('request_malformed_target'), transportContext)
    expect(result).toMatchObject({ code: 'internal' })
    expect(JSON.stringify(result)).not.toMatch(/NaN|target sequence/)
    await mounted.service.dispose()
  })
})

class DeterministicAdapter extends LlmAdapter {
  readonly entered = deferred()
  calls = 0

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls += 1
    this.entered.resolve(undefined)
    const signal = options.signal ?? new AbortController().signal
    await new Promise<void>(resolve => {
      if (signal.aborted) return resolve()
      signal.addEventListener('abort', () => resolve(), { once: true })
    })
    if (signal.aborted) return
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

async function mountDsh(paths: ReturnType<typeof fixture>, resume = false) {
  mkdirSync(paths.root, { recursive: true })
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SqliteSessionPersistence, { path: paths.sessions })
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ApprovalService, { policy: 'ask' })
  await ctx.plugin(AgentLoop, { agents: [] })
  const adapter = new DeterministicAdapter()
  ctx.llm.registerAdapter(['paios-fake'], adapter)
  const handle = resume
    ? await ctx.agents.resume({
      resumeSessionId: SessionId('session_alpha'),
      agentOptions: { provider: 'paios-fake', model: 'synthetic', maxTokens: 32 },
    })
    : await ctx.agents.create({
      sessionId: SessionId('session_alpha'),
      agentOptions: { provider: 'paios-fake', model: 'synthetic', maxTokens: 32 },
    })
  const target = new DshSessionCommandTarget(ctx)
  const commands = new SessionCommandService(
    'node_alpha', store(paths.commands), target, () => true,
  )
  return { ctx, handle, adapter, commands }
}

describe('@paios/session-commands exact-pinned rc.6 integration', () => {
  it('uses public inbox/cancel/approval/flush seams and preserves outcomes across node restart', async () => {
    const paths = fixture()
    const first = await mountDsh(paths)
    const promptInput = command('request_dsh_prompt')
    const promptResult = await first.commands.submit(promptInput, transportContext)
    expect(promptResult).toMatchObject({ state: 'completed', outcome: 'completed' })
    await first.adapter.entered.promise
    expect(first.handle.agent.inbox.nextTurn).toHaveLength(0)
    expect(first.handle.agent.status).toBe('running')

    const steerResult = await first.commands.submit(parseProtocolCommand({
      protocolVersion: 1,
      requestId: 'request_dsh_steer',
      nodeId: 'node_alpha',
      sessionId: 'session_alpha',
      type: 'session.steer',
      payload: { text: 'reviewed steering text' },
    }), transportContext)
    expect(steerResult).toMatchObject({ state: 'completed', outcome: 'completed' })
    expect(first.handle.agent.inbox.nextStep).toHaveLength(1)

    const interruptResult = await first.commands.submit(interrupt('request_dsh_interrupt'), transportContext)
    expect(interruptResult).toMatchObject({ state: 'completed', outcome: 'completed' })
    expect(first.handle.agent.status).toBe('idle')
    expect(first.handle.agent.session.events.some(event => (
      event.type === 'turn/end' && event.data.reason.kind === 'aborted'
    ))).toBe(true)

    const turn = ([...first.handle.agent.session.events].reverse()
      .find(event => event.type === 'turn/start')
      ?.data as { turn?: number } | undefined)?.turn ?? 0
    first.handle.agent.session.append('turn/start', { turn: turn + 1 })
    const decision = first.ctx.approval.request({
      agent: first.handle.agent,
      toolName: 'synthetic_operation',
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    const asked = [...first.handle.agent.session.events].reverse()
      .find(event => event.type === 'approval/asked')
    if (!asked || asked.type !== 'approval/asked') throw new Error('missing synthetic approval')
    const approvalResult = await first.commands.submit(
      approval('request_dsh_approval', String(asked.data.id)), transportContext,
    )
    expect(approvalResult).toMatchObject({ state: 'completed', outcome: 'completed' })
    expect(await decision).toBe('allowed-once')
    expect([...first.handle.agent.session.events].reverse()
      .find(event => event.type === 'approval/decided'))
      .toMatchObject({ data: { id: asked.data.id, outcome: 'allowed-once' } })
    first.handle.agent.session.append('turn/end', {
      turn: turn + 1, reason: { kind: 'completed' },
    })
    expect(await first.ctx.sessions.flush(first.handle.agent.session)).toBe(true)
    const beforeRestartSeq = first.handle.agent.session.seq
    await first.commands.dispose()

    first.handle.agent.session.append('turn/start', { turn: turn + 2 })
    expect(await first.ctx.approval.request({
      agent: first.handle.agent, toolName: 'after_disposal',
    })).toBe('unavailable')
    first.handle.agent.session.append('turn/end', {
      turn: turn + 2, reason: { kind: 'completed' },
    })
    await first.ctx.sessions.flush(first.handle.agent.session)
    await first.ctx.fiber.dispose()

    const replacement = await mountDsh(paths, true)
    const resumedBeforeRetry = replacement.handle.agent.session.seq
    expect(resumedBeforeRetry).toBeGreaterThanOrEqual(beforeRestartSeq)
    expect(await replacement.commands.submit(promptInput, transportContext)).toEqual(promptResult)
    expect(replacement.handle.agent.session.seq).toBe(resumedBeforeRetry)
    expect(replacement.adapter.calls).toBe(0)
    await replacement.commands.dispose()
    await replacement.ctx.fiber.dispose()
  })
})
