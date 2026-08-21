import {
  connectionFreshnessOf,
  type ConnectionFreshness,
  type ConnectionPhase,
  type SubscriptionState,
} from '@paios/connection-manager'
import { reachabilityOf, type NodeEndpoint, type NodeReachability } from '@paios/node-registry'
import type { ActivitySummary, NotificationsProjection, OpenApprovalsProjection } from '@paios/projection-store'
import { routabilityOf, type SessionRoutability } from '@paios/session-directory'
import { UI_RUNTIME_VERSION, UiRuntimeError, type CallerContext } from './caller.js'
import type { UiRuntimeViews } from './views.js'

export interface UiSnapshotOptions {
  /** RFC3339 UTC instant used for registry/directory freshness. */
  readonly now: string
  /** Staleness horizon on cached observations. Never a liveness claim. */
  readonly maxAgeMs: number
}

/** One node as the navigation surface sees it. Endpoints appear only when reachable. */
export interface NodeNavEntry {
  readonly nodeId: string
  readonly label: string
  readonly lifecycle: 'alive' | 'stopping'
  readonly reachability: NodeReachability
  readonly endpoints?: readonly NodeEndpoint[]
}

/** One session as the navigation surface sees it. IDs + lifecycle only — no transcript. */
export interface SessionNavEntry {
  readonly sessionId: string
  readonly nodeId: string
  readonly workspaceId?: string
  readonly kind: 'coding' | 'knowledge' | 'operations' | 'general'
  readonly lifecycle: 'open' | 'archived'
  readonly activation: 'cold' | 'live'
  readonly activity?: 'idle' | 'running'
  readonly lastActivityAt: string
  readonly lastEventSeq: number | null
  readonly routable: SessionRoutability
}

/** Per-node connection state; freshness reuses M3's classifier and is never a liveness claim. */
export interface ConnectionStatus {
  readonly nodeId: string
  readonly phase: ConnectionPhase
  readonly attempt: number
  readonly freshness: ConnectionFreshness
  readonly subscriptions: number
  readonly nextAttemptAtMs?: number
  readonly lastContactAtMs?: number
}

/** The composed standard-kit snapshot: caller + navigation + connection state. */
export interface UiSnapshot {
  readonly uiRuntimeVersion: 1
  readonly caller: CallerContext
  readonly nodes: readonly NodeNavEntry[]
  readonly sessions: readonly SessionNavEntry[]
  readonly connections: readonly ConnectionStatus[]
}

function requireQuery(options: UiSnapshotOptions): number {
  const nowMs = Date.parse(options.now)
  if (!Number.isSafeInteger(nowMs) || nowMs < 0
    || !Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new UiRuntimeError('invalid-query')
  }
  return nowMs
}

/** Project one node's navigation entry, reusing the registry's own reachability classifier. */
export function projectNodeNav(
  views: UiRuntimeViews,
  nodeId: string,
  options: UiSnapshotOptions,
): NodeNavEntry | undefined {
  const record = views.nodes.getNode(nodeId)
  if (record === undefined) return undefined
  const reachability = reachabilityOf(record, options)
  const entry: NodeNavEntry = {
    nodeId: record.nodeId,
    label: record.label,
    lifecycle: record.lifecycle,
    reachability,
    ...(reachability === 'reachable' ? { endpoints: record.endpoints } : {}),
  }
  return Object.freeze(entry)
}

/** Project one session's navigation entry, reusing the directory's own routability classifier. */
export function projectSessionNav(
  views: UiRuntimeViews,
  sessionId: string,
  options: UiSnapshotOptions,
): SessionNavEntry | undefined {
  const entry = views.sessions.getSession(sessionId)
  if (entry === undefined) return undefined
  const nav: SessionNavEntry = {
    sessionId: entry.sessionId,
    nodeId: entry.nodeId,
    ...(entry.workspaceId !== undefined ? { workspaceId: entry.workspaceId } : {}),
    kind: entry.kind,
    lifecycle: entry.lifecycle,
    activation: entry.activation,
    ...(entry.activity !== undefined ? { activity: entry.activity } : {}),
    lastActivityAt: entry.lastActivityAt,
    lastEventSeq: entry.lastEventSeq,
    routable: routabilityOf(entry, options),
  }
  return Object.freeze(nav)
}

/** Project one node's connection status, reusing M3's freshness classifier. Absent ⇒ undefined. */
export function projectConnectionStatus(
  views: UiRuntimeViews,
  nodeId: string,
  options: UiSnapshotOptions,
): ConnectionStatus | undefined {
  const nowMs = requireQuery(options)
  const state = views.connections.getConnection(nodeId)
  if (state === undefined) return undefined
  const status: ConnectionStatus = {
    nodeId: state.nodeId,
    phase: state.phase,
    attempt: state.attempt,
    freshness: connectionFreshnessOf(state, { nowMs, maxAgeMs: options.maxAgeMs }),
    subscriptions: state.subscriptions,
    ...(state.nextAttemptAtMs !== undefined ? { nextAttemptAtMs: state.nextAttemptAtMs } : {}),
    ...(state.lastContactAtMs !== undefined ? { lastContactAtMs: state.lastContactAtMs } : {}),
  }
  return Object.freeze(status)
}

/**
 * Compose the full standard-kit snapshot. Deterministic and order-independent:
 * nodes and sessions are sorted by id, connections follow node order. Every field
 * is an id, label, lifecycle marker, or count — no message text, event body, or
 * credential (rule 8). The runtime holds no authority; this is a pure read.
 */
export function projectUiSnapshot(
  views: UiRuntimeViews,
  caller: CallerContext,
  options: UiSnapshotOptions,
): UiSnapshot {
  requireQuery(options)
  const nodeRecords = [...views.nodes.list()].sort((a, b) => (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0))
  const nodes = nodeRecords.map(record => projectNodeNav(views, record.nodeId, options)!)
  const sessions = [...views.sessions.list()]
    .sort((a, b) => (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0))
    .map(entry => projectSessionNav(views, entry.sessionId, options)!)
  const connections = nodeRecords
    .map(record => projectConnectionStatus(views, record.nodeId, options))
    .filter((status): status is ConnectionStatus => status !== undefined)
  return Object.freeze({
    uiRuntimeVersion: UI_RUNTIME_VERSION,
    caller,
    nodes: Object.freeze(nodes),
    sessions: Object.freeze(sessions),
    connections: Object.freeze(connections),
  })
}

/** The redaction-safe activity summary for one session, straight from the store's projection. */
export function projectSessionActivity(
  views: UiRuntimeViews,
  sessionId: string,
): ActivitySummary | undefined {
  return views.activity.getSummary(sessionId)
}

/**
 * The redaction-safe open-approvals projection for one session (per-approval
 * operation tier, requested-at, and expiry horizon), straight from the store's
 * projection. Absent ⇒ not projected. The surface plans a response; the node issues,
 * decides, and enforces the grant.
 */
export function projectSessionApprovals(
  views: UiRuntimeViews,
  sessionId: string,
): OpenApprovalsProjection | undefined {
  return views.activity.getOpenApprovals(sessionId)
}

/**
 * The redaction-safe notifications projection for one session (the most-recent
 * completion/approval/failure signals, keyed by source `seq`), straight from the
 * store's projection. Absent ⇒ not projected. A read only — the feed adapter presents
 * these out of band; the node owns and re-authorizes any action.
 */
export function projectSessionNotifications(
  views: UiRuntimeViews,
  sessionId: string,
): NotificationsProjection | undefined {
  return views.activity.getNotifications(sessionId)
}

/**
 * The resume cursor for a session on a node — `lastAppliedSeq`/`caughtUp` from the
 * M3 connection manager. A mobile client reads this to reconnect from its last
 * applied event with no gap or duplicate (M2.4); it is a cursor, never a liveness
 * claim. Absent ⇒ not subscribed.
 */
export function projectSubscription(
  views: UiRuntimeViews,
  nodeId: string,
  sessionId: string,
): SubscriptionState | undefined {
  return views.connections.getSubscription(nodeId, sessionId)
}
