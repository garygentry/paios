import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  decodeFrame,
  encodeFrame,
} from '../packages/transport/src/index.js'
import {
  decodeSessionStreamFrame,
  type SessionEventBatch,
} from '../packages/session-stream/src/index.js'
// @ts-expect-error — untyped harness helper (openssl throwaway material)
import { generateThrowawayMaterial } from './m8-harness/throwaway-certs.mjs'

// M8.3 — real restart recovery. A first real node process (A) stands up the M8.2
// full M1.4 dsh runtime over a FILE-BACKED sqlite DB, enrolls, admits a
// `service.gateway@1` client, creates a durable session, and drives bounded turns
// (model STUBBED) durably flushed to the DB file. The client reads replay up to C1;
// a further turn advances the durable cursor to C2 the client has NOT consumed.
// Process A is then KILLED (SIGKILL — a real crash). A FRESH process (B) re-opens
// the SAME DB file and autonomously rebuilds its node-owned session state from
// persistence (cold list + inspect + resume, rule 3) BEFORE any client connects;
// the client reconnects and resumes the stream from its last applied cursor C1,
// replaying exactly the persisted suffix C1+1..C2 with no gap/duplicate (M2.4), and
// a further turn on B advances to C3 the client follows live. This is the real-I/O
// analogue of M3.6/M5.6. See plans/m8.3-real-restart-recovery.md.

const REGISTER = fileURLToPath(new URL('./m8-harness/register-ts.mjs', import.meta.url))
const ENTRY = fileURLToPath(new URL('./m8-harness/turn-node-process.ts', import.meta.url))

const NODE_ID = 'node_alpha'
const WORKSPACE_ID = 'workspace_alpha'
const SESSION_ID = 'session_m83'
const NOW = '2026-08-21T12:00:00.000Z'
const NOT_BEFORE = '2026-08-21T11:00:00.000Z'
const NOT_AFTER = '2026-08-21T13:00:00.000Z'
const ENROLLED_AT = '2026-08-21T10:00:00.000Z'
const CREDENTIAL_EXPIRES_AT = '2026-08-22T09:00:00.000Z'
const HANDSHAKE_TIMEOUT_MS = 4000

const trustBundle = {
  transportVersion: 1,
  trustDomainId: 'paios_m8',
  generation: 1,
  active: { keyId: 'root_a', fingerprint: `sha256:${'a'.repeat(64)}` },
}
const revocationStatus = {
  transportVersion: 1,
  trustDomainId: 'paios_m8',
  signerKeyId: 'root_a',
  epoch: 1,
  issuedAt: NOT_BEFORE,
  nextUpdate: NOT_AFTER,
  revoked: [],
  signature: 'valid_signature_m8_0001',
}
const trust = { signerKeyId: 'root_a', signature: 'valid_signature_m8_0001', bundle: trustBundle, status: revocationStatus }

function gatewayIdentity(fingerprint: string) {
  return {
    identityVersion: 1,
    kind: 'service',
    serviceId: 'service_gateway',
    profile: 'gateway',
    fingerprint,
    keyGeneration: 1,
    enrolledAt: ENROLLED_AT,
    credentialExpiresAt: CREDENTIAL_EXPIRES_AT,
    lifecycle: 'active',
    revocationEpoch: 1,
  }
}

function gatewayCertificate(overrides: Record<string, unknown> = {}) {
  return {
    transportVersion: 1,
    profile: 'service.gateway@1',
    principalId: 'service_gateway',
    keyGeneration: 1,
    issuerKeyId: 'root_a',
    audience: NODE_ID,
    notBefore: NOT_BEFORE,
    notAfter: NOT_AFTER,
    ...overrides,
  }
}

function gatewayHandshake() {
  return {
    transportVersion: 1,
    destinationNodeId: NODE_ID,
    peerServiceId: 'service_gateway',
    supportedProtocolVersions: [1],
    nonce: 'm8_3_nonce_gateway_0001',
  }
}

interface Material {
  authorityCert: string
  alpha: { key: string; cert: string; fingerprint: string }
  gateway: { key: string; cert: string; fingerprint: string }
  forger: { key: string; cert: string; fingerprint: string }
}

let directory: string
let workspacePath: string
let material: Material | undefined
let unavailable: string | undefined
const children: ChildProcess[] = []

// A bounded line reader over a child's stdout NDJSON (the M8.1/M8.2 harness pattern).
class Lines {
  private readonly queue: Record<string, unknown>[] = []
  private buffer = ''
  private pending: { predicate: (line: Record<string, unknown>) => boolean; resolve: (line: Record<string, unknown>) => void } | null = null

  push(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) break
      const raw = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (!raw) continue
      let value: Record<string, unknown>
      try { value = JSON.parse(raw) } catch { continue }
      if (this.pending && this.pending.predicate(value)) {
        const waiter = this.pending
        this.pending = null
        waiter.resolve(value)
      } else {
        this.queue.push(value)
      }
    }
  }

  next(predicate: (line: Record<string, unknown>) => boolean, timeoutMs = 20_000): Promise<Record<string, unknown>> {
    const index = this.queue.findIndex(predicate)
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]!)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending = null; reject(new Error('timed out waiting for a harness line')) }, timeoutMs)
      this.pending = { predicate, resolve: line => { clearTimeout(timer); resolve(line) } }
    })
  }
}

// A minimal length-prefixed app-frame channel over one TLS socket (gateway side).
class FrameChannel {
  private buffer = Buffer.alloc(0)
  private readonly queue: unknown[] = []
  private waiter?: (value: unknown) => void
  private rejecter?: (error: Error) => void
  private closed?: Error

  constructor(private readonly socket: TLSSocket) {
    socket.on('data', chunk => this.absorb(chunk as Buffer))
    socket.on('error', () => this.fail(new Error('connection-closed')))
    socket.on('close', () => this.fail(new Error('connection-closed')))
  }

  private fail(error: Error): void {
    this.closed ??= error
    if (this.rejecter) { const reject = this.rejecter; this.rejecter = undefined; this.waiter = undefined; reject(error) }
  }

  private absorb(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.byteLength >= 4) {
      const length = this.buffer.readUInt32BE(0)
      if (this.buffer.byteLength < 4 + length) break
      const frame = this.buffer.subarray(0, 4 + length)
      this.buffer = this.buffer.subarray(4 + length)
      const value = decodeFrame(new Uint8Array(frame))
      if (this.waiter) { const resolve = this.waiter; this.waiter = undefined; this.rejecter = undefined; resolve(value) }
      else this.queue.push(value)
    }
  }

  send(value: unknown): void { this.socket.write(encodeFrame(value)) }

  receive(): Promise<Record<string, unknown>> {
    const pending = this.queue.shift()
    if (pending !== undefined) return Promise.resolve(pending as Record<string, unknown>)
    if (this.closed) return Promise.reject(this.closed)
    return new Promise((resolve, reject) => {
      this.waiter = resolve as (value: unknown) => void
      this.rejecter = reject
    })
  }
}

function mat(): Material {
  if (!material) throw new Error('throwaway material unavailable')
  return material
}

// An in-process `service.gateway@1` client: TLS 1.3 dial + the shipped handshake.
class Gateway {
  private constructor(readonly socket: TLSSocket, readonly channel: FrameChannel) {}

  static async connect(port: number): Promise<Gateway> {
    const m = mat()
    const leaf = m.gateway
    const socket = await new Promise<TLSSocket>((resolve, reject) => {
      const candidate = tlsConnect(
        {
          host: '127.0.0.1',
          port,
          key: readFileSync(leaf.key),
          cert: readFileSync(leaf.cert),
          ca: readFileSync(m.authorityCert),
          minVersion: 'TLSv1.3',
          maxVersion: 'TLSv1.3',
          checkServerIdentity: () => undefined,
        },
        () => resolve(candidate),
      )
      candidate.setTimeout(HANDSHAKE_TIMEOUT_MS, () => candidate.destroy(new Error('timeout')))
      candidate.once('error', reject)
    })
    return new Gateway(socket, new FrameChannel(socket))
  }

  async hello(claimCertificate: Record<string, unknown> = gatewayCertificate()): Promise<Record<string, unknown>> {
    this.channel.send({ kind: 'hello', claim: { certificate: claimCertificate, handshake: gatewayHandshake() } })
    return this.channel.receive()
  }

  async request(value: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.channel.send(value)
    return this.channel.receive()
  }

  // Pull replay batches until caught-up, verifying the source-coverage CURSOR chains
  // with no gap/duplicate (the M2.4 guarantee is at the cursor, not the sparse
  // projected-event list — private records advance coverage silently).
  async readReplay(expectedAfterSeq: number | null): Promise<{ eventSeqs: number[]; firstAfterSeq: number | null; throughSeq: number | null }> {
    const eventSeqs: number[] = []
    let cursor = expectedAfterSeq
    let firstAfterSeq: number | null | undefined
    for (let guard = 0; guard < 200; guard += 1) {
      const reply = await this.request({ kind: 'stream-next' })
      if (reply.kind === 'stream-idle') continue
      if (reply.kind !== 'stream-frame') throw new Error(`unexpected stream reply ${String(reply.kind)}`)
      const batch = decodeSessionStreamFrame(Buffer.from(reply.b64 as string, 'base64')) as SessionEventBatch
      if (batch.phase !== 'replay') throw new Error(`expected replay phase, got ${batch.phase}`)
      if (firstAfterSeq === undefined) firstAfterSeq = batch.afterSeq
      if (batch.afterSeq !== cursor) throw new Error(`replay cursor gap: ${String(batch.afterSeq)} != ${String(cursor)}`)
      for (const event of batch.events) {
        if (event.seq <= (cursor ?? -1) || event.seq > (batch.throughSeq ?? -1)) {
          throw new Error(`replay event ${event.seq} outside (${String(cursor)}, ${String(batch.throughSeq)}]`)
        }
        eventSeqs.push(event.seq)
      }
      cursor = batch.throughSeq
      if (batch.caughtUp) return { eventSeqs, firstAfterSeq: firstAfterSeq ?? null, throughSeq: cursor }
    }
    throw new Error('replay did not catch up')
  }

  // Pull one live batch (retrying idle a bounded number of times).
  async readLive(): Promise<SessionEventBatch> {
    for (let guard = 0; guard < 20; guard += 1) {
      const reply = await this.request({ kind: 'stream-next' })
      if (reply.kind === 'stream-idle') continue
      if (reply.kind !== 'stream-frame') throw new Error(`unexpected live reply ${String(reply.kind)}`)
      return decodeSessionStreamFrame(Buffer.from(reply.b64 as string, 'base64')) as SessionEventBatch
    }
    throw new Error('no live batch arrived')
  }

  close(): void { if (!this.socket.destroyed) this.socket.destroy() }
}

// A file-backed DB (M8.3), unlike M8.2's `:memory:`, so a fresh process reads state
// written by the prior one. `resumeOnStart` marks the FRESH (post-restart) process.
function nodeConfig(sqlitePath: string, resumeOnStart?: string) {
  const m = mat()
  return {
    nodeId: NODE_ID,
    label: 'Alpha',
    workspaceId: WORKSPACE_ID,
    workspacePath,
    sqlitePath,
    tls: { keyPath: m.alpha.key, certPath: m.alpha.cert, caPath: m.authorityCert },
    now: NOW,
    connectionId: 'connection_gateway',
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    gatewayIdentity: gatewayIdentity(m.gateway.fingerprint),
    trust,
    enrollment: { enrolledAt: ENROLLED_AT, credentialExpiresAt: CREDENTIAL_EXPIRES_AT, revocationEpoch: 0 },
    ...(resumeOnStart ? { resumeOnStart } : {}),
  }
}

function launchNode(sqlitePath: string, resumeOnStart?: string): { child: ChildProcess; lines: Lines } {
  const child = spawn(process.execPath, ['--import', REGISTER, ENTRY, JSON.stringify(nodeConfig(sqlitePath, resumeOnStart))], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  const lines = new Lines()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => lines.push(chunk))
  return { child, lines }
}

// Starts a node process; returns its child + port + stdout reader, or `denied` when
// a socket-restricted sandbox refused the loopback bind (the test then skips).
async function startNode(sqlitePath: string, resumeOnStart?: string): Promise<{ child: ChildProcess; node: Lines; port: number } | { denied: true }> {
  const { child, lines } = launchNode(sqlitePath, resumeOnStart)
  await lines.next(line => line.event === 'runtime-ready' && line.nodeId === NODE_ID)
  const outcome = await lines.next(line => line.event === 'listening' || line.event === 'listen-denied')
  if (outcome.event === 'listen-denied') return { denied: true }
  return { child, node: lines, port: outcome.port as number }
}

// A REAL crash: SIGKILL and await the process's exit so the DB file is fully
// released before a fresh process re-opens it (no two processes on one sqlite file).
function killNode(child: ChildProcess): Promise<void> {
  child.kill('SIGKILL')
  return new Promise<void>(resolve => {
    const poll = setInterval(() => {
      if (child.exitCode !== null || child.signalCode !== null) {
        clearInterval(poll)
        resolve()
      }
    }, 20)
  })
}

beforeAll(() => {
  try {
    directory = mkdtempSync(join(tmpdir(), 'paios-m83-'))
    workspacePath = join(directory, 'workspace')
    mkdirSync(join(workspacePath, '.git'), { recursive: true })
    material = generateThrowawayMaterial(directory) as Material
  } catch (error) {
    unavailable = error instanceof Error ? error.message : 'material unavailable'
  }
})

afterAll(() => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL')
  if (directory) rmSync(directory, { recursive: true, force: true })
})

describe('@paios M8.3 real restart recovery (real I/O)', () => {
  it('survives a real process restart, rebuilds from the DB file, and resumes the stream with no gap/duplicate', async context => {
    if (unavailable) { context.skip(); return }
    const dbPath = join(directory, 'sessions.db')

    // ---- Process A: file-backed durable turns ----
    const startedA = await startNode(dbPath)
    if ('denied' in startedA) { context.skip(); return }
    const { child: childA, node: nodeA, port: portA } = startedA

    const enrolledA = await nodeA.next(line => line.event === 'enrolled')
    expect(enrolledA.fingerprint).toMatch(/^sha256:[a-f0-9]{64}$/)

    const gwA = await Gateway.connect(portA)
    const welcome = await gwA.hello()
    expect(welcome).toMatchObject({ kind: 'welcome', node: { nodeId: NODE_ID, protocolVersion: 1 } })
    await nodeA.next(line => line.event === 'gateway-authenticated')

    const session = await gwA.request({ kind: 'create-session', sessionId: SESSION_ID, workspaceId: WORKSPACE_ID })
    expect(session).toMatchObject({ kind: 'session', summary: { sessionId: SESSION_ID, activation: 'live' } })

    // Turn 1, durably flushed to the DB FILE. The client reads replay up to C1.
    const turnOne = await gwA.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'first prompt' })
    expect(turnOne.kind).toBe('turn-done')
    const c1 = turnOne.lastSeq as number
    expect(c1).toBeGreaterThan(0)

    await gwA.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: null })
    const replay1 = await gwA.readReplay(null)
    expect(replay1.throughSeq).toBe(c1)
    await gwA.request({ kind: 'stream-dispose' })

    // Turn 2, durably flushed to C2, which the client does NOT consume.
    const turnTwo = await gwA.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'second prompt' })
    expect(turnTwo.kind).toBe('turn-done')
    const c2 = turnTwo.lastSeq as number
    expect(c2).toBeGreaterThan(c1)
    gwA.close()

    // ---- A REAL crash: SIGKILL process A, await its exit (DB file released) ----
    await killNode(childA)

    // ---- Process B: re-open the SAME DB file and rebuild autonomously (rule 3) ----
    const startedB = await startNode(dbPath, SESSION_ID)
    if ('denied' in startedB) { context.skip(); return }
    const { node: nodeB, port: portB } = startedB

    // Cold-list: the session is discoverable from the persisted file, activation
    // `cold` (nothing live yet) — before any client connects.
    const coldList = await nodeB.next(line => line.event === 'cold-list')
    const listed = coldList.sessions as { sessionId: string; activation: string; workspace: string }[]
    const found = listed.find(s => s.sessionId === SESSION_ID)
    expect(found).toMatchObject({ activation: 'cold', workspace: 'available' })

    const coldInspect = await nodeB.next(line => line.event === 'cold-inspect')
    expect(coldInspect).toMatchObject({ sessionId: SESSION_ID, activation: 'cold' })

    // The crash-durable cursor read straight from the DB file (before any resume
    // touches it) equals C2 — turn 2 survived the SIGKILL.
    const coldCursor = await nodeB.next(line => line.event === 'cold-cursor')
    expect(coldCursor.lastSeq).toBe(c2)

    // Resume: node-owned state rebuilt from the file → activation `live`. Resuming
    // appends exactly one unprojected `session/end-seed` record (the M1.4 analogue
    // of the create-seed at seq 0), advancing the durable end to C2+1 — it advances
    // coverage but is not an M2.4 wire event (the M8.2 divergence-2 pattern).
    const resumed = await nodeB.next(line => line.event === 'resumed')
    expect(resumed).toMatchObject({ sessionId: SESSION_ID, activation: 'live' })
    const persistedEnd = resumed.lastSeq as number
    expect(persistedEnd).toBe(c2 + 1)

    // ---- Client reconnects to B and resumes the stream from its last applied C1 ----
    const gwB = await Gateway.connect(portB)
    await gwB.hello()
    await nodeB.next(line => line.event === 'gateway-authenticated')

    const open = await gwB.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: c1 })
    expect(open).toMatchObject({ kind: 'stream-opened' })
    const replay2 = await gwB.readReplay(c1)
    expect(replay2.firstAfterSeq).toBe(c1) // resumes exactly after the applied prefix — no duplicate
    expect(replay2.throughSeq).toBe(persistedEnd) // coverage chains through the persisted suffix + the resume seed
    expect(replay2.eventSeqs.every(seq => seq > c1)).toBe(true) // nothing already applied is re-sent
    // The projected wire events are turn 2's (all within the crash-durable suffix,
    // C1 < seq <= C2); the resume seed at C2+1 advances coverage without projecting.
    expect(replay2.eventSeqs.every(seq => seq <= c2)).toBe(true)
    expect(replay2.eventSeqs.length).toBeGreaterThan(0)
    expect(replay2.eventSeqs).toEqual([...replay2.eventSeqs].sort((a, b) => a - b))

    // ---- A further turn on the rebuilt session, followed live (durable past restart) ----
    const turnThree = await gwB.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'third prompt' })
    expect(turnThree.kind).toBe('turn-done')
    const c3 = turnThree.lastSeq as number
    expect(c3).toBeGreaterThan(persistedEnd)

    // Live tail continues from where replay left off (the persisted end, C2+1).
    const liveSeqs: number[] = []
    let liveCursor = persistedEnd
    while (liveCursor < c3) {
      const batch = await gwB.readLive()
      expect(batch.phase).toBe('live')
      expect(batch.afterSeq).toBe(liveCursor)
      for (const event of batch.events) liveSeqs.push(event.seq)
      liveCursor = batch.throughSeq as number
    }
    expect(liveCursor).toBe(c3)
    expect(liveSeqs.every(seq => seq > persistedEnd)).toBe(true)
    expect(liveSeqs).toEqual([...liveSeqs].sort((a, b) => a - b))

    console.error(JSON.stringify({ c1, c2, c3, replay1Through: replay1.throughSeq, coldCursor: coldCursor.lastSeq, persistedEnd, replay2First: replay2.firstAfterSeq, replay2: replay2.eventSeqs, replay2Through: replay2.throughSeq, liveSeqs }))
    await gwB.request({ kind: 'stream-dispose' })
    gwB.close()
  }, 120_000)

  it('finds nothing in a fresh empty DB — discoverability is genuinely from the persisted file', async context => {
    if (unavailable) { context.skip(); return }
    const emptyDb = join(directory, 'empty.db')
    const { lines: node } = launchNode(emptyDb, SESSION_ID)
    await node.next(line => line.event === 'runtime-ready' && line.nodeId === NODE_ID)
    await node.next(line => line.event === 'enrolled')

    // A fresh DB holds no sessions: cold-list is empty and the resume fails closed.
    const coldList = await node.next(line => line.event === 'cold-list')
    expect((coldList.sessions as unknown[]).length).toBe(0)
    const failed = await node.next(line => line.event === 'resume-failed')
    expect(failed).toMatchObject({ code: 'unknown-session' })
  }, 60_000)
})
