// Versioned, deterministic, offline conformance vectors.
//
// Every value here is synthetic: opaque IDs, explicit RFC3339 timestamps derived
// from one injected clock string, declared replay ranges and live scripts. There
// is no network, model, credential, or runtime state. Commands and events are
// plain wire JSON so the kit stays decoupled from any implementation's types.

import type { AuthorizationDefect, KitReplayRange } from './adapter.js'

/** Opaque synthetic session the vectors operate over. */
export const KIT_SESSION_ID = 'session_kit' as const

/** Add a millisecond delta to an RFC3339 timestamp. */
export function at(now: string, deltaMs: number): string {
  return new Date(Date.parse(now) + deltaMs).toISOString()
}

export interface VectorContext {
  /** The node under test (from the adapter). */
  readonly nodeId: string
  /** The injected clock. */
  readonly now: string
}

function command(
  ctx: VectorContext,
  requestId: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    protocolVersion: 1,
    requestId,
    nodeId: ctx.nodeId,
    sessionId: KIT_SESSION_ID,
    type: 'session.prompt',
    payload: { text: 'reviewed conformance command text' },
    ...extra,
  }
}

function event(ctx: VectorContext, seq: number): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId: ctx.nodeId,
    sessionId: KIT_SESSION_ID,
    seq,
    occurredAt: ctx.now,
    type: 'message.assistant',
    data: { text: `conformance event ${seq}`, truncated: false },
  }
}

/** A sentinel the kit injects to prove malformed input is never echoed back. */
export const SCHEMA_SENTINEL = 'KIT_SCHEMA_LEAK_SENTINEL' as const

export interface SchemaVectors {
  readonly valid: unknown
  readonly malformed: unknown
  readonly wrongVersion: unknown
  readonly sentinel: string
}

export interface ReplayVector {
  readonly id: string
  readonly title: string
  readonly afterSeq: number | null
  readonly replayRange: KitReplayRange
  readonly liveScript: readonly unknown[]
  /** The ordered event seqs the reader must observe (empty for a close). */
  readonly expectedSeqs: readonly number[]
  /** When set, the stream must terminate with this closed code and no events. */
  readonly expectClose?: 'stale-cursor' | 'cursor-ahead'
  /** Upper bound on events per batch (bounded-payload check). */
  readonly maxBatchEvents: number
}

export interface IdempotencyVectors {
  readonly base: unknown
  readonly duplicatePayloadConflict: unknown
  readonly staleExpectedSeq: unknown
}

export interface CapabilityVectors {
  readonly baseCommand: unknown
  readonly sweepCommand: unknown
  readonly defects: readonly AuthorizationDefect[]
}

export interface ConformanceVectors {
  readonly nodeId: string
  readonly now: string
  readonly sessionId: string
  readonly schema: SchemaVectors
  readonly transportCommand: unknown
  readonly replay: readonly ReplayVector[]
  readonly idempotency: IdempotencyVectors
  readonly capability: CapabilityVectors
}

function streamRequest(ctx: VectorContext, afterSeq: number | null): Record<string, unknown> {
  return {
    protocolVersion: 1,
    streamVersion: 1,
    nodeId: ctx.nodeId,
    sessionId: KIT_SESSION_ID,
    afterSeq,
  }
}

/** The full defect sweep, minus the accepted `'none'` baseline. */
export const CAPABILITY_DEFECT_SWEEP: readonly AuthorizationDefect[] = [
  'missing',
  'assertion-forged',
  'assertion-expired',
  'assertion-wrong-audience',
  'assertion-wrong-request',
  'grant-forged',
  'grant-wrong-scope',
  'grant-insufficient-operation',
  'grant-resource-mismatch',
  'grant-revoked',
  'principal-revoked',
]

export function buildVectors(ctx: VectorContext): Readonly<ConformanceVectors> {
  const replay: ReplayVector[] = [
    {
      id: 'replay-full',
      title: 'full replay from the start then live tail',
      afterSeq: null,
      replayRange: { firstSeq: 0, lastSeq: 3 },
      liveScript: [event(ctx, 4), event(ctx, 5)],
      expectedSeqs: [0, 1, 2, 3, 4, 5],
      maxBatchEvents: 32,
    },
    {
      id: 'replay-resume',
      title: 'resume from a mid-stream revision with no gaps or duplicates',
      afterSeq: 1,
      replayRange: { firstSeq: 0, lastSeq: 3 },
      liveScript: [event(ctx, 4), event(ctx, 5)],
      expectedSeqs: [2, 3, 4, 5],
      maxBatchEvents: 32,
    },
    {
      id: 'replay-empty',
      title: 'empty history yields a caught-up marker',
      afterSeq: null,
      replayRange: { firstSeq: null, lastSeq: null },
      liveScript: [],
      expectedSeqs: [],
      maxBatchEvents: 32,
    },
    {
      id: 'replay-stale-cursor',
      title: 'a cursor before the retained range closes stale-cursor',
      afterSeq: 3,
      replayRange: { firstSeq: 5, lastSeq: 7 },
      liveScript: [],
      expectedSeqs: [],
      expectClose: 'stale-cursor',
      maxBatchEvents: 32,
    },
    {
      id: 'replay-cursor-ahead',
      title: 'a cursor past the retained range closes cursor-ahead',
      afterSeq: 5,
      replayRange: { firstSeq: 0, lastSeq: 2 },
      liveScript: [],
      expectedSeqs: [],
      expectClose: 'cursor-ahead',
      maxBatchEvents: 32,
    },
  ]

  return Object.freeze({
    nodeId: ctx.nodeId,
    now: ctx.now,
    sessionId: KIT_SESSION_ID,
    schema: {
      valid: command(ctx, 'request_kit_schema_valid'),
      malformed: command(ctx, 'request_kit_schema_malformed', { raw: SCHEMA_SENTINEL }),
      wrongVersion: command(ctx, 'request_kit_schema_version', { protocolVersion: 2 }),
      sentinel: SCHEMA_SENTINEL,
    },
    transportCommand: command(ctx, 'request_kit_transport'),
    replay,
    idempotency: {
      base: command(ctx, 'request_kit_idem', { payload: { text: 'idempotent base text' } }),
      duplicatePayloadConflict: command(ctx, 'request_kit_idem', {
        payload: { text: 'different payload for same request' },
      }),
      staleExpectedSeq: command(ctx, 'request_kit_idem_stale', {
        payload: { text: 'stale expected sequence text' },
        expectedEventSeq: 999,
      }),
    },
    capability: {
      baseCommand: command(ctx, 'request_kit_cap_base'),
      sweepCommand: command(ctx, 'request_kit_cap_sweep'),
      defects: CAPABILITY_DEFECT_SWEEP,
    },
  })
}

/** Build the wire stream request for a replay vector. */
export function replayRequest(ctx: VectorContext, vector: ReplayVector): unknown {
  return streamRequest(ctx, vector.afterSeq)
}
