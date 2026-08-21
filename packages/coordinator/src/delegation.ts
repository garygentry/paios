// Bounded cross-node delegation: discover a source, form one read-only request,
// collect a provenance-stamped result.
//
// The coordinator FORMS and COLLECTS; it never executes and never grants. It
// resolves a source from an M6.3 search hit (reusing M3.5 routing), forms one
// bounded, read-only (`observe`-tier) delegation request bound to that source, and
// validates a result the DESTINATION produced — the destination independently
// authorizes and runs it (M6.5). The coordinator keeps only a node-local task
// REFERENCE (rule 4); the canonical answer stays on the source node (rule 8).

import { PRIVILEGE_TIERS, type PrivilegeTier } from '@paios/capability'
import {
  isRoutable,
  resolveRoute,
  type RoutingDecision,
  type RoutingIntent,
  type RoutingOptions,
  type RoutingOutcome,
  type RoutingViews,
} from '@paios/routing'
import type { SharedEntity, SharedEntityKind } from '@paios/shared-entities'
import { z } from 'zod'

export const COORDINATOR_VERSION = 1 as const

export const COORDINATOR_LIMITS = Object.freeze({
  questionCharacters: 512,
  summaryCharacters: 2048,
  records: 4096,
})

// The read-only privilege floor of the M2.6 tier vocabulary. A delegation may
// carry only this tier; anything broader fails closed.
export const READ_ONLY_TIER: PrivilegeTier = PRIVILEGE_TIERS[0] // 'observe'

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
// Bounded single-line free text: no C0 control character and no DEL, so it cannot
// smuggle a newline-delimited payload past the length bound.
const NO_CONTROL = /^[^\u0000-\u001f\u007f]+$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type CoordinatorFailureCode =
  | 'invalid-hit'
  | 'invalid-params'
  | 'tier-too-broad'
  | 'invalid-result'
  | 'request-mismatch'
  | 'effect-overreach'
  | 'invalid-query'
  | 'capacity'
  | 'record-conflict'

export class CoordinatorError extends Error {
  override readonly name = 'CoordinatorError'

  constructor(readonly code: CoordinatorFailureCode) {
    super(code)
  }
}

const idSchema = z.string().regex(ID)
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})
const revisionSchema = z.number().int().safe().nonnegative()
const questionSchema = z.string().min(1).max(COORDINATOR_LIMITS.questionCharacters).regex(NO_CONTROL)
const summarySchema = z.string().min(1).max(COORDINATOR_LIMITS.summaryCharacters).regex(NO_CONTROL)
const kindSchema = z.enum(['node', 'workspace', 'repo', 'service', 'project', 'document'])
const tierSchema = z.enum(PRIVILEGE_TIERS)

const entityRefSchema = z.strictObject({ entityId: idSchema, kind: kindSchema })

// --- Delegation request (read-only, bounded, no grant) -----------------------

export const delegationRequestSchema = z.strictObject({
  coordinationVersion: z.literal(COORDINATOR_VERSION),
  requestId: idSchema,
  target: z.strictObject({
    nodeId: idSchema,
    workspaceId: idSchema,
    sessionId: idSchema.optional(),
  }),
  entityRef: entityRefSchema,
  tier: z.literal(READ_ONLY_TIER),
  question: questionSchema,
  issuedAt: timestampSchema,
}).transform(value => deepFreeze(value))

export type DelegationRequest = z.output<typeof delegationRequestSchema>

// --- Delegation result (produced by the destination, provenance-stamped) ------

export const delegationResultSchema = z.strictObject({
  coordinationVersion: z.literal(COORDINATOR_VERSION),
  requestId: idSchema,
  sourceNodeId: idSchema,
  sourceSessionId: idSchema,
  sourceRevision: revisionSchema,
  producedAt: timestampSchema,
  summary: summarySchema,
  effectivePolicy: z.strictObject({ tier: tierSchema }),
}).transform(value => deepFreeze(value))

export type DelegationResult = z.output<typeof delegationResultSchema>

// --- Cross-node task record (node-local references only, rebuildable) ---------

export interface CrossNodeTaskRecord {
  readonly coordinationVersion: 1
  readonly requestId: string
  readonly targetNodeId: string
  readonly sourceSessionId: string
  readonly sourceRevision: number
  readonly entityRef: { readonly entityId: string; readonly kind: SharedEntityKind }
  readonly tier: PrivilegeTier
  readonly status: 'collected'
  readonly issuedAt: string
  readonly collectedAt: string
}

export interface DelegationOutcome {
  readonly request: DelegationRequest
  readonly result: DelegationResult
  readonly record: CrossNodeTaskRecord
}

// --- Source resolution seam (M3.5 routing) -----------------------------------

// The coordinator consumes an M3.5 `RoutingDecision`; production wiring supplies
// `routeResolverFor(views)`, a thin adapter over `resolveRoute`. Depending on the
// decision contract (not the registry/directory classes) keeps the coordinator
// pure and testable, mirroring how routing itself defines structural view seams.
export type RouteResolver = (intent: RoutingIntent, options: RoutingOptions) => RoutingDecision

export function routeResolverFor(views: RoutingViews): RouteResolver {
  return (intent, options) => resolveRoute(views, intent, options)
}

// --- Plan (discover + form) --------------------------------------------------

export interface DelegationParams {
  readonly requestId: string
  readonly question: string
  readonly issuedAt: string
  /** Optional; may be only the read-only tier — a broader value fails closed. */
  readonly tier?: PrivilegeTier
}

export type DelegationPlan =
  | { readonly status: 'planned'; readonly request: DelegationRequest }
  | { readonly status: 'not-delegable'; readonly reason: 'no-source-workspace' }
  | { readonly status: 'unroutable'; readonly routing: RoutingOutcome; readonly nodeId?: string }

interface SourceBinding {
  readonly nodeId: string
  readonly workspaceId: string
}

// Derive the delegable source `(nodeId, workspaceId)` from a hit's entity. Only a
// workspace-bearing kind is delegable in M6.4 (the knowledge-collection flow); a
// `node`/`service`/`project` has no delegable workspace.
function sourceBindingOf(entity: SharedEntity): SourceBinding | undefined {
  switch (entity.kind) {
    case 'workspace':
      return { nodeId: entity.nodeId, workspaceId: entity.entityId }
    case 'repo':
    case 'document':
      return { nodeId: entity.nodeId, workspaceId: entity.workspaceId }
    case 'node':
    case 'service':
    case 'project':
      return undefined
  }
}

function isEntityLike(value: unknown): value is SharedEntity {
  if (value === null || typeof value !== 'object') return false
  const entityId = (value as { entityId?: unknown }).entityId
  const kind = (value as { kind?: unknown }).kind
  return typeof entityId === 'string' && ID.test(entityId) && kindSchema.safeParse(kind).success
}

/**
 * Discover the source from a search hit and form one bounded, read-only delegation
 * request. Pure: routing resolution is injected. Fail-closed on a malformed hit or
 * params, and on a requested tier broader than read-only. A source that is not
 * workspace-bearing is `not-delegable`; a source that does not route is
 * `unroutable` (returned as data, the routing philosophy) — never a request.
 */
export function planDelegation(
  hit: unknown,
  params: DelegationParams,
  resolve: RouteResolver,
  options: RoutingOptions,
): DelegationPlan {
  const entity = (hit as { entity?: unknown } | null | undefined)?.entity
  if (!isEntityLike(entity)) throw new CoordinatorError('invalid-hit')

  if (!idSchema.safeParse(params.requestId).success
    || !questionSchema.safeParse(params.question).success
    || !timestampSchema.safeParse(params.issuedAt).success) {
    throw new CoordinatorError('invalid-params')
  }
  if (params.tier !== undefined && params.tier !== READ_ONLY_TIER) {
    throw new CoordinatorError('tier-too-broad')
  }

  const binding = sourceBindingOf(entity)
  if (!binding) return { status: 'not-delegable', reason: 'no-source-workspace' }
  if (!idSchema.safeParse(binding.nodeId).success || !idSchema.safeParse(binding.workspaceId).success) {
    throw new CoordinatorError('invalid-hit')
  }

  const intent: RoutingIntent = {
    routingVersion: 1,
    target: 'workspace',
    workspaceId: binding.workspaceId,
    node: binding.nodeId,
  }
  const decision = resolve(intent, options)
  if (!isRoutable(decision) || decision.nodeId !== binding.nodeId) {
    return { status: 'unroutable', routing: decision.outcome, ...(decision.nodeId ? { nodeId: decision.nodeId } : {}) }
  }

  const request = delegationRequestSchema.parse({
    coordinationVersion: COORDINATOR_VERSION,
    requestId: params.requestId,
    target: { nodeId: binding.nodeId, workspaceId: binding.workspaceId },
    entityRef: { entityId: entity.entityId, kind: entity.kind },
    tier: READ_ONLY_TIER,
    question: params.question,
    issuedAt: params.issuedAt,
  })
  return { status: 'planned', request }
}

// --- Collect (validate binding + provenance + read-only bound) ----------------

/**
 * Derive the node-local cross-node task record from a request + result. Pure and
 * deterministic — identical inputs yield a byte-identical record. It carries only
 * references (ids, revision, timestamps), never the summary body or a log.
 */
export function deriveTaskRecord(
  request: DelegationRequest,
  result: DelegationResult,
  collectedAt: string,
): CrossNodeTaskRecord {
  return deepFreeze({
    coordinationVersion: COORDINATOR_VERSION,
    requestId: request.requestId,
    targetNodeId: request.target.nodeId,
    sourceSessionId: result.sourceSessionId,
    sourceRevision: result.sourceRevision,
    entityRef: { entityId: request.entityRef.entityId, kind: request.entityRef.kind },
    tier: request.tier,
    status: 'collected',
    issuedAt: request.issuedAt,
    collectedAt,
  })
}

/**
 * Validate a result the destination produced and collect it. Fail-closed unless it
 * binds to the request (same `requestId`, `sourceNodeId === target.nodeId`) and
 * carries provenance (`sourceSessionId`/`sourceRevision`) with an effective policy
 * no broader than read-only. The coordinator authorizes nothing here — it records a
 * provenance-stamped reference to work the destination already authorized (M6.5).
 */
export function collectResult(
  request: DelegationRequest,
  rawResult: unknown,
  collectedAt: string,
): DelegationOutcome {
  if (!timestampSchema.safeParse(collectedAt).success) throw new CoordinatorError('invalid-query')
  const parsed = delegationResultSchema.safeParse(rawResult)
  if (!parsed.success) throw new CoordinatorError('invalid-result')
  const result = parsed.data

  if (result.requestId !== request.requestId || result.sourceNodeId !== request.target.nodeId) {
    throw new CoordinatorError('request-mismatch')
  }
  // The destination must have run no broader than the read-only tier we requested.
  if (result.effectivePolicy.tier !== READ_ONLY_TIER) {
    throw new CoordinatorError('effect-overreach')
  }

  return { request, result, record: deriveTaskRecord(request, result, collectedAt) }
}
