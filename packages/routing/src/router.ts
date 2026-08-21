import {
  resolveRoute,
  type RoutingDecision,
  type RoutingOptions,
  type RoutingViews,
} from './route.js'

/**
 * A thin binder over the M3.1 registry and M3.2 directory read views. It is not
 * an authority: it holds only the two read views, stores nothing, and mutates
 * nothing — every call delegates to the pure `resolveRoute`. Discarding the
 * `Router`, a caller resolves the identical destination directly from the
 * directory + registry, and the owning node still owns execution.
 */
export class Router {
  constructor(private readonly views: RoutingViews) {}

  /** Resolve a routing intent to its authoritative node, fail-closed. */
  resolve(intent: unknown, options: RoutingOptions): RoutingDecision {
    return resolveRoute(this.views, intent, options)
  }
}
