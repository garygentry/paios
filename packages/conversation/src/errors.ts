export const CONVERSATION_VERSION = 1 as const

/**
 * Fail-closed failure codes. Presentation *state* — a disabled control, a degraded
 * notice, an absent session — is returned as data on the view, never thrown; only
 * malformed inputs throw.
 */
export type ConversationFailureCode =
  | 'invalid-viewport'
  | 'invalid-query'
  | 'invalid-handoff'
  | 'invalid-deep-link'

export class ConversationError extends Error {
  override readonly name = 'ConversationError'

  constructor(readonly code: ConversationFailureCode) {
    super(code)
  }
}
