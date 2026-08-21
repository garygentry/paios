# Architecture decision records

ADRs record durable decisions for the clean paios architecture. Experimental
POC choices in
[`../../reference/experiments/dsh-rc6-poc/charter/decisions.md`](../../reference/experiments/dsh-rc6-poc/charter/decisions.md)
are evidence, not automatically carried forward.

| ADR | Status | Decision |
|---|---|---|
| [`0001-node-autonomy.md`](./0001-node-autonomy.md) | accepted | Nodes own local execution and remain independent of the control plane |
| [`0002-session-authority.md`](./0002-session-authority.md) | accepted | Sessions are durable node-owned work; agents are materialized as needed |
| [`0003-ui-node-transport.md`](./0003-ui-node-transport.md) | accepted | Browser uses a thin gateway relay over a paios-owned node protocol |
| [`0004-identity-and-enrollment.md`](./0004-identity-and-enrollment.md) | accepted | OIDC users/devices, mTLS nodes/services, and node-local grants |
| [`0005-dsh-ui-composition.md`](./0005-dsh-ui-composition.md) | accepted | Reuse the dsh composition kernel (boot, slots, renderer, atoms); replace the single-host wire and session runtime |
| [`0006-real-deployment-foundation.md`](./0006-real-deployment-foundation.md) | accepted | Run the offline-proven contracts as real processes on the loopback/authenticated boundary (Milestone 8); no new architecture |

New ADRs use four digits, a short slug, and these sections: context, decision,
consequences, alternatives, validation.
