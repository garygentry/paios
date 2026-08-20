# Documentation map

This directory is the canonical product and implementation specification for
paios. Experimental findings remain valuable evidence, but they do not define
the product architecture.

## Product intent

| Document | Purpose |
|---|---|
| [`vision.md`](./vision.md) | Product vision, system boundaries, and principles |
| [`requirements.md`](./requirements.md) | Functional and non-functional requirements |
| [`mvp.md`](./mvp.md) | The first end-to-end proof and explicit non-goals |

## Architecture

| Document | Purpose |
|---|---|
| [`architecture/overview.md`](./architecture/overview.md) | System topology and component boundaries |
| [`architecture/session-model.md`](./architecture/session-model.md) | Nodes, sessions, residents, workload agents, and coordinators |
| [`architecture/mobile-ui.md`](./architecture/mobile-ui.md) | Mobile-first UI, reconnection, and device handoff |
| [`architecture/knowledge.md`](./architecture/knowledge.md) | Local context plus shared homelab knowledge |
| [`security.md`](./security.md) | Trust model, capability policy, and transport requirements |

## Delivery

| Document | Purpose |
|---|---|
| [`../ROADMAP.md`](../ROADMAP.md) | Milestones, dependencies, and exit gates |
| [`execution.md`](./execution.md) | Multi-session agent execution protocol |
| [`decisions/README.md`](./decisions/README.md) | Architecture decision record index |
| [`cleanup.md`](./cleanup.md) | Safe transition from the experimental POC |

## Evidence

The current POC established that dsh provides usable public seams for durable
sessions, wakeups, tools, triggers, budget policy, UI extension, subagents,
workflows, storage, and sandboxing. The evidence is indexed in
[`../reference/experiments/dsh-rc6-poc/`](../reference/experiments/dsh-rc6-poc/).
It should be consulted when an implementation task touches one of those seams,
but its POC-specific profiles and packages are not presumed to be the product
design.
