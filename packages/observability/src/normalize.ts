import type { AuditEntry } from '@paios/capability'
import type { DelegationAuditEntry } from '@paios/delegation-authorization'
import type { ServiceLifecycleRecord } from '@paios/service-lifecycle'
import {
  OBSERVABILITY_API_VERSION,
  type ObservabilityRecord,
  parseRecord,
} from './record.js'

// Observability composes the existing typed decision/lifecycle records rather
// than re-implementing them (rule 4). Each normalizer maps one source record into
// a normalized `ObservabilityRecord`, round-tripped through `parseRecord` so the
// result is guaranteed valid and redaction-safe (the M6.2 guard). Session and
// transport dimensions have no pre-existing typed audit source, so the node emits
// their `ObservabilityRecord`s directly.

/**
 * Normalize an M2.6 capability authorization decision → a `policy`-dimension
 * record. The `requestId` is the trace `correlationId`; the decision's own code
 * is carried through.
 */
export function fromCapabilityAudit(entry: AuditEntry): Readonly<ObservabilityRecord> {
  return parseRecord({
    obsVersion: OBSERVABILITY_API_VERSION,
    recordId: `p:${entry.requestId}`,
    dimension: 'policy',
    outcome: entry.decision,
    code: entry.code,
    correlationId: entry.requestId,
    seq: 1,
    at: entry.decidedAt,
  })
}

/**
 * Normalize an M6.5 destination delegation decision → a `task`-dimension record
 * (a cross-node task authorization), keyed by the same `requestId`.
 */
export function fromDelegationAudit(entry: DelegationAuditEntry): Readonly<ObservabilityRecord> {
  return parseRecord({
    obsVersion: OBSERVABILITY_API_VERSION,
    recordId: `t:${entry.requestId}`,
    dimension: 'task',
    outcome: entry.decision,
    code: entry.code,
    correlationId: entry.requestId,
    seq: 1,
    at: entry.decidedAt,
  })
}

/**
 * Normalize an M7.1 service lifecycle transition → a `node`-dimension record. The
 * transition `kind` is the code (the phase gauge metrics reads), the `serviceId`
 * is the correlation, and the per-service `seq` orders the node's own trace.
 */
export function fromLifecycleRecord(record: ServiceLifecycleRecord): Readonly<ObservabilityRecord> {
  return parseRecord({
    obsVersion: OBSERVABILITY_API_VERSION,
    recordId: `n:${record.serviceId}:${record.seq}`,
    dimension: 'node',
    outcome: 'info',
    code: record.kind,
    correlationId: record.serviceId,
    seq: record.seq,
    at: record.at,
  })
}

// Type-only compat: the normalizers accept exactly the M2.6 / M6.5 / M7.1 source
// shapes. This block is erased at build (`dist/index.js` imports only zod); a
// drift in a source's decision/lifecycle vocabulary breaks the build here, the
// way M6.5 pins the M6.4 request shape.
type Extends<A, B> = [A] extends [B] ? true : never
const _capabilityDecisionCompat: Extends<AuditEntry['decision'], 'allow' | 'deny'> = true
const _capabilityCodeCompat: Extends<AuditEntry['code'], string> = true
const _capabilityKeyCompat: Extends<AuditEntry['requestId'], string> = true
const _delegationDecisionCompat: Extends<DelegationAuditEntry['decision'], 'allow' | 'deny'> = true
const _delegationKeyCompat: Extends<DelegationAuditEntry['requestId'], string> = true
const _lifecycleKeyCompat: Extends<ServiceLifecycleRecord['serviceId'], string> = true
const _lifecycleSeqCompat: Extends<ServiceLifecycleRecord['seq'], number> = true
void _capabilityDecisionCompat
void _capabilityCodeCompat
void _capabilityKeyCompat
void _delegationDecisionCompat
void _delegationKeyCompat
void _lifecycleKeyCompat
void _lifecycleSeqCompat
