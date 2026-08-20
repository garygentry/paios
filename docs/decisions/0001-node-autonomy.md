# ADR-0001 — Autonomous nodes

- **Status:** accepted
- **Date:** 2026-08-19

## Context

Paios will run across homelab hosts containing repositories, services, and
knowledge. A central UI is useful for discovery and coordination but must not
become a liveness dependency or a remote execution bottleneck.

## Decision

Each participating host runs an autonomous dsh-based paios node. The node owns
local execution, authoritative sessions, workspace access, triggers, policy,
and credentials. Local admitted work continues when the UI or control plane is
offline.

The control plane stores routing data and rebuildable projections only. It may
coordinate work but cannot grant authority not accepted by the destination.

## Consequences

- Node APIs require stable identity, durable replay, and offline recovery.
- Control-plane loss is a routine operating state, not a disaster mode.
- Cross-node behavior is asynchronous and cannot assume continuous reachability.
- Deployment is heavier than one centralized agent, but data locality and fault
  containment match the homelab requirement.

## Validation

The MVP disconnects and restarts the UI/control plane while node work continues,
then reconstructs session state from the authoritative node.
