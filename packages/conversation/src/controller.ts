import type { CallerContext, SnapshotSource, UiRuntimeViews } from '@paios/ui-runtime'
import type { Viewport } from './layout.js'
import { projectConversationView, type ConversationOptions, type ConversationView } from './view.js'

export interface ConversationControllerParams {
  readonly sessionId: string
  readonly viewport: Viewport
  /**
   * Injected clock. Called on every `getSnapshot` so freshness is evaluated at the
   * host's current instant — no `Date.now`, timer, or socket lives in this package
   * (the injected-clock discipline the M3 read models use).
   */
  readonly clock: () => ConversationOptions
}

/**
 * Binds a `UiRuntimeViews` + caller to a mutable viewport and selected session and
 * exposes the M4.2 `SnapshotSource<ConversationView>` — the exact
 * `getSnapshot`/`subscribe` shape the reused `dsh-client-web-react` renderer binds
 * React hooks to (ADR-0005). `subscribe` is a bare listener registry: no timer,
 * socket, or live engine here; the transport that drives re-projection is a later
 * task. The controller stores only its binding and mutates only viewport/selection,
 * so its loss changes only UI convenience — the same view is re-derivable from the
 * read models with `projectConversationView` (rule 8).
 */
export class ConversationController implements SnapshotSource<ConversationView> {
  private sessionId: string
  private viewport: Viewport
  private readonly clock: () => ConversationOptions
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly views: UiRuntimeViews,
    private readonly caller: CallerContext | null,
    params: ConversationControllerParams,
  ) {
    this.sessionId = params.sessionId
    this.viewport = params.viewport
    this.clock = params.clock
  }

  /** Project the current conversation view at the host's current instant. */
  getSnapshot(): ConversationView {
    return projectConversationView(this.views, this.caller, this.sessionId, this.viewport, this.clock())
  }

  /** Register a change listener; returns an unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Select a different session and notify. */
  select(sessionId: string): void {
    if (sessionId === this.sessionId) return
    this.sessionId = sessionId
    this.notify()
  }

  /** Update the viewport (a resize/rotation) and notify. */
  setViewport(viewport: Viewport): void {
    if (viewport.width === this.viewport.width) return
    this.viewport = viewport
    this.notify()
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}
