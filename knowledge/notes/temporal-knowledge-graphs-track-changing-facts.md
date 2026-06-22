---
type: concept
tags: [concept, status/stable, theme/memory]
created: 2026-05-28
source: "[[aois-deep-research-gpt]]"
up: "[[Memory]]"
---
# Temporal knowledge graphs track changing facts

A temporal knowledge graph stores facts with validity windows (true-from → superseded),
so recall can reason about how a preference or decision changed over time instead of
silently overwriting it. Per the [[aois-deep-research-gpt]] report, Zep/Graphiti is the
reference design for this validity-windowed memory layer.
