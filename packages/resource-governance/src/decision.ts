import type { CapabilityDenyCode } from '@paios/capability'
import {
  type BudgetDimension,
  ResourceGovernanceError,
  freeze,
  isInstant,
} from './record.js'
import { type BudgetLedger, scopeLedger } from './ledger.js'
import { type BudgetPolicy, budgetPolicySchema } from './policy.js'

// The reason a cumulative budget is spent.
export type ExhaustedReason = 'token' | 'tool' | 'delegation-fanout' | 'delegation-depth'

/**
 * The budget decision, returned as data (the M6.5 pattern) for the capability
 * authorizer / preset / coordinator to enforce (rule 5):
 *   - `allow`     — within budget;
 *   - `throttle`  — the rate window is full: backpressure, with `retryAfterMs`;
 *   - `exhausted` — a cumulative cap is hit, carrying the M2.6 `usage-exhausted`
 *                   deny code so the existing authorizer path enforces it.
 */
export type BudgetDecision =
  | { readonly decision: 'allow'; readonly dimension: BudgetDimension }
  | { readonly decision: 'throttle'; readonly dimension: 'rate'; readonly retryAfterMs: number }
  | {
      readonly decision: 'exhausted'
      readonly dimension: BudgetDimension
      readonly code: 'usage-exhausted'
      readonly reason: ExhaustedReason
    }

/** The consumption a caller is about to make, judged against the budget. */
export interface BudgetRequest {
  readonly dimension: BudgetDimension
  readonly amount: number
  // For a `delegation` request: the current chain depth of this delegation.
  readonly depth?: number
}

function assertRequest(request: BudgetRequest): void {
  const dimensionOk = request.dimension === 'rate' || request.dimension === 'token'
    || request.dimension === 'tool' || request.dimension === 'delegation'
  const amountOk = Number.isSafeInteger(request.amount) && request.amount >= 0
  const depthOk = request.depth === undefined
    || (Number.isSafeInteger(request.depth) && request.depth >= 1)
  if (!dimensionOk || !amountOk || !depthOk) {
    throw new ResourceGovernanceError('invalid-input')
  }
}

const exhausted = (dimension: BudgetDimension, reason: ExhaustedReason): BudgetDecision =>
  freeze({ decision: 'exhausted', dimension, code: 'usage-exhausted', reason } as const)

/**
 * Evaluate one consumption against the scope's ledger and the node's policy at
 * the instant `now`. Pure and fail-closed: an absent policy dimension is
 * ungoverned (`allow`); a spent cumulative cap is `exhausted`; a full rate window
 * is `throttle` with a `retryAfterMs` backpressure hint. Only structural misuse
 * throws `invalid-input`.
 */
export function evaluateBudget(
  ledger: BudgetLedger,
  scopeId: string,
  request: BudgetRequest,
  policy: unknown,
  now: unknown,
): BudgetDecision {
  const parsedPolicy = budgetPolicySchema.safeParse(policy)
  if (!parsedPolicy.success) throw new ResourceGovernanceError('invalid-input')
  if (typeof scopeId !== 'string' || !isInstant(now)) {
    throw new ResourceGovernanceError('invalid-input')
  }
  assertRequest(request)

  const scope = scopeLedger(ledger, scopeId)
  const limits: BudgetPolicy = parsedPolicy.data
  const nowMs = Date.parse(now)

  if (request.dimension === 'token') {
    if (limits.token && scope.tokenConsumed + request.amount > limits.token.maxTokens) {
      return exhausted('token', 'token')
    }
    return freeze({ decision: 'allow', dimension: 'token' } as const)
  }

  if (request.dimension === 'tool') {
    if (limits.tool && scope.toolCalls + request.amount > limits.tool.maxCalls) {
      return exhausted('tool', 'tool')
    }
    return freeze({ decision: 'allow', dimension: 'tool' } as const)
  }

  if (request.dimension === 'delegation') {
    if (limits.delegation) {
      if (request.depth !== undefined && request.depth > limits.delegation.maxDepth) {
        return exhausted('delegation', 'delegation-depth')
      }
      if (scope.delegationFanOut + request.amount > limits.delegation.maxFanOut) {
        return exhausted('delegation', 'delegation-fanout')
      }
    }
    return freeze({ decision: 'allow', dimension: 'delegation' } as const)
  }

  // rate
  if (limits.rate) {
    const { maxRequests, windowMs } = limits.rate
    const windowStart = nowMs - windowMs
    const inWindow = scope.rateEvents.filter(event => Date.parse(event.at) > windowStart)
    const consumed = inWindow.reduce((sum, event) => sum + event.amount, 0)
    if (consumed + request.amount > maxRequests) {
      // Backpressure: retry once the oldest in-window event ages out.
      const oldestMs = inWindow.reduce(
        (min, event) => Math.min(min, Date.parse(event.at)),
        Number.POSITIVE_INFINITY,
      )
      const retryAfterMs = Number.isFinite(oldestMs)
        ? Math.max(1, oldestMs + windowMs - nowMs)
        : windowMs
      return freeze({ decision: 'throttle', dimension: 'rate', retryAfterMs } as const)
    }
  }
  return freeze({ decision: 'allow', dimension: 'rate' } as const)
}

// Type-only compat: budget exhaustion maps onto the M2.6 `usage-exhausted` deny
// so the capability authorizer enforces it (rule 5). Erased at build
// (`dist/index.js` imports only zod); a drift in the capability deny vocabulary
// breaks the build here, the way M6.5 pins the M6.4 request shape.
type Extends<A, B> = [A] extends [B] ? true : never
const _exhaustedCompat: Extends<'usage-exhausted', CapabilityDenyCode> = true
void _exhaustedCompat
