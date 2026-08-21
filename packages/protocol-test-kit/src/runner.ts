// The conformance runner: drives an IUT adapter through the versioned vectors
// and produces a redacted pass/fail report. Deterministic and offline — it holds
// no clock of its own and performs no I/O beyond the adapter it is handed.

import { parseProtocolEvent } from '@paios/protocol'
import type {
  AuthorizationDefect,
  KitOutcome,
  KitStreamReader,
  NodeProtocolAdapter,
  TransportVariant,
} from './adapter.js'
import {
  buildReport,
  type ConformanceBehavior,
  type ConformanceReport,
  type ConformanceResult,
  type ConformanceStatus,
} from './report.js'
import {
  buildVectors,
  replayRequest,
  type ReplayVector,
} from './vectors.js'

export interface RunConformanceOptions {
  /** The injected clock the adapter is also constructed with (RFC3339). */
  readonly now: string
}

// --- Structural readers over opaque wire JSON --------------------------------

function asObject(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function outcomeIsClosed(value: KitOutcome): boolean {
  return asObject(value)?.type === 'session.command.closed'
}

function outcomeIsReceipt(value: KitOutcome): boolean {
  return asObject(value)?.type === 'session.command.receipt'
}

function closedCode(value: KitOutcome): string | undefined {
  const object = asObject(value)
  return object?.type === 'session.command.closed' && typeof object.code === 'string'
    ? object.code
    : undefined
}

function receiptOutcome(value: KitOutcome): string | undefined {
  const object = asObject(value)
  return object?.type === 'session.command.receipt' && typeof object.outcome === 'string'
    ? object.outcome
    : undefined
}

interface StreamFrameView {
  readonly kind: 'events' | 'closed' | 'unknown'
  readonly code?: string
  readonly phase?: string
  readonly caughtUp?: boolean
  readonly events: readonly unknown[]
}

function frameView(value: unknown): StreamFrameView {
  const object = asObject(value)
  if (object?.type === 'session.events') {
    return {
      kind: 'events',
      phase: typeof object.phase === 'string' ? object.phase : undefined,
      caughtUp: object.caughtUp === true,
      events: Array.isArray(object.events) ? object.events : [],
    }
  }
  if (object?.type === 'session.stream.closed') {
    return {
      kind: 'closed',
      code: typeof object.code === 'string' ? object.code : undefined,
      events: [],
    }
  }
  return { kind: 'unknown', events: [] }
}

function eventSeq(value: unknown): number {
  // Validates against the canonical protocol schema (M2.1) and returns its seq.
  return parseProtocolEvent(value).seq
}

class ConformanceFailure extends Error {
  constructor(readonly reason: string) { super(reason) }
}

function fail(reason: string): never { throw new ConformanceFailure(reason) }

function expect(condition: boolean, reason: string): void {
  if (!condition) fail(reason)
}

// --- The runner --------------------------------------------------------------

export async function runConformance(
  adapter: NodeProtocolAdapter,
  options: RunConformanceOptions,
): Promise<Readonly<ConformanceReport>> {
  const ctx = { nodeId: adapter.nodeId, now: options.now }
  const vectors = buildVectors(ctx)
  const results: ConformanceResult[] = []

  async function check(
    behavior: ConformanceBehavior,
    id: string,
    title: string,
    body: () => Promise<string | void>,
  ): Promise<void> {
    let status: ConformanceStatus = 'pass'
    let detail: string | undefined
    try {
      const outcome = await body()
      if (outcome) detail = outcome
    } catch (error) {
      status = 'fail'
      detail = error instanceof ConformanceFailure
        ? error.reason
        : `unexpected error: ${error instanceof Error ? error.name : 'thrown'}`
    }
    results.push({ behavior, id, title, status, ...(detail ? { detail } : {}) })
  }

  function skip(
    behavior: ConformanceBehavior,
    id: string,
    title: string,
    detail: string,
  ): void {
    results.push({ behavior, id, title, status: 'skipped', detail })
  }

  const authorize = (command: unknown, defect: AuthorizationDefect) =>
    Promise.resolve(adapter.authorize(command, defect))

  // --- Schema (M2.1) ---------------------------------------------------------

  await check('schema', 'schema-valid', 'a well-formed command is accepted', async () => {
    const context = adapter.transportContext('valid')
    const authorization = await authorize(vectors.schema.valid, 'none')
    const outcome = await adapter.submit({ context, command: vectors.schema.valid, authorization })
    expect(outcomeIsReceipt(outcome), `expected a receipt, saw ${closedCode(outcome) ?? 'non-receipt'}`)
  })

  await check('schema', 'schema-malformed', 'a malformed command is rejected and never echoed', async () => {
    const context = adapter.transportContext('valid')
    const outcome = await adapter.submit({ context, command: vectors.schema.malformed })
    expect(closedCode(outcome) === 'invalid-request',
      `expected invalid-request, saw ${closedCode(outcome) ?? 'non-closed'}`)
    expect(!JSON.stringify(outcome ?? null).includes(vectors.schema.sentinel),
      'malformed input was echoed back to the caller')
  })

  await check('schema', 'schema-version', 'an unsupported protocol version fails closed', async () => {
    const context = adapter.transportContext('valid')
    const outcome = await adapter.submit({ context, command: vectors.schema.wrongVersion })
    expect(closedCode(outcome) === 'unsupported-version',
      `expected unsupported-version, saw ${closedCode(outcome) ?? 'non-closed'}`)
  })

  if (adapter.validate) {
    const validate = adapter.validate.bind(adapter)
    await check('schema', 'schema-descriptors', 'standalone descriptors validate against the schema', async () => {
      const goodEvent = {
        protocolVersion: 1, nodeId: adapter.nodeId, sessionId: vectors.sessionId,
        seq: 0, occurredAt: options.now, type: 'message.assistant',
        data: { text: 'ok', truncated: false },
      }
      expect(validate('event', goodEvent) === 'valid', 'a valid event was rejected')
      expect(validate('event', { seq: -1 }) === 'invalid-value', 'an invalid event was accepted')
      expect(validate('command', { ...(vectors.schema.wrongVersion as object) }) === 'unsupported-version',
        'a version mismatch was not reported as unsupported-version')
    })
  } else {
    skip('schema', 'schema-descriptors', 'standalone descriptors validate against the schema',
      'adapter exposes no validate(); descriptor schema checked only via flowing values')
  }

  // --- Transport binding (M2.3) ----------------------------------------------

  const badVariants: readonly TransportVariant[] =
    ['wrong-audience', 'wrong-profile', 'wrong-peer-kind', 'unsupported-version']
  for (const variant of badVariants) {
    await check('transport', `transport-${variant}`, `a ${variant} context is unauthenticated`, async () => {
      const context = adapter.transportContext(variant)
      const authorization = await authorize(vectors.transportCommand, 'none')
      const outcome = await adapter.submit({ context, command: vectors.transportCommand, authorization })
      expect(closedCode(outcome) === 'unauthenticated',
        `expected unauthenticated, saw ${closedCode(outcome) ?? 'non-closed'}`)
      // Audit-safe: the failure carries no transport internals.
      const serialized = JSON.stringify(outcome ?? null)
      expect(!serialized.includes(context.peerId) && !serialized.includes(context.connectionId),
        'unauthenticated failure leaked transport identity')
    })
  }

  await check('transport', 'transport-valid', 'a well-formed gateway context is accepted', async () => {
    const context = adapter.transportContext('valid')
    const authorization = await authorize(vectors.transportCommand, 'none')
    const outcome = await adapter.submit({ context, command: vectors.transportCommand, authorization })
    expect(!outcomeIsClosed(outcome) || closedCode(outcome) !== 'unauthenticated',
      'a valid gateway context was rejected as unauthenticated')
  })

  if (adapter.mintTransportContext) {
    const mint = adapter.mintTransportContext.bind(adapter)
    await check('transport', 'transport-freshness', 'stale credentials are refused at mint', async () => {
      const fresh = await mint({ variant: 'valid', now: options.now })
      expect('context' in fresh, 'a fresh credential was refused at mint')
      for (const variant of ['expired', 'stale'] as const) {
        const result = await mint({ variant, now: options.now })
        expect('rejected' in result, `a ${variant} credential was accepted at mint`)
      }
    })
  } else {
    skip('transport', 'transport-freshness', 'stale credentials are refused at mint',
      'adapter exposes no mintTransportContext(); freshness covered by transport unit tests')
  }

  // --- Durable replay / live tail (M2.4) -------------------------------------

  for (const vector of vectors.replay) {
    await check('replay', vector.id, vector.title, () => runReplayVector(adapter, ctx, vector))
  }

  // --- Idempotent commands (M2.5) --------------------------------------------

  await check('idempotency', 'idem-duplicate', 'a duplicate submit returns the identical receipt', async () => {
    const context = adapter.transportContext('valid')
    const first = await adapter.submit({
      context, command: vectors.idempotency.base,
      authorization: await authorize(vectors.idempotency.base, 'none'),
    })
    expect(outcomeIsReceipt(first), `expected a receipt, saw ${closedCode(first) ?? 'non-receipt'}`)
    const again = await adapter.submit({
      context, command: vectors.idempotency.base,
      authorization: await authorize(vectors.idempotency.base, 'none'),
    })
    expect(JSON.stringify(again) === JSON.stringify(first),
      'a duplicate submit did not return the identical receipt')
  })

  await check('idempotency', 'idem-conflict', 'a reused request with a new payload conflicts', async () => {
    const context = adapter.transportContext('valid')
    const outcome = await adapter.submit({
      context, command: vectors.idempotency.duplicatePayloadConflict,
      authorization: await authorize(vectors.idempotency.duplicatePayloadConflict, 'none'),
    })
    expect(closedCode(outcome) === 'conflict',
      `expected conflict, saw ${closedCode(outcome) ?? receiptOutcome(outcome) ?? 'unknown'}`)
  })

  await check('idempotency', 'idem-expected-seq', 'a stale expectedEventSeq completes as conflict', async () => {
    const context = adapter.transportContext('valid')
    const outcome = await adapter.submit({
      context, command: vectors.idempotency.staleExpectedSeq,
      authorization: await authorize(vectors.idempotency.staleExpectedSeq, 'none'),
    })
    expect(receiptOutcome(outcome) === 'conflict',
      `expected a conflict receipt, saw ${receiptOutcome(outcome) ?? closedCode(outcome) ?? 'unknown'}`)
  })

  await check('idempotency', 'idem-retry-complete', 'a retry after completion returns the durable receipt', async () => {
    const context = adapter.transportContext('valid')
    const first = await adapter.submit({
      context, command: vectors.idempotency.base,
      authorization: await authorize(vectors.idempotency.base, 'none'),
    })
    const retry = await adapter.submit({
      context, command: vectors.idempotency.base,
      authorization: await authorize(vectors.idempotency.base, 'none'),
    })
    expect(JSON.stringify(retry) === JSON.stringify(first),
      'a retry after completion did not return the durable receipt')
  })

  // --- Capability enforcement (M2.6) -----------------------------------------

  await check('capability', 'cap-allow', 'a valid credential authorizes the command', async () => {
    const context = adapter.transportContext('valid')
    const outcome = await adapter.submit({
      context, command: vectors.capability.baseCommand,
      authorization: await authorize(vectors.capability.baseCommand, 'none'),
    })
    expect(closedCode(outcome) !== 'forbidden', 'a valid credential was denied')
  })

  await check('capability', 'cap-ordering', 'authorization runs strictly before idempotency', async () => {
    const context = adapter.transportContext('valid')
    const command = vectors.capability.baseCommand
    const stored = await adapter.submit({ context, command, authorization: await authorize(command, 'none') })
    expect(!outcomeIsClosed(stored), 'the base command was not stored')
    const forged = await adapter.submit({ context, command, authorization: await authorize(command, 'assertion-forged') })
    expect(closedCode(forged) === 'forbidden',
      `a forged retry was not forbidden (saw ${closedCode(forged) ?? 'receipt'}) — idempotency ran before authorization`)
    const retry = await adapter.submit({ context, command, authorization: await authorize(command, 'none') })
    expect(JSON.stringify(retry) === JSON.stringify(stored),
      'a forged retry mutated the durable store')
  })

  await check('capability', 'cap-no-oracle', 'every deny collapses to one forbidden wire value', async () => {
    const context = adapter.transportContext('valid')
    const command = vectors.capability.sweepCommand
    const allowed = await adapter.submit({ context, command, authorization: await authorize(command, 'none') })
    expect(closedCode(allowed) !== 'forbidden',
      'the sweep command is denied even with a valid credential; a node that denies everything is not a valid IUT')
    const denials: string[] = []
    for (const defect of vectors.capability.defects) {
      const outcome = await adapter.submit({ context, command, authorization: await authorize(command, defect) })
      expect(closedCode(outcome) === 'forbidden',
        `defect ${defect} did not produce forbidden (saw ${closedCode(outcome) ?? 'receipt'})`)
      denials.push(JSON.stringify(outcome))
    }
    const distinct = new Set(denials)
    expect(distinct.size === 1,
      `deny reasons are distinguishable on the wire (${distinct.size} distinct forbidden values) — this is an oracle`)
  })

  await adapter.dispose?.()
  return buildReport(adapter.nodeId, results)
}

// --- Replay driver -----------------------------------------------------------

async function runReplayVector(
  adapter: NodeProtocolAdapter,
  ctx: { nodeId: string; now: string },
  vector: ReplayVector,
): Promise<void> {
  const context = adapter.transportContext('valid')
  const reader: KitStreamReader = await adapter.openStream({
    context,
    request: replayRequest(ctx, vector),
    replayRange: vector.replayRange,
    liveScript: vector.liveScript,
  })
  try {
    const observed: number[] = []
    let sawReplay = false
    let sawLive = false
    let terminalCaughtUp = false
    let closedCodeSeen: string | undefined
    for (let iteration = 0; iteration < 256; iteration += 1) {
      const frame = await reader.next()
      if (frame === undefined) break
      const view = frameView(frame)
      if (view.kind === 'closed') { closedCodeSeen = view.code; break }
      expect(view.kind === 'events', 'stream produced an unrecognized frame')
      expect(view.events.length <= vector.maxBatchEvents,
        `a batch exceeded the ${vector.maxBatchEvents}-event bound`)
      if (view.phase === 'replay') sawReplay = true
      if (view.phase === 'live') {
        sawLive = true
        expect(view.caughtUp === true, 'a live frame was not caught up')
      }
      for (const raw of view.events) {
        const seq = eventSeq(raw)
        expect(observed.length === 0 || seq > observed[observed.length - 1]!,
          'stream produced a gap, a duplicate, or an out-of-order event')
        observed.push(seq)
      }
      terminalCaughtUp = view.caughtUp === true
      if (!vector.expectClose && observed.length >= vector.expectedSeqs.length && view.caughtUp) break
    }

    if (vector.expectClose) {
      expect(closedCodeSeen === vector.expectClose,
        `expected the stream to close ${vector.expectClose}, saw ${closedCodeSeen ?? 'no close'}`)
      expect(observed.length === 0, 'a closing stream still delivered events')
      return
    }

    expect(closedCodeSeen === undefined, `stream closed unexpectedly (${closedCodeSeen})`)
    expect(observed.length === vector.expectedSeqs.length
      && observed.every((seq, index) => seq === vector.expectedSeqs[index]),
      `observed event sequence ${JSON.stringify(observed)} did not match ${JSON.stringify(vector.expectedSeqs)}`)
    expect(terminalCaughtUp, 'the stream never reached a caught-up state')
    if (vector.liveScript.length > 0) expect(sawLive, 'live events were declared but never delivered')
    expect(sawReplay || vector.replayRange.firstSeq === null || vector.expectedSeqs.length === 0
      || sawLive, 'no replay phase was observed')
  } finally {
    await reader.dispose()
  }
}
