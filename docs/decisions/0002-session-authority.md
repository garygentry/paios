# ADR-0002 — Node-owned sessions, disposable agent activations

- **Status:** accepted
- **Date:** 2026-08-19

## Context

Coding and most interactive workloads are session-oriented. An always-on
resident is useful for host awareness, but keeping a dedicated live agent for
every repository or task would consume resources and blur workload boundaries.

## Decision

A durable session is owned by the node containing its authoritative workspace.
The node creates or resumes a workload agent when the session needs execution
and may dispose that activation when idle. Conversation and work state remain in
the session.

One optional resident may stay active per node for bounded event-driven host
work. Coordinators and task agents are roles, not separate persistence models.

## Consequences

- UI device handoff attaches to the session, never migrates an agent process.
- Node session lifecycle APIs must distinguish durable state from live agent
  state.
- Cross-node delegation records references rather than merging event logs.
- Resume correctness and compatibility with dsh persistence are foundational
  tests.

## Validation

The MVP creates a coding session, disposes and rehydrates its workload agent,
and reconnects from another device without losing event order or workspace.
