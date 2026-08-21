import type { ProtocolCommand } from '@paios/protocol'
import type { TransportIdentityContext } from '@paios/transport'
import { z, type ZodType } from 'zod'

export const CAPABILITY_VERSION = 1 as const

export const CAPABILITY_LIMITS = Object.freeze({
  clockSkewMilliseconds: 60_000,
  assertionLifetimeMilliseconds: 5 * 60 * 1_000,
  stepUpFreshnessMilliseconds: 5 * 60 * 1_000,
  maxDelegationDepth: 4,
  grantOperations: 32,
  resourceSelectors: 32,
  trackedRequests: 4_096,
  trackedGrants: 1_024,
  maxUsesCeiling: 4_096,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:*-]{0,79})$/
const SELECTOR = /^[A-Za-z0-9*](?:[A-Za-z0-9._:*-]{0,127})$/
const SIGNATURE = /^[A-Za-z0-9_-]{16,512}$/
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const idSchema = z.string().regex(ID)
const tokenSchema = z.string().regex(TOKEN)
const selectorSchema = z.string().regex(SELECTOR)
const signatureSchema = z.string().regex(SIGNATURE)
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

// --- Privilege tiers ---------------------------------------------------------

export const PRIVILEGE_TIERS = ['observe', 'workspace', 'publish', 'operate', 'administer'] as const
export type PrivilegeTier = typeof PRIVILEGE_TIERS[number]
const tierRank: Readonly<Record<PrivilegeTier, number>> = Object.freeze({
  observe: 0, workspace: 1, publish: 2, operate: 3, administer: 4,
})
const tierSchema = z.enum(PRIVILEGE_TIERS)

// Operation of a pending approval, mirroring M2.1 `approval.requested`.
export const APPROVAL_OPERATIONS = [
  'workspace.write',
  'process.execute',
  'network.access',
  'external.effect',
  'repository.publish',
  'service.operate',
] as const
export type ApprovalOperation = typeof APPROVAL_OPERATIONS[number]

const operationTier: Readonly<Record<ApprovalOperation, PrivilegeTier>> = Object.freeze({
  'workspace.write': 'workspace',
  'process.execute': 'operate',
  'network.access': 'operate',
  'service.operate': 'operate',
  'external.effect': 'publish',
  'repository.publish': 'publish',
})

export function tierForOperation(operation: ApprovalOperation): PrivilegeTier {
  return operationTier[operation]
}

// --- Strict caller assertion -------------------------------------------------

const callerAssertionValueSchema = z.strictObject({
  assertionVersion: z.literal(CAPABILITY_VERSION),
  userId: idSchema,
  deviceId: idSchema,
  gatewayServiceId: idSchema,
  audienceNodeId: idSchema,
  requestId: idSchema,
  authenticatedAt: timeSchema,
  issuedAt: timeSchema,
  expiresAt: timeSchema,
  signerKeyId: idSchema,
  signature: signatureSchema,
}).superRefine((value, context) => {
  if (Date.parse(value.expiresAt) <= Date.parse(value.issuedAt)) {
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'invalid interval' })
  }
})

export const callerAssertionSchema = callerAssertionValueSchema.transform(deepFreeze)
export type CallerAssertion = z.output<typeof callerAssertionSchema>

// --- Strict node-issued grant and delegation ---------------------------------

const delegationLinkSchema = z.strictObject({
  principal: z.strictObject({ userId: idSchema, deviceId: idSchema }),
  operations: z.array(tokenSchema).min(1).max(CAPABILITY_LIMITS.grantOperations),
  resourceSelectors: z.array(selectorSchema).min(1).max(CAPABILITY_LIMITS.resourceSelectors),
  tier: tierSchema,
  expiresAt: timeSchema,
})

const nodeGrantValueSchema = z.strictObject({
  grantVersion: z.literal(CAPABILITY_VERSION),
  grantId: idSchema,
  nodeId: idSchema,
  principal: z.strictObject({ userId: idSchema, deviceId: idSchema }),
  scope: z.strictObject({
    workspaceId: idSchema.optional(),
    sessionId: idSchema.optional(),
  }),
  operations: z.array(tokenSchema).min(1).max(CAPABILITY_LIMITS.grantOperations),
  resourceSelectors: z.array(selectorSchema).min(1).max(CAPABILITY_LIMITS.resourceSelectors),
  tier: tierSchema,
  requiredApprovalLevel: tierSchema,
  issuedAt: timeSchema,
  expiresAt: timeSchema,
  maxUses: z.number().int().safe().positive().max(CAPABILITY_LIMITS.maxUsesCeiling),
  signerKeyId: idSchema,
  signature: signatureSchema,
  delegation: z.array(delegationLinkSchema).max(CAPABILITY_LIMITS.maxDelegationDepth).optional(),
}).superRefine((value, context) => {
  if (Date.parse(value.expiresAt) <= Date.parse(value.issuedAt)) {
    context.addIssue({ code: 'custom', path: ['expiresAt'], message: 'invalid interval' })
  }
})

export const nodeGrantSchema = nodeGrantValueSchema.transform(deepFreeze)
export type NodeGrant = z.output<typeof nodeGrantSchema>
export type GrantDelegationLink = NodeGrant extends { delegation?: readonly (infer L)[] } ? L : never

export class CapabilityValidationError extends Error {
  override readonly name = 'CapabilityValidationError'
  constructor(readonly kind: 'assertion' | 'grant') { super(kind) }
}

function parseStrict<T>(schema: ZodType<T>, input: unknown, kind: 'assertion' | 'grant'): T {
  const result = schema.safeParse(input)
  if (!result.success) throw new CapabilityValidationError(kind)
  return result.data
}

export const parseCallerAssertion = (input: unknown): CallerAssertion =>
  parseStrict(callerAssertionSchema, input, 'assertion')
export const parseNodeGrant = (input: unknown): NodeGrant =>
  parseStrict(nodeGrantSchema, input, 'grant')

// --- Signature canonicalization ----------------------------------------------

export function canonicalAssertion(assertion: CallerAssertion): string {
  return JSON.stringify([
    'paios.caller-assertion.v1',
    assertion.assertionVersion,
    assertion.userId,
    assertion.deviceId,
    assertion.gatewayServiceId,
    assertion.audienceNodeId,
    assertion.requestId,
    assertion.authenticatedAt,
    assertion.issuedAt,
    assertion.expiresAt,
    assertion.signerKeyId,
  ])
}

export function canonicalGrant(grant: NodeGrant): string {
  return JSON.stringify([
    'paios.node-grant.v1',
    grant.grantVersion,
    grant.grantId,
    grant.nodeId,
    grant.principal.userId,
    grant.principal.deviceId,
    grant.scope.workspaceId ?? null,
    grant.scope.sessionId ?? null,
    grant.operations,
    grant.resourceSelectors,
    grant.tier,
    grant.requiredApprovalLevel,
    grant.issuedAt,
    grant.expiresAt,
    grant.maxUses,
    grant.signerKeyId,
    (grant.delegation ?? []).map(link => [
      link.principal.userId,
      link.principal.deviceId,
      link.operations,
      link.resourceSelectors,
      link.tier,
      link.expiresAt,
    ]),
  ])
}

// --- Injected dependencies ---------------------------------------------------

export interface SignatureVerifier {
  verify(signerKeyId: string, canonicalValue: string, signature: string): boolean
}

export interface LocalPolicy {
  /** Current signed revocation epoch and its freshness horizon. */
  statusStaleAt(now: string): boolean
  isPrincipalRevoked(principal: { userId: string; deviceId: string }): boolean
  isGrantRevoked(grantId: string): boolean
  /** Whether local policy currently enables an operation at the given tier. */
  isOperationEnabled(operation: string, tier: PrivilegeTier): boolean
  /** Optional session→workspace binding for workspace-scoped grants. */
  workspaceForSession?(sessionId: string): string | undefined
}

export interface ApprovalDirectory {
  operationFor(sessionId: string, approvalId: string): ApprovalOperation | undefined
}

export type ApprovalFreshnessState = 'fresh' | 'stale' | 'absent'

export interface ApprovalFreshness {
  status(sessionId: string, operation: string, now: string): ApprovalFreshnessState
}

export const CAPABILITY_DENY_CODES = [
  'assertion-invalid',
  'assertion-expired',
  'assertion-audience',
  'assertion-replay',
  'grant-invalid',
  'grant-expired',
  'grant-scope',
  'grant-operation',
  'resource-mismatch',
  'delegation-overreach',
  'principal-revoked',
  'grant-revoked',
  'approval-required',
  'approval-stale',
  'status-stale',
  'usage-exhausted',
  'policy-denied',
  'capacity',
] as const
export type CapabilityDenyCode = typeof CAPABILITY_DENY_CODES[number]

export interface AuditEntry {
  readonly auditVersion: 1
  readonly decidedAt: string
  readonly decision: 'allow' | 'deny'
  readonly code: 'allow' | CapabilityDenyCode
  readonly requestId: string
  readonly nodeId: string
  readonly sessionId: string
  readonly commandType: ProtocolCommand['type']
  readonly operation: string
  readonly tier: PrivilegeTier
  readonly consequential: boolean
  readonly principal: { readonly userId: string; readonly deviceId: string }
  readonly gatewayServiceId: string
  readonly grantId?: string
  readonly delegationDepth: number
}

export interface AuditSink {
  record(entry: Readonly<AuditEntry>): void
}

export interface CapabilityAuthorizerDependencies {
  readonly nodeId: string
  readonly now: () => string
  readonly verifyAssertion: SignatureVerifier
  readonly verifyGrant: SignatureVerifier
  readonly policy: LocalPolicy
  readonly approvals: ApprovalDirectory
  readonly freshness: ApprovalFreshness
  readonly audit: AuditSink
}

// --- Command → operation/tier mapping ----------------------------------------

interface RequiredAuthority {
  readonly operations: readonly string[]
  readonly operation: string
  readonly tier: PrivilegeTier
  readonly consequential: boolean
  readonly resources: readonly string[]
}

function requiredAuthority(
  command: ProtocolCommand,
  approvals: ApprovalDirectory,
  approvalRequirement: PrivilegeTier,
): RequiredAuthority {
  const sessionResource = `session:${command.sessionId}`
  switch (command.type) {
    case 'session.prompt':
      return { operations: ['session.prompt'], operation: 'session.prompt', tier: 'workspace', consequential: false, resources: [sessionResource] }
    case 'session.steer':
      return { operations: ['session.steer'], operation: 'session.steer', tier: 'workspace', consequential: false, resources: [sessionResource] }
    case 'session.interrupt':
      return { operations: ['session.interrupt'], operation: 'session.interrupt', tier: 'workspace', consequential: false, resources: [sessionResource] }
    case 'approval.respond': {
      const approvalResource = `approval:${command.payload.approvalId}`
      const resources = [sessionResource, approvalResource]
      // Denying is always the safe direction: session-scoped, non-consequential.
      if (command.payload.decision === 'deny') {
        return { operations: ['approval.respond'], operation: 'approval.respond', tier: 'workspace', consequential: false, resources }
      }
      const pending = approvals.operationFor(command.sessionId, command.payload.approvalId)
      // Unknown pending operation ⇒ conservative Operate-tier consequential.
      const operation: string = pending ?? 'service.operate'
      const tier: PrivilegeTier = pending ? tierForOperation(pending) : 'operate'
      const threshold = Math.min(tierRank[approvalRequirement], tierRank.publish)
      const consequential = tierRank[tier] >= threshold || pending === undefined
      return {
        operations: pending ? ['approval.respond', pending] : ['approval.respond'],
        operation,
        tier,
        consequential,
        resources,
      }
    }
  }
}

// --- Coverage helpers --------------------------------------------------------

function operationCovered(granted: readonly string[], required: string): boolean {
  return granted.includes('*') || granted.includes(required)
}

function selectorCovers(selector: string, required: string): boolean {
  if (selector === '*' || selector === required) return true
  if (selector.endsWith(':*')) return required.startsWith(selector.slice(0, -1))
  return false
}

function resourceCovered(selectors: readonly string[], required: string): boolean {
  return selectors.some(selector => selectorCovers(selector, required))
}

interface EffectiveAuthority {
  readonly principal: { readonly userId: string; readonly deviceId: string }
  readonly operations: readonly string[]
  readonly resourceSelectors: readonly string[]
  readonly tier: PrivilegeTier
  readonly earliestExpiry: number
  readonly depth: number
}

// Validate the delegation chain is non-widening and return the leaf authority.
function effectiveAuthority(grant: NodeGrant): EffectiveAuthority | 'overreach' {
  let operations: readonly string[] = grant.operations
  let selectors: readonly string[] = grant.resourceSelectors
  let tier: PrivilegeTier = grant.tier
  let principal = grant.principal
  let earliest = Date.parse(grant.expiresAt)
  for (const link of grant.delegation ?? []) {
    if (!link.operations.every(op => operationCovered(operations, op))) return 'overreach'
    if (!link.resourceSelectors.every(sel => selectors.some(parent => selectorCovers(parent, sel)))) {
      return 'overreach'
    }
    if (tierRank[link.tier] > tierRank[tier]) return 'overreach'
    if (Date.parse(link.expiresAt) > earliest) return 'overreach'
    operations = link.operations
    selectors = link.resourceSelectors
    tier = link.tier
    principal = link.principal
    earliest = Math.min(earliest, Date.parse(link.expiresAt))
  }
  return {
    principal,
    operations,
    resourceSelectors: selectors,
    tier,
    earliestExpiry: earliest,
    depth: grant.delegation?.length ?? 0,
  }
}

// --- Authorizer --------------------------------------------------------------

interface SeenRequest {
  readonly signature: string
  readonly grantId: string
}

export class CapabilityAuthorizer {
  private readonly seenRequests = new Map<string, SeenRequest>()
  private readonly grantUsage = new Map<string, Set<string>>()
  private readonly admittedGrants = new Set<string>()

  constructor(private readonly deps: CapabilityAuthorizerDependencies) {
    if (!ID.test(deps.nodeId)) throw new Error('invalid authorizer node id')
  }

  admission(): (
    context: Readonly<TransportIdentityContext>,
    command: ProtocolCommand,
    authorization?: unknown,
  ) => boolean {
    return (context, command, authorization) => this.authorize(context, command, authorization)
  }

  private authorize(
    context: Readonly<TransportIdentityContext>,
    command: ProtocolCommand,
    authorization: unknown,
  ): boolean {
    const now = this.deps.now()
    const nowMs = Date.parse(now)
    const skew = CAPABILITY_LIMITS.clockSkewMilliseconds

    // Envelope + assertion structure.
    const envelope = authorization as { assertion?: unknown; grant?: unknown } | undefined
    if (!envelope || typeof envelope !== 'object') {
      return this.denyEarly(command, 'assertion-invalid', now)
    }
    let assertion: CallerAssertion
    let grant: NodeGrant
    try { assertion = parseCallerAssertion(envelope.assertion) }
    catch { return this.denyEarly(command, 'assertion-invalid', now) }
    try { grant = parseNodeGrant(envelope.grant) }
    catch { return this.denyWith(command, assertion, undefined, 'grant-invalid', 'operation', 'workspace', false, now) }

    // Assertion binding.
    if (assertion.audienceNodeId !== this.deps.nodeId
      || assertion.audienceNodeId !== command.nodeId
      || assertion.gatewayServiceId !== context.peerId) {
      return this.denyWith(command, assertion, grant, 'assertion-audience', 'operation', 'workspace', false, now)
    }
    if (assertion.requestId !== command.requestId) {
      return this.denyWith(command, assertion, grant, 'assertion-invalid', 'operation', 'workspace', false, now)
    }
    if (!this.deps.verifyAssertion.verify(assertion.signerKeyId, canonicalAssertion(assertion), assertion.signature)) {
      return this.denyWith(command, assertion, grant, 'assertion-invalid', 'operation', 'workspace', false, now)
    }
    // Assertion freshness.
    if (Date.parse(assertion.issuedAt) > nowMs + skew
      || Date.parse(assertion.authenticatedAt) > nowMs + skew
      || nowMs >= Date.parse(assertion.expiresAt)
      || Date.parse(assertion.expiresAt) - Date.parse(assertion.issuedAt)
        > CAPABILITY_LIMITS.assertionLifetimeMilliseconds) {
      return this.denyWith(command, assertion, grant, 'assertion-expired', 'operation', 'workspace', false, now)
    }
    // Replay: a distinct assertion for a still-seen request is refused; an
    // identical retry (same signature) is a legitimate idempotent retry.
    const seen = this.seenRequests.get(command.requestId)
    const isRetry = seen !== undefined && seen.signature === assertion.signature
    if (seen !== undefined && seen.signature !== assertion.signature) {
      return this.denyWith(command, assertion, grant, 'assertion-replay', 'operation', 'workspace', false, now)
    }

    // Grant signature + node binding.
    if (grant.nodeId !== command.nodeId
      || !this.deps.verifyGrant.verify(grant.signerKeyId, canonicalGrant(grant), grant.signature)) {
      return this.denyWith(command, assertion, grant, 'grant-invalid', 'operation', grant.tier, false, now)
    }
    // Delegation chain (validated, never executed across nodes).
    const effective = effectiveAuthority(grant)
    if (effective === 'overreach') {
      return this.denyWith(command, assertion, grant, 'delegation-overreach', 'operation', grant.tier, false, now)
    }
    // Effective principal must match the assertion principal.
    if (effective.principal.userId !== assertion.userId
      || effective.principal.deviceId !== assertion.deviceId) {
      return this.denyWith(command, assertion, grant, 'grant-invalid', 'operation', effective.tier, false, now)
    }
    // Grant / delegation expiry.
    if (Date.parse(grant.issuedAt) > nowMs + skew || nowMs >= effective.earliestExpiry) {
      return this.denyWith(command, assertion, grant, 'grant-expired', 'operation', effective.tier, false, now)
    }
    // Scope.
    if (grant.scope.sessionId !== undefined && grant.scope.sessionId !== command.sessionId) {
      return this.denyWith(command, assertion, grant, 'grant-scope', 'operation', effective.tier, false, now)
    }
    if (grant.scope.workspaceId !== undefined) {
      const workspace = this.deps.policy.workspaceForSession?.(command.sessionId)
      if (workspace !== grant.scope.workspaceId) {
        return this.denyWith(command, assertion, grant, 'grant-scope', 'operation', effective.tier, false, now)
      }
    }

    // Required authority for this exact command.
    const required = requiredAuthority(command, this.deps.approvals, grant.requiredApprovalLevel)

    if (!required.operations.every(op => operationCovered(effective.operations, op))
      || tierRank[required.tier] > tierRank[effective.tier]) {
      return this.denyWith(command, assertion, grant, 'grant-operation', required.operation, required.tier, required.consequential, now)
    }
    if (!required.resources.every(resource => resourceCovered(effective.resourceSelectors, resource))) {
      return this.denyWith(command, assertion, grant, 'resource-mismatch', required.operation, required.tier, required.consequential, now)
    }
    if (!this.deps.policy.isOperationEnabled(required.operation, required.tier)) {
      return this.denyWith(command, assertion, grant, 'policy-denied', required.operation, required.tier, required.consequential, now)
    }
    // Revocation.
    if (this.deps.policy.isPrincipalRevoked(assertion)) {
      return this.denyWith(command, assertion, grant, 'principal-revoked', required.operation, required.tier, required.consequential, now)
    }
    if (this.deps.policy.isGrantRevoked(grant.grantId)) {
      return this.denyWith(command, assertion, grant, 'grant-revoked', required.operation, required.tier, required.consequential, now)
    }
    // Consequential operations require a fresh operation-bound approval and
    // recent step-up authentication; network membership never suffices.
    if (required.consequential) {
      const state = this.deps.freshness.status(command.sessionId, required.operation, now)
      if (state === 'absent') {
        return this.denyWith(command, assertion, grant, 'approval-required', required.operation, required.tier, true, now)
      }
      if (state === 'stale'
        || nowMs - Date.parse(assertion.authenticatedAt) > CAPABILITY_LIMITS.stepUpFreshnessMilliseconds) {
        return this.denyWith(command, assertion, grant, 'approval-stale', required.operation, required.tier, true, now)
      }
    }
    // Offline/stale tolerance: finish already-admitted narrow work; deny new
    // broad remote work when revocation status is too stale.
    if (this.deps.policy.statusStaleAt(now)) {
      const admitted = this.admittedGrants.has(grant.grantId)
      const broad = tierRank[required.tier] >= tierRank.publish
      if (!admitted || broad) {
        return this.denyWith(command, assertion, grant, 'status-stale', required.operation, required.tier, required.consequential, now)
      }
    }
    // Usage limit: distinct requests per grant, retries excluded.
    if (!isRetry) {
      const used = this.grantUsage.get(grant.grantId)
      if (used && used.size >= grant.maxUses && !used.has(command.requestId)) {
        return this.denyWith(command, assertion, grant, 'usage-exhausted', required.operation, required.tier, required.consequential, now)
      }
      if (this.seenRequests.size >= CAPABILITY_LIMITS.trackedRequests
        || (!this.grantUsage.has(grant.grantId)
          && this.grantUsage.size >= CAPABILITY_LIMITS.trackedGrants)) {
        return this.denyWith(command, assertion, grant, 'capacity', required.operation, required.tier, required.consequential, now)
      }
    }

    return this.allow(command, assertion, grant, effective, required, isRetry, now)
  }

  private allow(
    command: ProtocolCommand,
    assertion: CallerAssertion,
    grant: NodeGrant,
    effective: EffectiveAuthority,
    required: RequiredAuthority,
    isRetry: boolean,
    now: string,
  ): boolean {
    try {
      this.emit('allow', 'allow', command, assertion, grant.grantId, effective.depth, required, now)
    } catch {
      return false
    }
    if (!isRetry) {
      this.seenRequests.set(command.requestId, { signature: assertion.signature, grantId: grant.grantId })
      const used = this.grantUsage.get(grant.grantId) ?? new Set<string>()
      used.add(command.requestId)
      this.grantUsage.set(grant.grantId, used)
      this.admittedGrants.add(grant.grantId)
    }
    return true
  }

  private denyEarly(command: ProtocolCommand, code: CapabilityDenyCode, now: string): boolean {
    try {
      this.deps.audit.record(deepFreeze({
        auditVersion: 1 as const,
        decidedAt: now,
        decision: 'deny' as const,
        code,
        requestId: command.requestId,
        nodeId: command.nodeId,
        sessionId: command.sessionId,
        commandType: command.type,
        operation: 'unknown',
        tier: 'workspace' as PrivilegeTier,
        consequential: false,
        principal: { userId: 'unknown', deviceId: 'unknown' },
        gatewayServiceId: 'unknown',
        delegationDepth: 0,
      }))
    } catch { /* audit failure never authorizes */ }
    return false
  }

  private denyWith(
    command: ProtocolCommand,
    assertion: CallerAssertion,
    grant: NodeGrant | undefined,
    code: CapabilityDenyCode,
    operation: string,
    tier: PrivilegeTier,
    consequential: boolean,
    now: string,
  ): boolean {
    try {
      this.deps.audit.record(deepFreeze({
        auditVersion: 1 as const,
        decidedAt: now,
        decision: 'deny' as const,
        code,
        requestId: command.requestId,
        nodeId: command.nodeId,
        sessionId: command.sessionId,
        commandType: command.type,
        operation,
        tier,
        consequential,
        principal: { userId: assertion.userId, deviceId: assertion.deviceId },
        gatewayServiceId: assertion.gatewayServiceId,
        ...(grant ? { grantId: grant.grantId } : {}),
        delegationDepth: grant?.delegation?.length ?? 0,
      }))
    } catch { /* audit failure never authorizes */ }
    return false
  }

  private emit(
    decision: 'allow' | 'deny',
    code: 'allow' | CapabilityDenyCode,
    command: ProtocolCommand,
    assertion: CallerAssertion,
    grantId: string,
    delegationDepth: number,
    required: RequiredAuthority,
    now: string,
  ): void {
    this.deps.audit.record(deepFreeze({
      auditVersion: 1 as const,
      decidedAt: now,
      decision,
      code,
      requestId: command.requestId,
      nodeId: command.nodeId,
      sessionId: command.sessionId,
      commandType: command.type,
      operation: required.operation,
      tier: required.tier,
      consequential: required.consequential,
      principal: { userId: assertion.userId, deviceId: assertion.deviceId },
      gatewayServiceId: assertion.gatewayServiceId,
      grantId,
      delegationDepth,
    }))
  }
}
