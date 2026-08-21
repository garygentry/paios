import { protocolSessionSchema } from '@paios/protocol'
import { z } from 'zod'

export const SESSION_DIRECTORY_VERSION = 1 as const

export const SESSION_DIRECTORY_LIMITS = Object.freeze({
  sessions: 4096,
})

const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type SessionDirectoryFailureCode =
  | 'invalid-source'
  | 'source-conflict'
  | 'capacity-exceeded'
  | 'unknown-node'
  | 'invalid-query'

export class SessionDirectoryError extends Error {
  override readonly name = 'SessionDirectoryError'

  constructor(readonly code: SessionDirectoryFailureCode) {
    super(code)
  }
}

const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})
const revisionSchema = z.number().int().safe().nonnegative()

export const sessionSourceSnapshotSchema = z.strictObject({
  directoryVersion: z.literal(SESSION_DIRECTORY_VERSION),
  descriptor: protocolSessionSchema,
  revision: revisionSchema,
  observedAt: timestampSchema,
}).superRefine((value, context) => {
  if (Date.parse(value.descriptor.lastActivityAt) < Date.parse(value.descriptor.createdAt)) {
    context.addIssue({ code: 'custom', path: ['descriptor', 'lastActivityAt'], message: 'activity before creation' })
  }
  if (Date.parse(value.observedAt) < Date.parse(value.descriptor.lastActivityAt)) {
    context.addIssue({ code: 'custom', path: ['observedAt'], message: 'stale snapshot' })
  }
}).transform(value => deepFreeze(value))

export type SessionSourceSnapshot = z.output<typeof sessionSourceSnapshotSchema>

export interface SessionDirectoryEntry {
  readonly directoryVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly workspaceId?: string
  readonly kind: 'coding' | 'knowledge' | 'operations' | 'general'
  readonly lifecycle: 'open' | 'archived'
  readonly activation: 'cold' | 'live'
  readonly activity?: 'idle' | 'running'
  readonly createdAt: string
  readonly lastActivityAt: string
  readonly lastEventSeq: number | null
  readonly source: {
    readonly revision: number
    readonly observedAt: string
  }
}

/**
 * Pure, deterministic projection of a node-owned session snapshot into a
 * routing-level directory entry. This is the single source of truth for an
 * entry: the directory stores exactly this output, so a session is resolvable
 * directly from the node's own descriptor without the directory. It carries no
 * event log, message text, approval, or other node-owned session detail.
 */
export function projectSessionEntry(input: unknown): SessionDirectoryEntry {
  const result = sessionSourceSnapshotSchema.safeParse(input)
  if (!result.success) throw new SessionDirectoryError('invalid-source')
  const { descriptor, revision, observedAt } = result.data
  return deepFreeze({
    directoryVersion: SESSION_DIRECTORY_VERSION,
    sessionId: descriptor.sessionId,
    nodeId: descriptor.nodeId,
    ...(descriptor.workspaceId === undefined ? {} : { workspaceId: descriptor.workspaceId }),
    kind: descriptor.kind,
    lifecycle: descriptor.lifecycle,
    activation: descriptor.activation,
    ...(descriptor.activity === undefined ? {} : { activity: descriptor.activity }),
    createdAt: descriptor.createdAt,
    lastActivityAt: descriptor.lastActivityAt,
    lastEventSeq: descriptor.lastEventSeq,
    source: { revision, observedAt },
  })
}

export type SessionRoutability = 'routable' | 'stale' | 'archived'

export interface RoutabilityOptions {
  readonly now: string
  readonly maxAgeMs: number
}

/**
 * Classify an entry's routability at `now`, fail-closed. An archived session is
 * never a live target; a stale or future-dated observation is not trusted.
 * Activation (`cold`/`live`) is a separate attribute callers filter on — the
 * directory never asserts a session is live, which is node-owned truth.
 */
export function routabilityOf(
  entry: SessionDirectoryEntry,
  options: RoutabilityOptions,
): SessionRoutability {
  if (!timestampSchema.safeParse(options.now).success) throw new SessionDirectoryError('invalid-query')
  if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new SessionDirectoryError('invalid-query')
  }
  if (entry.lifecycle === 'archived') return 'archived'
  const age = Date.parse(options.now) - Date.parse(entry.source.observedAt)
  if (age < 0 || age > options.maxAgeMs) return 'stale'
  return 'routable'
}

/**
 * Minimal structural view of a node registry: enough to reconcile that a
 * session maps to a registered node without importing or copying node records.
 * `@paios/node-registry`'s `NodeRegistry` satisfies this shape directly.
 */
export interface NodeResolver {
  has(nodeId: string): boolean
}
