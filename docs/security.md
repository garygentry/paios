# Trust and security model

## Trust stance

Paios defines an application trust contract, then the homelab network is built
to satisfy it. Private network reachability is defense in depth, not identity or
authorization.

Every node is an independent authority boundary. A compromised coordinator or
peer node must not automatically gain unrestricted execution on other nodes.

## Required controls

### Identity and transport

- Stable cryptographic identity for users, devices, nodes, and services
- Mutually authenticated, encrypted node-to-node transport
- Explicit enrollment, rotation, revocation, and expiration
- Replay protection and idempotency for commands
- No direct exposure of unauthenticated stock dsh HTTP endpoints

The concrete transport—mTLS, a tailnet identity bridge, or another mechanism—is
an architecture decision to validate, not an implicit LAN assumption.

### Capability authorization

Authority is evaluated by the destination node and scoped across:

- Principal: user, device, coordinator, or agent
- Node and workspace
- Operation or tool class
- Resource selectors
- Session and delegation chain
- Time and usage budget
- Required approval level

The coordinator routes requested authority but cannot manufacture a grant the
destination node has not issued.

### Privilege tiers

| Tier | Examples | Default posture |
|---|---|---|
| Observe | Read, search, index, analyze | Allowed within an assigned scope |
| Workspace | Edit files, run tests, create worktree changes | Session-scoped grant |
| Publish | Commit, push, open PR, send notification | Explicit workflow grant or approval |
| Operate | Restart a named service, modify bounded config | Narrow, expiring approval |
| Administer | Host or multi-node infrastructure changes | Human-approved, exceptional |

Avoid a global unrestricted mode. Elevation grants one narrowly described
capability, expires automatically, and is revocable.

### Separate policy dimensions

Dsh's local sandbox is one enforcement layer, not the whole policy system.
Paios separately governs:

- Filesystem reads and writes
- Process execution and host visibility
- Network egress and destination access
- Credential resolution
- External side effects
- Model, token, tool, and wake budgets
- Cross-node delegation depth and fan-out

### Credentials

- Credentials remain on the node that uses them.
- Agents receive operation-specific references, not raw long-lived values.
- Shared knowledge, session projections, logs, and notifications are redacted.
- Rotation takes effect without rebuilding the UI or copying credentials to the
  control plane.

### Audit

Durable audit records cover enrollment, grants, approval decisions, elevated
tool calls, cross-node delegation, cancellation, and policy refusal. Records
link to session events without duplicating sensitive payloads.

## Threats the MVP must test

- A malicious prompt or webhook attempts to acquire broader authority.
- A coordinator requests an operation outside its destination grant.
- A disconnected mobile client repeats a consequential command.
- One node presents stale or forged capability metadata.
- Sensitive tool output leaks into shared projections or notifications.
- An expired approval is replayed.
- The control plane is unavailable or compromised.
