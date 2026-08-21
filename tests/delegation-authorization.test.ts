import { describe, expect, it } from 'vitest'
import type { RoutingDecision, RoutingIntent } from '../packages/routing/src/index.js'
import { planDelegation, type DelegationParams } from '../packages/coordinator/src/index.js'
import {
  DELEGATION_AUTH_LIMITS,
  DelegationAuditTrail,
  DelegationAuthorizationError,
  authorizeDelegation,
  type DelegationAuditEntry,
  type DestinationPolicy,
  type EntityRef,
} from '../packages/delegation-authorization/src/index.js'

// Deterministic, offline: no dsh runtime, remote execution, network, socket, timer,
// or clock. The delegating peer identity (normally from the authenticated transport)
// and `decidedAt` are explicit fixture inputs; the coordinator's request is untrusted
// input the destination re-parses and independently authorizes on its OWN policy.
const NODE_B = 'node.beta' // the destination (this node)
const PEER = 'node.alpha' // the delegating peer
const WS = 'ws.knowledge'
const T0 = '2026-08-21T12:00:00.000Z'
const T1 = '2026-08-21T12:00:05.000Z'
const ENTITY: EntityRef = { entityId: 'doc.runbook', kind: 'document' }

// A well-formed M6.4-shaped request the destination receives. Built as a raw object so
// tests can inject an over-broad tier the coordinator's schema would never form.
function rawRequest(over: Record<string, unknown> = {}): unknown {
  return {
    coordinationVersion: 1,
    requestId: 'req.1',
    target: { nodeId: NODE_B, workspaceId: WS },
    entityRef: { entityId: ENTITY.entityId, kind: ENTITY.kind },
    tier: 'observe',
    question: 'What does the runbook say about rollback?',
    issuedAt: T0,
    ...over,
  }
}

// A destination policy: recognizes the peer, shares the entity at read-only, enabled.
function policy(over: Partial<DestinationPolicy> = {}): DestinationPolicy {
  return {
    nodeId: NODE_B,
    recognizesPeer: (peer) => peer === PEER,
    sharingCeiling: () => 'observe',
    isSharingEnabled: () => true,
    ...over,
  }
}

describe('M6.5 destination authorization — independent approval', () => {
  it('allows a well-formed read-only request and narrows scope to exactly the entity', () => {
    const decision = authorizeDelegation(rawRequest(), PEER, policy(), T1)
    expect(decision.decision).toBe('allow')
    if (decision.decision !== 'allow') return
    expect(decision.effectivePolicy).toEqual({ tier: 'observe', resource: { entityId: 'doc.runbook', kind: 'document' } })
    // The grant is scoped to the single entity — it does NOT open the target workspace.
    expect(JSON.stringify(decision.effectivePolicy)).not.toContain(WS)
    expect(decision.audit.decision).toBe('allow')
    expect(decision.audit.effectiveTier).toBe('observe')
    expect(Object.isFrozen(decision.effectivePolicy)).toBe(true)
  })

  it('never trusts the coordinator: independently denies an over-broad tier', () => {
    // The coordinator's schema would reject this, but the destination re-parses and
    // denies it on its OWN read-only ceiling — recording the requested tier.
    const decision = authorizeDelegation(rawRequest({ tier: 'operate' }), PEER, policy(), T1)
    expect(decision.decision).toBe('deny')
    expect(decision.code).toBe('scope-too-broad')
    expect(decision.audit.requestedTier).toBe('operate')
    expect(decision.audit.effectiveTier).toBeUndefined()

    // Any tier above the read-only floor is refused, regardless of what local policy
    // would otherwise permit for the entity.
    const workspaceTier = authorizeDelegation(rawRequest({ tier: 'workspace' }), PEER, policy({ sharingCeiling: () => 'operate' }), T1)
    expect(workspaceTier.code).toBe('scope-too-broad')
  })

  it('fails closed on each policy denial, each audited as data', () => {
    // Wrong audience — not this destination node.
    expect(authorizeDelegation(rawRequest({ target: { nodeId: 'node.other', workspaceId: WS } }), PEER, policy(), T1).code)
      .toBe('audience-mismatch')
    // Unrecognized peer.
    expect(authorizeDelegation(rawRequest(), 'node.stranger', policy(), T1).code).toBe('peer-unrecognized')
    // Entity not shareable.
    expect(authorizeDelegation(rawRequest(), PEER, policy({ sharingCeiling: () => undefined }), T1).code)
      .toBe('entity-unavailable')
    // Sharing gate off.
    expect(authorizeDelegation(rawRequest(), PEER, policy({ isSharingEnabled: () => false }), T1).code)
      .toBe('policy-denied')

    // Each denial still produces a keyed audit entry.
    const denied = authorizeDelegation(rawRequest(), 'node.stranger', policy(), T1)
    expect(denied.audit.requestId).toBe('req.1')
    expect(denied.audit.decision).toBe('deny')
    expect(denied.audit.code).toBe('peer-unrecognized')
  })

  it('throws (never a decision) on structural misuse it cannot audit', () => {
    expect(() => authorizeDelegation(rawRequest({ requestId: 'bad id!' }), PEER, policy(), T1))
      .toThrowError(new DelegationAuthorizationError('invalid-input'))
    expect(() => authorizeDelegation(rawRequest({ question: 'bad\nnewline' }), PEER, policy(), T1))
      .toThrowError(new DelegationAuthorizationError('invalid-input'))
    expect(() => authorizeDelegation(rawRequest({ entityRef: { entityId: 'e', kind: 'galaxy' } }), PEER, policy(), T1))
      .toThrowError(new DelegationAuthorizationError('invalid-input'))
    expect(() => authorizeDelegation(rawRequest(), 'bad peer!', policy(), T1))
      .toThrowError(new DelegationAuthorizationError('invalid-input'))
    expect(() => authorizeDelegation(rawRequest(), PEER, policy(), 'not-a-date'))
      .toThrowError(new DelegationAuthorizationError('invalid-input'))
  })
})

describe('M6.5 destination authorization — audit trail', () => {
  it('records a bounded, redaction-safe audit entry (ids/enums/timestamps only)', () => {
    const allow = authorizeDelegation(rawRequest(), PEER, policy(), T1)
    expect(new Set(Object.keys(allow.audit))).toEqual(new Set([
      'auditVersion', 'requestId', 'decidedAt', 'decision', 'code',
      'destinationNodeId', 'peerNodeId', 'entityRef', 'requestedTier', 'effectiveTier',
    ]))
    // The question text is never recorded.
    expect(JSON.stringify(allow.audit)).not.toContain('rollback')
    expect(JSON.stringify(allow.audit)).not.toContain('runbook say')
    expect(Object.isFrozen(allow.audit)).toBe(true)

    // A deny entry omits effectiveTier.
    const deny = authorizeDelegation(rawRequest(), 'node.stranger', policy(), T1)
    expect(Object.keys(deny.audit)).not.toContain('effectiveTier')
  })

  it('rebuilds order-independently, is idempotent, and fails closed on conflict/capacity', () => {
    const allow = authorizeDelegation(rawRequest(), PEER, policy(), T1).audit
    const deny = authorizeDelegation(rawRequest({ requestId: 'req.2' }), 'node.stranger', policy(), T1).audit

    const trail = new DelegationAuditTrail()
    expect(trail.record(allow).status).toBe('applied')
    expect(trail.record(allow).status).toBe('duplicate') // idempotent
    trail.record(deny)
    expect(trail.list().map(e => e.requestId)).toEqual(['req.1', 'req.2'])

    const shuffled = new DelegationAuditTrail()
    shuffled.rebuild([deny, allow])
    expect(JSON.stringify(shuffled.list())).toBe(JSON.stringify(trail.list()))

    // The same request decided a different way is corruption.
    const conflict: DelegationAuditEntry = { ...allow, decision: 'deny', code: 'policy-denied' }
    expect(() => trail.record(conflict)).toThrowError(new DelegationAuthorizationError('audit-conflict'))
  })

  it('is deterministic — identical inputs yield a byte-identical decision + audit', () => {
    const a = authorizeDelegation(rawRequest(), PEER, policy(), T1)
    const b = authorizeDelegation(rawRequest(), PEER, policy(), T1)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
})

describe('M6.5 destination authorization — cross-package and no leak', () => {
  function docHit(): unknown {
    return {
      entity: {
        kind: 'document', entityId: 'doc.runbook', collectionId: 'col.ops', nodeId: NODE_B, workspaceId: WS,
        title: 'Deploy runbook', contentDigest: '0123456789abcdef0123456789abcdef', sizeClass: 'small',
        schemaVersion: 1, classification: 'shared', lifecycle: 'published',
        provenance: { sourceNodeId: NODE_B, sourceRevision: 3, observedAt: T0 },
      },
      freshness: 'fresh',
    }
  }
  function routableTo(nodeId: string) {
    return (intent: RoutingIntent): RoutingDecision => ({
      routingVersion: 1, outcome: 'routable', intent, nodeId,
      endpoints: [{ endpointId: 'e1', transport: 'paios-node-protocol@1', address: 'node-b.internal:8443' }],
    })
  }
  const params: DelegationParams = { requestId: 'req.x', question: 'What is the rollback step?', issuedAt: T0 }

  it('authorizes exactly the request the real M6.4 planDelegation forms', () => {
    const plan = planDelegation(docHit(), params, routableTo(NODE_B), { now: T1, maxAgeMs: 60_000 })
    expect(plan.status).toBe('planned')
    if (plan.status !== 'planned') return
    // The M6.4-formed DelegationRequest flows straight into the M6.5 authorizer.
    const decision = authorizeDelegation(plan.request, PEER, policy(), T1)
    expect(decision.decision).toBe('allow')
    if (decision.decision !== 'allow') return
    expect(decision.effectivePolicy.tier).toBe('observe')
    expect(decision.effectivePolicy.resource).toEqual({ entityId: 'doc.runbook', kind: 'document' })
  })

  it('leaks nothing and grants no credential', () => {
    const SECRET = 'sk-supersecret-0000'
    const ADDRESS = 'node-b.internal.example:8443'
    const decision = authorizeDelegation(
      rawRequest({ question: `Explain ${SECRET}`.slice(0, 40) }),
      PEER,
      policy(),
      T1,
    )
    const trail = new DelegationAuditTrail()
    trail.record(decision.audit)

    const serialized = JSON.stringify({ decision, trail: trail.list() })
    for (const sensitive of [SECRET, ADDRESS, 'endpoint', 'grant', 'token', 'signature', 'credential']) {
      expect(serialized).not.toContain(sensitive)
    }
    // The effective policy is a scope decision, not a portable grant.
    if (decision.decision === 'allow') {
      expect(new Set(Object.keys(decision.effectivePolicy))).toEqual(new Set(['tier', 'resource']))
    }
    expect(DELEGATION_AUTH_LIMITS.entries).toBeGreaterThan(0)
  })
})
