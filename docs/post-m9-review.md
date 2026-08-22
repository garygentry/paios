# Post-M9 review — "Beyond the MVP", revisited with the running, authenticated, client-connected pilot

**Date:** 2026-08-22 · **Branch:** `codex/foundation` · **Baseline:** 54 test files /
568 tests pass (+3 env-gated skips); dsh `0.1.1-rc.2`; cordis `4.0.1`; 28 `@paios/*`
packages; toolchain unmoved.

This review **updates [`docs/post-m8-retrospective.md`](./post-m8-retrospective.md)** with
the evidence Milestone 9 produced. The post-M8 retrospective revisited the "Beyond the MVP"
tracks when the running pilot was **the server half only, ephemeral, and single-user
bearer**. Milestone 9 (real-deployment continuation, ADR-0006 — **no new ADR**) changed
that evidence base along the exact axes the retrospective named as the remaining gaps: the
pilot now runs **continuously** under a real supervisor (M9.1), its **client half exists**
folding real node events over a real ADR-0003 gateway relay (M9.2), and it is
**authenticated end to end** with real OIDC/PKCE users + revocable device sessions validated
by the shipped `CapabilityAuthorizer` (M9.3). This document asks the load-bearing question
the roadmap defers to it: **does the authenticated, client-connected pilot now genuinely
demand any "Beyond the MVP" track — or is the strongest next move to deepen the pilot
further?**

It **supersedes `docs/post-m8-retrospective.md` §2** for the per-track findings;
`post-m8-retrospective.md` remains the record of the M8-only status, and
`docs/mvp-complete.md` §3 the offline-only status beneath it.

---

## 1. The M9 evidence base — what became real

Milestone 9 landed three real-I/O slices over the M8 spine (loopback mTLS + live enrollment
+ the full M1.4 dsh runtime + file-backed persistence + the M2.4 stream), changing **only**
the piece each slice names — the M8 evidence-slice discipline, **zero product-code change**
across all three (rule 9).

| Slice | What became real | Key figures / findings |
|---|---|---|
| **M9.1** continuous standing pilot | A **real supervisor** keeps a long-lived node process up and drives the shipped **M7.1 `@paios/service-lifecycle`** for real across reconnect churn, a **repeated** crash→respawn loop, a cert/enrollment rotation, and a graceful drain→stop; reboot survival folded from node-owned records; retention over a real accrual. | One `ServiceLifecycle` across generations 1→4; 14 contiguous lifecycle records; graceful exit 0; ~6.5 s active path. **Finding:** the lifecycle authority is realized as the node's **local supervisor** (the only party outliving a SIGKILL) — a realization of M7.1, not a boundary change. |
| **M9.2** real gateway relay + client half | A standing two-sided **ADR-0003** relay (client-facing bearer web session + node-facing mTLS peer, one upstream per client session) drives the **shipped client-half packages** (`@paios/connection-manager`, `routing`, `projection-store`, `ui-runtime`, `conversation`); the client **folds real node events for the first time**; the mobile matrix re-enters over real I/O (narrow-screen, real socket-drop reconnect, node-autonomous suspension, device-handoff). | Detached turn `c1=14 → c2=26` with the client gone; handoff `lastAppliedSeq=26`; desktop fold **byte-identical**; ~2.7 s. **Finding:** the relay is a **verbatim frame forwarder** holding no log/credential; catch-up-from-cursor is the single client primitive over a single-flight node channel. |
| **M9.3** real OIDC user + revocable device sessions | A real **Auth-Code + PKCE (S256)** ceremony (throwaway in-harness issuer, ed25519 id_token) binds a `@paios/identity` `DeviceIdentity`; the gateway **ed25519-signs** a `@paios/capability` `CallerAssertion` the node validates via the **shipped `CapabilityAuthorizer`** — the first real caller-identity validation. Device revocation enforced **at the node** (`principal-revoked`); forged (`assertion-invalid`) / wrong-audience (`assertion-audience`) fail-closed. | Happy-path turn allowed end to end; revoked device denied + re-auth refused; forged/wrong-audience denied. **Finding:** transport-peer and caller-identity are **distinct validated layers**; the node **issues the grant** while the gateway **mints only the assertion** (cannot forge the node grant). |

**No M9 slice revised an authority or protocol boundary.** Each realized an *already-decided*
contract (ADR-0003/0004/0005) and its finding states the evidence supports the ADR **without
correction**. The realizations recorded — supervisor-as-lifecycle-authority, relay-as-verbatim-forwarder,
node-issues-grant/gateway-mints-assertion — are implementation details of running the decided
contracts for real, not boundary changes.

### The updated honest boundary — what M9 did **not** exercise

M9 closed the two gaps post-M8 named (continuous operation, the client half) **as
mechanisms**, but each closure surfaced its own honest limit. Deliberately still unexercised
(deployment-gated, not defects):

1. **The soak/cost *window* was never actually run.** M9.1 built the supervisor mechanism
   and **two skip-gated axes** (`PAIOS_M91_SOAK_MS` duration soak; `DEEPSEEK_API_KEY`
   accrued-cost run) but left the wall-clock evidence to an operator. Long-run reconnect
   under network churn, an *observed* cert rotation over time, and accrued model cost/latency
   over many real turns are **still uncaptured** — the one thing continuous operation was
   meant to produce.
2. **The client renderer is still headless.** M9.2 wired the **shipped client packages**
   (no DOM/React/browser). A real renderer is *implementing shipped contracts*, not a new
   abstraction — but it is unbuilt.
3. **Node-grant binding is minimal.** M9.3 used a **broad session grant** as the enabling
   vehicle the shipped authorizer requires. Rich grant *binding as a feature*
   (operation/tier/workspace/delegation scoping), operation-bound approval, and WebAuthn
   step-up are **deferred** (ADR-0004 §caller-context, already decided) — the shipped
   `@paios/capability` contract models them, but they are not exercised for real.
4. **Only one workspace type over real I/O.** M9.2/M9.3 drove a **coding** session over the
   real client half. M7.7 proved the platform **kind-agnostic offline**; no *second*
   workspace type (knowledge/operations/general) has been driven end-to-end over the real
   relay.
5. **Cross-node delegation over the wire, and multi-user reality — unchanged from M8.** M9
   ran one node + gateway + client, single operator throughout. The M6 coordinator /
   destination-authorization path and real per-user isolation remain **offline-only /
   ADR-gated**.

---

## 2. Per-track findings, updated

Categories (unchanged): **PROVEN-AGNOSTIC** (implementing contracts, no new abstraction —
build when a concrete need appears); **NOT-YET-JUSTIFIED** (no evidence demands it — rule 9
forbids building); **ADR-GATED** (a concrete need crosses a durable boundary — a protocol
event or the authority model — needing an ADR + milestone first).

| Track | Prior (post-M8) finding | M9 evidence | Updated finding | Moved? |
|---|---|---|---|---|
| **Additional UI workspaces** | PROVEN-AGNOSTIC (M7.7 — kind is a field, not a fork) | M9.2 drove **coding** over the real client half; the kind-agnostic platform now runs for real, so a second surface is **concretely reachable** | **PROVEN-AGNOSTIC** (unchanged; now real-I/O-reachable — the basis for the recommendation below) | no |
| **More nodes (N > 2)** | PROVEN-AGNOSTIC (strengthened by M8.1's two real processes) | M9 ran one node + gateway + client; cross-node over the wire still unexercised | **PROVEN-AGNOSTIC** (unchanged) | no |
| **Offline / local models** | PROVEN-AGNOSTIC (M8.4 — hot-swappable `LlmAdapter` seam, `baseURL`-portable) | M9 touched no model | **PROVEN-AGNOSTIC** (unchanged) | no |
| **Native mobile clients** | NOT-YET-JUSTIFIED (deployment-gated; renderer unbuilt) | M9.2 made the client **contracts** drive a real node, but the renderer is still **headless** | **NOT-YET-JUSTIFIED** (deployment-gated; unchanged) — the renderer is now the largest *concrete* client gap, still *implementing contracts* | no |
| **Semantic / graph knowledge** | NOT-YET-JUSTIFIED (substring search suffices) | M9 exercised the knowledge plane with no real I/O or scale | **NOT-YET-JUSTIFIED** (unchanged) — rule 9; build only when metadata search demonstrably fails | no |
| **Wider integrations** | NOT-YET-JUSTIFIED (one narrow OpenAI-compatible egress data point) | M9 added no integration | **NOT-YET-JUSTIFIED** (unchanged) | no |
| **Richer IDE features** | ADR-GATED (content/hunks/terminal need a new protocol event) | M9 ran no coding tool over the wire; the M2.4 stream still carried only assistant messages | **ADR-GATED** (unchanged; no demanding evidence) | no |
| **Multi-user separation** | ADR-GATED (single-operator; substrate proven real) | **M9.3** built real OIDC users + device records + caller assertions + node-enforced revocation — the identity/auth **substrate** multi-user builds on, now proven end to end — but **single-user by construction** (`sub` → one paios userId) | **ADR-GATED** (unchanged) — multi-user is now even more clearly a **policy/authority layer over a proven substrate**, but real per-user isolation still crosses the authority boundary → ADR + milestone | no |
| **Remote execution providers** | ADR-GATED (delegation capped at read-only `observe`) | M9 exercised **no** cross-node delegation over real I/O | **ADR-GATED** (unchanged; near a stated non-goal) | no |

### Why no track moved

The M8 pilot moved **one** track (offline/local models → proven-agnostic). **M9 moved
none** — and this is the expected, honest result, not a null finding. M9's three slices each
implemented an *already-decided* contract (ADR-0003/0004/0005): continuous operation, the
client half, and the auth-minting side. **Implementing a decided contract cannot, by
definition, justify a new abstraction** — it is the opposite motion. Two consequences:

- **Every ADR-gated track was handed no demanding evidence.** M9 ran no coding tool over the
  wire (richer IDE), no cross-node delegation over real I/O (remote execution), and no second
  human (multi-user). Each **stays ADR-gated and unscheduled** — rule 9 forbids building
  without a measured need, and M9 measured none. The only positive signal is that the
  identity/mTLS/assertion substrate multi-user would build on is now **fully proven real**
  (M9.3), so if a real second human appears the substrate is ready and the ADR would scope a
  *policy/authority layer*, not new plumbing.
- **The one track that is now real-I/O-reachable is a proven-agnostic one.** M9.2 running the
  kind-agnostic UI platform (M7.7) over real I/O means a **second workspace surface** is now
  *implementing a proven-agnostic contract over the real client half* — deployment work, not
  a new abstraction. This is the basis for the recommendation.

---

## 3. Load-bearing conclusion and recommendation

**No new abstraction is justified by the M9 evidence, and no feature-track ADR should be
opened.** This is the same rule-9 answer post-M8 reached, now confirmed by a *running,
authenticated, client-connected* pilot: of the nine tracks, all are unchanged; the three
ADR-gated tracks were handed no demanding evidence. **No ADR is drafted here.** The genuine
remaining gaps M9 surfaced (§1) are, as after M8, **deployment gaps — not abstraction
gaps** — and each is *further ADR-0006-style real-deployment continuation*: run the decided
contracts for real and observe them.

The strongest next move is therefore to **deepen the pilot, not widen the system.** Among the
deepening candidates:

- **A second workspace surface over the real client half** — drive a **knowledge (or
  operations)** session end-to-end through the real ADR-0003 relay and the shipped client
  half, re-proving the M7.7 kind-agnostic platform + the M6 shared-knowledge plane over
  **real I/O** (M9.2 proved only *coding*). Zero new abstraction (M7.7's `kind` is a field;
  the M6 plane is shipped), no ADR, and it produces the missing evidence that the *whole* UI
  platform — not just its coding surface — runs against a real node.
- *An operator soak/cost run* (the deferred M9.1 axes) — the cheapest evidence, but needs an
  operator with a real key + a time window rather than a coding deliverable.
- *Richer node-grant binding* (operation/tier/delegation scoping + operation-bound approval +
  WebAuthn step-up) — exercises more of the shipped `@paios/capability` contract; deployment
  work under the decided ADR-0004.
- *A real DOM/React renderer* — the largest concrete client gap, but a larger effort crossing
  into real UI-toolchain territory.

### Recommendation

**Proceed with a second workspace surface over the real client half (proposed M9.4), and
open no "Beyond the MVP" feature track and no feature-track ADR (rule 9).** It is the
strongest *build* deepening that:

- **Clears rule 9 with no new surface.** M7.7 already proved the conversation / approval /
  notification / accessibility / routing / snapshot projections read `kind` as **data** and
  branch on none of it, with the coding-only panels on **optional** seams. A knowledge
  session is the shipped platform driven with a different `kind` + the shipped M6 plane as its
  context (the analogue of coding's diff/test) — **zero new package/module/protocol event**.
- **Needs no ADR.** It is real-deployment continuation squarely inside ADR-0006 (as M9.1–M9.3
  were) — "run the already-decided contracts as real processes and observe them."
- **Produces the missing evidence.** M9.2/M9.3 proved *coding* over real I/O; M9.4 proves the
  platform is genuinely workspace-type-agnostic **over the wire**, and that the M6
  shared-knowledge plane (publish/search/provenance) — proven offline in M6.7 — folds into
  the real client half. The **mobile matrix (rule 7)** re-enters for a non-coding workspace
  over real I/O (a non-coding approval tier through the real relay; byte-identical
  device-handoff).
- **Stays within every hard boundary.** Loopback only, single-user, security on, throwaway
  material, no dsh fork/pin move.

Rule 13 already fired at M9.3 (the M9 gate). M9.4 is an **additive continuation slice past a
met gate**, not a new gate — recorded in `ROADMAP.md` as `pending`, its executable plan
written by the session that picks it up (`plans/m9.4-*.md`).

### For the record — the ADR-gated candidates and their boundaries (unchanged from post-M8)

If a concrete need later forces one, the boundary each crosses (so a future ADR knows its
scope):

- **Richer IDE features** → a **new protocol event** carrying tool-result content
  (hunks/terminal output), which M2.1 deliberately excludes and M5.4 kept as a node-owned
  snapshot.
- **Multi-user separation** → the **authority model** — real per-user isolation, concurrent
  device sessions, and per-user policy over the (now fully real) OIDC/mTLS/identity/assertion
  substrate.
- **Remote execution providers** → the **authority model** — elevating cross-node delegation
  above the read-only `observe` tier; weigh against `docs/mvp.md`'s explicit non-goals.

---

## 4. Provenance

Verified in-session: baseline `pnpm test` (54 files / 568 tests pass, +3 env-gated skips) on
dsh `0.1.1-rc.2` / cordis `4.0.1`; 28 `@paios/*` packages; toolchain unmoved. Companion
artifacts: `plans/retrospective-post-m9.md` (this pass's plan); `docs/post-m8-retrospective.md`
(the prior, M8-only retrospective this updates); `docs/mvp-complete.md` §3 (the offline-only
findings beneath it); `docs/decisions/0006-real-deployment-foundation.md` (the
real-deployment track boundaries); `reference/findings/M9.1-*` … `M9.3-*` (the running,
authenticated, client-connected evidence); `ROADMAP.md` "Beyond the MVP".
