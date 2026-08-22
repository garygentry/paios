// M9.2 gateway relay — the standing ADR-0003 gateway/BFF, as a real two-sided relay
// (see plans/m9.2-gateway-relay-client-renderer.md).
//
// It is genuinely two-sided over real loopback sockets:
//   browser --authenticated web session (bearer)--> RELAY --mTLS gateway peer--> node
// The client-facing side is an authenticated web session: a real loopback TCP socket
// admitting a single-user bearer (the explicit seam ADR-0004/M9.3 replaces with OIDC
// users + revocable device sessions — loopback only, rule 6). The node-facing side
// reuses the shipped M9.1 `Gateway` mTLS peer (`validateGatewayPeer` +
// `validateHandshake` on the node), one upstream connection per client session (the
// node runtime persists across connections — rule 3).
//
// It is a PROTOCOL PEER AND RELAY, not an execution host or session authority
// (ADR-0003): it resolves session -> authoritative node via @paios/routing over a
// @paios/node-registry + @paios/session-directory it folds from node-owned snapshots,
// it forwards the node's M2.4 session-stream frames VERBATIM (peeking only the
// coverage envelope for the reconnect reconcile), and it stores neither canonical
// session logs nor node credentials. It holds only bounded, rebuildable connection
// state.
//
// Deliberately NOT a @paios/* package: like the M9.1 supervisor it composes shipped
// contracts as a deployment/process concern; it introduces no new @paios surface
// (rule 9). Everything crossing a boundary is bounded/redaction-safe.
import type { EventEmitter } from 'node:events'
import { createServer as netCreateServer, type Socket } from 'node:net'
import { NodeRegistry } from '../../packages/node-registry/src/index.js'
import { resolveRoute, type RoutingViews } from '../../packages/routing/src/index.js'
import { decodeSessionStreamFrame, type SessionEventBatch } from '../../packages/session-stream/src/index.js'
import { SessionDirectory } from '../../packages/session-directory/src/index.js'
import { decodeFrame, encodeFrame } from '../../packages/transport/src/index.js'
import { M92_ROUTING_OPTIONS, nodeSnapshot, sessionSnapshot } from './snapshots.js'
import { Gateway, type Material } from './supervisor.js'

// ---- A length-prefixed app-frame channel over one client-facing TCP socket
// (the M8/M9.1 FrameChannel shape; reused here for the browser <-> relay wire). ----
class FrameChannel {
  private buffer = Buffer.alloc(0)
  private readonly queue: unknown[] = []
  private waiter?: (value: unknown) => void
  private rejecter?: (error: Error) => void
  private closed?: Error

  constructor(private readonly socket: Socket) {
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

export interface RelayOptions {
  readonly nodeId: string
  readonly nodePort: number
  readonly material: Material
  readonly bearer: string
  readonly handshakeTimeoutMs: number
}

/**
 * The standing gateway relay. `start` opens the client-facing loopback listener; each
 * admitted client session gets one mTLS upstream to the node. The relay holds a
 * NodeRegistry + SessionDirectory folded from node-owned snapshots (rebuildable
 * projections, rule 8) and never a canonical log or node credential (ADR-0003).
 */
export class GatewayRelay {
  private server: ReturnType<typeof netCreateServer> | undefined
  private port: number | undefined
  private readonly nodes = new NodeRegistry()
  private readonly sessions = new SessionDirectory({ nodes: this.nodes })
  private readonly live = new Set<Socket>()

  private constructor(private readonly opts: RelayOptions) {
    this.nodes.ingest(nodeSnapshot(opts.nodeId))
  }

  static create(opts: RelayOptions): GatewayRelay { return new GatewayRelay(opts) }

  private get views(): RoutingViews { return { nodes: this.nodes, sessions: this.sessions } }

  get listenPort(): number { if (this.port === undefined) throw new Error('relay not listening'); return this.port }

  /** Fold a session-directory entry so routing can resolve it (create/known session). */
  private noteSession(sessionId: string, workspaceId: string, lastEventSeq: number): void {
    this.sessions.ingest(sessionSnapshot(this.opts.nodeId, sessionId, workspaceId, lastEventSeq))
  }

  /** Resolve a session to its authoritative node; fail-closed if not routable. */
  private routeOf(sessionId: string): string | undefined {
    const decision = resolveRoute(this.views, { routingVersion: 1, target: 'session', sessionId }, M92_ROUTING_OPTIONS)
    return decision.outcome === 'routable' ? decision.nodeId : undefined
  }

  /** Start the client-facing loopback listener. Resolves to the bound port, or
   * `{ denied: true }` when the loopback listen is denied (EPERM sandbox). */
  async start(): Promise<{ port: number } | { denied: true }> {
    const server = netCreateServer(socket => { void this.serveClient(socket) })
    this.server = server
    const bound = await new Promise<boolean>(resolve => {
      ;(server as unknown as EventEmitter).once('error', () => resolve(false))
      server.listen(0, '127.0.0.1', () => resolve(true))
    })
    if (!bound) return { denied: true }
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('relay listener unavailable')
    this.port = address.port
    return { port: this.port }
  }

  // One admitted client session: authenticate the bearer, open one mTLS upstream to
  // the node, and relay the ADR-0003 surfaces. The upstream is 1:1 with this client
  // connection and closed when it ends (the node runtime persists across it, rule 3).
  private async serveClient(socket: Socket): Promise<void> {
    this.live.add(socket)
    const channel = new FrameChannel(socket)
    let upstream: Gateway | undefined
    try {
      const hello = await channel.receive()
      // Authenticated web session (rule 6): a wrong/absent bearer is refused, fail-closed.
      if (hello.kind !== 'hello' || hello.bearer !== this.opts.bearer) {
        channel.send({ kind: 'auth-error', code: 'unauthenticated' })
        return
      }
      upstream = await Gateway.connect(this.opts.nodePort, this.opts.material, this.opts.nodeId, this.opts.handshakeTimeoutMs)
      const welcome = await upstream.hello()
      channel.send({ kind: 'welcome', node: welcome.node, nodeId: this.opts.nodeId })

      for (;;) {
        const request = await channel.receive()
        const kind = request.kind
        if (kind === 'create-session') {
          const sessionId = request.sessionId as string
          const workspaceId = request.workspaceId as string
          const reply = await upstream.request({ kind: 'create-session', sessionId, workspaceId })
          if (reply.kind === 'session') this.noteSession(sessionId, workspaceId, 0)
          channel.send(reply)
        } else if (kind === 'prompt') {
          // Session commands (ADR-0003 surface 4): stable requestId carried through; the
          // node owns idempotency. Forwarded verbatim to the authoritative node.
          const reply = await upstream.request({
            kind: 'prompt', sessionId: request.sessionId, text: request.text,
            ...(request.detach === true ? { detach: true } : {}),
          })
          // Advance the routing directory's coverage if the node reported a new end.
          if (reply.kind === 'turn-done' && typeof reply.lastSeq === 'number') {
            this.noteSession(request.sessionId as string, request.workspaceId as string ?? 'workspace', reply.lastSeq)
          }
          channel.send(reply)
        } else if (kind === 'subscribe') {
          await this.relaySubscribe(channel, upstream, request)
        } else if (kind === 'goodbye') {
          break
        } else {
          channel.send({ kind: 'error', code: 'invalid-value' })
        }
      }
    } catch {
      // A dropped client socket is expected (reconnect/suspension axes, rule 3); the
      // node keeps its durable state. Report nothing sensitive.
    } finally {
      if (upstream) upstream.close()
      this.live.delete(socket)
      if (!socket.destroyed) socket.destroy()
    }
  }

  // The ADR-0003 reconnect reconcile: the client supplies (sessionId, afterSeq); the
  // relay resolves the node, opens the node's durable replay at that cursor, and
  // forwards each M2.4 stream frame VERBATIM (b64) until the node reports caught-up.
  // It peeks only the coverage envelope (afterSeq/throughSeq/caughtUp) — never the
  // event content — to know when the durable gap is drained and to keep the forwarded
  // sequence contiguous (overlap removed by the node's own cursor chaining).
  private async relaySubscribe(channel: FrameChannel, upstream: Gateway, request: Record<string, unknown>): Promise<void> {
    const sessionId = request.sessionId as string
    const afterSeq = (request.afterSeq ?? null) as number | null
    const node = this.routeOf(sessionId)
    if (node === undefined) { channel.send({ kind: 'route-error', code: 'unknown-session' }); return }

    const opened = await upstream.request({ kind: 'stream-open', sessionId, afterSeq })
    if (opened.kind !== 'stream-opened') { channel.send({ kind: 'route-error', code: 'stream-refused' }); return }

    let cursor = afterSeq
    for (let guard = 0; guard < 400; guard += 1) {
      const reply = await upstream.request({ kind: 'stream-next' })
      if (reply.kind === 'stream-idle') continue
      if (reply.kind === 'stream-end') break
      if (reply.kind !== 'stream-frame') { channel.send({ kind: 'route-error', code: 'stream-refused' }); break }
      const b64 = reply.b64 as string
      const batch = decodeSessionStreamFrame(Buffer.from(b64, 'base64')) as SessionEventBatch
      // Overlap removal by sequence: refuse a batch that does not chain from the last
      // forwarded cursor (fail-closed — the node's cursor is contiguous, so this never
      // fires in practice; it guards a misbehaving upstream).
      if (batch.afterSeq !== cursor) { channel.send({ kind: 'route-error', code: 'gap' }); break }
      channel.send({ kind: 'batch', b64 })
      cursor = batch.throughSeq
      if (batch.caughtUp) { channel.send({ kind: 'caught-up', throughSeq: cursor }); break }
    }
    await upstream.request({ kind: 'stream-dispose' })
  }

  async dispose(): Promise<void> {
    for (const socket of this.live) if (!socket.destroyed) socket.destroy()
    this.live.clear()
    const server = this.server
    this.server = undefined
    if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  }
}
