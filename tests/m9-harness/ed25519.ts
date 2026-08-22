// M9.3 — a tiny ed25519 signing helper over node:crypto (the primitive the node
// harness already uses: generateKeyPairSync('ed25519') + sha256). Centralizes the
// throwaway signing material for the OIDC issuer's id_token, the gateway's caller
// assertion, and the node's self-issued grant. Private keys stay in their owning
// process; only the base64(SPKI-DER) PUBLIC key crosses a boundary (rule 4).
import { createHash, createPublicKey, generateKeyPairSync, type KeyObject, randomBytes, sign, verify } from 'node:crypto'

export interface Signer {
  readonly keyId: string
  readonly publicKeyB64: string // base64(SPKI DER) — safe to share/pin
  /** Sign a canonical string, returning a base64url signature (the SIGNATURE shape). */
  sign(canonical: string): string
}

/** Mint a throwaway ed25519 signer with a stable key id. */
export function makeSigner(keyId: string): Signer {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const publicKeyB64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  return {
    keyId,
    publicKeyB64,
    sign: (canonical: string) => bytesToB64Url(sign(null, Buffer.from(canonical, 'utf8'), privateKey)),
  }
}

/** Verify a base64url signature over a canonical string against a base64(SPKI-DER) key. */
export function verifyWith(publicKeyB64: string, canonical: string, signatureB64Url: string): boolean {
  try {
    const publicKey = publicKeyFromB64(publicKeyB64)
    return verify(null, Buffer.from(canonical, 'utf8'), publicKey, b64UrlToBytes(signatureB64Url))
  } catch {
    return false
  }
}

/** A @paios/capability `SignatureVerifier` bound to a set of pinned public keys by key id. */
export function verifierFor(keys: Readonly<Record<string, string>>): { verify(keyId: string, canonical: string, signature: string): boolean } {
  return {
    verify: (keyId, canonical, signature) => {
      const publicKeyB64 = keys[keyId]
      return publicKeyB64 !== undefined && verifyWith(publicKeyB64, canonical, signature)
    },
  }
}

export function sha256B64Url(value: string): string {
  return bytesToB64Url(createHash('sha256').update(value, 'utf8').digest())
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString('base64url')
}

export function bytesToB64Url(bytes: Buffer): string {
  return bytes.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64UrlToBytes(value: string): Buffer {
  return Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
}

function publicKeyFromB64(publicKeyB64: string): KeyObject {
  return createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' })
}
