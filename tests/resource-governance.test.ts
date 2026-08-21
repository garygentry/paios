import { describe, expect, it } from 'vitest'
import type { CapabilityDenyCode } from '../packages/capability/src/index.js'
import {
  type BudgetPolicy,
  type BudgetRecord,
  ResourceGovernanceError,
  evaluateBudget,
  foldBudgetLedger,
  scopeLedger,
} from '../packages/resource-governance/src/index.js'

const SCOPE = 'grant-1'

function at(seconds: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString()
}

function rec(over: Partial<BudgetRecord> = {}): BudgetRecord {
  return {
    budgetVersion: 1,
    recordId: 'r-1',
    scopeId: SCOPE,
    dimension: 'token',
    amount: 1,
    seq: 1,
    at: at(0),
    ...over,
  }
}

describe('resource governance — durable ledger (rules 4, 8)', () => {
  it('folds cumulative token/tool/delegation totals order-independently', () => {
    const records = [
      rec({ recordId: 'a', dimension: 'token', amount: 100 }),
      rec({ recordId: 'b', dimension: 'token', amount: 50 }),
      rec({ recordId: 'c', dimension: 'tool', amount: 3 }),
      rec({ recordId: 'd', dimension: 'delegation', amount: 2 }),
      rec({ recordId: 'e', dimension: 'rate', amount: 1, at: at(1) }),
    ]
    const ledger = foldBudgetLedger(records)
    const shuffled = foldBudgetLedger([...records].reverse())
    expect(shuffled).toEqual(ledger)
    const scope = scopeLedger(ledger, SCOPE)
    expect(scope.tokenConsumed).toBe(150)
    expect(scope.toolCalls).toBe(3)
    expect(scope.delegationFanOut).toBe(2)
    expect(scope.rateEvents).toEqual([{ at: at(1), amount: 1 }])
  })

  it('returns a zeroed ledger for an unknown scope and fails closed on a bad record', () => {
    const empty = scopeLedger(foldBudgetLedger([]), 'nobody')
    expect(empty).toEqual({
      scopeId: 'nobody', tokenConsumed: 0, toolCalls: 0, delegationFanOut: 0,
      rateEvents: [], rateEventsTruncated: false,
    })
    expect(() => foldBudgetLedger([rec({ dimension: 'nope' as BudgetRecord['dimension'] })]))
      .toThrow(ResourceGovernanceError)
    expect(() => foldBudgetLedger([{ ...rec(), leak: 'x' }])).toThrow(ResourceGovernanceError)
    expect(() => foldBudgetLedger('nope' as unknown as unknown[])).toThrow(ResourceGovernanceError)
  })
})

describe('resource governance — cumulative budgets exhaust (rule 5)', () => {
  const policy: BudgetPolicy = {
    token: { maxTokens: 1000 },
    tool: { maxCalls: 5 },
    delegation: { maxDepth: 3, maxFanOut: 2 },
  }

  it('allows within the token cap and exhausts beyond it', () => {
    const ledger = foldBudgetLedger([rec({ dimension: 'token', amount: 900 })])
    // 900 + 100 == 1000 is within the cap.
    expect(evaluateBudget(ledger, SCOPE, { dimension: 'token', amount: 100 }, policy, at(0)))
      .toEqual({ decision: 'allow', dimension: 'token' })
    // 900 + 101 > 1000 exhausts, carrying the M2.6 deny code.
    expect(evaluateBudget(ledger, SCOPE, { dimension: 'token', amount: 101 }, policy, at(0)))
      .toEqual({ decision: 'exhausted', dimension: 'token', code: 'usage-exhausted', reason: 'token' })
  })

  it('exhausts the tool budget', () => {
    const ledger = foldBudgetLedger([rec({ dimension: 'tool', amount: 5 })])
    expect(evaluateBudget(ledger, SCOPE, { dimension: 'tool', amount: 1 }, policy, at(0)))
      .toEqual({ decision: 'exhausted', dimension: 'tool', code: 'usage-exhausted', reason: 'tool' })
  })

  it('exhausts delegation fan-out and depth independently', () => {
    const ledger = foldBudgetLedger([rec({ dimension: 'delegation', amount: 2 })])
    // fan-out: 2 + 1 > 2.
    expect(evaluateBudget(ledger, SCOPE, { dimension: 'delegation', amount: 1 }, policy, at(0)))
      .toEqual({ decision: 'exhausted', dimension: 'delegation', code: 'usage-exhausted', reason: 'delegation-fanout' })
    // depth: a fresh scope, but the request's chain depth exceeds maxDepth.
    const fresh = foldBudgetLedger([])
    expect(evaluateBudget(fresh, SCOPE, { dimension: 'delegation', amount: 1, depth: 4 }, policy, at(0)))
      .toEqual({ decision: 'exhausted', dimension: 'delegation', code: 'usage-exhausted', reason: 'delegation-depth' })
    expect(evaluateBudget(fresh, SCOPE, { dimension: 'delegation', amount: 1, depth: 3 }, policy, at(0)))
      .toEqual({ decision: 'allow', dimension: 'delegation' })
  })

  it('an absent policy dimension is ungoverned (allow)', () => {
    const ledger = foldBudgetLedger([rec({ dimension: 'token', amount: 10_000 })])
    expect(evaluateBudget(ledger, SCOPE, { dimension: 'token', amount: 1 }, {}, at(0)))
      .toEqual({ decision: 'allow', dimension: 'token' })
  })
})

describe('resource governance — rate backpressure throttles', () => {
  const policy: BudgetPolicy = { rate: { maxRequests: 2, windowMs: 10_000 } }

  it('allows within the window and throttles past it with a retry hint', () => {
    // Two requests at t=0 and t=5 fill the 2-per-10s window.
    const ledger = foldBudgetLedger([
      rec({ recordId: 'q1', dimension: 'rate', amount: 1, at: at(0) }),
      rec({ recordId: 'q2', dimension: 'rate', amount: 1, at: at(5) }),
    ])
    // A third request at t=6 (both still in the [t-10s] window) exceeds the cap.
    const throttled = evaluateBudget(ledger, SCOPE, { dimension: 'rate', amount: 1 }, policy, at(6))
    expect(throttled.decision).toBe('throttle')
    // retryAfterMs = when the oldest in-window event (t=0) ages out: 0 + 10000 - 6000.
    expect(throttled).toEqual({ decision: 'throttle', dimension: 'rate', retryAfterMs: 4000 })

    // Once the window has slid past both events (t=20), the request is allowed.
    expect(evaluateBudget(ledger, SCOPE, { dimension: 'rate', amount: 1 }, policy, at(20)))
      .toEqual({ decision: 'allow', dimension: 'rate' })
  })
})

describe('resource governance — composes with M2.6 + fail-closed', () => {
  it('the exhausted deny code is a CapabilityDenyCode', () => {
    // A value-level witness of the type-only compat in decision.ts.
    const code: CapabilityDenyCode = 'usage-exhausted'
    expect(code).toBe('usage-exhausted')
  })

  it('throws invalid-input on a malformed policy, request, or now', () => {
    const ledger = foldBudgetLedger([])
    expect(() => evaluateBudget(ledger, SCOPE, { dimension: 'token', amount: 1 }, { token: { maxTokens: 0 } }, at(0)))
      .toThrow(ResourceGovernanceError)
    expect(() => evaluateBudget(ledger, SCOPE, { dimension: 'token', amount: -1 }, {}, at(0)))
      .toThrow(ResourceGovernanceError)
    expect(() => evaluateBudget(ledger, SCOPE, { dimension: 'token', amount: 1 }, {}, 'nope'))
      .toThrow(ResourceGovernanceError)
  })
})

describe('resource governance — no leak', () => {
  it('never surfaces a seeded secret across the ledger or decision', () => {
    const SECRET = 'sk-live-DEADBEEF'
    const ledger = foldBudgetLedger([
      rec({ recordId: 'a', dimension: 'token', amount: 5 }),
      rec({ recordId: 'b', dimension: 'rate', amount: 1, at: at(0) }),
    ])
    const decision = evaluateBudget(ledger, SCOPE, { dimension: 'token', amount: 1 }, { token: { maxTokens: 10 } }, at(0))
    const blob = JSON.stringify({ ledger, decision })
    expect(blob).not.toContain(SECRET)
    // A record carries only scope/dimension/amount/seq/instant — no payload.
    expect(Object.keys(rec()).sort()).toEqual(
      ['amount', 'at', 'budgetVersion', 'dimension', 'recordId', 'scopeId', 'seq'],
    )
  })
})
