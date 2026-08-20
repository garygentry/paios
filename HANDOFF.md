# Handoff — M0 complete; begin dsh seam contracts

**Last updated:** 2026-08-19

## Current state

Milestone 0 is complete on `codex/foundation`. The experimental dsh rc.6 POC
remains preserved at annotated tag `experiment/dsh-rc6-poc-final`; its
documentary archive remains under
[`reference/experiments/dsh-rc6-poc/`](./reference/experiments/dsh-rc6-poc/).
Do not restore its resident implementation.

M0.7 resolved the two implementation-blocking boundaries:

- [`ADR-0003`](./docs/decisions/0003-ui-node-transport.md) accepts a thin
  gateway/BFF as the sole MVP browser transport. The gateway relays a
  paios-owned protocol; stock dsh web/API endpoints stay loopback-only and the
  node remains session authority.
- [`ADR-0004`](./docs/decisions/0004-identity-and-enrollment.md) accepts OIDC
  Authorization Code + PKCE for user/device web sessions, distinct short-lived
  mTLS identities for nodes/services, local node keys, and destination-node
  grants. Tailscale is reachability defense, not application authority.

The dsh investigation is recorded in
[`reference/findings/M0.7-dsh-transport-surfaces.md`](./reference/findings/M0.7-dsh-transport-surfaces.md).
It establishes that rc.6 Connection/API Gateway/API Proxy/client modules are
valuable single-host seams, while ACP/subagents are delegation rather than
fleet/session federation.

## Durable request and reconnect path

1. A mobile or desktop browser authenticates to the gateway and holds a
   separately revocable device session.
2. The gateway resolves a session to its authoritative node.
3. Gateway and node mutually authenticate; the gateway relays short-lived
   user/device context and a node-issued grant.
4. The node enforces the grant and local policy, then adapts to public dsh seams.
5. Reconnect supplies the last node event sequence, obtains the durable suffix,
   opens live tail, and reconciles overlap by sequence.
6. Commands carry stable request IDs and are deduplicated at the node.

Gateway/control-plane loss removes remote UI access and discovery but does not
stop admitted node work or change canonical session state.

## Evidence boundary

Paios pins `@deepseek-ai/dsh@0.1.0-rc.6`; installed package output is API truth.
The read-only dsh checkout was at `47f943859` during M0.7 and was used only for
official architectural context where clearly labeled. No dsh runtime, node,
gateway, authentication service, or UI was implemented in M0.7.

## Validation

- Canonical local Markdown links: 25 files, all targets resolve
- `git diff --check`: passes
- `pnpm typecheck`: passes
- `pnpm build`: passes; no product packages yet
- `pnpm test`: passes with no tests at the documentation-only M0 boundary

## Immediate next task

Execute
[`plans/m1.1-dsh-seam-contract-inventory.md`](./plans/m1.1-dsh-seam-contract-inventory.md).

The first action is to build the exact candidate matrix from rc.6 public export
paths and service/event declarations. Then create a deterministic local
contract harness proving Session/Agent lifecycle, cold inspect and suffix
replay, activation resume, projection/status observation, input/control
identity, approval behavior, and clean teardown. Do not expose stock HTTP, use
external models, deep-import internals, or implement `@paios/node-core` yet.

## M1.1 completion target

- Every adopted dsh seam has an exact public import and executable rc.6 test.
- Missing seams are explicit gaps with roadmap disposition, not hidden adapter
  assumptions.
- The finding selects the smallest adapter boundary for M1.2.
- `ROADMAP.md`, this handoff, and validation remain current.
