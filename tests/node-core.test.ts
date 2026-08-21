import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import nodeCore, {
  CapabilityVersionConflictError,
  DuplicateCapabilityError,
  NodeCoreConfigError,
} from '../packages/node-core/src/index.js'

async function mount(config = { nodeId: 'node_alpha-01', label: 'Alpha node' }) {
  const ctx = new Context()
  const fiber = ctx.plugin(nodeCore, config)
  await fiber
  return { ctx, fiber, service: ctx.nodeCore }
}

describe('@paios/node-core identity and portable metadata', () => {
  it('keeps configured node identity stable while each process composition gets a new identity', async () => {
    const first = await mount()
    const second = await mount()

    expect(first.service.nodeId).toBe(second.service.nodeId)
    expect(first.service.instanceId).not.toBe(second.service.instanceId)
    expect(first.service.metadata).toMatchObject({
      schemaVersion: 1,
      nodeId: 'node_alpha-01',
      label: 'Alpha node',
      lifecycle: 'alive',
      product: { name: 'paios', version: '0.0.0' },
      runtime: { dshVersion: '0.1.1-rc.2' },
      compatibility: { nodeCoreApiVersion: 1, nodeProtocolVersion: null },
    })
    expect(Number.isNaN(Date.parse(first.service.startedAt))).toBe(false)

    await first.ctx.fiber.dispose()
    await second.ctx.fiber.dispose()
  })

  it.each([
    [{ label: 'Missing ID' }],
    [{ nodeId: '/personal/path', label: 'Path ID' }],
    [{ nodeId: 'valid-node', label: ' padded ' }],
    [{ nodeId: 'valid-node', label: 'Valid', extra: true }],
  ])('fails invalid configuration during plugin load', async config => {
    const ctx = new Context()
    await expect(ctx.plugin(nodeCore, config as never)).rejects.toBeInstanceOf(NodeCoreConfigError)
    expect(ctx.get('nodeCore')).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('returns deeply immutable, detached, JSON-serializable portable values', async () => {
    const { ctx, service } = await mount()
    const snapshot = service.metadata
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.product)).toBe(true)
    expect(Object.isFrozen(snapshot.capabilities)).toBe(true)
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot)
    expect(snapshot).not.toHaveProperty('ctx')
    expect(JSON.stringify(snapshot)).not.toContain('/home/')
    await ctx.fiber.dispose()
  })
})

describe('@paios/node-core effect-scoped capabilities', () => {
  it('orders registrations deterministically and removes them with their owner', async () => {
    const { ctx, service } = await mount()
    const owner = ctx.extend()
    const contributor = owner.plugin(local => {
      service.contributeCapability(local, { id: 'workspace.read', version: 2 })
      service.contributeCapability(local, { id: 'session.inspect', version: 1 })
    })
    await contributor

    expect(service.metadata.capabilities).toEqual([
      { id: 'session.inspect', version: 1 },
      { id: 'workspace.read', version: 2 },
    ])
    await contributor.dispose()
    expect(service.metadata.capabilities).toEqual([])
    await ctx.fiber.dispose()
  })

  it('distinguishes exact duplicates from version conflicts', async () => {
    const { ctx, service } = await mount()
    service.contributeCapability(ctx, { id: 'session.inspect', version: 1 })
    expect(() => service.contributeCapability(ctx, { id: 'session.inspect', version: 1 }))
      .toThrow(DuplicateCapabilityError)
    expect(() => service.contributeCapability(ctx, { id: 'session.inspect', version: 2 }))
      .toThrow(CapabilityVersionConflictError)
    await ctx.fiber.dispose()
  })
})

describe('@paios/node-core bounded health and disposal', () => {
  it('degrades with bounded codes and recovers without retaining raw errors', async () => {
    const { ctx, service } = await mount()
    const contribution = service.contributeHealth(ctx, {
      id: 'local.persistence',
      state: 'degraded',
      code: 'unavailable',
    })
    expect(service.health).toMatchObject({
      state: 'degraded',
      issues: [{ id: 'local.persistence', code: 'unavailable' }],
    })
    expect(JSON.stringify(service.health)).not.toContain('Error')

    contribution.update({ id: 'local.persistence', state: 'healthy' })
    expect(service.health).toMatchObject({ state: 'alive', issues: [] })
    await ctx.fiber.dispose()
  })

  it('reports stopping, removes contributions, unregisters the service, and tears down quiescently', async () => {
    const { ctx, fiber, service } = await mount()
    service.contributeCapability(ctx, { id: 'session.inspect', version: 1 })
    service.contributeHealth(ctx, { id: 'runtime', state: 'healthy' })

    await fiber.dispose()
    expect(service.metadata.lifecycle).toBe('stopping')
    expect(service.metadata.capabilities).toEqual([])
    expect(service.health).toMatchObject({ state: 'stopping', issues: [] })
    expect(ctx.get('nodeCore')).toBeUndefined()
    expect(fiber.getEffects()).toEqual([])
    await ctx.fiber.dispose()
  })
})
