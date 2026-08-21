import {
  PROTOCOL_VERSION,
  ProtocolValidationError,
  parseProtocolCommand,
  type ProtocolCommand,
  type ProtocolError,
} from '@paios/protocol'
import type { TransportIdentityContext } from '@paios/transport'
import { DshSessionCommandTarget } from './dsh.js'
import {
  SqliteSessionCommandStore,
  type SessionCommandStoreOptions,
  type SessionCommandStoreStats,
} from './store.js'
import {
  SESSION_COMMAND_LIMITS,
  SESSION_COMMAND_VERSION,
  canonicalCommandDigest,
  commandClosed,
  commandReceipt,
  decodeSessionCommandFrame,
  encodeSessionCommandValue,
  parseSessionCommandValue,
  protocolError,
  sessionCommandValueSchema,
  type SessionCommandClosed,
  type SessionCommandClosedCode,
  type SessionCommandReceipt,
  type SessionCommandValue,
} from './values.js'

export {
  DshSessionCommandTarget,
  SESSION_COMMAND_LIMITS,
  SESSION_COMMAND_VERSION,
  SqliteSessionCommandStore,
  canonicalCommandDigest,
  decodeSessionCommandFrame,
  encodeSessionCommandValue,
  parseSessionCommandValue,
  sessionCommandValueSchema,
}
export type {
  SessionCommandClosed,
  SessionCommandClosedCode,
  SessionCommandReceipt,
  SessionCommandStoreOptions,
  SessionCommandStoreStats,
  SessionCommandValue,
}

export interface SessionCommandExecutionTarget {
  readonly sessionId: string
  lastEventSeq(): number | null
  execute(command: ProtocolCommand, digest: string, signal: AbortSignal): void | Promise<void>
  flush(): Promise<boolean>
}

export interface SessionCommandTarget {
  resolve(command: ProtocolCommand): SessionCommandExecutionTarget | undefined
  dispose?(): void | Promise<void>
}

export type SessionCommandAdmission = (
  context: Readonly<TransportIdentityContext>,
  command: ProtocolCommand,
  authorization?: unknown,
) => boolean | Promise<boolean>

export interface SessionCommandSubmitOptions {
  readonly signal?: AbortSignal
  readonly authorization?: unknown
}

export class SessionCommandTargetError extends Error {
  override readonly name = 'SessionCommandTargetError'

  constructor(
    readonly code: Extract<ProtocolError['code'], 'not-found' | 'unavailable' | 'conflict'>,
    readonly sideEffect: 'none' | 'uncertain' = 'uncertain',
  ) {
    super(code)
  }
}

interface ActiveCommand {
  readonly digest: string
  readonly command: ProtocolCommand
  readonly controller: AbortController
  readonly accepted: Promise<SessionCommandValue>
  readonly resolveAccepted: (value: SessionCommandValue) => void
  final: Promise<SessionCommandValue>
  waiters: number
}

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(settle => { resolve = settle })
  return { promise, resolve }
}

function boundClosed(
  code: SessionCommandClosedCode,
  command: ProtocolCommand | undefined,
  retryable: boolean,
  retained: boolean,
): SessionCommandClosed {
  return commandClosed(code, {
    ...(command ? {
      nodeId: command.nodeId,
      sessionId: command.sessionId,
      requestId: command.requestId,
    } : {}),
    retryable,
    retained,
  })
}

function validLastSeq(value: unknown): value is number | null {
  return value === null || (Number.isSafeInteger(value) && (value as number) >= 0)
}

export class SessionCommandService {
  private readonly activeRequests = new Map<string, ActiveCommand>()
  private readonly activeSessions = new Set<string>()
  private stopping = false
  private disposal?: Promise<void>

  constructor(
    private readonly nodeId: string,
    private readonly store: SqliteSessionCommandStore,
    private readonly target: SessionCommandTarget,
    private readonly admit: SessionCommandAdmission = () => false,
    private readonly maxActive = SESSION_COMMAND_LIMITS.activeExecutions,
    private readonly maxDuplicateWaiters = SESSION_COMMAND_LIMITS.duplicateWaiters,
  ) {
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/.test(nodeId)
      || !Number.isSafeInteger(maxActive) || maxActive < 1
      || maxActive > SESSION_COMMAND_LIMITS.activeExecutions
      || !Number.isSafeInteger(maxDuplicateWaiters) || maxDuplicateWaiters < 1
      || maxDuplicateWaiters > SESSION_COMMAND_LIMITS.duplicateWaiters) {
      throw new Error('invalid session command service')
    }
  }

  async submit(
    input: unknown,
    context: Readonly<TransportIdentityContext>,
    options: SessionCommandSubmitOptions = {},
  ): Promise<SessionCommandValue> {
    let command: ProtocolCommand
    try { command = parseProtocolCommand(input) }
    catch (error) {
      const code = error instanceof ProtocolValidationError
        && error.code === 'unsupported-version' ? 'unsupported-version' : 'invalid-request'
      return boundClosed(code, undefined, false, false)
    }
    if (!this.authenticated(context, command)) {
      return boundClosed('unauthenticated', command, true, false)
    }
    let allowed = false
    try { allowed = await this.admit(context, command, options.authorization) }
    catch { allowed = false }
    if (!allowed) return boundClosed('forbidden', command, false, false)
    if (options.signal?.aborted) return boundClosed('cancelled', command, true, false)
    if (this.stopping) return boundClosed('unavailable', command, true, false)

    const digest = canonicalCommandDigest(command)
    const active = this.activeRequests.get(command.requestId)
    if (active) return this.duplicate(active, command, digest)

    let stored
    try { stored = this.store.lookup(command.requestId, digest) }
    catch { return boundClosed('unavailable', command, true, false) }
    if (stored.kind === 'conflict') return boundClosed('conflict', command, false, true)
    if (stored.kind === 'expired' || stored.kind === 'found') return stored.value

    if (this.activeRequests.size >= this.maxActive || this.activeSessions.has(command.sessionId)) {
      return boundClosed('unavailable', command, true, false)
    }
    let executionTarget: SessionCommandExecutionTarget | undefined
    try { executionTarget = this.target.resolve(command) }
    catch { return boundClosed('unavailable', command, true, false) }
    if (!executionTarget || executionTarget.sessionId !== command.sessionId) {
      return boundClosed('not-found', command, true, false)
    }

    const accepted = deferred<SessionCommandValue>()
    const activeCommand: ActiveCommand = {
      digest,
      command,
      controller: new AbortController(),
      accepted: accepted.promise,
      resolveAccepted: accepted.resolve,
      final: Promise.resolve(boundClosed('internal', command, false, false)),
      waiters: 0,
    }
    this.activeRequests.set(command.requestId, activeCommand)
    this.activeSessions.add(command.sessionId)
    activeCommand.final = this.executeNew(activeCommand, executionTarget).finally(() => {
      if (this.activeRequests.get(command.requestId) === activeCommand) {
        this.activeRequests.delete(command.requestId)
      }
      this.activeSessions.delete(command.sessionId)
    })
    return this.waitForClient(activeCommand.final, command, options.signal)
  }

  stats(): SessionCommandStoreStats {
    return this.store.stats()
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.stopping = true
    for (const active of this.activeRequests.values()) active.controller.abort()
    this.disposal = Promise.allSettled([...this.activeRequests.values()].map(value => value.final))
      .then(async () => { await this.target.dispose?.() })
      .then(() => { this.store.close() })
    return this.disposal
  }

  private async duplicate(
    active: ActiveCommand,
    command: ProtocolCommand,
    digest: string,
  ): Promise<SessionCommandValue> {
    if (active.digest !== digest) return boundClosed('conflict', command, false, true)
    if (active.waiters >= this.maxDuplicateWaiters) {
      return boundClosed('unavailable', command, true, true)
    }
    active.waiters += 1
    try { return await active.accepted }
    finally { active.waiters -= 1 }
  }

  private async executeNew(
    active: ActiveCommand,
    target: SessionCommandExecutionTarget,
  ): Promise<SessionCommandValue> {
    const { command, digest } = active
    let claimed = false
    let acceptedResolved = false
    const accept = (value: SessionCommandValue) => {
      if (acceptedResolved) return
      acceptedResolved = true
      active.resolveAccepted(value)
    }
    try {
      const observed = target.lastEventSeq()
      if (!validLastSeq(observed)) throw new Error('invalid target sequence')
      const claim = this.store.claim({ command, digest, throughEventSeq: observed })
      if (claim.kind === 'capacity') {
        const value = boundClosed('unavailable', command, true, false)
        accept(value)
        return value
      }
      if (claim.kind === 'conflict') {
        const value = boundClosed('conflict', command, false, true)
        accept(value)
        return value
      }
      if (claim.kind === 'existing' || claim.kind === 'expired') {
        accept(claim.value)
        return claim.value
      }
      claimed = true
      accept(claim.value)

      if (command.expectedEventSeq !== undefined && command.expectedEventSeq !== observed) {
        const value = commandReceipt({
          nodeId: command.nodeId,
          sessionId: command.sessionId,
          requestId: command.requestId,
          commandSeq: (claim.value as SessionCommandReceipt).commandSeq,
          state: 'completed',
          outcome: 'conflict',
          throughEventSeq: observed,
          error: protocolError({
            code: 'stale-session', retryable: false,
            requestId: command.requestId, sessionId: command.sessionId,
          }),
        })
        return this.store.complete(command.requestId, digest, value)
      }

      try {
        await target.execute(command, digest, active.controller.signal)
      } catch (error) {
        if (error instanceof SessionCommandTargetError && error.sideEffect === 'none') {
          const through = target.lastEventSeq()
          if (!validLastSeq(through)) throw new Error('invalid target sequence')
          const value = commandReceipt({
            nodeId: command.nodeId,
            sessionId: command.sessionId,
            requestId: command.requestId,
            commandSeq: (claim.value as SessionCommandReceipt).commandSeq,
            state: 'completed',
            outcome: error.code === 'conflict' ? 'conflict' : 'rejected',
            throughEventSeq: through,
            error: protocolError({
              code: error.code === 'conflict' ? 'stale-session' : error.code,
              retryable: false,
              requestId: command.requestId,
              sessionId: command.sessionId,
            }),
          })
          return this.store.complete(command.requestId, digest, value)
        }
        throw error
      }
      const through = target.lastEventSeq()
      if (!validLastSeq(through) || !await target.flush()) {
        throw new Error('durability unavailable')
      }
      const value = commandReceipt({
        nodeId: command.nodeId,
        sessionId: command.sessionId,
        requestId: command.requestId,
        commandSeq: (claim.value as SessionCommandReceipt).commandSeq,
        state: 'completed',
        outcome: 'completed',
        throughEventSeq: through,
      })
      return this.store.complete(command.requestId, digest, value)
    } catch {
      const value = boundClosed(
        active.controller.signal.aborted ? 'interrupted' : 'internal',
        command,
        false,
        claimed,
      )
      accept(value)
      if (claimed) {
        try { return this.store.complete(command.requestId, digest, value) }
        catch { return value }
      }
      return value
    } finally {
      if (!acceptedResolved) accept(boundClosed('internal', command, false, claimed))
    }
  }

  private async waitForClient(
    final: Promise<SessionCommandValue>,
    command: ProtocolCommand,
    signal?: AbortSignal,
  ): Promise<SessionCommandValue> {
    if (!signal) return final
    if (signal.aborted) return boundClosed('cancelled', command, true, true)
    return new Promise(resolve => {
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort)
        resolve(boundClosed('cancelled', command, true, true))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      final.then(value => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      })
    })
  }

  private authenticated(
    context: Readonly<TransportIdentityContext>,
    command: ProtocolCommand,
  ): boolean {
    return Boolean(context)
      && context.transportVersion === 1
      && context.peerKind === 'service'
      && context.peerProfile === 'service.gateway@1'
      && context.destinationNodeId === this.nodeId
      && command.protocolVersion === PROTOCOL_VERSION
      && command.nodeId === this.nodeId
  }
}
