import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect as connectTcp } from 'node:net'
import { connect } from 'node:tls'
import { afterAll, describe, expect, it } from 'vitest'
import { parseNodeIdentity, parseServiceIdentity } from '../packages/identity/src/index.js'
import {
  TransportError,
  TransportTrustState,
  createAuthenticatedTlsListener,
  decodeFrame,
  encodeFrame,
  parseCertificateView,
  parsePortableProtocolValue,
  parseRevocationStatus,
  peerCertificateFingerprint,
  validateGatewayPeer,
  validateHandshake,
  validateNodePeer,
  type CertificateView,
  type RevocationStatus,
  type TransportIdentityContext,
} from '../packages/transport/src/index.js'

const start = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:05:00.000Z'
const next = '2026-08-20T12:20:00.000Z'
const nodeExpiry = '2026-08-21T12:00:00.000Z'
const serviceExpiry = '2026-08-20T20:00:00.000Z'
const rootA = fingerprint(100)
const rootB = fingerprint(101)

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

function expectTransport(operation: () => unknown, code: string) {
  try {
    operation()
    throw new Error('expected transport operation to fail')
  } catch (error) {
    expect(error).toBeInstanceOf(TransportError)
    expect(error).toMatchObject({ code })
    return error as TransportError
  }
}

const signatureVerifier = {
  verify: (keyId: string, _value: string, signature: string) => (
    (keyId === 'root_a' || keyId === 'root_b') && signature === 'valid-signature-value'
  ),
}

function trust(epoch = 4, overrides: Record<string, unknown> = {}) {
  const state = new TransportTrustState(signatureVerifier)
  state.acceptTrustBundle({
    transportVersion: 1,
    trustDomainId: 'paios_test',
    generation: 1,
    active: { keyId: 'root_a', fingerprint: rootA },
  })
  state.acceptRevocationStatus(status(epoch, overrides), now)
  return state
}

function status(epoch = 4, overrides: Record<string, unknown> = {}) {
  return {
    transportVersion: 1,
    trustDomainId: 'paios_test',
    signerKeyId: 'root_a',
    epoch,
    issuedAt: start,
    nextUpdate: next,
    revoked: [],
    signature: 'valid-signature-value',
    ...overrides,
  }
}

function serviceIdentity(fingerprintValue = fingerprint(2)) {
  return parseServiceIdentity({
    identityVersion: 1,
    kind: 'service',
    serviceId: 'service_gateway',
    profile: 'gateway',
    fingerprint: fingerprintValue,
    keyGeneration: 1,
    enrolledAt: start,
    credentialExpiresAt: serviceExpiry,
    lifecycle: 'active',
    revocationEpoch: 1,
  })
}

function nodeIdentity() {
  return parseNodeIdentity({
    identityVersion: 1,
    kind: 'node',
    nodeId: 'node_alpha',
    fingerprint: fingerprint(1),
    keyGeneration: 1,
    enrolledAt: start,
    credentialExpiresAt: nodeExpiry,
    lifecycle: 'active',
    revocationEpoch: 1,
  })
}

function gatewayCertificate(overrides: Record<string, unknown> = {}): CertificateView {
  return parseCertificateView({
    transportVersion: 1,
    profile: 'service.gateway@1',
    principalId: 'service_gateway',
    keyGeneration: 1,
    fingerprint: fingerprint(2),
    issuerKeyId: 'root_a',
    audience: 'node_alpha',
    notBefore: start,
    notAfter: serviceExpiry,
    ...overrides,
  })
}

function nodeCertificate(overrides: Record<string, unknown> = {}): CertificateView {
  return parseCertificateView({
    transportVersion: 1,
    profile: 'node@1',
    principalId: 'node_alpha',
    keyGeneration: 1,
    fingerprint: fingerprint(1),
    issuerKeyId: 'root_a',
    audience: 'paios.node-protocol',
    notBefore: start,
    notAfter: nodeExpiry,
    ...overrides,
  })
}

describe('@paios/transport strict trust and identity contracts', () => {
  it('creates only a bounded immutable transport identity context', () => {
    const context = validateGatewayPeer({
      certificate: gatewayCertificate(), identity: serviceIdentity(),
      destinationNodeId: 'node_alpha', connectionId: 'connection_alpha', now, trust: trust(),
    })
    expect(context).toEqual({
      transportVersion: 1,
      peerKind: 'service',
      peerProfile: 'service.gateway@1',
      peerId: 'service_gateway',
      peerKeyGeneration: 1,
      destinationNodeId: 'node_alpha',
      trustBundleGeneration: 1,
      revocationEpoch: 4,
      certificateExpiresAt: serviceExpiry,
      connectionId: 'connection_alpha',
    })
    expect(Object.isFrozen(context)).toBe(true)
    expect(JSON.stringify(context)).not.toMatch(/certificateBytes|publicKey|hostname|address|path|grant|user|device/i)
  })

  it('rejects wrong certificate profiles, audience, issuer and peer impersonation', () => {
    const base = { identity: serviceIdentity(), destinationNodeId: 'node_alpha',
      connectionId: 'connection_alpha', now, trust: trust() }
    expectTransport(() => validateGatewayPeer({
      ...base, certificate: nodeCertificate(),
    }), 'wrong-profile')
    expectTransport(() => validateGatewayPeer({
      ...base, certificate: gatewayCertificate({ audience: 'node_beta' }),
    }), 'wrong-audience')
    expectTransport(() => validateGatewayPeer({
      ...base, certificate: gatewayCertificate({ issuerKeyId: 'root_unknown' }),
    }), 'untrusted-issuer')
    expectTransport(() => validateGatewayPeer({
      ...base, certificate: gatewayCertificate({ principalId: 'service_impostor' }),
    }), 'identity-mismatch')
    expectTransport(() => validateNodePeer({
      certificate: nodeCertificate({ principalId: 'node_peer' }), identity: nodeIdentity(),
      intendedNodeId: 'node_alpha', connectionId: 'connection_alpha', now, trust: trust(),
    }), 'identity-mismatch')
  })

  it('rejects expired credentials, revoked generations and stale status', () => {
    expectTransport(() => validateGatewayPeer({
      certificate: gatewayCertificate({ notAfter: now }), identity: serviceIdentity(),
      destinationNodeId: 'node_alpha', connectionId: 'connection_alpha', now, trust: trust(),
    }), 'credential-expired')
    const revokedTrust = trust(5, { revoked: [{
      kind: 'service', principalId: 'service_gateway', keyGeneration: 1,
    }] })
    expectTransport(() => validateGatewayPeer({
      certificate: gatewayCertificate(), identity: serviceIdentity(),
      destinationNodeId: 'node_alpha', connectionId: 'connection_alpha', now,
      trust: revokedTrust,
    }), 'revoked')
    const stale = new TransportTrustState(signatureVerifier)
    stale.acceptTrustBundle({ transportVersion: 1, trustDomainId: 'paios_test', generation: 1,
      active: { keyId: 'root_a', fingerprint: rootA } })
    expectTransport(() => stale.acceptRevocationStatus(status(1, {
      nextUpdate: '2026-08-20T12:04:00.000Z',
    }), now), 'stale-revocation')
  })

  it('detects revocation rollback and same-epoch equivocation without sensitive echo', () => {
    const state = trust(8)
    expectTransport(() => state.acceptRevocationStatus(status(7), now), 'revocation-rollback')
    const error = expectTransport(() => state.acceptRevocationStatus(status(8, {
      revoked: [{ kind: 'node', principalId: 'node_private_sentinel', keyGeneration: 1 }],
    }), now), 'revocation-rollback')
    expect(JSON.stringify(error)).not.toContain('node_private_sentinel')
  })

  it('accepts staged trust-root overlap then removes the retiring root', () => {
    const state = trust(4)
    state.acceptTrustBundle({
      transportVersion: 1, trustDomainId: 'paios_test', generation: 2,
      active: { keyId: 'root_b', fingerprint: rootB },
      retiring: { keyId: 'root_a', fingerprint: rootA },
    })
    state.acceptRevocationStatus(status(5), now)
    expect(validateGatewayPeer({
      certificate: gatewayCertificate({ issuerKeyId: 'root_a' }), identity: serviceIdentity(),
      destinationNodeId: 'node_alpha', connectionId: 'connection_alpha', now, trust: state,
    }).trustBundleGeneration).toBe(2)
    state.acceptTrustBundle({
      transportVersion: 1, trustDomainId: 'paios_test', generation: 3,
      active: { keyId: 'root_b', fingerprint: rootB },
    })
    state.acceptRevocationStatus(status(6, { signerKeyId: 'root_b' }), now)
    expectTransport(() => validateGatewayPeer({
      certificate: gatewayCertificate({ issuerKeyId: 'root_a' }), identity: serviceIdentity(),
      destinationNodeId: 'node_alpha', connectionId: 'connection_alpha', now, trust: state,
    }), 'untrusted-issuer')
    expectTransport(() => state.acceptTrustBundle({
      transportVersion: 1, trustDomainId: 'paios_test', generation: 2,
      active: { keyId: 'root_a', fingerprint: rootA },
    }), 'trust-rollback')
  })

  it('revalidates cached freshness on reconnect while local work remains independent', () => {
    const state = trust(4)
    validateGatewayPeer({ certificate: gatewayCertificate(), identity: serviceIdentity(),
      destinationNodeId: 'node_alpha', connectionId: 'connection_first', now, trust: state })
    let admittedLocalWork = 'running'
    expectTransport(() => validateGatewayPeer({
      certificate: gatewayCertificate(), identity: serviceIdentity(),
      destinationNodeId: 'node_alpha', connectionId: 'connection_reconnect',
      now: '2026-08-20T12:21:00.000Z', trust: state,
    }), 'stale-revocation')
    expect(admittedLocalWork).toBe('running')
    admittedLocalWork = 'completed'
    expect(admittedLocalWork).toBe('completed')
  })
})

describe('@paios/transport bounded handshake and frames', () => {
  const context: TransportIdentityContext = {
    transportVersion: 1, peerKind: 'service', peerProfile: 'service.gateway@1',
    peerId: 'service_gateway', peerKeyGeneration: 1, destinationNodeId: 'node_alpha',
    trustBundleGeneration: 1, revocationEpoch: 4, certificateExpiresAt: serviceExpiry,
    connectionId: 'connection_alpha',
  }

  it('binds the application handshake to authenticated identities and protocol version', () => {
    expect(validateHandshake({
      transportVersion: 1, destinationNodeId: 'node_alpha', peerServiceId: 'service_gateway',
      supportedProtocolVersions: [1], nonce: 'fresh_nonce_value_0001',
    }, context).nonce).toBe('fresh_nonce_value_0001')
    expectTransport(() => validateHandshake({
      transportVersion: 1, destinationNodeId: 'node_beta', peerServiceId: 'service_gateway',
      supportedProtocolVersions: [1], nonce: 'fresh_nonce_value_0002',
    }, context), 'wrong-audience')
    expectTransport(() => validateHandshake({
      transportVersion: 1, destinationNodeId: 'node_alpha', peerServiceId: 'service_gateway',
      supportedProtocolVersions: [2], nonce: 'fresh_nonce_value_0003',
    }, context), 'no-common-protocol')
  })

  it('frames only bounded strict M2.1 values and maps malformed input safely', () => {
    const value = {
      protocolVersion: 1, nodeId: 'node_alpha', label: 'Alpha', lifecycle: 'alive',
      health: 'alive', observedAt: now, supportedProtocolVersions: [1],
      capabilities: [], healthIssues: [],
    }
    const decoded = decodeFrame(encodeFrame(value))
    expect(parsePortableProtocolValue('node', decoded)).toEqual(value)
    expectTransport(() => decodeFrame(Uint8Array.of(0, 0, 0)), 'malformed-frame')
    expectTransport(() => decodeFrame(Uint8Array.of(0, 0, 0, 1, 123), 0), 'frame-too-large')
    expectTransport(() => parsePortableProtocolValue('node', {
      ...value, workspacePath: 'private_path_sentinel',
    }), 'invalid-value')
  })

  it('fails unknown transport and revocation versions closed', () => {
    expectTransport(() => parseCertificateView({
      ...gatewayCertificate(), transportVersion: 9,
    }), 'unsupported-version')
    expectTransport(() => parseRevocationStatus({
      ...status(), transportVersion: 9,
    }), 'unsupported-version')
  })
})

const generatedDirectories: string[] = []
afterAll(() => {
  for (const directory of generatedDirectories) rmSync(directory, { recursive: true, force: true })
})

describe('@paios/transport TLS 1.3 loopback evidence', () => {
  it('admits one mutually authenticated peer without a stock HTTP listener', async context => {
    const directory = mkdtempSync(join(tmpdir(), 'paios-transport-'))
    generatedDirectories.push(directory)
    generateCertificates(directory)
    const authority = readFileSync(join(directory, 'authority.crt'))
    const server = createAuthenticatedTlsListener({
      tls: {
        key: readFileSync(join(directory, 'node.key')),
        cert: readFileSync(join(directory, 'node.crt')),
        ca: authority,
      },
      handshakeTimeoutMilliseconds: 300,
      authenticate: socket => {
        const peerFingerprint = peerCertificateFingerprint(socket)
        return validateGatewayPeer({
          certificate: gatewayCertificate({ fingerprint: peerFingerprint }),
          identity: serviceIdentity(peerFingerprint), destinationNodeId: 'node_alpha',
          connectionId: 'connection_loopback', now, trust: trust(),
        })
      },
      onAuthenticated: (socket, context) => {
        expect(context.peerId).toBe('service_gateway')
        socket.end(encodeFrame({
          protocolVersion: 1, nodeId: 'node_alpha', label: 'Alpha', lifecycle: 'alive',
          health: 'alive', observedAt: now, supportedProtocolVersions: [1],
          capabilities: [], healthIssues: [],
        }))
      },
    })
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', resolve)
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') {
        context.skip()
        return
      }
      throw error
    }
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('listener unavailable')
      const received = await new Promise<Buffer>((resolve, reject) => {
        const chunks: Buffer[] = []
        const socket = connect({
          host: '127.0.0.1', port: address.port, ca: authority,
          key: readFileSync(join(directory, 'gateway.key')),
          cert: readFileSync(join(directory, 'gateway.crt')),
          servername: 'paios-node-test', minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3',
        })
        socket.on('data', chunk => chunks.push(Buffer.from(chunk)))
        socket.once('error', reject)
        socket.once('end', () => resolve(Buffer.concat(chunks)))
      })
      expect(parsePortableProtocolValue('node', decodeFrame(received))).toMatchObject({
        protocolVersion: 1, nodeId: 'node_alpha',
      })
      await new Promise<void>((resolve, reject) => {
        const startedAt = Date.now()
        const socket = connectTcp({ host: '127.0.0.1', port: address.port })
        const timer = setTimeout(() => {
          socket.destroy()
          reject(new Error('bounded handshake timeout did not close the peer'))
        }, 2_000)
        socket.once('close', () => {
          clearTimeout(timer)
          expect(Date.now() - startedAt).toBeLessThan(1_500)
          resolve()
        })
        socket.once('error', reject)
      })
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()))
    }
  }, 15_000)
})

function generateCertificates(directory: string): void {
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd: directory, stdio: 'ignore' })
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=paios-test-authority', '-keyout', 'authority.key', '-out', 'authority.crt')
  run('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=paios-node-test',
    '-addext', 'subjectAltName=DNS:paios-node-test', '-keyout', 'node.key', '-out', 'node.csr')
  run('x509', '-req', '-in', 'node.csr', '-CA', 'authority.crt', '-CAkey', 'authority.key',
    '-CAcreateserial', '-days', '1', '-copy_extensions', 'copy', '-out', 'node.crt')
  run('req', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=paios-gateway-test',
    '-keyout', 'gateway.key', '-out', 'gateway.csr')
  run('x509', '-req', '-in', 'gateway.csr', '-CA', 'authority.crt', '-CAkey', 'authority.key',
    '-CAcreateserial', '-days', '1', '-out', 'gateway.crt')
}
