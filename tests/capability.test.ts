import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHmac } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { parseProtocolCommand, type ProtocolCommand } from '../packages/protocol/src/index.js'
import type { TransportIdentityContext } from '../packages/transport/src/index.js'
import {
  CapabilityAuthorizer,
  canonicalAssertion,
  canonicalGrant,
  type ApprovalDirectory,
  type ApprovalFreshness,
  type AuditEntry,
  type CapabilityAuthorizerDependencies,
  type CallerAssertion,
  type LocalPolicy,
  type NodeGrant,
} from '../packages/capability/src/index.js'
import {
  SessionCommandService,
  SqliteSessionCommandStore,
  type SessionCommandExecutionTarget,
  type SessionCommandValue,
} from '../packages/session-commands/src/index.js'

const NOW = '2026-08-20T12:00:00.000Z'
const NODE = 'node_alpha'
const SESSION = 'session_alpha'
const KEYS: Record<string, string> = {
  assert_root: 'assert-secret-value',
  node_alpha_grant: 'grant-secret-value',
}

function at(base: string, deltaMs: number): string {
  return new Date(Date.parse(base) + deltaMs).toISOString()
}

function sign(keyId: string, canonical: string): string {
  const secret = KEYS[keyId] ?? 'unknown'
  return createHmac('sha256', secret).update(canonical).digest('base64url')
}

function verifier(trusted: Set<string>) {
  return {
    verify: (keyId: string, canonical: string, signature: string): boolean =>
      trusted.has(keyId) && KEYS[keyId] !== undefined && sign(keyId, canonical) === signature,
  }
}

const context: Readonly<TransportIdentityContext> = Object.freeze({
  transportVersion: 1,
  peerKind: 'service',
  peerProfile: 'service.gateway@1',
  peerId: 'service_gateway',
  peerKeyGeneration: 1,
  destinationNodeId: NODE,
  trustBundleGeneration: 2,
  revocationEpoch: 7,
  certificateExpiresAt: '2026-08-20T20:00:00.000Z',
  connectionId: 'connection_capability',
})

type AssertionInput = Record<string, unknown>
type GrantInput = Record<string, unknown>

function assertion(over: AssertionInput = {}): AssertionInput {
  const base: AssertionInput = {
    assertionVersion: 1,
    userId: 'user_main',
    deviceId: 'device_phone',
    gatewayServiceId: 'service_gateway',
    audienceNodeId: NODE,
    requestId: 'request_1',
    authenticatedAt: NOW,
    issuedAt: NOW,
    expiresAt: at(NOW, 60_000),
    signerKeyId: 'assert_root',
    ...over,
  }
  const signature = base.signature
    ?? sign(base.signerKeyId as string, canonicalAssertion(base as unknown as CallerAssertion))
  return { ...base, signature }
}

function grant(over: GrantInput = {}): GrantInput {
  const base: GrantInput = {
    grantVersion: 1,
    grantId: 'grant_1',
    nodeId: NODE,
    principal: { userId: 'user_main', deviceId: 'device_phone' },
    scope: { sessionId: SESSION },
    operations: ['session.prompt', 'session.steer', 'session.interrupt', 'approval.respond'],
    resourceSelectors: ['session:' + SESSION, 'approval:*'],
    tier: 'workspace',
    requiredApprovalLevel: 'publish',
    issuedAt: NOW,
    expiresAt: at(NOW, 3_600_000),
    maxUses: 100,
    signerKeyId: 'node_alpha_grant',
    ...over,
  }
  const signature = base.signature
    ?? sign(base.signerKeyId as string, canonicalGrant(base as unknown as NodeGrant))
  return { ...base, signature }
}

function prompt(requestId = 'request_1', text = 'reviewed command text'): ProtocolCommand {
  return parseProtocolCommand({
    protocolVersion: 1, requestId, nodeId: NODE, sessionId: SESSION,
    type: 'session.prompt', payload: { text },
  })
}

function respond(approvalId: string, decision: 'approve' | 'deny', requestId = 'request_1'): ProtocolCommand {
  return parseProtocolCommand({
    protocolVersion: 1, requestId, nodeId: NODE, sessionId: SESSION,
    type: 'approval.respond', payload: { approvalId, decision },
  })
}

function policy(over: Partial<LocalPolicy> = {}): LocalPolicy {
  return {
    statusStaleAt: () => false,
    isPrincipalRevoked: () => false,
    isGrantRevoked: () => false,
    isOperationEnabled: () => true,
    ...over,
  }
}

interface Harness {
  readonly audit: AuditEntry[]
  readonly now: { value: string }
  decide(command: ProtocolCommand, authorization?: unknown): boolean
  code(): string
}

function harness(over: Partial<CapabilityAuthorizerDependencies> = {}): Harness {
  const audit: AuditEntry[] = []
  const now = { value: NOW }
  const approvals: ApprovalDirectory = { operationFor: () => undefined }
  const freshness: ApprovalFreshness = { status: () => 'absent' }
  const authorizer = new CapabilityAuthorizer({
    nodeId: NODE,
    now: () => now.value,
    verifyAssertion: verifier(new Set(['assert_root'])),
    verifyGrant: verifier(new Set(['node_alpha_grant'])),
    policy: policy(),
    approvals,
    freshness,
    audit: { record: entry => { audit.push(entry) } },
    ...over,
  })
  const admission = authorizer.admission()
  return {
    audit,
    now,
    decide: (command, authorization = { assertion: assertion(), grant: grant() }) =>
      admission(context, command, authorization),
    code: () => audit[audit.length - 1]!.code,
  }
}

describe('@paios/capability caller assertion validation', () => {
  it('allows prompt, steer, and interrupt within a session-scoped grant', () => {
    for (const command of [
      prompt(),
      parseProtocolCommand({ protocolVersion: 1, requestId: 'request_1', nodeId: NODE, sessionId: SESSION, type: 'session.steer', payload: { text: 'steer' } }),
      parseProtocolCommand({ protocolVersion: 1, requestId: 'request_1', nodeId: NODE, sessionId: SESSION, type: 'session.interrupt', payload: {} }),
    ] as ProtocolCommand[]) {
      const h = harness()
      expect(h.decide(command)).toBe(true)
      expect(h.audit.at(-1)).toMatchObject({ decision: 'allow', code: 'allow' })
    }
  })

  it('denies an expired assertion and an over-long assertion lifetime', () => {
    const expired = harness()
    expect(expired.decide(prompt(), { assertion: assertion({ issuedAt: at(NOW, -600_000), expiresAt: at(NOW, -300_000) }), grant: grant() })).toBe(false)
    expect(expired.code()).toBe('assertion-expired')

    const longLived = harness()
    expect(longLived.decide(prompt(), { assertion: assertion({ expiresAt: at(NOW, 3_600_000) }), grant: grant() })).toBe(false)
    expect(longLived.code()).toBe('assertion-expired')
  })

  it('denies a forged signature and an untrusted signer key', () => {
    const forged = harness()
    expect(forged.decide(prompt(), { assertion: assertion({ signature: 'x'.repeat(43) }), grant: grant() })).toBe(false)
    expect(forged.code()).toBe('assertion-invalid')

    const untrusted = harness()
    expect(untrusted.decide(prompt(), { assertion: assertion({ signerKeyId: 'attacker_key' }), grant: grant() })).toBe(false)
    expect(untrusted.code()).toBe('assertion-invalid')
  })

  it('denies wrong audience, wrong gateway, and wrong request binding', () => {
    const audience = harness()
    expect(audience.decide(prompt(), { assertion: assertion({ audienceNodeId: 'node_other' }), grant: grant() })).toBe(false)
    expect(audience.code()).toBe('assertion-audience')

    const gateway = harness()
    expect(gateway.decide(prompt(), { assertion: assertion({ gatewayServiceId: 'service_evil' }), grant: grant() })).toBe(false)
    expect(gateway.code()).toBe('assertion-audience')

    const binding = harness()
    expect(binding.decide(prompt('request_2'), { assertion: assertion({ requestId: 'request_1' }), grant: grant() })).toBe(false)
    expect(binding.code()).toBe('assertion-invalid')
  })

  it('accepts an identical retry but denies a distinct assertion replay for one request', () => {
    const h = harness()
    const first = { assertion: assertion(), grant: grant() }
    expect(h.decide(prompt(), first)).toBe(true)
    // identical retry: same signature, same request → allowed, no new usage
    expect(h.decide(prompt(), first)).toBe(true)
    // distinct assertion (different issuedAt ⇒ different signature) for the same request → replay
    expect(h.decide(prompt(), { assertion: assertion({ issuedAt: at(NOW, 1_000) }), grant: grant() })).toBe(false)
    expect(h.code()).toBe('assertion-replay')
  })
})

describe('@paios/capability grant and delegation validation', () => {
  it('denies a malformed grant, wrong node, wrong signature, and expiry', () => {
    const malformed = harness()
    expect(malformed.decide(prompt(), { assertion: assertion(), grant: { grantVersion: 1 } })).toBe(false)
    expect(malformed.code()).toBe('grant-invalid')

    const wrongNode = harness()
    expect(wrongNode.decide(prompt(), { assertion: assertion(), grant: grant({ nodeId: 'node_other' }) })).toBe(false)
    expect(wrongNode.code()).toBe('grant-invalid')

    const badSig = harness()
    expect(badSig.decide(prompt(), { assertion: assertion(), grant: grant({ signature: 'y'.repeat(43) }) })).toBe(false)
    expect(badSig.code()).toBe('grant-invalid')

    const expired = harness()
    expect(expired.decide(prompt(), { assertion: assertion(), grant: grant({ issuedAt: at(NOW, -7_200_000), expiresAt: at(NOW, -3_600_000) }) })).toBe(false)
    expect(expired.code()).toBe('grant-expired')
  })

  it('denies scope, operation, and resource-selector mismatch', () => {
    const scope = harness()
    expect(scope.decide(prompt(), { assertion: assertion(), grant: grant({ scope: { sessionId: 'session_other' } }) })).toBe(false)
    expect(scope.code()).toBe('grant-scope')

    const workspace = harness({ policy: policy({ workspaceForSession: () => 'workspace_other' }) })
    expect(workspace.decide(prompt(), { assertion: assertion(), grant: grant({ scope: { sessionId: SESSION, workspaceId: 'workspace_main' } }) })).toBe(false)
    expect(workspace.code()).toBe('grant-scope')

    const operation = harness()
    expect(operation.decide(prompt(), { assertion: assertion(), grant: grant({ operations: ['session.steer'] }) })).toBe(false)
    expect(operation.code()).toBe('grant-operation')

    const resource = harness()
    expect(resource.decide(prompt(), { assertion: assertion(), grant: grant({ resourceSelectors: ['session:session_other'] }) })).toBe(false)
    expect(resource.code()).toBe('resource-mismatch')
  })

  it('denies a principal that does not match the grant', () => {
    const h = harness()
    expect(h.decide(prompt(), { assertion: assertion(), grant: grant({ principal: { userId: 'user_other', deviceId: 'device_phone' } }) })).toBe(false)
    expect(h.code()).toBe('grant-invalid')
  })

  it('accepts a narrowing delegation and denies every widening', () => {
    const leaf = { userId: 'user_main', deviceId: 'device_tablet' }
    const valid = harness()
    expect(valid.decide(prompt(), {
      assertion: assertion({ deviceId: 'device_tablet' }),
      grant: grant({ delegation: [{ principal: leaf, operations: ['session.prompt'], resourceSelectors: ['session:' + SESSION], tier: 'workspace', expiresAt: at(NOW, 60_000) }] }),
    })).toBe(true)
    expect(valid.audit.at(-1)).toMatchObject({ decision: 'allow', delegationDepth: 1 })

    const overOp = harness()
    expect(overOp.decide(prompt(), {
      assertion: assertion({ deviceId: 'device_tablet' }),
      grant: grant({ operations: ['session.prompt'], delegation: [{ principal: leaf, operations: ['session.steer'], resourceSelectors: ['session:' + SESSION], tier: 'workspace', expiresAt: at(NOW, 60_000) }] }),
    })).toBe(false)
    expect(overOp.code()).toBe('delegation-overreach')

    const overTier = harness()
    expect(overTier.decide(prompt(), {
      assertion: assertion({ deviceId: 'device_tablet' }),
      grant: grant({ delegation: [{ principal: leaf, operations: ['session.prompt'], resourceSelectors: ['session:' + SESSION], tier: 'operate', expiresAt: at(NOW, 60_000) }] }),
    })).toBe(false)
    expect(overTier.code()).toBe('delegation-overreach')

    const overExpiry = harness()
    expect(overExpiry.decide(prompt(), {
      assertion: assertion({ deviceId: 'device_tablet' }),
      grant: grant({ delegation: [{ principal: leaf, operations: ['session.prompt'], resourceSelectors: ['session:' + SESSION], tier: 'workspace', expiresAt: at(NOW, 7_200_000) }] }),
    })).toBe(false)
    expect(overExpiry.code()).toBe('delegation-overreach')

    const overResource = harness()
    expect(overResource.decide(prompt(), {
      assertion: assertion({ deviceId: 'device_tablet' }),
      grant: grant({ resourceSelectors: ['session:' + SESSION], delegation: [{ principal: leaf, operations: ['session.prompt'], resourceSelectors: ['session:session_other'], tier: 'workspace', expiresAt: at(NOW, 60_000) }] }),
    })).toBe(false)
    expect(overResource.code()).toBe('delegation-overreach')

    const wrongLeaf = harness()
    expect(wrongLeaf.decide(prompt(), {
      assertion: assertion({ deviceId: 'device_phone' }),
      grant: grant({ delegation: [{ principal: leaf, operations: ['session.prompt'], resourceSelectors: ['session:' + SESSION], tier: 'workspace', expiresAt: at(NOW, 60_000) }] }),
    })).toBe(false)
    expect(wrongLeaf.code()).toBe('grant-invalid')
  })
})

describe('@paios/capability approval freshness for consequential operations', () => {
  const publishGrant = () => grant({ tier: 'publish', operations: ['approval.respond', 'repository.publish'] })
  const directory = (op: 'repository.publish' | undefined): ApprovalDirectory => ({ operationFor: () => op })

  it('allows an approve only with a fresh operation-bound approval and recent step-up', () => {
    const h = harness({ approvals: directory('repository.publish'), freshness: { status: () => 'fresh' } })
    expect(h.decide(respond('approval_x', 'approve'), { assertion: assertion(), grant: publishGrant() })).toBe(true)
    expect(h.audit.at(-1)).toMatchObject({ decision: 'allow', consequential: true, operation: 'repository.publish', tier: 'publish' })
  })

  it('denies an approve with no fresh approval, a stale approval, or stale step-up', () => {
    const absent = harness({ approvals: directory('repository.publish'), freshness: { status: () => 'absent' } })
    expect(absent.decide(respond('approval_x', 'approve'), { assertion: assertion(), grant: publishGrant() })).toBe(false)
    expect(absent.code()).toBe('approval-required')

    const stale = harness({ approvals: directory('repository.publish'), freshness: { status: () => 'stale' } })
    expect(stale.decide(respond('approval_x', 'approve'), { assertion: assertion(), grant: publishGrant() })).toBe(false)
    expect(stale.code()).toBe('approval-stale')

    const oldAuth = harness({ approvals: directory('repository.publish'), freshness: { status: () => 'fresh' } })
    expect(oldAuth.decide(respond('approval_x', 'approve'), { assertion: assertion({ authenticatedAt: at(NOW, -600_000) }), grant: publishGrant() })).toBe(false)
    expect(oldAuth.code()).toBe('approval-stale')
  })

  it('treats an unknown pending operation as conservative Operate-tier and denies without an approval', () => {
    // Sufficient (Operate-tier) authority still cannot approve an unknown
    // pending operation without a fresh approval.
    const h = harness({ approvals: directory(undefined), freshness: { status: () => 'absent' } })
    expect(h.decide(respond('approval_x', 'approve'), { assertion: assertion(), grant: grant({ tier: 'operate', operations: ['approval.respond'] }) })).toBe(false)
    expect(h.code()).toBe('approval-required')
  })

  it('allows a non-consequential deny without any approval', () => {
    const h = harness({ approvals: directory('repository.publish'), freshness: { status: () => 'absent' } })
    expect(h.decide(respond('approval_x', 'deny'), { assertion: assertion(), grant: grant() })).toBe(true)
    expect(h.audit.at(-1)).toMatchObject({ decision: 'allow', consequential: false, operation: 'approval.respond' })
  })
})

describe('@paios/capability revocation, policy, usage, and offline tolerance', () => {
  it('denies revoked principals, revoked grants, and locally disabled operations', () => {
    const principal = harness({ policy: policy({ isPrincipalRevoked: () => true }) })
    expect(principal.decide(prompt())).toBe(false)
    expect(principal.code()).toBe('principal-revoked')

    const revoked = harness({ policy: policy({ isGrantRevoked: () => true }) })
    expect(revoked.decide(prompt())).toBe(false)
    expect(revoked.code()).toBe('grant-revoked')

    const disabled = harness({ policy: policy({ isOperationEnabled: () => false }) })
    expect(disabled.decide(prompt())).toBe(false)
    expect(disabled.code()).toBe('policy-denied')
  })

  it('denies a distinct request once the grant usage limit is exhausted', () => {
    const h = harness()
    const once = grant({ maxUses: 1 })
    expect(h.decide(prompt('request_a'), { assertion: assertion({ requestId: 'request_a' }), grant: once })).toBe(true)
    expect(h.decide(prompt('request_b'), { assertion: assertion({ requestId: 'request_b' }), grant: once })).toBe(false)
    expect(h.code()).toBe('usage-exhausted')
  })

  it('finishes admitted narrow work while stale but denies new or broad work offline', () => {
    const stale = { value: false }
    const h = harness({ policy: policy({ statusStaleAt: () => stale.value }) })
    // admit a narrow grant while status is fresh
    expect(h.decide(prompt('request_a'), { assertion: assertion({ requestId: 'request_a' }), grant: grant() })).toBe(true)
    stale.value = true
    // continuation of the admitted grant with a new narrow request is tolerated
    expect(h.decide(prompt('request_b'), { assertion: assertion({ requestId: 'request_b' }), grant: grant() })).toBe(true)
    // a brand-new grant while stale is denied
    expect(h.decide(prompt('request_c'), { assertion: assertion({ requestId: 'request_c' }), grant: grant({ grantId: 'grant_new' }) })).toBe(false)
    expect(h.code()).toBe('status-stale')
    // a broad (publish-tier) operation on the admitted grant is still denied offline
    const broad = harness({ policy: policy({ statusStaleAt: () => true }), approvals: { operationFor: () => 'repository.publish' }, freshness: { status: () => 'fresh' } })
    expect(broad.decide(respond('approval_x', 'approve'), { assertion: assertion(), grant: grant({ tier: 'publish', operations: ['approval.respond', 'repository.publish'] }) })).toBe(false)
    expect(broad.code()).toBe('status-stale')
  })
})

describe('@paios/capability audit safety', () => {
  it('records allow and deny without leaking credentials or private payload', () => {
    const h = harness()
    const secretText = 'PRIVATE_PROMPT_SENTINEL'
    h.decide(prompt('request_1', secretText))
    h.decide(prompt('request_1', secretText), { assertion: assertion({ signature: 'z'.repeat(43) }), grant: grant() })
    const serialized = JSON.stringify(h.audit)
    expect(serialized).not.toContain(secretText)
    expect(serialized).not.toContain('assert-secret-value')
    expect(serialized).not.toContain('grant-secret-value')
    for (const entry of h.audit) {
      expect(entry).not.toHaveProperty('signature')
      expect(entry).not.toHaveProperty('text')
      expect(entry.auditVersion).toBe(1)
      expect(['allow', 'deny']).toContain(entry.decision)
    }
    expect(h.audit.map(entry => entry.decision)).toEqual(['allow', 'deny'])
  })
})

// --- End-to-end wiring: authorization strictly before idempotency ------------

class FakeExecutionTarget implements SessionCommandExecutionTarget {
  readonly sessionId = SESSION
  last: number | null = 4
  executions = 0
  async execute(): Promise<void> { this.executions += 1; if (this.last !== null) this.last += 1 }
  lastEventSeq(): number | null { return this.last }
  async flush(): Promise<boolean> { return true }
}

describe('@paios/capability wired into the session command service', () => {
  const roots: string[] = []
  afterEach(() => { for (const root of roots.splice(0).reverse()) rmSync(root, { recursive: true, force: true }) })

  function wired() {
    const root = mkdtempSync(join(tmpdir(), 'paios-capability-'))
    roots.push(root)
    const audit: AuditEntry[] = []
    const authorizer = new CapabilityAuthorizer({
      nodeId: NODE,
      now: () => NOW,
      verifyAssertion: verifier(new Set(['assert_root'])),
      verifyGrant: verifier(new Set(['node_alpha_grant'])),
      policy: policy(),
      approvals: { operationFor: () => undefined },
      freshness: { status: () => 'absent' },
      audit: { record: entry => { audit.push(entry) } },
    })
    const target = new FakeExecutionTarget()
    const service = new SessionCommandService(
      NODE,
      new SqliteSessionCommandStore({ path: join(root, 'commands.sqlite'), nodeId: NODE }),
      { resolve: () => target },
      authorizer.admission(),
    )
    return { audit, target, service }
  }

  async function submit(service: SessionCommandService, command: ProtocolCommand, authorization?: unknown): Promise<SessionCommandValue> {
    return service.submit(command, context, { authorization })
  }

  it('executes an authorized command and stores exactly one receipt', async () => {
    const { service, target } = wired()
    const value = await submit(service, prompt(), { assertion: assertion(), grant: grant() })
    expect(value).toMatchObject({ type: 'session.command.receipt', outcome: 'completed' })
    expect(target.executions).toBe(1)
    expect(service.stats().records).toBe(1)
    await service.dispose()
  })

  it('rejects an unauthorized new request as forbidden and never touches the store', async () => {
    const { service, target } = wired()
    const value = await submit(service, prompt(), { assertion: assertion({ signature: 'q'.repeat(43) }), grant: grant() })
    expect(value).toMatchObject({ type: 'session.command.closed', code: 'forbidden', retryable: false })
    expect(target.executions).toBe(0)
    expect(service.stats().records).toBe(0)
    await service.dispose()
  })

  it('runs authorization before idempotency so a stored receipt cannot rescue a now-invalid retry', async () => {
    const { service, target } = wired()
    const authorized = { assertion: assertion(), grant: grant() }
    const receipt = await submit(service, prompt(), authorized)
    expect(receipt).toMatchObject({ type: 'session.command.receipt', outcome: 'completed' })
    expect(service.stats().records).toBe(1)

    // Same requestId, forged assertion: authorization must deny before the store
    // lookup, so the caller gets forbidden — not the stored receipt.
    const forged = await submit(service, prompt(), { assertion: assertion({ signature: 'w'.repeat(43) }), grant: grant() })
    expect(forged).toMatchObject({ type: 'session.command.closed', code: 'forbidden' })
    expect(target.executions).toBe(1)
    expect(service.stats().records).toBe(1)

    // A correctly authorized identical retry still returns the durable receipt.
    const retry = await submit(service, prompt(), authorized)
    expect(retry).toEqual(receipt)
    await service.dispose()
  })
})
