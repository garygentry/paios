import { z, type ZodType } from 'zod'

export const PROTOCOL_VERSION = 1 as const

export const PROTOCOL_LIMITS = Object.freeze({
  idCharacters: 128,
  tokenCharacters: 80,
  labelCharacters: 80,
  supportedVersions: 8,
  capabilities: 64,
  healthIssues: 32,
  commandTextUtf8Bytes: 16 * 1024,
  eventTextUtf8Bytes: 64 * 1024,
  validationIssues: 16,
  validationPathSegments: 8,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,79})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function utf8ByteLength(value: string): number {
  let bytes = 0
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index)
    if (unit < 0x80) bytes += 1
    else if (unit < 0x800) bytes += 2
    else if (unit >= 0xd800 && unit <= 0xdbff
      && index + 1 < value.length
      && value.charCodeAt(index + 1) >= 0xdc00
      && value.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4
      index += 1
    } else bytes += 3
  }
  return bytes
}

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

const opaqueIdSchema = z.string().regex(ID)
const tokenSchema = z.string().regex(TOKEN)
const labelSchema = z.string()
  .min(1)
  .max(PROTOCOL_LIMITS.labelCharacters)
  .refine(value => value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value))
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})
const sequenceSchema = z.number().int().safe().nonnegative()
const positiveVersionSchema = z.number().int().safe().positive()
const protocolVersionSchema = z.literal(PROTOCOL_VERSION)

function boundedText(maxBytes: number) {
  return z.string().min(1).refine(value => utf8ByteLength(value) <= maxBytes)
}

function sortedUnique<T extends { id: string }>(values: readonly T[]): boolean {
  return values.every((value, index) => (
    index === 0 || values[index - 1]!.id.localeCompare(value.id) < 0
  ))
}

const capabilityValueSchema = z.strictObject({
  id: tokenSchema,
  version: positiveVersionSchema,
})

export const protocolCapabilitySchema = capabilityValueSchema
  .transform(value => deepFreeze(value))
export type ProtocolCapability = z.output<typeof protocolCapabilitySchema>

const healthIssueSchema = z.strictObject({
  id: tokenSchema,
  code: tokenSchema,
})

const protocolVersionsSchema = z.array(positiveVersionSchema)
  .min(1)
  .max(PROTOCOL_LIMITS.supportedVersions)
  .refine(values => values.every((value, index) => index === 0 || values[index - 1]! < value))

const capabilitiesSchema = z.array(capabilityValueSchema)
  .max(PROTOCOL_LIMITS.capabilities)
  .refine(sortedUnique)

const healthIssuesSchema = z.array(healthIssueSchema)
  .max(PROTOCOL_LIMITS.healthIssues)
  .refine(sortedUnique)

export const protocolNodeSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  nodeId: opaqueIdSchema,
  label: labelSchema,
  lifecycle: z.enum(['alive', 'stopping']),
  health: z.enum(['alive', 'degraded', 'stopping']),
  observedAt: timestampSchema,
  supportedProtocolVersions: protocolVersionsSchema,
  capabilities: capabilitiesSchema,
  healthIssues: healthIssuesSchema,
}).superRefine((value, context) => {
  if (value.health === 'alive' && value.healthIssues.length > 0) {
    context.addIssue({ code: 'custom', path: ['healthIssues'], message: 'inconsistent health' })
  }
  if (value.health === 'degraded' && value.healthIssues.length === 0) {
    context.addIssue({ code: 'custom', path: ['healthIssues'], message: 'inconsistent health' })
  }
  if (value.lifecycle === 'stopping' && value.health !== 'stopping') {
    context.addIssue({ code: 'custom', path: ['health'], message: 'inconsistent lifecycle' })
  }
}).transform(value => deepFreeze(value))
export type ProtocolNode = z.output<typeof protocolNodeSchema>

export const protocolWorkspaceSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  workspaceId: opaqueIdSchema,
  nodeId: opaqueIdSchema,
  label: labelSchema,
  profile: capabilityValueSchema,
}).transform(value => deepFreeze(value))
export type ProtocolWorkspace = z.output<typeof protocolWorkspaceSchema>

const sessionBaseSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  sessionId: opaqueIdSchema,
  nodeId: opaqueIdSchema,
  workspaceId: opaqueIdSchema.optional(),
  kind: z.enum(['coding', 'knowledge', 'operations', 'general']),
  createdAt: timestampSchema,
  lastActivityAt: timestampSchema,
  lifecycle: z.enum(['open', 'archived']),
  activation: z.enum(['cold', 'live']),
  activity: z.enum(['idle', 'running']).optional(),
  lastEventSeq: sequenceSchema.nullable(),
})

export const protocolSessionSchema = sessionBaseSchema.superRefine((value, context) => {
  if (value.activation === 'live' && value.activity === undefined) {
    context.addIssue({ code: 'custom', path: ['activity'], message: 'live activity required' })
  }
  if (value.activation === 'cold' && value.activity !== undefined) {
    context.addIssue({ code: 'custom', path: ['activity'], message: 'cold activity forbidden' })
  }
  if (value.kind === 'coding' && value.workspaceId === undefined) {
    context.addIssue({ code: 'custom', path: ['workspaceId'], message: 'workspace required' })
  }
}).transform(value => deepFreeze(value))
export type ProtocolSession = z.output<typeof protocolSessionSchema>

const commandBase = {
  protocolVersion: protocolVersionSchema,
  requestId: opaqueIdSchema,
  nodeId: opaqueIdSchema,
  sessionId: opaqueIdSchema,
  expectedEventSeq: sequenceSchema.optional(),
}

const protocolCommandValueSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...commandBase,
    type: z.literal('session.prompt'),
    payload: z.strictObject({ text: boundedText(PROTOCOL_LIMITS.commandTextUtf8Bytes) }),
  }),
  z.strictObject({
    ...commandBase,
    type: z.literal('session.steer'),
    payload: z.strictObject({ text: boundedText(PROTOCOL_LIMITS.commandTextUtf8Bytes) }),
  }),
  z.strictObject({
    ...commandBase,
    type: z.literal('session.interrupt'),
    payload: z.strictObject({}),
  }),
  z.strictObject({
    ...commandBase,
    type: z.literal('approval.respond'),
    payload: z.strictObject({
      approvalId: opaqueIdSchema,
      decision: z.enum(['approve', 'deny']),
    }),
  }),
])

export const protocolCommandSchema = protocolCommandValueSchema
  .transform(value => deepFreeze(value))
export type ProtocolCommand = z.output<typeof protocolCommandSchema>

const protocolErrorBodySchema = z.strictObject({
  code: z.enum([
    'invalid-request',
    'unsupported-version',
    'unauthenticated',
    'forbidden',
    'not-found',
    'conflict',
    'stale-session',
    'workspace-unavailable',
    'approval-required',
    'rate-limited',
    'unavailable',
    'internal',
  ]),
  retryable: z.boolean(),
  requestId: opaqueIdSchema.optional(),
  sessionId: opaqueIdSchema.optional(),
})

export const protocolErrorSchema = z.strictObject({
  protocolVersion: protocolVersionSchema,
  ...protocolErrorBodySchema.shape,
}).transform(value => deepFreeze(value))
export type ProtocolError = z.output<typeof protocolErrorSchema>

const eventBase = {
  protocolVersion: protocolVersionSchema,
  nodeId: opaqueIdSchema,
  sessionId: opaqueIdSchema,
  seq: sequenceSchema,
  occurredAt: timestampSchema,
}
const eventTextSchema = z.strictObject({
  text: boundedText(PROTOCOL_LIMITS.eventTextUtf8Bytes),
  truncated: z.boolean(),
})
const sessionEventStateSchema = z.strictObject({
  lifecycle: z.enum(['open', 'archived']),
  activation: z.enum(['cold', 'live']),
  activity: z.enum(['idle', 'running']).optional(),
}).superRefine((value, context) => {
  if (value.activation === 'live' && value.activity === undefined) {
    context.addIssue({ code: 'custom', path: ['activity'], message: 'live activity required' })
  }
  if (value.activation === 'cold' && value.activity !== undefined) {
    context.addIssue({ code: 'custom', path: ['activity'], message: 'cold activity forbidden' })
  }
})

const protocolEventValueSchema = z.discriminatedUnion('type', [
  z.strictObject({
    ...eventBase,
    type: z.literal('session.state'),
    data: sessionEventStateSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('message.user'),
    data: eventTextSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('message.assistant'),
    data: eventTextSchema,
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('command.outcome'),
    data: z.strictObject({
      requestId: opaqueIdSchema,
      outcome: z.enum(['accepted', 'completed', 'rejected', 'conflict']),
      error: protocolErrorBodySchema.optional(),
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('approval.requested'),
    data: z.strictObject({
      approvalId: opaqueIdSchema,
      operation: z.enum([
        'workspace.write',
        'process.execute',
        'network.access',
        'external.effect',
        'repository.publish',
        'service.operate',
      ]),
      expiresAt: timestampSchema,
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('approval.outcome'),
    data: z.strictObject({
      approvalId: opaqueIdSchema,
      outcome: z.enum(['approved', 'denied', 'expired', 'cancelled', 'unavailable']),
    }),
  }),
  z.strictObject({
    ...eventBase,
    type: z.literal('protocol.error'),
    data: protocolErrorBodySchema,
  }),
])

export const protocolEventSchema = protocolEventValueSchema
  .transform(value => deepFreeze(value))
export type ProtocolEvent = z.output<typeof protocolEventSchema>

/**
 * The node-owned approval operation tiers (docs/security.md privilege tiers). This
 * is the scope an approval binds to; there is no finer node-owned resource field.
 * Derived from the `approval.requested` event so it stays a single source of truth.
 */
export type ApprovalOperation = Extract<ProtocolEvent, { type: 'approval.requested' }>['data']['operation']

export type ProtocolValidationFailure = 'unsupported-version' | 'invalid-value'

export interface ProtocolValidationIssue {
  readonly path: readonly (string | number)[]
  readonly code: string
}

export class ProtocolValidationError extends Error {
  override readonly name = 'ProtocolValidationError'

  constructor(
    readonly code: ProtocolValidationFailure,
    readonly issues: readonly Readonly<ProtocolValidationIssue>[],
  ) {
    super(code)
    deepFreeze(issues)
  }
}

function validationError(input: unknown, error: z.ZodError): ProtocolValidationError {
  const root = input !== null && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : undefined
  const code = root && Object.hasOwn(root, 'protocolVersion')
    && root.protocolVersion !== PROTOCOL_VERSION
    ? 'unsupported-version'
    : 'invalid-value'
  const issues = error.issues.slice(0, PROTOCOL_LIMITS.validationIssues).map(issue => deepFreeze({
    path: deepFreeze(issue.path.slice(0, PROTOCOL_LIMITS.validationPathSegments)
      .map(segment => typeof segment === 'symbol' ? String(segment) : segment)),
    code: issue.code,
  }))
  return new ProtocolValidationError(code, deepFreeze(issues))
}

function parse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input)
  if (!result.success) throw validationError(input, result.error)
  return result.data
}

export const parseProtocolCapability = (input: unknown): ProtocolCapability => (
  parse(protocolCapabilitySchema, input)
)
export const parseProtocolNode = (input: unknown): ProtocolNode => parse(protocolNodeSchema, input)
export const parseProtocolWorkspace = (input: unknown): ProtocolWorkspace => (
  parse(protocolWorkspaceSchema, input)
)
export const parseProtocolSession = (input: unknown): ProtocolSession => (
  parse(protocolSessionSchema, input)
)
export const parseProtocolCommand = (input: unknown): ProtocolCommand => (
  parse(protocolCommandSchema, input)
)
export const parseProtocolEvent = (input: unknown): ProtocolEvent => (
  parse(protocolEventSchema, input)
)
export const parseProtocolError = (input: unknown): ProtocolError => (
  parse(protocolErrorSchema, input)
)
