# Plan M0.7 — Transport and identity baselines

## Objective

Resolve the two architecture decisions required before implementing the paios
node kernel:

1. Accept, revise, or reject the thin gateway-relay topology proposed in
   [`ADR-0003`](../docs/decisions/0003-ui-node-transport.md).
2. Create and decide ADR-0004 for user, device, node, service, and agent identity
   plus enrollment, rotation, and revocation.

Then hand off to M1.1 with an explicit set of dsh seams and protocol boundaries
to investigate.

## Non-goals

- Do not implement the node, gateway, UI, or authentication service.
- Do not choose a generalized service mesh, orchestrator, or deployment platform.
- Do not expose stock dsh web endpoints beyond loopback.
- Do not design every future multi-user or Internet-access scenario.

## Workstream A — UI/node transport

Ground the decision in current dsh source and official documentation:

- Client module boot graph and UI slot composition
- Browser Connection, API Gateway, API Proxy, and event-stream ownership
- Agent/session cold-resume and identity lookup behavior
- ACP and subagent transports, explicitly distinguishing delegation from fleet
  control and session federation

Define the minimum paios node protocol surfaces:

- Enrollment/capability/health control
- Session create/list/open/archive
- Durable replay plus live tail
- Prompt/steer/interrupt/approve with idempotency
- Cross-node delegation references

Compare three topologies: direct browser-to-node, central relay/BFF, and remote
agent projection into a central dsh core. Evaluate node autonomy, mobile
reconnection, authentication, latency, backpressure, source-of-truth clarity,
and reuse of dsh client plugins.

Update ADR-0003 with the decision, consequences, and validation still required
in M2/M4.

## Workstream B — Identity and enrollment

Create `docs/decisions/0004-identity-and-enrollment.md` covering:

- Stable IDs and credentials for users, devices, nodes, and services
- Whether agents act only through a user/session/delegation identity rather than
  receiving independent standing credentials
- Enrollment ceremony for a new homelab node
- Mutual authentication and encrypted transport
- User authentication for mobile and desktop web sessions
- Credential rotation, expiration, revocation, and lost-device recovery
- Authorization claims required at the destination node
- Relationship to Tailscale or another private network as defense in depth

Prefer standards and small replaceable adapters. Separate identity from network
location and from authorization policy.

## Deliverables

- ADR-0003 moved from `proposed` to `accepted` or explicitly revised
- ADR-0004 created with a clear decision and deferred alternatives
- `docs/architecture/overview.md`, `docs/security.md`, and requirements updated
  where the decisions add precision
- A bounded M1.1 plan naming the dsh services/events that need compatibility
  contracts; no implementation yet
- `ROADMAP.md` and `HANDOFF.md` updated

## Acceptance

- A mobile client's request path and reconnect path can be described end to end.
- A node can authenticate the caller and delegation chain without trusting the
  gateway as unrestricted authority.
- UI/control-plane failure preserves node autonomy and session correctness.
- No canonical session log or node credential moves to the control plane.
- The next session can begin M1.1 without reopening transport topology.

## Outcome

Completed 2026-08-19.

- [`ADR-0003`](../docs/decisions/0003-ui-node-transport.md) accepts a thin
  gateway/BFF as the MVP browser path over a paios-owned node protocol.
- [`ADR-0004`](../docs/decisions/0004-identity-and-enrollment.md) accepts OIDC
  user/device sessions, mTLS node/service identities, and destination-node
  grants.
- [`Finding M0.7`](../reference/findings/M0.7-dsh-transport-surfaces.md) records
  the version-qualified dsh evidence and separates transport from delegation.
- [`Plan M1.1`](./m1.1-dsh-seam-contract-inventory.md) is the next executable
  task.
