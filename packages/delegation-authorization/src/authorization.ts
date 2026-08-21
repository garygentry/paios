// Destination authorization: the destination node independently approves the scope
// of one bounded cross-node delegation and records a bounded audit entry.
//
// The destination DECIDES and RECORDS; the coordinator only CARRIED the request.
// The coordinator's intent (an M6.4 `DelegationRequest`) is INPUT, NEVER TRUSTED —
// the destination re-parses it with its own schema (accepting any tier) and
// independently enforces the read-only ceiling against its OWN local policy, so an
// over-broad request is denied and audited rather than obeyed. An allow narrows the
// scope to exactly the referenced entity at the read-only tier — never the workspace
// or its underlying source (rules 4, 5). It executes nothing and issues no signed
// grant; the `EffectivePolicy` is a scope decision, not a credential.

import { PRIVILEGE_TIERS, type PrivilegeTier } from '@paios/capability'
import { COORDINATOR_LIMITS, COORDINATOR_VERSION, READ_ONLY_TIER } from '@paios/coordinator'
import type { DelegationRequest } from '@paios/coordinator'
import type { SharedEntityKind } from '@paios/shared-entities'
import { z } from 'zod'

export const DELEGATION_AUTH_VERSION = 1 as const

export const DELEGATION_AUTH_LIMITS = Object.freeze({
  // The destination accepts exactly the question bound the coordinator forms, so a
  // well-formed M6.4 request always parses here (a broader one is a deny, not a throw).
  questionCharacters: COORDINATOR_LIMITS.questionCharacters,
  entries: 4096,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
// Bounded single-line free text: no C0 control character and no DEL.
const NO_CONTROL = /^[^\u0000-\u001f\u007f]+$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

function rank(tier: PrivilegeTier): number {
  return PRIVILEGE_TIERS.indexOf(tier)
}

// Non-widening cap (the M2.6 delegation discipline): the effective tier is never
// broader than the policy's ceiling for the entity.
function minTier(a: PrivilegeTier, b: PrivilegeTier): PrivilegeTier {
  return rank(a) <= rank(b) ? a : b
}

const idSchema = z.string().regex(ID)
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})
const questionSchema = z.string().min(1).max(DELEGATION_AUTH_LIMITS.questionCharacters).regex(NO_CONTROL)
const kindSchema = z.enum(['node', 'workspace', 'repo', 'service', 'project', 'document'])
const tierSchema = z.enum(PRIVILEGE_TIERS)

// --- Errors ------------------------------------------------------------------

// Only structural misuse throws — a garbage payload that cannot be keyed to a
// `requestId` is a transport fault, not an authorization decision. Every genuine
// authorization outcome (allow AND every deny) is returned as DATA with an audit
// entry, so the destination can record its "no".
export type DelegationAuthorizationFailureCode = 'invalid-input' | 'capacity' | 'audit-conflict'

export class DelegationAuthorizationError extends Error {
  override readonly name = 'DelegationAuthorizationError'

  constructor(readonly code: DelegationAuthorizationFailureCode) {
    super(code)
  }
}

// --- Shared shapes -----------------------------------------------------------

export interface EntityRef {
  readonly entityId: string
  readonly kind: SharedEntityKind
}

// The destination's approved scope. Read-only tier + the SINGLE referenced entity —
// narrower than the workspace the request targets. Not a credential: no key, token,
// signature, grantId, or address.
export interface EffectivePolicy {
  readonly tier: PrivilegeTier
  readonly resource: EntityRef
}

export const DELEGATION_DENY_CODES = [
  'audience-mismatch',
  'peer-unrecognized',
  'scope-too-broad',
  'entity-unavailable',
  'policy-denied',
] as const
export type DelegationDenyCode = typeof DELEGATION_DENY_CODES[number]

// A bounded, redaction-safe audit entry — ids, enums, and timestamps only. No
// question text, summary, content, address, credential, or host detail (the M2.6
// `AuditEntry` shape, minus any payload). `requestId` is the provenance key;
// `peerNodeId` is caller provenance.
export interface DelegationAuditEntry {
  readonly auditVersion: typeof DELEGATION_AUTH_VERSION
  readonly requestId: string
  readonly decidedAt: string
  readonly decision: 'allow' | 'deny'
  readonly code: 'allow' | DelegationDenyCode
  readonly destinationNodeId: string
  readonly peerNodeId: string
  readonly entityRef: EntityRef
  readonly requestedTier: PrivilegeTier
  readonly effectiveTier?: PrivilegeTier
}

export type DelegationDecision =
  | {
      readonly decision: 'allow'
      readonly code: 'allow'
      readonly effectivePolicy: EffectivePolicy
      readonly audit: DelegationAuditEntry
    }
  | {
      readonly decision: 'deny'
      readonly code: DelegationDenyCode
      readonly audit: DelegationAuditEntry
    }

// --- Local policy seam (the destination's OWN authority, M2.6 `LocalPolicy` style) --

export interface DestinationPolicy {
  /** This destination node's id. */
  readonly nodeId: string
  /** Is the delegating peer a recognized peer node? A LOCAL check — not a central credential store. */
  recognizesPeer(peerNodeId: string): boolean
  /**
   * The maximum tier the destination will share for this entity to this peer;
   * `undefined` ⇒ the entity is not shareable (`entity-unavailable`). The read-only
   * ceiling is enforced independently, so a broader return still caps at `observe`.
   */
  sharingCeiling(peerNodeId: string, entityRef: EntityRef): PrivilegeTier | undefined
  /** A dynamic gate (e.g. sharing currently paused for this entity). */
  isSharingEnabled(entityRef: EntityRef): boolean
}

// --- Destination-side request re-parse (never trust the coordinator) ----------

// The destination's OWN schema. Unlike M6.4's `observe`-literal, it accepts ANY
// tier — precisely so an over-broad tier becomes an auditable `scope-too-broad`
// DENY here, rather than depending on the coordinator having restricted it.
const destinationRequestSchema = z.strictObject({
  coordinationVersion: z.literal(COORDINATOR_VERSION),
  requestId: idSchema,
  target: z.strictObject({
    nodeId: idSchema,
    workspaceId: idSchema,
    sessionId: idSchema.optional(),
  }),
  entityRef: z.strictObject({ entityId: idSchema, kind: kindSchema }),
  tier: tierSchema,
  question: questionSchema,
  issuedAt: timestampSchema,
})

type DestinationRequest = z.output<typeof destinationRequestSchema>

// Type-only compat: M6.5 authorizes exactly the M6.4-formed request shape (widened
// only to accept — and then independently reject — any tier it might carry).
type AuthorizesM64Request = DelegationRequest extends DestinationRequest ? true : never
const _authorizesM64Request: AuthorizesM64Request = true
void _authorizesM64Request

// --- Authorization -----------------------------------------------------------

function auditEntry(
  decision: 'allow' | 'deny',
  code: 'allow' | DelegationDenyCode,
  request: DestinationRequest,
  peerNodeId: string,
  destinationNodeId: string,
  requestedTier: PrivilegeTier,
  effectiveTier: PrivilegeTier | undefined,
  decidedAt: string,
): DelegationAuditEntry {
  return deepFreeze({
    auditVersion: DELEGATION_AUTH_VERSION,
    requestId: request.requestId,
    decidedAt,
    decision,
    code,
    destinationNodeId,
    peerNodeId,
    entityRef: { entityId: request.entityRef.entityId, kind: request.entityRef.kind },
    requestedTier,
    ...(effectiveTier ? { effectiveTier } : {}),
  })
}

/**
 * Independently authorize one delegation on the destination's OWN policy and produce
 * a decision + audit entry. Fail-closed: an over-broad tier, an unrecognized peer, an
 * unavailable entity, a paused gate, or a wrong audience is a DENY (returned as data,
 * with an audit entry). An allow narrows scope to exactly the referenced entity at the
 * read-only tier. Only a structurally unparseable request or a malformed `decidedAt`
 * throws `invalid-input` — those cannot be keyed to a `requestId` to audit.
 */
export function authorizeDelegation(
  rawRequest: unknown,
  peerNodeId: string,
  policy: DestinationPolicy,
  decidedAt: string,
): DelegationDecision {
  if (!timestampSchema.safeParse(decidedAt).success) throw new DelegationAuthorizationError('invalid-input')
  if (!idSchema.safeParse(peerNodeId).success) throw new DelegationAuthorizationError('invalid-input')

  const parsed = destinationRequestSchema.safeParse(rawRequest)
  if (!parsed.success) throw new DelegationAuthorizationError('invalid-input')
  const request = parsed.data

  const requestedTier = request.tier
  const deny = (code: DelegationDenyCode): DelegationDecision => ({
    decision: 'deny',
    code,
    audit: auditEntry('deny', code, request, peerNodeId, policy.nodeId, requestedTier, undefined, decidedAt),
  })

  // Is this delegation even addressed to this destination node?
  if (request.target.nodeId !== policy.nodeId) return deny('audience-mismatch')
  // A local recognition check on the delegating peer (rule 4 — nothing centralized).
  if (!policy.recognizesPeer(peerNodeId)) return deny('peer-unrecognized')
  // Read-only ceiling — enforced independently, never trusting the coordinator's intent.
  if (rank(requestedTier) > rank(READ_ONLY_TIER)) return deny('scope-too-broad')

  const entityRef: EntityRef = { entityId: request.entityRef.entityId, kind: request.entityRef.kind }
  const ceiling = policy.sharingCeiling(peerNodeId, entityRef)
  // The entity is not shareable to this peer at all.
  if (ceiling === undefined) return deny('entity-unavailable')
  // A dynamic sharing gate (e.g. currently paused).
  if (!policy.isSharingEnabled(entityRef)) return deny('policy-denied')

  // Allow: the effective tier is capped by the policy ceiling (never widened), and
  // scope is narrowed to exactly the referenced entity — never the workspace the
  // request targets, never its underlying source.
  const effectiveTier = minTier(requestedTier, ceiling)
  const effectivePolicy: EffectivePolicy = deepFreeze({
    tier: effectiveTier,
    resource: { entityId: entityRef.entityId, kind: entityRef.kind },
  })
  return {
    decision: 'allow',
    code: 'allow',
    effectivePolicy,
    audit: auditEntry('allow', 'allow', request, peerNodeId, policy.nodeId, requestedTier, effectiveTier, decidedAt),
  }
}
