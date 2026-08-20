# Execution plans

Plans turn one roadmap task into an executable session. The canonical workflow
is defined in [`docs/execution.md`](../docs/execution.md).

## Next plan

M2.5 has not been created yet. Its first action is to create
`m2.5-idempotent-commands.md` and select the bounded durable request-ID record
and duplicate/conflict contract before adding command handlers.

## Completed plans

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
