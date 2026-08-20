import { z, type ZodType } from 'zod'

export const IDENTITY_VERSION = 1 as const

export const IDENTITY_LIMITS = Object.freeze({
  idCharacters: 128,
  validationIssues: 16,
  validationPathSegments: 8,
  pairingProofCharacters: 128,
  pairingTtlMilliseconds: 10 * 60 * 1000,
  credentialLifetimeMilliseconds: 24 * 60 * 60 * 1000,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const FINGERPRINT = /^sha256:[a-f0-9]{64}$/
const PAIRING_PROOF = /^[A-Za-z0-9_-]{16,128}$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

const identityVersionSchema = z.literal(IDENTITY_VERSION)
const idSchema = z.string().regex(ID)
const fingerprintSchema = z.string().regex(FINGERPRINT)
const epochSchema = z.number().int().safe().nonnegative()
const generationSchema = z.number().int().safe().positive()
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})

const lifecycleFields = {
  lifecycle: z.enum(['active', 'revoked']),
  revocationEpoch: epochSchema,
  revokedAt: timestampSchema.optional(),
}

function validateLifecycle(
  value: { lifecycle: 'active' | 'revoked'; revocationEpoch: number; revokedAt?: string },
  context: z.RefinementCtx,
): void {
  if (value.lifecycle === 'active' && value.revokedAt !== undefined) {
    context.addIssue({ code: 'custom', path: ['revokedAt'], message: 'active identity' })
  }
  if (value.lifecycle === 'revoked' && value.revokedAt === undefined) {
    context.addIssue({ code: 'custom', path: ['revokedAt'], message: 'revoked identity' })
  }
}

const userValueSchema = z.strictObject({
  identityVersion: identityVersionSchema,
  kind: z.literal('user'),
  userId: idSchema,
  createdAt: timestampSchema,
  ...lifecycleFields,
}).superRefine((value, context) => {
  validateLifecycle(value, context)
  if (value.revokedAt !== undefined && Date.parse(value.revokedAt) < Date.parse(value.createdAt)) {
    context.addIssue({ code: 'custom', path: ['revokedAt'], message: 'invalid revocation time' })
  }
})

const deviceValueSchema = z.strictObject({
  identityVersion: identityVersionSchema,
  kind: z.literal('device'),
  deviceId: idSchema,
  userId: idSchema,
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  ...lifecycleFields,
}).superRefine((value, context) => {
  validateLifecycle(value, context)
  if (Date.parse(value.expiresAt) <= Date.parse(value.createdAt)) {
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'invalid interval' })
  }
  if (value.revokedAt !== undefined && Date.parse(value.revokedAt) < Date.parse(value.createdAt)) {
    context.addIssue({ code: 'custom', path: ['revokedAt'], message: 'invalid revocation time' })
  }
})

const nodeValueSchema = z.strictObject({
  identityVersion: identityVersionSchema,
  kind: z.literal('node'),
  nodeId: idSchema,
  fingerprint: fingerprintSchema,
  keyGeneration: generationSchema,
  enrolledAt: timestampSchema,
  credentialExpiresAt: timestampSchema,
  ...lifecycleFields,
}).superRefine((value, context) => {
  validateLifecycle(value, context)
  const credentialLifetime = Date.parse(value.credentialExpiresAt) - Date.parse(value.enrolledAt)
  if (credentialLifetime <= 0
    || credentialLifetime > IDENTITY_LIMITS.credentialLifetimeMilliseconds) {
    context.addIssue({ code: 'custom', path: ['credentialExpiresAt'], message: 'invalid interval' })
  }
  if (value.revokedAt !== undefined && Date.parse(value.revokedAt) < Date.parse(value.enrolledAt)) {
    context.addIssue({ code: 'custom', path: ['revokedAt'], message: 'invalid revocation time' })
  }
})

const serviceValueSchema = z.strictObject({
  identityVersion: identityVersionSchema,
  kind: z.literal('service'),
  serviceId: idSchema,
  profile: z.enum(['gateway', 'control-plane', 'knowledge', 'enrollment-authority']),
  fingerprint: fingerprintSchema,
  keyGeneration: generationSchema,
  enrolledAt: timestampSchema,
  credentialExpiresAt: timestampSchema,
  ...lifecycleFields,
}).superRefine((value, context) => {
  validateLifecycle(value, context)
  const credentialLifetime = Date.parse(value.credentialExpiresAt) - Date.parse(value.enrolledAt)
  if (credentialLifetime <= 0
    || credentialLifetime > IDENTITY_LIMITS.credentialLifetimeMilliseconds) {
    context.addIssue({ code: 'custom', path: ['credentialExpiresAt'], message: 'invalid interval' })
  }
  if (value.revokedAt !== undefined && Date.parse(value.revokedAt) < Date.parse(value.enrolledAt)) {
    context.addIssue({ code: 'custom', path: ['revokedAt'], message: 'invalid revocation time' })
  }
})

export const userIdentitySchema = userValueSchema.transform(value => deepFreeze(value))
export const deviceIdentitySchema = deviceValueSchema.transform(value => deepFreeze(value))
export const nodeIdentitySchema = nodeValueSchema.transform(value => deepFreeze(value))
export const serviceIdentitySchema = serviceValueSchema.transform(value => deepFreeze(value))

export type UserIdentity = z.output<typeof userIdentitySchema>
export type DeviceIdentity = z.output<typeof deviceIdentitySchema>
export type NodeIdentity = z.output<typeof nodeIdentitySchema>
export type ServiceIdentity = z.output<typeof serviceIdentitySchema>
export type PortableIdentity = UserIdentity | DeviceIdentity | NodeIdentity | ServiceIdentity
export type IdentityState = 'active' | 'expired' | 'revoked'

export type IdentityValidationFailure = 'unsupported-version' | 'invalid-value'

export interface IdentityValidationIssue {
  readonly path: readonly (string | number)[]
  readonly code: string
}

export class IdentityValidationError extends Error {
  override readonly name = 'IdentityValidationError'

  constructor(
    readonly code: IdentityValidationFailure,
    readonly issues: readonly Readonly<IdentityValidationIssue>[],
  ) {
    super(code)
    deepFreeze(issues)
  }
}

function validationError(input: unknown, error: z.ZodError): IdentityValidationError {
  const root = input !== null && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : undefined
  const code = root && Object.hasOwn(root, 'identityVersion')
    && root.identityVersion !== IDENTITY_VERSION
    ? 'unsupported-version'
    : 'invalid-value'
  const issues = error.issues.slice(0, IDENTITY_LIMITS.validationIssues).map(issue => deepFreeze({
    path: deepFreeze(issue.path.slice(0, IDENTITY_LIMITS.validationPathSegments)
      .map(segment => typeof segment === 'symbol' ? String(segment) : segment)),
    code: issue.code,
  }))
  return new IdentityValidationError(code, deepFreeze(issues))
}

function parse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) throw validationError(input, result.error)
  return result.data
}

export const parseUserIdentity = (input: unknown): UserIdentity => parse(userIdentitySchema, input)
export const parseDeviceIdentity = (input: unknown): DeviceIdentity => (
  parse(deviceIdentitySchema, input)
)
export const parseNodeIdentity = (input: unknown): NodeIdentity => parse(nodeIdentitySchema, input)
export const parseServiceIdentity = (input: unknown): ServiceIdentity => (
  parse(serviceIdentitySchema, input)
)

export function identityStateAt(identity: PortableIdentity, now: string): IdentityState {
  const at = parse(timestampSchema, now)
  if (identity.lifecycle === 'revoked') return 'revoked'
  if (identity.kind === 'device' && Date.parse(identity.expiresAt) <= Date.parse(at)) return 'expired'
  if ((identity.kind === 'node' || identity.kind === 'service')
    && Date.parse(identity.credentialExpiresAt) <= Date.parse(at)) return 'expired'
  return 'active'
}

type RevocableIdentity = UserIdentity | DeviceIdentity | NodeIdentity | ServiceIdentity

export function revokeIdentity<T extends RevocableIdentity>(
  identity: T,
  revocationEpoch: number,
  revokedAt: string,
): T {
  parse(timestampSchema, revokedAt)
  if (!Number.isSafeInteger(revocationEpoch) || revocationEpoch <= identity.revocationEpoch) {
    throw new IdentityTransitionError('stale-revocation')
  }
  const candidate = {
    ...identity,
    lifecycle: 'revoked' as const,
    revocationEpoch,
    revokedAt,
  }
  switch (candidate.kind) {
    case 'user': return parseUserIdentity(candidate) as T
    case 'device': return parseDeviceIdentity(candidate) as T
    case 'node': return parseNodeIdentity(candidate) as T
    case 'service': return parseServiceIdentity(candidate) as T
  }
}

export function rotateServiceIdentity(
  current: ServiceIdentity,
  next: unknown,
  now: string,
): ServiceIdentity {
  if (identityStateAt(current, now) !== 'active') {
    throw new IdentityTransitionError('credential-expired')
  }
  const candidate = parseServiceIdentity(next)
  if (candidate.lifecycle !== 'active'
    || candidate.serviceId !== current.serviceId
    || candidate.profile !== current.profile
    || candidate.fingerprint === current.fingerprint
    || candidate.keyGeneration !== current.keyGeneration + 1
    || candidate.enrolledAt !== current.enrolledAt
    || candidate.revocationEpoch < current.revocationEpoch
    || identityStateAt(candidate, now) !== 'active') {
    throw new IdentityTransitionError('invalid-record')
  }
  return candidate
}

export interface LocalKey<KeyHandle> {
  readonly handle: KeyHandle
  readonly publicKey: Uint8Array
}

export interface LocalKeyOwner<KeyHandle> {
  generate(profile: 'node'): LocalKey<KeyHandle>
  provePossession(handle: KeyHandle): boolean
  destroy(handle: KeyHandle): void
}

export interface EnrollmentDependencies<KeyHandle> {
  readonly now: () => string
  readonly generatePairingProof: () => string
  readonly digestPairingProof: (proof: string) => string
  readonly verifyPairingProof: (proof: string, digest: string) => boolean
  readonly fingerprintPublicKey: (publicKey: Uint8Array) => string
  readonly keys: LocalKeyOwner<KeyHandle>
}

export interface PairingOffer {
  readonly pairingProof: string
  readonly fingerprint: string
  readonly expiresAt: string
}

export interface RotationOffer {
  readonly fingerprint: string
  readonly keyGeneration: number
}

export type NodeEnrollmentSnapshot =
  | Readonly<{ state: 'unenrolled' }>
  | Readonly<{ state: 'pairing'; fingerprint: string; expiresAt: string }>
  | Readonly<{ state: 'enrolled'; identity: NodeIdentity }>
  | Readonly<{ state: 'expired'; identity: NodeIdentity }>
  | Readonly<{ state: 'revoked'; identity: NodeIdentity }>

export type IdentityTransitionCode =
  | 'invalid-state'
  | 'invalid-proof'
  | 'fingerprint-mismatch'
  | 'confirmation-required'
  | 'invalid-record'
  | 'credential-expired'
  | 'possession-failed'
  | 'stale-revocation'

export class IdentityTransitionError extends Error {
  override readonly name = 'IdentityTransitionError'

  constructor(readonly code: IdentityTransitionCode) {
    super(code)
  }
}

interface PendingKey<KeyHandle> {
  readonly handle: KeyHandle
  readonly fingerprint: string
}

interface PairingState<KeyHandle> extends PendingKey<KeyHandle> {
  readonly proofDigest: string
  readonly expiresAt: string
}

export class NodeEnrollment<KeyHandle> {
  private current?: { identity: NodeIdentity; key: PendingKey<KeyHandle> }
  private pairing?: PairingState<KeyHandle>
  private rotation?: PendingKey<KeyHandle>
  private terminal?: NodeIdentity

  constructor(private readonly dependencies: EnrollmentDependencies<KeyHandle>) {}

  get snapshot(): NodeEnrollmentSnapshot {
    this.refreshExpiry()
    if (this.pairing) {
      return deepFreeze({
        state: 'pairing' as const,
        fingerprint: this.pairing.fingerprint,
        expiresAt: this.pairing.expiresAt,
      })
    }
    if (this.current) return deepFreeze({ state: 'enrolled' as const, identity: this.current.identity })
    if (this.terminal) {
      return deepFreeze({
        state: this.terminal.lifecycle === 'revoked' ? 'revoked' as const : 'expired' as const,
        identity: this.terminal,
      })
    }
    return deepFreeze({ state: 'unenrolled' as const })
  }

  startEnrollment(ttlMilliseconds: number): PairingOffer {
    this.refreshExpiry()
    if (this.pairing || this.current || this.rotation) {
      throw new IdentityTransitionError('invalid-state')
    }
    if (!Number.isSafeInteger(ttlMilliseconds)
      || ttlMilliseconds <= 0
      || ttlMilliseconds > IDENTITY_LIMITS.pairingTtlMilliseconds) {
      throw new IdentityTransitionError('invalid-record')
    }
    const now = this.nowMilliseconds()
    const proof = this.dependencies.generatePairingProof()
    if (!PAIRING_PROOF.test(proof)
      || proof.length > IDENTITY_LIMITS.pairingProofCharacters) {
      throw new IdentityTransitionError('invalid-proof')
    }
    const key = this.dependencies.keys.generate('node')
    try {
      const fingerprint = this.validateFingerprint(
        this.dependencies.fingerprintPublicKey(key.publicKey),
      )
      const expiresAt = new Date(now + ttlMilliseconds).toISOString()
      this.pairing = {
        handle: key.handle,
        fingerprint,
        proofDigest: this.dependencies.digestPairingProof(proof),
        expiresAt,
      }
      return deepFreeze({ pairingProof: proof, fingerprint, expiresAt })
    } catch (error) {
      this.dependencies.keys.destroy(key.handle)
      throw error
    }
  }

  completeEnrollment(input: {
    readonly pairingProof: string
    readonly confirmedFingerprint: string
    readonly authenticatedConfirmation: true
    readonly identity: unknown
  }): NodeIdentity {
    this.refreshExpiry()
    const pairing = this.pairing
    if (!pairing) throw new IdentityTransitionError('invalid-state')
    this.pairing = undefined
    try {
      if (!this.dependencies.verifyPairingProof(input.pairingProof, pairing.proofDigest)) {
        throw new IdentityTransitionError('invalid-proof')
      }
      if (input.confirmedFingerprint !== pairing.fingerprint) {
        throw new IdentityTransitionError('fingerprint-mismatch')
      }
      if (input.authenticatedConfirmation !== true) {
        throw new IdentityTransitionError('confirmation-required')
      }
      const identity = parseNodeIdentity(input.identity)
      if (identity.lifecycle !== 'active'
        || identity.fingerprint !== pairing.fingerprint
        || identity.keyGeneration !== 1
        || identity.nodeId === this.terminal?.nodeId
        || identity.revocationEpoch <= (this.terminal?.revocationEpoch ?? -1)
        || identityStateAt(identity, this.dependencies.now()) !== 'active') {
        throw new IdentityTransitionError('invalid-record')
      }
      this.terminal = undefined
      this.current = { identity, key: pairing }
      return identity
    } catch (error) {
      this.dependencies.keys.destroy(pairing.handle)
      throw error
    }
  }

  cancelEnrollment(): void {
    const pairing = this.pairing
    if (!pairing) throw new IdentityTransitionError('invalid-state')
    this.pairing = undefined
    this.dependencies.keys.destroy(pairing.handle)
  }

  startRotation(): RotationOffer {
    this.requireCurrent()
    if (this.rotation) throw new IdentityTransitionError('invalid-state')
    const current = this.current!
    if (!this.dependencies.keys.provePossession(current.key.handle)) {
      throw new IdentityTransitionError('possession-failed')
    }
    const generated = this.dependencies.keys.generate('node')
    try {
      const fingerprint = this.validateFingerprint(
        this.dependencies.fingerprintPublicKey(generated.publicKey),
      )
      this.rotation = { handle: generated.handle, fingerprint }
      return deepFreeze({
        fingerprint,
        keyGeneration: current.identity.keyGeneration + 1,
      })
    } catch (error) {
      this.dependencies.keys.destroy(generated.handle)
      throw error
    }
  }

  completeRotation(input: unknown): NodeIdentity {
    this.requireCurrent()
    const rotation = this.rotation
    if (!rotation) throw new IdentityTransitionError('invalid-state')
    this.rotation = undefined
    try {
      const identity = parseNodeIdentity(input)
      const current = this.current!
      if (identity.lifecycle !== 'active'
        || identity.nodeId !== current.identity.nodeId
        || identity.fingerprint !== rotation.fingerprint
        || identity.keyGeneration !== current.identity.keyGeneration + 1
        || identity.revocationEpoch < current.identity.revocationEpoch
        || identity.enrolledAt !== current.identity.enrolledAt
        || identityStateAt(identity, this.dependencies.now()) !== 'active') {
        throw new IdentityTransitionError('invalid-record')
      }
      this.dependencies.keys.destroy(current.key.handle)
      this.current = { identity, key: rotation }
      return identity
    } catch (error) {
      this.dependencies.keys.destroy(rotation.handle)
      throw error
    }
  }

  cancelRotation(): void {
    if (!this.rotation) throw new IdentityTransitionError('invalid-state')
    const rotation = this.rotation
    this.rotation = undefined
    this.dependencies.keys.destroy(rotation.handle)
  }

  revoke(revocationEpoch: number, revokedAt = this.dependencies.now()): NodeIdentity {
    this.refreshExpiry()
    const identity = this.current?.identity ?? this.terminal
    if (!identity) throw new IdentityTransitionError('invalid-state')
    const revoked = revokeIdentity(identity, revocationEpoch, revokedAt)
    this.destroyAllKeys()
    this.current = undefined
    this.terminal = revoked
    return revoked
  }

  private requireCurrent(): void {
    this.refreshExpiry()
    if (!this.current) {
      throw new IdentityTransitionError(this.terminal ? 'credential-expired' : 'invalid-state')
    }
  }

  private refreshExpiry(): void {
    const now = this.dependencies.now()
    parse(timestampSchema, now)
    if (this.pairing && Date.parse(this.pairing.expiresAt) <= Date.parse(now)) {
      const pairing = this.pairing
      this.pairing = undefined
      this.dependencies.keys.destroy(pairing.handle)
    }
    if (this.current && identityStateAt(this.current.identity, now) === 'expired') {
      const expired = this.current.identity
      this.destroyAllKeys()
      this.current = undefined
      this.terminal = expired
    }
  }

  private destroyAllKeys(): void {
    if (this.pairing) this.dependencies.keys.destroy(this.pairing.handle)
    if (this.rotation) this.dependencies.keys.destroy(this.rotation.handle)
    if (this.current) this.dependencies.keys.destroy(this.current.key.handle)
    this.pairing = undefined
    this.rotation = undefined
  }

  private nowMilliseconds(): number {
    const now = this.dependencies.now()
    parse(timestampSchema, now)
    return Date.parse(now)
  }

  private validateFingerprint(value: string): string {
    const result = fingerprintSchema.safeParse(value)
    if (!result.success) throw new IdentityTransitionError('invalid-record')
    return result.data
  }
}
