import { describe, expect, it } from 'vitest'
import {
  IdentityTransitionError,
  NodeEnrollment,
  identityStateAt,
  parseDeviceIdentity,
  parseServiceIdentity,
  revokeIdentity,
  type EnrollmentDependencies,
  type LocalKeyOwner,
} from '../packages/identity/src/index.js'
import {
  TransportError,
  TransportTrustState,
  parseCertificateView,
  validateGatewayPeer,
  type CertificateView,
} from '../packages/transport/src/index.js'
import { parseProtocolCommand } from '../packages/protocol/src/index.js'
import { canonicalCommandDigest } from '../packages/session-commands/src/index.js'
import {
  CoordinatorError,
  planDelegation,
  type DelegationParams,
  type RouteResolver,
} from '../packages/coordinator/src/index.js'
import {
  authorizeDelegation,
  type DestinationPolicy,
} from '../packages/delegation-authorization/src/index.js'
import {
  SharedEntityError,
  projectSharedEntity,
} from '../packages/shared-entities/src/index.js'
import { publishCollection } from '../packages/knowledge-publication/src/index.js'
import { ServiceLifecycle, foldServiceLifecycle } from '../packages/service-lifecycle/src/index.js'
import { fromLifecycleRecord, foldAuditLog } from '../packages/observability/src/index.js'
import { foldBudgetLedger, scopeLedger } from '../packages/resource-governance/src/index.js'

// M7.4 — security review. A consolidated, deterministic, offline evidence suite
// (the M5.5/M5.6/M6.7 composition-proof style): one describe per `docs/security.md`
// threat ("Threats the MVP must test"), each composing REAL instances of the
// shipped seam that defends it and asserting the fail-closed outcome. No new
// product surface, no real network/TLS/OIDC/socket/clock — pure offline scenarios.

const T0 = '2026-08-21T12:00:00.000Z'
const T1 = '2026-08-21T12:00:05.000Z'
const NODE_B = 'node.beta'
const WS = 'ws.knowledge'
const PEER = 'node.alpha'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// ---------------------------------------------------------------------------
// Threat: "A coordinator requests an operation outside its destination grant."
// Seam: M6.4 coordinator forms only a read-only request; M6.5 destination
// independently authorizes and denies anything broader (the request is input,
// never trusted).
// ---------------------------------------------------------------------------
function docHit(over: Record<string, unknown> = {}): unknown {
  return {
    entity: {
      kind: 'document', entityId: 'doc.runbook', collectionId: 'col.ops',
      nodeId: NODE_B, workspaceId: WS, title: 'Deploy runbook',
      contentDigest: '0123456789abcdef0123456789abcdef', sizeClass: 'small',
      schemaVersion: 1, classification: 'shared', lifecycle: 'published',
      provenance: { sourceNodeId: NODE_B, sourceRevision: 3, observedAt: T0 },
      ...over,
    },
    freshness: 'fresh',
  }
}
function params(over: Record<string, unknown> = {}): DelegationParams {
  return { requestId: 'req.1', question: 'What does the runbook say about rollback?', issuedAt: T0, ...over }
}
function routableTo(nodeId: string): RouteResolver {
  return intent => ({
    routingVersion: 1, outcome: 'routable', intent, nodeId,
    endpoints: [{ endpointId: 'e1', transport: 'paios-node-protocol@1', address: 'node-b.internal.example:8443' }],
  })
}
function rawRequest(over: Record<string, unknown> = {}): unknown {
  return {
    coordinationVersion: 1, requestId: 'req.1',
    target: { nodeId: NODE_B, workspaceId: WS },
    entityRef: { entityId: 'doc.runbook', kind: 'document' },
    tier: 'observe', question: 'What does the runbook say about rollback?', issuedAt: T0, ...over,
  }
}
function policy(over: Partial<DestinationPolicy> = {}): DestinationPolicy {
  return {
    nodeId: NODE_B,
    recognizesPeer: p => p === PEER,
    sharingCeiling: () => 'observe',
    isSharingEnabled: () => true,
    ...over,
  }
}

describe('Threat: a coordinator requests authority outside its destination grant', () => {
  it('the coordinator cannot even FORM a broader-than-observe request (M6.4 tier-too-broad)', () => {
    expect(() => planDelegation(docHit(), { ...params(), tier: 'operate' }, routableTo(NODE_B), { now: T1, maxAgeMs: 60_000 }))
      .toThrowError(new CoordinatorError('tier-too-broad'))
  })

  it('the destination independently DENIES an over-broad tier, a wrong audience, and an unrecognized peer (M6.5)', () => {
    expect(authorizeDelegation(rawRequest({ tier: 'operate' }), PEER, policy(), T1))
      .toMatchObject({ decision: 'deny', code: 'scope-too-broad' })
    // A request targeting a different destination node than this policy owns.
    expect(authorizeDelegation(rawRequest({ target: { nodeId: 'node.other', workspaceId: WS } }), PEER, policy(), T1))
      .toMatchObject({ decision: 'deny', code: 'audience-mismatch' })
    // An unrecognized delegating peer (a compromised/unknown coordinator).
    expect(authorizeDelegation(rawRequest(), 'node.unknown', policy(), T1))
      .toMatchObject({ decision: 'deny', code: 'peer-unrecognized' })
  })

  it('an ALLOW narrows scope to exactly the entity, and binds the coordinator-formed request (M6.4→M6.5)', () => {
    const plan = planDelegation(docHit(), params(), routableTo(NODE_B), { now: T1, maxAgeMs: 60_000 })
    if (plan.status !== 'planned') throw new Error(plan.status)
    const decision = authorizeDelegation(plan.request, PEER, policy(), T1)
    expect(decision).toMatchObject({
      decision: 'allow',
      effectivePolicy: { tier: 'observe', resource: { entityId: 'doc.runbook', kind: 'document' } },
    })
  })
})

// ---------------------------------------------------------------------------
// Threat: "A disconnected mobile client repeats a consequential command."
// Seam: M2.5 idempotency — the canonical digest is the dedup key.
// ---------------------------------------------------------------------------
function promptCommand(requestId: string, text: string): unknown {
  return parseProtocolCommand({
    protocolVersion: 1, requestId, nodeId: 'node_alpha', sessionId: 'session_alpha',
    type: 'session.prompt', payload: { text },
  })
}

describe('Threat: a disconnected mobile client repeats a consequential command', () => {
  it('an identical retry dedups by canonical digest; a conflicting reuse is distinct (M2.5)', () => {
    const original = promptCommand('req_turn_1', 'commit and push the fix')
    const retry = promptCommand('req_turn_1', 'commit and push the fix')
    expect(canonicalCommandDigest(retry)).toBe(canonicalCommandDigest(original))
    // A different command reusing the spent requestId ⇒ distinct digest ⇒ the node
    // detects the conflict rather than running a second consequential turn.
    const conflicting = promptCommand('req_turn_1', 'delete everything instead')
    expect(canonicalCommandDigest(conflicting)).not.toBe(canonicalCommandDigest(original))
  })
})

// ---------------------------------------------------------------------------
// Threat: "One node presents stale or forged capability metadata" and
// "A peer node or gateway presents the wrong certificate profile or audience."
// Seam: M2.3 transport identity validation (fail-closed on every mismatch).
// ---------------------------------------------------------------------------
const start = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:05:00.000Z'
const nextUpdate = '2026-08-20T12:20:00.000Z'
const serviceExpiry = '2026-08-20T20:00:00.000Z'
const rootA = fingerprint(100)

const signatureVerifier = {
  verify: (keyId: string, _value: string, signature: string) =>
    keyId === 'root_a' && signature === 'valid-signature-value',
}
function trust() {
  const state = new TransportTrustState(signatureVerifier)
  state.acceptTrustBundle({
    transportVersion: 1, trustDomainId: 'paios_test', generation: 1,
    active: { keyId: 'root_a', fingerprint: rootA },
  })
  state.acceptRevocationStatus({
    transportVersion: 1, trustDomainId: 'paios_test', signerKeyId: 'root_a',
    epoch: 4, issuedAt: start, nextUpdate, revoked: [], signature: 'valid-signature-value',
  }, now)
  return state
}
function serviceIdentity() {
  return parseServiceIdentity({
    identityVersion: 1, kind: 'service', serviceId: 'service_gateway', profile: 'gateway',
    fingerprint: fingerprint(2), keyGeneration: 1, enrolledAt: start,
    credentialExpiresAt: serviceExpiry, lifecycle: 'active', revocationEpoch: 1,
  })
}
function gatewayCertificate(over: Record<string, unknown> = {}): CertificateView {
  return parseCertificateView({
    transportVersion: 1, profile: 'service.gateway@1', principalId: 'service_gateway',
    keyGeneration: 1, fingerprint: fingerprint(2), issuerKeyId: 'root_a',
    audience: 'node_alpha', notBefore: start, notAfter: serviceExpiry, ...over,
  })
}
function nodeCertificate(): CertificateView {
  return parseCertificateView({
    transportVersion: 1, profile: 'node@1', principalId: 'node_alpha', keyGeneration: 1,
    fingerprint: fingerprint(1), issuerKeyId: 'root_a', audience: 'paios.node-protocol',
    notBefore: start, notAfter: '2026-08-21T12:00:00.000Z',
  })
}
function expectTransport(operation: () => unknown, code: string) {
  try {
    operation()
    throw new Error('expected transport rejection')
  } catch (error) {
    expect(error).toBeInstanceOf(TransportError)
    expect(error).toMatchObject({ code })
  }
}

describe('Threat: a peer/gateway presents the wrong certificate profile, audience, or forged/expired metadata', () => {
  const base = { identity: serviceIdentity(), destinationNodeId: 'node_alpha', connectionId: 'c1', now, trust: trust() }

  it('rejects a wrong profile and a wrong audience fail-closed (M2.3)', () => {
    // A node certificate presented where a gateway certificate is required.
    expectTransport(() => validateGatewayPeer({ ...base, certificate: nodeCertificate() }), 'wrong-profile')
    // A gateway certificate minted for a different destination node.
    expectTransport(() => validateGatewayPeer({ ...base, certificate: gatewayCertificate({ audience: 'node_beta' }) }), 'wrong-audience')
  })

  it('rejects a forged issuer and an expired credential (stale/forged metadata) (M2.3)', () => {
    expectTransport(() => validateGatewayPeer({ ...base, certificate: gatewayCertificate({ issuerKeyId: 'root_unknown' }) }), 'untrusted-issuer')
    expectTransport(() => validateGatewayPeer({
      ...base, certificate: gatewayCertificate({ notAfter: '2026-08-20T12:04:00.000Z' }),
    }), 'credential-expired')
  })

  it('accepts only a well-formed, in-audience, trusted-issuer gateway certificate', () => {
    const context = validateGatewayPeer({ ...base, certificate: gatewayCertificate() })
    expect(context).toMatchObject({ peerKind: 'service', peerId: 'service_gateway', destinationNodeId: 'node_alpha' })
    // The authenticated context leaks no key/host/address material.
    expect(JSON.stringify(context)).not.toMatch(/certificateBytes|publicKey|hostname|address|path|grant/i)
  })
})

// ---------------------------------------------------------------------------
// Threat: "A pairing code is replayed or its fingerprint is substituted."
// Seam: M2.2 enrollment — single-use pairing + fingerprint confirmation.
// ---------------------------------------------------------------------------
const enrollStart = '2026-08-20T12:00:00.000Z'
const enrollExpiry = '2026-08-20T13:00:00.000Z'
class FakeKeys implements LocalKeyOwner<number> {
  next = 1
  readonly live = new Set<number>()
  readonly destroyed: number[] = []
  generate(_profile: 'node') { const handle = this.next++; this.live.add(handle); return { handle, publicKey: Uint8Array.of(handle) } }
  provePossession(handle: number): boolean { return this.live.has(handle) }
  destroy(handle: number): void { this.live.delete(handle); this.destroyed.push(handle) }
}
function enrollHarness() {
  let clock = enrollStart
  let proof = 0
  const keys = new FakeKeys()
  const dependencies: EnrollmentDependencies<number> = {
    now: () => clock,
    generatePairingProof: () => `pairing-proof-${String(++proof).padStart(4, '0')}`,
    digestPairingProof: value => `digest:${value}`,
    verifyPairingProof: (value, digest) => `digest:${value}` === digest,
    fingerprintPublicKey: value => fingerprint(value[0]!),
    keys,
  }
  return { enrollment: new NodeEnrollment(dependencies), keys, setNow: (v: string) => { clock = v } }
}
function nodeRecord(): unknown {
  return {
    identityVersion: 1, kind: 'node', nodeId: 'node_alpha', fingerprint: fingerprint(1),
    keyGeneration: 1, enrolledAt: enrollStart, credentialExpiresAt: enrollExpiry,
    lifecycle: 'active', revocationEpoch: 1,
  }
}
function expectTransition(operation: () => unknown, code: string) {
  try {
    operation()
    throw new Error('expected enrollment rejection')
  } catch (error) {
    expect(error).toBeInstanceOf(IdentityTransitionError)
    expect(error).toMatchObject({ code })
  }
}

describe('Threat: a pairing code is replayed or its fingerprint is substituted', () => {
  it('a replayed single-use pairing code is refused (M2.2 invalid-state)', () => {
    const { enrollment } = enrollHarness()
    const offer = enrollment.startEnrollment(60_000)
    enrollment.completeEnrollment({
      pairingProof: offer.pairingProof, confirmedFingerprint: offer.fingerprint,
      authenticatedConfirmation: true, identity: nodeRecord(),
    })
    // The proof is single-use: a replay after enrollment is refused.
    expectTransition(() => enrollment.completeEnrollment({
      pairingProof: offer.pairingProof, confirmedFingerprint: offer.fingerprint,
      authenticatedConfirmation: true, identity: nodeRecord(),
    }), 'invalid-state')
  })

  it('a substituted fingerprint and a wrong proof are refused, destroying the pending key (M2.2)', () => {
    const wrongFp = enrollHarness()
    const fpOffer = wrongFp.enrollment.startEnrollment(60_000)
    expectTransition(() => wrongFp.enrollment.completeEnrollment({
      pairingProof: fpOffer.pairingProof, confirmedFingerprint: fingerprint(99),
      authenticatedConfirmation: true, identity: nodeRecord(),
    }), 'fingerprint-mismatch')
    expect(wrongFp.keys.destroyed).toEqual([1])

    const wrongProof = enrollHarness()
    wrongProof.enrollment.startEnrollment(60_000)
    expectTransition(() => wrongProof.enrollment.completeEnrollment({
      pairingProof: 'pairing-proof-wrong', confirmedFingerprint: fingerprint(1),
      authenticatedConfirmation: true, identity: nodeRecord(),
    }), 'invalid-proof')
  })

  it('the pairing proof never serializes into the enrollment snapshot (rule 4)', () => {
    const { enrollment } = enrollHarness()
    enrollment.startEnrollment(60_000)
    expect(JSON.stringify(enrollment.snapshot)).not.toContain('pairing-proof')
  })
})

// ---------------------------------------------------------------------------
// Threat: "A lost device attempts to reuse a browser session or grant."
// Seam: M2.2 device revocation — monotonic, independent of node credentials.
// ---------------------------------------------------------------------------
describe('Threat: a lost device attempts to reuse a session or grant', () => {
  it('a revoked device is inactive, and revocation is monotonic (no rollback replay) (M2.2)', () => {
    const device = parseDeviceIdentity({
      identityVersion: 1, kind: 'device', deviceId: 'device_mobile', userId: 'user_alpha',
      createdAt: enrollStart, expiresAt: enrollExpiry, lifecycle: 'active', revocationEpoch: 2,
    })
    const revoked = revokeIdentity(device, 4, '2026-08-20T12:30:00.000Z')
    expect(identityStateAt(revoked, '2026-08-20T12:30:00.000Z')).toBe('revoked')
    // A stale/rolled-back revocation epoch is refused — a lost device cannot be
    // silently un-revoked by replaying older state.
    expectTransition(() => revokeIdentity(revoked, 4, '2026-08-20T12:30:00.000Z'), 'stale-revocation')
    expectTransition(() => revokeIdentity(revoked, 1, '2026-08-20T12:30:00.000Z'), 'stale-revocation')
  })
})

// ---------------------------------------------------------------------------
// Threat: "Sensitive tool output leaks into shared projections or notifications."
// Seam: M6.1 structural redaction + M6.2 publication redaction split.
// ---------------------------------------------------------------------------
const COL = 'col.ops'
function localDoc(over: Record<string, unknown> = {}): unknown {
  return {
    documentId: 'doc.intro', collectionId: COL, nodeId: NODE_B, workspaceId: WS,
    title: 'Intro', contentDigest: '0123456789abcdef0123456789abcdef',
    byteSize: 1_024, localPathId: 'path.local.intro', ...over,
  }
}
function selection(publish: string[]): unknown {
  return { collectionId: COL, publish, classification: 'shared', provenance: { sourceNodeId: NODE_B, sourceRevision: 1, observedAt: T0 } }
}

describe('Threat: sensitive tool output leaks into shared projections', () => {
  it('a leak-shaped shared record fails the strict projection closed (M6.1)', () => {
    // A projected shared entity carrying a host path / url / address is rejected.
    for (const leak of [{ path: '/home/user/x' }, { remoteUrl: 'https://git.internal/x.git' }, { address: '10.0.0.4:8443' }]) {
      expect(() => projectSharedEntity({
        schemaVersion: 1, kind: 'node', entityId: 'n1', nodeId: NODE_B,
        classification: 'shared', lifecycle: 'published',
        provenance: { sourceNodeId: NODE_B, sourceRevision: 1, observedAt: T0 },
        ...leak,
      })).toThrow(SharedEntityError)
    }
  })

  it('publication emits the shell only — the local path and exact byte size never cross (M6.2, rule 4)', () => {
    const LOCAL_PATH = 'path.local.secret'
    const HUGE = 987_654_321
    const result = publishCollection([localDoc({ documentId: 'doc.secret', localPathId: LOCAL_PATH, byteSize: HUGE })], selection(['doc.secret']))
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(LOCAL_PATH)
    expect(serialized).not.toContain(String(HUGE))
    for (const snapshot of result.snapshots) {
      expect(Object.keys(snapshot.entity)).not.toContain('byteSize')
      expect(Object.keys(snapshot.entity)).not.toContain('localPathId')
    }
  })
})

// ---------------------------------------------------------------------------
// Threat: "The control plane is unavailable or compromised."
// Seam: node autonomy — every node-owned projection rebuilds byte-identically
// from node-owned records with all in-memory/control-plane state discarded
// (M3.6/M5.6 precedent, generalized over the M7.1/M7.2/M7.3 node-owned folds).
// ---------------------------------------------------------------------------
describe('Threat: the control plane is unavailable or compromised (recovery exercise)', () => {
  it('node lifecycle, audit, and budget all rebuild byte-identically from node-owned records (rules 3, 8)', () => {
    // A node runs admitted work: it starts, becomes ready, drains, stops, reboots.
    const svc = new ServiceLifecycle('node.alpha')
    svc.start(T0)
    svc.serve('2026-08-21T12:00:01.000Z')
    svc.drain('2026-08-21T12:00:02.000Z')
    svc.stop('2026-08-21T12:00:03.000Z', { isQuiesced: () => true })
    svc.start('2026-08-21T12:00:04.000Z')
    const records = svc.records

    // TOTAL LOSS: the control plane and every in-memory manager are discarded.
    // The only inputs to recovery are the node-owned records.
    const liveRegistry = svc.registry
    const rebuiltRegistry = foldServiceLifecycle([...records].reverse())
    expect(rebuiltRegistry.services).toEqual(liveRegistry.services)

    // The observability audit log rebuilds identically from the same records.
    const observed = records.map(fromLifecycleRecord)
    expect(foldAuditLog([...observed].reverse())).toEqual(foldAuditLog(observed))

    // The budget ledger rebuilds identically from its node-owned consumption records.
    const budgetRecords = [
      { budgetVersion: 1, recordId: 'b1', scopeId: 'grant.1', dimension: 'token', amount: 120, seq: 1, at: T0 },
      { budgetVersion: 1, recordId: 'b2', scopeId: 'grant.1', dimension: 'tool', amount: 3, seq: 2, at: T1 },
    ]
    const rebuiltLedger = foldBudgetLedger([...budgetRecords].reverse())
    expect(rebuiltLedger).toEqual(foldBudgetLedger(budgetRecords))
    expect(scopeLedger(rebuiltLedger, 'grant.1')).toMatchObject({ tokenConsumed: 120, toolCalls: 3 })
  })
})
