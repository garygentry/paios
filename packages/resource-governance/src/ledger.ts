import {
  RG_LIMITS,
  RESOURCE_GOVERNANCE_API_VERSION,
  freeze,
  parseRecords,
} from './record.js'

/** A bounded, redaction-safe recent rate event: an instant and units consumed. */
export interface RateEvent {
  readonly at: string
  readonly amount: number
}

/** The rebuildable per-scope budget accounting. Counts and instants only. */
export interface ScopeLedger {
  readonly scopeId: string
  readonly tokenConsumed: number
  readonly toolCalls: number
  readonly delegationFanOut: number
  readonly rateEvents: readonly Readonly<RateEvent>[]
  readonly rateEventsTruncated: boolean
}

/**
 * A frozen, node-owned budget ledger — a rebuildable projection of the
 * consumption records (rule 8). Cumulative token/tool/delegation totals are
 * commutative (order-independent), and the rate window keeps a bounded list of
 * the most recent events so the sliding-window decision needs no clock.
 */
export interface BudgetLedger {
  readonly budgetVersion: typeof RESOURCE_GOVERNANCE_API_VERSION
  readonly scopes: readonly Readonly<ScopeLedger>[]
}

interface Accumulator {
  tokenConsumed: number
  toolCalls: number
  delegationFanOut: number
  rate: { at: string; recordId: string; amount: number }[]
}

const ZERO_SCOPE: Omit<ScopeLedger, 'scopeId'> = Object.freeze({
  tokenConsumed: 0,
  toolCalls: 0,
  delegationFanOut: 0,
  rateEvents: Object.freeze([]),
  rateEventsTruncated: false,
})

/**
 * Fold node-owned records into the budget ledger. Order-independent: cumulative
 * counters are commutative and the rate window is sorted by `(at, recordId)`, so
 * a shuffled input yields a byte-identical ledger. Fail-closed on a malformed
 * record or overflow; the rate window is bounded (`rateEventsTruncated` reports a
 * drop, never a silent cap).
 */
export function foldBudgetLedger(records: readonly unknown[]): Readonly<BudgetLedger> {
  const parsed = parseRecords(records)
  const byScope = new Map<string, Accumulator>()

  for (const record of parsed) {
    let acc = byScope.get(record.scopeId)
    if (!acc) {
      acc = { tokenConsumed: 0, toolCalls: 0, delegationFanOut: 0, rate: [] }
      byScope.set(record.scopeId, acc)
    }
    if (record.dimension === 'token') acc.tokenConsumed += record.amount
    else if (record.dimension === 'tool') acc.toolCalls += record.amount
    else if (record.dimension === 'delegation') acc.delegationFanOut += record.amount
    else acc.rate.push({ at: record.at, recordId: record.recordId, amount: record.amount })
  }

  const scopes = [...byScope.entries()]
    .map(([scopeId, acc]) => {
      const ordered = acc.rate.sort((left, right) => {
        if (left.at !== right.at) return left.at < right.at ? -1 : 1
        return left.recordId.localeCompare(right.recordId)
      })
      const truncated = ordered.length > RG_LIMITS.maxWindowEvents
      // Keep the newest events when bounded.
      const kept = truncated ? ordered.slice(ordered.length - RG_LIMITS.maxWindowEvents) : ordered
      return freeze({
        scopeId,
        tokenConsumed: acc.tokenConsumed,
        toolCalls: acc.toolCalls,
        delegationFanOut: acc.delegationFanOut,
        rateEvents: kept.map(event => freeze({ at: event.at, amount: event.amount })),
        rateEventsTruncated: truncated,
      })
    })
    .sort((left, right) => left.scopeId.localeCompare(right.scopeId))

  return freeze({ budgetVersion: RESOURCE_GOVERNANCE_API_VERSION, scopes })
}

/** The per-scope accounting, or a zeroed ledger for an unknown scope. */
export function scopeLedger(ledger: BudgetLedger, scopeId: string): Readonly<ScopeLedger> {
  const found = ledger.scopes.find(scope => scope.scopeId === scopeId)
  return found ?? freeze({ scopeId, ...ZERO_SCOPE })
}
