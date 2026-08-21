import { describe, expect, it } from 'vitest'
import type { RoutingDecision, RoutingIntent } from '../packages/routing/src/index.js'
import {
  COORDINATOR_LIMITS,
  CoordinationLedger,
  CoordinatorError,
  collectResult,
  deriveTaskRecord,
  planDelegation,
  routeResolverFor,
  type DelegationParams,
  type DelegationRequest,
  type RouteResolver,
} from '../packages/coordinator/src/index.js'

// Deterministic, offline: no dsh runtime, remote execution, network, socket,
// timer, or clock. Routing resolution is an injected seam; the "destination" that
// produces a result is a fixture — the coordinator only forms and collects.
const NODE_B = 'node.beta'
const WS = 'ws.knowledge'
const T0 = '2026-08-21T12:00:00.000Z'
const T1 = '2026-08-21T12:00:05.000Z'
const OPTIONS = { now: T1, maxAgeMs: 60_000 }

// An endpoint address the resolver returns — the coordinator must NOT carry it.
const ADDRESS = 'node-b.internal.example:8443'

function docHit(over: Record<string, unknown> = {}): unknown {
  return {
    entity: {
      kind: 'document',
      entityId: 'doc.runbook',
      collectionId: 'col.ops',
      nodeId: NODE_B,
      workspaceId: WS,
      title: 'Deploy runbook',
      contentDigest: '0123456789abcdef0123456789abcdef',
      sizeClass: 'small',
      schemaVersion: 1,
      classification: 'shared',
      lifecycle: 'published',
      provenance: { sourceNodeId: NODE_B, sourceRevision: 3, observedAt: T0 },
      ...over,
    },
    freshness: 'fresh',
  }
}

function params(over: Partial<DelegationParams> = {}): DelegationParams {
  return { requestId: 'req.1', question: 'What does the runbook say about rollback?', issuedAt: T0, ...over }
}

function routableTo(nodeId: string): RouteResolver {
  return (intent: RoutingIntent): RoutingDecision => ({
    routingVersion: 1,
    outcome: 'routable',
    intent,
    nodeId,
    endpoints: [{ endpointId: 'e1', transport: 'paios-node-protocol@1', address: ADDRESS }],
  })
}

function unroutable(outcome: RoutingDecision['outcome'], nodeId?: string): RouteResolver {
  return (intent: RoutingIntent): RoutingDecision => ({
    routingVersion: 1,
    outcome,
    intent,
    ...(nodeId ? { nodeId } : {}),
  })
}

function rawResult(over: Record<string, unknown> = {}): unknown {
  return {
    coordinationVersion: 1,
    requestId: 'req.1',
    sourceNodeId: NODE_B,
    sourceSessionId: 'sess.b1',
    sourceRevision: 7,
    producedAt: T1,
    summary: 'Rollback reverts to the previous release tag and restarts the service.',
    effectivePolicy: { tier: 'observe' },
    ...over,
  }
}

function plannedRequest(): DelegationRequest {
  const plan = planDelegation(docHit(), params(), routableTo(NODE_B), OPTIONS)
  if (plan.status !== 'planned') throw new Error(`expected planned, got ${plan.status}`)
  return plan.request
}

describe('M6.4 coordinator — discover and form', () => {
  it('forms a bounded read-only request bound to the discovered source', () => {
    const plan = planDelegation(docHit(), params(), routableTo(NODE_B), OPTIONS)
    expect(plan.status).toBe('planned')
    if (plan.status !== 'planned') return
    expect(plan.request.target).toEqual({ nodeId: NODE_B, workspaceId: WS })
    expect(plan.request.entityRef).toEqual({ entityId: 'doc.runbook', kind: 'document' })
    expect(plan.request.tier).toBe('observe')
    // The endpoint/address routing returned never enters the request.
    expect(JSON.stringify(plan.request)).not.toContain(ADDRESS)
    expect(JSON.stringify(plan.request)).not.toContain('endpoint')
  })

  it('is not-delegable for a workspace-less kind and unroutable when routing declines', () => {
    const nodeHit = docHit()
    ;(nodeHit as { entity: Record<string, unknown> }).entity = { kind: 'node', entityId: NODE_B, role: 'compute', label: 'Beta' }
    expect(planDelegation(nodeHit, params(), routableTo(NODE_B), OPTIONS).status).toBe('not-delegable')

    const plan = planDelegation(docHit(), params(), unroutable('unreachable', NODE_B), OPTIONS)
    expect(plan).toEqual({ status: 'unroutable', routing: 'unreachable', nodeId: NODE_B })

    // A routable decision for a DIFFERENT node is not a match (defensive).
    expect(planDelegation(docHit(), params(), routableTo('node.other'), OPTIONS).status).toBe('unroutable')
  })

  it('fails closed on a malformed hit/params or an over-broad tier', () => {
    expect(() => planDelegation({ entity: { kind: 'document' } }, params(), routableTo(NODE_B), OPTIONS))
      .toThrowError(new CoordinatorError('invalid-hit'))
    expect(() => planDelegation(docHit(), params({ question: 'bad\nnewline' }), routableTo(NODE_B), OPTIONS))
      .toThrowError(new CoordinatorError('invalid-params'))
    expect(() => planDelegation(docHit(), params({ question: 'x'.repeat(COORDINATOR_LIMITS.questionCharacters + 1) }), routableTo(NODE_B), OPTIONS))
      .toThrowError(new CoordinatorError('invalid-params'))
    expect(() => planDelegation(docHit(), { ...params(), tier: 'operate' }, routableTo(NODE_B), OPTIONS))
      .toThrowError(new CoordinatorError('tier-too-broad'))
  })

  it('routeResolverFor forwards to real M3.5 resolveRoute', () => {
    const emptyViews = { nodes: { getNode: () => undefined }, sessions: { getSession: () => undefined, list: () => [] } }
    const plan = planDelegation(docHit(), params(), routeResolverFor(emptyViews), OPTIONS)
    // No session in the workspace ⇒ the real resolver reports unknown-workspace.
    expect(plan).toEqual({ status: 'unroutable', routing: 'unknown-workspace' })
  })
})

describe('M6.4 coordinator — collect and provenance', () => {
  it('collects a bound, provenance-stamped result into a task record', () => {
    const request = plannedRequest()
    const outcome = collectResult(request, rawResult(), T1)
    expect(outcome.result.summary).toContain('Rollback')
    expect(outcome.record).toEqual({
      coordinationVersion: 1,
      requestId: 'req.1',
      targetNodeId: NODE_B,
      sourceSessionId: 'sess.b1',
      sourceRevision: 7,
      entityRef: { entityId: 'doc.runbook', kind: 'document' },
      tier: 'observe',
      status: 'collected',
      issuedAt: T0,
      collectedAt: T1,
    })
  })

  it('fails closed on a result that does not bind, lacks provenance, or overreaches', () => {
    const request = plannedRequest()
    expect(() => collectResult(request, rawResult({ requestId: 'req.other' }), T1))
      .toThrowError(new CoordinatorError('request-mismatch'))
    expect(() => collectResult(request, rawResult({ sourceNodeId: 'node.other' }), T1))
      .toThrowError(new CoordinatorError('request-mismatch'))
    expect(() => collectResult(request, rawResult({ effectivePolicy: { tier: 'operate' } }), T1))
      .toThrowError(new CoordinatorError('effect-overreach'))
    const { sourceRevision: _drop, ...noRevision } = rawResult() as Record<string, unknown>
    expect(() => collectResult(request, noRevision, T1))
      .toThrowError(new CoordinatorError('invalid-result'))
    expect(() => collectResult(request, rawResult(), 'not-a-date'))
      .toThrowError(new CoordinatorError('invalid-query'))
  })

  it('deriveTaskRecord is pure and keeps no summary body or log', () => {
    const request = plannedRequest()
    const result = collectResult(request, rawResult(), T1).result
    const a = deriveTaskRecord(request, result, T1)
    const b = deriveTaskRecord(request, result, T1)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
    expect(JSON.stringify(a)).not.toContain('Rollback') // summary body is not stored
    expect(Object.keys(a)).not.toContain('summary')
  })
})

describe('M6.4 coordinator — ledger rebuildable', () => {
  it('ingests, rebuilds order-independently, and fails closed on conflict/capacity', () => {
    const request = plannedRequest()
    const recordA = collectResult(request, rawResult(), T1).record
    const request2 = { ...request, requestId: 'req.2' } as DelegationRequest
    const recordB = deriveTaskRecord(request2, collectResult(request, rawResult(), T1).result, T1)

    const ledger = new CoordinationLedger()
    expect(ledger.ingest(recordA).status).toBe('applied')
    expect(ledger.ingest(recordA).status).toBe('duplicate') // idempotent
    ledger.ingest(recordB)
    expect(ledger.list().map(r => r.requestId)).toEqual(['req.1', 'req.2'])

    const shuffled = new CoordinationLedger()
    shuffled.rebuild([recordB, recordA])
    expect(JSON.stringify(shuffled.list())).toBe(JSON.stringify(ledger.list()))

    // A conflicting reuse of a requestId is corruption.
    const conflict = { ...recordA, sourceSessionId: 'sess.other' }
    expect(() => ledger.ingest(conflict)).toThrowError(new CoordinatorError('record-conflict'))
  })
})

describe('M6.4 coordinator — no leak, no grant', () => {
  it('carries only opaque references — no address, endpoint, grant, token, or body', () => {
    const SECRET = 'sk-supersecret-0000'
    const request = plannedRequest()
    const outcome = collectResult(request, rawResult({ summary: `Rollback plan ${SECRET}`.slice(0, 40) }), T1)
    const ledger = new CoordinationLedger()
    ledger.ingest(outcome.record)

    const serialized = JSON.stringify({ request, record: outcome.record, ledger: ledger.list() })
    for (const sensitive of [ADDRESS, 'endpoint', 'grant', 'token', 'signature']) {
      expect(serialized).not.toContain(sensitive)
    }
    // Exact key sets — references only.
    expect(new Set(Object.keys(request))).toEqual(new Set([
      'coordinationVersion', 'requestId', 'target', 'entityRef', 'tier', 'question', 'issuedAt',
    ]))
    expect(new Set(Object.keys(outcome.record))).toEqual(new Set([
      'coordinationVersion', 'requestId', 'targetNodeId', 'sourceSessionId', 'sourceRevision',
      'entityRef', 'tier', 'status', 'issuedAt', 'collectedAt',
    ]))
    expect(Object.isFrozen(request)).toBe(true)
    expect(Object.isFrozen(outcome.record)).toBe(true)
  })
})
