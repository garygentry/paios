# Architecture decision records

ADRs record durable decisions for the clean paios architecture. Experimental
POC choices in
[`../../reference/experiments/dsh-rc6-poc/charter/decisions.md`](../../reference/experiments/dsh-rc6-poc/charter/decisions.md)
are evidence, not automatically carried forward.

| ADR | Status | Decision |
|---|---|---|
| [`0001-node-autonomy.md`](./0001-node-autonomy.md) | accepted | Nodes own local execution and remain independent of the control plane |
| [`0002-session-authority.md`](./0002-session-authority.md) | accepted | Sessions are durable node-owned work; agents are materialized as needed |
| [`0003-ui-node-transport.md`](./0003-ui-node-transport.md) | proposed | Browser-to-node versus gateway-relayed transport topology |
| `0004-identity-and-enrollment.md` | pending | Concrete user/device/node identity and enrollment mechanism |
| `0005-dsh-ui-composition.md` | pending | Stock dsh shell reuse versus paios shell over client modules |

New ADRs use four digits, a short slug, and these sections: context, decision,
consequences, alternatives, validation.
