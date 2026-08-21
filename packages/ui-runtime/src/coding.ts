import { reachabilityOf } from '@paios/node-registry'
import { routabilityOf, type SessionRoutability } from '@paios/session-directory'
import { z } from 'zod'
import { UiRuntimeError } from './caller.js'
import type { UiRuntimeViews } from './views.js'
import type { UiSnapshotOptions } from './snapshot.js'

export const CODING_VERSION = 1 as const

export const CODING_LIMITS = Object.freeze({
  repos: 256,
  contextFiles: 512,
  diffFiles: 512,
  activities: 256,
})

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

const idSchema = z.string().regex(ID)
const countSchema = z.number().int().safe().nonnegative()
const seqSchema = z.number().int().safe().nonnegative()
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})

/**
 * A repository the node advertises, as the control plane sees it: a stable,
 * path-independent workspace id, its owning node, a human label, and the coding
 * profile. The node keeps the real filesystem path local (M1.3
 * `LocalWorkspaceRecord` is never relayed); the control plane never learns it.
 */
export interface CodingWorkspaceEntry {
  readonly workspaceId: string
  readonly nodeId: string
  readonly label: string
  readonly profile: 'coding'
}

/**
 * A structural read seam over the node-owned coding workspace catalog, mirroring
 * the other `UiRuntimeViews` seams. Absent entries mean "not advertised" — the
 * runtime never invents a repository.
 */
export interface WorkspaceCatalogView {
  getWorkspace(workspaceId: string): CodingWorkspaceEntry | undefined
  list(): readonly CodingWorkspaceEntry[]
}

/**
 * A structural read seam over a session's node-owned coding state — the working
 * set, the diff summary, and the test status — each already projected into its
 * redaction-safe view-model. Absent entries mean "not projected"; the runtime
 * never invents a file, a change, or a test result.
 */
export interface CodingContextView {
  getContext(sessionId: string): WorkspaceContext | undefined
  getDiff(sessionId: string): DiffSummary | undefined
  getTests(sessionId: string): TestStatus | undefined
  /** The session's structured tool-activity feed (M5.4). Absent ⇒ not projected. */
  getActivity?(sessionId: string): ToolActivityView | undefined
}

/** One file in the working set. `pathId` is an opaque, path-independent id — never a raw path. */
export interface WorkspaceFileEntry {
  readonly pathId: string
  /** The node's placement of the file relative to the session's context. */
  readonly state: 'in-context' | 'available'
  /** A redaction-safe display name the node chose to expose. Absent ⇒ show the opaque id. */
  readonly label?: string
}

/**
 * A session's working set as a bounded, redaction-safe view-model. Every field is
 * an id, enum, count, opaque `pathId`, or an optional node-exposed label — never a
 * file's contents, a raw path, or any other secret (rule 8). `sourceSeq` carries
 * the node revision it was projected from, so it is rebuildable and freshness-checkable.
 */
export interface WorkspaceContext {
  readonly codingVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly workspaceId: string
  readonly sourceSeq: number | null
  readonly fileCount: number
  readonly files: readonly WorkspaceFileEntry[]
  readonly truncated: boolean
}

/** How a file changed in the diff. No hunk, line, or content is ever carried. */
export type DiffChange = 'added' | 'modified' | 'removed' | 'renamed'

/** One changed file: opaque `pathId`, the change kind, and line **counts** only. */
export interface DiffFileEntry {
  readonly pathId: string
  readonly change: DiffChange
  readonly linesAdded: number
  readonly linesRemoved: number
  readonly label?: string
}

/**
 * A session's diff as a bounded, redaction-safe summary: per-file change kind and
 * line counts plus the totals. There is no field for a hunk, a patch, or file
 * content — the summary cannot leak the change body.
 */
export interface DiffSummary {
  readonly codingVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly workspaceId: string
  readonly sourceSeq: number | null
  readonly filesChanged: number
  readonly linesAdded: number
  readonly linesRemoved: number
  readonly files: readonly DiffFileEntry[]
  readonly truncated: boolean
}

/** The overall status of the session's last test run. `unknown` ⇒ never run in this window. */
export type TestRunStatus = 'idle' | 'running' | 'passed' | 'failed' | 'errored' | 'unknown'

/**
 * A session's test status as a bounded, redaction-safe view-model: the overall
 * status enum and the per-outcome **counts**. There is no field for a test name,
 * an assertion message, or run output — the status cannot leak the run body.
 */
export interface TestStatus {
  readonly codingVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly workspaceId: string
  readonly sourceSeq: number | null
  readonly status: TestRunStatus
  readonly total: number
  readonly passed: number
  readonly failed: number
  readonly skipped: number
  readonly ranAt?: string
}

/**
 * The kind of coding tool an activity node reports, mirroring the M5.3
 * `@paios/coding-tool-policy` taxonomy (kept as a local enum so this projection
 * carries no dependency on the policy package).
 */
export type ToolActivityKind =
  | 'read'
  | 'git-inspect'
  | 'write'
  | 'edit'
  | 'test'
  | 'commit'
  | 'push'
  | 'open-pull-request'

/**
 * Where a tool activity is in its lifecycle. `awaiting-approval` surfaces the M5.3
 * gate state (a consequential commit/push/PR blocked on a fresh approval) as a
 * first-class feed entry. The node computes the phase; the UI only displays it.
 */
export type ToolActivityPhase =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped'
  | 'awaiting-approval'

/**
 * One structured tool activity: an opaque `activityId`, the tool `kind`, its
 * `phase`, a monotonic `seq`, timestamps, and — optionally — the opaque `pathId`
 * it targeted and a node-exposed `label`. It carries **no** tool argument, output,
 * file content, hunk, raw path, or result body; result detail lives in the M5.1
 * `TestStatus`/`DiffSummary` panels, so the feed is the temporal progress log, not
 * a duplicate.
 */
export interface ToolActivityNode {
  readonly activityId: string
  readonly kind: ToolActivityKind
  readonly phase: ToolActivityPhase
  readonly seq: number
  readonly startedAt: string
  readonly updatedAt?: string
  readonly pathId?: string
  readonly label?: string
}

/**
 * A session's tool-activity feed as a bounded, redaction-safe view-model, ordered
 * by `seq`. `sourceSeq` carries the node revision it was projected from, so it is
 * rebuildable and freshness-checkable (rule 8). Every field is an id, enum, count,
 * opaque `pathId`, or timestamp — never a tool argument, output, or content.
 */
export interface ToolActivityView {
  readonly codingVersion: 1
  readonly sessionId: string
  readonly nodeId: string
  readonly workspaceId: string
  readonly sourceSeq: number | null
  readonly activityCount: number
  readonly activities: readonly ToolActivityNode[]
  readonly truncated: boolean
}

const codingBaseShape = {
  codingVersion: z.literal(CODING_VERSION),
  sessionId: idSchema,
  nodeId: idSchema,
  workspaceId: idSchema,
  sourceSeq: seqSchema.nullable(),
}

const fileEntrySchema = z.strictObject({
  pathId: idSchema,
  state: z.enum(['in-context', 'available']),
  label: z.string().min(1).max(200).optional(),
})

const workspaceContextSchema = z.strictObject({
  ...codingBaseShape,
  fileCount: countSchema,
  files: z.array(fileEntrySchema).max(CODING_LIMITS.contextFiles),
  truncated: z.boolean(),
}).superRefine((value, context) => {
  if (value.fileCount < value.files.length) {
    context.addIssue({ code: 'custom', path: ['fileCount'], message: 'fewer counted than listed' })
  }
  if (value.truncated !== (value.files.length < value.fileCount)) {
    context.addIssue({ code: 'custom', path: ['truncated'], message: 'truncation flag disagrees with counts' })
  }
})

const diffFileSchema = z.strictObject({
  pathId: idSchema,
  change: z.enum(['added', 'modified', 'removed', 'renamed']),
  linesAdded: countSchema,
  linesRemoved: countSchema,
  label: z.string().min(1).max(200).optional(),
})

const diffSummarySchema = z.strictObject({
  ...codingBaseShape,
  filesChanged: countSchema,
  linesAdded: countSchema,
  linesRemoved: countSchema,
  files: z.array(diffFileSchema).max(CODING_LIMITS.diffFiles),
  truncated: z.boolean(),
}).superRefine((value, context) => {
  if (value.filesChanged < value.files.length) {
    context.addIssue({ code: 'custom', path: ['filesChanged'], message: 'fewer changed than listed' })
  }
  if (value.truncated !== (value.files.length < value.filesChanged)) {
    context.addIssue({ code: 'custom', path: ['truncated'], message: 'truncation flag disagrees with counts' })
  }
})

const testStatusSchema = z.strictObject({
  ...codingBaseShape,
  status: z.enum(['idle', 'running', 'passed', 'failed', 'errored', 'unknown']),
  total: countSchema,
  passed: countSchema,
  failed: countSchema,
  skipped: countSchema,
  ranAt: timestampSchema.optional(),
}).superRefine((value, context) => {
  if (value.passed + value.failed + value.skipped > value.total) {
    context.addIssue({ code: 'custom', path: ['total'], message: 'outcomes exceed total' })
  }
})

const activityNodeSchema = z.strictObject({
  activityId: idSchema,
  kind: z.enum(['read', 'git-inspect', 'write', 'edit', 'test', 'commit', 'push', 'open-pull-request']),
  phase: z.enum(['pending', 'running', 'succeeded', 'failed', 'skipped', 'awaiting-approval']),
  seq: seqSchema,
  startedAt: timestampSchema,
  updatedAt: timestampSchema.optional(),
  pathId: idSchema.optional(),
  label: z.string().min(1).max(200).optional(),
})

const toolActivitySchema = z.strictObject({
  ...codingBaseShape,
  activityCount: countSchema,
  activities: z.array(activityNodeSchema).max(CODING_LIMITS.activities),
  truncated: z.boolean(),
}).superRefine((value, context) => {
  if (value.activityCount < value.activities.length) {
    context.addIssue({ code: 'custom', path: ['activityCount'], message: 'fewer counted than listed' })
  }
  if (value.truncated !== (value.activities.length < value.activityCount)) {
    context.addIssue({ code: 'custom', path: ['truncated'], message: 'truncation flag disagrees with counts' })
  }
})

/**
 * Project a node-owned tool-activity snapshot into a bounded, redaction-safe
 * `ToolActivityView` — the temporal progress log of the session's tools (never a
 * tool argument, output, or content). Nodes are sorted by `seq` (tiebreak
 * `activityId`), so a shuffled snapshot yields a byte-identical view
 * (order-independent, rule 8). Pure and deterministic; fail-closed `invalid-source`.
 */
export function projectToolActivity(input: unknown): ToolActivityView {
  const result = toolActivitySchema.safeParse(input)
  if (!result.success) throw new UiRuntimeError('invalid-source')
  const value = result.data
  const activities = [...value.activities]
    .sort((a, b) => (a.seq - b.seq) || (a.activityId < b.activityId ? -1 : a.activityId > b.activityId ? 1 : 0))
    .map(node => ({
      activityId: node.activityId,
      kind: node.kind,
      phase: node.phase,
      seq: node.seq,
      startedAt: node.startedAt,
      ...(node.updatedAt === undefined ? {} : { updatedAt: node.updatedAt }),
      ...(node.pathId === undefined ? {} : { pathId: node.pathId }),
      ...(node.label === undefined ? {} : { label: node.label }),
    }))
  return deepFreeze({
    codingVersion: CODING_VERSION,
    sessionId: value.sessionId,
    nodeId: value.nodeId,
    workspaceId: value.workspaceId,
    sourceSeq: value.sourceSeq,
    activityCount: value.activityCount,
    activities,
    truncated: value.truncated,
  })
}

/**
 * Project a node-owned working-set snapshot into a bounded, redaction-safe
 * `WorkspaceContext`. Pure and deterministic; fail-closed `invalid-source` on a
 * malformed snapshot. This is the single source of truth for the view-model: a
 * node reproduces the exact same value directly from its own snapshot with no
 * runtime present (rule 8).
 */
export function projectWorkspaceContext(input: unknown): WorkspaceContext {
  const result = workspaceContextSchema.safeParse(input)
  if (!result.success) throw new UiRuntimeError('invalid-source')
  const value = result.data
  return deepFreeze({
    codingVersion: CODING_VERSION,
    sessionId: value.sessionId,
    nodeId: value.nodeId,
    workspaceId: value.workspaceId,
    sourceSeq: value.sourceSeq,
    fileCount: value.fileCount,
    files: value.files.map(file => ({
      pathId: file.pathId,
      state: file.state,
      ...(file.label === undefined ? {} : { label: file.label }),
    })),
    truncated: value.truncated,
  })
}

/**
 * Project a node-owned diff snapshot into a bounded, redaction-safe `DiffSummary`
 * (per-file change kind and line counts plus totals — never a hunk or content).
 * Pure and deterministic; fail-closed `invalid-source`. Single source of truth.
 */
export function projectDiffSummary(input: unknown): DiffSummary {
  const result = diffSummarySchema.safeParse(input)
  if (!result.success) throw new UiRuntimeError('invalid-source')
  const value = result.data
  return deepFreeze({
    codingVersion: CODING_VERSION,
    sessionId: value.sessionId,
    nodeId: value.nodeId,
    workspaceId: value.workspaceId,
    sourceSeq: value.sourceSeq,
    filesChanged: value.filesChanged,
    linesAdded: value.linesAdded,
    linesRemoved: value.linesRemoved,
    files: value.files.map(file => ({
      pathId: file.pathId,
      change: file.change,
      linesAdded: file.linesAdded,
      linesRemoved: file.linesRemoved,
      ...(file.label === undefined ? {} : { label: file.label }),
    })),
    truncated: value.truncated,
  })
}

/**
 * Project a node-owned test-run snapshot into a bounded, redaction-safe
 * `TestStatus` (the status enum and per-outcome counts — never a name, message,
 * or output). Pure and deterministic; fail-closed `invalid-source`.
 */
export function projectTestStatus(input: unknown): TestStatus {
  const result = testStatusSchema.safeParse(input)
  if (!result.success) throw new UiRuntimeError('invalid-source')
  const value = result.data
  return deepFreeze({
    codingVersion: CODING_VERSION,
    sessionId: value.sessionId,
    nodeId: value.nodeId,
    workspaceId: value.workspaceId,
    sourceSeq: value.sourceSeq,
    status: value.status,
    total: value.total,
    passed: value.passed,
    failed: value.failed,
    skipped: value.skipped,
    ...(value.ranAt === undefined ? {} : { ranAt: value.ranAt }),
  })
}

/** The session's working set, straight from the coding seam. Absent ⇒ not projected. */
export function projectSessionContext(views: UiRuntimeViews, sessionId: string): WorkspaceContext | undefined {
  return views.coding?.getContext(sessionId)
}

/** The session's diff summary, straight from the coding seam. Absent ⇒ not projected. */
export function projectSessionDiff(views: UiRuntimeViews, sessionId: string): DiffSummary | undefined {
  return views.coding?.getDiff(sessionId)
}

/** The session's test status, straight from the coding seam. Absent ⇒ not projected. */
export function projectSessionTests(views: UiRuntimeViews, sessionId: string): TestStatus | undefined {
  return views.coding?.getTests(sessionId)
}

/** The session's tool-activity feed, straight from the coding seam. Absent ⇒ not projected. */
export function projectSessionToolActivity(views: UiRuntimeViews, sessionId: string): ToolActivityView | undefined {
  return views.coding?.getActivity?.(sessionId)
}

/** One advertised repository as the selection surface sees it. */
export interface RepoEntry {
  readonly workspaceId: string
  readonly nodeId: string
  readonly label: string
  readonly reachable: boolean
  readonly sessionCount: number
}

/** One coding session as the selection surface sees it — ids + lifecycle + routability only. */
export interface CodingSessionEntry {
  readonly sessionId: string
  readonly nodeId: string
  readonly workspaceId?: string
  readonly lifecycle: 'open' | 'archived'
  readonly activation: 'cold' | 'live'
  readonly activity?: 'idle' | 'running'
  readonly lastActivityAt: string
  readonly routable: SessionRoutability
}

/**
 * The repo/session selection surface: the advertised coding repositories (with
 * reachability, reusing the M3.1 classifier) and the coding sessions (with
 * routability, reusing the M3.2 classifier). Deterministic and order-independent:
 * repos are sorted by workspace id, sessions by session id. Absent
 * `workspaces` ⇒ no repos; a session's repo is counted only when advertised.
 * A pure read — selection resolves and plans, and issues nothing.
 */
export interface RepoSelection {
  readonly repos: readonly RepoEntry[]
  readonly sessions: readonly CodingSessionEntry[]
}

function requireQuery(options: UiSnapshotOptions): void {
  const nowMs = Date.parse(options.now)
  if (!Number.isSafeInteger(nowMs) || nowMs < 0
    || !Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new UiRuntimeError('invalid-query')
  }
}

/**
 * Project the repo/session selection surface, optionally narrowed to one
 * workspace. Fail-closed `invalid-query` on a malformed clock. Coding sessions
 * are those with `kind === 'coding'`; a workspace's `sessionCount` counts only
 * those sessions. When `workspaceId` is given, `sessions` is narrowed to that
 * repo (an unknown workspace narrows to an empty list, never an error).
 */
export function projectRepoSelection(
  views: UiRuntimeViews,
  options: UiSnapshotOptions,
  workspaceId?: string,
): RepoSelection {
  requireQuery(options)

  const codingSessions = [...views.sessions.list()]
    .filter(entry => entry.kind === 'coding')
    .sort((a, b) => (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0))

  const countByWorkspace = new Map<string, number>()
  for (const entry of codingSessions) {
    if (entry.workspaceId === undefined) continue
    countByWorkspace.set(entry.workspaceId, (countByWorkspace.get(entry.workspaceId) ?? 0) + 1)
  }

  const catalog = views.workspaces?.list() ?? []
  const repos: RepoEntry[] = [...catalog]
    .sort((a, b) => (a.workspaceId < b.workspaceId ? -1 : a.workspaceId > b.workspaceId ? 1 : 0))
    .map(entry => {
      const node = views.nodes.getNode(entry.nodeId)
      const reachable = node !== undefined && reachabilityOf(node, options) === 'reachable'
      return Object.freeze({
        workspaceId: entry.workspaceId,
        nodeId: entry.nodeId,
        label: entry.label,
        reachable,
        sessionCount: countByWorkspace.get(entry.workspaceId) ?? 0,
      })
    })

  const sessions: CodingSessionEntry[] = codingSessions
    .filter(entry => workspaceId === undefined || entry.workspaceId === workspaceId)
    .map(entry => Object.freeze({
      sessionId: entry.sessionId,
      nodeId: entry.nodeId,
      ...(entry.workspaceId === undefined ? {} : { workspaceId: entry.workspaceId }),
      lifecycle: entry.lifecycle,
      activation: entry.activation,
      ...(entry.activity === undefined ? {} : { activity: entry.activity }),
      lastActivityAt: entry.lastActivityAt,
      routable: routabilityOf(entry, options),
    }))

  return Object.freeze({ repos: Object.freeze(repos), sessions: Object.freeze(sessions) })
}
