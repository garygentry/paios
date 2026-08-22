// M9.3 — a throwaway in-harness OpenID Connect issuer (see
// plans/m9.3-oidc-user-device-sessions.md).
//
// A deterministic, loopback, dependency-free issuer implementing the real parts of
// the Authorization-Code + PKCE (S256) ceremony: an authorize endpoint that binds a
// single-use code to a code_challenge, and a token endpoint that verifies
// S256(code_verifier) == code_challenge and returns an ed25519-signed id_token (a
// compact EdDSA JWT carrying iss/sub/aud/iat/exp/nonce). It models "the user is
// logged into the configured IdP" by holding one authenticated subject.
//
// The substance is real: a real PKCE challenge/verifier, a single-use code, a real
// ed25519-signed token the gateway verifies. It is the throwaway-issuer analogue of
// the M8 throwaway CA (real crypto, generated per run, nothing tracked — rules 4, 12).
// Not a @paios/* package: like the M8 certs it is harness (rule 9).
import { makeSigner, sha256B64Url, bytesToB64Url, verifyWith, type Signer } from './ed25519.js'

export interface AuthorizeRequest {
  readonly clientId: string
  readonly redirectUri: string
  readonly codeChallenge: string
  readonly codeChallengeMethod: 'S256'
  readonly scope: string
  readonly state: string
  readonly nonce: string
}

export interface IdTokenClaims {
  readonly iss: string
  readonly sub: string
  readonly aud: string
  readonly iat: number
  readonly exp: number
  readonly nonce: string
}

export type IssuerFailure = 'invalid_request' | 'invalid_grant' | 'unsupported_challenge'

export class OidcError extends Error {
  override readonly name = 'OidcError'
  constructor(readonly code: IssuerFailure) { super(code) }
}

interface PendingCode {
  readonly codeChallenge: string
  readonly clientId: string
  readonly redirectUri: string
  readonly nonce: string
}

export interface IssuerOptions {
  readonly issuer: string
  readonly subject: string // the authenticated IdP subject (the logged-in user's `sub`)
  readonly clientId: string
  readonly redirectUri: string
  readonly nowMs: () => number
  readonly idTokenTtlMs?: number
}

/** The throwaway OIDC issuer. `authorize` → single-use code; `token` → signed id_token. */
export class OidcIssuer {
  private readonly signer: Signer = makeSigner('oidc_issuer_key')
  private readonly codes = new Map<string, PendingCode>()
  private counter = 0

  constructor(private readonly opts: IssuerOptions) {}

  /** The issuer's public signing key (base64 SPKI DER) — the gateway pins this. */
  get signingPublicKeyB64(): string { return this.signer.publicKeyB64 }
  get keyId(): string { return this.signer.keyId }
  get issuer(): string { return this.opts.issuer }

  /** Authorization endpoint: bind a single-use code to the PKCE challenge. */
  authorize(request: AuthorizeRequest): { code: string; state: string } {
    if (request.codeChallengeMethod !== 'S256') throw new OidcError('unsupported_challenge')
    if (request.clientId !== this.opts.clientId || request.redirectUri !== this.opts.redirectUri) {
      throw new OidcError('invalid_request')
    }
    this.counter += 1
    const code = `code_${this.counter}_${sha256B64Url(request.codeChallenge).slice(0, 16)}`
    this.codes.set(code, {
      codeChallenge: request.codeChallenge,
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      nonce: request.nonce,
    })
    return { code, state: request.state }
  }

  /** Token endpoint: verify PKCE, consume the code, return a signed id_token. */
  token(request: { code: string; codeVerifier: string; clientId: string; redirectUri: string }): { idToken: string } {
    const pending = this.codes.get(request.code)
    // Single-use: consume immediately (a replayed code is invalid_grant).
    if (pending) this.codes.delete(request.code)
    if (!pending || pending.clientId !== request.clientId || pending.redirectUri !== request.redirectUri) {
      throw new OidcError('invalid_grant')
    }
    // PKCE: the verifier must hash (S256) to the bound challenge.
    if (sha256B64Url(request.codeVerifier) !== pending.codeChallenge) throw new OidcError('invalid_grant')
    const iat = Math.floor(this.opts.nowMs() / 1000)
    const exp = iat + Math.floor((this.opts.idTokenTtlMs ?? 5 * 60_000) / 1000)
    const claims: IdTokenClaims = {
      iss: this.opts.issuer, sub: this.opts.subject, aud: request.clientId, iat, exp, nonce: pending.nonce,
    }
    return { idToken: this.signJwt(claims) }
  }

  private signJwt(claims: IdTokenClaims): string {
    const header = bytesToB64Url(Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT', kid: this.signer.keyId }), 'utf8'))
    const payload = bytesToB64Url(Buffer.from(JSON.stringify(claims), 'utf8'))
    const signature = this.signer.sign(`${header}.${payload}`)
    return `${header}.${payload}.${signature}`
  }
}

/**
 * Verify a compact EdDSA id_token against the issuer's pinned public key and expected
 * iss/aud/nonce/freshness. Returns the claims, or throws `OidcError('invalid_grant')`.
 * This is the gateway's relying-party check.
 */
export function verifyIdToken(
  idToken: string,
  expect: { signingPublicKeyB64: string; issuer: string; clientId: string; nonce: string; nowMs: number },
): IdTokenClaims {
  const parts = idToken.split('.')
  if (parts.length !== 3) throw new OidcError('invalid_grant')
  const [header, payload, signature] = parts as [string, string, string]
  if (!verifyWith(expect.signingPublicKeyB64, `${header}.${payload}`, signature)) throw new OidcError('invalid_grant')
  let claims: IdTokenClaims
  try { claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as IdTokenClaims }
  catch { throw new OidcError('invalid_grant') }
  const nowSec = Math.floor(expect.nowMs / 1000)
  if (claims.iss !== expect.issuer || claims.aud !== expect.clientId || claims.nonce !== expect.nonce
    || typeof claims.sub !== 'string' || claims.exp <= nowSec) {
    throw new OidcError('invalid_grant')
  }
  return claims
}
