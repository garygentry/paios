// M9.1 continuous standing pilot — the SUPERVISOR harness
// (see plans/m9.1-continuous-standing-pilot.md).
//
// A real supervisor/orchestrator that turns the ephemeral M8 node
// (`tests/m8-harness/turn-node-process.ts`) into a STANDING, supervised service
// and drives the shipped M7.1 `@paios/service-lifecycle` contract for real. The
// supervisor is the node's LOCAL service authority (node-local, control-plane
// independent — rule 3): it holds one `ServiceLifecycle` instance across the whole
// run (so the phase records form one contiguous, rebuildable log — rules 3, 8) and
// executes the real process control the pure contract deliberately does not — spawn,
// SIGKILL (crash), SIGTERM (graceful drain), and respawn on the same file-backed DB.
//
// It is deliberately NOT a product package: M9.1 runs the already-shipped M7.1 +
// M8-spine contracts as real processes; it introduces no new @paios surface (rule 9).
// Everything crossing a boundary is bounded/redaction-safe (ids/enums/seqs/instants),
// loopback only, mTLS, throwaway material — nothing tracked (rules 4, 6, 12).
import { type ChildProcess, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { connect as tlsConnect, type TLSSocket } from 'node:tls'
import { fileURLToPath } from 'node:url'
import {
  decodeSessionStreamFrame,
  type SessionEventBatch,
} from '../../packages/session-stream/src/index.js'
import {
  ServiceLifecycle,
  foldServiceLifecycle,
  planRetention,
  projectServiceHealth,
  type QuiescenceProbe,
  type RetentionPlan,
  type RetentionPolicy,
  type ServiceHealth,
  type ServiceLifecycleRecord,
  type ServiceLifecycleRegistry,
  type ServicePhase,
} from '../../packages/service-lifecycle/src/index.js'
import { decodeFrame, encodeFrame } from '../../packages/transport/src/index.js'
// @ts-expect-error — untyped harness helper (openssl throwaway material)
import { generateThrowawayMaterial } from '../m8-harness/throwaway-certs.mjs'

const REGISTER = fileURLToPath(new URL('../m8-harness/register-ts.mjs', import.meta.url))
const ENTRY = fileURLToPath(new URL('../m8-harness/turn-node-process.ts', import.meta.url))
const CWD = fileURLToPath(new URL('../..', import.meta.url))

// Fixed transport windows (the M8.4 shape): `now` sits inside the credential
// validity, so a rotation regenerates KEY material + fingerprints while the dates
// stay valid — a genuine key/enrollment rotation.
const NOW = '2026-08-21T12:00:00.000Z'
const NOT_BEFORE = '2026-08-21T11:00:00.000Z'
const NOT_AFTER = '2026-08-21T13:00:00.000Z'
const ENROLLED_AT = '2026-08-21T10:00:00.000Z'
const CREDENTIAL_EXPIRES_AT = '2026-08-22T09:00:00.000Z'

export interface Material {
  readonly authorityCert: string
  readonly alpha: { readonly key: string; readonly cert: string; readonly fingerprint: string }
  readonly gateway: { readonly key: string; readonly cert: string; readonly fingerprint: string }
  readonly forger: { readonly key: string; readonly cert: string; readonly fingerprint: string }
}

/** Generate a fresh throwaway material epoch under `baseDir` (a rotation mints one). */
export function makeMaterialEpoch(baseDir: string, epoch: number): Material {
  const dir = join(baseDir, `epoch-${epoch}`)
  mkdirSync(dir, { recursive: true })
  return generateThrowawayMaterial(dir) as Material
}

function trustFor() {
  const trustBundle = {
    transportVersion: 1,
    trustDomainId: 'paios_m9',
    generation: 1,
    active: { keyId: 'root_a', fingerprint: `sha256:${'a'.repeat(64)}` },
  }
  const revocationStatus = {
    transportVersion: 1,
    trustDomainId: 'paios_m9',
    signerKeyId: 'root_a',
    epoch: 1,
    issuedAt: NOT_BEFORE,
    nextUpdate: NOT_AFTER,
    revoked: [],
    signature: 'valid_signature_m9_0001',
  }
  return { signerKeyId: 'root_a', signature: 'valid_signature_m9_0001', bundle: trustBundle, status: revocationStatus }
}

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

export function gatewayCertificate(nodeId: string) {
  return {
    transportVersion: 1,
    profile: 'service.gateway@1',
    principalId: 'service_gateway',
    keyGeneration: 1,
    issuerKeyId: 'root_a',
    audience: nodeId,
    notBefore: NOT_BEFORE,
    notAfter: NOT_AFTER,
  }
}

export function gatewayHandshake(nodeId: string) {
  return {
    transportVersion: 1,
    destinationNodeId: nodeId,
    peerServiceId: 'service_gateway',
    supportedProtocolVersions: [1],
    nonce: 'm9_1_nonce_gateway_0001',
  }
}

// ---- Bounded NDJSON line reader (the M8.1–M8.4 harness pattern) ----
export class Lines {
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

// ---- Length-prefixed app-frame channel over one TLS socket (gateway side) ----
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

/** An in-process `service.gateway@1` client: TLS 1.3 dial + the shipped handshake. */
export class Gateway {
  private constructor(
    readonly socket: TLSSocket,
    readonly channel: FrameChannel,
    private readonly nodeId: string,
  ) {}

  static async connect(port: number, material: Material, nodeId: string, timeoutMs: number): Promise<Gateway> {
    const leaf = material.gateway
    const socket = await new Promise<TLSSocket>((resolve, reject) => {
      const candidate = tlsConnect(
        {
          host: '127.0.0.1',
          port,
          key: readFileSync(leaf.key),
          cert: readFileSync(leaf.cert),
          ca: readFileSync(material.authorityCert),
          minVersion: 'TLSv1.3',
          maxVersion: 'TLSv1.3',
          checkServerIdentity: () => undefined,
        },
        () => resolve(candidate),
      )
      candidate.setTimeout(timeoutMs, () => candidate.destroy(new Error('timeout')))
      candidate.once('error', reject)
    })
    return new Gateway(socket, new FrameChannel(socket), nodeId)
  }

  async hello(): Promise<Record<string, unknown>> {
    this.channel.send({ kind: 'hello', claim: { certificate: gatewayCertificate(this.nodeId), handshake: gatewayHandshake(this.nodeId) } })
    return this.channel.receive()
  }

  async request(value: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.channel.send(value)
    return this.channel.receive()
  }

  /** Pull replay batches until caught-up, verifying the coverage cursor chains
   * with no gap/duplicate (M2.4 — the guarantee is at the cursor, not the sparse
   * projected-event list; private records advance coverage silently). */
  async readReplay(expectedAfterSeq: number | null): Promise<{ eventSeqs: number[]; firstAfterSeq: number | null; throughSeq: number | null }> {
    const eventSeqs: number[] = []
    let cursor = expectedAfterSeq
    let firstAfterSeq: number | null | undefined
    for (let guard = 0; guard < 400; guard += 1) {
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

  close(): void { if (!this.socket.destroyed) this.socket.destroy() }
}

export interface SupervisorOptions {
  readonly nodeId: string
  readonly label: string
  readonly workspaceId: string
  readonly workspacePath: string
  readonly sessionId: string
  readonly baseDir: string
  readonly dbPath: string
  readonly handshakeTimeoutMs: number
  // Cost axis (M8.4 real provider): when set, the standing turns drive a REAL model.
  readonly realProvider?: { readonly model: string; readonly maxTokens: number; readonly apiKeyEnv?: string; readonly baseURL?: string }
  readonly providerKeyEnv?: { readonly name: string; readonly value: string }
  // M9.3: when set, the node ENFORCES a signed caller assertion (the shipped
  // CapabilityAuthorizer) — it pins the gateway's assertion-signing public key.
  readonly callerAuth?: { readonly gatewaySignerKeyId: string; readonly gatewayAssertionPublicKeyB64: string; readonly grantTtlMs: number }
}

const QUIESCED: QuiescenceProbe = { isQuiesced: () => true }

/**
 * The node's local service supervisor. Holds one M7.1 `ServiceLifecycle` across the
 * whole standing run; spawns/kills/signals the real node process; captures the
 * node's own health snapshots and accrued log segments for the M7.1 read models.
 */
export class Supervisor {
  readonly lifecycle: ServiceLifecycle
  private child: ChildProcess | undefined
  private lines: Lines | undefined
  private currentPort: number | undefined
  private epoch = 0
  private currentMaterial: Material
  private lastHealth: unknown
  readonly segments: unknown[] = []

  private constructor(readonly opts: SupervisorOptions, material: Material) {
    this.lifecycle = new ServiceLifecycle(opts.nodeId)
    this.currentMaterial = material
  }

  static create(opts: SupervisorOptions): Supervisor {
    const material = makeMaterialEpoch(opts.baseDir, 0)
    return new Supervisor(opts, material)
  }

  private now(): string { return new Date().toISOString() }

  get port(): number { if (this.currentPort === undefined) throw new Error('node not listening'); return this.currentPort }
  get material(): Material { return this.currentMaterial }
  get pid(): number | undefined { return this.child?.pid }
  get phase(): ServicePhase | undefined { return this.lifecycle.phase }
  get records(): readonly Readonly<ServiceLifecycleRecord>[] { return this.lifecycle.records }

  private nodeConfig(resume: boolean): Record<string, unknown> {
    const m = this.currentMaterial
    return {
      nodeId: this.opts.nodeId,
      label: this.opts.label,
      workspaceId: this.opts.workspaceId,
      workspacePath: this.opts.workspacePath,
      sqlitePath: this.opts.dbPath,
      tls: { keyPath: m.alpha.key, certPath: m.alpha.cert, caPath: m.authorityCert },
      now: NOW,
      connectionId: 'connection_gateway',
      handshakeTimeoutMs: this.opts.handshakeTimeoutMs,
      gatewayIdentity: gatewayIdentity(m.gateway.fingerprint),
      trust: trustFor(),
      enrollment: { enrolledAt: ENROLLED_AT, credentialExpiresAt: CREDENTIAL_EXPIRES_AT, revocationEpoch: 0 },
      ...(resume ? { resumeOnStart: this.opts.sessionId } : {}),
      ...(this.opts.realProvider ? { realProvider: this.opts.realProvider } : {}),
      ...(this.opts.callerAuth ? { callerAuth: this.opts.callerAuth } : {}),
    }
  }

  // A stdout tap that collects log segments + the latest health snapshot without
  // disturbing the `Lines` reader (both listen on the same 'data' stream).
  private tap(child: ChildProcess): void {
    let buffer = ''
    child.stdout!.on('data', (chunk: string) => {
      buffer += chunk
      for (;;) {
        const nl = buffer.indexOf('\n')
        if (nl < 0) break
        const raw = buffer.slice(0, nl).trim()
        buffer = buffer.slice(nl + 1)
        if (!raw) continue
        let value: Record<string, unknown>
        try { value = JSON.parse(raw) } catch { continue }
        if (value.event === 'log-segment' && value.segment) this.segments.push(value.segment)
        else if (value.event === 'health' && value.node) this.lastHealth = value.node
      }
    })
  }

  private launch(resume: boolean): void {
    const env = { ...process.env }
    if (this.opts.providerKeyEnv) env[this.opts.providerKeyEnv.name] = this.opts.providerKeyEnv.value
    const child = spawn(process.execPath, ['--import', REGISTER, ENTRY, JSON.stringify(this.nodeConfig(resume))], {
      cwd: CWD,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    })
    const lines = new Lines()
    child.stdout!.setEncoding('utf8')
    child.stdout!.on('data', chunk => lines.push(chunk as string))
    this.tap(child)
    this.child = child
    this.lines = lines
  }

  private get requiredLines(): Lines { if (!this.lines) throw new Error('no live child'); return this.lines }

  // Await a child's real exit by polling its exit/signal code (the M8.3 idiom —
  // `child.once` is not in this project's ChildProcess typing). Returns the exit
  // code (0 for a clean SIGTERM shutdown; null when killed by a signal).
  private awaitExit(child: ChildProcess): Promise<number | null> {
    return new Promise<number | null>(resolve => {
      const poll = setInterval(() => {
        if (child.exitCode !== null || child.signalCode !== null) {
          clearInterval(poll)
          resolve(child.exitCode)
        }
      }, 20)
    })
  }

  /**
   * Boot (or reboot) the node under the M7.1 lifecycle: spawn → wait ready → drive
   * `start` + `serve`. Returns `{ denied: true }` if the loopback listen is denied
   * (EPERM sandbox) so the caller skips (the M8 portability precedent).
   */
  async boot(resume: boolean): Promise<{ port: number } | { denied: true }> {
    this.launch(resume)
    const lines = this.requiredLines
    await lines.next(line => line.event === 'runtime-ready' && line.nodeId === this.opts.nodeId)
    const listen = await lines.next(line => line.event === 'listening' || line.event === 'listen-denied')
    if (listen.event === 'listen-denied') return { denied: true }
    this.currentPort = listen.port as number
    await lines.next(line => line.event === 'enrolled')
    await lines.next(line => line.event === 'health')
    // M7.1: the supervisor drives the lifecycle. `start` opens/re-opens (fresh
    // generation from a terminal phase); `serve` marks ready once the node listens.
    this.lifecycle.start(this.now())
    this.lifecycle.serve(this.now())
    return { port: this.currentPort }
  }

  /** Wait for the running node to authenticate a gateway (bounded). */
  async awaitGatewayAuth(): Promise<void> {
    await this.requiredLines.next(line => line.event === 'gateway-authenticated')
  }

  /** SIGKILL the node (a real crash), await its exit, and record `failed`. */
  async crash(): Promise<void> {
    const child = this.child
    if (!child) throw new Error('no live child')
    child.kill('SIGKILL')
    await this.awaitExit(child)
    this.child = undefined
    this.lines = undefined
    this.currentPort = undefined
    this.lifecycle.fail(this.now(), 'aborted')
  }

  /**
   * Graceful shutdown: drive `drain`, SIGTERM the node, await its clean
   * `draining`/`stopped` signals + exit(0), then finalize `stop` (quiesced probe).
   * Returns the child's exit code (0 for a clean stop).
   */
  async drainAndStop(): Promise<number | null> {
    const child = this.child
    if (!child) throw new Error('no live child')
    const lines = this.requiredLines
    this.lifecycle.drain(this.now())
    child.kill('SIGTERM')
    await lines.next(line => line.event === 'draining')
    await lines.next(line => line.event === 'stopped')
    const code = await this.awaitExit(child)
    this.child = undefined
    this.lines = undefined
    this.currentPort = undefined
    this.lifecycle.stop(this.now(), QUIESCED)
    return code
  }

  /**
   * Rotate certificate/enrollment material mid-life (compressed): gracefully stop
   * the current node, mint a FRESH throwaway epoch (new CA/leaf + fingerprints),
   * and reboot on the SAME DB. The caller re-dials with `supervisor.material`.
   */
  async rotate(): Promise<{ port: number } | { denied: true }> {
    await this.drainAndStop()
    this.epoch += 1
    this.currentMaterial = makeMaterialEpoch(this.opts.baseDir, this.epoch)
    return this.boot(true)
  }

  /** Project the M7.1 service health over the last node snapshot + a given phase. */
  health(phase: ServicePhase): Readonly<ServiceHealth> {
    if (this.lastHealth === undefined) throw new Error('no health snapshot captured')
    return projectServiceHealth({ node: this.lastHealth, phase })
  }

  /** The lifecycle registry rebuilt from node-owned records (reboot survival, M7.1). */
  foldedRegistry(): Readonly<ServiceLifecycleRegistry> {
    return foldServiceLifecycle(this.lifecycle.records as unknown[])
  }

  /** Rebuild the manager from its own records — proves `fromRecords` round-trips. */
  rebuiltRegistry(): Readonly<ServiceLifecycleRegistry> {
    return ServiceLifecycle.fromRecords(this.opts.nodeId, this.lifecycle.records as unknown[]).registry
  }

  /** A retain/prune decision over the log segments ACCRUED during the standing run. */
  retentionPlan(policy: RetentionPolicy, now: string): Readonly<RetentionPlan> {
    return planRetention(this.segments, policy, now)
  }

  async dispose(): Promise<void> {
    const child = this.child
    if (child && child.exitCode === null) {
      child.kill('SIGKILL')
      await this.awaitExit(child)
    }
    this.child = undefined
    this.lines = undefined
  }
}

/** Probe openssl/material availability once (the M8 skip precedent). */
export function probeMaterial(baseDir: string): string | undefined {
  try {
    const dir = mkdtempSync(join(baseDir, 'probe-'))
    generateThrowawayMaterial(dir)
    return undefined
  } catch (error) {
    return error instanceof Error ? error.message : 'material unavailable'
  }
}
