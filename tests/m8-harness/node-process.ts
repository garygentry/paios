// M8.1 real node process (see plans/m8.1-two-node-loopback-handshake.md).
//
// A single spawned process that stands up the @paios/node-* seams over an ACTUAL
// dsh runtime (a live Cordis Context with the real dsh session store + sqlite
// persistence) and, per its `role`, either listens for or dials one loopback
// TLS 1.3 peer and completes a mutually authenticated paios-node-protocol@1
// handshake using the shipped @paios/transport validators. It reports bounded
// JSON outcomes on stdout (never a key, cert byte, path, or address).
//
// It is deliberately NOT a product package: M8.1 runs the already-shipped
// contracts as real processes; it introduces no new @paios surface (rule 9).
import { readFileSync } from 'node:fs'
import {
  connect as tlsConnect,
  createServer as tlsCreateServer,
  type TLSSocket,
} from 'node:tls'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session'
import SqliteSessionPersistence from '@deepseek-ai/dsh-session-persistence-sqlite'
import { parseNodeIdentity } from '../../packages/identity/src/index.js'
import { NodeCore } from '../../packages/node-core/src/index.js'
import { PROTOCOL_VERSION } from '../../packages/protocol/src/index.js'
import {
  TransportError,
  TransportTrustState,
  decodeFrame,
  encodeFrame,
  parsePortableProtocolValue,
  peerCertificateFingerprint,
  validateHandshake,
  validateNodePeer,
  type StatusSignatureVerifier,
  type TransportIdentityContext,
} from '../../packages/transport/src/index.js'

// The peer's enrollment-issued credential claim, minus the leaf fingerprint,
// which the validator binds from the live TLS socket so a replayed or
// substituted credential cannot authenticate.
interface CredentialClaim {
  readonly certificate: {
    readonly transportVersion: 1
    readonly profile: string
    readonly principalId: string
    readonly keyGeneration: number
    readonly issuerKeyId: string
    readonly audience: string
    readonly notBefore: string
    readonly notAfter: string
  }
  readonly handshake: {
    readonly transportVersion: 1
    readonly destinationNodeId: string
    readonly peerServiceId: string
    readonly supportedProtocolVersions: readonly number[]
    readonly nonce: string
  }
}

interface Config {
  readonly role: 'listener' | 'dialer'
  readonly self: { readonly nodeId: string; readonly label: string }
  readonly tls: { readonly keyPath: string; readonly certPath: string; readonly caPath: string }
  readonly now: string
  readonly connectionId: string
  readonly handshakeTimeoutMs: number
  // What this process presents about itself when it is the validated peer.
  readonly claim: CredentialClaim
  // Enrollment records this process holds to validate the OTHER node, keyed by
  // node id; each carries the peer's enrolled leaf fingerprint.
  readonly peerIdentities: Record<string, unknown>
  readonly trust: {
    readonly signerKeyId: string
    readonly signature: string
    readonly bundle: unknown
    readonly status: unknown
  }
  readonly dialer?: { readonly host: string; readonly port: number; readonly label: string }
}

function emit(value: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

function buildTrust(cfg: Config): TransportTrustState {
  const verifier: StatusSignatureVerifier = {
    verify: (keyId, _value, signature) =>
      keyId === cfg.trust.signerKeyId && signature === cfg.trust.signature,
  }
  const trust = new TransportTrustState(verifier)
  trust.acceptTrustBundle(cfg.trust.bundle)
  trust.acceptRevocationStatus(cfg.trust.status, cfg.now)
  return trust
}

// Bind the peer's transmitted credential to the live TLS leaf fingerprint and
// validate it with the shipped node-peer + handshake contracts.
function authenticatePeer(
  socket: TLSSocket,
  claim: CredentialClaim,
  cfg: Config,
  trust: TransportTrustState,
): TransportIdentityContext {
  const fingerprint = peerCertificateFingerprint(socket)
  const certificate = { ...claim.certificate, fingerprint }
  const enrolled = cfg.peerIdentities[claim.certificate.principalId]
  if (enrolled === undefined) throw new TransportError('identity-mismatch')
  const identity = parseNodeIdentity(enrolled)
  const context = validateNodePeer({
    certificate,
    identity,
    intendedNodeId: claim.certificate.principalId,
    connectionId: cfg.connectionId,
    now: cfg.now,
    trust,
  })
  // Binds the transport handshake to the authenticated identity + protocol@1.
  validateHandshake(claim.handshake, context)
  return context
}

function liveNodeValue(core: NodeCore): Record<string, unknown> {
  const metadata = core.metadata
  const health = core.health
  return {
    protocolVersion: PROTOCOL_VERSION,
    nodeId: metadata.nodeId,
    label: metadata.label,
    lifecycle: metadata.lifecycle,
    health: health.state,
    observedAt: health.observedAt,
    supportedProtocolVersions: [PROTOCOL_VERSION],
    capabilities: [],
    healthIssues: [],
  }
}

// Minimal length-prefixed frame channel over one authenticated TLS socket.
class FrameChannel {
  private buffer = Buffer.alloc(0)
  private readonly queue: unknown[] = []
  private waiter?: (value: unknown) => void
  private rejecter?: (error: Error) => void
  private closed?: Error

  constructor(private readonly socket: TLSSocket) {
    socket.on('data', chunk => this.absorb(chunk as Buffer))
    socket.on('error', () => this.fail(new TransportError('connection-closed')))
    socket.on('close', () => this.fail(new TransportError('connection-closed')))
  }

  private fail(error: Error): void {
    this.closed ??= error
    if (this.rejecter) {
      const reject = this.rejecter
      this.rejecter = undefined
      this.waiter = undefined
      reject(error)
    }
  }

  private absorb(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk])
    while (this.buffer.byteLength >= 4) {
      const length = this.buffer.readUInt32BE(0)
      if (this.buffer.byteLength < 4 + length) break
      const frame = this.buffer.subarray(0, 4 + length)
      this.buffer = this.buffer.subarray(4 + length)
      const value = decodeFrame(new Uint8Array(frame))
      if (this.waiter) {
        const resolve = this.waiter
        this.waiter = undefined
        this.rejecter = undefined
        resolve(value)
      } else {
        this.queue.push(value)
      }
    }
  }

  send(value: unknown): void {
    this.socket.write(encodeFrame(value))
  }

  receive(): Promise<unknown> {
    const pending = this.queue.shift()
    if (pending !== undefined) return Promise.resolve(pending)
    if (this.closed) return Promise.reject(this.closed)
    return new Promise((resolve, reject) => {
      this.waiter = resolve
      this.rejecter = reject
    })
  }
}

async function mountRuntime(cfg: Config): Promise<{ ctx: Context; core: NodeCore }> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(SqliteSessionPersistence, { path: ':memory:' })
  const core = new NodeCore(ctx, { nodeId: cfg.self.nodeId, label: cfg.self.label })
  emit({ event: 'runtime-ready', nodeId: core.metadata.nodeId, dshVersion: core.metadata.runtime.dshVersion })
  return { ctx, core }
}

function failureCode(error: unknown): string {
  return error instanceof TransportError ? error.code : 'invalid-value'
}

async function runListener(cfg: Config): Promise<void> {
  const { ctx, core } = await mountRuntime(cfg)
  const trust = buildTrust(cfg)
  const server = tlsCreateServer(
    {
      key: readFileSync(cfg.tls.keyPath),
      cert: readFileSync(cfg.tls.certPath),
      ca: readFileSync(cfg.tls.caPath),
      minVersion: 'TLSv1.3',
      maxVersion: 'TLSv1.3',
      requestCert: true,
      rejectUnauthorized: true,
      handshakeTimeout: cfg.handshakeTimeoutMs,
    },
    socket => {
      void handleConnection(socket)
    },
  )
  // A leaf not signed by the trust CA is refused at the TLS layer, before any
  // application frame — the real-I/O analogue of a forged/untrusted peer.
  server.on('tlsClientError', () => emit({ event: 'auth-result', ok: false, code: 'unauthenticated' }))

  async function handleConnection(socket: TLSSocket): Promise<void> {
    socket.setTimeout(cfg.handshakeTimeoutMs, () => socket.destroy())
    const channel = new FrameChannel(socket)
    try {
      if (!socket.authorized) throw new TransportError('unauthenticated')
      const hello = (await channel.receive()) as { claim: CredentialClaim; label: string }
      const context = authenticatePeer(socket, hello.claim, cfg, trust)
      socket.setTimeout(0)
      channel.send({ kind: 'welcome', claim: cfg.claim, node: liveNodeValue(core) })
      emit({
        event: 'auth-result',
        label: hello.label,
        ok: true,
        peerId: context.peerId,
        protocolVersion: PROTOCOL_VERSION,
      })
    } catch (error) {
      emit({ event: 'auth-result', ok: false, code: failureCode(error) })
      socket.destroy()
    }
  }

  const bound = await new Promise<boolean>(resolve => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      // A socket-restricted sandbox (e.g. the managed filesystem sandbox) denies
      // loopback `listen`; report it so the orchestrator skips rather than fails.
      emit({ event: error.code === 'EPERM' || error.code === 'EACCES' ? 'listen-denied' : 'fatal', code: error.code ?? 'unknown' })
      resolve(false)
    })
    server.listen(0, '127.0.0.1', () => resolve(true))
  })
  if (!bound) { await ctx.fiber.dispose(); return }
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('listener unavailable')
  emit({ event: 'listening', port: address.port })

  await new Promise<void>(resolve => {
    process.once('SIGTERM', () => {
      server.close(() => {
        void ctx.fiber.dispose().finally(() => resolve())
      })
    })
  })
}

async function runDialer(cfg: Config): Promise<void> {
  const { ctx } = await mountRuntime(cfg)
  const trust = buildTrust(cfg)
  const target = cfg.dialer
  if (!target) throw new Error('dialer target missing')
  try {
    const socket = await new Promise<TLSSocket>((resolve, reject) => {
      const candidate = tlsConnect(
        {
          host: target.host,
          port: target.port,
          key: readFileSync(cfg.tls.keyPath),
          cert: readFileSync(cfg.tls.certPath),
          ca: readFileSync(cfg.tls.caPath),
          minVersion: 'TLSv1.3',
          maxVersion: 'TLSv1.3',
          checkServerIdentity: () => undefined,
        },
        () => resolve(candidate),
      )
      candidate.setTimeout(cfg.handshakeTimeoutMs, () => candidate.destroy(new Error('timeout')))
      candidate.once('error', reject)
    })
    const channel = new FrameChannel(socket)
    channel.send({ kind: 'hello', claim: cfg.claim, label: target.label })
    const welcome = (await channel.receive()) as { claim: CredentialClaim; node: unknown }
    const context = authenticatePeer(socket, welcome.claim, cfg, trust)
    const nodeValue = parsePortableProtocolValue('node', welcome.node) as { nodeId: string }
    socket.end()
    emit({
      event: 'dial-result',
      ok: true,
      peerId: context.peerId,
      protocolVersion: PROTOCOL_VERSION,
      nodeValue: { nodeId: nodeValue.nodeId },
    })
  } catch (error) {
    emit({ event: 'dial-result', ok: false, code: failureCode(error) })
  } finally {
    await ctx.fiber.dispose()
  }
}

async function main(): Promise<void> {
  const cfg = JSON.parse(process.argv[2] ?? '{}') as Config
  if (cfg.role === 'listener') await runListener(cfg)
  else await runDialer(cfg)
}

void main().catch(error => {
  emit({ event: 'fatal', message: error instanceof Error ? error.message : 'unknown' })
  process.exit(1)
})
