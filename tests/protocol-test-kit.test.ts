import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import {
  runConformance,
  type ConformanceBehavior,
  type ConformanceReport,
  type KitStreamInvocation,
  type KitStreamReader,
  type KitTransportContext,
  type NodeProtocolAdapter,
  type AuthorizationDefect,
  type TransportVariant,
} from '../packages/protocol-test-kit/src/index.js'
import {
  CapabilityAuthorizer,
  canonicalAssertion,
  canonicalGrant,
  type CallerAssertion,
  type NodeGrant,
  type AuditEntry,
} from '../packages/capability/src/index.js'
import {
  SessionCommandService,
  SqliteSessionCommandStore,
  type SessionCommandExecutionTarget,
} from '../packages/session-commands/src/index.js'
import {
  SessionStreamService,
  type ProjectedSourceRecord,
  type SessionReplaySnapshot,
  type SessionStreamCapture,
  type SessionStreamSource,
} from '../packages/session-stream/src/index.js'
import {
  parseProtocolCommand,
  parseProtocolError,
  parseProtocolEvent,
  parseProtocolNode,
  parseProtocolSession,
  parseProtocolWorkspace,
} from '../packages/protocol/src/index.js'
import { TransportTrustState, validateGatewayPeer } from '../packages/transport/src/index.js'
import { parseServiceIdentity } from '../packages/identity/src/index.js'

const NOW = '2026-08-20T12:00:00.000Z'
const NODE = 'node_kit'
const SESSION = 'session_kit'
const GATEWAY = 'service_gateway'
const KEYS: Record<string, string> = {
  assert_root: 'assert-secret-value',
  node_kit_grant: 'grant-secret-value',
}

function at(deltaMs: number): string {
  return new Date(Date.parse(NOW) + deltaMs).toISOString()
}

function sign(keyId: string, canonical: string): string {
  return createHmac('sha256', KEYS[keyId] ?? 'unknown').update(canonical).digest('base64url')
}

const verifier = (trusted: string) => ({
  verify: (keyId: string, canonical: string, signature: string): boolean =>
    keyId === trusted && KEYS[keyId] !== undefined && sign(keyId, canonical) === signature,
})

// A valid transport context of the given variant, mirroring @paios/transport.
function context(variant: TransportVariant): KitTransportContext {
  const base: KitTransportContext = {
    transportVersion: 1,
    peerKind: 'service',
    peerProfile: 'service.gateway@1',
    peerId: GATEWAY,
    peerKeyGeneration: 1,
    destinationNodeId: NODE,
    trustBundleGeneration: 2,
    revocationEpoch: 7,
    certificateExpiresAt: at(8 * 60 * 60 * 1000),
    connectionId: 'connection_kit',
  }
  switch (variant) {
    case 'valid': return base
    case 'wrong-audience': return { ...base, destinationNodeId: 'node_other' }
    case 'wrong-profile': return { ...base, peerProfile: 'node@1' }
    case 'wrong-peer-kind': return { ...base, peerKind: 'node' }
    case 'unsupported-version': return { ...base, transportVersion: 2 }
  }
}

// --- Real M2.3 freshness mint (proves credential freshness end to end) -------

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

const transportSignatures = {
  verify: (keyId: string, _canonical: string, signature: string): boolean =>
    keyId === 'root_kit' && signature === 'valid-signature-value',
}

function freshTrust(): TransportTrustState {
  const trust = new TransportTrustState(transportSignatures)
  trust.acceptTrustBundle({
    transportVersion: 1, trustDomainId: 'paios_kit', generation: 1,
    active: { keyId: 'root_kit', fingerprint: fingerprint(100) },
  })
  trust.acceptRevocationStatus({
    transportVersion: 1, trustDomainId: 'paios_kit', signerKeyId: 'root_kit',
    epoch: 4, issuedAt: at(-300_000), nextUpdate: at(60_000), revoked: [],
    signature: 'valid-signature-value',
  }, NOW)
  return trust
}

function gatewayIdentity() {
  return parseServiceIdentity({
    identityVersion: 1, kind: 'service', serviceId: GATEWAY, profile: 'gateway',
    fingerprint: fingerprint(2), keyGeneration: 1, enrolledAt: at(-300_000),
    credentialExpiresAt: at(8 * 60 * 60 * 1000), lifecycle: 'active', revocationEpoch: 1,
  })
}

function certificate(notAfter: string) {
  // notBefore is recent and the lifetime stays under the 8h gateway ceiling.
  return {
    transportVersion: 1, profile: 'service.gateway@1', principalId: GATEWAY,
    keyGeneration: 1, fingerprint: fingerprint(2), issuerKeyId: 'root_kit',
    audience: NODE, notBefore: at(-60_000), notAfter,
  }
}

const VALID_NOT_AFTER = at(8 * 60 * 60 * 1000 - 120_000)

function mintContext(input: { variant: 'valid' | 'expired' | 'stale'; now: string }):
  { context: KitTransportContext } | { rejected: true } {
  try {
    // 'stale' validates past the revocation freshness horizon; 'expired' presents
    // a certificate already past notAfter. Both must be refused at mint.
    const evaluateNow = input.variant === 'stale' ? at(120_000) : NOW
    const notAfter = input.variant === 'expired' ? at(-1_000) : VALID_NOT_AFTER
    const context = validateGatewayPeer({
      certificate: certificate(notAfter), identity: gatewayIdentity(),
      destinationNodeId: NODE, connectionId: 'connection_kit', now: evaluateNow, trust: freshTrust(),
    })
    return { context: context as KitTransportContext }
  } catch {
    return { rejected: true }
  }
}

// --- Authorization envelope materialization (the reference credential scheme) --

function commandFields(command: unknown): { requestId: string; nodeId: string; sessionId: string } {
  const object = command as Record<string, unknown>
  return {
    requestId: String(object.requestId),
    nodeId: String(object.nodeId),
    sessionId: String(object.sessionId),
  }
}

function buildAssertion(over: Record<string, unknown>): Record<string, unknown> {
  const base: Record<string, unknown> = {
    assertionVersion: 1,
    userId: 'user_main',
    deviceId: 'device_phone',
    gatewayServiceId: GATEWAY,
    audienceNodeId: NODE,
    authenticatedAt: NOW,
    issuedAt: NOW,
    expiresAt: at(60_000),
    signerKeyId: 'assert_root',
    ...over,
  }
  const signature = base.signature
    ?? sign(base.signerKeyId as string, canonicalAssertion(base as unknown as CallerAssertion))
  return { ...base, signature }
}

function buildGrant(over: Record<string, unknown>): Record<string, unknown> {
  const base: Record<string, unknown> = {
    grantVersion: 1,
    grantId: 'grant_kit',
    nodeId: NODE,
    principal: { userId: 'user_main', deviceId: 'device_phone' },
    scope: { sessionId: SESSION },
    operations: ['session.prompt', 'session.steer', 'session.interrupt', 'approval.respond'],
    resourceSelectors: ['session:' + SESSION, 'approval:*'],
    tier: 'workspace',
    requiredApprovalLevel: 'publish',
    issuedAt: NOW,
    expiresAt: at(3_600_000),
    maxUses: 1_000,
    signerKeyId: 'node_kit_grant',
    ...over,
  }
  const signature = base.signature
    ?? sign(base.signerKeyId as string, canonicalGrant(base as unknown as NodeGrant))
  return { ...base, signature }
}

function authorize(command: unknown, defect: AuthorizationDefect): unknown | undefined {
  if (defect === 'missing') return undefined
  const { requestId } = commandFields(command)
  const assertionOver: Record<string, unknown> = { requestId }
  const grantOver: Record<string, unknown> = {}
  switch (defect) {
    case 'none': break
    case 'assertion-forged': assertionOver.signature = 'x'.repeat(43); break
    case 'assertion-expired':
      assertionOver.issuedAt = at(-600_000)
      assertionOver.expiresAt = at(-300_000)
      break
    case 'assertion-wrong-audience': assertionOver.audienceNodeId = 'node_other'; break
    case 'assertion-wrong-request': assertionOver.requestId = 'request_kit_mismatch'; break
    case 'grant-forged': grantOver.signature = 'y'.repeat(43); break
    case 'grant-wrong-scope': grantOver.scope = { sessionId: 'session_other' }; break
    case 'grant-insufficient-operation': grantOver.operations = ['session.steer']; break
    case 'grant-resource-mismatch': grantOver.resourceSelectors = ['session:session_other']; break
    case 'grant-revoked': grantOver.grantId = 'grant_revoked'; break
    case 'principal-revoked': grantOver.principal = { userId: 'user_revoked', deviceId: 'device_phone' }; assertionOver.userId = 'user_revoked'; break
  }
  return { assertion: buildAssertion(assertionOver), grant: buildGrant(grantOver) }
}

// --- A deterministic execution target and stream source ----------------------

class KitExecutionTarget implements SessionCommandExecutionTarget {
  readonly sessionId = SESSION
  last: number | null = 4
  async execute(): Promise<void> { if (this.last !== null) this.last += 1 }
  lastEventSeq(): number | null { return this.last }
  async flush(): Promise<boolean> { return true }
}

function projected(seq: number): ProjectedSourceRecord {
  return {
    seq,
    event: parseProtocolEvent({
      protocolVersion: 1, nodeId: NODE, sessionId: SESSION, seq, occurredAt: NOW,
      type: 'message.assistant', data: { text: `conformance event ${seq}`, truncated: false },
    }),
  }
}

// A scripted source: a retained range plus buffered live records emitted before
// replay returns (so the live tail is deterministic under a pull reader).
class ScriptedSource implements SessionStreamSource {
  constructor(
    private readonly range: { firstSeq: number | null; lastSeq: number | null },
    private readonly liveSeqs: readonly number[],
  ) {}

  capture(
    _sessionId: string,
    onLiveRecord: (record: ProjectedSourceRecord) => void,
  ): SessionStreamCapture {
    const range = this.range
    const liveSeqs = this.liveSeqs
    return {
      async replay(afterSeq: number | null): Promise<SessionReplaySnapshot> {
        for (const seq of liveSeqs) onLiveRecord(projected(seq))
        if (range.firstSeq === null || range.lastSeq === null) {
          return { retainedFirstSeq: null, retainedLastSeq: null, records: [] }
        }
        const start = afterSeq === null ? range.firstSeq : afterSeq + 1
        const records: ProjectedSourceRecord[] = []
        for (let seq = Math.max(start, range.firstSeq); seq <= range.lastSeq; seq += 1) {
          records.push(projected(seq))
        }
        return { retainedFirstSeq: range.firstSeq, retainedLastSeq: range.lastSeq, records }
      },
      dispose() {},
    }
  }
}

// --- The conforming reference adapter ----------------------------------------

interface AdapterMutations {
  readonly leakDenyReason?: boolean
  readonly idempotencyBeforeAuth?: boolean
  readonly duplicateStreamEvent?: boolean
  readonly echoInput?: boolean
  readonly acceptWrongAudience?: boolean
}

function referenceAdapter(root: string, mutate: AdapterMutations = {}): NodeProtocolAdapter {
  const audit: AuditEntry[] = []
  const authorizer = new CapabilityAuthorizer({
    nodeId: NODE,
    now: () => NOW,
    verifyAssertion: verifier('assert_root'),
    verifyGrant: verifier('node_kit_grant'),
    policy: {
      statusStaleAt: () => false,
      isPrincipalRevoked: principal => principal.userId === 'user_revoked',
      isGrantRevoked: grantId => grantId === 'grant_revoked',
      isOperationEnabled: () => true,
    },
    approvals: { operationFor: () => undefined },
    freshness: { status: () => 'absent' },
    audit: { record: entry => { audit.push(entry) } },
  })
  const admission = authorizer.admission()
  const service = new SessionCommandService(
    NODE,
    new SqliteSessionCommandStore({ path: join(root, 'commands.sqlite'), nodeId: NODE }),
    { resolve: () => new KitExecutionTarget() },
    admission,
  )

  const storedReceipts = new Map<string, unknown>()
  async function submit(invocation: {
    context: KitTransportContext; command: unknown; authorization?: unknown
  }): Promise<unknown> {
    // A broken node that consults the store before authorizing: if a receipt is
    // already stored for this request, return it without checking authorization.
    if (mutate.idempotencyBeforeAuth) {
      const fields = commandFields(invocation.command)
      const stored = storedReceipts.get(fields.requestId)
      if (stored) return stored
    }
    // A broken node that ignores the transport audience: it treats a
    // wrong-audience context as if it were bound to this node.
    const effectiveContext = mutate.acceptWrongAudience && invocation.context.destinationNodeId !== NODE
      ? { ...invocation.context, destinationNodeId: NODE }
      : invocation.context
    const value = await service.submit(invocation.command, effectiveContext as never, {
      authorization: invocation.authorization,
    })
    if (mutate.idempotencyBeforeAuth && (value as { type?: string }).type === 'session.command.receipt') {
      storedReceipts.set(commandFields(invocation.command).requestId, value)
    }
    if (mutate.leakDenyReason && (value as { code?: string }).code === 'forbidden') {
      // Attach the private deny reason to the wire value — an oracle.
      const reason = audit[audit.length - 1]?.code ?? 'unknown'
      return { ...(value as object), denyReason: reason }
    }
    if (mutate.echoInput && (value as { code?: string }).code === 'invalid-request') {
      return { ...(value as object), echoed: invocation.command }
    }
    return value
  }

  async function openStream(invocation: KitStreamInvocation): Promise<KitStreamReader> {
    const range = invocation.replayRange ?? { firstSeq: null, lastSeq: null }
    const liveSeqs = (invocation.liveScript ?? []).map(event => (event as { seq: number }).seq)
    const source = new ScriptedSource(range, liveSeqs)
    const streamService = new SessionStreamService(NODE, source, () => true)
    const frames: unknown[] = []
    let opened: Awaited<ReturnType<SessionStreamService['open']>> | undefined
    try {
      opened = await streamService.open(invocation.request, invocation.context as never)
    } catch (error) {
      // Normalize an open-time failure into a single closed wire frame.
      const failure = error as { code?: string; resumeAfterSeq?: number | null }
      frames.push({
        protocolVersion: 1, streamVersion: 1, type: 'session.stream.closed',
        nodeId: NODE, sessionId: SESSION,
        code: failure.code ?? 'invalid-request',
        retryable: false, resumeAfterSeq: failure.resumeAfterSeq ?? null,
      })
    }
    const stream = opened
    let duplicated = false
    return {
      async next(): Promise<unknown | undefined> {
        if (frames.length > 0) return decode(frames.shift())
        if (!stream) return undefined
        const frame = await stream.next()
        if (frame === undefined) return undefined
        const value = decode(frame)
        if (mutate.duplicateStreamEvent && !duplicated
          && (value as { type?: string }).type === 'session.events'
          && ((value as { events?: unknown[] }).events?.length ?? 0) > 0) {
          duplicated = true
          frames.push(frame) // re-deliver the same batch → duplicate seqs
        }
        return value
      },
      async dispose(): Promise<void> { await stream?.dispose() },
    }
  }

  return {
    nodeId: NODE,
    transportContext: context,
    authorize,
    submit,
    openStream,
    mintTransportContext: mintContext,
    validate(kind, value) {
      const parse = {
        node: parseProtocolNode, workspace: parseProtocolWorkspace,
        session: parseProtocolSession, command: parseProtocolCommand,
        event: parseProtocolEvent, error: parseProtocolError,
      }[kind]
      try { parse(value); return 'valid' }
      catch (error) {
        return (error as { code?: string }).code === 'unsupported-version'
          ? 'unsupported-version' : 'invalid-value'
      }
    },
    async dispose(): Promise<void> { await service.dispose() },
  }
}

function decode(frame: unknown): unknown {
  if (frame instanceof Uint8Array) {
    const length = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(0)
    return JSON.parse(new TextDecoder().decode(frame.subarray(4, 4 + length)))
  }
  return frame
}

// --- Tests -------------------------------------------------------------------

const roots: string[] = []
function makeRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'paios-protocol-kit-'))
  roots.push(root)
  return root
}
afterEach(() => { for (const root of roots.splice(0).reverse()) rmSync(root, { recursive: true, force: true }) })

function failed(report: ConformanceReport, behavior: ConformanceBehavior): string[] {
  return report.results.filter(r => r.behavior === behavior && r.status === 'fail').map(r => r.id)
}

describe('@paios/protocol-test-kit conformance runner', () => {
  it('passes against a conforming implementation of every M2 behavior', async () => {
    const report = await runConformance(referenceAdapter(makeRoot()), { now: NOW })
    expect(report.conformant).toBe(true)
    expect(report.summary.failed).toBe(0)
    // Every mandatory behavior is exercised; freshness/descriptors are present here.
    expect(report.summary.skipped).toBe(0)
    expect(new Set(report.results.map(r => r.behavior))).toEqual(
      new Set(['schema', 'transport', 'replay', 'idempotency', 'capability']),
    )
    // A conforming report leaks no credential material or private prompt text.
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain('assert-secret-value')
    expect(serialized).not.toContain('grant-secret-value')
    expect(serialized).not.toMatch(/session\.command\.receipt/)
  })

  it('fails a node that leaks the deny reason on the wire', async () => {
    const report = await runConformance(referenceAdapter(makeRoot(), { leakDenyReason: true }), { now: NOW })
    expect(report.conformant).toBe(false)
    expect(failed(report, 'capability')).toContain('cap-no-oracle')
  })

  it('fails a node that consults idempotency before authorization', async () => {
    const report = await runConformance(referenceAdapter(makeRoot(), { idempotencyBeforeAuth: true }), { now: NOW })
    expect(report.conformant).toBe(false)
    expect(failed(report, 'capability')).toContain('cap-ordering')
  })

  it('fails a stream that duplicates an event', async () => {
    const report = await runConformance(referenceAdapter(makeRoot(), { duplicateStreamEvent: true }), { now: NOW })
    expect(report.conformant).toBe(false)
    expect(failed(report, 'replay').length).toBeGreaterThan(0)
  })

  it('fails a node that echoes malformed input', async () => {
    const report = await runConformance(referenceAdapter(makeRoot(), { echoInput: true }), { now: NOW })
    expect(report.conformant).toBe(false)
    expect(failed(report, 'schema')).toContain('schema-malformed')
  })

  it('fails a node that accepts a wrong-audience transport context', async () => {
    const report = await runConformance(referenceAdapter(makeRoot(), { acceptWrongAudience: true }), { now: NOW })
    expect(report.conformant).toBe(false)
    expect(failed(report, 'transport')).toContain('transport-wrong-audience')
  })

  it('surfaces skipped optional checks rather than passing them silently', async () => {
    const base = referenceAdapter(makeRoot())
    const minimal: NodeProtocolAdapter = {
      nodeId: base.nodeId,
      transportContext: base.transportContext,
      authorize: base.authorize,
      submit: base.submit,
      openStream: base.openStream,
      dispose: base.dispose,
    }
    const report = await runConformance(minimal, { now: NOW })
    expect(report.conformant).toBe(true)
    const skipped = report.results.filter(r => r.status === 'skipped').map(r => r.id)
    expect(skipped).toContain('transport-freshness')
    expect(skipped).toContain('schema-descriptors')
  })
})
