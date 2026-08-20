import { describe, expect, it } from 'vitest'
import {
  IdentityTransitionError,
  IdentityValidationError,
  NodeEnrollment,
  identityStateAt,
  parseDeviceIdentity,
  parseNodeIdentity,
  parseServiceIdentity,
  parseUserIdentity,
  revokeIdentity,
  rotateServiceIdentity,
  type EnrollmentDependencies,
  type LocalKeyOwner,
} from '../packages/identity/src/index.js'

const initialTime = '2026-08-20T12:00:00.000Z'
const laterTime = '2026-08-20T12:05:00.000Z'
const expiryTime = '2026-08-20T13:00:00.000Z'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

function expectValidation(operation: () => unknown, code = 'invalid-value') {
  try {
    operation()
    throw new Error('expected identity validation to fail')
  } catch (error) {
    expect(error).toBeInstanceOf(IdentityValidationError)
    expect(error).toMatchObject({ code })
    return error as IdentityValidationError
  }
}

function expectTransition(operation: () => unknown, code: string) {
  try {
    operation()
    throw new Error('expected identity transition to fail')
  } catch (error) {
    expect(error).toBeInstanceOf(IdentityTransitionError)
    expect(error).toMatchObject({ code })
  }
}

class FakeKeys implements LocalKeyOwner<number> {
  next = 1
  readonly live = new Set<number>()
  readonly destroyed: number[] = []
  possession = true

  generate(profile: 'node') {
    expect(profile).toBe('node')
    const handle = this.next++
    this.live.add(handle)
    return { handle, publicKey: Uint8Array.of(handle) }
  }

  provePossession(handle: number): boolean {
    return this.possession && this.live.has(handle)
  }

  destroy(handle: number): void {
    this.live.delete(handle)
    this.destroyed.push(handle)
  }
}

function harness() {
  let now = initialTime
  let proofSequence = 0
  const keys = new FakeKeys()
  const dependencies: EnrollmentDependencies<number> = {
    now: () => now,
    generatePairingProof: () => `pairing-proof-${String(++proofSequence).padStart(4, '0')}`,
    digestPairingProof: value => `digest:${value}`,
    verifyPairingProof: (value, digest) => `digest:${value}` === digest,
    fingerprintPublicKey: value => fingerprint(value[0]!),
    keys,
  }
  return {
    enrollment: new NodeEnrollment(dependencies),
    keys,
    setNow: (value: string) => { now = value },
  }
}

function nodeRecord(overrides: Record<string, unknown> = {}) {
  return {
    identityVersion: 1,
    kind: 'node',
    nodeId: 'node_alpha',
    fingerprint: fingerprint(1),
    keyGeneration: 1,
    enrolledAt: initialTime,
    credentialExpiresAt: expiryTime,
    lifecycle: 'active',
    revocationEpoch: 1,
    ...overrides,
  }
}

describe('@paios/identity portable public records', () => {
  it('parses strict immutable location-independent user, device, node, and service values', () => {
    const user = parseUserIdentity({
      identityVersion: 1, kind: 'user', userId: 'user_alpha', createdAt: initialTime,
      lifecycle: 'active', revocationEpoch: 0,
    })
    const device = parseDeviceIdentity({
      identityVersion: 1, kind: 'device', deviceId: 'device_mobile', userId: 'user_alpha',
      createdAt: initialTime, expiresAt: expiryTime, lifecycle: 'active', revocationEpoch: 0,
    })
    const node = parseNodeIdentity(nodeRecord())
    const service = parseServiceIdentity({
      identityVersion: 1, kind: 'service', serviceId: 'service_gateway', profile: 'gateway',
      fingerprint: fingerprint(9), keyGeneration: 1, enrolledAt: initialTime,
      credentialExpiresAt: expiryTime, lifecycle: 'active', revocationEpoch: 0,
    })

    for (const value of [user, device, node, service]) {
      expect(Object.isFrozen(value)).toBe(true)
      expect(JSON.parse(JSON.stringify(value))).toEqual(value)
    }
    expect(identityStateAt(device, expiryTime)).toBe('expired')
    expect(identityStateAt(node, laterTime)).toBe('active')
    expect(service.profile).toBe('gateway')
  })

  it('fails unknown versions and private, credential, location, dsh, and authority fields closed', () => {
    expectValidation(() => parseUserIdentity({
      identityVersion: 7, kind: 'user', userId: 'user_alpha', createdAt: initialTime,
      lifecycle: 'active', revocationEpoch: 0,
    }), 'unsupported-version')
    const error = expectValidation(() => parseNodeIdentity({
      ...nodeRecord(), privateKey: 'PRIVATE_KEY_SENTINEL', hostname: 'PRIVATE_HOST_SENTINEL',
      endpoint: 'PRIVATE_ENDPOINT_SENTINEL', certificate: 'PRIVATE_CERT_SENTINEL',
      workspacePath: 'PRIVATE_PATH_SENTINEL', dshSession: 'PRIVATE_SESSION_SENTINEL',
      grant: 'PRIVATE_GRANT_SENTINEL', provider: 'PRIVATE_PROVIDER_SENTINEL',
    }))
    expect(JSON.stringify(error)).not.toContain('PRIVATE')
    expectValidation(() => parseUserIdentity({
      identityVersion: 1, kind: 'user', userId: 'user_alpha', createdAt: initialTime,
      lifecycle: 'active', revocationEpoch: 0, issuerSubject: 'PRIVATE_SUBJECT_SENTINEL',
    }))
    expectValidation(() => parseNodeIdentity(nodeRecord({
      credentialExpiresAt: '2026-08-21T12:00:00.001Z',
    })))
  })

  it('revokes identities only at a strictly increasing epoch and keeps device scope independent', () => {
    const user = parseUserIdentity({
      identityVersion: 1, kind: 'user', userId: 'user_alpha', createdAt: initialTime,
      lifecycle: 'active', revocationEpoch: 3,
    })
    const device = parseDeviceIdentity({
      identityVersion: 1, kind: 'device', deviceId: 'device_mobile', userId: user.userId,
      createdAt: initialTime, expiresAt: expiryTime, lifecycle: 'active', revocationEpoch: 2,
    })
    const revoked = revokeIdentity(device, 4, laterTime)
    expect(revoked).toMatchObject({ lifecycle: 'revoked', revocationEpoch: 4 })
    expect(identityStateAt(revoked, laterTime)).toBe('revoked')
    expect(user).toMatchObject({ lifecycle: 'active', revocationEpoch: 3 })
    expectTransition(() => revokeIdentity(revoked, 4, laterTime), 'stale-revocation')
    expectTransition(() => revokeIdentity(revoked, 1, laterTime), 'stale-revocation')
  })

  it('rotates service records only within one distinct profile and generation', () => {
    const service = parseServiceIdentity({
      identityVersion: 1, kind: 'service', serviceId: 'service_gateway', profile: 'gateway',
      fingerprint: fingerprint(9), keyGeneration: 1, enrolledAt: initialTime,
      credentialExpiresAt: expiryTime, lifecycle: 'active', revocationEpoch: 2,
    })
    const rotated = rotateServiceIdentity(service, {
      ...service,
      fingerprint: fingerprint(10),
      keyGeneration: 2,
      credentialExpiresAt: '2026-08-20T14:00:00.000Z',
    }, laterTime)
    expect(rotated).toMatchObject({ profile: 'gateway', keyGeneration: 2 })
    expectTransition(() => rotateServiceIdentity(rotated, {
      ...rotated,
      profile: 'knowledge',
      fingerprint: fingerprint(11),
      keyGeneration: 3,
    }, laterTime), 'invalid-record')
  })
})

describe('@paios/identity node-local enrollment', () => {
  it('enrolls once with exact proof, separate fingerprint confirmation, and a retained local key', () => {
    const { enrollment, keys } = harness()
    const offer = enrollment.startEnrollment(60_000)
    expect(offer).toMatchObject({
      pairingProof: 'pairing-proof-0001', fingerprint: fingerprint(1),
    })
    expect(enrollment.snapshot).toMatchObject({ state: 'pairing', fingerprint: fingerprint(1) })
    expect(JSON.stringify(enrollment.snapshot)).not.toContain('pairing-proof')

    const identity = enrollment.completeEnrollment({
      pairingProof: offer.pairingProof,
      confirmedFingerprint: offer.fingerprint,
      authenticatedConfirmation: true,
      identity: nodeRecord(),
    })
    expect(identity.nodeId).toBe('node_alpha')
    expect(enrollment.snapshot).toEqual({ state: 'enrolled', identity })
    expect(keys.live).toEqual(new Set([1]))
    expectTransition(() => enrollment.completeEnrollment({
      pairingProof: offer.pairingProof,
      confirmedFingerprint: offer.fingerprint,
      authenticatedConfirmation: true,
      identity: nodeRecord(),
    }), 'invalid-state')
  })

  it('consumes and destroys pending identity on wrong proof or fingerprint and on timeout', () => {
    const wrongProof = harness()
    const proofOffer = wrongProof.enrollment.startEnrollment(60_000)
    expectTransition(() => wrongProof.enrollment.completeEnrollment({
      pairingProof: 'pairing-proof-wrong', confirmedFingerprint: proofOffer.fingerprint,
      authenticatedConfirmation: true, identity: nodeRecord(),
    }), 'invalid-proof')
    expect(wrongProof.enrollment.snapshot).toEqual({ state: 'unenrolled' })
    expect(wrongProof.keys.destroyed).toEqual([1])

    const wrongFingerprint = harness()
    const fingerprintOffer = wrongFingerprint.enrollment.startEnrollment(60_000)
    expectTransition(() => wrongFingerprint.enrollment.completeEnrollment({
      pairingProof: fingerprintOffer.pairingProof, confirmedFingerprint: fingerprint(99),
      authenticatedConfirmation: true, identity: nodeRecord(),
    }), 'fingerprint-mismatch')
    expect(wrongFingerprint.keys.destroyed).toEqual([1])

    const expired = harness()
    const expiredOffer = expired.enrollment.startEnrollment(60_000)
    expired.setNow('2026-08-20T12:01:00.000Z')
    expectTransition(() => expired.enrollment.completeEnrollment({
      pairingProof: expiredOffer.pairingProof, confirmedFingerprint: expiredOffer.fingerprint,
      authenticatedConfirmation: true, identity: nodeRecord(),
    }), 'invalid-state')
    expect(expired.enrollment.snapshot).toEqual({ state: 'unenrolled' })
    expect(expired.keys.destroyed).toEqual([1])
    expectTransition(() => expired.enrollment.startEnrollment(600_001), 'invalid-record')
  })

  it('rotates only by current proof of possession and commits a distinct local generation', () => {
    const { enrollment, keys } = harness()
    const offer = enrollment.startEnrollment(60_000)
    enrollment.completeEnrollment({
      pairingProof: offer.pairingProof, confirmedFingerprint: offer.fingerprint,
      authenticatedConfirmation: true, identity: nodeRecord(),
    })
    const rotation = enrollment.startRotation()
    expect(rotation).toEqual({ fingerprint: fingerprint(2), keyGeneration: 2 })
    const rotated = enrollment.completeRotation(nodeRecord({
      fingerprint: rotation.fingerprint,
      keyGeneration: rotation.keyGeneration,
      credentialExpiresAt: '2026-08-20T14:00:00.000Z',
    }))
    expect(rotated.keyGeneration).toBe(2)
    expect(keys.live).toEqual(new Set([2]))
    expect(keys.destroyed).toEqual([1])

    keys.possession = false
    expectTransition(() => enrollment.startRotation(), 'possession-failed')
    expect(keys.live).toEqual(new Set([2]))
  })

  it('fails closed after credential expiry and destroys the retained local key', () => {
    const { enrollment, keys, setNow } = harness()
    const offer = enrollment.startEnrollment(60_000)
    enrollment.completeEnrollment({
      pairingProof: offer.pairingProof, confirmedFingerprint: offer.fingerprint,
      authenticatedConfirmation: true, identity: nodeRecord(),
    })
    setNow(expiryTime)
    expect(enrollment.snapshot).toMatchObject({ state: 'expired' })
    expect(keys.live.size).toBe(0)
    expect(keys.destroyed).toEqual([1])
    expectTransition(() => enrollment.startRotation(), 'credential-expired')
  })

  it('applies monotonic revocation, destroys key state, and rejects rollback', () => {
    const { enrollment, keys } = harness()
    const offer = enrollment.startEnrollment(60_000)
    enrollment.completeEnrollment({
      pairingProof: offer.pairingProof, confirmedFingerprint: offer.fingerprint,
      authenticatedConfirmation: true, identity: nodeRecord(),
    })
    const revoked = enrollment.revoke(2, laterTime)
    expect(revoked).toMatchObject({ lifecycle: 'revoked', revocationEpoch: 2 })
    expect(enrollment.snapshot).toEqual({ state: 'revoked', identity: revoked })
    expect(keys.live.size).toBe(0)
    expectTransition(() => enrollment.revoke(2, laterTime), 'stale-revocation')
    expectTransition(() => enrollment.revoke(1, laterTime), 'stale-revocation')
  })
})
