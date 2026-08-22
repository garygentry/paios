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

// M8.4 — real model provider (the M8 GATE). The M8.2/M8.3 STUBBED model
// (`DeterministicAdapter`) is replaced by ONE REAL provider — the pinned
// dsh-ecosystem DeepSeek adapter (`@deepseek-ai/dsh-llm-deepseek`, route
// `deepseek-official`) — behind the same `@deepseek-ai/dsh-llm` `LlmAdapter` seam
// (vision principle 10: providers are pinned adapters). A bounded turn runs END TO
// END through the real dsh agent loop — the model call actually LEAVES the process to
// the provider API and returns. The MODEL SEAM is the only thing that changes vs.
// M8.2/M8.3; every other seam (loopback mTLS, live enrollment, file/persistence, the
// M2.4 stream) is byte-identical, so the transport/runtime/persistence invariants hold
// exactly as before. See plans/m8.4-real-model-provider.md.
//
// Two independently-skippable axes keep the deterministic suite portable and CI-safe:
//   • SUCCESS axis — a real bounded turn with real model output; asserts INVARIANTS,
//     not content (a turn advances the node-owned cursor; replay + a live tail chain
//     with no gap/duplicate). Requires a real `DEEPSEEK_API_KEY`; SKIPS when absent.
//   • FAILURE axis — a real provider AUTH failure (a deliberately-invalid key → a real
//     401 over a real network call), surfaced as a BOUNDED outcome (a provider-neutral
//     closed code), never a leaked provider body. Requires egress; SKIPS when blocked.

const REGISTER = fileURLToPath(new URL('./m8-harness/register-ts.mjs', import.meta.url))
const ENTRY = fileURLToPath(new URL('./m8-harness/turn-node-process.ts', import.meta.url))

const NODE_ID = 'node_alpha'
const WORKSPACE_ID = 'workspace_alpha'
const SESSION_ID = 'session_m84'
const NOW = '2026-08-21T12:00:00.000Z'
const NOT_BEFORE = '2026-08-21T11:00:00.000Z'
const NOT_AFTER = '2026-08-21T13:00:00.000Z'
const ENROLLED_AT = '2026-08-21T10:00:00.000Z'
const CREDENTIAL_EXPIRES_AT = '2026-08-22T09:00:00.000Z'
const HANDSHAKE_TIMEOUT_MS = 4000

// The provider key reaches the node ONLY through the child's environment (rule 4);
// it is never an argv value, never printed, never in an outcome. A dedicated var name
// isolates the failure axis's bogus key from any real key in the ambient environment.
const KEY_ENV = 'PAIOS_M84_PROVIDER_KEY'
// The canonical provider is DeepSeek (`@deepseek-ai/dsh-llm-deepseek`, the pinned
// dsh-ecosystem adapter). The adapter's `baseURL`/model/key are overridable via env so
// an operator can point the SAME real HTTP code path at any OpenAI-compatible endpoint
// the adapter speaks (e.g. an OpenRouter `deepseek/*` route) without editing the test.
const PROVIDER_BASE_URL = process.env.PAIOS_M84_BASE_URL ?? 'https://api.deepseek.com'
const MODEL = process.env.PAIOS_M84_MODEL ?? process.env.DEEPSEEK_MODEL ?? 'deepseek-chat'
const REAL_KEY = process.env.PAIOS_M84_API_KEY ?? process.env.DEEPSEEK_API_KEY
const BOGUS_KEY = 'sk-invalid-m84-00000000000000000000000000000000'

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
    nonce: 'm8_4_nonce_gateway_0001',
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
let egressReachable = false
const children: ChildProcess[] = []

// A bounded line reader over a child's stdout NDJSON (the M8.1–M8.3 harness pattern).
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

// A real-provider node config: the DeepSeek adapter over the `deepseek-official` route,
// bounded (`maxTokens` tiny, one turn). The API key is supplied through the child ENV
// (see `launchNode`), never here.
function nodeConfig(sqlitePath: string) {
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
    realProvider: { model: MODEL, maxTokens: 16, apiKeyEnv: KEY_ENV, baseURL: PROVIDER_BASE_URL },
  }
}

// Spawn the node with the provider key in its ENVIRONMENT only (rule 4). The key is
// NEVER an argv value (which would show in `ps`/process listings) and never printed.
function launchNode(sqlitePath: string, providerKey: string): { child: ChildProcess; lines: Lines } {
  const child = spawn(process.execPath, ['--import', REGISTER, ENTRY, JSON.stringify(nodeConfig(sqlitePath))], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, [KEY_ENV]: providerKey },
  })
  children.push(child)
  const lines = new Lines()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => lines.push(chunk))
  return { child, lines }
}

async function startNode(sqlitePath: string, providerKey: string): Promise<{ child: ChildProcess; node: Lines; port: number } | { denied: true }> {
  const { child, lines } = launchNode(sqlitePath, providerKey)
  await lines.next(line => line.event === 'runtime-ready' && line.nodeId === NODE_ID)
  const outcome = await lines.next(line => line.event === 'listening' || line.event === 'listen-denied')
  if (outcome.event === 'listen-denied') return { denied: true }
  return { child, node: lines, port: outcome.port as number }
}

// Whether the real provider API is reachable from this environment — a bogus-key POST
// that returns ANY HTTP status proves egress (a 401 is the expected reply); a network
// error/timeout means egress is blocked and the failure axis skips (the EPERM analogue).
// No secret is used here (the key is deliberately invalid) and no body is retained.
async function probeEgress(): Promise<boolean> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    const response = await fetch(`${PROVIDER_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer sk-invalid-egress-probe' },
      body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: 'x' }], max_tokens: 1 }),
      signal: controller.signal,
    })
    clearTimeout(timer)
    return response.status > 0
  } catch {
    return false
  }
}

// No value crossing the wire from a real-provider turn may carry the provider's error
// message/body/headers/request-id — only a provider-neutral closed CODE (rules 4, 12).
function assertNoProviderBodyLeak(reply: Record<string, unknown>): void {
  // The bounded reply carries only `kind`/`status`/`code` enums + numeric `lastSeq`/
  // `latencyMs` — never the provider's error message, body, headers, or request id.
  expect(reply).not.toHaveProperty('message')
  expect(reply).not.toHaveProperty('body')
  for (const value of Object.values(reply)) {
    if (typeof value === 'string') {
      expect(value.length).toBeLessThan(64) // a code/kind/enum, never a provider prose body
      expect(value).not.toMatch(/api key|authenticat|invalid|unauthor/i)
    }
  }
}

beforeAll(async () => {
  try {
    directory = mkdtempSync(join(tmpdir(), 'paios-m84-'))
    workspacePath = join(directory, 'workspace')
    mkdirSync(join(workspacePath, '.git'), { recursive: true })
    material = generateThrowawayMaterial(directory) as Material
  } catch (error) {
    unavailable = error instanceof Error ? error.message : 'material unavailable'
  }
  egressReachable = await probeEgress()
}, 30_000)

afterAll(() => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGKILL')
  if (directory) rmSync(directory, { recursive: true, force: true })
})

describe('@paios M8.4 real model provider (real I/O — the M8 gate)', () => {
  it('drives a bounded turn end to end through a REAL provider, advancing the cursor with durable replay + a live tail (no gap/duplicate)', async context => {
    if (unavailable) { context.skip(); return }
    if (!REAL_KEY) { context.skip(); return } // success axis is key-gated (portable/CI-safe)
    const dbPath = join(directory, 'success.db')

    const started = await startNode(dbPath, REAL_KEY)
    if ('denied' in started) { context.skip(); return }
    const { node, port } = started
    await node.next(line => line.event === 'enrolled')

    const gw = await Gateway.connect(port)
    const welcome = await gw.hello()
    expect(welcome).toMatchObject({ kind: 'welcome', node: { nodeId: NODE_ID, protocolVersion: 1 } })
    await node.next(line => line.event === 'gateway-authenticated')

    const session = await gw.request({ kind: 'create-session', sessionId: SESSION_ID, workspaceId: WORKSPACE_ID })
    expect(session).toMatchObject({ kind: 'session', summary: { sessionId: SESSION_ID, activation: 'live' } })

    // Turn 1 — a REAL model call leaves the process to the provider API and returns.
    // Assertions are INVARIANT-based (cursor advances), robust to non-deterministic
    // content; the turn's success is proven by `status: 'ok'`, not by any exact text.
    const turnOne = await gw.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'Reply with the single word: ok.' })
    expect(turnOne.kind).toBe('turn-done')
    expect(turnOne.status).toBe('ok')
    const c1 = turnOne.lastSeq as number
    expect(c1).toBeGreaterThan(0)
    expect(typeof turnOne.latencyMs).toBe('number')

    // Durable replay from the start covers the session; the coverage cursor chains
    // null → C1 with no gap/duplicate (M2.4). The stream stays OPEN for the live tail.
    await gw.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: null })
    const replay = await gw.readReplay(null)
    expect(replay.throughSeq).toBe(c1)
    expect(replay.eventSeqs.length).toBeGreaterThan(0)
    expect(replay.eventSeqs).toEqual([...replay.eventSeqs].sort((a, b) => a - b))

    // Turn 2 — a second REAL turn recorded while the stream is open, followed LIVE.
    const turnTwo = await gw.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'Reply with the single word: done.' })
    expect(turnTwo.kind).toBe('turn-done')
    expect(turnTwo.status).toBe('ok')
    const c2 = turnTwo.lastSeq as number
    expect(c2).toBeGreaterThan(c1)

    const liveSeqs: number[] = []
    let liveCursor = c1
    while (liveCursor < c2) {
      const batch = await gw.readLive()
      expect(batch.phase).toBe('live')
      expect(batch.afterSeq).toBe(liveCursor)
      for (const event of batch.events) liveSeqs.push(event.seq)
      liveCursor = batch.throughSeq as number
    }
    expect(liveCursor).toBe(c2)
    expect(liveSeqs.every(seq => seq > c1)).toBe(true)
    expect(liveSeqs).toEqual([...liveSeqs].sort((a, b) => a - b))

    console.error(JSON.stringify({ axis: 'success', model: MODEL, c1, c2, turn1LatencyMs: turnOne.latencyMs, turn2LatencyMs: turnTwo.latencyMs, replay: replay.eventSeqs, live: liveSeqs }))
    await gw.request({ kind: 'stream-dispose' })
    gw.close()
  }, 120_000)

  it('surfaces a REAL provider auth failure as a bounded outcome (a closed code, no leaked provider body), durably recorded, node still alive', async context => {
    if (unavailable) { context.skip(); return }
    if (!egressReachable) { context.skip(); return } // failure axis needs real egress
    const dbPath = join(directory, 'failure.db')

    const started = await startNode(dbPath, BOGUS_KEY)
    if ('denied' in started) { context.skip(); return }
    const { node, port } = started
    await node.next(line => line.event === 'enrolled')

    const gw = await Gateway.connect(port)
    await gw.hello()
    await node.next(line => line.event === 'gateway-authenticated')

    const session = await gw.request({ kind: 'create-session', sessionId: SESSION_ID, workspaceId: WORKSPACE_ID })
    expect(session).toMatchObject({ kind: 'session', summary: { activation: 'live' } })

    // A bounded turn against the real provider with a deliberately-invalid key: the
    // model call really reaches the provider API and comes back a 401. The dsh agent
    // loop records it as an ERROR turn (whenIdle resolves; the node does NOT crash) and
    // the node reports a bounded, provider-neutral closed code — never the provider body.
    const turn = await gw.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'anything' })
    expect(turn.kind).toBe('turn-done')
    expect(turn.status).toBe('error')
    // Provider-neutral machine code (the `LlmError` taxonomy: AUTH / MISSING_CREDENTIAL / …).
    expect(typeof turn.code).toBe('string')
    expect(turn.code as string).toMatch(/^[A-Z_]+$/)
    expect(['AUTH', 'FORBIDDEN', 'MISSING_CREDENTIAL', 'RATE_LIMIT']).toContain(turn.code)
    assertNoProviderBodyLeak(turn)

    // The failed turn is still DURABLY recorded — the cursor advanced, so persistence and
    // the M2.4 stream stay consistent through a real provider failure.
    const failedSeq = turn.lastSeq as number
    expect(failedSeq).toBeGreaterThan(0)

    // The node is STILL ALIVE and bounded after the failure: a fresh request succeeds.
    await gw.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: null })
    const replay = await gw.readReplay(null)
    expect(replay.throughSeq).toBe(failedSeq)

    console.error(JSON.stringify({ axis: 'failure', model: MODEL, code: turn.code, latencyMs: turn.latencyMs, failedSeq, replayThrough: replay.throughSeq }))
    await gw.request({ kind: 'stream-dispose' })
    gw.close()
  }, 120_000)
})
