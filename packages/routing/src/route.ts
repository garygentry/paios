import {
  reachabilityOf,
  type NodeEndpoint,
  type NodeRegistryRecord,
} from '@paios/node-registry'
import {
  routabilityOf,
  type SessionDirectoryEntry,
} from '@paios/session-directory'
import { z } from 'zod'

export const ROUTING_VERSION = 1 as const

export const ROUTING_LIMITS = Object.freeze({
  idCharacters: 128,
})

// A bounded opaque lookup key: a session, workspace, or node ID. It carries no
// scheme, path, or credential-shaped separator — a lookup key only, never an
// address or secret.
const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type RoutingFailureCode = 'invalid-intent' | 'invalid-query'

export class RoutingError extends Error {
  override readonly name = 'RoutingError'

  constructor(readonly code: RoutingFailureCode) {
    super(code)
  }
}

const idSchema = z.string().min(1).max(ROUTING_LIMITS.idCharacters).regex(ID)

export const routingIntentSchema = z.discriminatedUnion('target', [
  z.strictObject({
    routingVersion: z.literal(ROUTING_VERSION),
    target: z.literal('session'),
    sessionId: idSchema,
  }),
  z.strictObject({
    routingVersion: z.literal(ROUTING_VERSION),
    target: z.literal('workspace'),
    workspaceId: idSchema,
    node: idSchema.optional(),
  }),
])

export type RoutingIntent = z.output<typeof routingIntentSchema>

/**
 * Parse and freeze a routing intent. Fail-closed: anything that is not a bounded,
 * ID-only session or workspace intent is `invalid-intent`. The intent carries only
 * lookup IDs — no node-owned detail can enter it.
 */
export function parseRoutingIntent(input: unknown): RoutingIntent {
  const result = routingIntentSchema.safeParse(input)
  if (!result.success) throw new RoutingError('invalid-intent')
  return deepFreeze(result.data)
}

export type RoutingOutcome =
  | 'routable'
  | 'unknown-session'
  | 'unknown-workspace'
  | 'ambiguous'
  | 'archived'
  | 'stale'
  | 'unregistered-node'
  | 'unreachable'

export interface RoutingDecision {
  readonly routingVersion: 1
  readonly outcome: RoutingOutcome
  /** Normalized echo of the resolved intent (IDs only). */
  readonly intent: RoutingIntent
  /** The resolved owning node, present for `routable`, `unregistered-node`, and `unreachable`. */
  readonly nodeId?: string
  /** The destination node's endpoints — present IFF `outcome === 'routable'`. */
  readonly endpoints?: readonly NodeEndpoint[]
}

export interface RoutableDecision extends RoutingDecision {
  readonly outcome: 'routable'
  readonly nodeId: string
  readonly endpoints: readonly NodeEndpoint[]
}

/** Narrow to a routable decision that carries a destination node and its endpoints. */
export function isRoutable(decision: RoutingDecision): decision is RoutableDecision {
  return decision.outcome === 'routable'
}

/**
 * Minimal structural read view of the M3.1 node registry: enough to resolve a
 * destination node without importing or copying the registry class.
 * `@paios/node-registry`'s `NodeRegistry` satisfies this shape directly.
 */
export interface NodeRouteView {
  getNode(nodeId: string): NodeRegistryRecord | undefined
}

/**
 * Minimal structural read view of the M3.2 session directory: enough to locate a
 * session's owning node and enumerate workspace membership without importing or
 * copying the directory class. `@paios/session-directory`'s `SessionDirectory`
 * satisfies this shape directly.
 */
export interface SessionRouteView {
  getSession(sessionId: string): SessionDirectoryEntry | undefined
  list(): readonly SessionDirectoryEntry[]
}

export interface RoutingViews {
  readonly nodes: NodeRouteView
  readonly sessions: SessionRouteView
}

export interface RoutingOptions {
  readonly now: string
  readonly maxAgeMs: number
}

const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})

function decision(
  outcome: RoutingOutcome,
  intent: RoutingIntent,
  node?: { readonly nodeId: string; readonly endpoints?: readonly NodeEndpoint[] },
): RoutingDecision {
  return deepFreeze({
    routingVersion: ROUTING_VERSION,
    outcome,
    intent,
    ...(node === undefined ? {} : { nodeId: node.nodeId }),
    ...(node?.endpoints === undefined ? {} : { endpoints: node.endpoints.map(value => ({ ...value })) }),
  })
}

/**
 * Pure, deterministic resolution of a routing intent to its authoritative node.
 *
 * It **locates** work; it never runs it. The resolver reconciles the M3.2 session
 * directory (which owns "authoritative for routing only") with the M3.1 node
 * registry, reusing each owner's own fail-closed classifier — `routabilityOf` for
 * the session, `reachabilityOf` for the node — so routing redefines neither. Only
 * a `routable` outcome carries endpoints (default deny); every other location
 * result is returned as data, not thrown. It stores nothing, mutates nothing, and
 * adds no execution authority: the destination is exactly the registry record's
 * endpoints, derivable directly from the directory + registry without this call.
 */
export function resolveRoute(
  views: RoutingViews,
  input: unknown,
  options: RoutingOptions,
): RoutingDecision {
  const intent = parseRoutingIntent(input)
  if (!timestampSchema.safeParse(options.now).success) throw new RoutingError('invalid-query')
  if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new RoutingError('invalid-query')
  }

  if (intent.target === 'session') {
    const entry = views.sessions.getSession(intent.sessionId)
    if (!entry) return decision('unknown-session', intent)
    const routability = routabilityOf(entry, options)
    if (routability === 'archived') return decision('archived', intent, { nodeId: entry.nodeId })
    if (routability === 'stale') return decision('stale', intent, { nodeId: entry.nodeId })
    return resolveNode(views.nodes, intent, entry.nodeId, options)
  }

  // Workspace intent: the owning node is whatever node published a session in this
  // workspace (node-owned truth surfaced by the directory), lifecycle-independent.
  // Routing invents no workspace→node mapping; a shared workspaceId is ambiguous.
  const owners = new Set<string>()
  for (const entry of views.sessions.list()) {
    if (entry.workspaceId !== intent.workspaceId) continue
    if (intent.node !== undefined && entry.nodeId !== intent.node) continue
    owners.add(entry.nodeId)
  }
  if (owners.size === 0) return decision('unknown-workspace', intent)
  if (owners.size > 1) return decision('ambiguous', intent)
  const [nodeId] = owners
  return resolveNode(views.nodes, intent, nodeId!, options)
}

function resolveNode(
  nodes: NodeRouteView,
  intent: RoutingIntent,
  nodeId: string,
  options: RoutingOptions,
): RoutingDecision {
  const record = nodes.getNode(nodeId)
  if (!record) return decision('unregistered-node', intent, { nodeId })
  if (reachabilityOf(record, options) !== 'reachable') {
    return decision('unreachable', intent, { nodeId })
  }
  return decision('routable', intent, { nodeId, endpoints: record.endpoints })
}
