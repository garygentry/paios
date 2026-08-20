# Local and shared knowledge architecture

## Goals

Paios needs both detailed node-local context and a shared understanding of the
homelab. The shared layer helps a coordinator discover where knowledge and
authority live; it does not indiscriminately copy every host's data.

## Two levels of context

### Local context

Each node may expose authorized context providers for:

- Repositories, worktrees, issues, and local documentation
- Services, configuration, logs, and runtime inventory
- Host-local research material and datasets
- Recent session and activity summaries

Local context is authoritative, current, and subject to node policy. Retrieval
runs on the owning node when the material is sensitive, large, or volatile.

### Shared knowledge

The shared knowledge plane stores:

- Node, workspace, service, repository, and project inventory
- Relationships between those entities
- Selected documents or indexes explicitly published by a node
- Bounded summaries of local context and sessions
- Provenance, source revision, freshness, and access classification
- Cross-node research outputs intended for reuse

Every derived record identifies its source and revision. Stale context is shown
as stale rather than silently treated as current.

## Query flow

```text
user/coordinator question
          │
          ▼
shared discovery/search
          │
          ├── sufficient published context ──► answer with provenance
          │
          └── fresh/private detail required
                         │
                         ▼
                 delegate to local node
                         │
                         ▼
             result/summary + provenance
```

## MVP restraint

Do not begin with a universal vector database or automatic ingestion of the
whole homelab. The MVP needs:

1. A small typed entity catalog.
2. One explicitly published documentation collection.
3. Provenance and freshness metadata.
4. A coordinator tool that searches shared records and delegates one local
   follow-up.

Semantic indexing, graph enrichment, and background synchronization follow only
after this contract is useful with ordinary metadata and full-text retrieval.

## Security

- Publishing is explicit and policy-controlled on the source node.
- Shared indexes do not contain secrets or raw credentials.
- Search results are filtered by caller identity before retrieval.
- A shared summary does not grant access to its underlying source.
- Deletion or revocation propagates through tombstones/revisions rather than
  relying on best-effort cache expiry.
