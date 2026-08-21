// Explicit, source-node publication of one documentation collection.
//
// Publication is opt-in and fail-closed: a document is published only if it
// appears in the explicit `PublicationSelection`, and the default is unpublished
// (rule 5, `knowledge.md`: "Publishing is explicit and policy-controlled on the
// source node"). `publishCollection` is a pure function — identical inputs yield
// byte-identical output, order-independent over the inventory — so the node
// re-derives the exact publication from its kept inventory + selection after any
// loss, with no control plane (rules 3, 8). Every emitted shell is validated
// through M6.1's own `projectSharedEntity`, so a published record can never be
// invalid or leak-shaped.

import { projectSharedEntity } from '@paios/shared-entities'
import { z } from 'zod'
import {
  KnowledgePublicationError,
  PUBLICATION_LIMITS,
  idSchema,
  localDocumentSchema,
  revisionSchema,
  sizeClassOf,
  timestampSchema,
  type DocumentSizeClass,
  type LocalDocument,
} from './document.js'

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

// The explicit publish decision: which documentIds of a collection the node has
// chosen to publish, at a classification, with provenance. `publish` is an
// opt-in allow-list; nothing outside it crosses.
export const publicationSelectionSchema = z.strictObject({
  collectionId: idSchema,
  publish: z.array(idSchema).max(PUBLICATION_LIMITS.documents),
  classification: z.literal('shared'),
  provenance: provenanceSchema,
}).transform(value => deepFreeze(value))

export type PublicationSelection = z.output<typeof publicationSelectionSchema>

export interface EntityProvenance {
  readonly sourceNodeId: string
  readonly sourceRevision: number
  readonly observedAt: string
}

// A `document` source snapshot ready for `SharedEntityCatalog.ingest`. It carries
// only the shared shell — never `byteSize`, `localPathId`, content, a body, or a
// path.
export interface DocumentSnapshot {
  readonly schemaVersion: 1
  readonly entity: {
    readonly kind: 'document'
    readonly entityId: string
    readonly collectionId: string
    readonly nodeId: string
    readonly workspaceId: string
    readonly title: string
    readonly contentDigest: string
    readonly sizeClass: DocumentSizeClass
  }
  readonly classification: 'shared'
  // Publish emits `published`; M6.6 `withdrawCollection` emits `withdrawn` tombstones
  // of the same shape — the union lets both paths share this snapshot type.
  readonly lifecycle: 'published' | 'withdrawn'
  readonly provenance: EntityProvenance
}

// The node-owned, rebuildable record of what crossed for a collection at a
// revision — the documentIds published, in canonical order.
export interface PublicationManifest {
  readonly collectionId: string
  readonly classification: 'shared'
  readonly provenance: EntityProvenance
  readonly documentIds: readonly string[]
}

export interface PublicationResult {
  readonly snapshots: readonly DocumentSnapshot[]
  readonly manifest: PublicationManifest
}

/**
 * Publish the explicitly selected documents of one collection into shared
 * `document` reference records. Pure and deterministic: the inventory order does
 * not matter (output is ordered by documentId), and identical inputs produce
 * byte-identical snapshots + manifest. Fail-closed: a selected id absent from the
 * inventory is `unknown-document`, a selected document from another collection is
 * `collection-mismatch`, a duplicated selection id is `invalid-selection`.
 */
export function publishCollection(inventory: unknown, selection: unknown): PublicationResult {
  if (!Array.isArray(inventory)) throw new KnowledgePublicationError('invalid-source')
  if (inventory.length > PUBLICATION_LIMITS.documents) {
    throw new KnowledgePublicationError('capacity-exceeded')
  }

  const parsedSelection = publicationSelectionSchema.safeParse(selection)
  if (!parsedSelection.success) throw new KnowledgePublicationError('invalid-selection')
  const { collectionId, publish, classification, provenance } = parsedSelection.data

  const byId = new Map<string, LocalDocument>()
  for (const entry of inventory) {
    const parsed = localDocumentSchema.safeParse(entry)
    if (!parsed.success) throw new KnowledgePublicationError('invalid-source')
    // A duplicate documentId in the local inventory is corruption, not an update.
    if (byId.has(parsed.data.documentId)) throw new KnowledgePublicationError('invalid-source')
    byId.set(parsed.data.documentId, parsed.data)
  }

  // The explicit allow-list must be a clean set of ids the node actually holds,
  // all belonging to the collection being published.
  const selected = new Set<string>()
  for (const documentId of publish) {
    if (selected.has(documentId)) throw new KnowledgePublicationError('invalid-selection')
    selected.add(documentId)
    const local = byId.get(documentId)
    if (!local) throw new KnowledgePublicationError('unknown-document')
    if (local.collectionId !== collectionId) throw new KnowledgePublicationError('collection-mismatch')
  }

  const documentIds = [...selected].sort((left, right) => left.localeCompare(right))
  const stampedProvenance: EntityProvenance = {
    sourceNodeId: provenance.sourceNodeId,
    sourceRevision: provenance.sourceRevision,
    observedAt: provenance.observedAt,
  }

  const snapshots: DocumentSnapshot[] = documentIds.map(documentId => {
    const local = byId.get(documentId)!
    const snapshot: DocumentSnapshot = {
      schemaVersion: 1,
      entity: {
        kind: 'document',
        entityId: local.documentId,
        collectionId: local.collectionId,
        nodeId: local.nodeId,
        workspaceId: local.workspaceId,
        title: local.title,
        contentDigest: local.contentDigest,
        sizeClass: sizeClassOf(local.byteSize),
      },
      classification,
      lifecycle: 'published',
      provenance: stampedProvenance,
    }
    // The M6.1 schema is the single guard: a shell that would be invalid or
    // leak-shaped throws here before it can be returned.
    projectSharedEntity(snapshot)
    return deepFreeze(snapshot)
  })

  const manifest: PublicationManifest = deepFreeze({
    collectionId,
    classification,
    provenance: stampedProvenance,
    documentIds,
  })

  return deepFreeze({ snapshots: Object.freeze(snapshots), manifest })
}
