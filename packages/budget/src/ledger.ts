// The budget ledger — the pure, framework-decoupled heart of the guard.
//
// It answers exactly one question: "given what has been spent recently, may the
// next trigger firing drive a turn?" It bounds cost two ways over a rolling
// window (decision D8): a TOKEN budget (Σ input+output tokens vs a cap — the
// real quota cost) and a RATE cap (max firings vs a cap — cheap insurance that
// holds even when a provider reports no token usage). Nothing here imports dsh
// or Node; the clock is injected, so the unit tests drive it deterministically.

/** Configured caps. Omitting a cap disables that dimension. */
export interface BudgetLimits {
  /** Rolling window length in ms. Everything older than `now - windowMs` ages out. */
  windowMs: number
  /** Max summed input+output tokens allowed within the window. Omit → no token cap. */
  maxTokens?: number
  /** Max wake firings allowed within the window. Omit → no rate cap. */
  maxWakes?: number
}

/** The waker's verdict for one firing. */
export interface WakeDecision {
  /** Whether the firing may drive a turn. */
  allowed: boolean
  /** Human-readable cause when refused — goes to the visible skip log. */
  reason?: string
}

/** A point-in-time view of the ledger, for logs and inspection. */
export interface BudgetSnapshot {
  tokensInWindow: number
  wakesInWindow: number
  windowMs: number
  maxTokens?: number
  maxWakes?: number
}

/**
 * A rolling-window accountant enforcing a token budget and a rate cap.
 *
 * Two independent streams feed it: `record(tokens)` from the turn-usage feed
 * (every turn, trigger-driven or autonomous), and `tryConsume()` from the waker
 * before each firing. `tryConsume` gates on ALREADY-accumulated spend — a
 * firing's own cost cannot be known before it runs — so once spend crosses a
 * cap the next firing is refused until enough spend/firings age out of the
 * window. Time only enters through the injected `now`.
 */
export class BudgetLedger {
  private readonly windowMs: number
  private readonly maxTokens?: number
  private readonly maxWakes?: number
  private readonly now: () => number
  /** Token spend events within (or recently within) the window. */
  private tokenEvents: Array<{ t: number; tokens: number }> = []
  /** Wake timestamps within (or recently within) the window. */
  private wakeTimes: number[] = []

  constructor(limits: BudgetLimits, now: () => number = Date.now) {
    if (!(limits.windowMs > 0)) {
      throw new Error(`@paios/budget: windowMs must be > 0, got ${limits.windowMs}`)
    }
    if (limits.maxTokens !== undefined && !(limits.maxTokens >= 0)) {
      throw new Error(`@paios/budget: maxTokens must be >= 0, got ${limits.maxTokens}`)
    }
    if (limits.maxWakes !== undefined && !(limits.maxWakes >= 0)) {
      throw new Error(`@paios/budget: maxWakes must be >= 0, got ${limits.maxWakes}`)
    }
    this.windowMs = limits.windowMs
    this.maxTokens = limits.maxTokens
    this.maxWakes = limits.maxWakes
    this.now = now
  }

  /**
   * Record tokens a turn consumed (input + output). Accounts EVERY turn — trigger
   * firings and autonomous goal rounds alike — so the ledger reflects real spend,
   * not just what the waker gated. Non-positive amounts are ignored.
   */
  record(tokens: number): void {
    if (!(tokens > 0)) return
    this.tokenEvents.push({ t: this.now(), tokens })
    this.prune()
  }

  /**
   * Attempt to consume one wake. Refuses (recording nothing) when either cap is
   * already met; otherwise records the firing against the rate cap and allows it.
   * Only call this when a firing is actually about to drive a turn, so a no-op
   * firing (no idle target) never consumes rate budget.
   */
  tryConsume(): WakeDecision {
    this.prune()
    if (this.maxTokens !== undefined) {
      const spent = this.tokensInWindow()
      if (spent >= this.maxTokens) {
        return { allowed: false, reason: `over token budget (${spent}/${this.maxTokens} tokens in ${this.windowLabel()})` }
      }
    }
    if (this.maxWakes !== undefined && this.wakeTimes.length >= this.maxWakes) {
      return { allowed: false, reason: `over rate cap (${this.wakeTimes.length}/${this.maxWakes} wakes in ${this.windowLabel()})` }
    }
    this.wakeTimes.push(this.now())
    return { allowed: true }
  }

  /** Clear the window immediately — a manual "re-allow now" independent of the clock. */
  reset(): void {
    this.tokenEvents = []
    this.wakeTimes = []
  }

  /** A pruned snapshot for logging / tests. */
  snapshot(): BudgetSnapshot {
    this.prune()
    return {
      tokensInWindow: this.tokensInWindow(),
      wakesInWindow: this.wakeTimes.length,
      windowMs: this.windowMs,
      maxTokens: this.maxTokens,
      maxWakes: this.maxWakes,
    }
  }

  /** Drop everything that has aged out of the window (`t <= now - windowMs`). */
  private prune(): void {
    const cutoff = this.now() - this.windowMs
    if (this.tokenEvents.length > 0) this.tokenEvents = this.tokenEvents.filter((e) => e.t > cutoff)
    if (this.wakeTimes.length > 0) this.wakeTimes = this.wakeTimes.filter((t) => t > cutoff)
  }

  private tokensInWindow(): number {
    let sum = 0
    for (const e of this.tokenEvents) sum += e.tokens
    return sum
  }

  private windowLabel(): string {
    return `${Math.round(this.windowMs / 1000)}s window`
  }
}
