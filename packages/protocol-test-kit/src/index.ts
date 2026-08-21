// @paios/protocol-test-kit — a transport-agnostic conformance kit for the paios
// node protocol. Implement `NodeProtocolAdapter` for a node and hand it to
// `runConformance` to certify M2 schema, transport, replay, idempotency, and
// capability behavior.

export {
  TRANSPORT_VARIANTS,
  AUTHORIZATION_DEFECTS,
  type NodeProtocolAdapter,
  type KitTransportContext,
  type KitCommandInvocation,
  type KitStreamInvocation,
  type KitStreamReader,
  type KitReplayRange,
  type KitOutcome,
  type KitMintResult,
  type KitDescriptorKind,
  type KitValidationVerdict,
  type TransportVariant,
  type AuthorizationDefect,
} from './adapter.js'

export {
  PROTOCOL_TEST_KIT_VERSION,
  CONFORMANCE_VECTORS_VERSION,
  CONFORMANCE_BEHAVIORS,
  redactDetail,
  buildReport,
  type ConformanceBehavior,
  type ConformanceStatus,
  type ConformanceResult,
  type ConformanceSummary,
  type ConformanceReport,
} from './report.js'

export {
  buildVectors,
  replayRequest,
  at,
  KIT_SESSION_ID,
  SCHEMA_SENTINEL,
  CAPABILITY_DEFECT_SWEEP,
  type VectorContext,
  type ConformanceVectors,
  type ReplayVector,
  type SchemaVectors,
  type IdempotencyVectors,
  type CapabilityVectors,
} from './vectors.js'

export {
  runConformance,
  type RunConformanceOptions,
} from './runner.js'
