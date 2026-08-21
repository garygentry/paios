import {
  CONNECTION_MANAGER_LIMITS,
  ConnectionManagerError,
  DEFAULT_BACKOFF_POLICY,
  appliedBatchSchema,
  computeBackoffDelay,
  freezeState,
  normalizeBackoffPolicy,
  type Clock,
  type ConnectRequest,
  type ConnectionBackoffPolicy,
  type ConnectionPhase,
  type ConnectionState,
  type ConnectionTransport,
  type NodeResolver,
  type ResumeRequest,
  type SubscriptionState,
} from './record.js'

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/

export interface ConnectionManagerOptions {
  readonly clock: Clock
  readonly transport: ConnectionTransport
  readonly nodes?: NodeResolver
  readonly policy?: ConnectionBackoffPolicy
}

export interface ApplyOutcome {
  readonly nodeId: string
  readonly sessionId: string
  readonly status: 'applied' | 'duplicate'
  readonly lastAppliedSeq: number | null
}

interface MutableConnection {
  nodeId: string
  phase: ConnectionPhase
  attempt: number
  nextAttemptAtMs?: number
  lastContactAtMs?: number
}

interface MutableSubscription {
  nodeId: string
  sessionId: string
  lastAppliedSeq: number | null
  caughtUp: boolean
}

function requireId(value: string): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new ConnectionManagerError('invalid-source')
  return value
}

function requireCursor(value: number | null | undefined): number | null {
  if (value === undefined || value === null) return null
  if (!Number.isSafeInteger(value) || value < 0) throw new ConnectionManagerError('invalid-source')
  return value
}

function cursorValue(cursor: number | null): number {
  return cursor === null ? -1 : cursor
}

/**
 * Bounded, transient owner of reconnect/backoff and resume-from-revision
 * subscription state over already-authenticated node connections. It is a cache,
 * not an authority: it holds only node/session IDs, a resume cursor, and
 * injected-clock timestamps; its loss (or a gateway restart) degrades reconnect
 * convenience only. A node keeps running and a session stays directly resumable
 * from its own descriptor without this manager (AGENTS.md rules 3, 4). No socket,
 * timer, credential, or event payload lives here.
 */
export class ConnectionManager {
  private readonly clock: Clock
  private readonly transport: ConnectionTransport
  private readonly nodes?: NodeResolver
  private readonly policy: ConnectionBackoffPolicy
  private readonly connections = new Map<string, MutableConnection>()
  // Sessions are globally unique and owned by exactly one node (session-model),
  // so subscriptions key on `sessionId` and pin the owning node fail-closed.
  private readonly subscriptions = new Map<string, MutableSubscription>()

  constructor(options: ConnectionManagerOptions) {
    if (!options || typeof options.clock?.now !== 'function' || typeof options.transport?.open !== 'function') {
      throw new ConnectionManagerError('invalid-source')
    }
    this.clock = options.clock
    this.transport = options.transport
    this.nodes = options.nodes
    this.policy = normalizeBackoffPolicy(options.policy ?? DEFAULT_BACKOFF_POLICY)
  }

  get connectionCount(): number {
    return this.connections.size
  }

  get subscriptionCount(): number {
    return this.subscriptions.size
  }

  /**
   * Register the desire to hold a connection to a registered node and fire the
   * first attempt through the transport seam. Idempotent for an existing node.
   */
  openConnection(nodeId: string): ConnectionState {
    const id = requireId(nodeId)
    const existing = this.connections.get(id)
    if (existing) return this.projectConnection(existing)
    if (this.nodes && !this.nodes.has(id)) throw new ConnectionManagerError('unknown-node')
    if (this.connections.size >= CONNECTION_MANAGER_LIMITS.connections) {
      throw new ConnectionManagerError('capacity-exceeded')
    }
    const connection: MutableConnection = { nodeId: id, phase: 'connecting', attempt: 0 }
    this.connections.set(id, connection)
    this.transport.open({ nodeId: id, resume: this.resumeRequests(id) })
    return this.projectConnection(connection)
  }

  /**
   * Add a bounded subscription to a session on a connected-to node, optionally
   * seeded with a caller-owned last-applied cursor (used to re-seed a rebuilt
   * manager after gateway restart). Idempotent for an existing session.
   */
  subscribe(nodeId: string, sessionId: string, afterSeq?: number | null): SubscriptionState {
    const node = requireId(nodeId)
    const session = requireId(sessionId)
    const seed = requireCursor(afterSeq)
    if (!this.connections.has(node)) throw new ConnectionManagerError('unknown-node')
    const existing = this.subscriptions.get(session)
    if (existing) {
      if (existing.nodeId !== node) throw new ConnectionManagerError('wrong-stream')
      return this.projectSubscription(existing)
    }
    if (this.subscriptions.size >= CONNECTION_MANAGER_LIMITS.subscriptions) {
      throw new ConnectionManagerError('capacity-exceeded')
    }
    if (this.subscriptionsForNode(node) >= CONNECTION_MANAGER_LIMITS.subscriptionsPerConnection) {
      throw new ConnectionManagerError('capacity-exceeded')
    }
    const subscription: MutableSubscription = {
      nodeId: node,
      sessionId: session,
      lastAppliedSeq: seed,
      caughtUp: false,
    }
    this.subscriptions.set(session, subscription)
    return this.projectSubscription(subscription)
  }

  unsubscribe(sessionId: string): boolean {
    return this.subscriptions.delete(requireId(sessionId))
  }

  /**
   * Record that the transport established (or re-established) a connection. Resets
   * backoff, marks the connection fresh, and returns the resume requests the
   * driver feeds into M2.4 — each carrying its subscription's retained
   * last-applied sequence, so reconnect resumes with no gaps or duplicates.
   */
  recordConnected(nodeId: string): readonly ResumeRequest[] {
    const connection = this.requireConnection(nodeId)
    connection.phase = 'connected'
    connection.attempt = 0
    connection.nextAttemptAtMs = undefined
    connection.lastContactAtMs = this.readClock()
    for (const subscription of this.subscriptions.values()) {
      if (subscription.nodeId === connection.nodeId) subscription.caughtUp = false
    }
    return this.resumeRequests(connection.nodeId)
  }

  /**
   * Advance a subscription cursor from an M2.4 batch envelope. Cursor moves
   * forward only and only across contiguous ranges: a batch that starts beyond
   * the cursor is a `gap` (refused, cursor held — the driver resubscribes from
   * the cursor); an already-applied range is discarded idempotently. No event
   * content is read or stored.
   */
  applyBatch(input: unknown): ApplyOutcome {
    const parsed = appliedBatchSchema.safeParse(input)
    if (!parsed.success) throw new ConnectionManagerError('invalid-source')
    const batch = parsed.data
    const subscription = this.subscriptions.get(batch.sessionId)
    if (!subscription) throw new ConnectionManagerError('unknown-subscription')
    if (subscription.nodeId !== batch.nodeId) throw new ConnectionManagerError('wrong-stream')
    const connection = this.connections.get(subscription.nodeId)
    if (connection) connection.lastContactAtMs = this.readClock()

    const cursor = cursorValue(subscription.lastAppliedSeq)
    const after = cursorValue(batch.afterSeq)
    if (after > cursor) throw new ConnectionManagerError('gap')
    const caughtUp = batch.caughtUp === true
    if (batch.throughSeq === null || batch.throughSeq <= cursor) {
      if (caughtUp) subscription.caughtUp = true
      return {
        nodeId: subscription.nodeId,
        sessionId: subscription.sessionId,
        status: 'duplicate',
        lastAppliedSeq: subscription.lastAppliedSeq,
      }
    }
    subscription.lastAppliedSeq = batch.throughSeq
    subscription.caughtUp = caughtUp
    return {
      nodeId: subscription.nodeId,
      sessionId: subscription.sessionId,
      status: 'applied',
      lastAppliedSeq: subscription.lastAppliedSeq,
    }
  }

  /**
   * Record a transport drop. Retains every subscription cursor (so reconnect
   * resumes from the last applied revision) and schedules a bounded backoff
   * attempt from the injected clock, or transitions to a terminal-transient
   * `exhausted` state once attempts are spent or the drop is non-retryable. It
   * never touches node or session lifecycle.
   */
  recordDisconnected(nodeId: string, retryable = true): ConnectionState {
    const connection = this.requireConnection(nodeId)
    for (const subscription of this.subscriptions.values()) {
      if (subscription.nodeId === connection.nodeId) subscription.caughtUp = false
    }
    const nextAttempt = connection.attempt + 1
    if (!retryable || nextAttempt > this.policy.maxAttempts) {
      connection.phase = 'exhausted'
      connection.attempt = Math.min(nextAttempt, this.policy.maxAttempts)
      connection.nextAttemptAtMs = undefined
      return this.projectConnection(connection)
    }
    connection.attempt = nextAttempt
    connection.phase = 'backoff'
    connection.nextAttemptAtMs = this.readClock() + computeBackoffDelay(this.policy, nextAttempt)
    return this.projectConnection(connection)
  }

  /**
   * Fire every backoff attempt whose scheduled time has arrived per the injected
   * clock. State is settled before the transport seam is called (no re-entrancy).
   * Returns the connect requests issued, for observability.
   */
  tick(): readonly ConnectRequest[] {
    const now = this.readClock()
    const due: MutableConnection[] = [...this.connections.values()]
      .filter(connection => connection.phase === 'backoff'
        && connection.nextAttemptAtMs !== undefined
        && connection.nextAttemptAtMs <= now)
      .sort((left, right) => left.nodeId.localeCompare(right.nodeId))
    const requests: ConnectRequest[] = due.map(connection => {
      connection.phase = 'connecting'
      connection.nextAttemptAtMs = undefined
      return { nodeId: connection.nodeId, resume: this.resumeRequests(connection.nodeId) }
    })
    for (const request of requests) this.transport.open(request)
    return freezeState(requests.map(request => freezeState({ ...request })))
  }

  connectionOf(nodeId: string): ConnectionState | undefined {
    const connection = this.connections.get(nodeId)
    return connection ? this.projectConnection(connection) : undefined
  }

  subscriptionOf(sessionId: string): SubscriptionState | undefined {
    const subscription = this.subscriptions.get(sessionId)
    return subscription ? this.projectSubscription(subscription) : undefined
  }

  listConnections(): readonly ConnectionState[] {
    return freezeState(
      [...this.connections.values()]
        .sort((left, right) => left.nodeId.localeCompare(right.nodeId))
        .map(connection => this.projectConnection(connection)),
    )
  }

  listSubscriptions(): readonly SubscriptionState[] {
    return freezeState(
      [...this.subscriptions.values()]
        .sort((left, right) => left.sessionId.localeCompare(right.sessionId))
        .map(subscription => this.projectSubscription(subscription)),
    )
  }

  /** A frozen, redaction-safe view of all transient state. */
  snapshot(): Readonly<{
    version: 1
    connections: readonly ConnectionState[]
    subscriptions: readonly SubscriptionState[]
  }> {
    return freezeState({
      version: 1,
      connections: this.listConnections(),
      subscriptions: this.listSubscriptions(),
    })
  }

  private resumeRequests(nodeId: string): readonly ResumeRequest[] {
    return [...this.subscriptions.values()]
      .filter(subscription => subscription.nodeId === nodeId)
      .sort((left, right) => left.sessionId.localeCompare(right.sessionId))
      .map(subscription => ({
        nodeId: subscription.nodeId,
        sessionId: subscription.sessionId,
        afterSeq: subscription.lastAppliedSeq,
      }))
  }

  private subscriptionsForNode(nodeId: string): number {
    let count = 0
    for (const subscription of this.subscriptions.values()) {
      if (subscription.nodeId === nodeId) count += 1
    }
    return count
  }

  private requireConnection(nodeId: string): MutableConnection {
    const connection = this.connections.get(requireId(nodeId))
    if (!connection) throw new ConnectionManagerError('unknown-node')
    return connection
  }

  private readClock(): number {
    const now = this.clock.now()
    if (!Number.isSafeInteger(now) || now < 0) throw new ConnectionManagerError('invalid-query')
    return now
  }

  private projectConnection(connection: MutableConnection): ConnectionState {
    return freezeState({
      version: 1 as const,
      nodeId: connection.nodeId,
      phase: connection.phase,
      attempt: connection.attempt,
      ...(connection.nextAttemptAtMs === undefined ? {} : { nextAttemptAtMs: connection.nextAttemptAtMs }),
      ...(connection.lastContactAtMs === undefined ? {} : { lastContactAtMs: connection.lastContactAtMs }),
      subscriptions: this.subscriptionsForNode(connection.nodeId),
    })
  }

  private projectSubscription(subscription: MutableSubscription): SubscriptionState {
    return freezeState({
      version: 1 as const,
      nodeId: subscription.nodeId,
      sessionId: subscription.sessionId,
      lastAppliedSeq: subscription.lastAppliedSeq,
      caughtUp: subscription.caughtUp,
    })
  }
}
