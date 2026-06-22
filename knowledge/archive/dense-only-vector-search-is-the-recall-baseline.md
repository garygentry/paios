---
type: concept
tags: [concept, status/archived, theme/memory, theme/recall]
created: 2025-11-02
source: "[[aois-deep-research-claude]]"
---
# Dense only vector search is the recall baseline

Early take: a single dense-embedding vector store is the recall baseline for the vault.
This has been superseded by hybrid search (BM25 + dense + RRF), which the
[[aois-deep-research-claude]] report shows retrieves better on exact fact lookup, where
dense-only retrieval drops the precise keywords and identifiers a personal memory needs.
