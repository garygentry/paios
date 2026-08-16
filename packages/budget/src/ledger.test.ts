import { describe, expect, it } from 'vitest'
import { BudgetLedger } from './ledger.js'

/** A hand-cranked clock so window behavior is deterministic. */
function fakeClock(start = 0) {
  let t = start
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms
    },
    set: (ms: number) => {
      t = ms
    },
  }
}

describe('BudgetLedger — construction', () => {
  it('rejects a non-positive window', () => {
    expect(() => new BudgetLedger({ windowMs: 0 })).toThrow(/windowMs must be > 0/)
    expect(() => new BudgetLedger({ windowMs: -1 })).toThrow(/windowMs must be > 0/)
  })

  it('rejects negative caps', () => {
    expect(() => new BudgetLedger({ windowMs: 1000, maxTokens: -1 })).toThrow(/maxTokens must be >= 0/)
    expect(() => new BudgetLedger({ windowMs: 1000, maxWakes: -1 })).toThrow(/maxWakes must be >= 0/)
  })

  it('with no caps configured, never refuses', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000 }, clock.now)
    ledger.record(1_000_000)
    for (let i = 0; i < 100; i++) expect(ledger.tryConsume().allowed).toBe(true)
  })
})

describe('BudgetLedger — rate cap', () => {
  it('allows up to maxWakes firings, then refuses', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxWakes: 3 }, clock.now)

    expect(ledger.tryConsume().allowed).toBe(true)
    expect(ledger.tryConsume().allowed).toBe(true)
    expect(ledger.tryConsume().allowed).toBe(true)

    const refused = ledger.tryConsume()
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toMatch(/rate cap \(3\/3 wakes/)
  })

  it('a refused firing does not consume a slot (records nothing)', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxWakes: 1 }, clock.now)
    expect(ledger.tryConsume().allowed).toBe(true)
    expect(ledger.tryConsume().allowed).toBe(false)
    expect(ledger.tryConsume().allowed).toBe(false)
    expect(ledger.snapshot().wakesInWindow).toBe(1) // still just the one allowed firing
  })

  it('re-allows once earlier firings age out of the window', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxWakes: 2 }, clock.now)

    ledger.tryConsume() // t=0
    ledger.tryConsume() // t=0
    expect(ledger.tryConsume().allowed).toBe(false) // at cap

    clock.advance(1001) // both firings now older than the window
    expect(ledger.tryConsume().allowed).toBe(true)
    expect(ledger.snapshot().wakesInWindow).toBe(1)
  })

  it('a firing exactly at the window edge has aged out', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxWakes: 1 }, clock.now)
    ledger.tryConsume() // t=0
    clock.advance(1000) // cutoff = now - windowMs = 0; t=0 events are dropped (t > cutoff is false)
    expect(ledger.tryConsume().allowed).toBe(true)
  })
})

describe('BudgetLedger — token budget', () => {
  it('refuses once accumulated spend reaches the cap', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxTokens: 100 }, clock.now)

    expect(ledger.tryConsume().allowed).toBe(true) // nothing spent yet
    ledger.record(60)
    expect(ledger.tryConsume().allowed).toBe(true) // 60 < 100
    ledger.record(40) // now 100 in window

    const refused = ledger.tryConsume()
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toMatch(/token budget \(100\/100 tokens/)
  })

  it('sums input+output across many turns/steps', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxTokens: 50 }, clock.now)
    ledger.record(20)
    ledger.record(20)
    expect(ledger.snapshot().tokensInWindow).toBe(40)
    expect(ledger.tryConsume().allowed).toBe(true)
    ledger.record(10) // 50 total
    expect(ledger.tryConsume().allowed).toBe(false)
  })

  it('re-allows once spend ages out of the window', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxTokens: 100 }, clock.now)
    ledger.record(100) // t=0, at cap
    expect(ledger.tryConsume().allowed).toBe(false)

    clock.advance(1001) // spend aged out
    expect(ledger.snapshot().tokensInWindow).toBe(0)
    expect(ledger.tryConsume().allowed).toBe(true)
  })

  it('ignores non-positive token records', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxTokens: 10 }, clock.now)
    ledger.record(0)
    ledger.record(-5)
    expect(ledger.snapshot().tokensInWindow).toBe(0)
  })
})

describe('BudgetLedger — both caps together', () => {
  it('token cap fires before the rate cap when spend is high', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxTokens: 50, maxWakes: 10 }, clock.now)
    ledger.record(50)
    const refused = ledger.tryConsume()
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toMatch(/token budget/)
  })

  it('rate cap fires before the token cap when firings are frequent but cheap', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxTokens: 10_000, maxWakes: 2 }, clock.now)
    ledger.record(5) // cheap turns
    ledger.tryConsume()
    ledger.tryConsume()
    const refused = ledger.tryConsume()
    expect(refused.allowed).toBe(false)
    expect(refused.reason).toMatch(/rate cap/)
  })
})

describe('BudgetLedger — reset & snapshot', () => {
  it('reset clears spend and firings immediately, independent of the clock', () => {
    const clock = fakeClock()
    const ledger = new BudgetLedger({ windowMs: 1000, maxTokens: 100, maxWakes: 1 }, clock.now)
    ledger.record(100)
    ledger.tryConsume()
    expect(ledger.tryConsume().allowed).toBe(false)

    ledger.reset()
    expect(ledger.snapshot()).toMatchObject({ tokensInWindow: 0, wakesInWindow: 0 })
    expect(ledger.tryConsume().allowed).toBe(true)
  })

  it('snapshot echoes the configured caps', () => {
    const ledger = new BudgetLedger({ windowMs: 60_000, maxTokens: 200, maxWakes: 8 })
    expect(ledger.snapshot()).toMatchObject({ windowMs: 60_000, maxTokens: 200, maxWakes: 8 })
  })
})
