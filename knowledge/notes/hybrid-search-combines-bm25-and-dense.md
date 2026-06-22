---
type: concept
tags: [concept, status/stable, theme/memory, theme/recall]
created: 2026-05-20
source: "[[aois-deep-research-claude]]"
up: "[[Memory]]"
---
# Hybrid search combines BM25 and dense

For a personal vault the workhorse recall strategy is hybrid search: BM25 keyword
ranking fused with dense vector similarity via Reciprocal Rank Fusion (roughly 0.8
dense / 0.2 sparse per the [[aois-deep-research-claude]] report), optionally followed
by a cross-encoder rerank. This supersedes dense-only retrieval because keyword recall
catches the exact terms and identifiers that embeddings blur, while the dense leg keeps
paraphrase and synonym matches that pure BM25 would miss.
