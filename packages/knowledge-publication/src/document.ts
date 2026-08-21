// The node-local documentation inventory and its redaction split.
//
// A `LocalDocument` is a document as it exists on the owning node. It carries
// both the fields that may cross into the shared plane (documentId, collectionId,
// title, node/workspace refs, and an opaque content digest the node's fs layer
// computed) and LOCAL-ONLY fields that never cross — the exact `byteSize` and the
// `localPathId` map. Publication emits only the shared shell plus a COARSE
// `sizeClass` bucket derived from `byteSize` (the M5.1/M1.3 split, local half
// explicit). This package never sees document content and imports no crypto or
// filesystem; the digest is the node's to compute (rule 4).

import { z } from 'zod'

export const KNOWLEDGE_PUBLICATION_API_VERSION = 1 as const

export const PUBLICATION_LIMITS = Object.freeze({
  documents: 1024,
})

// Coarse size buckets, in bytes. A published record carries only the bucket, not
// the exact size — enough for a consumer to gauge a document without revealing it.
export const SIZE_CLASS_THRESHOLDS = Object.freeze({
  small: 65_536,
  medium: 1_048_576,
})

// The same opaque-id token, single-line label, and lowercase-hex digest the M6.1
// schema enforces, redefined here so this package owns its own input validation
// (the node-registry precedent of redefining `TOKEN` locally).
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const LABEL = /^[^\u0000-\u001f\u007f]{1,120}$/
const DIGEST = /^[0-9a-f]{16,128}$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type KnowledgePublicationFailureCode =
  | 'invalid-source'
  | 'invalid-selection'
  | 'unknown-document'
  | 'collection-mismatch'
  | 'capacity-exceeded'
  | 'stale-withdrawal'

export class KnowledgePublicationError extends Error {
  override readonly name = 'KnowledgePublicationError'

  constructor(readonly code: KnowledgePublicationFailureCode) {
    super(code)
  }
}

export const idSchema = z.string().regex(TOKEN)
export const labelSchema = z.string().regex(LABEL)
export const digestSchema = z.string().regex(DIGEST)
export const revisionSchema = z.number().int().safe().nonnegative()
export const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})

// The node-local document inventory entry. `byteSize` and `localPathId` are
// LOCAL-ONLY: they are validated here but never emitted into a published record.
export const localDocumentSchema = z.strictObject({
  documentId: idSchema,
  collectionId: idSchema,
  nodeId: idSchema,
  workspaceId: idSchema,
  title: labelSchema,
  contentDigest: digestSchema,
  byteSize: revisionSchema,
  localPathId: idSchema,
}).transform(value => deepFreeze(value))

export type LocalDocument = z.output<typeof localDocumentSchema>

export type DocumentSizeClass = 'small' | 'medium' | 'large'

/** The coarse published size bucket for a byte size. Pure, monotonic, no clock. */
export function sizeClassOf(byteSize: number): DocumentSizeClass {
  if (!Number.isSafeInteger(byteSize) || byteSize < 0) {
    throw new KnowledgePublicationError('invalid-source')
  }
  if (byteSize <= SIZE_CLASS_THRESHOLDS.small) return 'small'
  if (byteSize <= SIZE_CLASS_THRESHOLDS.medium) return 'medium'
  return 'large'
}
