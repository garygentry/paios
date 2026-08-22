// Throwaway TLS key material for the M8.1 smoke harness. Generates a trust CA
// and node leaves (plus a rogue CA + leaf for the forged/untrusted case) in an
// OS temp directory. Nothing here is ever tracked: keys/certs live only in the
// temp dir for the duration of one run and are removed by the caller.
//
// The paios `sha256:<hex>` leaf fingerprint (what `peerCertificateFingerprint`
// derives from the live TLS socket's DER cert) is computed here from the same
// DER so the listener's enrollment table binds the identical value.
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

function openssl(dir, args) {
  execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' })
}

function makeAuthority(dir, prefix, commonName) {
  openssl(dir, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', `/CN=${commonName}`, '-keyout', `${prefix}.key`, '-out', `${prefix}.crt`])
}

function makeLeaf(dir, prefix, commonName, authorityPrefix) {
  openssl(dir, ['req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${commonName}`,
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-keyout', `${prefix}.key`, '-out', `${prefix}.csr`])
  openssl(dir, ['x509', '-req', '-in', `${prefix}.csr`,
    '-CA', `${authorityPrefix}.crt`, '-CAkey', `${authorityPrefix}.key`, '-CAcreateserial',
    '-days', '1', '-copy_extensions', 'copy', '-out', `${prefix}.crt`])
}

function leafFingerprint(dir, prefix) {
  const pem = readFileSync(join(dir, `${prefix}.crt`))
  const der = new X509Certificate(pem).raw
  return `sha256:${createHash('sha256').update(der).digest('hex')}`
}

// Generates the full material set and returns absolute paths + fingerprints.
// `gateway` is a CA-signed leaf for the M8.2 `service.gateway@1` client (the
// ADR-0003 relay peer); it is additive and does not disturb the M8.1 shape.
export function generateThrowawayMaterial(dir) {
  makeAuthority(dir, 'authority', 'paios-m8-authority')
  makeAuthority(dir, 'rogue', 'paios-m8-rogue-authority')
  makeLeaf(dir, 'alpha', 'node_alpha', 'authority')
  makeLeaf(dir, 'beta', 'node_beta', 'authority')
  makeLeaf(dir, 'gateway', 'service_gateway', 'authority')
  makeLeaf(dir, 'forger', 'node_forger', 'rogue') // CA-untrusted leaf: refused at TLS

  const leaf = prefix => ({
    key: join(dir, `${prefix}.key`),
    cert: join(dir, `${prefix}.crt`),
    fingerprint: leafFingerprint(dir, prefix),
  })
  return {
    authorityCert: join(dir, 'authority.crt'),
    alpha: leaf('alpha'),
    beta: leaf('beta'),
    gateway: leaf('gateway'),
    forger: leaf('forger'),
  }
}
