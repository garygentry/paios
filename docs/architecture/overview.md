# Foundational architecture

## The smallest scalable shape

```text
  Mobile browser                 Desktop browser
        │                              │
        └────────── secure web ────────┘
                         │
              ┌──────────▼──────────┐
              │ UI + control plane │
              │                    │
              │ app shell/plugins  │
              │ node registry      │
              │ session directory  │
              │ event projections  │
              │ task routing       │
              └──────────┬─────────┘
                         │ paios node protocol
          ┌──────────────┼──────────────┐
          │              │              │
  ┌───────▼───────┐ ┌────▼──────────┐ ┌─▼─────────────┐
  │ dsh node A    │ │ dsh node B    │ │ knowledge node│
  │ repositories  │ │ services      │ │ shared index  │
  │ local context │ │ local context │ │ provenance    │
  │ sessions      │ │ sessions      │ │ sessions      │
  │ agents/tools  │ │ agents/tools  │ │ agents/tools  │
  └───────────────┘ └───────────────┘ └───────────────┘
```

The diagram shows logical roles. The MVP may run the UI, registry, and shared
knowledge service on one machine, but their contracts must not assume they are
one process forever.

## Component boundaries

### Paios node

One long-lived dsh deployment per participating host, composed with
`@paios/node` plugins. It is the authority for:

- Node identity, advertised capabilities, and health
- Local workspace discovery and policy
- Durable sessions whose workspace belongs to that node
- Always-on resident lifecycle
- Dynamic workload-agent creation and resumption
- Local triggers, approvals, budgets, and audit records
- Node-side implementation of the authenticated paios protocol

The first implementation should be a dsh profile and plugins, not a separate
daemon beside dsh. A sidecar is justified only if a proven lifecycle or
privilege separation requirement cannot be met through dsh composition.

### UI and control plane

The control plane is an optional coordinator and projection layer. It owns:

- Node enrollment, discovery, and connection health
- A directory mapping sessions to their authoritative nodes
- Aggregated, rebuildable activity and capability projections
- UI authentication and device sessions
- Cross-node task routing and coordination records
- Mobile notification routing

It does not own node workspaces, node credentials, or canonical session logs.
If it is offline, nodes continue local work. After reconnection, projections are
reconciled from node-owned revisions and events.

### Purpose-built UI applications

UI applications are compositions over shared platform services:

- Common: identity, node chooser, session navigation, conversation stream,
  approvals, notifications, reconnect status, and device handoff
- Coding: repository selector, file context, diffs, terminals, tests, and git
- Knowledge: source browser, retrieval, citations, notes, and ingestion status
- Operations: services, incidents, jobs, health, and guarded actions

Use dsh client modules and UI slots where they fit. Paios owns a multi-node
connection/session abstraction rather than coupling every UI package directly
to a particular dsh host transport.

### Shared knowledge plane

The shared layer contains network inventory, relationships, selected indexed
content, summaries, and provenance. Detailed or sensitive host data remains
local by default. See [`knowledge.md`](./knowledge.md).

## Protocol separation

Do not collapse these concerns into one undifferentiated agent protocol:

1. **Node control:** enrollment, capabilities, health, session discovery, and
   policy metadata.
2. **Session transport:** prompt/steer/interrupt, durable event replay, live
   streaming, and approval interaction.
3. **Agent delegation:** one agent asking another agent to perform bounded work.
4. **Knowledge access:** search, retrieval, provenance, and source refresh.

ACP or dsh subagent providers may satisfy agent delegation. They are not assumed
to satisfy node control or UI session federation until an explicit spike proves
the contract.

## Source-of-truth rules

| Data | Authority | Central copy |
|---|---|---|
| Session event log | Owning node | Replayable projection/cache |
| Repository and host files | Owning node | Metadata or selected indexed content |
| Node credentials | Owning node | Never |
| Node capability policy | Owning node, constrained by enrollment policy | Effective summary |
| Node/session directory | Control plane | Authoritative for routing only |
| Shared knowledge records | Knowledge service | Authoritative with source provenance |
| Cross-node task record | Coordinator | Node-local execution references |

## Dsh boundary

Dsh should own agent-loop mechanics, inboxes, session event logs, local
persistence, model adapters, tools, local sandbox integration, and client plugin
loading. Paios should own federation contracts, node identity, capability
policy, session location, shared knowledge contracts, application workspaces,
and cross-node coordination semantics.

No paios package imports or patches dsh internals. Compatibility adapters are
small, explicit, and verified at each pinned dsh upgrade.
