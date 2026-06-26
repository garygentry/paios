---
type: concept
tags: [concept, status/stable, theme/memory, theme/security]
created: 2026-06-09
source: "[[aois-deep-research-claude]]"
up: "[[Memory]]"
---
# On-host embeddings keep recall private

Recall embeds note content on the host with a local model — no content and no query ever
crosses the network for embedding. Secret-tier notes are never embedded or indexed, so private
material stays on-disk and offline even as semantic recall is added.
