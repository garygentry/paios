import type { ConnectionState, SubscriptionState } from '@paios/connection-manager'
import type { NodeRegistryRecord } from '@paios/node-registry'
import type { ActivitySummary, NotificationsProjection, OpenApprovalsProjection } from '@paios/projection-store'
import type { RoutingViews } from '@paios/routing'
import type { SessionDirectoryEntry } from '@paios/session-directory'
import type { CodingContextView, WorkspaceCatalogView } from './coding.js'

/**
 * Structural read seams the UI runtime projects over. The M3 read-model classes
 * satisfy these directly (mirroring routing's `NodeRouteView`/`SessionRouteView`
 * seam), so the runtime stores nothing and mutates nothing — it is a projection
 * consumer, not a second source of truth (rule 8).
 */

export interface NodeDirectoryView {
  getNode(nodeId: string): NodeRegistryRecord | undefined
  list(): readonly NodeRegistryRecord[]
}

export interface SessionDirectoryView {
  getSession(sessionId: string): SessionDirectoryEntry | undefined
  list(): readonly SessionDirectoryEntry[]
}

/**
 * Per-node connection state and per-session subscription cursor, as owned by
 * `@paios/connection-manager`. Absent entries mean "not connected / not
 * subscribed" — the runtime never invents connectivity.
 */
export interface ConnectionView {
  getConnection(nodeId: string): ConnectionState | undefined
  getSubscription(nodeId: string, sessionId: string): SubscriptionState | undefined
}

/**
 * A session's rebuildable activity projections, as owned by
 * `@paios/projection-store`: the count-only activity summary, the bounded
 * per-approval open-approvals projection, and the redacted notifications tray.
 * Absent entries mean "not projected".
 */
export interface ActivityView {
  getSummary(sessionId: string): ActivitySummary | undefined
  getOpenApprovals(sessionId: string): OpenApprovalsProjection | undefined
  getNotifications(sessionId: string): NotificationsProjection | undefined
}

/**
 * The full read surface the runtime binds. `routing` reuses the same node +
 * session seams the M3 registry and directory already satisfy, so command
 * planning delegates to `resolveRoute` without redefining routing.
 */
export interface UiRuntimeViews {
  readonly nodes: NodeDirectoryView
  readonly sessions: SessionDirectoryView
  readonly connections: ConnectionView
  readonly activity: ActivityView
  readonly routing: RoutingViews
  /**
   * The node-owned coding workspace catalog (M5.1). Optional: absent ⇒ no
   * repository is advertised, so selection lists none — the runtime never
   * invents a repo.
   */
  readonly workspaces?: WorkspaceCatalogView
  /**
   * A session's node-owned coding state — working set, diff, test status (M5.1).
   * Optional: absent ⇒ the panels are not projected, never invented.
   */
  readonly coding?: CodingContextView
}
