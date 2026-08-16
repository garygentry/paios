// Build the wake UserMessage.
//
// A dsh UserMessage is plain data (finding 01): a hand-built literal with a
// randomUUID id works, because MessageId is a branded string and the agent loop
// only reads the shape. Kept dependency-free of dsh at runtime — the only import
// is node:crypto — so nothing here depends on a transitive dsh package resolving
// from the workspace path (finding 01's dead end).

import { randomUUID } from 'node:crypto'
import type { UserMessage } from '@deepseek-ai/dsh-llm'

/**
 * A plugin-sourced user message that wakes an agent and opens a new turn.
 * `plugin` names the trigger source (e.g. `paios-schedule`) so the stock UI
 * attributes the wake (finding 04).
 */
export function buildWakeMessage(plugin: string, text: string): UserMessage {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'plugin', plugin },
  } as unknown as UserMessage
}
