// @paios/service-lifecycle — a pure, deterministic, offline, node-owned contract
// wrapping the M1.2 node kernel with clean startup/shutdown, reboot survival, a
// bounded health projection extending M1.2 node-core health, and node-local log
// retention. It executes nothing, grants nothing, and reads no process, signal,
// timer, clock, filesystem, or dsh runtime — the M5.x seam discipline.

export { SERVICE_LIFECYCLE_API_VERSION, SERVICE_LIMITS, isInstant, isToken } from './identity.js'

export {
  type Accumulator,
  type ServiceFailureReason,
  type ServiceLifecycleRecord,
  type ServiceLifecycleRecordKind,
  type ServiceLifecycleRegistry,
  type ServiceLifecycleRegistryFailureCode,
  type ServicePhase,
  type ServiceSummary,
  ServiceLifecycleRegistryError,
  applyRecord,
  foldServiceLifecycle,
  serviceLifecycleRecordSchema,
  summarize,
} from './registry.js'

export {
  type ServiceHealth,
  type ServiceHealthIssue,
  type ServiceHealthSource,
  type ServiceHealthState,
  ServiceHealthError,
  projectServiceHealth,
} from './health.js'

export {
  type LogSegmentKind,
  type LogSegmentRef,
  type RetentionFailureCode,
  type RetentionPlan,
  type RetentionPolicy,
  RetentionError,
  logSegmentRefSchema,
  planRetention,
  retentionPolicySchema,
} from './retention.js'

export {
  type LifecyclePlan,
  type LifecyclePlanIntent,
  type LifecycleResult,
  type QuiescenceProbe,
  type ServiceLifecycleFailure,
  ServiceLifecycle,
  ServiceLifecycleError,
} from './manager.js'
