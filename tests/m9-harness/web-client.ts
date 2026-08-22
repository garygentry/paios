// M9.2 web client — a real client renderer wired from the SHIPPED client-half
// packages, driving the real gateway relay over a real loopback socket
// (see plans/m9.2-gateway-relay-client-renderer.md).
//
// This is the M4.4 `Device` wiring made real: the same @paios/connection-manager
// (own cursor), @paios/projection-store (own fold), and @paios/conversation view-model
// — but instead of a fixture EVENTS array and a RecordingTransport that only records,
// the events arrive as the REAL node's M2.4 stream frames relayed over a real socket,
// and a real socket drop is the honest reconnect. Per ADR-0005 the shipped
// presentation is a framework-free SnapshotSource, so the "renderer" is the
// ConversationView this client projects (proven by behavior, not pixels — the
// M4.3/M4.8 precedent), now over real I/O.
//
// The transport seam (@paios/connection-manager `ConnectionTransport`) is satisfied by
// a recorder (the M4.4 precedent — the manager PRODUCES the resume ConnectRequests; the
// harness performs the real I/O and asserts the manager drove it with the right
// cursor). No key/cert/bearer/body/path/address is ever read into a projection.
import { connect as netConnect, type Socket } from 'node:net'
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../../packages/node-registry/src/index.js'
import { ProjectionStore } from '../../packages/projection-store/src/index.js'
import { SessionDirectory } from '../../packages/session-directory/src/index.js'
import { decodeSessionStreamFrame, type SessionEventBatch } from '../../packages/session-stream/src/index.js'
import { decodeFrame, encodeFrame } from '../../packages/transport/src/index.js'
import {
  parseCallerContext,
  type CallerContext,
  type ConnectionView,
  type UiRuntimeViews,
} from '../../packages/ui-runtime/src/index.js'
import {
  deriveHandoff,
  planConversationCommand,
  projectConversationView,
  type ConversationOptions,
  type ConversationView,
  type Viewport,
} from '../../packages/conversation/src/index.js'
import { M92_OBSERVED_AT, nodeSnapshot, sessionSnapshot } from './snapshots.js'

const CLOCK_MS = Date.parse(M92_OBSERVED_AT) - 5_000 // last contact 5s ago — fresh in the 60s horizon
const OPTIONS: ConversationOptions = { now: M92_OBSERVED_AT, maxAgeMs: 60_000 }

class FixedClock implements Clock {
  now(): number { return CLOCK_MS }
}

// The @paios/connection-manager transport seam. Records the resume ConnectRequests the
// manager produces (the M4.4 RecordingTransport) so a test can assert the manager drove
// a reconnect from the retained cursor; the real dial is performed by the harness.
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}

// A length-prefixed app-frame channel over one client<->relay TCP socket.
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

  request(value: unknown): Promise<Record<string, unknown>> {
    this.send(value)
    return this.receive()
  }
}

export interface WebClientOptions {
  readonly relayPort: number
  readonly nodeId: string
  readonly deviceId: string
  readonly viewport: Viewport
  readonly timeoutMs: number
  // M9.2 bearer mode — the single-user bearer web session.
  readonly bearer?: string
  // M9.3 OIDC mode — the client authenticates via the gateway's OIDC/PKCE flow; the
  // hello carries only the deviceId (no client-held secret) and prompts carry a requestId.
  readonly oidc?: boolean
}

/** One device client: its own connection manager (cursor), store (fold), registry, and
 * directory — the M4.4 independent projection consumer, now over the real relay. */
export class WebClient {
  readonly manager = new ConnectionManager({ clock: new FixedClock(), transport: new RecordingTransport() })
  readonly nodes = new NodeRegistry()
  readonly sessions: SessionDirectory
  readonly store: ProjectionStore
  readonly caller: CallerContext
  private channel: FrameChannel | undefined
  private socket: Socket | undefined
  private reqSeq = 0

  private constructor(private readonly opts: WebClientOptions) {
    this.nodes.ingest(nodeSnapshot(opts.nodeId))
    this.sessions = new SessionDirectory({ nodes: this.nodes })
    this.store = new ProjectionStore({ nodes: this.nodes })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId: opts.deviceId, requestId: 'req_0001' })
  }

  get transport(): RecordingTransport { return this.manager['transport'] as unknown as RecordingTransport }

  /** Open a real socket to the relay and complete the authenticated web session. */
  static async connect(opts: WebClientOptions): Promise<WebClient> {
    const client = new WebClient(opts)
    await client.dial()
    return client
  }

  private async dial(): Promise<void> {
    const socket = await new Promise<Socket>((resolve, reject) => {
      const candidate = netConnect({ host: '127.0.0.1', port: this.opts.relayPort }, () => resolve(candidate))
      candidate.setTimeout(this.opts.timeoutMs, () => candidate.destroy(new Error('timeout')))
      candidate.once('error', reject)
    })
    const channel = new FrameChannel(socket)
    channel.send(this.opts.oidc
      ? { kind: 'hello', deviceId: this.opts.deviceId }
      : { kind: 'hello', bearer: this.opts.bearer, caller: { userId: this.caller.userId, deviceId: this.caller.deviceId } })
    const welcome = await channel.receive()
    if (welcome.kind !== 'welcome') throw new Error(`relay refused: ${String(welcome.code ?? welcome.kind)}`)
    this.socket = socket
    this.channel = channel
  }

  private get live(): FrameChannel { if (!this.channel) throw new Error('web client not connected'); return this.channel }

  /** Create a durable session through the relay (relayed to the authoritative node). */
  async createSession(sessionId: string, workspaceId: string): Promise<Record<string, unknown>> {
    const reply = await this.live.request({ kind: 'create-session', sessionId, workspaceId })
    this.sessions.ingest(sessionSnapshot(this.opts.nodeId, sessionId, workspaceId, 0))
    return reply
  }

  /** Drive one bounded turn through the relay. `detach` lets the node complete the turn
   * after this client disconnects (the suspension axis — rule 3). A client-generated
   * requestId is carried for idempotency + OIDC assertion binding (ADR-0003/0004). */
  async prompt(sessionId: string, text: string, detach = false): Promise<Record<string, unknown>> {
    this.reqSeq += 1
    return this.live.request({ kind: 'prompt', sessionId, text, requestId: `req_${this.opts.deviceId}_${this.reqSeq}`, ...(detach ? { detach: true } : {}) })
  }

  /** First-time subscription bookkeeping (the M4.4 `open`): open the connection and the
   * subscription at the from-scratch cursor, and record the connect. */
  openSubscription(sessionId: string): void {
    this.manager.openConnection(this.opts.nodeId)
    this.manager.subscribe(this.opts.nodeId, sessionId, null)
    this.manager.recordConnected(this.opts.nodeId)
  }

  /**
   * Catch up the subscription to the node's durable end over the real relay: subscribe
   * from the retained cursor, apply each relayed M2.4 batch to BOTH the connection
   * cursor (no-gap/duplicate) and the activity projection. Returns the new cursor.
   */
  async catchUp(sessionId: string): Promise<number | null> {
    const afterSeq = this.manager.subscriptionOf(sessionId)?.lastAppliedSeq ?? null
    this.live.send({ kind: 'subscribe', sessionId, afterSeq })
    for (;;) {
      const frame = await this.live.receive()
      if (frame.kind === 'caught-up') return this.manager.subscriptionOf(sessionId)?.lastAppliedSeq ?? null
      if (frame.kind === 'route-error') throw new Error(`route-error:${String(frame.code)}`)
      if (frame.kind !== 'batch') throw new Error(`unexpected relay frame ${String(frame.kind)}`)
      const batch = decodeSessionStreamFrame(Buffer.from(frame.b64 as string, 'base64')) as SessionEventBatch
      // Advance the M2.4 cursor (envelope) and the fold (events) together — the whole
      // point (M4.4). applyBatch is fail-closed: a batch past the cursor throws `gap`.
      this.manager.applyBatch(batch)
      this.store.ingest({ storeVersion: 1, nodeId: batch.nodeId, sessionId: batch.sessionId, events: batch.events })
    }
  }

  /** Subscribe to a session the relay cannot route (the fail-closed negative path). */
  async subscribeExpectingRouteError(sessionId: string): Promise<string> {
    this.live.send({ kind: 'subscribe', sessionId, afterSeq: null })
    const frame = await this.live.receive()
    if (frame.kind === 'route-error') return String(frame.code)
    throw new Error(`expected route-error, got ${String(frame.kind)}`)
  }

  private views(): UiRuntimeViews {
    const connections: ConnectionView = {
      getConnection: nodeId => this.manager.connectionOf(nodeId),
      getSubscription: (nodeId, sessionId) => {
        const s = this.manager.subscriptionOf(sessionId)
        return s && s.nodeId === nodeId ? s : undefined
      },
    }
    return { nodes: this.nodes, sessions: this.sessions, connections, activity: this.store, routing: { nodes: this.nodes, sessions: this.sessions } }
  }

  /** Project the responsive conversation view (the renderer's SnapshotSource value). */
  view(sessionId: string, viewport: Viewport = this.opts.viewport): ConversationView {
    return projectConversationView(this.views(), this.caller, sessionId, viewport, OPTIONS)
  }

  plan(command: unknown) {
    return planConversationCommand(this.views(), this.caller, command, OPTIONS)
  }

  /** Derive the bounded device-handoff ticket from the current view (M4.4). */
  handoffTicket(sessionId: string) {
    return deriveHandoff(this.view(sessionId))
  }

  summary(sessionId: string) { return this.store.getSummary(sessionId) }

  /** A real socket drop (reconnect/suspension axes) — the connection is lost; the node
   * keeps its durable state (rule 3). The subscription cursor is retained. Guarded so a
   * client that never opened a subscription (a routing-refusal probe) is a no-op. */
  disconnect(): void {
    const connection = this.manager.connectionOf(this.opts.nodeId)
    if (connection && connection.phase === 'connected') this.manager.recordDisconnected(this.opts.nodeId)
    if (this.socket && !this.socket.destroyed) this.socket.destroy()
    this.socket = undefined
    this.channel = undefined
  }

  /** Re-establish a fresh socket + web session and record the reconnect. Returns the
   * resume requests the manager produces from the retained cursor (the transport
   * contract — a reconnect resumes from the last applied revision, not from scratch). */
  async reconnect(): Promise<readonly { nodeId: string; sessionId: string; afterSeq: number | null }[]> {
    await this.dial()
    return this.manager.recordConnected(this.opts.nodeId)
  }

  async close(): Promise<void> {
    if (this.channel && this.socket && !this.socket.destroyed) {
      try { this.live.send({ kind: 'goodbye' }) } catch { /* socket already gone */ }
    }
    this.disconnect()
  }
}
