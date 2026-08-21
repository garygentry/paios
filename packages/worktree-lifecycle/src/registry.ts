import { z } from 'zod'
import {
  WORKTREE_LIMITS,
  WORKTREE_LIFECYCLE_API_VERSION,
  deriveWorktreeId,
  isInstant,
  isToken,
} from './identity.js'

// The lifecycle a worktree moves through. `planned` and `active` are live;
// `removed` is terminal; `failed` is terminal until an explicit fresh request
// starts a new epoch under the same (stable) worktree id.
export type WorktreeState = 'planned' | 'active' | 'releasing' | 'removed' | 'failed'

// The kind of node-owned transition record. Each corresponds to a state edge.
export type WorktreeRecordKind =
  | 'requested'
  | 'activated'
  | 'releasing'
  | 'removed'
  | 'failed'

// A bounded, redaction-safe reason a worktree failed. Never a message, path, or
// git error body — only a coarse code the node classified.
export type WorktreeFailureReason =
  | 'create-failed'
  | 'remove-failed'
  | 'collision'
  | 'aborted'

export type WorktreeRegistryFailureCode =
  | 'invalid-record'
  | 'identity-mismatch'
  | 'seq-gap'
  | 'illegal-transition'
  | 'too-many-records'
  | 'too-many-worktrees'

export class WorktreeRegistryError extends Error {
  override readonly name = 'WorktreeRegistryError'

  constructor(readonly code: WorktreeRegistryFailureCode) {
    super(code)
  }
}

const tokenSchema = z.string().refine(isToken)
const instantSchema = z.string().refine(isInstant)
const seqSchema = z.number().int().safe().positive()
const reasonSchema = z.enum(['create-failed', 'remove-failed', 'collision', 'aborted'])

/**
 * A single node-owned worktree transition. The records are the source of truth:
 * the current registry is a pure fold of them, and the node needs nothing else
 * (no control plane, no UI) to reconstruct worktree state (rules 3, 8). A record
 * carries only opaque ids, a kind, a per-worktree monotonic `seq`, one instant,
 * and — for a failure — a bounded reason code. Never a path, branch name, git
 * command, or error body.
 */
export const worktreeRecordSchema = z
  .object({
    schemaVersion: z.literal(WORKTREE_LIFECYCLE_API_VERSION),
    worktreeId: tokenSchema,
    workspaceId: tokenSchema,
    taskId: tokenSchema,
    kind: z.enum(['requested', 'activated', 'releasing', 'removed', 'failed']),
    seq: seqSchema,
    at: instantSchema,
    reason: reasonSchema.optional(),
  })
  .strict()
  .superRefine((record, ctx) => {
    // The id is a pure function of its binding; a record that disagrees is
    // corruption, not a routable worktree.
    if (deriveWorktreeId(record.workspaceId, record.taskId) !== record.worktreeId) {
      ctx.addIssue({ code: 'custom', message: 'identity-mismatch' })
    }
    if (record.kind === 'failed' && record.reason === undefined) {
      ctx.addIssue({ code: 'custom', message: 'missing-reason' })
    }
    if (record.kind !== 'failed' && record.reason !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'unexpected-reason' })
    }
  })

export type WorktreeRecord = z.infer<typeof worktreeRecordSchema>

/**
 * The redaction-safe projection of one worktree's current state. Rebuildable
 * from records and safe to relay: opaque ids, the current state, a `generation`
 * epoch (bumped each fresh request under the stable id), the source revision
 * (`seq`) it was folded to, and its first/last instants. No path, branch name,
 * or git detail.
 */
export interface WorktreeSummary {
  readonly schemaVersion: typeof WORKTREE_LIFECYCLE_API_VERSION
  readonly worktreeId: string
  readonly workspaceId: string
  readonly taskId: string
  readonly state: WorktreeState
  readonly generation: number
  readonly seq: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly reason?: WorktreeFailureReason
}

/** A frozen, node-owned registry of every worktree, keyed by worktree id. */
export interface WorktreeRegistry {
  readonly schemaVersion: typeof WORKTREE_LIFECYCLE_API_VERSION
  readonly worktrees: readonly Readonly<WorktreeSummary>[]
}

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

// The allowed state edges. A `requested` is special: it opens a worktree from
// nothing and re-opens a terminal one (a fresh epoch), so it is validated
// separately below.
const EDGE: Record<Exclude<WorktreeRecordKind, 'requested'>, readonly WorktreeState[]> = {
  activated: ['planned'],
  releasing: ['planned', 'active', 'failed'],
  removed: ['releasing'],
  failed: ['planned', 'active', 'releasing'],
}

const NEXT: Record<Exclude<WorktreeRecordKind, 'requested'>, WorktreeState> = {
  activated: 'active',
  releasing: 'releasing',
  removed: 'removed',
  failed: 'failed',
}

const TERMINAL: readonly WorktreeState[] = ['removed', 'failed']

export interface Accumulator {
  readonly workspaceId: string
  readonly taskId: string
  readonly state: WorktreeState
  readonly generation: number
  readonly seq: number
  readonly createdAt: string
  readonly updatedAt: string
  readonly reason?: WorktreeFailureReason
}

/** Project one worktree's accumulator into its frozen redaction-safe summary. */
export function summarize(worktreeId: string, acc: Accumulator): Readonly<WorktreeSummary> {
  return freeze({
    schemaVersion: WORKTREE_LIFECYCLE_API_VERSION,
    worktreeId,
    workspaceId: acc.workspaceId,
    taskId: acc.taskId,
    state: acc.state,
    generation: acc.generation,
    seq: acc.seq,
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
    ...(acc.reason === undefined ? {} : { reason: acc.reason }),
  })
}

/**
 * Apply one record to a worktree's accumulator, enforcing the state machine.
 * Throws `WorktreeRegistryError('illegal-transition')` on an edge the lifecycle
 * does not allow. Shared by the fold and the manager so both agree exactly.
 */
export function applyRecord(
  current: Accumulator | undefined,
  record: WorktreeRecord,
): Accumulator {
  if (record.kind === 'requested') {
    if (current && !TERMINAL.includes(current.state)) {
      // A second `requested` on a live worktree would mean two epochs share one
      // lifecycle — collision. Only a terminal worktree may be re-requested.
      throw new WorktreeRegistryError('illegal-transition')
    }
    return {
      workspaceId: record.workspaceId,
      taskId: record.taskId,
      state: 'planned',
      generation: (current?.generation ?? 0) + 1,
      seq: record.seq,
      createdAt: current?.createdAt ?? record.at,
      updatedAt: record.at,
    }
  }
  if (!current) throw new WorktreeRegistryError('illegal-transition')
  if (!EDGE[record.kind].includes(current.state)) {
    throw new WorktreeRegistryError('illegal-transition')
  }
  return {
    ...current,
    state: NEXT[record.kind],
    seq: record.seq,
    updatedAt: record.at,
    ...(record.kind === 'failed' ? { reason: record.reason } : { reason: undefined }),
  }
}

/**
 * Fold node-owned records into the current registry. Order-independent: records
 * are grouped by worktree and applied in `seq` order, so shuffling the input
 * yields a byte-identical registry (rebuild-after-loss, rule 8). Fail-closed on
 * a malformed record, an identity mismatch, a per-worktree `seq` gap, an illegal
 * transition, or exceeding the record/worktree bounds.
 */
export function foldWorktreeRegistry(records: readonly unknown[]): Readonly<WorktreeRegistry> {
  if (!Array.isArray(records)) throw new WorktreeRegistryError('invalid-record')
  if (records.length > WORKTREE_LIMITS.maxRecords) {
    throw new WorktreeRegistryError('too-many-records')
  }

  const byWorktree = new Map<string, WorktreeRecord[]>()
  for (const candidate of records) {
    const parsed = worktreeRecordSchema.safeParse(candidate)
    if (!parsed.success) {
      const mismatch = parsed.error.issues.some(issue => issue.message === 'identity-mismatch')
      throw new WorktreeRegistryError(mismatch ? 'identity-mismatch' : 'invalid-record')
    }
    const record = parsed.data
    const bucket = byWorktree.get(record.worktreeId)
    if (bucket) bucket.push(record)
    else byWorktree.set(record.worktreeId, [record])
  }
  if (byWorktree.size > WORKTREE_LIMITS.maxWorktrees) {
    throw new WorktreeRegistryError('too-many-worktrees')
  }

  const summaries: Readonly<WorktreeSummary>[] = []
  for (const [worktreeId, bucket] of byWorktree) {
    const ordered = [...bucket].sort((left, right) => left.seq - right.seq)
    let acc: Accumulator | undefined
    let expected = 1
    for (const record of ordered) {
      if (record.seq !== expected) throw new WorktreeRegistryError('seq-gap')
      expected += 1
      acc = applyRecord(acc, record)
    }
    if (!acc) continue
    summaries.push(summarize(worktreeId, acc))
  }

  return freeze({
    schemaVersion: WORKTREE_LIFECYCLE_API_VERSION,
    worktrees: summaries.sort((left, right) => left.worktreeId.localeCompare(right.worktreeId)),
  })
}
