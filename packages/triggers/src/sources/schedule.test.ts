import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scheduleSource } from './schedule.js'
import type { FireRequest, TriggerRuntime } from '../types.js'

function fakeRuntime(): TriggerRuntime & { fired: FireRequest[] } {
  const fired: FireRequest[] = []
  return {
    fired,
    fire: (req) => {
      fired.push(req)
      return 1
    },
    log: () => {},
    signal: new AbortController().signal,
  }
}

describe('scheduleSource', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('rejects a non-positive interval at construction', () => {
    expect(() => scheduleSource({ everyMs: 0 })).toThrow(/everyMs/)
    expect(() => scheduleSource({ everyMs: -5 })).toThrow(/everyMs/)
  })

  it('fires on each interval and stops after the disposer runs', () => {
    const rt = fakeRuntime()
    const dispose = scheduleSource({ everyMs: 1000, text: 'tick' }).start(rt)

    expect(rt.fired).toHaveLength(0)
    vi.advanceTimersByTime(1000)
    expect(rt.fired).toHaveLength(1)
    expect(rt.fired[0]?.text).toBe('tick')
    vi.advanceTimersByTime(2000)
    expect(rt.fired).toHaveLength(3)

    dispose?.()
    vi.advanceTimersByTime(5000)
    expect(rt.fired).toHaveLength(3) // no more fires after disposal
  })

  it('uses a default framing when no text is given', () => {
    const rt = fakeRuntime()
    scheduleSource({ everyMs: 500 }).start(rt)
    vi.advanceTimersByTime(500)
    expect(rt.fired[0]?.text).toMatch(/scheduled wake/i)
  })
})
