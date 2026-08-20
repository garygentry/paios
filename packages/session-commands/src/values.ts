import { createHash } from 'node:crypto'
import {
  PROTOCOL_VERSION,
  parseProtocolCommand,
  protocolErrorSchema,
  type ProtocolCommand,
  type ProtocolError,
} from '@paios/protocol'
import {
  TRANSPORT_LIMITS,
  decodeFrame,
  encodeFrame,
} from '@paios/transport'
import { z, type ZodType } from 'zod'

export const SESSION_COMMAND_VERSION = 1 as const
export const SESSION_COMMAND_LIMITS = Object.freeze({
  valueUtf8Bytes: 8 * 1024,
  records: 1_024,
  recordUtf8Bytes: 4 * 1024 * 1024,
  resultRetentionMilliseconds: 24 * 60 * 60 * 1_000,
  activeExecutions: 32,
  duplicateWaiters: 32,
  pendingApprovals: 64,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const idSchema = z.string().regex(ID)
const seqSchema = z.number().int().safe().nonnegative()

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export function utf8JsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

const receiptValueSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  commandVersion: z.literal(SESSION_COMMAND_VERSION),
  type: z.literal('session.command.receipt'),
  nodeId: idSchema,
  sessionId: idSchema,
  requestId: idSchema,
  commandSeq: seqSchema,
  state: z.enum(['in-flight', 'completed']),
  outcome: z.enum(['accepted', 'completed', 'rejected', 'conflict']),
  throughEventSeq: seqSchema.nullable(),
  error: protocolErrorSchema.optional(),
}).superRefine((value, context) => {
  if (value.state === 'in-flight'
    && (value.outcome !== 'accepted' || value.error !== undefined)) {
    context.addIssue({ code: 'custom', path: ['outcome'], message: 'invalid in-flight receipt' })
  }
  if (value.state === 'completed' && value.outcome === 'accepted') {
    context.addIssue({ code: 'custom', path: ['outcome'], message: 'invalid completed receipt' })
  }
  if (value.outcome === 'completed' && value.error !== undefined) {
    context.addIssue({ code: 'custom', path: ['error'], message: 'success cannot carry error' })
  }
  if ((value.outcome === 'rejected' || value.outcome === 'conflict')
    && value.error === undefined) {
    context.addIssue({ code: 'custom', path: ['error'], message: 'failure requires error' })
  }
  if (value.outcome === 'conflict' && value.error?.code !== 'stale-session') {
    context.addIssue({ code: 'custom', path: ['error', 'code'], message: 'wrong conflict code' })
  }
  if (value.error && (value.error.requestId !== value.requestId
    || value.error.sessionId !== value.sessionId)) {
    context.addIssue({ code: 'custom', path: ['error'], message: 'wrong error binding' })
  }
})

export const SESSION_COMMAND_CLOSED_CODES = [
  'invalid-request',
  'unsupported-version',
  'unauthenticated',
  'forbidden',
  'not-found',
  'conflict',
  'stale-request',
  'unavailable',
  'cancelled',
  'interrupted',
  'internal',
] as const
export type SessionCommandClosedCode = typeof SESSION_COMMAND_CLOSED_CODES[number]

const closedValueSchema = z.strictObject({
  protocolVersion: z.literal(PROTOCOL_VERSION),
  commandVersion: z.literal(SESSION_COMMAND_VERSION),
  type: z.literal('session.command.closed'),
  nodeId: idSchema.optional(),
  sessionId: idSchema.optional(),
  requestId: idSchema.optional(),
  code: z.enum(SESSION_COMMAND_CLOSED_CODES),
  retryable: z.boolean(),
  retained: z.boolean(),
}).superRefine((value, context) => {
  if (value.retained
    && (value.nodeId === undefined || value.sessionId === undefined || value.requestId === undefined)) {
    context.addIssue({ code: 'custom', path: ['retained'], message: 'retained binding required' })
  }
  if (['conflict', 'stale-request', 'interrupted'].includes(value.code) && value.retryable) {
    context.addIssue({ code: 'custom', path: ['retryable'], message: 'unsafe retry' })
  }
})

const valueSchema = z.union([receiptValueSchema, closedValueSchema])
  .superRefine((value, context) => {
    if (utf8JsonBytes(value) > SESSION_COMMAND_LIMITS.valueUtf8Bytes) {
      context.addIssue({ code: 'custom', path: [], message: 'command value too large' })
    }
  })
  .transform(deepFreeze)

export const sessionCommandValueSchema = valueSchema
export type SessionCommandReceipt = Readonly<z.output<typeof receiptValueSchema>>
export type SessionCommandClosed = Readonly<z.output<typeof closedValueSchema>>
export type SessionCommandValue = z.output<typeof sessionCommandValueSchema>

export class SessionCommandError extends Error {
  override readonly name = 'SessionCommandError'

  constructor(readonly code: SessionCommandClosedCode) {
    super(code)
  }
}

function parseValue<T>(schema: ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const root = input !== null && typeof input === 'object'
      ? input as Record<string, unknown>
      : undefined
    const unsupported = (root && Object.hasOwn(root, 'commandVersion')
      && root.commandVersion !== SESSION_COMMAND_VERSION)
      || (root && Object.hasOwn(root, 'protocolVersion')
        && root.protocolVersion !== PROTOCOL_VERSION)
    throw new SessionCommandError(unsupported ? 'unsupported-version' : 'invalid-request')
  }
  return parsed.data
}

export const parseSessionCommandValue = (input: unknown): SessionCommandValue => (
  parseValue(sessionCommandValueSchema, input)
)

export function encodeSessionCommandValue(input: unknown): Uint8Array {
  return encodeFrame(parseSessionCommandValue(input), TRANSPORT_LIMITS.frameBytes)
}

export function decodeSessionCommandFrame(frame: Uint8Array): SessionCommandValue {
  try {
    return parseSessionCommandValue(decodeFrame(frame, TRANSPORT_LIMITS.frameBytes))
  } catch (error) {
    if (error instanceof SessionCommandError) throw error
    throw new SessionCommandError('invalid-request')
  }
}

function canonicalTuple(command: ProtocolCommand): readonly unknown[] {
  const base: unknown[] = [
    'paios.session-command.v1',
    command.protocolVersion,
    command.requestId,
    command.nodeId,
    command.sessionId,
    command.expectedEventSeq ?? null,
    command.type,
  ]
  switch (command.type) {
    case 'session.prompt':
    case 'session.steer':
      return [...base, command.payload.text]
    case 'session.interrupt':
      return base
    case 'approval.respond':
      return [...base, command.payload.approvalId, command.payload.decision]
  }
}

export function canonicalCommandDigest(input: unknown): string {
  const command = parseProtocolCommand(input)
  return createHash('sha256').update(JSON.stringify(canonicalTuple(command)), 'utf8').digest('hex')
}

export function protocolError(input: {
  readonly code: ProtocolError['code']
  readonly retryable: boolean
  readonly requestId: string
  readonly sessionId: string
}): ProtocolError {
  return protocolErrorSchema.parse({ protocolVersion: PROTOCOL_VERSION, ...input })
}

export function commandReceipt(input: Omit<SessionCommandReceipt,
  'protocolVersion' | 'commandVersion' | 'type'>): SessionCommandReceipt {
  return parseSessionCommandValue({
    protocolVersion: PROTOCOL_VERSION,
    commandVersion: SESSION_COMMAND_VERSION,
    type: 'session.command.receipt',
    ...input,
  }) as SessionCommandReceipt
}

export function commandClosed(
  code: SessionCommandClosedCode,
  input: {
    readonly nodeId?: string
    readonly sessionId?: string
    readonly requestId?: string
    readonly retryable: boolean
    readonly retained: boolean
  },
): SessionCommandClosed {
  return parseSessionCommandValue({
    protocolVersion: PROTOCOL_VERSION,
    commandVersion: SESSION_COMMAND_VERSION,
    type: 'session.command.closed',
    ...input,
    code,
  }) as SessionCommandClosed
}
