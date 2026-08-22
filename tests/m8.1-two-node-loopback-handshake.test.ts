import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error — untyped harness helper (openssl throwaway material)
import { generateThrowawayMaterial } from './m8-harness/throwaway-certs.mjs'

// M8.1 — two REAL node processes complete a mutually authenticated
// paios-node-protocol@1 handshake on loopback over an actual dsh runtime, and a
// wrong-profile / forged / expired peer is refused against real I/O (mirroring
// the M2.3 / M7.4 assertions). See plans/m8.1-two-node-loopback-handshake.md.

const REGISTER = fileURLToPath(new URL('./m8-harness/register-ts.mjs', import.meta.url))
const ENTRY = fileURLToPath(new URL('./m8-harness/node-process.ts', import.meta.url))

const NOW = '2026-08-21T12:00:00.000Z'
const NOT_BEFORE = '2026-08-21T11:00:00.000Z'
const NOT_AFTER = '2026-08-21T13:00:00.000Z'
const PAST_NOT_BEFORE = '2026-08-20T11:00:00.000Z'
const PAST_NOT_AFTER = '2026-08-20T13:00:00.000Z'
const HANDSHAKE_TIMEOUT_MS = 4000

const trustBundle = {
  transportVersion: 1,
  trustDomainId: 'paios_m8',
  generation: 1,
  active: { keyId: 'root_a', fingerprint: `sha256:${'a'.repeat(64)}` },
}
const revocationStatus = {
  transportVersion: 1,
  trustDomainId: 'paios_m8',
  signerKeyId: 'root_a',
  epoch: 1,
  issuedAt: NOT_BEFORE,
  nextUpdate: NOT_AFTER,
  revoked: [],
  signature: 'valid_signature_m8_0001',
}
const trust = { signerKeyId: 'root_a', signature: 'valid_signature_m8_0001', bundle: trustBundle, status: revocationStatus }

function nodeIdentity(nodeId: string, fingerprint: string) {
  return {
    identityVersion: 1,
    kind: 'node',
    nodeId,
    fingerprint,
    keyGeneration: 1,
    enrolledAt: '2026-08-21T10:00:00.000Z',
    credentialExpiresAt: '2026-08-22T10:00:00.000Z',
    lifecycle: 'active',
    revocationEpoch: 1,
  }
}

function certificate(principalId: string, overrides: Record<string, unknown> = {}) {
  return {
    transportVersion: 1,
    profile: 'node@1',
    principalId,
    keyGeneration: 1,
    issuerKeyId: 'root_a',
    audience: 'paios.node-protocol',
    notBefore: NOT_BEFORE,
    notAfter: NOT_AFTER,
    ...overrides,
  }
}

function handshake(nodeId: string, nonce: string) {
  return {
    transportVersion: 1,
    destinationNodeId: nodeId,
    peerServiceId: nodeId,
    supportedProtocolVersions: [1],
    nonce,
  }
}

interface Material {
  authorityCert: string
  alpha: { key: string; cert: string; fingerprint: string }
  beta: { key: string; cert: string; fingerprint: string }
  forger: { key: string; cert: string; fingerprint: string }
}

let directory: string
let material: Material | undefined
let unavailable: string | undefined
const children: ChildProcess[] = []

// A bounded line reader over a child's stdout NDJSON, delivering the next line
// matching a predicate (or timing out).
class Lines {
  private readonly queue: Record<string, unknown>[] = []
  private buffer = ''
  private pending: { predicate: (line: Record<string, unknown>) => boolean; resolve: (line: Record<string, unknown>) => void } | null = null

  push(chunk: string): void {
    this.buffer += chunk
    for (;;) {
      const newline = this.buffer.indexOf('\n')
      if (newline < 0) break
      const raw = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (!raw) continue
      let value: Record<string, unknown>
      try { value = JSON.parse(raw) } catch { continue }
      if (this.pending && this.pending.predicate(value)) {
        const waiter = this.pending
        this.pending = null
        waiter.resolve(value)
      } else {
        this.queue.push(value)
      }
    }
  }

  next(predicate: (line: Record<string, unknown>) => boolean, timeoutMs = 12_000): Promise<Record<string, unknown>> {
    const index = this.queue.findIndex(predicate)
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]!)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending = null; reject(new Error('timed out waiting for a harness line')) }, timeoutMs)
      this.pending = { predicate, resolve: line => { clearTimeout(timer); resolve(line) } }
    })
  }
}

function launch(config: Record<string, unknown>): Lines {
  const child = spawn(process.execPath, ['--import', REGISTER, ENTRY, JSON.stringify(config)], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  children.push(child)
  const lines = new Lines()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => lines.push(chunk))
  return lines
}

function mat(): Material {
  if (!material) throw new Error('throwaway material unavailable')
  return material
}

function listenerConfig() {
  const m = mat()
  return {
    role: 'listener',
    self: { nodeId: 'node_alpha', label: 'Alpha' },
    tls: { keyPath: m.alpha.key, certPath: m.alpha.cert, caPath: m.authorityCert },
    now: NOW,
    connectionId: 'connection_alpha',
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    claim: { certificate: certificate('node_alpha'), handshake: handshake('node_alpha', 'm8_nonce_alpha_00001') },
    peerIdentities: {
      node_alpha: nodeIdentity('node_alpha', m.alpha.fingerprint),
      node_beta: nodeIdentity('node_beta', m.beta.fingerprint),
    },
    trust,
  }
}

function dialerConfig(port: number, options: {
  label: string
  cert?: 'beta' | 'forger'
  claimCertificate?: Record<string, unknown>
} = { label: 'honest' }) {
  const m = mat()
  const leaf = options.cert === 'forger' ? m.forger : m.beta
  return {
    role: 'dialer',
    self: { nodeId: 'node_beta', label: 'Beta' },
    tls: { keyPath: leaf.key, certPath: leaf.cert, caPath: m.authorityCert },
    now: NOW,
    connectionId: 'connection_beta',
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    claim: {
      certificate: options.claimCertificate ?? certificate('node_beta'),
      handshake: handshake('node_beta', 'm8_nonce_beta_000001'),
    },
    peerIdentities: {
      node_alpha: nodeIdentity('node_alpha', m.alpha.fingerprint),
      node_beta: nodeIdentity('node_beta', m.beta.fingerprint),
    },
    trust,
    dialer: { host: '127.0.0.1', port, label: options.label },
  }
}

// Starts the listener node process; returns its port, or `denied` when a
// socket-restricted sandbox refused the loopback bind (the test then skips).
async function startListener(): Promise<{ lines: Lines; port: number; denied?: false } | { denied: true }> {
  const lines = launch(listenerConfig())
  await lines.next(line => line.event === 'runtime-ready' && line.nodeId === 'node_alpha')
  const outcome = await lines.next(line => line.event === 'listening' || line.event === 'listen-denied')
  if (outcome.event === 'listen-denied') return { denied: true }
  return { lines, port: outcome.port as number }
}

beforeAll(() => {
  try {
    directory = mkdtempSync(join(tmpdir(), 'paios-m8-'))
    material = generateThrowawayMaterial(directory) as Material
  } catch (error) {
    // openssl (or temp-dir creation) unavailable — the suite skips.
    unavailable = error instanceof Error ? error.message : 'material unavailable'
  }
})

afterAll(() => {
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  if (directory) rmSync(directory, { recursive: true, force: true })
})

describe('@paios M8.1 two-node loopback handshake (real I/O)', () => {
  it('completes a mutually authenticated paios-node-protocol@1 handshake between two real processes', async context => {
    if (unavailable) { context.skip(); return }
    const started = await startListener()
    if (started.denied) { context.skip(); return }
    const { lines: listener, port } = started
    const dialer = launch(dialerConfig(port, { label: 'honest' }))

    const runtime = await dialer.next(line => line.event === 'runtime-ready')
    expect(runtime).toMatchObject({ nodeId: 'node_beta', dshVersion: '0.1.1-rc.2' })

    const dialResult = await dialer.next(line => line.event === 'dial-result')
    expect(dialResult).toMatchObject({
      ok: true,
      peerId: 'node_alpha',
      protocolVersion: 1,
      nodeValue: { nodeId: 'node_alpha' },
    })

    const authResult = await listener.next(line => line.event === 'auth-result')
    expect(authResult).toMatchObject({ ok: true, peerId: 'node_beta', protocolVersion: 1, label: 'honest' })
  }, 30_000)

  it('refuses wrong-profile, forged, expired, wrong-audience, untrusted-issuer, and substituted peers against real I/O', async context => {
    if (unavailable) { context.skip(); return }
    const started = await startListener()
    if (started.denied) { context.skip(); return }
    const { lines: listener, port } = started

    const cases: Array<{ dialer: ReturnType<typeof dialerConfig>; listenerCode: string }> = [
      { dialer: dialerConfig(port, { label: 'wrong-profile', claimCertificate: certificate('node_beta', { profile: 'service.gateway@1' }) }), listenerCode: 'wrong-profile' },
      { dialer: dialerConfig(port, { label: 'wrong-audience', claimCertificate: certificate('node_beta', { audience: 'node_alpha' }) }), listenerCode: 'wrong-audience' },
      { dialer: dialerConfig(port, { label: 'untrusted-issuer', claimCertificate: certificate('node_beta', { issuerKeyId: 'root_unknown' }) }), listenerCode: 'untrusted-issuer' },
      { dialer: dialerConfig(port, { label: 'expired', claimCertificate: certificate('node_beta', { notBefore: PAST_NOT_BEFORE, notAfter: PAST_NOT_AFTER }) }), listenerCode: 'credential-expired' },
      { dialer: dialerConfig(port, { label: 'substituted', claimCertificate: certificate('node_alpha') }), listenerCode: 'identity-mismatch' },
      { dialer: dialerConfig(port, { label: 'forged', cert: 'forger' }), listenerCode: 'unauthenticated' },
    ]

    for (const { dialer: config, listenerCode } of cases) {
      const dialer = launch(config)
      const dialResult = await dialer.next(line => line.event === 'dial-result')
      expect(dialResult, `dialer ${listenerCode} must be refused`).toMatchObject({ ok: false })
      const authResult = await listener.next(line => line.event === 'auth-result')
      expect(authResult, `listener must refuse ${listenerCode}`).toMatchObject({ ok: false, code: listenerCode })
      expect(JSON.stringify(authResult)).not.toMatch(/BEGIN|PRIVATE|127\.0\.0\.1|\.key|\.crt/)
    }
  }, 60_000)
})
