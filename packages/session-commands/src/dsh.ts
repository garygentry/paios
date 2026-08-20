import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { MessageId, freezeMessage } from '@deepseek-ai/dsh-llm'
import { SessionId, type Session, type SessionEvent } from '@deepseek-ai/dsh-session'
import type { ApprovalOutcome } from '@deepseek-ai/dsh-user-approval'
import type { ProtocolCommand } from '@paios/protocol'
import {
  SessionCommandTargetError,
  type SessionCommandExecutionTarget,
  type SessionCommandTarget,
} from './index.js'
import { SESSION_COMMAND_LIMITS } from './values.js'

interface PendingApproval {
  readonly session: Session
  readonly sessionId: string
  readonly approvalId: string
  readonly callId?: string
  readonly signal?: AbortSignal
  readonly resolveOutcome: (outcome: ApprovalOutcome) => void
  readonly committed: Promise<boolean>
  readonly resolveCommitted: (committed: boolean) => void
  readonly onAbort: () => void
  responded: boolean
}

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(settle => { resolve = settle })
  return { promise, resolve }
}

function approvalKey(sessionId: string, approvalId: string): string {
  return `${sessionId}\u0000${approvalId}`
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new SessionCommandTargetError('unavailable'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      signal.removeEventListener('abort', onAbort)
      reject(new SessionCommandTargetError('unavailable'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    operation.then(value => {
      signal.removeEventListener('abort', onAbort)
      resolve(value)
    }, () => {
      signal.removeEventListener('abort', onAbort)
      reject(new SessionCommandTargetError('unavailable'))
    })
  })
}

class DshExecutionTarget implements SessionCommandExecutionTarget {
  readonly sessionId: string

  constructor(
    private readonly ctx: Context,
    private readonly agent: Agent,
    private readonly approvals: DshSessionCommandTarget,
  ) {
    this.sessionId = String(agent.id)
  }

  lastEventSeq(): number | null {
    this.assertLive()
    return this.agent.session.seq === 0 ? null : this.agent.session.seq - 1
  }

  async execute(command: ProtocolCommand, digest: string, signal: AbortSignal): Promise<void> {
    this.assertLive()
    if (signal.aborted) throw new SessionCommandTargetError('unavailable')
    switch (command.type) {
      case 'session.prompt':
        this.agent.followup(this.message(command.payload.text, digest))
        return
      case 'session.steer':
        this.agent.steer(this.message(command.payload.text, digest))
        return
      case 'session.interrupt':
        this.agent.cancel({ kind: 'user' }, { keepInbox: true })
        await abortable(this.agent.whenIdle(), signal)
        return
      case 'approval.respond':
        await this.approvals.respond(
          command.sessionId,
          command.payload.approvalId,
          command.payload.decision,
          signal,
        )
    }
  }

  async flush(): Promise<boolean> {
    this.assertLive()
    try { return await this.ctx.sessions.flush(this.agent.session) }
    catch { return false }
  }

  private message(text: string, digest: string) {
    return freezeMessage({
      id: MessageId(`paios-command-${digest}`),
      role: 'user' as const,
      content: [{ type: 'text' as const, text }],
      source: { kind: 'user' as const },
    })
  }

  private assertLive(): void {
    if (this.ctx.agents.get(this.agent.id) !== this.agent
      || this.ctx.sessions.get(this.agent.id) !== this.agent.session) {
      throw new SessionCommandTargetError('not-found', 'none')
    }
  }
}

export class DshSessionCommandTarget implements SessionCommandTarget {
  private readonly pending = new Map<string, PendingApproval>()
  private readonly disposeApproval: () => unknown
  private readonly disposeEvents: () => unknown
  private disposed = false
  private disposal?: Promise<void>

  constructor(
    private readonly ctx: Context,
    private readonly maxPendingApprovals = SESSION_COMMAND_LIMITS.pendingApprovals,
  ) {
    if (!Number.isSafeInteger(maxPendingApprovals) || maxPendingApprovals < 1
      || maxPendingApprovals > SESSION_COMMAND_LIMITS.pendingApprovals) {
      throw new Error('invalid approval capacity')
    }
    this.disposeApproval = ctx.on('approval/request', (request, next) => {
      if (this.disposed || request.signal?.aborted) return next()
      if (this.pending.size >= this.maxPendingApprovals) return next()
      const approvalId = this.findApprovalId(request.agent.session, request.callId)
      if (approvalId === undefined) return next()
      const sessionId = String(request.agent.session.id)
      const key = approvalKey(sessionId, approvalId)
      if (this.pending.has(key)) return next()
      const committed = deferred<boolean>()
      return new Promise<ApprovalOutcome>(resolve => {
        const onAbort = () => resolve('cancelled')
        const pending: PendingApproval = {
          session: request.agent.session,
          sessionId,
          approvalId,
          ...(request.callId === undefined ? {} : { callId: String(request.callId) }),
          ...(request.signal === undefined ? {} : { signal: request.signal }),
          resolveOutcome: resolve,
          committed: committed.promise,
          resolveCommitted: committed.resolve,
          onAbort,
          responded: false,
        }
        this.pending.set(key, pending)
        request.signal?.addEventListener('abort', onAbort, { once: true })
      })
    })
    this.disposeEvents = ctx.on('session/event', (session: Session, event: SessionEvent) => {
      if (event.type !== 'approval/decided') return
      const key = approvalKey(String(session.id), String(event.data.id))
      const pending = this.pending.get(key)
      if (!pending || pending.session !== session) return
      this.finishPending(key, pending, true)
    })
  }

  resolve(command: ProtocolCommand): SessionCommandExecutionTarget | undefined {
    if (this.disposed) return undefined
    const agent = this.ctx.agents.get(SessionId(command.sessionId))
    if (!agent || this.ctx.sessions.get(agent.id) !== agent.session) return undefined
    if (command.type === 'approval.respond'
      && !this.pending.has(approvalKey(command.sessionId, command.payload.approvalId))) {
      return undefined
    }
    return new DshExecutionTarget(this.ctx, agent, this)
  }

  async respond(
    sessionId: string,
    approvalId: string,
    decision: 'approve' | 'deny',
    signal: AbortSignal,
  ): Promise<void> {
    const key = approvalKey(sessionId, approvalId)
    const pending = this.pending.get(key)
    if (!pending || pending.responded || pending.signal?.aborted) {
      throw new SessionCommandTargetError('not-found', 'none')
    }
    pending.responded = true
    pending.resolveOutcome(decision === 'approve' ? 'allowed-once' : 'rejected')
    const committed = await abortable(pending.committed, signal)
    if (!committed) throw new SessionCommandTargetError('unavailable')
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.disposed = true
    for (const [key, pending] of this.pending) {
      pending.resolveOutcome('cancelled')
      this.finishPending(key, pending, false)
    }
    this.disposal = Promise.allSettled([
      Promise.resolve(this.disposeApproval()),
      Promise.resolve(this.disposeEvents()),
    ]).then(() => undefined)
    return this.disposal
  }

  private findApprovalId(session: Session, callId: unknown): string | undefined {
    const event = session.events.at(-1)
    if (!event || event.type !== 'approval/asked'
      || (event.data.callId ?? null) !== (callId ?? null)) return undefined
    return String(event.data.id)
  }

  private finishPending(key: string, pending: PendingApproval, committed: boolean): void {
    if (this.pending.get(key) !== pending) return
    this.pending.delete(key)
    pending.signal?.removeEventListener('abort', pending.onAbort)
    pending.resolveCommitted(committed)
  }
}
