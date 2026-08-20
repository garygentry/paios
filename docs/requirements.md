# Product requirements

Requirements are stable targets. Milestones in [`../ROADMAP.md`](../ROADMAP.md)
select the subset implemented next.

## Functional requirements

### Node runtime

- **FR-N01:** Each host can run an autonomous paios node as a dsh composition.
- **FR-N02:** A node has stable identity, enrollment state, capabilities, and
  health metadata.
- **FR-N03:** Node sessions and local work continue without a connected UI or
  control plane.
- **FR-N04:** A node can create, dispose, resume, and list workload agents by
  durable session identity.
- **FR-N05:** A node may run one bounded always-on resident independently of
  dynamic workload agents.

### Sessions and federation

- **FR-S01:** A session has one authoritative node and durable ordered history.
- **FR-S02:** Clients can create, list, open, prompt, steer, interrupt, and
  resume authorized sessions.
- **FR-S03:** Clients can replay from a known revision and then follow live
  events without gaps or duplicates.
- **FR-S04:** The control plane maps sessions to nodes without copying canonical
  session logs.
- **FR-S05:** A session can delegate bounded work to another node and retain
  result provenance.
- **FR-S06:** Browser session traffic uses the gateway-relayed paios node
  protocol; stock dsh HTTP endpoints remain loopback-only.
- **FR-S07:** Replay/live-tail events retain the authoritative node's monotonic
  sequence through relay and reconnect.
- **FR-S08:** Consequential session commands carry stable request identity and
  are idempotent or return an explicit conflict.

### User interfaces

- **FR-U01:** The app shell supports composable purpose-built workspaces.
- **FR-U02:** Coding sessions can select a remote node and repository workspace.
- **FR-U03:** Mobile supports all core session controls, approvals, and status.
- **FR-U04:** Multiple devices can attach to one active session.
- **FR-U05:** A user can begin on one device and continue on another without
  transferring or restarting the session.
- **FR-U06:** UI connection, node reachability, pending commands, and effective
  authority are visible.
- **FR-U07:** Notifications deep-link to the correct session and revision.

### Coding vertical slice

- **FR-C01:** A node discovers explicitly configured Git repositories.
- **FR-C02:** Opening a coding session materializes a task agent on the repo's
  node with workspace-scoped tools.
- **FR-C03:** The agent can inspect, edit, test, and present a diff without
  receiving host-wide authority.
- **FR-C04:** Parallel modifying tasks use separate worktrees.
- **FR-C05:** Commit, push, PR, and service-affecting actions are separately
  authorized.

### Knowledge and coordination

- **FR-K01:** Nodes can publish selected entities and documents with provenance
  and revision metadata.
- **FR-K02:** A shared service supports network-wide discovery and search.
- **FR-K03:** The coordinator can delegate to a local agent for fresh or private
  detail.
- **FR-K04:** Revocation and deletion invalidate shared material predictably.

### Security and governance

- **FR-G01:** Node and user traffic is authenticated and encrypted.
- **FR-G02:** Destination nodes enforce least-privilege capability grants.
- **FR-G03:** Elevation is scoped, expiring, revocable, and audited.
- **FR-G04:** Filesystem, execution, network, credentials, external effects, and
  budgets are independently governable.
- **FR-G05:** Cross-node actions cannot exceed destination-node policy.
- **FR-G06:** Users authenticate through OIDC Authorization Code with PKCE, and
  each browser/app installation has an independently revocable device record.
- **FR-G07:** Nodes and services use separate locally held keys and mutually
  authenticated short-lived certificates.
- **FR-G08:** Node enrollment requires a local key, single-use pairing proof,
  authenticated confirmation, and fingerprint verification.
- **FR-G09:** Destination nodes validate short-lived caller context and a
  node-issued grant; gateways cannot widen grants.
- **FR-G10:** Certificates, browser sessions, devices, grants, and approvals can
  expire, rotate, or be revoked at their own scopes.
- **FR-G11:** Agents act through user/session/delegation identity and receive no
  independent standing credential in the MVP.

## Non-functional requirements

- **NFR-01 — Node independence:** UI/control-plane loss does not stop admitted
  local work or corrupt sessions.
- **NFR-02 — Mobile first:** MVP acceptance runs at common narrow phone widths;
  core interaction never requires a desktop-only control.
- **NFR-03 — Recoverability:** Process and network interruption recover through
  durable replay with explicit interrupted states.
- **NFR-04 — Horizontal node scale:** Adding a node does not require rebuilding
  each purpose-built UI.
- **NFR-05 — Bounded coupling:** Paios code depends on documented dsh services,
  events, and plugin contracts through explicit adapters.
- **NFR-06 — Observability:** Node, session, task, policy, and connection states
  are diagnosable without reading raw process logs.
- **NFR-07 — Backpressure:** Delegation, wakeups, event replay, and notifications
  have bounded queues, rates, and payload sizes.
- **NFR-08 — Data locality:** Node-owned content is not centralized without an
  explicit publication policy.
- **NFR-09 — Accessibility:** Keyboard, touch, contrast, focus, and screen-reader
  basics are part of UI acceptance.
- **NFR-10 — Upgradeability:** Each dsh pin change runs contract and vertical
  integration tests before adoption.
- **NFR-11 — Relay boundedness:** Per-node and per-client relay queues have
  explicit byte/event bounds; a slow client receives a resumable disconnect,
  not unbounded buffering.
- **NFR-12 — Identity locality:** Private node/service keys and OIDC refresh
  tokens never enter browser JavaScript or unrelated control-plane storage.
