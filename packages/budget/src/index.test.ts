import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, name, DEFAULT_SERVICE_NAME } from './index.js'
import type { BudgetContext, BudgetGate, SessionEventLike, SessionLike } from './types.js'

/**
 * A fake plugin ctx that captures the session/event listener and the provided
 * service, so a test can feed events and then exercise the gate.
 */
function fakeCtx() {
  let listener: ((s: SessionLike, e: SessionEventLike) => void) | undefined
  const provided = new Map<string, unknown>()
  const ctx: BudgetContext = {
    on(event, l) {
      expect(event).toBe('session/event')
      listener = l as typeof listener
      return undefined
    },
    provide(name, value) {
      provided.set(name, value)
      return undefined
    },
  }
  return {
    ctx,
    emit: (s: SessionLike, e: SessionEventLike) => listener?.(s, e),
    gate: (serviceName = DEFAULT_SERVICE_NAME) => provided.get(serviceName) as BudgetGate,
  }
}

/** An assistant/message event carrying usage. */
function usageEvent(inputTokens: number, outputTokens: number): SessionEventLike {
  return { type: 'assistant/message', data: { usage: { inputTokens, outputTokens } } }
}

let logSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  logSpy.mockRestore()
})

describe('@paios/budget apply', () => {
  it('provides a gate under the default service name and logs its arming', () => {
    const h = fakeCtx()
    apply(h.ctx, { windowMs: 1000, maxWakes: 5 })
    expect(typeof h.gate().tryConsume).toBe('function')
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining(`[${name}] armed`))
  })

  it('accounts assistant/message usage into the token budget', () => {
    const h = fakeCtx()
    apply(h.ctx, { windowMs: 60_000, maxTokens: 100 })
    const session: SessionLike = { id: 'session-abc' }

    expect(h.gate().tryConsume('schedule').allowed).toBe(true) // nothing spent yet
    h.emit(session, usageEvent(60, 40)) // 100 tokens

    const refused = h.gate().tryConsume('schedule')
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toMatch(/token budget/)
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('skipped schedule wake — over token budget'))
  })

  it('ignores events other than assistant/message, and messages with no usage', () => {
    const h = fakeCtx()
    apply(h.ctx, { windowMs: 60_000, maxTokens: 10 })
    const session: SessionLike = { id: 's' }
    h.emit(session, { type: 'turn/end', data: {} })
    h.emit(session, { type: 'assistant/message', data: {} }) // adapter reported no usage
    h.emit(session, { type: 'assistant/chunk', data: { usage: { inputTokens: 999, outputTokens: 999 } } })
    // none of those counted → still under the 10-token cap
    expect(h.gate().tryConsume('webhook').allowed).toBe(true)
  })

  it('counts billed input + output, including disjoint cache tokens', () => {
    const h = fakeCtx()
    apply(h.ctx, { windowMs: 60_000, maxTokens: 10_000 })
    const session: SessionLike = { id: 's' }
    // A real codex step: tiny uncached input, huge cache-read (the replayed history).
    h.emit(session, {
      type: 'assistant/message',
      data: { usage: { inputTokens: 337, outputTokens: 23, cacheReadTokens: 8704, cacheWriteTokens: 1000 } },
    })
    // 337 + 23 + 8704 + 1000 = 10064 ≥ 10000 → next firing refused (would pass if cache were ignored)
    const refused = h.gate().tryConsume('schedule')
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toMatch(/token budget/)
  })

  it('with a sessionId filter, only counts the target session', () => {
    const h = fakeCtx()
    apply(h.ctx, { windowMs: 60_000, maxTokens: 100, sessionId: 'resident-1' })
    h.emit({ id: 'someone-else' }, usageEvent(500, 500)) // ignored
    expect(h.gate().tryConsume('schedule').allowed).toBe(true)
    h.emit({ id: 'resident-1' }, usageEvent(60, 40)) // counted → 100
    expect(h.gate().tryConsume('schedule').allowed).toBe(false)
  })

  it('enforces the rate cap and refuses a firing over it', () => {
    const h = fakeCtx()
    apply(h.ctx, { windowMs: 60_000, maxWakes: 2 })
    expect(h.gate().tryConsume('schedule').allowed).toBe(true)
    expect(h.gate().tryConsume('fswatch').allowed).toBe(true)
    const refused = h.gate().tryConsume('webhook')
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toMatch(/rate cap/)
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('skipped webhook wake — over rate cap'))
  })
})
