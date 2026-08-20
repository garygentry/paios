import { createHash } from 'node:crypto'
import { createServer, type Server, type TLSSocket, type TlsOptions } from 'node:tls'
import type { NodeIdentity, ServiceIdentity } from '@paios/identity'
import {
  PROTOCOL_VERSION,
  parseProtocolCommand,
  parseProtocolError,
  parseProtocolEvent,
  parseProtocolNode,
  parseProtocolSession,
  parseProtocolWorkspace,
} from '@paios/protocol'
import { z, type ZodType } from 'zod'

export const TRANSPORT_VERSION = 1 as const
export const TRANSPORT_LIMITS = Object.freeze({
  frameBytes: 128 * 1024,
  handshakeBytes: 4 * 1024,
  framesPerConnection: 16,
  validationIssues: 16,
  validationPathSegments: 8,
  revocations: 256,
  roots: 2,
  nonceCharacters: 128,
  connectionIdCharacters: 128,
  clockSkewMilliseconds: 60_000,
  nodeCredentialLifetimeMilliseconds: 24 * 60 * 60 * 1000,
  gatewayCredentialLifetimeMilliseconds: 8 * 60 * 60 * 1000,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const FINGERPRINT = /^sha256:[a-f0-9]{64}$/
const NONCE = /^[A-Za-z0-9_-]{16,128}$/
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const idSchema = z.string().regex(ID)
const fingerprintSchema = z.string().regex(FINGERPRINT)
const generationSchema = z.number().int().safe().positive()
const epochSchema = z.number().int().safe().nonnegative()
const timeSchema = z.string().regex(UTC).refine(value => {
  const at = Date.parse(value)
  return Number.isFinite(at) && new Date(at).toISOString() === value
})

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type TransportFailureCode =
  | 'unsupported-version' | 'invalid-value' | 'unauthenticated'
  | 'wrong-profile' | 'wrong-audience' | 'identity-mismatch'
  | 'untrusted-issuer' | 'credential-expired' | 'revoked'
  | 'stale-revocation' | 'revocation-rollback' | 'trust-rollback'
  | 'no-common-protocol' | 'malformed-frame' | 'frame-too-large'
  | 'handshake-timeout' | 'connection-closed'

export class TransportError extends Error {
  override readonly name = 'TransportError'
  constructor(readonly code: TransportFailureCode) { super(code) }
}

function parsed<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) {
    const version = input && typeof input === 'object'
      && 'transportVersion' in input
      && (input as { transportVersion?: unknown }).transportVersion !== TRANSPORT_VERSION
    throw new TransportError(version ? 'unsupported-version' : 'invalid-value')
  }
  return result.data
}

const certificateViewValueSchema = z.strictObject({
  transportVersion: z.literal(TRANSPORT_VERSION),
  profile: z.enum(['node@1', 'service.gateway@1']),
  principalId: idSchema,
  keyGeneration: generationSchema,
  fingerprint: fingerprintSchema,
  issuerKeyId: idSchema,
  audience: idSchema,
  notBefore: timeSchema,
  notAfter: timeSchema,
}).superRefine((value, context) => {
  const lifetime = Date.parse(value.notAfter) - Date.parse(value.notBefore)
  const maximum = value.profile === 'node@1'
    ? TRANSPORT_LIMITS.nodeCredentialLifetimeMilliseconds
    : TRANSPORT_LIMITS.gatewayCredentialLifetimeMilliseconds
  if (lifetime <= 0 || lifetime > maximum) {
    context.addIssue({ code: 'custom', path: ['notAfter'], message: 'invalid interval' })
  }
})

export const certificateViewSchema = certificateViewValueSchema.transform(deepFreeze)
export type CertificateView = z.output<typeof certificateViewSchema>
export const parseCertificateView = (input: unknown): CertificateView => parsed(certificateViewSchema, input)

const trustRootSchema = z.strictObject({ keyId: idSchema, fingerprint: fingerprintSchema })
const trustBundleValueSchema = z.strictObject({
  transportVersion: z.literal(TRANSPORT_VERSION),
  trustDomainId: idSchema,
  generation: generationSchema,
  active: trustRootSchema,
  retiring: trustRootSchema.optional(),
}).superRefine((value, context) => {
  if (value.retiring?.keyId === value.active.keyId
    || value.retiring?.fingerprint === value.active.fingerprint) {
    context.addIssue({ code: 'custom', path: ['retiring'], message: 'duplicate root' })
  }
})
export const trustBundleSchema = trustBundleValueSchema.transform(deepFreeze)
export type TrustBundle = z.output<typeof trustBundleSchema>
export const parseTrustBundle = (input: unknown): TrustBundle => parsed(trustBundleSchema, input)

const revokedIdentitySchema = z.strictObject({
  kind: z.enum(['node', 'service']),
  principalId: idSchema,
  keyGeneration: generationSchema,
})
const revocationStatusValueSchema = z.strictObject({
  transportVersion: z.literal(TRANSPORT_VERSION),
  trustDomainId: idSchema,
  signerKeyId: idSchema,
  epoch: epochSchema,
  issuedAt: timeSchema,
  nextUpdate: timeSchema,
  revoked: z.array(revokedIdentitySchema).max(TRANSPORT_LIMITS.revocations),
  signature: z.string().regex(/^[A-Za-z0-9_-]{16,512}$/),
}).superRefine((value, context) => {
  if (Date.parse(value.nextUpdate) <= Date.parse(value.issuedAt)) {
    context.addIssue({ code: 'custom', path: ['nextUpdate'], message: 'invalid interval' })
  }
  const keys = value.revoked.map(item => `${item.kind}:${item.principalId}:${item.keyGeneration}`)
  if (keys.some((key, index) => index > 0 && keys[index - 1]! >= key)) {
    context.addIssue({ code: 'custom', path: ['revoked'], message: 'not sorted unique' })
  }
})
export const revocationStatusSchema = revocationStatusValueSchema.transform(deepFreeze)
export type RevocationStatus = z.output<typeof revocationStatusSchema>
export const parseRevocationStatus = (input: unknown): RevocationStatus => (
  parsed(revocationStatusSchema, input)
)

function canonicalStatus(status: RevocationStatus): string {
  const { signature: _signature, ...unsigned } = status
  return JSON.stringify(unsigned)
}

export interface StatusSignatureVerifier {
  verify(signerKeyId: string, canonicalValue: string, signature: string): boolean
}

export class TransportTrustState {
  private bundle?: TrustBundle
  private status?: RevocationStatus
  private statusDigest?: string

  constructor(private readonly signatures: StatusSignatureVerifier) {}

  get trustBundle(): TrustBundle | undefined { return this.bundle }
  get revocationStatus(): RevocationStatus | undefined { return this.status }

  acceptTrustBundle(input: unknown): TrustBundle {
    const next = parseTrustBundle(input)
    if (this.bundle && next.generation <= this.bundle.generation) {
      throw new TransportError('trust-rollback')
    }
    if (this.bundle) {
      const priorIds = new Set([this.bundle.active.keyId, this.bundle.retiring?.keyId])
      if (!priorIds.has(next.active.keyId) && !priorIds.has(next.retiring?.keyId)) {
        throw new TransportError('untrusted-issuer')
      }
    }
    this.bundle = next
    return next
  }

  acceptRevocationStatus(input: unknown, now: string): RevocationStatus {
    const next = parseRevocationStatus(input)
    const bundle = this.requireBundle()
    const nowMs = validTime(now)
    if (next.trustDomainId !== bundle.trustDomainId
      || !this.trustedKeyIds(bundle).has(next.signerKeyId)
      || !this.signatures.verify(next.signerKeyId, canonicalStatus(next), next.signature)) {
      throw new TransportError('untrusted-issuer')
    }
    if (Date.parse(next.issuedAt) > nowMs + TRANSPORT_LIMITS.clockSkewMilliseconds
      || Date.parse(next.nextUpdate) < nowMs) {
      throw new TransportError('stale-revocation')
    }
    const digest = createHash('sha256').update(canonicalStatus(next)).digest('hex')
    if (this.status && next.epoch < this.status.epoch) {
      throw new TransportError('revocation-rollback')
    }
    if (this.status && next.epoch === this.status.epoch && digest !== this.statusDigest) {
      throw new TransportError('revocation-rollback')
    }
    this.status = next
    this.statusDigest = digest
    return next
  }

  validateFresh(now: string): { bundle: TrustBundle; status: RevocationStatus } {
    const bundle = this.requireBundle()
    const status = this.status
    if (!status || Date.parse(status.nextUpdate) < validTime(now)) {
      throw new TransportError('stale-revocation')
    }
    return { bundle, status }
  }

  private requireBundle(): TrustBundle {
    if (!this.bundle) throw new TransportError('untrusted-issuer')
    return this.bundle
  }

  private trustedKeyIds(bundle: TrustBundle): Set<string | undefined> {
    return new Set([bundle.active.keyId, bundle.retiring?.keyId])
  }
}

export interface TransportIdentityContext {
  readonly transportVersion: 1
  readonly peerKind: 'node' | 'service'
  readonly peerProfile: 'node@1' | 'service.gateway@1'
  readonly peerId: string
  readonly peerKeyGeneration: number
  readonly destinationNodeId: string
  readonly trustBundleGeneration: number
  readonly revocationEpoch: number
  readonly certificateExpiresAt: string
  readonly connectionId: string
}

export function validateGatewayPeer(input: {
  readonly certificate: unknown
  readonly identity: ServiceIdentity
  readonly destinationNodeId: string
  readonly connectionId: string
  readonly now: string
  readonly trust: TransportTrustState
}): Readonly<TransportIdentityContext> {
  const certificate = parseCertificateView(input.certificate)
  const { bundle, status } = input.trust.validateFresh(input.now)
  validateConnectionId(input.connectionId)
  if (certificate.profile !== 'service.gateway@1' || input.identity.profile !== 'gateway') {
    throw new TransportError('wrong-profile')
  }
  if (certificate.audience !== input.destinationNodeId) throw new TransportError('wrong-audience')
  validateIssuer(certificate, bundle)
  validateCertificateTime(certificate, input.now)
  if (input.identity.lifecycle !== 'active'
    || certificate.principalId !== input.identity.serviceId
    || certificate.keyGeneration !== input.identity.keyGeneration
    || certificate.fingerprint !== input.identity.fingerprint
    || Date.parse(input.identity.credentialExpiresAt) <= validTime(input.now)) {
    throw new TransportError('identity-mismatch')
  }
  checkRevoked(status, 'service', certificate.principalId, certificate.keyGeneration)
  return deepFreeze({
    transportVersion: 1,
    peerKind: 'service',
    peerProfile: certificate.profile,
    peerId: certificate.principalId,
    peerKeyGeneration: certificate.keyGeneration,
    destinationNodeId: input.destinationNodeId,
    trustBundleGeneration: bundle.generation,
    revocationEpoch: status.epoch,
    certificateExpiresAt: certificate.notAfter,
    connectionId: input.connectionId,
  })
}

export function validateNodePeer(input: {
  readonly certificate: unknown
  readonly identity: NodeIdentity
  readonly intendedNodeId: string
  readonly connectionId: string
  readonly now: string
  readonly trust: TransportTrustState
}): Readonly<TransportIdentityContext> {
  const certificate = parseCertificateView(input.certificate)
  const { bundle, status } = input.trust.validateFresh(input.now)
  validateConnectionId(input.connectionId)
  if (certificate.profile !== 'node@1') throw new TransportError('wrong-profile')
  if (certificate.audience !== 'paios.node-protocol') throw new TransportError('wrong-audience')
  validateIssuer(certificate, bundle)
  validateCertificateTime(certificate, input.now)
  if (input.identity.lifecycle !== 'active'
    || certificate.principalId !== input.intendedNodeId
    || certificate.principalId !== input.identity.nodeId
    || certificate.keyGeneration !== input.identity.keyGeneration
    || certificate.fingerprint !== input.identity.fingerprint
    || Date.parse(input.identity.credentialExpiresAt) <= validTime(input.now)) {
    throw new TransportError('identity-mismatch')
  }
  checkRevoked(status, 'node', certificate.principalId, certificate.keyGeneration)
  return deepFreeze({
    transportVersion: 1,
    peerKind: 'node',
    peerProfile: certificate.profile,
    peerId: certificate.principalId,
    peerKeyGeneration: certificate.keyGeneration,
    destinationNodeId: input.intendedNodeId,
    trustBundleGeneration: bundle.generation,
    revocationEpoch: status.epoch,
    certificateExpiresAt: certificate.notAfter,
    connectionId: input.connectionId,
  })
}

function validateIssuer(certificate: CertificateView, bundle: TrustBundle): void {
  if (certificate.issuerKeyId !== bundle.active.keyId
    && certificate.issuerKeyId !== bundle.retiring?.keyId) {
    throw new TransportError('untrusted-issuer')
  }
}
function validateCertificateTime(certificate: CertificateView, now: string): void {
  const at = validTime(now)
  if (at < Date.parse(certificate.notBefore) || at >= Date.parse(certificate.notAfter)) {
    throw new TransportError('credential-expired')
  }
}
function checkRevoked(status: RevocationStatus, kind: 'node' | 'service', id: string, gen: number) {
  if (status.revoked.some(value => value.kind === kind
    && value.principalId === id && value.keyGeneration === gen)) {
    throw new TransportError('revoked')
  }
}
function validTime(value: string): number {
  if (!timeSchema.safeParse(value).success) throw new TransportError('invalid-value')
  return Date.parse(value)
}
function validateConnectionId(value: string): void {
  if (!ID.test(value)) throw new TransportError('invalid-value')
}

const handshakeValueSchema = z.strictObject({
  transportVersion: z.literal(TRANSPORT_VERSION),
  destinationNodeId: idSchema,
  peerServiceId: idSchema,
  supportedProtocolVersions: z.array(generationSchema).min(1).max(8)
    .refine(values => values.every((value, index) => index === 0 || values[index - 1]! < value)),
  nonce: z.string().regex(NONCE),
})
export const transportHandshakeSchema = handshakeValueSchema.transform(deepFreeze)
export type TransportHandshake = z.output<typeof transportHandshakeSchema>
export const parseTransportHandshake = (input: unknown): TransportHandshake => (
  parsed(transportHandshakeSchema, input)
)

export function validateHandshake(
  input: unknown,
  context: TransportIdentityContext,
): TransportHandshake {
  const value = parseTransportHandshake(input)
  if (value.destinationNodeId !== context.destinationNodeId) throw new TransportError('wrong-audience')
  if (value.peerServiceId !== context.peerId) throw new TransportError('identity-mismatch')
  if (!value.supportedProtocolVersions.includes(PROTOCOL_VERSION)) {
    throw new TransportError('no-common-protocol')
  }
  return value
}

export function encodeFrame(value: unknown, maximum = TRANSPORT_LIMITS.frameBytes): Uint8Array {
  const payload = new TextEncoder().encode(JSON.stringify(value))
  if (payload.byteLength > maximum) throw new TransportError('frame-too-large')
  const output = new Uint8Array(4 + payload.byteLength)
  new DataView(output.buffer).setUint32(0, payload.byteLength)
  output.set(payload, 4)
  return output
}

export function decodeFrame(frame: Uint8Array, maximum = TRANSPORT_LIMITS.frameBytes): unknown {
  if (frame.byteLength < 4) throw new TransportError('malformed-frame')
  const length = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0)
  if (length > maximum) throw new TransportError('frame-too-large')
  if (length !== frame.byteLength - 4) throw new TransportError('malformed-frame')
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(frame.subarray(4))) }
  catch { throw new TransportError('malformed-frame') }
}

export type PortableProtocolValue = ReturnType<
  typeof parseProtocolNode | typeof parseProtocolWorkspace | typeof parseProtocolSession
  | typeof parseProtocolCommand | typeof parseProtocolEvent | typeof parseProtocolError
>

export function parsePortableProtocolValue(kind: string, input: unknown): PortableProtocolValue {
  try {
    switch (kind) {
      case 'node': return parseProtocolNode(input)
      case 'workspace': return parseProtocolWorkspace(input)
      case 'session': return parseProtocolSession(input)
      case 'command': return parseProtocolCommand(input)
      case 'event': return parseProtocolEvent(input)
      case 'error': return parseProtocolError(input)
      default: throw new TransportError('invalid-value')
    }
  } catch (error) {
    if (error instanceof TransportError) throw error
    throw new TransportError('invalid-value')
  }
}

export interface AuthenticatedTlsListenerOptions {
  readonly tls: TlsOptions
  readonly handshakeTimeoutMilliseconds: number
  readonly authenticate: (socket: TLSSocket) => TransportIdentityContext
  readonly onAuthenticated: (socket: TLSSocket, context: TransportIdentityContext) => void
}

export function createAuthenticatedTlsListener(options: AuthenticatedTlsListenerOptions): Server {
  if (!Number.isSafeInteger(options.handshakeTimeoutMilliseconds)
    || options.handshakeTimeoutMilliseconds <= 0) throw new TransportError('invalid-value')
  const server = createServer({
    ...options.tls,
    minVersion: 'TLSv1.3',
    maxVersion: 'TLSv1.3',
    requestCert: true,
    rejectUnauthorized: true,
    handshakeTimeout: options.handshakeTimeoutMilliseconds,
  }, socket => {
    socket.setTimeout(options.handshakeTimeoutMilliseconds, () => socket.destroy())
    try {
      if (!socket.authorized) throw new TransportError('unauthenticated')
      const context = options.authenticate(socket)
      socket.setTimeout(0)
      options.onAuthenticated(socket, context)
    } catch {
      socket.destroy()
    }
  })
  server.on('connection', socket => {
    socket.setTimeout(options.handshakeTimeoutMilliseconds, () => socket.destroy())
  })
  return server
}

export function peerCertificateFingerprint(socket: TLSSocket): string {
  const certificate = socket.getPeerCertificate(true)
  if (!certificate.raw?.byteLength) throw new TransportError('unauthenticated')
  return `sha256:${createHash('sha256').update(certificate.raw).digest('hex')}`
}
