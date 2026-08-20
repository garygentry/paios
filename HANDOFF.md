# Handoff — M1.1 complete; begin node core

**Last updated:** 2026-08-19

## Current state

M1.1 is complete on `codex/foundation`. The repository now has executable
compatibility evidence for the exact-pinned public dsh rc.6 seams beneath the
future node adapter. No node protocol, product node package, web endpoint,
model call, credential, or `$DSH_HOME` state was introduced.

The durable inventory is
[`reference/findings/M1.1-dsh-seam-contract-inventory.md`](./reference/findings/M1.1-dsh-seam-contract-inventory.md).
The executable contract is
[`tests/dsh-seams.contract.test.ts`](./tests/dsh-seams.contract.test.ts).

## Selected boundary

Direct node-adapter inputs:

- `@deepseek-ai/dsh-session`: live Session authority and contiguous event order
- `@deepseek-ai/dsh-session-persistence`: cold inspect, suffix replay,
  header/revision listing, and preparation
- `@deepseek-ai/dsh-session-projection`: schema-checked, sequence-watermarked
  rebuildable summaries
- `@deepseek-ai/dsh-agent`: registry/factory/owned-handle activation boundary
- `@deepseek-ai/dsh-user-approval`: local fail-closed decision and paired audit

Adapter-only inputs include Inbox/Agent control primitives, the concrete
persistence backend, and subagent descriptors. Stock Connection, API Proxy,
API Gateway/Remotes, and client modules are not node product contracts.

The compatibility test proves:

- live publish/detach, flush, cold inspect and suffix reads without resume;
- contiguous sequence, snapshot watermark, and projection change sequence;
- Session/activation identity across owned disposal and persistence resume;
- immutable message identity and durable inbox splice behavior;
- fail-closed approval with paired durable ask/outcome;
- subagent descriptors contain local provenance, not fleet authority.

The activation fixture implements the public `AgentFactory` contract
deterministically; it does not simulate the actual model loop. A concrete
`dsh-agent-loop` plus fake-model vertical test remains required in M1.4 before
the coding preset work.

## Product-owned gaps

- Atomic gap-to-live replay: M2.1/M2.4
- Command request IDs and deduplication: M2.1/M2.5
- Remote pending approval and answer: M2.1/M2.5/M4.5
- Stable workspace catalog: M1.3
- Concrete dsh loop activation: M1.4
- Cross-node delegation: M6

Raw `session/event` must never be relayed automatically: prompts, tool data,
approval reasons, injected context, paths, and extension payloads may be
sensitive. Paios protocol projection requires explicit schema, authorization,
redaction, and size policy.

## Immediate next task

Execute [`plans/m1.2-node-core.md`](./plans/m1.2-node-core.md).

First define the local service's portable node metadata and health types. Then
implement only stable configured node ID, per-process identity, lifecycle,
effect-scoped capability advertisement, and bounded health. Do not implement
session lifecycle, workspace discovery, transport, enrollment, or UI in M1.2.

## Validation

- `pnpm typecheck`: passes, including contract-test TypeScript
- `pnpm build`: passes; no product package exists before M1.2
- `pnpm test`: 1 file, 4 contract tests pass
- Canonical local Markdown links: 27 files, all targets resolve
- `git diff --check`: passes
- Active-tree credential/runtime-state scan: no matches
