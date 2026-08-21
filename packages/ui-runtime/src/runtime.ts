import type { ActivitySummary, NotificationsProjection, OpenApprovalsProjection } from '@paios/projection-store'
import type { CallerContext } from './caller.js'
import { planCommand, type CommandOptions, type CommandPlan } from './command.js'
import {
  projectSessionActivity,
  projectSessionApprovals,
  projectSessionNotifications,
  projectSubscription,
  projectUiSnapshot,
  type UiSnapshot,
  type UiSnapshotOptions,
} from './snapshot.js'
import type { SubscriptionState } from '@paios/connection-manager'
import type { UiRuntimeViews } from './views.js'

/**
 * The framework-free renderer seam. A bare observable source of a value: the
 * reused `dsh-client-web-react` binds React hooks to sources of exactly this
 * shape (`getSnapshot`/`subscribe`), so hook binding stays a renderer concern and
 * this package holds no React, DOM, timer, or socket. The runtime satisfies the
 * shape; a live subscription engine is a later transport concern.
 */
export interface SnapshotSource<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}

/**
 * The shared UI services standard kit: a thin, stateless projection consumer that
 * binds the M3 read models plus a caller context and exposes the five M4.2
 * surfaces — caller (auth), node/session navigation and connection state (one
 * `snapshot`), event projection (`sessionActivity`), and command planning. It
 * holds only the read views; it stores nothing and mutates nothing, so its loss
 * changes only UI convenience — the same results are re-derivable directly from
 * the read models plus the caller (rule 8, node autonomy).
 */
export class UiRuntime {
  constructor(
    private readonly views: UiRuntimeViews,
    private readonly caller: CallerContext | null,
  ) {}

  /** The current caller context, or null when unauthenticated. */
  callerContext(): CallerContext | null {
    return this.caller
  }

  /** Navigation + connection-state snapshot. Throws `invalid-query` on a malformed clock. */
  snapshot(options: UiSnapshotOptions): UiSnapshot {
    if (this.caller === null) {
      throw new Error('UiRuntime.snapshot requires a caller context')
    }
    return projectUiSnapshot(this.views, this.caller, options)
  }

  /** One session's redaction-safe activity summary, straight from the projection store. */
  sessionActivity(sessionId: string): ActivitySummary | undefined {
    return projectSessionActivity(this.views, sessionId)
  }

  /** One session's open-approvals projection (per-approval detail), for the approval surface. */
  sessionApprovals(sessionId: string): OpenApprovalsProjection | undefined {
    return projectSessionApprovals(this.views, sessionId)
  }

  /** One session's redacted notifications projection, for the notification feed adapter. */
  sessionNotifications(sessionId: string): NotificationsProjection | undefined {
    return projectSessionNotifications(this.views, sessionId)
  }

  /** One session's resume cursor on a node — for reconnect, never a liveness claim. */
  sessionSubscription(nodeId: string, sessionId: string): SubscriptionState | undefined {
    return projectSubscription(this.views, nodeId, sessionId)
  }

  /** Plan a session command's destination. Fail-closed; never executes. */
  planCommand(command: unknown, options: CommandOptions): CommandPlan {
    return planCommand(this.views, this.caller, command, options)
  }
}
