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

// M8.2 — over the M8.1 authenticated loopback transport, a second REAL process
// (a `service.gateway@1` client) performs a live enrollment, opens a durable dsh
// session on the running node, drives ONE bounded turn (model STUBBED), and reads
// durable replay + a live tail with no gap/duplicate from the node-owned event
// order (M2.4). A mid-turn disconnect + reconnect-from-sequence is exercised
// against real I/O and the node keeps working while the client is gone (rule 3).
// See plans/m8.2-live-enrollment-bounded-turn.md.

const REGISTER = fileURLToPath(new URL('./m8-harness/register-ts.mjs', import.meta.url))
const ENTRY = fileURLToPath(new URL('./m8-harness/turn-node-process.ts', import.meta.url))

const NODE_ID = 'node_alpha'
const WORKSPACE_ID = 'workspace_alpha'
const SESSION_ID = 'session_m82'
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
    nonce: 'm8_2_nonce_gateway_0001',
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

// A bounded line reader over a child's stdout NDJSON (the M8.1 harness pattern).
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

  static async connect(port: number, options: { cert?: 'gateway' | 'forger' | 'alpha' } = {}): Promise<Gateway> {
    const m = mat()
    const leaf = options.cert === 'forger' ? m.forger : options.cert === 'alpha' ? m.alpha : m.gateway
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

  // Pull replay batches until the caught-up marker, verifying the source-coverage
  // CURSOR chains with no gap/duplicate (the M2.4 guarantee is at the cursor, not
  // the sparse projected-event list — private records advance coverage silently).
  // Returns the event seqs seen (sparse, strictly increasing), the first batch's
  // input cursor, and the final cursor.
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

function nodeConfig() {
  const m = mat()
  return {
    nodeId: NODE_ID,
    label: 'Alpha',
    workspaceId: WORKSPACE_ID,
    workspacePath,
    sqlitePath: ':memory:',
    tls: { keyPath: m.alpha.key, certPath: m.alpha.cert, caPath: m.authorityCert },
    now: NOW,
    connectionId: 'connection_gateway',
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    gatewayIdentity: gatewayIdentity(m.gateway.fingerprint),
    trust,
    enrollment: { enrolledAt: ENROLLED_AT, credentialExpiresAt: CREDENTIAL_EXPIRES_AT, revocationEpoch: 0 },
  }
}

function launchNode(): Lines {
  const child = spawn(process.execPath, ['--import', REGISTER, ENTRY, JSON.stringify(nodeConfig())], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  const lines = new Lines()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => lines.push(chunk))
  return lines
}

// Starts the node process; returns its port + stdout reader, or `denied` when a
// socket-restricted sandbox refused the loopback bind (the test then skips).
async function startNode(): Promise<{ node: Lines; port: number } | { denied: true }> {
  const node = launchNode()
  await node.next(line => line.event === 'runtime-ready' && line.nodeId === NODE_ID)
  const outcome = await node.next(line => line.event === 'listening' || line.event === 'listen-denied')
  if (outcome.event === 'listen-denied') return { denied: true }
  return { node, port: outcome.port as number }
}

beforeAll(() => {
  try {
    directory = mkdtempSync(join(tmpdir(), 'paios-m82-'))
    workspacePath = join(directory, 'workspace')
    mkdirSync(join(workspacePath, '.git'), { recursive: true })
    material = generateThrowawayMaterial(directory) as Material
  } catch (error) {
    unavailable = error instanceof Error ? error.message : 'material unavailable'
  }
})

afterAll(() => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  if (directory) rmSync(directory, { recursive: true, force: true })
})

describe('@paios M8.2 live enrollment + bounded turn (real I/O)', () => {
  it('enrolls, drives a bounded turn, and reads durable replay + live tail with a mid-turn reconnect', async context => {
    if (unavailable) { context.skip(); return }
    const started = await startNode()
    if ('denied' in started) { context.skip(); return }
    const { node, port } = started

    // Live M2.2 enrollment against real ed25519 material.
    const enrolled = await node.next(line => line.event === 'enrolled')
    expect(enrolled).toMatchObject({ nodeId: NODE_ID, keyGeneration: 1 })
    expect(enrolled.fingerprint).toMatch(/^sha256:[a-f0-9]{64}$/)

    // Authenticated gateway + a live durable session.
    const gateway = await Gateway.connect(port)
    const welcome = await gateway.hello()
    expect(welcome).toMatchObject({ kind: 'welcome', node: { nodeId: NODE_ID, protocolVersion: 1 } })
    const authenticated = await node.next(line => line.event === 'gateway-authenticated')
    expect(authenticated).toMatchObject({ peerId: 'service_gateway', protocolVersion: 1 })

    const session = await gateway.request({ kind: 'create-session', sessionId: SESSION_ID, workspaceId: WORKSPACE_ID })
    expect(session).toMatchObject({ kind: 'session', summary: { sessionId: SESSION_ID, activation: 'live' } })

    // One bounded turn (stubbed model), durably flushed.
    const turnOne = await gateway.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'first prompt' })
    expect(turnOne.kind).toBe('turn-done')
    const c1 = turnOne.lastSeq as number
    expect(c1).toBeGreaterThan(0)

    // Durable replay from the node-owned order: the coverage cursor chains from
    // null through C1 (no gap/dup); the projected events are a strictly-increasing
    // sparse subset within that range (M2.4).
    const open1 = await gateway.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: null })
    expect(open1).toMatchObject({ kind: 'stream-opened' })
    const replay1 = await gateway.readReplay(null)
    expect(replay1.firstAfterSeq).toBe(null)
    expect(replay1.throughSeq).toBe(c1)
    expect(replay1.eventSeqs.length).toBeGreaterThan(0)
    expect(replay1.eventSeqs).toEqual([...replay1.eventSeqs].sort((a, b) => a - b))
    await gateway.request({ kind: 'stream-dispose' })

    // Disconnect mid-turn: issue turn 2 detached, then drop the socket. The node
    // must complete and durably record the result with NO client attached (rule 3).
    const accepted = await gateway.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'second prompt', detach: true })
    expect(accepted).toMatchObject({ kind: 'accepted' })
    gateway.close()

    const turnComplete = await node.next(line => line.event === 'turn-complete' && line.detached === true)
    const c2 = turnComplete.lastSeq as number
    expect(c2).toBeGreaterThan(c1)

    // Reconnect from the last applied sequence: replay exactly the missing suffix
    // C1+1..C2 — no gap, no duplicate.
    const reconnected = await Gateway.connect(port)
    await reconnected.hello()
    await node.next(line => line.event === 'gateway-authenticated')
    const open2 = await reconnected.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: c1 })
    expect(open2).toMatchObject({ kind: 'stream-opened' })
    const replay2 = await reconnected.readReplay(c1)
    expect(replay2.firstAfterSeq).toBe(c1) // resumes exactly after the applied prefix — no duplicate
    expect(replay2.throughSeq).toBe(c2) // coverage reaches the autonomously-recorded result
    expect(replay2.eventSeqs.every(seq => seq > c1)).toBe(true) // nothing already applied is re-sent
    expect(replay2.eventSeqs).toEqual([...replay2.eventSeqs].sort((a, b) => a - b))

    // Live tail on the reconnected stream: drive turn 3, then pull live batches
    // continuing from C2 with no gap/dup.
    const turnThree = await reconnected.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'third prompt' })
    expect(turnThree.kind).toBe('turn-done')
    const c3 = turnThree.lastSeq as number
    expect(c3).toBeGreaterThan(c2)

    const liveSeqs: number[] = []
    let liveCursor = c2
    while (liveCursor < c3) {
      const batch = await reconnected.readLive()
      expect(batch.phase).toBe('live')
      expect(batch.afterSeq).toBe(liveCursor)
      for (const event of batch.events) liveSeqs.push(event.seq)
      liveCursor = batch.throughSeq as number
    }
    expect(liveCursor).toBe(c3)
    // Every live seq is strictly past C2 and strictly increasing (no dup/gap).
    expect(liveSeqs.every(seq => seq > c2)).toBe(true)
    expect(liveSeqs).toEqual([...liveSeqs].sort((a, b) => a - b))

    console.error(JSON.stringify({ c1, c2, c3, replay1: replay1.eventSeqs, replay1Through: replay1.throughSeq, replay2First: replay2.firstAfterSeq, replay2: replay2.eventSeqs, replay2Through: replay2.throughSeq, liveSeqs }));
    await reconnected.request({ kind: 'stream-dispose' })
    reconnected.close()
  }, 90_000)

  it('refuses a forged (untrusted-CA) and an identity-mismatched gateway against real I/O', async context => {
    if (unavailable) { context.skip(); return }
    const started = await startNode()
    if ('denied' in started) { context.skip(); return }
    const { node, port } = started

    // Forged leaf (not signed by the trust CA): refused at the TLS layer.
    await expect(Gateway.connect(port, { cert: 'forger' }).then(gateway =>
      gateway.hello().finally(() => gateway.close()))).rejects.toBeTruthy()
    const tlsRefused = await node.next(line => line.event === 'tls-refused')
    expect(tlsRefused).toMatchObject({ code: 'unauthenticated' })
    expect(JSON.stringify(tlsRefused)).not.toMatch(/BEGIN|PRIVATE|127\.0\.0\.1|\.key|\.crt/)

    // CA-valid leaf but a fingerprint that is not the enrolled gateway's: refused
    // at the app layer (`identity-mismatch`).
    const impostor = await Gateway.connect(port, { cert: 'alpha' })
    void impostor.hello().catch(() => undefined)
    const mismatch = await node.next(line => line.event === 'connection-closed' && line.code === 'identity-mismatch')
    expect(mismatch).toMatchObject({ code: 'identity-mismatch' })
    impostor.close()
  }, 60_000)
})
