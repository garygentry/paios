# MVP definition

## Question the MVP must answer

Can dsh support a simple, secure, mobile-first distributed agent platform in
which durable sessions run on autonomous remote nodes and appear coherently in a
purpose-built UI?

## Demonstration

With two paios nodes and one UI/control host:

1. Enroll both nodes through an authenticated transport.
2. From a mobile browser, discover a Git repository advertised by node A.
3. Open a coding session. Node A creates the durable session and materializes a
   workspace-scoped coding agent.
4. Ask the agent to inspect and modify a small test fixture, run its tests, and
   present the diff. No host-wide privilege is granted.
5. Disconnect the mobile UI during the turn. Node A continues and records the
   result.
6. Open the same session on desktop. Replay catches up, then follows live state
   without duplicated commands or messages.
7. Ask the session to consult a small shared homelab knowledge collection and
   delegate one bounded read-only question to node B's local agent.
8. Display the remote result with node/session provenance and effective policy.
9. Require a mobile approval for one separately authorized publishing action,
   such as creating a local commit. The grant expires after use.
10. Restart the UI/control plane and verify both nodes and the session remain
    valid and reconstructible.

## MVP components

- A repo-owned dsh node profile and `@paios/node-*` compatibility layer
- Stable node enrollment and capability advertisement
- Authenticated node control and session event protocol
- Thin node/session directory and projection service
- Mobile-first web shell using dsh client composition where practical
- Coding workspace with conversation, status, diff, and approval surfaces
- Dynamic coding-agent creation/resumption on the repository node
- One small shared knowledge collection with provenance
- One bounded cross-node delegation
- Structured observability and integration tests

## Explicit non-goals

- Arbitrary Internet exposure or multi-user SaaS
- Kubernetes or a generalized cluster scheduler
- Transparent migration of a live session between nodes
- Replication of full session logs across nodes
- Universal ingestion or a generalized vector-memory platform
- Automatic infrastructure administration
- Rich IDE parity, native mobile applications, or offline model execution
- General event bus, consensus protocol, or agent swarm framework
- Support for every dsh capability before the vertical slice works

## Success gate

The MVP is successful when the demonstration passes reproducibly, its security
properties are observable, and adding a third node or a second UI workspace
requires implementing contracts rather than redesigning topology.
