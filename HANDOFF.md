# Handoff — M2.6 capability enforcement complete

**Last updated:** 2026-08-20

## Current state

M2.6 is complete on `codex/foundation`. The branch began this task clean at
`8f47f25` (M2.5), four commits above `origin/codex/foundation` at `6a30ae7`;
the protected history through M2.5 was preserved without rewriting or pushing.
M2.6 is committed with a `security:` prefix; resolve its hash from Git.

The new private `@paios/capability` package supplies destination-node
authorization for every session and workspace command. Its
`CapabilityAuthorizer.admission()` is wired into `@paios/session-commands`
through the existing `SessionCommandAdmission` seam, which was widened
backward-compatibly to carry the in-frame `{ assertion, grant }` authorization
envelope (`SessionCommandAdmission` gained an optional third argument;
`SessionCommandSubmitOptions` gained `authorization`). All M2.5 behavior and its
tests are unchanged.

Authorization runs at the M2.5 seam strictly before the canonical digest and
the idempotency-store lookup. Every fine-grained deny collapses to the M2.5
`forbidden` closed value on the wire, so denials leak no oracle; the reason
lives only in the durable audit record.

## Proven contract

- **Caller assertion:** strict, frozen, single-request value validated for
  signature, `audienceNodeId === nodeId === command.nodeId`,
  `gatewayServiceId === context.peerId`, `requestId === command.requestId`,
  freshness, and a ≤ 5-minute lifetime. An identical retry is honored; a
  distinct assertion for a still-seen request is `assertion-replay`.
- **Node grant:** strict, **node-self-signed** value binding grantId, node,
  principal, scope (workspace/session), operations, resource selectors, tier,
  requiredApprovalLevel, expiry, and maxUses. The gateway may relay but cannot
  forge or widen it.
- **Delegation:** a bounded (depth 4) narrowing chain; any widening of
  operations, resources, tier, or expiry is `delegation-overreach`; the leaf
  principal must match the assertion. The chain is validated, never executed
  across nodes.
- **Operation/tier map:** prompt/steer/interrupt and `approval.respond(deny)`
  are Workspace-tier, non-consequential; `approval.respond(approve)` derives its
  operation and tier from the pending approval (Workspace/Operate/Publish), with
  unknown pending treated as conservative Operate-tier consequential. No session
  command reaches Administer.
- **Approval freshness:** consequential operations require both a fresh
  operation-bound approval and step-up authentication within 5 minutes; network
  membership never suffices.
- **Revocation/offline:** revoked principal or grant deny closed. When the
  signed revocation status is stale, the node finishes already-admitted narrow
  work (admitted-grant cache, tier < Publish) but denies new or broad remote
  work with `status-stale`. The admitted-grant cache is authorization-local
  state, never the idempotency store.
- **Usage:** distinct requests per grant are bounded by maxUses; idempotent
  retries do not consume a use; tracking maps are bounded (`capacity`).
- **Audit:** every allow and deny emits a durable, frozen, bounded record with
  no signature, token, key, prompt/steer text, or approval payload.

M2.6 adds no M2.7 conformance kit, remote execution, UI, delegation execution,
scheduling, event bus, agent hierarchy, external model, credential, runtime
state, or stock dsh HTTP exposure. Signature verification, local policy,
revocation status, the pending-approval directory, and approval freshness are
injected primitives; real key distribution and OIDC/WebAuthn step-up remain
later work behind those seams.

## Immediate next task

Execute **M2.7 Protocol test kit** from [`ROADMAP.md`](./ROADMAP.md). It closes
the M2 gate: a conformance runner usable against any node implementation.

The first action is to create `plans/m2.7-protocol-test-kit.md` and select the
conformance-runner contract before implementation: the interface a
node-implementation-under-test must expose, the fixture/vector format, and the
authenticated-transport (M2.3), durable-replay (M2.4), idempotent-command
(M2.5), and capability-enforcement (M2.6) behaviors the kit asserts — including
the audit-safe denial and authorization-before-idempotency guarantees. Reuse the
M2.1 protocol schemas, M2.2 identities, M2.3 transport context, M2.4 stream
coverage, M2.5 request binding, and M2.6 authorizer. Do not add remote
execution, UI, or a scheduler.

Because M2.7 closes the M2 milestone gate, follow AGENTS.md rule 13 at its
completion: recommend a fresh session and print a self-contained, paste-ready
prompt for M3.1, preserved in this file.

## Repository state to preserve

The completed history beneath M2.6 is:

- `8f47f25` `protocol: add idempotent session commands`
- `0e77579` `protocol: add durable session stream`
- `78a0559` `security: add authenticated transport`
- `38d908a` `identity: add enrollment state machine`
- `6a30ae7` `protocol: specify versioned node values`
- `9631347` `node: prove restart and offline autonomy`
- `6260a92` `docs: require milestone session handoffs`
- `08b6f21` `node: add separated resident lifecycle`
- `fd46edd` `node: add dynamic coding preset`
- `175403e` `node: add session lifecycle adapter`
- `02d622f` `node: add explicit workspace catalog`
- `c5f79d2` `node: add minimal node core service`

Do not rewrite this history. M2.2 through M2.6 have not been pushed by this
session; `origin/codex/foundation` remains at `6a30ae7`.

## Validation

- `pnpm typecheck`: passes for root contracts and all eleven private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 13 files, 125 tests pass (M2.5 baseline was 12 / 105)
- Targeted M2.6 evidence: 1 file, 20 tests pass
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/raw-event/queue scan:
  passes; the only sensitive-looking strings are synthetic HMAC test secrets and
  a synthetic prompt sentinel in test fixtures; no private material, portable
  path, runtime state, or unbounded queue is tracked. The only lockfile change
  links the new `@paios/capability` workspace package with no dependency drift.
