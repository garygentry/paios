// The @paios/triggers seam contracts.
//
// Everything here is framework-shaped but framework-decoupled: the waker and the
// sources are defined against these minimal interfaces, never against dsh's live
// Context, so they unit-test with plain fakes. index.ts is the only file that
// touches the real `ctx.agents` (adapting it to `AgentsView`).

import type { UserMessage } from '@deepseek-ai/dsh-llm'

/**
 * The subset of a dsh `Agent` the waker needs. The real `Agent` is a superset,
 * so `ctx.agents.list()` results are structurally assignable to this.
 */
export interface WakeableAgent {
  readonly id: string
  readonly status: 'idle' | 'running'
  followup(message: UserMessage): void
}

/**
 * The subset of `ctx.agents` (the dsh `AgentRegistry`) the waker needs.
 * `roots()` is optional so tests can supply a two-method fake.
 */
export interface AgentsView {
  get(id: string): WakeableAgent | undefined
  list(): WakeableAgent[]
  roots?(): WakeableAgent[]
}

/** What a source asks the waker to deliver when its external event occurs. */
export interface FireRequest {
  /** The text the woken agent receives as its user message (the wake framing). */
  text: string
  /** Optional one-line provenance note for logs (and future richer UI). */
  note?: string
}

/**
 * Handed to each source's `start()`. A source translates its external events
 * into `rt.fire(...)` calls; the runtime owns resolving + waking the target.
 */
export interface TriggerRuntime {
  /** Wake the configured target(s) now. Returns how many agents were woken. */
  fire(req: FireRequest): number
  /** Structured log, already tagged with the source kind. */
  log(message: string, ...args: unknown[]): void
  /** Aborted when the plugin unloads; long-lived sources should watch it. */
  readonly signal: AbortSignal
}

/**
 * A single ingress. `kind` becomes the message `source.plugin` as `paios-${kind}`,
 * which the stock dsh web UI surfaces as "Context injection — paios-<kind>"
 * (finding 04) — the cheapest possible "why did it wake" attribution.
 */
export interface TriggerSource {
  /** Stable, descriptive kind, e.g. `'schedule'`, `'fswatch'`, `'webhook'`. */
  readonly kind: string
  /**
   * Begin listening. Return a disposer if the source holds a resource
   * (timer, watcher, server) so the plugin can release it on unload.
   */
  start(rt: TriggerRuntime): (() => void) | void
}

/** A budget guard's verdict for one firing. */
export interface WakeDecision {
  /** Whether the firing may drive a turn. */
  allowed: boolean
  /** Human-readable cause when refused (the budget plugin logs it). */
  reason?: string
}

/**
 * An optional pre-wake budget gate the waker consults before it drives a turn
 * (decision D8). Supplied by `@paios/budget` as a cordis service and looked up
 * lazily by the plugin; the waker only sees this shape. Calling it CONSUMES a
 * firing when allowed (rate accounting), so the waker consults it only when a
 * firing is actually about to wake an idle agent — never for a no-op firing.
 */
export type WakeGate = (sourceKind: string) => WakeDecision

/** Which agent(s) a trigger firing wakes. */
export interface WakeTarget {
  /**
   * Wake exactly this resident session id (finding 03 — resolve the declarative
   * resident by its stable sessionId). If omitted, wake every idle root agent.
   */
  sessionId?: string
}
