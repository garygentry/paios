# ADR-0003 — UI-to-node transport topology

- **Status:** proposed
- **Date:** 2026-08-19

## Context

Purpose-built mobile and desktop UIs must operate sessions on multiple
autonomous nodes. Dsh's current browser boot and connection are host-composed,
while paios needs one application shell, application authentication, node
discovery, reconnectable streams, and device handoff.

## Proposed decision

Clients connect to a thin central gateway for authentication, discovery, and
session transport relay. Nodes retain independently usable authenticated APIs,
and the gateway holds no canonical session data. The gateway uses the same
versioned node protocol as any direct administrative client.

This is a relay/BFF, not a remote execution host. Reconnection uses node-owned
session revisions, so gateway restart does not affect correctness.

## Alternatives

1. **Browser connects directly to every node.** Fewer relay hops, but distributes
   trust, connection management, network reachability, and protocol compatibility
   into every UI and mobile client.
2. **Federation plugin maps remote agents into one central dsh core.** Maximizes
   stock UI reuse, but risks making remote node identity and session ownership
   look local and may turn the central dsh process into a liveness dependency.
3. **Hybrid direct/relay.** Powerful later, but premature before one protocol and
   one reconnect model are proven.

## Required validation before acceptance

- Trace the minimum stock dsh client-module and Connection surfaces needed.
- Prototype replay plus live tail through a relay with bounded backpressure.
- Demonstrate mobile reconnect and control-plane restart.
- Confirm the relay cannot exercise node capabilities beyond the caller's grant.
- Measure whether streaming latency is acceptable on the homelab.
