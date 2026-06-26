---
type: concept
tags: [concept, status/stable, theme/routing]
created: 2026-06-08
source: "[[aois-deep-research-gpt]]"
up: "[[Routing]]"
---
# Model Routing policy

Routing decides which model serves each task: a small local model handles routine work and
escalates to a frontier API only on an explicit, audited trigger (complexity, multi-file
reasoning). The default route and its escalation rule are policy, logged per decision.
