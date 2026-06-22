---
type: concept
tags: [concept, status/stable, theme/memory]
created: 2026-05-29
source: "[[aois-deep-research-gemini]]"
---
# Memory decay models prune low value recall

Decay models (the Ebbinghaus forgetting curve, MemoryBank, FSFM) drop retrieval
probability as time since last reinforcement grows, pruning low-value captures so the
working tier does not grow without bound. The [[aois-deep-research-gemini]] report cites
these as the basis for the seed-decay demotion in this vault.
