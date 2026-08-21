# ADR-0006 — Real-deployment foundation (loopback, authenticated)

- **Status:** accepted
- **Date:** 2026-08-21

## Context

The M0–M7 MVP roadmap is complete; every gate is MET. The retrospective
[`docs/mvp-complete.md`](../mvp-complete.md) establishes two things that together
motivate this ADR:

1. **The success gate's two concerns are already answered by contract.** Adding a
   third node (M7.6) and a second UI workspace (M7.7) need no new abstraction. The
   remaining "Beyond the MVP" tracks are either not-yet-justified (rule 9) or
   ADR-gated pending a concrete need.
2. **The largest gap is that every proof is deterministic and offline.** No real
   authenticated transport (TLS/mTLS/OIDC handshake, socket, reconnect), no live dsh
   runtime process, no real persistence across an actual reboot, no model provider,
   no client renderer. The `@paios/*` contracts are proven *composable*; they are not
   proven *runnable* against real I/O.

The roadmap deliberately schedules no post-MVP track "until the MVP gates show which
abstractions are genuinely needed." But composition proofs cannot surface the needs
that only a running pilot reveals — real reconnect timing, real approval latency, real
persistence under reboot, real model cost and failure. **Scheduling any feature track
before a pilot runs would be guessing.** The prerequisite for good post-MVP decisions
is therefore not a new feature; it is turning the offline-proven contracts into a
minimal running system whose behavior can be observed.

The transport and identity architecture this would exercise is **already decided**:
ADR-0003 (gateway-relayed UI→node transport over the paios node protocol; stock dsh
web/`/api` stay loopback-only), ADR-0004 (OIDC users/devices, mTLS nodes/services,
node-local grants), and ADR-0005 (reuse the dsh composition kernel). This ADR does not
revisit those boundaries; it scopes the first slice that runs them for real.

## Decision

Open a **real-deployment foundation track** (proposed milestone **M8**) whose purpose
is to run the already-decided contracts as real processes on the loopback/private
boundary, and to observe their real behavior — introducing **no new architecture,
package abstraction, or protocol surface** beyond wiring what M1–M7 already specify.

Scope of the **first executable slice** (deliberately minimal):

- **Two real node processes** stand up the `@paios/node-*` seams over an actual dsh
  runtime (real dsh session/persistence, not the schema round-trip used in tests),
  each exposing the versioned `paios-node-protocol@1` over the authenticated transport
  (ADR-0004 mTLS) on **loopback / the private network only** (rule 6 — no
  unauthenticated exposure, no stock dsh HTTP surface).
- **One live enrollment + smoke exchange:** a second process enrolls a node, opens a
  session, drives one bounded turn, and reads durable replay + live tail from the
  running node — the real-I/O analogue of the M5.5 step-1–6 scenario. A model call may
  be **stubbed** for this first smoke (a real provider is a later M8 slice), so the
  slice proves *transport/runtime/persistence*, not model behavior.
- **What is observed and recorded** (the point of the slice): real handshake success
  and failure modes, real reconnect-from-sequence behavior, real persistence across a
  process restart, and any place a contract proven offline behaves differently against
  real I/O. These observations become `reference/findings/M8.x-*` and feed the next
  post-MVP decision.

Hard boundaries the track keeps (unchanged from the MVP):

- **No internet exposure**, no public endpoint, no stock dsh web/`/api` on a routable
  interface (rule 6). Loopback or the private homelab network only.
- **No new rule-9 abstraction** — no event bus, scheduler, replicated log, vector/graph
  platform, or new agent hierarchy. M8 runs existing contracts; it does not add them.
- **No dsh fork/patch/vendor** (rule 1); **no side-effect dsh pin move** (rule 2 — the
  pin stays `0.1.1-rc.2` unless a *deliberate* M8 upgrade drill decides otherwise).
- **Single-user, single-operator.** Multi-user separation stays ADR-gated (its own ADR
  when a real second human appears).
- **Security stays on** (rule 5): sandbox, approvals, and node-local authorization run
  in the real processes exactly as the offline proofs assert; the smoke test asserts
  the same fail-closed outcomes against real I/O.

## Consequences

- The project moves from "proven composable" to "observed running," which is the
  evidence the "Beyond the MVP" section requires before scheduling feature work.
- A new class of work appears — real process lifecycle, certificate/key material
  handling, environment/config, and operational runbooks — governed by the existing
  security rules (no centralized credentials; local authority stays local).
- Real handshake/runtime findings may revise implementation details (adapters, config,
  the M7.5 upgrade procedure) but must not revise the node-authority or product-protocol
  boundaries without a superseding ADR.
- Standing up real key material and a real dsh runtime introduces genuine secret-handling
  responsibility: keys and `$DSH_HOME` are never committed (AGENTS.md commit rules), and
  the smoke harness must generate/rotate its own throwaway material.
- The track is explicitly bounded: it does **not** build any "Beyond the MVP" feature
  track. Feature tracks remain gated on what the running pilot reveals.

## Alternatives

### Scope an ADR-gated feature track now (multi-user, remote execution, richer IDE)

Rejected as premature. The retrospective shows none of these is yet demanded by
evidence, and rule 9 forbids building abstraction without a measured need. Choosing one
before a pilot runs is guessing which need is real; the running pilot is what tells us.

### A full homelab deployment in one step (public access, real models, multi-host)

Rejected as too large and boundary-crossing. Internet exposure and multi-user each
cross a security boundary needing their own ADR (rule 6, and the multi-user ADR-gate).
The minimal loopback slice proves the runtime path with the least new surface and the
smallest secret-handling footprint.

### Stay offline and keep adding composition proofs

Rejected. The offline suite is already comprehensive (47 files / 552 tests); further
offline proofs have sharply diminishing returns and cannot surface real-I/O behavior.
The marginal evidence now lives in running the contracts, not proving more of them.

### Direct browser-to-node for the smoke (skip the gateway)

Rejected, consistent with ADR-0003: the MVP transport is gateway-relayed, and the first
real slice should exercise the decided path, not a deferred alternative.

## Validation

Acceptance of this ADR is accepting the M8 track's *shape*, not its implementation.
The first slice is validated when: two real node processes complete a mutually
authenticated `paios-node-protocol@1` handshake on loopback (a wrong-profile/forged
peer is refused against real I/O, mirroring the M2.3/M7.4 assertions); a live enrollment
+ bounded turn + durable replay/live-tail round-trip succeeds against the running dsh
runtime; state survives a real process restart rebuilt from node-owned data (the
real-I/O analogue of M3.6/M5.6); and the observations are recorded under
`reference/findings/M8.x-*`. Failure of these tests may revise M8 adapters or config —
never the ADR-0003/0004 authority and protocol boundaries without a superseding ADR.

Accepting this ADR should be paired with adding **Milestone 8 — Real-deployment
foundation** to `ROADMAP.md` with the first slice as M8.1. Until accepted, this remains
a proposal and no M8 implementation begins.
