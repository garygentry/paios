// Pure, provenance-carrying shared entity schema.
//
// The shared knowledge plane names homelab entities — nodes, workspaces, repos,
// services, projects, and documents — so a coordinator can discover *where*
// knowledge and authority live. It is a pointer to authority that stays on the
// owning node, not a copy of it: every record carries opaque ids, coarse kind
// enums, bounded typed references, a bounded publisher label, and provenance
// (source node + source revision + observed-at). Detailed and sensitive host
// data — credentials, canonical logs, repository contents, service config, host
// paths and addresses — never enters this plane (rules 4, 8). Structural
// redaction is guaranteed: no field for content, path, URL, branch, address,
// port, credential, fingerprint, key, or log exists in the type.

import { z } from 'zod'

export const SHARED_ENTITIES_API_VERSION = 1 as const

export const SHARED_ENTITY_LIMITS = Object.freeze({
  entities: 4096,
  labelCharacters: 120,
  refsPerEntity: 64,
  idCharacters: 128,
  digestCharacters: 128,
})

// The shared opaque-id token used across the M3/M4 read models, so shared ids
// compose with the rest of the system. It admits no path separator beyond the
// `.`/`:`/`-` already used by ids, and no whitespace or control character.
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
// A bounded, single-line publisher label: no C0 control character and no DEL,
// so it cannot smuggle a newline-delimited payload. This is the same free-text
// stance as node-registry's `descriptor.label`; ensuring a publisher puts no
// secret in a label is a publisher/M6.5 policy layer, not a schema guarantee.
const LABEL = /^[^\u0000-\u001f\u007f]{1,120}$/
// An opaque lowercase-hex content digest — never content. It carries no scheme
// prefix, so it cannot be confused with (or smuggle) an address or credential.
const DIGEST = /^[0-9a-f]{16,128}$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type SharedEntityFailureCode =
  | 'invalid-source'
  | 'source-conflict'
  | 'provenance-conflict'
  | 'capacity-exceeded'
  | 'invalid-query'

export class SharedEntityError extends Error {
  override readonly name = 'SharedEntityError'

  constructor(readonly code: SharedEntityFailureCode) {
    super(code)
  }
}

const idSchema = z.string().regex(TOKEN)
const labelSchema = z.string().regex(LABEL)
const digestSchema = z.string().regex(DIGEST)
const revisionSchema = z.number().int().safe().nonnegative()
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})

// A bounded, sorted-unique set of opaque refs. Sorting gives a canonical form so
// two snapshots asserting the same membership rebuild byte-identically.
const refSetSchema = z.array(idSchema)
  .max(SHARED_ENTITY_LIMITS.refsPerEntity)
  .refine(values => values.every((value, index) => (
    index === 0 || values[index - 1]!.localeCompare(value) < 0
  )))

// The entity kinds. Each is a strict object over opaque ids, coarse enums, and a
// bounded label — no host-derived structural field. References to other entities
// are opaque tokens equal to that entity's `entityId`.
const nodeEntitySchema = z.strictObject({
  kind: z.literal('node'),
  entityId: idSchema,
  role: z.enum(['compute', 'knowledge']),
  label: labelSchema,
})

const workspaceEntitySchema = z.strictObject({
  kind: z.literal('workspace'),
  entityId: idSchema,
  nodeId: idSchema,
  workspaceKind: z.enum(['coding', 'knowledge', 'operations']),
  label: labelSchema,
})

const repoEntitySchema = z.strictObject({
  kind: z.literal('repo'),
  entityId: idSchema,
  workspaceId: idSchema,
  nodeId: idSchema,
  vcs: z.literal('git'),
  label: labelSchema,
})

const serviceEntitySchema = z.strictObject({
  kind: z.literal('service'),
  entityId: idSchema,
  nodeId: idSchema,
  serviceKind: idSchema,
  label: labelSchema,
})

const projectEntitySchema = z.strictObject({
  kind: z.literal('project'),
  entityId: idSchema,
  memberRepoIds: refSetSchema,
  memberWorkspaceIds: refSetSchema,
  label: labelSchema,
})

// A document is a reference *shell* only — never content, body, path, or index.
// M6.2 publishes the collection this shell names; the digest lets M6.3 dedup and
// verify a later retrieval without carrying the bytes here.
const documentEntitySchema = z.strictObject({
  kind: z.literal('document'),
  entityId: idSchema,
  collectionId: idSchema,
  nodeId: idSchema,
  workspaceId: idSchema,
  title: labelSchema,
  contentDigest: digestSchema,
  sizeClass: z.enum(['small', 'medium', 'large']),
})

const entitySchema = z.discriminatedUnion('kind', [
  nodeEntitySchema,
  workspaceEntitySchema,
  repoEntitySchema,
  serviceEntitySchema,
  projectEntitySchema,
  documentEntitySchema,
])

// Provenance: which node asserted this record, at which node-owned revision, and
// when. `sourceNodeId` is an opaque token — never the node's fingerprint, key, or
// credential (rule 4: the shared plane points at node authority, never copies it).
const provenanceSchema = z.strictObject({
  sourceNodeId: idSchema,
  sourceRevision: revisionSchema,
  observedAt: timestampSchema,
})

// Assertion metadata carried per snapshot, kept separate from structural identity.
// `classification` reserves the M6.5 caller-filtered-retrieval hook (only `shared`
// now); `lifecycle: withdrawn` reserves the M6.6 revocation-by-tombstone hook.
const classificationSchema = z.literal('shared')
const lifecycleSchema = z.enum(['published', 'withdrawn'])

export const entitySourceSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(SHARED_ENTITIES_API_VERSION),
  entity: entitySchema,
  classification: classificationSchema,
  lifecycle: lifecycleSchema,
  provenance: provenanceSchema,
}).transform(value => deepFreeze(value))

export type EntitySourceSnapshot = z.output<typeof entitySourceSnapshotSchema>

export type SharedEntityKind = z.output<typeof entitySchema>['kind']
export type EntityClassification = z.output<typeof classificationSchema>
export type EntityLifecycle = z.output<typeof lifecycleSchema>

export interface EntityProvenance {
  readonly sourceNodeId: string
  readonly sourceRevision: number
  readonly observedAt: string
}

interface SharedEntityMeta {
  readonly schemaVersion: 1
  readonly classification: EntityClassification
  readonly lifecycle: EntityLifecycle
  readonly provenance: EntityProvenance
}

export interface NodeSharedEntity extends SharedEntityMeta {
  readonly kind: 'node'
  readonly entityId: string
  readonly role: 'compute' | 'knowledge'
  readonly label: string
}

export interface WorkspaceSharedEntity extends SharedEntityMeta {
  readonly kind: 'workspace'
  readonly entityId: string
  readonly nodeId: string
  readonly workspaceKind: 'coding' | 'knowledge' | 'operations'
  readonly label: string
}

export interface RepoSharedEntity extends SharedEntityMeta {
  readonly kind: 'repo'
  readonly entityId: string
  readonly workspaceId: string
  readonly nodeId: string
  readonly vcs: 'git'
  readonly label: string
}

export interface ServiceSharedEntity extends SharedEntityMeta {
  readonly kind: 'service'
  readonly entityId: string
  readonly nodeId: string
  readonly serviceKind: string
  readonly label: string
}

export interface ProjectSharedEntity extends SharedEntityMeta {
  readonly kind: 'project'
  readonly entityId: string
  readonly memberRepoIds: readonly string[]
  readonly memberWorkspaceIds: readonly string[]
  readonly label: string
}

export interface DocumentSharedEntity extends SharedEntityMeta {
  readonly kind: 'document'
  readonly entityId: string
  readonly collectionId: string
  readonly nodeId: string
  readonly workspaceId: string
  readonly title: string
  readonly contentDigest: string
  readonly sizeClass: 'small' | 'medium' | 'large'
}

export type SharedEntity =
  | NodeSharedEntity
  | WorkspaceSharedEntity
  | RepoSharedEntity
  | ServiceSharedEntity
  | ProjectSharedEntity
  | DocumentSharedEntity

/**
 * A typed reference one entity makes to another, with the kind the target must
 * be. `unresolvedRefs` reports these; referential integrity is reported, never
 * enforced, since a source node may publish a repo before its workspace.
 */
export interface EntityRef {
  readonly from: string
  readonly fromKind: SharedEntityKind
  readonly to: string
  readonly toKind: SharedEntityKind
}

/**
 * Pure, deterministic projection of a node-owned snapshot into a shared entity
 * record. This is the single source of truth for a record: the catalog stores
 * exactly this output, so anything the catalog can report is derivable directly
 * from the node's own snapshot without the catalog (rule 8).
 */
export function projectSharedEntity(input: unknown): SharedEntity {
  const result = entitySourceSnapshotSchema.safeParse(input)
  if (!result.success) throw new SharedEntityError('invalid-source')
  const { entity, classification, lifecycle, provenance } = result.data
  const meta: SharedEntityMeta = {
    schemaVersion: SHARED_ENTITIES_API_VERSION,
    classification,
    lifecycle,
    provenance: {
      sourceNodeId: provenance.sourceNodeId,
      sourceRevision: provenance.sourceRevision,
      observedAt: provenance.observedAt,
    },
  }
  return deepFreeze({ ...entity, ...meta } as SharedEntity)
}

/** The typed references an entity makes to other entities, in a stable order. */
export function referencesOf(entity: SharedEntity): readonly EntityRef[] {
  const refs: EntityRef[] = []
  const push = (to: string, toKind: SharedEntityKind): void => {
    refs.push({ from: entity.entityId, fromKind: entity.kind, to, toKind })
  }
  switch (entity.kind) {
    case 'node':
      break
    case 'workspace':
      push(entity.nodeId, 'node')
      break
    case 'repo':
      push(entity.workspaceId, 'workspace')
      push(entity.nodeId, 'node')
      break
    case 'service':
      push(entity.nodeId, 'node')
      break
    case 'project':
      for (const repoId of entity.memberRepoIds) push(repoId, 'repo')
      for (const workspaceId of entity.memberWorkspaceIds) push(workspaceId, 'workspace')
      break
    case 'document':
      push(entity.workspaceId, 'workspace')
      push(entity.nodeId, 'node')
      break
  }
  return Object.freeze(refs)
}

export type EntityFreshness = 'fresh' | 'stale'

export interface FreshnessOptions {
  readonly now: string
  readonly maxAgeMs: number
}

/**
 * Classify a record's freshness at `now`, fail-closed. Stale context is reported
 * as stale rather than silently treated as current (`knowledge.md`); a
 * future-dated observation is treated as stale rather than trusted. This is the
 * schema-level classifier only — metadata/full-text query with authorization is
 * M6.3.
 */
export function freshnessOf(entity: SharedEntity, options: FreshnessOptions): EntityFreshness {
  if (!isFreshnessWindow(options.now, options.maxAgeMs)) throw new SharedEntityError('invalid-query')
  const age = Date.parse(options.now) - Date.parse(entity.provenance.observedAt)
  if (age < 0 || age > options.maxAgeMs) return 'stale'
  return 'fresh'
}

/**
 * Whether a `{ now, maxAgeMs }` freshness window is well-formed (a strict UTC
 * instant and a non-negative safe-integer age). Shared by `freshnessOf` and
 * search so a malformed window fails closed identically in both.
 */
export function isFreshnessWindow(now: unknown, maxAgeMs: unknown): boolean {
  return (
    timestampSchema.safeParse(now).success
    && Number.isSafeInteger(maxAgeMs)
    && (maxAgeMs as number) >= 0
  )
}
