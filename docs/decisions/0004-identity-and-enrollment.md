# ADR-0004 — Federated identity and node-local grants

- **Status:** accepted
- **Date:** 2026-08-19

## Context

Paios needs stable identity for one human using multiple browsers, autonomous
nodes, the gateway/control plane, knowledge services, and delegated agents.
Private-network membership is useful reachability control but is not sufficient
authentication or authorization. A compromised gateway or peer must not gain
unrestricted node execution, and nodes must continue admitted work during
control-plane loss.

The MVP is a single-user homelab, but identities must not collapse user,
device, service, and node into one shared bearer secret. Browser platforms also
make long-lived client certificates a poor primary mobile credential.

## Decision

Paios separates identity, transport authentication, and authorization.

### Principals and identifiers

- **User:** an immutable paios user ID mapped to the stable `sub` from one
  configured OpenID Connect issuer. Email and display name are attributes, not
  identity keys.
- **Device:** a random paios device ID registered to a user and one browser/app
  installation. It identifies sessions and revocation scope; it is not proof by
  itself.
- **Node:** a random paios node ID bound to a node-generated asymmetric key and
  certificate. Reinstall/re-enrollment creates a new identity unless an
  explicit recovery ceremony proves continuity.
- **Service:** a random service ID and separate key/certificate for the gateway,
  control-plane workers, and knowledge services. Services do not share node
  credentials.
- **Agent:** no independent standing credential in the MVP. An agent action
  carries the executing node/session identity plus the initiating user/device
  or a bounded delegation chain. Agent process identity is runtime/audit data,
  not a principal that can silently accumulate authority.

All IDs are opaque and location-independent. Hostnames, tailnet addresses,
repository paths, and dsh session IDs are attributes or mappings.

### Browser authentication

The gateway uses OpenID Connect Authorization Code flow with PKCE. It maintains
an encrypted, `Secure`, `HttpOnly`, `SameSite` browser session and binds it to a
registered device record. Mobile and desktop are separate devices for audit and
revocation even when they represent the same user. Sensitive approvals require
recent authentication; WebAuthn/passkeys are the preferred step-up mechanism
when the selected issuer supports them.

No long-lived node credential or OIDC refresh token is exposed to browser
JavaScript. CSRF defenses and origin checks are required independently of the
private network.

### Service and node transport

Gateway-to-node and service-to-service connections use TLS 1.3 with mutual
certificate authentication. A small paios enrollment authority signs separate
node and service certificate profiles. Private keys are generated and retained
by their owning process/host; the authority and control plane store public
certificates, status, and metadata only.

Tailscale or an equivalent private network restricts reachability and supplies
useful network identity evidence, but paios mTLS identities remain the
application trust boundary. Tailnet identity may assist enrollment policy; it
does not replace a paios principal or grant.

### Caller context and authorization

After browser authentication, the gateway sends a short-lived,
audience-bound, signed caller assertion containing user ID, device ID, gateway
service ID, authentication time, request ID, and expiry. It also relays the
opaque reference or token for a grant issued by the destination node.

The destination node validates mTLS, assertion signature/audience/freshness,
request replay state, grant authenticity, delegation chain, and current local
policy. Node-issued grants bind principal, node, workspace/session, operations,
resource selectors, expiry, usage limits, and required approval level. The
gateway can request or relay authority but cannot alter a signed node grant or
exceed the node's policy ceiling. High-impact operations require a fresh,
operation-bound approval and are never authorized by network membership alone.

Nodes cache the public trust roots, current local grants, and bounded revocation
state needed to finish already-admitted work while the control plane is
offline. Offline mode does not permit enrollment, new broad grants, or use of
expired credentials.

### Enrollment

1. An administrator starts enrollment locally on the new node. The node
   generates its key and displays a short-lived, single-use pairing code plus
   its public-key fingerprint.
2. An authenticated, recently verified user enters the code in the control
   plane and confirms the node fingerprint and expected host metadata over a
   separate trusted view.
3. The enrollment authority accepts the CSR, assigns the node ID, and issues a
   short-lived node certificate with only the node profile.
4. The node pins the paios trust roots and gateway/service identities. The
   registry records the public certificate, owner, endpoints, versions, and
   enrollment audit record.
5. The node starts with no workspace grants. Workspace publication and user
   capabilities are explicit local policy actions after enrollment.

Pairing codes never become durable credentials. Replaying or timing out a code
fails closed.

### Rotation, expiration, and revocation

- Node and service certificates are short-lived and rotate automatically using
  proof of possession over the existing valid identity. Overlap is bounded.
- Signing keys and trust roots use an explicit staged rollover with old/new
  trust overlap and an audited completion point.
- Browser sessions and device records can be revoked independently. Lost-device
  recovery revokes the device and all of its browser sessions and outstanding
  grants without rotating node credentials.
- Node/service revocation is distributed as signed status with monotonically
  increasing epoch. Nodes reject a lower epoch and fail closed for new remote
  commands when required status is too stale; already-running local work follows
  its admitted grant and local cancellation policy.
- Emergency re-enrollment uses local console access and creates a new key.
  Recovery never exports another node's private key.

Exact certificate lifetimes, revocation freshness windows, OIDC issuer, and
WebAuthn deployment are configuration choices to measure in M2; they do not
change these identity boundaries.

## Consequences

- The enrollment authority is security-critical but is not an execution
  service or a holder of node private keys.
- Gateway compromise can disrupt access and forge its own service traffic, but
  destination policy, node-issued grants, expiry, and operation-bound approval
  limit it from becoming unrestricted authority.
- Control-plane outage eventually prevents credential renewal and new grants;
  it does not stop admitted local work.
- Device handoff shares a node session through user authorization, not by
  copying browser or node credentials between devices.
- Audit records can attribute user, device, gateway, node, session, grant,
  request, and delegation chain without treating an agent display name as
  authority.

## Alternatives

- **Tailnet identity only:** rejected because network membership is too broad,
  browser/device semantics are weak, and node-local grants are still required.
- **Shared API keys:** rejected because they collapse principals and make
  rotation, attribution, least privilege, and lost-device recovery unsafe.
- **Browser mTLS to every node:** rejected for the MVP because mobile browser
  certificate lifecycle and direct multi-node reachability complicate the
  primary UI path.
- **Gateway authorization as final authority:** rejected because compromise
  would bypass node policy and violate local authority.
- **Independent standing agent identities:** deferred until a measured workload
  cannot be represented by user/session/delegation authority.

## Validation

M2 must test pairing replay, wrong fingerprint, certificate rotation, stale
revocation state, lost-device recovery, expired assertion/grant/approval,
gateway overreach, peer-node impersonation, and operation-bound approvals. The
node must explain every denial in audit-safe terms without leaking credentials.
