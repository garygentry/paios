import { describe, expect, it } from 'vitest'
import { createWaker } from './wake.js'
import type { AgentsView, WakeableAgent } from './types.js'

/** A fake agent that records the messages it was woken with. */
function fakeAgent(id: string, status: 'idle' | 'running'): WakeableAgent & { woke: string[]; plugins: string[] } {
  const woke: string[] = []
  const plugins: string[] = []
  return {
    id,
    status,
    woke,
    plugins,
    followup(message) {
      const block = message.content[0]
      woke.push(block && block.type === 'text' ? block.text : '')
      plugins.push(message.source.kind === 'plugin' ? message.source.plugin : message.source.kind)
    },
  }
}

function viewOf(agents: WakeableAgent[]): AgentsView {
  return {
    get: (id) => agents.find((a) => a.id === id),
    list: () => agents,
    roots: () => agents,
  }
}

describe('createWaker', () => {
  it('wakes a specific resident by sessionId and names the plugin paios-<kind>', () => {
    const resident = fakeAgent('resident-1', 'idle')
    const other = fakeAgent('other', 'idle')
    const wake = createWaker(viewOf([resident, other]), { sessionId: 'resident-1' })

    const woken = wake('schedule', { text: 'wake up' })

    expect(woken).toBe(1)
    expect(resident.woke).toEqual(['wake up'])
    expect(resident.plugins).toEqual(['paios-schedule'])
    expect(other.woke).toEqual([]) // targeting is deterministic — only the resident
  })

  it('does not wake a running agent', () => {
    const resident = fakeAgent('resident-1', 'running')
    const wake = createWaker(viewOf([resident]), { sessionId: 'resident-1' })

    expect(wake('webhook', { text: 'hi' })).toBe(0)
    expect(resident.woke).toEqual([])
  })

  it('returns 0 when the targeted session is not present', () => {
    const wake = createWaker(viewOf([fakeAgent('someone', 'idle')]), { sessionId: 'missing' })
    expect(wake('fswatch', { text: 'hi' })).toBe(0)
  })

  it('with no target, wakes every idle root and skips running ones', () => {
    const a = fakeAgent('a', 'idle')
    const b = fakeAgent('b', 'running')
    const c = fakeAgent('c', 'idle')
    const wake = createWaker(viewOf([a, b, c]), {})

    expect(wake('schedule', { text: 'tick' })).toBe(2)
    expect(a.woke).toEqual(['tick'])
    expect(b.woke).toEqual([])
    expect(c.woke).toEqual(['tick'])
  })

  it('falls back to list() when roots() is not provided', () => {
    const a = fakeAgent('a', 'idle')
    const view: AgentsView = { get: () => undefined, list: () => [a] }
    const wake = createWaker(view, {})
    expect(wake('schedule', { text: 'x' })).toBe(1)
    expect(a.woke).toEqual(['x'])
  })
})

describe('createWaker — budget gate', () => {
  it('refuses the wake (no followup) when the gate denies it', () => {
    const resident = fakeAgent('resident-1', 'idle')
    const wake = createWaker(viewOf([resident]), { sessionId: 'resident-1' }, () => ({
      allowed: false,
      reason: 'over token budget',
    }))

    expect(wake('schedule', { text: 'wake up' })).toBe(0)
    expect(resident.woke).toEqual([]) // gate refused before any turn was driven
  })

  it('wakes normally when the gate allows it', () => {
    const resident = fakeAgent('resident-1', 'idle')
    const wake = createWaker(viewOf([resident]), { sessionId: 'resident-1' }, () => ({ allowed: true }))

    expect(wake('webhook', { text: 'go' })).toBe(1)
    expect(resident.woke).toEqual(['go'])
  })

  it('does not consult the gate when there is no idle agent to wake (no wasted budget)', () => {
    const resident = fakeAgent('resident-1', 'running')
    let consulted = 0
    const wake = createWaker(viewOf([resident]), { sessionId: 'resident-1' }, (kind) => {
      consulted++
      return { allowed: true, reason: kind }
    })

    expect(wake('schedule', { text: 'x' })).toBe(0)
    expect(consulted).toBe(0) // busy target → the gate is never asked, so no firing is consumed
  })

  it('consults the gate once per firing, receiving the source kind', () => {
    const resident = fakeAgent('resident-1', 'idle')
    const kinds: string[] = []
    const wake = createWaker(viewOf([resident]), { sessionId: 'resident-1' }, (kind) => {
      kinds.push(kind)
      return { allowed: true }
    })

    wake('fswatch', { text: 'x' })
    expect(kinds).toEqual(['fswatch'])
  })
})
