import { z } from 'zod'

export const UI_RUNTIME_VERSION = 1 as const

export const UI_RUNTIME_LIMITS = Object.freeze({
  idCharacters: 128,
  navNodes: 256,
  navSessions: 4_096,
})

/**
 * Fail-closed failure codes. Location/authorization *results* are returned as
 * data (an outcome), never thrown; only malformed inputs throw.
 */
export type UiRuntimeFailureCode = 'invalid-caller' | 'invalid-query' | 'invalid-source'

export class UiRuntimeError extends Error {
  override readonly name = 'UiRuntimeError'

  constructor(readonly code: UiRuntimeFailureCode) {
    super(code)
  }
}

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const idSchema = z.string().regex(ID)

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * The caller context the UI carries into a command — exactly the references the
 * gateway already relays (ADR-0003: caller, device, grant, delegation, request,
 * and trace identity), and *only* references. A `strictObject` rejects any extra
 * field, so a credential/token/secret leaking into the caller is a fail-closed
 * `invalid-caller`, never silently forwarded. The runtime holds no credential
 * material and cannot widen a node-issued grant.
 */
const callerContextSchema = z.strictObject({
  uiRuntimeVersion: z.literal(UI_RUNTIME_VERSION),
  userId: idSchema,
  deviceId: idSchema,
  sessionContextId: idSchema.optional(),
  grantId: idSchema.optional(),
  delegationId: idSchema.optional(),
  requestId: idSchema.optional(),
  traceId: idSchema.optional(),
}).transform(value => deepFreeze(value))

export type CallerContext = z.output<typeof callerContextSchema>

export { callerContextSchema }

/** Parse and freeze a caller context; fail-closed `invalid-caller` on any malformed or extra field. */
export function parseCallerContext(input: unknown): CallerContext {
  const result = callerContextSchema.safeParse(input)
  if (!result.success) throw new UiRuntimeError('invalid-caller')
  return result.data
}
