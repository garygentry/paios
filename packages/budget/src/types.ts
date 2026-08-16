// The @paios/budget seam contracts.
//
// Like the other @paios/* packages, everything here is framework-shaped but
// framework-decoupled: minimal local interfaces describing exactly the fields
// this plugin reads off dsh's live objects, never dsh's own types. So the
// compiled `lib/` carries ZERO dsh imports (runtime or type) — only what dsh
// injects at apply time. index.ts is the only file that touches the real `ctx`.

import type { WakeDecision } from './ledger.js'

/** Plugin config (cordis passes it as apply's second arg). */
export interface BudgetConfig {
  /** Rolling window length in ms. Default 1 hour. */
  windowMs?: number
  /** Max billed-input+output tokens per window (incl. cache tokens). Omit → no token cap (rate cap still applies). */
  maxTokens?: number
  /** Max wake firings per window. Default 12 — a safe always-on ceiling on its own. */
  maxWakes?: number
  /**
   * Account only turns of this session (match the resident's `resumeSessionId`).
   * Omit → account every session's turns (fine for a single-resident deployment).
   */
  sessionId?: string
  /** Cordis service name the gate is provided under. Default `paiosBudget`. */
  serviceName?: string
}

/**
 * The gate the @paios/triggers waker consults before a firing. Provided on `ctx`
 * as a cordis service (`ctx.provide(serviceName, …)`), read lazily by the waker
 * (`ctx.get(serviceName)`) — the same public-seam pattern @paios/resident uses
 * for `agentPresets`. The waker sees only this shape.
 */
export interface BudgetGate {
  /**
   * Attempt to consume one wake for a firing of `sourceKind`. Returns the verdict
   * and, on refusal, logs the visible skip line. Records the firing when allowed.
   */
  tryConsume(sourceKind: string): WakeDecision
}

/** The subset of a dsh `Session` this plugin reads (the real object is a superset). */
export interface SessionLike {
  readonly id: string
}

/**
 * The subset of a `session/event` payload this plugin reads. Token accounting
 * rides `assistant/message` events, whose `data.usage` carries the step's token
 * counts (absent when the adapter reported none).
 *
 * dsh's `TokenUsage` counts are DISJOINT: `inputTokens` is *uncached* input only;
 * cached input is reported separately as `cacheReadTokens`/`cacheWriteTokens`
 * (billed input = the sum of the three). We count billed input + output, because
 * `cacheReadTokens` is the replayed history that dominates a resident turn — and
 * is the exact quantity that blew the context window at ~122 wakes (finding 05).
 * Counting only uncached input+output would undercount real throughput ~25× and
 * the token cap would never bite (observed live: 337 uncached vs 8704 cache-read).
 */
export interface SessionEventLike {
  readonly type: string
  readonly data?: {
    readonly usage?: {
      readonly inputTokens?: number
      readonly outputTokens?: number
      readonly cacheReadTokens?: number
      readonly cacheWriteTokens?: number
    }
  }
}

/**
 * The subset of a dsh plugin `Context` this plugin needs.
 *
 * Registered on the plain composition ctx (never an `inject` child scope): the
 * `session/event` firehose is dispatched on the session's scoped carrier and
 * propagates to ancestor listeners, so an ancestor scope receives every
 * session's events (we filter by id ourselves) — the same scoping lesson as
 * @paios/resident's `agent/created`.
 */
export interface BudgetContext {
  on(
    event: 'session/event',
    listener: (session: SessionLike, event: SessionEventLike) => void,
  ): unknown
  provide(name: string, value: unknown): unknown
}
