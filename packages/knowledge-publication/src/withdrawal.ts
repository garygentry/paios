// Explicit, source-node withdrawal (revocation/deletion) of published records.
//
// Withdrawal is the counterpart of `publishCollection`: the same source-node
// publisher that emitted a `published` record emits a `withdrawn` TOMBSTONE that
// supersedes it BY A HIGHER REVISION, so every consumer (catalog, search,
// coordinator, destination authorizer) converges on "withdrawn" from node data alone
// — deletion propagates by revision, never by best-effort cache expiry (rule 8,
// `knowledge.md`). It operates on the node's KEPT published snapshots, not the live
// inventory, so revocation works even when the underlying document is deleted locally
// (its shell is gone, but the node kept the record it must now tombstone). The
// tombstone reuses the exact published shell — flipping only `lifecycle` and stamping
// a higher revision — so it is M6.1-schema-valid without content, and rebuildable:
// the node re-derives the identical tombstone from its kept snapshots after any loss
// (rules 3, 4). Pure and deterministic; no clock, crypto, or filesystem.

import { projectSharedEntity } from '@paios/shared-entities'
import { z } from 'zod'
import {
  KNOWLEDGE_PUBLICATION_API_VERSION,
  KnowledgePublicationError,
  PUBLICATION_LIMITS,
  digestSchema,
  idSchema,
  labelSchema,
  revisionSchema,
  timestampSchema,
} from './document.js'
import type { DocumentSnapshot, EntityProvenance } from './publication.js'

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

const provenanceSchema = z.strictObject({
  sourceNodeId: idSchema,
  sourceRevision: revisionSchema,
  observedAt: timestampSchema,
})

// A prior published `document` snapshot — the shared shell the node kept as its
// rebuildable record of what crossed. Parsed strictly so a malformed input tombstones
// nothing.
const documentSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(KNOWLEDGE_PUBLICATION_API_VERSION),
  entity: z.strictObject({
    kind: z.literal('document'),
    entityId: idSchema,
    collectionId: idSchema,
    nodeId: idSchema,
    workspaceId: idSchema,
    title: labelSchema,
    contentDigest: digestSchema,
    sizeClass: z.enum(['small', 'medium', 'large']),
  }),
  classification: z.literal('shared'),
  lifecycle: z.enum(['published', 'withdrawn']),
  provenance: provenanceSchema,
})

// The explicit withdraw decision: which documentIds of a collection the node is
// tombstoning, at the new (superseding) provenance. `withdraw` is an opt-in list;
// nothing outside it is affected (an unselected document stays published).
export const withdrawalSelectionSchema = z.strictObject({
  collectionId: idSchema,
  withdraw: z.array(idSchema).max(PUBLICATION_LIMITS.documents),
  classification: z.literal('shared'),
  provenance: provenanceSchema,
}).transform(value => deepFreeze(value))

export type WithdrawalSelection = z.output<typeof withdrawalSelectionSchema>

// The node-owned, rebuildable record of what was withdrawn for a collection at a
// revision — the documentIds tombstoned, in canonical order.
export interface WithdrawalManifest {
  readonly collectionId: string
  readonly classification: 'shared'
  readonly provenance: EntityProvenance
  readonly documentIds: readonly string[]
}

export interface WithdrawalResult {
  readonly snapshots: readonly DocumentSnapshot[]
  readonly manifest: WithdrawalManifest
}

/**
 * Withdraw the explicitly selected documents of one collection, emitting `withdrawn`
 * tombstone snapshots that supersede the prior published records by a higher revision.
 * Pure and deterministic: the input order does not matter (output ordered by
 * documentId), and identical inputs produce byte-identical snapshots + manifest.
 * Fail-closed: a selected id absent from the published set is `unknown-document`, from
 * another collection is `collection-mismatch`, a duplicated selection id is
 * `invalid-selection`, and a withdraw revision that would not supersede the published
 * record (≤ its revision) is `stale-withdrawal` — a tombstone that could not win in
 * the catalog is refused at the source, so no resurrection is possible.
 */
export function withdrawCollection(published: unknown, selection: unknown): WithdrawalResult {
  if (!Array.isArray(published)) throw new KnowledgePublicationError('invalid-source')
  if (published.length > PUBLICATION_LIMITS.documents) {
    throw new KnowledgePublicationError('capacity-exceeded')
  }

  const parsedSelection = withdrawalSelectionSchema.safeParse(selection)
  if (!parsedSelection.success) throw new KnowledgePublicationError('invalid-selection')
  const { collectionId, withdraw, classification, provenance } = parsedSelection.data

  // Index the prior published shells by entityId. Withdrawal acts on published
  // records; a malformed or already-withdrawn input snapshot is corruption.
  const byId = new Map<string, z.output<typeof documentSnapshotSchema>>()
  for (const entry of published) {
    const parsed = documentSnapshotSchema.safeParse(entry)
    if (!parsed.success) throw new KnowledgePublicationError('invalid-source')
    if (parsed.data.lifecycle !== 'published') throw new KnowledgePublicationError('invalid-source')
    if (byId.has(parsed.data.entity.entityId)) throw new KnowledgePublicationError('invalid-source')
    byId.set(parsed.data.entity.entityId, parsed.data)
  }

  const selected = new Set<string>()
  for (const documentId of withdraw) {
    if (selected.has(documentId)) throw new KnowledgePublicationError('invalid-selection')
    selected.add(documentId)
    const prior = byId.get(documentId)
    if (!prior) throw new KnowledgePublicationError('unknown-document')
    if (prior.entity.collectionId !== collectionId) throw new KnowledgePublicationError('collection-mismatch')
    // The tombstone must supersede the published record by revision.
    if (provenance.sourceRevision <= prior.provenance.sourceRevision) {
      throw new KnowledgePublicationError('stale-withdrawal')
    }
  }

  const documentIds = [...selected].sort((left, right) => left.localeCompare(right))
  const stampedProvenance: EntityProvenance = {
    sourceNodeId: provenance.sourceNodeId,
    sourceRevision: provenance.sourceRevision,
    observedAt: provenance.observedAt,
  }

  const snapshots: DocumentSnapshot[] = documentIds.map(documentId => {
    const prior = byId.get(documentId)!
    const snapshot: DocumentSnapshot = {
      schemaVersion: KNOWLEDGE_PUBLICATION_API_VERSION,
      entity: {
        kind: 'document',
        entityId: prior.entity.entityId,
        collectionId: prior.entity.collectionId,
        nodeId: prior.entity.nodeId,
        workspaceId: prior.entity.workspaceId,
        title: prior.entity.title,
        contentDigest: prior.entity.contentDigest,
        sizeClass: prior.entity.sizeClass,
      },
      classification,
      lifecycle: 'withdrawn',
      provenance: stampedProvenance,
    }
    // The M6.1 schema is the single guard: a tombstone that would be invalid or
    // leak-shaped throws here before it can be returned.
    projectSharedEntity(snapshot)
    return deepFreeze(snapshot)
  })

  const manifest: WithdrawalManifest = deepFreeze({
    collectionId,
    classification,
    provenance: stampedProvenance,
    documentIds,
  })

  return deepFreeze({ snapshots: Object.freeze(snapshots), manifest })
}
