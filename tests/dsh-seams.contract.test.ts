import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, {
  Inbox,
  type Agent,
  type AgentFactory,
  type AgentHandle,
} from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import SessionStore, { SessionId, type Session } from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import {
  SUBAGENT_DESCRIPTOR_VERSION,
  snapshotSubagentDescriptor,
} from '@deepseek-ai/dsh-subagent'
import ApprovalService from '@deepseek-ai/dsh-user-approval'
import { z } from 'zod'
import { describe, expect, it } from 'vitest'

declare module '@deepseek-ai/dsh-session-projection/types' {
  // 0.1.1-rc.2 split the one projection table into a host fold-state map
  // (`SessionProjectionStateMap`) and a client-view map (`SessionProjectionMap`);
  // a client-visible unit declares its key in both.
  interface SessionProjectionStateMap {
    paiosContractEventCount: number
  }
  interface SessionProjectionMap {
    paiosContractEventCount: number
  }
}

function message(text: string) {
  return createUserMessage({
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  })
}

async function mountDurableContext() {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SqliteSessionPersistence, { path: ':memory:' })
  return ctx
}

function appendCompletedTurn(session: Session, text: string) {
  session.append('turn/start', { turn: 1 })
  session.append('user/message', message(text), { surfaceOp: 'append' })
  session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
}

describe('dsh 0.1.1-rc.2 public session and persistence seams', () => {
  it('persists contiguous authoritative events and reads a cold suffix without resuming', async () => {
    const ctx = await mountDurableContext()
    const changes: Array<{ key: string; seq: number; value: unknown }> = []
    ctx.sessionProjections.register({
      key: 'paiosContractEventCount',
      // 0.1.1-rc.2: state schema is `stateSchema`; the client view moved into `wire`.
      stateSchema: z.number().int().nonnegative(),
      stateVersion: 1,
      init: () => 0,
      apply: count => count + 1,
      wire: {
        viewSchema: z.number().int().nonnegative(),
        view: count => count,
      },
    })
    ctx.sessionProjections.onChanged((_session, key, value, seq) => {
      changes.push({ key, value, seq })
    })

    const id = SessionId('paios-contract-session')
    const session = ctx.sessions.prepare(id, { meta: { cwd: '/tmp' } })
    const detach = ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    appendCompletedTurn(session, 'contract message')

    expect(session.events.map(event => event.seq)).toEqual([0, 1, 2])
    expect(ctx.sessionProjections.snapshot(session)).toEqual({
      asOfSeq: 2,
      values: { paiosContractEventCount: 3 },
    })
    expect(changes.map(change => change.seq)).toEqual([0, 1, 2])
    expect(await ctx.sessions.flush(session)).toBe(true)

    detach()
    expect(ctx.sessions.get(id)).toBeUndefined()

    const inspection = await ctx.sessionPersistence.inspect(id)
    expect(inspection.events.map(event => event.seq)).toEqual([0, 1, 2])
    expect(ctx.sessions.get(id)).toBeUndefined()

    const suffix = await ctx.sessionPersistence.readFrom(id, 1)
    expect(suffix.events.map(event => event.seq)).toEqual([1, 2])
    expect(ctx.sessions.get(id)).toBeUndefined()

    const snapshots = await ctx.sessionPersistence.listSnapshots()
    expect(snapshots.map(snapshot => snapshot.header.id)).toContain(id)

    const preparation = await ctx.sessionPersistence.prepare(id)
    const resumed = preparation.session
    const detachResumed = ctx.sessions.enter(resumed)
    ctx.sessions.announce(resumed)
    preparation[Symbol.dispose]()
    expect(ctx.sessions.get(id)).toBe(resumed)
    expect(resumed.events.slice(0, 3).map(event => event.type)).toEqual([
      'turn/start', 'user/message', 'turn/end',
    ])
    expect(resumed.events.map(event => event.seq)).toEqual(
      Array.from({ length: resumed.events.length }, (_, index) => index),
    )

    detachResumed()
    await ctx.fiber.dispose()
  })
})

function createContractFactory(ctx: Context): AgentFactory {
  const materialize = async (session: Session): Promise<AgentHandle> => {
    const detachSession = ctx.sessions.enter(session)
    const inbox = new Inbox(session, {
      inserted: () => undefined,
      discarded: () => undefined,
      claimed: () => undefined,
    })
    let status: Agent['status'] = 'idle'
    const agent = {
      id: session.id,
      options: {},
      session,
      inbox,
      ctx,
      get status() { return status },
      cancel: (_cause, options) => {
        status = 'idle'
        if (!options?.keepInbox) inbox.clear()
      },
      whenIdle: () => Promise.resolve(),
      runMaintenance: async task => task(new AbortController().signal),
      send: (input, target, _wakeup) => inbox.append(target, input),
      followup: input => inbox.append('next-turn', input),
      steer: input => inbox.append('next-step', input),
      inject: input => inbox.append('next-step', input),
    } satisfies Agent
    const unregister = ctx.agents.register(agent)
    ctx.sessions.announce(session)
    return {
      agent,
      async dispose() {
        agent.cancel({ kind: 'disposed' }, undefined)
        unregister()
        detachSession()
      },
    }
  }

  return {
    createAgent: async (_owner, options) => materialize(
      ctx.sessions.prepare(options.sessionId, {
        meta: options.meta,
        seed: options.seed,
      }),
    ),
    resume: async (_owner, options) => {
      const preparation = await ctx.sessionPersistence.prepare(options.resumeSessionId)
      const handle = await materialize(preparation.session)
      preparation[Symbol.dispose]()
      return handle
    },
  }
}

describe('dsh 0.1.1-rc.2 public agent registry and inbox seams', () => {
  it('keeps activation identity equal to session identity across disposal and resume', async () => {
    const ctx = await mountDurableContext()
    await ctx.plugin(AgentRegistry)
    ctx.agents.setFactory(createContractFactory(ctx))

    const id = SessionId('paios-agent-session')
    const first = await ctx.agents.create({ sessionId: id, meta: { cwd: '/tmp' } })
    expect(first.agent.id).toBe(id)
    expect(first.agent.session.id).toBe(id)
    expect(ctx.agents.get(id)).toBe(first.agent)

    const followup = message('follow up')
    const steering = message('steer')
    first.agent.followup(followup)
    first.agent.steer(steering)
    expect(first.agent.inbox.nextTurn[0]?.id).toBe(followup.id)
    expect(first.agent.inbox.nextStep[0]?.id).toBe(steering.id)
    first.agent.cancel({ kind: 'user' }, { keepInbox: true })
    expect(first.agent.inbox.hasPending).toBe(true)

    appendCompletedTurn(first.agent.session, 'durable activation history')
    await ctx.sessions.flush(first.agent.session)
    await first.dispose()
    expect(ctx.agents.get(id)).toBeUndefined()
    expect(ctx.sessions.get(id)).toBeUndefined()

    const second = await ctx.agents.resume({ resumeSessionId: id })
    expect(second.agent.id).toBe(id)
    expect(second.agent.session.events.map(event => event.seq)).toEqual(
      Array.from({ length: second.agent.session.events.length }, (_, index) => index),
    )
    expect(second.agent.session.events.map(event => event.type)).toEqual(
      expect.arrayContaining(['agent/inbox/spliced', 'turn/start', 'user/message', 'turn/end']),
    )
    expect(second.agent.inbox.hasPending).toBe(false)
    await second.dispose()
    await ctx.fiber.dispose()
  })
})

describe('dsh 0.1.1-rc.2 approval and delegation boundaries', () => {
  it('fails approval closed and durably pairs the audit events', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(ApprovalService)
    const session = ctx.sessions.create(SessionId('paios-approval'))
    session.append('turn/start', { turn: 1 })
    const agent = { id: session.id, session } as Agent

    await expect(ctx.approval.request({ agent, toolName: 'contract-tool' }))
      .resolves.toBe('unavailable')
    const audit = session.events.filter(event => event.type.startsWith('approval/'))
    const asked = session.events.find(event => event.type === 'approval/asked')
    const decided = session.events.find(event => event.type === 'approval/decided')
    expect(audit.map(event => event.type)).toEqual(['approval/asked', 'approval/decided'])
    expect(decided?.data).toMatchObject({ id: asked?.data.id, outcome: 'unavailable' })
    await ctx.fiber.dispose()
  })

  it('makes a subagent descriptor durable provenance, not a fleet address', () => {
    const descriptor = snapshotSubagentDescriptor({
      mode: 'continuable',
      provider: 'in-process',
      label: 'bounded child',
      agentProvider: 'fake',
      agentModel: 'deterministic',
    })
    expect(descriptor).toEqual({
      version: SUBAGENT_DESCRIPTOR_VERSION,
      mode: 'continuable',
      provider: 'in-process',
      label: 'bounded child',
      agentProvider: 'fake',
      agentModel: 'deterministic',
    })
    expect(descriptor).not.toHaveProperty('nodeId')
    expect(descriptor).not.toHaveProperty('endpoint')
    expect(descriptor).not.toHaveProperty('credential')
  })
})
