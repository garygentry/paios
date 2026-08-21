export {
  SHARED_ENTITIES_API_VERSION,
  SHARED_ENTITY_LIMITS,
  SharedEntityError,
  entitySourceSnapshotSchema,
  freshnessOf,
  isFreshnessWindow,
  projectSharedEntity,
  referencesOf,
  type DocumentSharedEntity,
  type EntityClassification,
  type EntityFreshness,
  type EntityLifecycle,
  type EntityProvenance,
  type EntityRef,
  type EntitySourceSnapshot,
  type FreshnessOptions,
  type NodeSharedEntity,
  type ProjectSharedEntity,
  type RepoSharedEntity,
  type ServiceSharedEntity,
  type SharedEntity,
  type SharedEntityFailureCode,
  type SharedEntityKind,
  type WorkspaceSharedEntity,
} from './entity.js'

export {
  SharedEntityCatalog,
  type CatalogQuery,
  type IngestOutcome,
  type IngestStatus,
  type RebuildOutcome,
} from './catalog.js'

export {
  SEARCH_LIMITS,
  searchSharedEntities,
  type CallerScope,
  type SearchHit,
  type SearchRequest,
  type SearchResult,
} from './search.js'
