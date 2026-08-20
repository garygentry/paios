import { lstatSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import type { HealthContribution } from '@paios/node-core'

export const WORKSPACE_CATALOG_API_VERSION = 1 as const
export const WORKSPACE_CATALOG_CAPABILITY = Object.freeze({
  id: 'workspace.catalog',
  version: 1,
})
export const WORKSPACE_CATALOG_HEALTH_ID = 'workspace.catalog' as const
export const REPOSITORY_UNAVAILABLE = 'repository-unavailable' as const

const MAX_WORKSPACES = 64
const MAX_WORKSPACE_ID_LENGTH = 128
const MAX_LABEL_LENGTH = 80
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]*[A-Za-z0-9])?$/

export type WorkspaceCatalogLifecycle = 'ready' | 'degraded' | 'stopping'

export interface WorkspaceProfileConfig {
  readonly id: 'coding'
  readonly version: 1
}

export interface WorkspaceConfig {
  readonly id: string
  readonly label: string
  readonly path: string
  readonly profile: WorkspaceProfileConfig
}

export interface WorkspaceCatalogConfig {
  readonly workspaces: readonly WorkspaceConfig[]
}

export interface WorkspaceSummary {
  readonly schemaVersion: typeof WORKSPACE_CATALOG_API_VERSION
  readonly id: string
  readonly label: string
  readonly nodeId: string
  readonly profile: Readonly<WorkspaceProfileConfig>
}

export interface WorkspaceCatalogSnapshot {
  readonly schemaVersion: typeof WORKSPACE_CATALOG_API_VERSION
  readonly nodeId: string
  readonly lifecycle: WorkspaceCatalogLifecycle
  readonly workspaces: readonly Readonly<WorkspaceSummary>[]
}

/** Local-only resolution value. Never serialize or relay this value. */
export interface LocalWorkspaceRecord {
  readonly id: string
  readonly path: string
  readonly summary: Readonly<WorkspaceSummary>
}

export type WorkspaceCatalogErrorCode =
  | 'invalid-config'
  | 'duplicate-id'
  | 'duplicate-path'
  | 'repository-unavailable'

export class WorkspaceCatalogConfigError extends TypeError {
  override readonly name = 'WorkspaceCatalogConfigError'

  constructor(readonly code: WorkspaceCatalogErrorCode, message: string) {
    super(message)
  }
}

export class WorkspaceUnavailableError extends Error {
  override readonly name = 'WorkspaceUnavailableError'
  readonly code = REPOSITORY_UNAVAILABLE

  constructor(readonly workspaceId: string) {
    super(`workspace ${workspaceId} is unavailable`)
  }
}

export class UnknownWorkspaceError extends Error {
  override readonly name = 'UnknownWorkspaceError'

  constructor(readonly workspaceId: string) {
    super(`workspace ${workspaceId} is not configured`)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    workspaceCatalog: WorkspaceCatalog
  }
}

interface ValidatedWorkspace {
  readonly id: string
  readonly path: string
  readonly summary: Readonly<WorkspaceSummary>
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value)
}

function strictRecord(
  input: unknown,
  fields: readonly string[],
  subject: string,
): Record<string, unknown> {
  if (
    typeof input !== 'object'
    || input === null
    || Array.isArray(input)
    || Object.getPrototypeOf(input) !== Object.prototype
  ) {
    throw new WorkspaceCatalogConfigError('invalid-config', `${subject} must be a plain object`)
  }
  const keys = Reflect.ownKeys(input)
  if (
    keys.some(key => typeof key !== 'string' || !fields.includes(key))
    || fields.some(field => !Object.hasOwn(input, field))
  ) {
    throw new WorkspaceCatalogConfigError(
      'invalid-config',
      `${subject} must contain exactly ${fields.join(', ')}`,
    )
  }
  for (const key of fields) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)
    if (!descriptor?.enumerable || !('value' in descriptor)) {
      throw new WorkspaceCatalogConfigError(
        'invalid-config',
        `${subject}.${key} must be an enumerable data property`,
      )
    }
  }
  return input as Record<string, unknown>
}

function strictArray(input: unknown): readonly unknown[] {
  if (!Array.isArray(input) || Object.getPrototypeOf(input) !== Array.prototype) {
    throw new WorkspaceCatalogConfigError('invalid-config', 'workspaces must be a plain array')
  }
  if (Reflect.ownKeys(input).length !== input.length + 1) {
    throw new WorkspaceCatalogConfigError(
      'invalid-config',
      'workspaces must be a dense array without extra properties',
    )
  }
  for (let index = 0; index < input.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index))
    if (!descriptor?.enumerable || !('value' in descriptor)) {
      throw new WorkspaceCatalogConfigError(
        'invalid-config',
        'workspaces must contain enumerable data elements',
      )
    }
  }
  return input
}

function assertToken(value: unknown, subject: string): asserts value is string {
  if (
    typeof value !== 'string'
    || value.length < 1
    || value.length > MAX_WORKSPACE_ID_LENGTH
    || !TOKEN.test(value)
  ) {
    throw new WorkspaceCatalogConfigError(
      'invalid-config',
      `${subject} must be an opaque ${String(MAX_WORKSPACE_ID_LENGTH)}-character-or-shorter token`,
    )
  }
}

function validateLabel(value: unknown, subject: string): string {
  if (
    typeof value !== 'string'
    || value.length < 1
    || value.length > MAX_LABEL_LENGTH
    || value.trim() !== value
    || /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new WorkspaceCatalogConfigError(
      'invalid-config',
      `${subject} must be trimmed human text no longer than ${String(MAX_LABEL_LENGTH)} characters`,
    )
  }
  return value
}

function validateProfile(value: unknown, subject: string): Readonly<WorkspaceProfileConfig> {
  const profile = strictRecord(value, ['id', 'version'], subject)
  if (profile.id !== 'coding' || profile.version !== 1) {
    throw new WorkspaceCatalogConfigError(
      'invalid-config',
      `${subject} must be the supported coding profile at version 1`,
    )
  }
  return freeze({ id: 'coding', version: 1 })
}

function isGitWorkingTreeRoot(path: string): boolean {
  try {
    if (!statSync(path).isDirectory() || realpathSync.native(path) !== path) return false
    const marker = lstatSync(join(path, '.git'))
    return !marker.isSymbolicLink() && (marker.isDirectory() || marker.isFile())
  } catch {
    return false
  }
}

function validatePath(value: unknown, subject: string): string {
  if (typeof value !== 'string' || !isAbsolute(value) || !isGitWorkingTreeRoot(value)) {
    throw new WorkspaceCatalogConfigError(
      'repository-unavailable',
      `${subject} must identify an available canonical Git working-tree root`,
    )
  }
  return value
}

function validateConfig(config: unknown, nodeId: string): readonly ValidatedWorkspace[] {
  const root = strictRecord(config, ['workspaces'], 'workspace catalog configuration')
  const workspaces = strictArray(root.workspaces)
  if (workspaces.length < 1 || workspaces.length > MAX_WORKSPACES) {
    throw new WorkspaceCatalogConfigError(
      'invalid-config',
      `workspaces must contain between 1 and ${String(MAX_WORKSPACES)} entries`,
    )
  }

  const ids = new Set<string>()
  const paths = new Set<string>()
  const entries = workspaces.map((input, index) => {
    const subject = `workspaces[${String(index)}]`
    const entry = strictRecord(input, ['id', 'label', 'path', 'profile'], subject)
    assertToken(entry.id, `${subject}.id`)
    if (ids.has(entry.id)) {
      throw new WorkspaceCatalogConfigError('duplicate-id', 'workspace IDs must be unique')
    }
    const label = validateLabel(entry.label, `${subject}.label`)
    const path = validatePath(entry.path, `${subject}.path`)
    if (paths.has(path)) {
      throw new WorkspaceCatalogConfigError(
        'duplicate-path',
        'each canonical repository path may be configured only once',
      )
    }
    const profile = validateProfile(entry.profile, `${subject}.profile`)
    ids.add(entry.id)
    paths.add(path)
    const summary = freeze({
      schemaVersion: WORKSPACE_CATALOG_API_VERSION,
      id: entry.id,
      label,
      nodeId,
      profile,
    })
    return freeze({ id: entry.id, path, summary })
  })
  return freeze(entries.sort((left, right) => left.id.localeCompare(right.id)))
}

export class WorkspaceCatalog extends Service {
  static readonly provide = 'workspaceCatalog'

  readonly nodeId: string
  private lifecycleState = { value: 'ready' as WorkspaceCatalogLifecycle }
  private workspaceEntries: Map<string, ValidatedWorkspace>
  private healthContribution: HealthContribution

  constructor(ctx: Context, entries: readonly ValidatedWorkspace[]) {
    super(ctx, WorkspaceCatalog.provide)
    this.nodeId = ctx.nodeCore.metadata.nodeId
    this.workspaceEntries = new Map(entries.map(entry => [entry.id, entry]))
    ctx.nodeCore.contributeCapability(ctx, WORKSPACE_CATALOG_CAPABILITY)
    this.healthContribution = ctx.nodeCore.contributeHealth(ctx, {
      id: WORKSPACE_CATALOG_HEALTH_ID,
      state: 'healthy',
    })
  }

  get snapshot(): Readonly<WorkspaceCatalogSnapshot> {
    return freeze({
      schemaVersion: WORKSPACE_CATALOG_API_VERSION,
      nodeId: this.nodeId,
      lifecycle: this.lifecycleState.value,
      workspaces: freeze([...this.workspaceEntries.values()].map(entry => entry.summary)),
    })
  }

  list(): readonly Readonly<WorkspaceSummary>[] {
    return this.snapshot.workspaces
  }

  get(id: string): Readonly<WorkspaceSummary> | undefined {
    return this.workspaceEntries.get(id)?.summary
  }

  resolveLocal(id: string): Readonly<LocalWorkspaceRecord> {
    const entry = this.workspaceEntries.get(id)
    if (!entry) throw new UnknownWorkspaceError(id)
    if (!isGitWorkingTreeRoot(entry.path)) {
      this.refresh()
      throw new WorkspaceUnavailableError(id)
    }
    return freeze({ id: entry.id, path: entry.path, summary: entry.summary })
  }

  refresh(): Readonly<WorkspaceCatalogSnapshot> {
    if (this.lifecycleState.value === 'stopping') return this.snapshot
    const degraded = [...this.workspaceEntries.values()]
      .some(entry => !isGitWorkingTreeRoot(entry.path))
    this.lifecycleState.value = degraded ? 'degraded' : 'ready'
    this.healthContribution.update(degraded
      ? {
          id: WORKSPACE_CATALOG_HEALTH_ID,
          state: 'degraded',
          code: REPOSITORY_UNAVAILABLE,
        }
      : { id: WORKSPACE_CATALOG_HEALTH_ID, state: 'healthy' })
    return this.snapshot
  }

  stop(): void {
    this.lifecycleState.value = 'stopping'
    this.workspaceEntries.clear()
  }
}

const workspaceCatalog = Object.assign(
  (ctx: Context, config: WorkspaceCatalogConfig): (() => void) => {
    const entries = validateConfig(config, ctx.nodeCore.metadata.nodeId)
    const service = new WorkspaceCatalog(ctx, entries)
    return () => service.stop()
  },
  { inject: ['nodeCore'] },
)

export default workspaceCatalog
