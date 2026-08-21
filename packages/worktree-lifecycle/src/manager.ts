import {
  WORKTREE_LIMITS,
  WORKTREE_LIFECYCLE_API_VERSION,
  deriveBranchId,
  derivePathId,
  deriveWorktreeId,
  isInstant,
  isToken,
} from './identity.js'
import {
  type Accumulator,
  type WorktreeFailureReason,
  type WorktreeRecord,
  type WorktreeRegistry,
  type WorktreeSummary,
  WorktreeRegistryError,
  applyRecord,
  foldWorktreeRegistry,
  summarize,
  worktreeRecordSchema,
} from './registry.js'

// The intent the node executes locally. `create` → `git worktree add`; `remove`
// → `git worktree remove`; `reuse` → the worktree already exists, no git needed.
export type WorktreePlanIntent = 'create' | 'remove' | 'reuse'

/**
 * A redaction-safe, node-owned intent to run a local git operation. It carries
 * only opaque ids — the node maps `pathId`/`branchId` to a real path and branch
 * locally and never relays them (rule 4). The plan grants nothing; it describes
 * work the node performs under its existing sandbox and approval policy.
 */
export interface WorktreePlan {
  readonly schemaVersion: typeof WORKTREE_LIFECYCLE_API_VERSION
  readonly intent: WorktreePlanIntent
  readonly worktreeId: string
  readonly workspaceId: string
  readonly taskId: string
  readonly branchId: string
  readonly pathId: string
}

export interface WorktreeRequestInput {
  readonly workspaceId: string
  readonly taskId: string
  readonly at: string
}

export interface WorktreeRequestResult {
  readonly worktree: Readonly<WorktreeSummary>
  readonly plan: Readonly<WorktreePlan>
}

export interface WorktreeReleaseResult {
  readonly worktree: Readonly<WorktreeSummary>
  readonly plan: Readonly<WorktreePlan>
}

export type WorktreeLifecycleFailure =
  | 'invalid-input'
  | 'unknown-worktree'
  | 'illegal-transition'
  | 'releasing-conflict'
  | 'too-many-worktrees'
  | 'too-many-records'

export class WorktreeLifecycleError extends Error {
  override readonly name = 'WorktreeLifecycleError'

  constructor(readonly code: WorktreeLifecycleFailure) {
    super(code)
  }
}

const TERMINAL = new Set<WorktreeSummary['state']>(['removed', 'failed'])

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * The node-owned worktree lifecycle authority. It derives stable, path-free
 * identity, enforces the collision and cleanup rules synchronously, and emits
 * the node-owned records that are the single source of truth. It needs no
 * control plane or UI to operate (rule 3), and its `registry` is always
 * byte-identical to `foldWorktreeRegistry(records)` (rule 8).
 */
export class WorktreeManager {
  private readonly log: WorktreeRecord[] = []
  private readonly index = new Map<string, Accumulator>()
  private readonly nextSeq = new Map<string, number>()

  /** Rebuild a manager from node-owned records after any loss (rule 3, 8). */
  static fromRecords(records: readonly unknown[]): WorktreeManager {
    // Fold first so the same fail-closed validation guards a rebuild, and so a
    // rebuilt manager's registry provably equals the fold of its records.
    foldWorktreeRegistry(records)
    const manager = new WorktreeManager()
    const parsed = (records as unknown[]).map(candidate => worktreeRecordSchema.parse(candidate))
    const byWorktree = new Map<string, WorktreeRecord[]>()
    for (const record of parsed) {
      const bucket = byWorktree.get(record.worktreeId)
      if (bucket) bucket.push(record)
      else byWorktree.set(record.worktreeId, [record])
    }
    for (const [worktreeId, bucket] of byWorktree) {
      const ordered = [...bucket].sort((left, right) => left.seq - right.seq)
      let acc: Accumulator | undefined
      for (const record of ordered) acc = applyRecord(acc, record)
      manager.index.set(worktreeId, acc!)
      manager.nextSeq.set(worktreeId, ordered[ordered.length - 1].seq + 1)
      manager.log.push(...ordered)
    }
    return manager
  }

  /** Every node-owned record, in append order. The source of truth. */
  get records(): readonly Readonly<WorktreeRecord>[] {
    return freeze([...this.log])
  }

  /** The current registry — identical to `foldWorktreeRegistry(this.records)`. */
  get registry(): Readonly<WorktreeRegistry> {
    const summaries = [...this.index]
      .map(([worktreeId, acc]) => summarize(worktreeId, acc))
      .sort((left, right) => left.worktreeId.localeCompare(right.worktreeId))
    return freeze({ schemaVersion: WORKTREE_LIFECYCLE_API_VERSION, worktrees: summaries })
  }

  summaryOf(worktreeId: string): Readonly<WorktreeSummary> | undefined {
    const acc = this.index.get(worktreeId)
    return acc ? summarize(worktreeId, acc) : undefined
  }

  /**
   * Request an isolated worktree for one task. Idempotent by stable identity:
   * an `active` worktree is reused (no git), a `planned` one re-issues its
   * create plan (recovery from an interrupted create), and a terminal one is
   * re-opened as a fresh epoch. A worktree mid-teardown is a `releasing-conflict`
   * — the caller must let cleanup finish, then request again.
   */
  request(input: WorktreeRequestInput): WorktreeRequestResult {
    const { workspaceId, taskId, at } = this.validateRequest(input)
    const worktreeId = deriveWorktreeId(workspaceId, taskId)
    const plan = this.planFor(worktreeId, workspaceId, taskId, 'create')

    const current = this.index.get(worktreeId)
    if (current && !TERMINAL.has(current.state)) {
      if (current.state === 'releasing') {
        throw new WorktreeLifecycleError('releasing-conflict')
      }
      // `planned` → re-issue the same create plan; `active` → reuse, no git.
      const reuse = current.state === 'active'
      return freeze({
        worktree: summarize(worktreeId, current),
        plan: reuse ? { ...plan, intent: 'reuse' as const } : plan,
      })
    }

    if (!current && this.index.size >= WORKTREE_LIMITS.maxWorktrees) {
      throw new WorktreeLifecycleError('too-many-worktrees')
    }
    const worktree = this.commit(worktreeId, workspaceId, taskId, 'requested', at)
    return freeze({ worktree, plan })
  }

  /** Confirm a planned worktree now exists (the node's `git worktree add` ran). */
  activate(worktreeId: string, at: string): Readonly<WorktreeSummary> {
    return this.transition(worktreeId, 'activated', at)
  }

  /** Plan teardown of a worktree, moving it to `releasing`. */
  release(worktreeId: string, at: string): WorktreeReleaseResult {
    const worktree = this.transition(worktreeId, 'releasing', at)
    const plan = this.planFor(worktreeId, worktree.workspaceId, worktree.taskId, 'remove')
    return freeze({ worktree, plan })
  }

  /** Confirm cleanup completed (the node's `git worktree remove` ran). */
  remove(worktreeId: string, at: string): Readonly<WorktreeSummary> {
    return this.transition(worktreeId, 'removed', at)
  }

  /** Mark a worktree failed with a bounded reason (create/remove/collision). */
  fail(
    worktreeId: string,
    reason: WorktreeFailureReason,
    at: string,
  ): Readonly<WorktreeSummary> {
    return this.transition(worktreeId, 'failed', at, reason)
  }

  private validateRequest(input: WorktreeRequestInput): WorktreeRequestInput {
    if (
      input === null
      || typeof input !== 'object'
      || Array.isArray(input)
      || Object.keys(input).some(key => !['workspaceId', 'taskId', 'at'].includes(key))
      || !isToken(input.workspaceId)
      || !isToken(input.taskId)
      || !isInstant(input.at)
    ) {
      throw new WorktreeLifecycleError('invalid-input')
    }
    return input
  }

  private planFor(
    worktreeId: string,
    workspaceId: string,
    taskId: string,
    intent: WorktreePlanIntent,
  ): Readonly<WorktreePlan> {
    return freeze({
      schemaVersion: WORKTREE_LIFECYCLE_API_VERSION,
      intent,
      worktreeId,
      workspaceId,
      taskId,
      branchId: deriveBranchId(workspaceId, taskId),
      pathId: derivePathId(workspaceId, taskId),
    })
  }

  private transition(
    worktreeId: string,
    kind: Exclude<WorktreeRecord['kind'], 'requested'>,
    at: string,
    reason?: WorktreeFailureReason,
  ): Readonly<WorktreeSummary> {
    if (!isToken(worktreeId) || !isInstant(at)) {
      throw new WorktreeLifecycleError('invalid-input')
    }
    if (kind === 'failed' && !isFailureReason(reason)) {
      throw new WorktreeLifecycleError('invalid-input')
    }
    const current = this.index.get(worktreeId)
    if (!current) throw new WorktreeLifecycleError('unknown-worktree')
    return this.commit(worktreeId, current.workspaceId, current.taskId, kind, at, reason)
  }

  private commit(
    worktreeId: string,
    workspaceId: string,
    taskId: string,
    kind: WorktreeRecord['kind'],
    at: string,
    reason?: WorktreeFailureReason,
  ): Readonly<WorktreeSummary> {
    if (this.log.length >= WORKTREE_LIMITS.maxRecords) {
      throw new WorktreeLifecycleError('too-many-records')
    }
    const seq = this.nextSeq.get(worktreeId) ?? 1
    const record: WorktreeRecord = freeze({
      schemaVersion: WORKTREE_LIFECYCLE_API_VERSION,
      worktreeId,
      workspaceId,
      taskId,
      kind,
      seq,
      at,
      ...(reason === undefined ? {} : { reason }),
    })
    let acc: Accumulator
    try {
      acc = applyRecord(this.index.get(worktreeId), record)
    } catch (error) {
      if (error instanceof WorktreeRegistryError) {
        throw new WorktreeLifecycleError('illegal-transition')
      }
      throw error
    }
    this.log.push(record)
    this.index.set(worktreeId, acc)
    this.nextSeq.set(worktreeId, seq + 1)
    return summarize(worktreeId, acc)
  }
}

function isFailureReason(value: unknown): value is WorktreeFailureReason {
  return (
    value === 'create-failed'
    || value === 'remove-failed'
    || value === 'collision'
    || value === 'aborted'
  )
}
