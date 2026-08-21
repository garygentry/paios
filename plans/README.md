# Execution plans

Plans turn one roadmap task into an executable session. The canonical workflow
is defined in [`docs/execution.md`](../docs/execution.md).

## Next plan

M2 is complete. M3.1 is next (node registry — the first thin-control-plane
task): a rebuildable directory of enrollment records, endpoints, versions,
health, and capabilities, derived from node data and never an authority over it.

## Completed plans

- [`m2.7-protocol-test-kit.md`](./m2.7-protocol-test-kit.md) — selected the
  transport-agnostic IUT adapter seam, the versioned deterministic vector
  format, and the schema/transport/replay/idempotency/capability behaviors the
  runner asserts; delivered `@paios/protocol-test-kit` and a reference run
  proving it passes a conforming node and fails deliberately broken ones,
  closing the M2 gate
- [`m2.6-capability-enforcement.md`](./m2.6-capability-enforcement.md) — proved
  the strict caller assertion, node-self-signed grant, narrowing delegation,
  operation/tier mapping, approval freshness, revocation/offline tolerance,
  audit-safe denials, and the authorization-before-idempotency boundary
- [`m2.5-idempotent-commands.md`](./m2.5-idempotent-commands.md) — proved
  bounded node-owned request binding, duplicate/conflict behavior, conservative
  interrupted recovery, and public rc.6 prompt/steer/interrupt/approval seams
- [`m2.4-durable-replay-live-tail.md`](./m2.4-durable-replay-live-tail.md) —
  proved bounded cold replay, live overlap reconciliation, backpressure,
  reconnect, and restart over the authoritative node sequence
- [`m1.1-dsh-seam-contract-inventory.md`](./m1.1-dsh-seam-contract-inventory.md)
  — selected and tested the public rc.6 node-adapter inputs
- [`m0-architecture-baselines.md`](./m0-architecture-baselines.md) — accepted
  the gateway-relay and identity/enrollment baselines
- [`m0-foundation-reset.md`](./m0-foundation-reset.md) — tagged and archived the
  experimental POC, sanitized the active tree, and established the clean scaffold

Legacy POC plans are archived under
[`../reference/experiments/dsh-rc6-poc/plans/`](../reference/experiments/dsh-rc6-poc/plans/).

## Plan template

Each new plan includes:

1. Roadmap task and objective
2. Non-goals
3. Dependencies and decisions
4. Expected file/package changes
5. Ordered implementation steps
6. Tests and acceptance evidence
7. Security and mobile considerations
8. Handoff checklist
