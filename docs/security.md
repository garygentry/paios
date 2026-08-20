# Trust and security model

## Trust stance

Paios defines an application trust contract, then the homelab network is built
to satisfy it. Private network reachability is defense in depth, not identity or
authorization.

Every node is an independent authority boundary. A compromised coordinator or
peer node must not automatically gain unrestricted execution on other nodes.

## Required controls

### Identity and transport

- Stable identity for users and devices; stable cryptographic identity for
  nodes and services
- OIDC Authorization Code with PKCE for browser login, with secure server-side
  browser sessions and separately revocable device records
- TLS 1.3 with mutual certificate authentication for gateway-to-node and
  service-to-service transport
- Explicit enrollment, rotation, revocation, and expiration
- Replay protection and idempotency for commands
- No direct exposure of unauthenticated stock dsh HTTP endpoints

Node and service keys are generated and retained by their owner. A small
enrollment authority signs distinct short-lived certificate profiles. Tailscale
or an equivalent private network limits reachability but does not replace paios
identity, grants, or application authentication. See
[`ADR-0004`](./decisions/0004-identity-and-enrollment.md).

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

The gateway presents a short-lived, audience-bound caller assertion containing
user, device, gateway, request, authentication-time, and expiry claims, plus a
destination-node-issued grant reference/token. The node validates mTLS,
assertion freshness, request replay state, the immutable node grant, delegation
chain, and current local policy. Consequential approvals are bound to the exact
operation and require recent user authentication.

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
- Browser JavaScript receives neither node credentials nor OIDC refresh tokens.
- Lost-device recovery revokes that device's sessions and grants independently
  of node/service credentials.

### Enrollment and revocation

Node enrollment begins locally: the node generates its key and a short-lived
single-use pairing code, and the user verifies its public-key fingerprint while
recently authenticated. The authority signs a CSR only after that ceremony;
workspace grants are separate and empty by default.

Certificate renewal proves possession of the existing valid key. Revocation
status is signed and monotonic so rollback is detectable. A node may finish
already-admitted local work during control-plane loss, but stale revocation
state, expired credentials, or offline control services cannot authorize new
broad remote work.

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
- A pairing code is replayed or its fingerprint is substituted.
- A lost device attempts to reuse a browser session or grant.
- A peer node or gateway presents the wrong certificate profile or audience.
