// M9.3 — the gateway's OIDC relying-party + caller-assertion minter (see
// plans/m9.3-oidc-user-device-sessions.md).
//
// Replaces the M9.2 single-user BEARER seam with the ADR-0004 browser-auth flow: the
// gateway (a confidential OIDC client / BFF) runs the Authorization-Code + PKCE (S256)
// ceremony against the throwaway issuer, verifies the ed25519 id_token, maps `sub` -> a
// paios userId, binds a @paios/identity DEVICE record (its own revocation scope), and
// establishes a browser session bound to that device. For each relayed node command it
// mints and ed25519-SIGNS a @paios/capability CallerAssertion (which the node validates
// via the shipped CapabilityAuthorizer). The gateway holds no node key and cannot forge
// a node-issued grant (ADR-0004) — it signs only the assertion.
//
// Device validity is checked at AUTH (session establishment). Revocation is ENFORCED AT
// THE NODE (rule 4): `revoke` marks the device and the relay distributes it to the node,
// which then denies `principal-revoked` even on an otherwise-valid assertion. A fresh
// re-auth for a revoked device is refused here (the gateway guard).
import {
  canonicalAssertion,
  type CallerAssertion,
} from '../../packages/capability/src/index.js'
import {
  identityStateAt,
  parseDeviceIdentity,
  revokeIdentity,
  type DeviceIdentity,
} from '../../packages/identity/src/index.js'
import { makeSigner, randomToken, sha256B64Url, type Signer } from './ed25519.js'
import { OidcIssuer, verifyIdToken } from './oidc-issuer.js'

export class GatewayAuthError extends Error {
  override readonly name = 'GatewayAuthError'
  constructor(readonly code: 'device-revoked' | 'oidc-failed') { super(code) }
}

export interface GatewayAuthOptions {
  readonly issuer: OidcIssuer
  readonly clientId: string
  readonly redirectUri: string
  readonly gatewayServiceId: string // must equal the node's TransportIdentityContext.peerId
  readonly now: string // the fixed transport window (anchors id_token + assertion validity)
  readonly assertionTtlMs: number
  readonly deviceTtlMs: number
  /** OIDC `sub` -> paios userId (single-user: a configured 1:1 mapping). */
  readonly mapSub: (sub: string) => string
}

export interface AuthenticatedSession {
  readonly userId: string
  readonly deviceId: string
}

/** The gateway's OIDC relying-party + device registry + assertion signer. */
export class GatewayAuth {
  private readonly gatewaySigner: Signer = makeSigner('gateway_assertion_key')
  private readonly devices = new Map<string, DeviceIdentity>()

  constructor(private readonly opts: GatewayAuthOptions) {}

  /** The gateway's assertion-signing public key (base64 SPKI DER) — the node pins this. */
  get assertionPublicKeyB64(): string { return this.gatewaySigner.publicKeyB64 }
  get signerKeyId(): string { return this.gatewaySigner.keyId }

  /**
   * Run the real Auth-Code + PKCE (S256) ceremony, verify the id_token, map `sub` -> a
   * paios user, and bind/validate the device record. Throws `GatewayAuthError` on a
   * revoked device or a failed OIDC exchange (e.g. a tampered token).
   */
  authenticate(deviceId: string): AuthenticatedSession {
    const codeVerifier = randomToken()
    const codeChallenge = sha256B64Url(codeVerifier)
    const nonce = randomToken()
    let claimsSub: string
    try {
      const { code } = this.opts.issuer.authorize({
        clientId: this.opts.clientId, redirectUri: this.opts.redirectUri,
        codeChallenge, codeChallengeMethod: 'S256', scope: 'openid', state: randomToken(), nonce,
      })
      const { idToken } = this.opts.issuer.token({ code, codeVerifier, clientId: this.opts.clientId, redirectUri: this.opts.redirectUri })
      const claims = verifyIdToken(idToken, {
        signingPublicKeyB64: this.opts.issuer.signingPublicKeyB64,
        issuer: this.opts.issuer.issuer, clientId: this.opts.clientId, nonce, nowMs: Date.parse(this.opts.now),
      })
      claimsSub = claims.sub
    } catch {
      throw new GatewayAuthError('oidc-failed')
    }
    const userId = this.opts.mapSub(claimsSub)

    // Bind (or reuse) the device record, then refuse a revoked/expired device.
    let device = this.devices.get(deviceId)
    if (!device) {
      device = parseDeviceIdentity({
        identityVersion: 1, kind: 'device', deviceId, userId,
        createdAt: this.opts.now,
        expiresAt: new Date(Date.parse(this.opts.now) + this.opts.deviceTtlMs).toISOString(),
        lifecycle: 'active', revocationEpoch: 0,
      })
      this.devices.set(deviceId, device)
    }
    if (identityStateAt(device, this.opts.now) !== 'active') throw new GatewayAuthError('device-revoked')
    return { userId, deviceId }
  }

  /** Revoke a device (ADR-0004 lost-device recovery). Future auth for it is refused; the
   * relay separately distributes the revocation to the node (the enforcement point). */
  revoke(deviceId: string): void {
    const device = this.devices.get(deviceId)
    if (device) this.devices.set(deviceId, revokeIdentity(device, device.revocationEpoch + 1, this.opts.now))
  }

  /** Mint + ed25519-sign a bounded CallerAssertion for one node command (ADR-0004). */
  mintAssertion(session: AuthenticatedSession, requestId: string, audienceNodeId: string): CallerAssertion {
    const issuedAt = this.opts.now
    const expiresAt = new Date(Date.parse(this.opts.now) + this.opts.assertionTtlMs).toISOString()
    const unsigned = {
      assertionVersion: 1 as const,
      userId: session.userId,
      deviceId: session.deviceId,
      gatewayServiceId: this.opts.gatewayServiceId,
      audienceNodeId,
      requestId,
      authenticatedAt: this.opts.now,
      issuedAt,
      expiresAt,
      signerKeyId: this.gatewaySigner.keyId,
      signature: 'placeholder_assertion_signature',
    } satisfies CallerAssertion
    return { ...unsigned, signature: this.gatewaySigner.sign(canonicalAssertion(unsigned)) }
  }
}
