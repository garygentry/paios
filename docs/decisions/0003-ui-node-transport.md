# ADR-0003 — Gateway-relayed UI-to-node transport

- **Status:** accepted
- **Date:** 2026-08-19

## Context

Purpose-built mobile and desktop UIs must operate sessions on multiple
autonomous nodes. The application needs one browser authentication boundary,
node discovery, reconnectable streams, bounded backpressure, and device
handoff. Nodes must remain independently useful and authoritative for their
sessions when the UI or control plane is unavailable.

Dsh rc.6 supplies useful single-host pieces, but not this fleet boundary:

- Its browser `Connection` owns one current host generation. Unary calls use
  HTTP POST and two downlink-only WebSockets carry mux and host frames. Loss of
  either socket rebuilds the whole generation.
- API Gateway contributes generated, validated unary methods over Connection.
  API Proxy owns the existing application BFF and session stream behavior.
  Forwarded Gateway events are live-only, verbatim, and have no replay.
- Session persistence can inspect a cold log and read a suffix from an event
  sequence. These are host-local seams from which a paios replay contract can
  be built; the stock browser carrier is not itself that contract.
- Client modules and UI slots are composable inside one host boot graph. They
  do not discover or reconcile multiple hosts.
- ACP and `ctx.subagents` are delegation seams. ACP is currently a one-shot,
  fresh-process child transport with private remote session identity; neither
  provides fleet control or federated UI session transport.

The supporting version-qualified evidence is in
[`reference/findings/M0.7-dsh-transport-surfaces.md`](../../reference/findings/M0.7-dsh-transport-surfaces.md).

## Decision

The MVP browser uses a **thin central gateway/BFF as its sole node-transport
path**. The gateway serves the application, authenticates browser sessions,
provides discovery and routing, and relays the versioned paios node protocol.
Each node exposes that authenticated protocol to the gateway over the private
network. Stock dsh web and `/api` endpoints remain loopback-only.

The gateway is a protocol peer and relay, not an execution host or session
authority:

- A session identifier resolves to exactly one authoritative node.
- Commands terminate authorization at the destination node. The gateway
  carries caller, device, grant, delegation, request, and trace identity but
  cannot widen a node-issued grant.
- The gateway may keep bounded connection state and rebuildable projections.
  It stores neither canonical session logs nor node credentials.
- Browser reconnect starts from its last applied node event sequence. The
  gateway fetches the durable gap from the node, establishes a live tail, and
  reconciles the overlap by sequence before reporting current state.
- Commands use client-generated request IDs and node-side idempotency records.
  A gateway retry cannot silently repeat a consequential action.
- Per-node and per-client queues have explicit byte/event bounds. Slow clients
  are disconnected with a resumable sequence rather than receiving unbounded
  buffered history.

The logical request path is:

```text
browser --authenticated web session--> gateway
        --mTLS + caller/grant context--> authoritative node
        --local adapter--> dsh public service/event/persistence seams
```

The reconnect path is:

```text
browser supplies (sessionId, afterSeq)
  -> gateway resolves authoritative node
  -> node authorizes the caller and grant
  -> node returns durable events after afterSeq
  -> gateway opens live tail and removes sequence overlap
  -> browser applies ordered events and advances afterSeq
```

The node protocol separates four surfaces:

1. **Node control:** identity, enrollment state, health, protocol versions,
   capabilities, and workspace summaries.
2. **Session control:** create, list, open, archive, and current metadata.
3. **Session data:** bounded durable replay and live tail with node-assigned
   monotonically increasing event sequence.
4. **Session commands:** prompt, steer, interrupt, and approve with stable
   request IDs, expected state where needed, caller/grant context, and explicit
   outcomes. Cross-node delegation records references through this boundary;
   it does not merge logs.

Direct browser-to-node connections are not part of the MVP. A future direct
administrative client may use the same authenticated node protocol, but adding
that path requires its own acceptance evidence and may not expose stock dsh
HTTP endpoints.

## Consequences

- Mobile clients maintain one authenticated origin and one reconnect model.
- The relay adds one network hop and must enforce backpressure, cancellation,
  and stale-state semantics.
- Gateway loss removes discovery and remote UI access but does not stop
  admitted node work or corrupt sessions. Recovery rebuilds projections and
  streams from node-owned data.
- Dsh client modules and UI components may be reused above a paios-owned
  multi-node connection/session abstraction; they are not coupled directly to
  each node's stock Connection.
- Paios must define and test its own protocol schemas and compatibility adapter
  rather than presenting dsh's unstable internal wire as a product contract.
- Node availability from a browser depends on gateway availability in the MVP.
  This is a UI access tradeoff, not a node execution dependency.

## Alternatives

### Direct browser-to-node

Rejected for the MVP. It reduces relay latency but distributes node discovery,
certification, CORS/origin handling, compatibility, connection fan-out, and
mobile reconnect policy into every browser. Browser-held node credentials also
make lost-device recovery harder.

### Project remote agents into one central dsh core

Rejected. Dsh's Agent/API Remote lookup may cold-resume a session, and ACP or a
subagent provider can delegate work, but those seams do not preserve remote
node authority, full session event transport, or control-plane independence.

### Hybrid direct and relay

Deferred. Supporting two paths before one versioned protocol is proven doubles
authentication and reconnect behavior without an MVP requirement.

## Validation

M1.1 must verify the exact dsh service/event contracts beneath the node
adapter. M2 must demonstrate authenticated replay/live-tail ordering,
idempotent commands, bounded queues, and destination authorization. M4 must
demonstrate phone suspension, network switching, device handoff, gateway
restart, and acceptable streaming latency. Failure of those tests may revise
the carrier, but not the node-authority and product-protocol boundaries.
