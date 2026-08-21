// @paios/observability — a pure, deterministic, offline, node-owned contract that
// projects one normalized, redaction-safe record stream into metrics, traces, and
// a rebuildable audit log across node/session/task/policy/transport. It composes
// the M2.6/M6.5/M7.1 audit and lifecycle vocabularies (never a second engine),
// reads no clock/timer/filesystem/socket/dsh runtime, and executes nothing.

export {
  OBSERVABILITY_API_VERSION,
  OBS_LIMITS,
  OBSERVABILITY_DIMENSIONS,
  OBSERVABILITY_OUTCOMES,
  type ObservabilityDimension,
  type ObservabilityFailureCode,
  type ObservabilityOutcome,
  type ObservabilityRecord,
  ObservabilityError,
  isInstant,
  isToken,
  observabilityRecordSchema,
  parseRecord,
  parseRecords,
} from './record.js'

export { type AuditLog, foldAuditLog } from './audit.js'

export {
  type DenyCount,
  type MetricSnapshot,
  projectMetrics,
} from './metrics.js'

export { type Trace, type TraceSpan, foldTrace } from './trace.js'

export {
  fromCapabilityAudit,
  fromDelegationAudit,
  fromLifecycleRecord,
} from './normalize.js'
