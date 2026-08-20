# Node, session, and agent model

## Node

A node is one enrolled dsh deployment with a stable cryptographic identity. It
advertises capabilities and workspaces, accepts authenticated session traffic,
and remains operational without the control plane.

Node identity is not hostname identity. Hostnames and addresses may change;
enrollment binds a stable node ID to credentials and policy.

The node generates and retains its private key. The enrollment authority signs
its short-lived certificate but does not receive that key. Gateway traffic is
accepted only after mTLS, caller-context, grant, replay, and local-policy checks.

## Workspace

A workspace is a node-owned execution/context boundary, such as:

- A Git repository or worktree
- A knowledge collection
- A research project directory
- A service or infrastructure scope

It declares a type, node-local locator, capability profile, and human-facing
metadata. Raw node paths need not be revealed to every client.

## Session

A session is the durable unit of user work. It is owned by exactly one node in
the MVP, even when it coordinates with other nodes.

Required identity:

- Globally unique session ID
- Owning node ID
- Optional workspace ID
- Session kind, such as `coding`, `knowledge`, `operations`, or `general`
- Agent preset/capability profile
- Creation and last-activity revisions
- Lifecycle state independent of whether an agent is currently materialized

A session may be opened from several devices, but there is one authoritative
event order on its owning node. UI state such as selected panel is per device;
conversation and work state are session state.

The authoritative node assigns the event sequence used for replay and live
tail. A gateway relays that sequence without becoming an ordering authority.

## Agent roles

### Node resident

One optional always-on agent per node. It maintains bounded local awareness,
responds to local events, and exposes host context to authorized coordinators.
Its default authority is low and its activity is budgeted.

### Workload agent

A dynamic agent materialized for a session. A coding session creates or resumes
its agent on the repository's node. The agent may disappear when idle while the
session remains durable and resumable.

### Coordinator

A workload or resident agent with network-wide discovery and delegation tools.
It uses shared knowledge for orientation and asks destination nodes for fresh
or privileged work. It cannot grant itself authority on another node.

Agents have no standing network credential in the MVP. Their actions are
attributed to the executing node/session and the initiating user/device or
bounded delegation chain.

## Lifecycle

```text
session created
    │
    ▼
agent materialized ──► active turn(s) ──► idle
    ▲                                      │
    │                                      ▼
    └──────── resume/rehydrate ◄──── agent disposed

session remains durable until archived
```

The control plane may cache this lifecycle but does not drive it. Session
resumption must work through the node directly.

## Cross-node work

The MVP keeps one parent session and records each remote delegation as a bounded
task reference:

- Destination node and session/agent identity
- Requested capability and resource scope
- Authority granted by the destination
- Status, timestamps, and cancellation state
- Result summary plus provenance links

Do not merge remote session logs into the parent log. The parent records the
request and returned result; the destination retains its detailed execution
history.

## Concurrency rules

- One node owns the serial event order of a session.
- Multiple clients may observe; conflicting control commands use revision or
  idempotency keys.
- One admitted model turn runs at a time per session unless dsh explicitly
  guarantees a different safe contract.
- Parallelism occurs through child/remote tasks, not concurrent mutation of one
  session or worktree.
- Coding sessions use separate worktrees when tasks may modify the same repo in
  parallel.
