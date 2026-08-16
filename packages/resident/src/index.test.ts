import { describe, expect, it } from 'vitest'
import { apply, name } from './index.js'

// Minimal fakes standing in for the dsh Context + AgentPresets service.
function makeCtx(opts: { composed?: string | undefined } = {}) {
  const mounts: Array<{ id: string; preset: string }> = []
  const listeners: Array<(p: { agent: { id: string; ctx: unknown } }) => unknown> = []
  const agentPresets = {
    composedPreset: () => opts.composed,
    mount: async (_ctx: unknown, preset: string) => {
      mounts.push({ id: 'via-mount', preset })
    },
  }
  const ctx = {
    on: (_event: 'agent/created', l: (p: { agent: { id: string; ctx: unknown } }) => unknown) => {
      listeners.push(l)
    },
    get: (_service: 'agentPresets') => agentPresets as never,
  }
  const fire = async (id: string) => {
    for (const l of listeners) await l({ agent: { id, ctx: {} } })
  }
  return { ctx: ctx as never, mounts, fire }
}

describe('@paios/resident', () => {
  it('exposes the cordis plugin name', () => {
    expect(name).toBe('paios-resident')
  })

  it('mounts the configured preset for the matching resident', async () => {
    const { ctx, mounts, fire } = makeCtx()
    apply(ctx, { preset: 'paios-resident', sessionId: 'session-abc' })
    await fire('session-abc')
    expect(mounts).toEqual([{ id: 'via-mount', preset: 'paios-resident' }])
  })

  it('skips an agent whose id does not match the pinned sessionId', async () => {
    const { ctx, mounts, fire } = makeCtx()
    apply(ctx, { preset: 'paios-resident', sessionId: 'session-abc' })
    await fire('session-other')
    expect(mounts).toEqual([])
  })

  it('skips an agent that already joined a preset (e.g. a browser session)', async () => {
    const { ctx, mounts, fire } = makeCtx({ composed: 'standard' })
    apply(ctx, { preset: 'paios-resident' }) // no sessionId → any preset-less agent
    await fire('session-xyz')
    expect(mounts).toEqual([])
  })

  it('mounts for any preset-less agent when no sessionId is pinned', async () => {
    const { ctx, mounts, fire } = makeCtx()
    apply(ctx, { preset: 'paios-resident' })
    await fire('session-anything')
    expect(mounts).toEqual([{ id: 'via-mount', preset: 'paios-resident' }])
  })
})
