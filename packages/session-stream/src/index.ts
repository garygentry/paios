import type { Context } from '@deepseek-ai/cordis'
import {
  SessionId,
  type Session,
  type SessionEvent,
} from '@deepseek-ai/dsh-session'
import type { SessionPersistenceSnapshot } from '@deepseek-ai/dsh-session-persistence'
import {
  PROTOCOL_LIMITS,
  PROTOCOL_VERSION,
  parseProtocolEvent,
  protocolEventSchema,
  type ProtocolEvent,
} from '@paios/protocol'
import {
  TRANSPORT_LIMITS,
  decodeFrame,
  encodeFrame,
  type TransportIdentityContext,
} from '@paios/transport'
import { z, type ZodType } from 'zod'

export const SESSION_STREAM_VERSION = 1 as const
export const SESSION_STREAM_LIMITS = Object.freeze({
  batchEvents: 32,
  batchSourceRecords: 64,
  batchUtf8Bytes: 96 * 1024,
  replaySourceRecords: 4_096,
  replayProjectedUtf8Bytes: 8 * 1024 * 1024,
  liveQueueRecords: 64,
  liveQueueUtf8Bytes: 256 * 1024,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const idSchema = z.string().regex(ID)
const seqSchema = z.number().int().safe().nonnegative()
const cursorSchema = seqSchema.nullable()

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

function utf8Bytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

const requestValueSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  streamVersion: z.literal(SESSION_STREAM_VERSION),
  nodeId: idSchema,
  sessionId: idSchema,
  afterSeq: cursorSchema,
})

export const sessionStreamRequestSchema = requestValueSchema.transform(deepFreeze)
export type SessionStreamRequest = z.output<typeof sessionStreamRequestSchema>

const batchValueSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  streamVersion: z.literal(SESSION_STREAM_VERSION),
  type: z.literal('session.events'),
  nodeId: idSchema,
  sessionId: idSchema,
  phase: z.enum(['replay', 'live']),
  afterSeq: cursorSchema,
  throughSeq: cursorSchema,
  events: z.array(protocolEventSchema).max(SESSION_STREAM_LIMITS.batchEvents),
  caughtUp: z.boolean(),
}).superRefine((value, context) => {
  if (value.phase === 'live' && !value.caughtUp) {
    context.addIssue({ code: 'custom', path: ['caughtUp'], message: 'live batch is caught up' })
  }
  if (value.afterSeq !== null && value.throughSeq !== null
    && value.throughSeq < value.afterSeq) {
    context.addIssue({ code: 'custom', path: ['throughSeq'], message: 'cursor regressed' })
  }
  if (value.afterSeq !== null && value.throughSeq === null) {
    context.addIssue({ code: 'custom', path: ['throughSeq'], message: 'cursor regressed' })
  }
  let previous = value.afterSeq ?? -1
  for (let index = 0; index < value.events.length; index += 1) {
    const event = value.events[index]!
    if (event.nodeId !== value.nodeId || event.sessionId !== value.sessionId) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'wrong stream' })
    }
    if (event.seq <= previous
      || value.throughSeq === null
      || event.seq > value.throughSeq) {
      context.addIssue({ code: 'custom', path: ['events', index, 'seq'], message: 'wrong order' })
    }
    previous = event.seq
  }
})

export const SESSION_STREAM_FAILURE_CODES = [
  'invalid-request',
  'unsupported-version',
  'unauthenticated',
  'forbidden',
  'not-found',
  'stale-cursor',
  'cursor-ahead',
  'source-unavailable',
  'replay-too-large',
  'projection-rejected',
  'gap',
  'slow-consumer',
  'cancelled',
] as const
export type SessionStreamFailureCode = typeof SESSION_STREAM_FAILURE_CODES[number]

function isRetryable(code: SessionStreamFailureCode): boolean {
  return ['source-unavailable', 'gap', 'slow-consumer', 'cancelled'].includes(code)
}

const closedValueSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  streamVersion: z.literal(SESSION_STREAM_VERSION),
  type: z.literal('session.stream.closed'),
  nodeId: idSchema,
  sessionId: idSchema,
  code: z.enum(SESSION_STREAM_FAILURE_CODES),
  retryable: z.boolean(),
  resumeAfterSeq: cursorSchema,
}).superRefine((value, context) => {
  if (value.retryable !== isRetryable(value.code)) {
    context.addIssue({ code: 'custom', path: ['retryable'], message: 'wrong retryability' })
  }
})

const streamValueSchema = z.union([batchValueSchema, closedValueSchema])
  .superRefine((value, context) => {
    if (utf8Bytes(value) > SESSION_STREAM_LIMITS.batchUtf8Bytes) {
      context.addIssue({ code: 'custom', path: [], message: 'stream value too large' })
    }
  })
  .transform(deepFreeze)

export const sessionStreamValueSchema = streamValueSchema
export type SessionEventBatch = Readonly<z.output<typeof batchValueSchema>>
export type SessionStreamClosed = Readonly<z.output<typeof closedValueSchema>>
export type SessionStreamValue = z.output<typeof sessionStreamValueSchema>

export class SessionStreamError extends Error {
  override readonly name = 'SessionStreamError'

  constructor(
    readonly code: SessionStreamFailureCode,
    readonly retryable: boolean,
    readonly resumeAfterSeq: number | null = null,
  ) {
    super(code)
  }
}

function parseValue<T>(schema: ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const version = input !== null && typeof input === 'object'
      && (('streamVersion' in input
        && (input as { streamVersion?: unknown }).streamVersion !== SESSION_STREAM_VERSION)
        || ('protocolVersion' in input
          && (input as { protocolVersion?: unknown }).protocolVersion !== PROTOCOL_VERSION))
    throw new SessionStreamError(version ? 'unsupported-version' : 'invalid-request', false)
  }
  return parsed.data
}

export const parseSessionStreamRequest = (input: unknown): SessionStreamRequest => (
  parseValue(sessionStreamRequestSchema, input)
)

export const parseSessionStreamValue = (input: unknown): SessionStreamValue => (
  parseValue(sessionStreamValueSchema, input)
)

export function encodeSessionStreamValue(input: unknown): Uint8Array {
  const value = parseSessionStreamValue(input)
  return encodeFrame(value, TRANSPORT_LIMITS.frameBytes)
}

export function decodeSessionStreamFrame(frame: Uint8Array): SessionStreamValue {
  try {
    return parseSessionStreamValue(decodeFrame(frame, TRANSPORT_LIMITS.frameBytes))
  } catch (error) {
    if (error instanceof SessionStreamError) throw error
    throw new SessionStreamError('invalid-request', false)
  }
}

export interface ProjectedSourceRecord {
  readonly seq: number
  readonly event?: ProtocolEvent
}

export interface SessionReplaySnapshot {
  readonly retainedFirstSeq: number | null
  readonly retainedLastSeq: number | null
  readonly records: readonly ProjectedSourceRecord[]
}

export interface SessionStreamCapture {
  replay(afterSeq: number | null, signal: AbortSignal): Promise<SessionReplaySnapshot>
  dispose(): void | Promise<void>
}

export interface SessionStreamSource {
  capture(
    sessionId: string,
    onLiveRecord: (record: ProjectedSourceRecord) => void,
    onFailure: (code: 'source-unavailable' | 'projection-rejected') => void,
  ): SessionStreamCapture
}

export type SessionStreamAdmission = (
  context: Readonly<TransportIdentityContext>,
  request: SessionStreamRequest,
) => boolean | Promise<boolean>

export interface SessionStreamOpenOptions {
  readonly signal?: AbortSignal
}

function nextSeq(cursor: number | null): number {
  return cursor === null ? 0 : cursor + 1
}

function recordBytes(record: ProjectedSourceRecord): number {
  return record.event === undefined ? 8 : utf8Bytes(record.event)
}

function checkedRecord(input: ProjectedSourceRecord): Readonly<ProjectedSourceRecord> {
  if (!input || typeof input !== 'object'
    || !Number.isSafeInteger(input.seq) || input.seq < 0) {
    throw new SessionStreamError('projection-rejected', false)
  }
  if (input.event === undefined) return deepFreeze({ seq: input.seq })
  let event: ProtocolEvent
  try { event = parseProtocolEvent(input.event) }
  catch { throw new SessionStreamError('projection-rejected', false) }
  if (event.seq !== input.seq) throw new SessionStreamError('projection-rejected', false)
  return deepFreeze({ seq: input.seq, event })
}

export class SessionEventStream {
  private capture?: SessionStreamCapture
  private captureDisposal?: Promise<void>
  private readonly liveQueue: Readonly<ProjectedSourceRecord>[] = []
  private liveQueueBytes = 0
  private replayRecords: readonly Readonly<ProjectedSourceRecord>[] = []
  private replayIndex = 0
  private replayCompletionSent = false
  private cursor: number | null
  private closed?: SessionStreamError
  private closedSent = false
  private disposed = false
  private pullPending = false
  private waiter?: () => void
  private readonly abortHandler: () => void

  constructor(
    readonly request: SessionStreamRequest,
    private readonly source: SessionStreamSource,
    private readonly signal: AbortSignal,
  ) {
    this.cursor = request.afterSeq
    this.abortHandler = () => this.fail('cancelled')
    this.signal.addEventListener('abort', this.abortHandler, { once: true })
  }

  async initialize(): Promise<void> {
    if (this.signal.aborted) throw new SessionStreamError('cancelled', true, this.cursor)
    try {
      this.capture = this.source.capture(
        this.request.sessionId,
        record => this.enqueueLive(record),
        code => this.fail(code),
      )
      const snapshot = await this.capture.replay(this.request.afterSeq, this.signal)
      if (this.closed) throw this.closed
      this.acceptSnapshot(snapshot)
    } catch (error) {
      await this.disposeCapture()
      if (error instanceof SessionStreamError) throw error
      if (this.signal.aborted) throw new SessionStreamError('cancelled', true, this.cursor)
      throw new SessionStreamError('source-unavailable', true, this.cursor)
    }
  }

  async next(): Promise<Uint8Array | undefined> {
    if (this.disposed) return undefined
    if (this.pullPending) throw new SessionStreamError('invalid-request', false, this.cursor)
    this.pullPending = true
    try {
      while (!this.disposed) {
        if (this.closed) return this.nextClosed()
        if (this.replayIndex < this.replayRecords.length) {
          return this.nextBatch('replay', this.replayRecords, true)
        }
        if (!this.replayCompletionSent) {
          this.replayCompletionSent = true
          return encodeSessionStreamValue(this.batch('replay', this.cursor, [], true))
        }
        this.discardLiveOverlap()
        if (this.closed) continue
        if (this.liveQueue.length > 0) {
          return this.nextBatch('live', this.liveQueue, false)
        }
        await new Promise<void>(resolve => { this.waiter = resolve })
        this.waiter = undefined
      }
      return undefined
    } finally {
      this.pullPending = false
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return this.captureDisposal
    this.disposed = true
    this.signal.removeEventListener('abort', this.abortHandler)
    this.replayRecords = []
    this.replayIndex = 0
    this.liveQueue.splice(0)
    this.liveQueueBytes = 0
    this.wake()
    await this.disposeCapture()
  }

  private acceptSnapshot(snapshot: SessionReplaySnapshot): void {
    const first = snapshot.retainedFirstSeq
    const last = snapshot.retainedLastSeq
    if ((first === null) !== (last === null)
      || (first !== null && (!Number.isSafeInteger(first) || first < 0))
      || (last !== null && (!Number.isSafeInteger(last) || last < 0 || last < first!))) {
      throw new SessionStreamError('source-unavailable', true, this.cursor)
    }
    if (first === null) {
      if (this.cursor !== null) throw new SessionStreamError('cursor-ahead', false, this.cursor)
      if (snapshot.records.length > 0) {
        throw new SessionStreamError('source-unavailable', true, this.cursor)
      }
      this.replayRecords = deepFreeze([])
      return
    }
    const minimumCursor = first === 0 ? null : first - 1
    if ((this.cursor === null && minimumCursor !== null)
      || (this.cursor !== null && minimumCursor !== null && this.cursor < minimumCursor)) {
      throw new SessionStreamError('stale-cursor', false, this.cursor)
    }
    if (this.cursor !== null && this.cursor > last!) {
      throw new SessionStreamError('cursor-ahead', false, this.cursor)
    }
    const expectedStart = nextSeq(this.cursor)
    if (snapshot.records.length > SESSION_STREAM_LIMITS.replaySourceRecords) {
      throw new SessionStreamError('replay-too-large', false, this.cursor)
    }
    const records = snapshot.records.map(checkedRecord)
    let replayBytes = 0
    for (const record of records) {
      replayBytes += recordBytes(record)
      if (replayBytes > SESSION_STREAM_LIMITS.replayProjectedUtf8Bytes) {
        throw new SessionStreamError('replay-too-large', false, this.cursor)
      }
    }
    let expected = expectedStart
    for (const record of records) {
      if (record.seq !== expected) throw new SessionStreamError('gap', true, this.cursor)
      expected += 1
    }
    if (expected - 1 !== last) throw new SessionStreamError('gap', true, this.cursor)
    for (const record of records) this.validateRecordBinding(record)
    this.replayRecords = deepFreeze(records)
  }

  private enqueueLive(input: ProjectedSourceRecord): void {
    if (this.disposed || this.closed) return
    let record: Readonly<ProjectedSourceRecord>
    try {
      record = checkedRecord(input)
      this.validateRecordBinding(record)
    } catch {
      this.fail('projection-rejected')
      return
    }
    const bytes = recordBytes(record)
    if (this.liveQueue.length + 1 > SESSION_STREAM_LIMITS.liveQueueRecords
      || this.liveQueueBytes + bytes > SESSION_STREAM_LIMITS.liveQueueUtf8Bytes) {
      this.fail('slow-consumer')
      return
    }
    this.liveQueue.push(record)
    this.liveQueueBytes += bytes
    this.wake()
  }

  private validateRecordBinding(record: Readonly<ProjectedSourceRecord>): void {
    if (record.event && (record.event.nodeId !== this.request.nodeId
      || record.event.sessionId !== this.request.sessionId)) {
      throw new SessionStreamError('projection-rejected', false, this.cursor)
    }
  }

  private discardLiveOverlap(): void {
    while (this.liveQueue.length > 0 && this.liveQueue[0]!.seq <= (this.cursor ?? -1)) {
      const record = this.liveQueue.shift()!
      this.liveQueueBytes -= recordBytes(record)
    }
    const first = this.liveQueue[0]
    if (first && first.seq !== nextSeq(this.cursor)) this.fail('gap')
  }

  private nextBatch(
    phase: 'replay' | 'live',
    records: readonly Readonly<ProjectedSourceRecord>[],
    replay: boolean,
  ): Uint8Array {
    const startIndex = replay ? this.replayIndex : 0
    const batchAfter = this.cursor
    const events: ProtocolEvent[] = []
    let through = this.cursor
    let consumed = 0
    while (startIndex + consumed < records.length
      && consumed < SESSION_STREAM_LIMITS.batchSourceRecords) {
      const record = records[startIndex + consumed]!
      if (!replay && record.seq !== nextSeq(through)) break
      const candidateEvents = record.event ? [...events, record.event] : events
      if (candidateEvents.length > SESSION_STREAM_LIMITS.batchEvents) break
      const candidate = this.batch(phase, record.seq, candidateEvents, false, batchAfter)
      if (utf8Bytes(candidate) > SESSION_STREAM_LIMITS.batchUtf8Bytes) {
        if (consumed === 0) {
          this.fail('projection-rejected')
          return this.nextClosed()!
        }
        break
      }
      if (record.event) events.push(record.event)
      through = record.seq
      consumed += 1
    }
    if (consumed === 0) {
      this.fail('projection-rejected')
      return this.nextClosed()!
    }
    if (replay) this.replayIndex += consumed
    else {
      const removed = this.liveQueue.splice(0, consumed)
      for (const record of removed) this.liveQueueBytes -= recordBytes(record)
    }
    this.cursor = through
    const caughtUp = phase === 'live' || this.replayIndex === this.replayRecords.length
    if (caughtUp && phase === 'replay') {
      this.replayCompletionSent = true
      this.replayRecords = []
      this.replayIndex = 0
    }
    return encodeSessionStreamValue(this.batch(phase, through, events, caughtUp, batchAfter))
  }

  private batch(
    phase: 'replay' | 'live',
    throughSeq: number | null,
    events: readonly ProtocolEvent[],
    caughtUp: boolean,
    afterSeq = this.cursor,
  ): SessionEventBatch {
    return {
      protocolVersion: PROTOCOL_VERSION,
      streamVersion: SESSION_STREAM_VERSION,
      type: 'session.events',
      nodeId: this.request.nodeId,
      sessionId: this.request.sessionId,
      phase,
      afterSeq,
      throughSeq,
      events: [...events],
      caughtUp,
    }
  }

  private nextClosed(): Uint8Array | undefined {
    if (!this.closed || this.closedSent) return undefined
    this.closedSent = true
    return encodeSessionStreamValue({
      protocolVersion: PROTOCOL_VERSION,
      streamVersion: SESSION_STREAM_VERSION,
      type: 'session.stream.closed',
      nodeId: this.request.nodeId,
      sessionId: this.request.sessionId,
      code: this.closed.code,
      retryable: this.closed.retryable,
      resumeAfterSeq: this.cursor,
    })
  }

  private fail(code: SessionStreamFailureCode): void {
    if (this.closed || this.disposed) return
    this.closed = new SessionStreamError(code, isRetryable(code), this.cursor)
    this.signal.removeEventListener('abort', this.abortHandler)
    void this.disposeCapture()
    this.replayRecords = []
    this.replayIndex = 0
    this.liveQueue.splice(0)
    this.liveQueueBytes = 0
    this.wake()
  }

  private wake(): void { this.waiter?.() }

  private disposeCapture(): Promise<void> {
    this.captureDisposal ??= Promise.resolve(this.capture?.dispose()).then(() => undefined, () => undefined)
    return this.captureDisposal
  }
}

export class SessionStreamService {
  constructor(
    private readonly nodeId: string,
    private readonly source: SessionStreamSource,
    private readonly admit: SessionStreamAdmission = () => false,
  ) {
    if (!ID.test(nodeId)) throw new SessionStreamError('invalid-request', false)
  }

  async open(
    input: unknown,
    context: Readonly<TransportIdentityContext>,
    options: SessionStreamOpenOptions = {},
  ): Promise<SessionEventStream> {
    const request = parseSessionStreamRequest(input)
    if (!context || context.transportVersion !== 1
      || context.peerKind !== 'service'
      || context.peerProfile !== 'service.gateway@1'
      || context.destinationNodeId !== this.nodeId
      || request.nodeId !== this.nodeId) {
      throw new SessionStreamError('unauthenticated', false, request.afterSeq)
    }
    let allowed = false
    try { allowed = await this.admit(context, request) }
    catch { allowed = false }
    if (!allowed) throw new SessionStreamError('forbidden', false, request.afterSeq)
    const controller = options.signal ? undefined : new AbortController()
    const stream = new SessionEventStream(
      request,
      this.source,
      options.signal ?? controller!.signal,
    )
    await stream.initialize()
    return stream
  }
}

function textProjection(content: unknown): { text: string; truncated: boolean } | undefined {
  if (!Array.isArray(content)) throw new SessionStreamError('projection-rejected', false)
  const pieces: string[] = []
  for (const block of content) {
    if (!block || typeof block !== 'object') {
      throw new SessionStreamError('projection-rejected', false)
    }
    if ((block as { type?: unknown }).type !== 'text') continue
    const text = (block as { text?: unknown }).text
    if (typeof text !== 'string') throw new SessionStreamError('projection-rejected', false)
    if (text.length > 0) pieces.push(text)
  }
  if (pieces.length === 0) return undefined
  const joined = pieces.join('\n')
  const encoded = new TextEncoder().encode(joined)
  if (encoded.byteLength <= PROTOCOL_LIMITS.eventTextUtf8Bytes) {
    return { text: joined, truncated: false }
  }
  let text = ''
  let bytes = 0
  for (const character of joined) {
    const size = new TextEncoder().encode(character).byteLength
    if (bytes + size > PROTOCOL_LIMITS.eventTextUtf8Bytes) break
    text += character
    bytes += size
  }
  return { text, truncated: true }
}

function rawEnvelope(event: SessionEvent): {
  seq: number
  type: string
  data: unknown
  occurredAt: string
} {
  const candidate = event as unknown as Record<string, unknown>
  if (!candidate || typeof candidate !== 'object'
    || !Number.isSafeInteger(candidate.seq) || (candidate.seq as number) < 0
    || !Number.isSafeInteger(candidate.time) || (candidate.time as number) < 0
    || typeof candidate.type !== 'string') {
    throw new SessionStreamError('projection-rejected', false)
  }
  let occurredAt: string
  try { occurredAt = new Date(candidate.time as number).toISOString() }
  catch { throw new SessionStreamError('projection-rejected', false) }
  return {
    seq: candidate.seq as number,
    type: candidate.type,
    data: candidate.data,
    occurredAt,
  }
}

export function projectDshSessionEvent(
  nodeId: string,
  sessionId: string,
  raw: SessionEvent,
): Readonly<ProjectedSourceRecord> {
  if (!ID.test(nodeId) || !ID.test(sessionId)) {
    throw new SessionStreamError('projection-rejected', false)
  }
  const source = rawEnvelope(raw)
  const base = {
    protocolVersion: PROTOCOL_VERSION,
    nodeId,
    sessionId,
    seq: source.seq,
    occurredAt: source.occurredAt,
  }
  let projected: unknown
  if (source.type === 'turn/start') {
    projected = { ...base, type: 'session.state', data: {
      lifecycle: 'open', activation: 'live', activity: 'running',
    } }
  } else if (source.type === 'turn/end') {
    projected = { ...base, type: 'session.state', data: {
      lifecycle: 'open', activation: 'live', activity: 'idle',
    } }
  } else if (source.type === 'user/message') {
    if (!source.data || typeof source.data !== 'object') {
      throw new SessionStreamError('projection-rejected', false)
    }
    const message = source.data as { source?: { kind?: unknown }; content?: unknown }
    if (message.source?.kind !== 'user') return deepFreeze({ seq: source.seq })
    const text = textProjection(message.content)
    if (!text) return deepFreeze({ seq: source.seq })
    projected = { ...base, type: 'message.user', data: text }
  } else if (source.type === 'assistant/message') {
    if (!source.data || typeof source.data !== 'object') {
      throw new SessionStreamError('projection-rejected', false)
    }
    const text = textProjection((source.data as { message?: { content?: unknown } }).message?.content)
    if (!text) return deepFreeze({ seq: source.seq })
    projected = { ...base, type: 'message.assistant', data: text }
  } else if (source.type === 'approval/decided') {
    if (!source.data || typeof source.data !== 'object') {
      throw new SessionStreamError('projection-rejected', false)
    }
    const decision = source.data as { id?: unknown; outcome?: unknown }
    if (typeof decision.id !== 'string' || !ID.test(decision.id)) {
      throw new SessionStreamError('projection-rejected', false)
    }
    const outcome = decision.outcome === 'allowed-once' ? 'approved'
      : decision.outcome === 'rejected' ? 'denied'
        : decision.outcome === 'cancelled' ? 'cancelled'
          : decision.outcome === 'unavailable' ? 'unavailable' : undefined
    if (!outcome) throw new SessionStreamError('projection-rejected', false)
    projected = {
      ...base,
      type: 'approval.outcome',
      data: { approvalId: decision.id, outcome },
    }
  } else {
    return deepFreeze({ seq: source.seq })
  }
  try {
    return deepFreeze({ seq: source.seq, event: parseProtocolEvent(projected) })
  } catch {
    throw new SessionStreamError('projection-rejected', false)
  }
}

class DshCapture implements SessionStreamCapture {
  private disposed = false
  private disposal?: Promise<void>

  constructor(
    private readonly ctx: Context,
    private readonly nodeId: string,
    private readonly sessionId: string,
    private readonly unsubscribe: () => unknown,
  ) {}

  async replay(afterSeq: number | null, signal: AbortSignal): Promise<SessionReplaySnapshot> {
    this.assertActive(signal)
    const id = SessionId(this.sessionId)
    const live = this.ctx.sessions.get(id)
    if (live) {
      try {
        if (!await this.ctx.sessions.flush(live)) {
          throw new SessionStreamError('source-unavailable', true, afterSeq)
        }
      } catch (error) {
        if (error instanceof SessionStreamError) throw error
        throw new SessionStreamError('source-unavailable', true, afterSeq)
      }
    }
    this.assertActive(signal)
    let exists = live !== undefined
    if (!exists) {
      try {
        const snapshots: SessionPersistenceSnapshot[] = (
          await this.ctx.sessionPersistence.listSnapshots(signal)
        )
        exists = snapshots.some(snapshot => snapshot.header.id === id)
      } catch {
        if (signal.aborted) throw new SessionStreamError('cancelled', true, afterSeq)
        throw new SessionStreamError('source-unavailable', true, afterSeq)
      }
    }
    if (!exists) throw new SessionStreamError('not-found', false, afterSeq)

    const start = afterSeq === null ? 0 : Math.min(afterSeq + 1, Number.MAX_SAFE_INTEGER)
    let raw: SessionEvent[]
    try {
      raw = (await this.ctx.sessionPersistence.readFrom(id, start, signal)).events
    } catch {
      if (signal.aborted) throw new SessionStreamError('cancelled', true, afterSeq)
      throw new SessionStreamError('source-unavailable', true, afterSeq)
    }
    this.assertActive(signal)
    if (raw.length > SESSION_STREAM_LIMITS.replaySourceRecords) {
      throw new SessionStreamError('replay-too-large', false, afterSeq)
    }
    const records = raw.map(event => projectDshSessionEvent(this.nodeId, this.sessionId, event))
    let last = records.at(-1)?.seq ?? null
    if (last === null && afterSeq !== null) {
      try {
        const full = (await this.ctx.sessionPersistence.readFrom(id, 0, signal)).events
        const envelope = full.at(-1)
        last = envelope ? rawEnvelope(envelope).seq : null
      } catch (error) {
        if (error instanceof SessionStreamError) throw error
        if (signal.aborted) throw new SessionStreamError('cancelled', true, afterSeq)
        throw new SessionStreamError('source-unavailable', true, afterSeq)
      }
    }
    return deepFreeze({
      retainedFirstSeq: last === null ? null : 0,
      retainedLastSeq: last,
      records: deepFreeze(records),
    })
  }

  dispose(): Promise<void> {
    if (this.disposal) return this.disposal
    this.disposed = true
    this.disposal = Promise.resolve(this.unsubscribe()).then(() => undefined)
    return this.disposal
  }

  private assertActive(signal: AbortSignal): void {
    if (this.disposed || signal.aborted) {
      throw new SessionStreamError('cancelled', true)
    }
  }
}

export class DshSessionStreamSource implements SessionStreamSource {
  constructor(
    private readonly ctx: Context,
    private readonly nodeId: string,
  ) {
    if (!ID.test(nodeId)) throw new SessionStreamError('invalid-request', false)
  }

  capture(
    sessionId: string,
    onLiveRecord: (record: ProjectedSourceRecord) => void,
    onFailure: (code: 'source-unavailable' | 'projection-rejected') => void,
  ): SessionStreamCapture {
    if (!ID.test(sessionId)) throw new SessionStreamError('invalid-request', false)
    const unsubscribe = this.ctx.on('session/event', (session: Session, event: SessionEvent) => {
      if (String(session.id) !== sessionId) return
      try { onLiveRecord(projectDshSessionEvent(this.nodeId, sessionId, event)) }
      catch { onFailure('projection-rejected') }
    })
    return new DshCapture(this.ctx, this.nodeId, sessionId, unsubscribe)
  }
}
