import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm/message'
import SessionStore, { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { PROTOCOL_LIMITS, parseProtocolEvent, type ProtocolEvent } from '../packages/protocol/src/index.js'
import {
  SESSION_STREAM_LIMITS,
  DshSessionStreamSource,
  SessionStreamError,
  SessionStreamService,
  decodeSessionStreamFrame,
  projectDshSessionEvent,
  type ProjectedSourceRecord,
  type SessionReplaySnapshot,
  type SessionStreamCapture,
  type SessionStreamSource,
} from '../packages/session-stream/src/index.js'
import type { TransportIdentityContext } from '../packages/transport/src/index.js'

const at = '2026-08-20T12:00:00.000Z'
const roots: string[] = []

const transportContext: Readonly<TransportIdentityContext> = Object.freeze({
  transportVersion: 1,
  peerKind: 'service',
  peerProfile: 'service.gateway@1',
  peerId: 'service_gateway',
  peerKeyGeneration: 1,
  destinationNodeId: 'node_alpha',
  trustBundleGeneration: 2,
  revocationEpoch: 7,
  certificateExpiresAt: '2026-08-20T20:00:00.000Z',
  connectionId: 'connection_stream',
})

function request(afterSeq: number | null = null) {
  return {
    protocolVersion: 1,
    streamVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    afterSeq,
  }
}

function event(seq: number, text = `event ${seq}`): ProtocolEvent {
  return parseProtocolEvent({
    protocolVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    seq,
    occurredAt: at,
    type: 'message.assistant',
    data: { text, truncated: false },
  })
}

function record(seq: number, visible = true): ProjectedSourceRecord {
  return visible ? { seq, event: event(seq) } : { seq }
}

class FakeSource implements SessionStreamSource {
  retainedFirstSeq: number | null = null
  retainedLastSeq: number | null = null
  records: ProjectedSourceRecord[] = []
  activeCaptures = 0
  disposeCount = 0
  replayError?: unknown
  beforeReplayReturn?: () => void
  private readonly listeners = new Set<{
    record: (record: ProjectedSourceRecord) => void
    fail: (code: 'source-unavailable' | 'projection-rejected') => void
  }>()

  setRange(first: number, last: number, mapper = record): void {
    this.retainedFirstSeq = first
    this.retainedLastSeq = last
    this.records = Array.from({ length: last - first + 1 }, (_, index) => mapper(first + index))
  }

  capture(
    _sessionId: string,
    onLiveRecord: (record: ProjectedSourceRecord) => void,
    onFailure: (code: 'source-unavailable' | 'projection-rejected') => void,
  ): SessionStreamCapture {
    const listener = { record: onLiveRecord, fail: onFailure }
    this.listeners.add(listener)
    this.activeCaptures += 1
    let disposed = false
    return {
      replay: async afterSeq => {
        if (this.replayError) throw this.replayError
        this.beforeReplayReturn?.()
        const start = afterSeq === null ? 0 : afterSeq + 1
        return {
          retainedFirstSeq: this.retainedFirstSeq,
          retainedLastSeq: this.retainedLastSeq,
          records: this.records.filter(value => value.seq >= start),
        }
      },
      dispose: () => {
        if (disposed) return
        disposed = true
        this.listeners.delete(listener)
        this.activeCaptures -= 1
        this.disposeCount += 1
      },
    }
  }

  emit(value: ProjectedSourceRecord): void {
    for (const listener of this.listeners) listener.record(value)
  }

  fail(code: 'source-unavailable' | 'projection-rejected'): void {
    for (const listener of this.listeners) listener.fail(code)
  }
}

function service(source: SessionStreamSource, allow = true) {
  return new SessionStreamService('node_alpha', source, () => allow)
}

async function open(source: SessionStreamSource, afterSeq: number | null = null) {
  return service(source).open(request(afterSeq), transportContext)
}

function decoded(frame: Uint8Array | undefined) {
  if (!frame) throw new Error('expected stream frame')
  return decodeSessionStreamFrame(frame)
}

async function expectOpenError(
  operation: Promise<unknown>,
  code: string,
): Promise<SessionStreamError> {
  try {
    await operation
    throw new Error('expected stream open to fail')
  } catch (error) {
    expect(error).toBeInstanceOf(SessionStreamError)
    expect(error).toMatchObject({ code })
    return error as SessionStreamError
  }
}

afterEach(() => {
  for (const root of roots.splice(0).reverse()) rmSync(root, { recursive: true, force: true })
})

describe('@paios/session-stream cursor and batch contract', () => {
  it('handles empty history and rejects a cursor beyond it', async () => {
    const source = new FakeSource()
    const stream = await open(source)
    expect(decoded(await stream.next())).toEqual({
      protocolVersion: 1,
      streamVersion: 1,
      type: 'session.events',
      nodeId: 'node_alpha',
      sessionId: 'session_alpha',
      phase: 'replay',
      afterSeq: null,
      throughSeq: null,
      events: [],
      caughtUp: true,
    })
    await stream.dispose()
    await expectOpenError(open(source, 0), 'cursor-ahead')
  })

  it('defines before, immediately-before, within, at-end, and after retained-range behavior', async () => {
    const source = new FakeSource()
    source.setRange(5, 7)
    await expectOpenError(open(source, 3), 'stale-cursor')

    const before = await open(source, 4)
    expect(decoded(await before.next())).toMatchObject({
      afterSeq: 4, throughSeq: 7, caughtUp: true,
    })
    await before.dispose()

    const within = await open(source, 5)
    expect((decoded(await within.next()) as { events: ProtocolEvent[] }).events.map(value => value.seq))
      .toEqual([6, 7])
    await within.dispose()

    const atEnd = await open(source, 7)
    expect(decoded(await atEnd.next())).toMatchObject({
      afterSeq: 7, throughSeq: 7, events: [], caughtUp: true,
    })
    await atEnd.dispose()
    await expectOpenError(open(source, 8), 'cursor-ahead')
  })

  it('bounds portable events, private source coverage, UTF-8 bytes, and carrier frames', async () => {
    const source = new FakeSource()
    source.setRange(0, 69)
    const stream = await open(source)
    const firstFrame = await stream.next()
    const secondFrame = await stream.next()
    const thirdFrame = await stream.next()
    const batches = [firstFrame, secondFrame, thirdFrame].map(frame => decoded(frame))
    expect(batches.map(value => value.type === 'session.events' ? value.events.length : -1))
      .toEqual([32, 32, 6])
    expect(batches.map(value => value.type === 'session.events' ? value.throughSeq : -1))
      .toEqual([31, 63, 69])
    expect([firstFrame, secondFrame, thirdFrame].every(frame => (
      frame !== undefined && frame.byteLength <= SESSION_STREAM_LIMITS.batchUtf8Bytes + 4
    ))).toBe(true)
    await stream.dispose()

    const privateSource = new FakeSource()
    privateSource.setRange(0, 129, seq => record(seq, false))
    const privateStream = await open(privateSource)
    const privateBatches = [
      decoded(await privateStream.next()),
      decoded(await privateStream.next()),
      decoded(await privateStream.next()),
    ]
    expect(privateBatches.map(value => value.type === 'session.events' ? value.throughSeq : -1))
      .toEqual([63, 127, 129])
    expect(privateBatches.every(value => value.type === 'session.events'
      && value.events.length === 0)).toBe(true)
    await privateStream.dispose()

    const byteSource = new FakeSource()
    byteSource.setRange(0, 2, seq => record(seq, true))
    byteSource.records = [0, 1, 2].map(seq => ({ seq, event: event(seq, 'x'.repeat(40 * 1024)) }))
    const byteStream = await open(byteSource)
    const byteFrames = [await byteStream.next(), await byteStream.next()]
    expect(byteFrames.map(frame => decoded(frame)).map(value => (
      value.type === 'session.events' ? value.events.length : -1
    ))).toEqual([2, 1])
    expect(byteFrames.every(frame => frame!.byteLength <= SESSION_STREAM_LIMITS.batchUtf8Bytes + 4))
      .toBe(true)
    await byteStream.dispose()
  })

  it('refuses to retain an oversized mapped replay suffix', async () => {
    const countSource = new FakeSource()
    countSource.setRange(0, SESSION_STREAM_LIMITS.replaySourceRecords, seq => record(seq, false))
    await expectOpenError(open(countSource), 'replay-too-large')

    const byteSource = new FakeSource()
    const count = Math.ceil(SESSION_STREAM_LIMITS.replayProjectedUtf8Bytes / (64 * 1024)) + 2
    byteSource.setRange(0, count - 1)
    byteSource.records = Array.from({ length: count }, (_, seq) => ({
      seq,
      event: event(seq, 'x'.repeat(64 * 1024 - 1_024)),
    }))
    await expectOpenError(open(byteSource), 'replay-too-large')
  })
})

describe('@paios/session-stream replay/live reconciliation and backpressure', () => {
  it('removes replay/live overlap and duplicates without renumbering', async () => {
    const source = new FakeSource()
    source.setRange(0, 2)
    source.beforeReplayReturn = () => {
      source.emit(record(2))
      source.emit(record(3))
      source.emit(record(3))
      source.emit(record(4))
    }
    const stream = await open(source)
    expect(decoded(await stream.next())).toMatchObject({
      phase: 'replay', afterSeq: null, throughSeq: 2,
    })
    expect(decoded(await stream.next())).toMatchObject({
      phase: 'live', afterSeq: 2, throughSeq: 3,
    })
    expect(decoded(await stream.next())).toMatchObject({
      phase: 'live', afterSeq: 3, throughSeq: 4,
    })
    await stream.dispose()
  })

  it('detects a live gap and returns only an audit-safe resumable close', async () => {
    const source = new FakeSource()
    source.setRange(0, 2)
    const stream = await open(source)
    expect(decoded(await stream.next())).toMatchObject({ throughSeq: 2 })
    source.emit(record(4))
    expect(decoded(await stream.next())).toEqual({
      protocolVersion: 1,
      streamVersion: 1,
      type: 'session.stream.closed',
      nodeId: 'node_alpha',
      sessionId: 'session_alpha',
      code: 'gap',
      retryable: true,
      resumeAfterSeq: 2,
    })
    expect(await stream.next()).toBeUndefined()
    expect(source.activeCaptures).toBe(0)
  })

  it('disconnects a slow consumer at bounded record and byte queues', async () => {
    const recordSource = new FakeSource()
    const recordStream = await open(recordSource)
    for (let seq = 0; seq <= SESSION_STREAM_LIMITS.liveQueueRecords; seq += 1) {
      recordSource.emit(record(seq, false))
    }
    expect(decoded(await recordStream.next())).toMatchObject({
      type: 'session.stream.closed', code: 'slow-consumer', resumeAfterSeq: null,
    })
    expect(recordSource.activeCaptures).toBe(0)

    const byteSource = new FakeSource()
    const byteStream = await open(byteSource)
    for (let seq = 0; seq < 5; seq += 1) {
      byteSource.emit({ seq, event: event(seq, 'x'.repeat(60 * 1024)) })
    }
    expect(decoded(await byteStream.next())).toMatchObject({
      type: 'session.stream.closed', code: 'slow-consumer', resumeAfterSeq: null,
    })
    expect(byteSource.activeCaptures).toBe(0)
  })

  it('cancels a pending pull and makes explicit disposal silent and idempotent', async () => {
    const cancelledSource = new FakeSource()
    const controller = new AbortController()
    const cancelled = await service(cancelledSource).open(
      request(), transportContext, { signal: controller.signal },
    )
    expect(decoded(await cancelled.next())).toMatchObject({ caughtUp: true })
    const pending = cancelled.next()
    controller.abort()
    expect(decoded(await pending)).toMatchObject({
      type: 'session.stream.closed', code: 'cancelled', resumeAfterSeq: null,
    })
    await cancelled.dispose()
    await cancelled.dispose()
    expect(cancelledSource.disposeCount).toBe(1)

    const disposedSource = new FakeSource()
    const disposed = await open(disposedSource)
    expect(decoded(await disposed.next())).toMatchObject({ caughtUp: true })
    const waiting = disposed.next()
    await disposed.dispose()
    expect(await waiting).toBeUndefined()
    disposedSource.emit(record(0))
    expect(await disposed.next()).toBeUndefined()
    expect(disposedSource.activeCaptures).toBe(0)
  })
})

describe('@paios/session-stream projection and audit-safe failure boundary', () => {
  it('maps only reviewed dsh text/activity facts and keeps raw private records private', () => {
    const user = projectDshSessionEvent('node_alpha', 'session_alpha', {
      type: 'user/message', seq: 4, time: Date.parse(at),
      data: createUserMessage({
        content: [{ type: 'text', text: 'reviewed text' }],
        source: { kind: 'user' },
      }),
      surfaceOp: 'append',
    } as SessionEvent)
    expect(user.event).toMatchObject({
      seq: 4, type: 'message.user', data: { text: 'reviewed text', truncated: false },
    })
    expect(JSON.stringify(user)).not.toMatch(/provider|model|workspace|path|source/)

    const privateTool = projectDshSessionEvent('node_alpha', 'session_alpha', {
      type: 'tool/result', seq: 5, time: Date.parse(at),
      data: { private: 'PRIVATE_TOOL_SENTINEL' },
    } as unknown as SessionEvent)
    expect(privateTool).toEqual({ seq: 5 })
    expect(JSON.stringify(privateTool)).not.toContain('PRIVATE')

    const approval = projectDshSessionEvent('node_alpha', 'session_alpha', {
      type: 'approval/decided', seq: 6, time: Date.parse(at),
      data: { id: 'approval_alpha', outcome: 'allowed-once' },
    } as unknown as SessionEvent)
    expect(approval.event).toMatchObject({
      seq: 6, type: 'approval.outcome',
      data: { approvalId: 'approval_alpha', outcome: 'approved' },
    })

    const large = projectDshSessionEvent('node_alpha', 'session_alpha', {
      type: 'user/message', seq: 7, time: Date.parse(at),
      data: createUserMessage({
        content: [{ type: 'text', text: '🙂'.repeat(PROTOCOL_LIMITS.eventTextUtf8Bytes / 4 + 2) }],
        source: { kind: 'user' },
      }),
      surfaceOp: 'append',
    } as SessionEvent)
    expect(large.event).toMatchObject({ data: { truncated: true } })
    expect(new TextEncoder().encode((large.event as Extract<ProtocolEvent, { type: 'message.user' }>).data.text).byteLength)
      .toBe(PROTOCOL_LIMITS.eventTextUtf8Bytes)
  })

  it('fails malformed and oversized projected values without echoing private sentinels', async () => {
    const malformed = new FakeSource()
    malformed.setRange(0, 0)
    malformed.records = [{ seq: 0, event: {
      ...event(0),
      data: { text: 'safe', truncated: false, raw: 'PRIVATE_RAW_SENTINEL' },
    } as unknown as ProtocolEvent }]
    const malformedError = await expectOpenError(open(malformed), 'projection-rejected')
    expect(JSON.stringify(malformedError)).not.toContain('PRIVATE')

    const oversized = new FakeSource()
    oversized.setRange(0, 0)
    oversized.records = [{ seq: 0, event: {
      protocolVersion: 1, nodeId: 'node_alpha', sessionId: 'session_alpha', seq: 0,
      occurredAt: at, type: 'message.assistant',
      data: { text: 'x'.repeat(PROTOCOL_LIMITS.eventTextUtf8Bytes + 1), truncated: false },
    } as unknown as ProtocolEvent }]
    await expectOpenError(open(oversized), 'projection-rejected')

    try {
      projectDshSessionEvent('node_alpha', 'session_alpha', {
        type: 'user/message', seq: 0, time: Date.parse(at),
        data: { source: { kind: 'user' }, content: [{ type: 'text', text: 42 }],
          private: 'PRIVATE_PROJECTION_SENTINEL' },
      } as unknown as SessionEvent)
      throw new Error('expected projection failure')
    } catch (error) {
      expect(error).toMatchObject({ code: 'projection-rejected' })
      expect(JSON.stringify(error)).not.toContain('PRIVATE')
    }
  })

  it('denies by default, rejects a wrong transport context, and redacts source failures', async () => {
    const source = new FakeSource()
    await expectOpenError(
      new SessionStreamService('node_alpha', source).open(request(), transportContext),
      'forbidden',
    )
    expect(source.activeCaptures).toBe(0)

    await expectOpenError(service(source).open(request(), {
      ...transportContext, destinationNodeId: 'node_other',
    }), 'unauthenticated')

    source.replayError = new Error('PRIVATE_PERSISTENCE_FAILURE_SENTINEL')
    const unavailable = await expectOpenError(open(source), 'source-unavailable')
    expect(JSON.stringify(unavailable)).not.toContain('PRIVATE')
    expect(source.activeCaptures).toBe(0)
  })
})

describe('@paios/session-stream reconnect, restart, and control-plane loss', () => {
  it('reconnects from the last applied source sequence without duplicates', async () => {
    const source = new FakeSource()
    source.setRange(0, 4)
    const first = await open(source)
    expect(decoded(await first.next())).toMatchObject({ throughSeq: 4 })
    await first.dispose()

    source.setRange(0, 6)
    const second = await open(source, 4)
    const resumed = decoded(await second.next())
    expect(resumed).toMatchObject({ afterSeq: 4, throughSeq: 6 })
    expect(resumed.type === 'session.events' ? resumed.events.map(value => value.seq) : [])
      .toEqual([5, 6])
    await second.dispose()
  })

  it('reads a cold rc.6 suffix after node replacement and leaves node work independent of subscriber loss', async () => {
    const root = mkdtempSync(join(tmpdir(), 'paios-session-stream-'))
    roots.push(root)
    const databasePath = join(root, 'sessions.sqlite')
    mkdirSync(join(root, 'unused-local-root'), { recursive: true })

    const firstCtx = new Context()
    await firstCtx.plugin(SessionStore)
    await firstCtx.plugin(SqliteSessionPersistence, { path: databasePath })
    const session = firstCtx.sessions.create(SessionId('session_alpha'))
    session.append('turn/start', { turn: 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'portable synthetic prompt' }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
    expect(await firstCtx.sessions.flush(session)).toBe(true)

    const liveService = new SessionStreamService(
      'node_alpha', new DshSessionStreamSource(firstCtx, 'node_alpha'), () => true,
    )
    const controlPlane = await liveService.open(request(), transportContext)
    const replay = decoded(await controlPlane.next())
    expect(replay).toMatchObject({ phase: 'replay', throughSeq: 2, caughtUp: true })
    expect(replay.type === 'session.events' ? replay.events.map(value => [value.seq, value.type]) : [])
      .toEqual([[0, 'session.state'], [1, 'message.user'], [2, 'session.state']])

    session.append('turn/start', { turn: 2 })
    expect(decoded(await controlPlane.next())).toMatchObject({
      phase: 'live', afterSeq: 2, throughSeq: 3, caughtUp: true,
    })
    await controlPlane.dispose()
    session.append('turn/end', { turn: 2, reason: { kind: 'completed' } })
    expect(await firstCtx.sessions.flush(session)).toBe(true)
    expect(session.events.map(value => value.seq)).toEqual([0, 1, 2, 3, 4])
    await firstCtx.fiber.dispose()

    const replacementCtx = new Context()
    await replacementCtx.plugin(SessionStore)
    await replacementCtx.plugin(SqliteSessionPersistence, { path: databasePath })
    expect(replacementCtx.sessions.get(SessionId('session_alpha'))).toBeUndefined()
    const replacementService = new SessionStreamService(
      'node_alpha', new DshSessionStreamSource(replacementCtx, 'node_alpha'), () => true,
    )
    const reconnected = await replacementService.open(request(3), transportContext)
    const coldSuffix = decoded(await reconnected.next())
    expect(coldSuffix).toMatchObject({
      phase: 'replay', afterSeq: 3, throughSeq: 4, caughtUp: true,
    })
    expect(coldSuffix.type === 'session.events'
      ? coldSuffix.events.map(value => [value.seq, value.type]) : [])
      .toEqual([[4, 'session.state']])
    await reconnected.dispose()
    await replacementCtx.fiber.dispose()
  })
})
