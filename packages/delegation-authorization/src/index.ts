export {
  DELEGATION_AUTH_LIMITS,
  DELEGATION_AUTH_VERSION,
  DELEGATION_DENY_CODES,
  DelegationAuthorizationError,
  authorizeDelegation,
  type DelegationAuditEntry,
  type DelegationAuthorizationFailureCode,
  type DelegationDecision,
  type DelegationDenyCode,
  type DestinationPolicy,
  type EffectivePolicy,
  type EntityRef,
} from './authorization.js'

export {
  DelegationAuditTrail,
  type AuditRebuildOutcome,
  type AuditRecordOutcome,
  type AuditRecordStatus,
} from './trail.js'
