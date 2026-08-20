# Vision — a personal AI OS for the homelab

## Product statement

Paios is a distributed personal-agent platform for a homelab. Autonomous agent
nodes live alongside the machines, repositories, services, and knowledge they
operate. A family of composable, mobile-first web applications opens durable
sessions against those nodes for coding, research, knowledge, and operational
work.

The system should feel like one coherent personal AI environment without
pretending that every machine, workload, or authority boundary is the same.
Users may interact with a network-wide personal coordinator, a host resident,
or a task-specific agent. These are different roles over one session and
capability fabric.

## User experience

- From a phone or desktop, the user can discover available nodes and workspaces.
- Opening a workspace creates or resumes a durable session on the node that owns
  the relevant files and execution environment.
- The same active session can be followed, steered, approved, or interrupted
  from another device without migration or loss of state.
- Purpose-built UI workspaces reuse the same platform: a coding workspace may
  show diffs and terminals, while a knowledge workspace may show sources,
  citations, and notes.
- A network-wide coordinator can use shared context and ask local agents for
  fresh or privileged information without centralizing all host data.
- Nodes continue scheduled and event-driven work when no UI is connected.

## Architectural principles

1. **Node autonomy.** A node's runtime, sessions, triggers, and local work do not
   depend on a central UI or coordinator being online.
2. **Local authority.** Repositories, host context, credentials, execution, and
   authoritative session logs stay on the node that owns them.
3. **Sessions over processes.** Sessions are durable user-visible work; agent
   processes may be created, stopped, or rehydrated as needed.
4. **One platform, several interfaces.** Coding, knowledge, research, and
   operations are UI and capability compositions over shared contracts.
5. **Mobile first.** Mobile interaction, reconnection, approvals, notifications,
   and device handoff are designed before desktop-only affordances.
6. **Least privilege.** Authority is explicit, scoped by resource and operation,
   time-bounded where elevated, and recorded durably.
7. **Thin federation.** Central services provide discovery, routing, projections,
   and coordination; they do not become a remote shell or a second source of
   truth for node-owned data.
8. **Dsh by composition.** Use dsh's public Cordis services, events, profiles,
   presets, and client modules. Product contracts belong to `@paios/*`.
9. **Incremental proof.** Every milestone produces a working vertical slice with
   observable acceptance evidence before abstraction expands.
10. **Replaceable dependencies.** Dsh and model providers are pinned adapters
    beneath paios-owned contracts because both can evolve.

## Long-term shape

The long-term system may support many nodes, multiple UI applications, shared
knowledge services, background coordination, and specialized agents. That is a
direction, not permission to build a distributed platform prematurely. The MVP
must validate the node/session/UI boundary with two nodes and one coding flow.
