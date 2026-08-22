# Post-M8 retrospective — abstraction findings, revisited with running-pilot evidence

**Date:** 2026-08-22 · **Branch:** `codex/foundation` · **Baseline:** 51 test files /
559 tests pass (+1 key-gated skip); dsh `0.1.1-rc.2`; cordis `4.0.1`; 28 `@paios/*`
packages; toolchain unmoved.

This retrospective **updates `docs/mvp-complete.md` §3** (the abstraction findings) with
the evidence Milestone 8 produced. `mvp-complete.md` recorded each "Beyond the MVP"
track's finding when **the only evidence was offline and deterministic**. Milestone 8
(ADR-0006) changed the evidence base: the offline-proven contracts now run as **real,
mutually-authenticated loopback processes** driving a **bounded turn through a real model
provider**, with real cost, latency, restart, and failure observed. This document
revisits those findings with that running-pilot data and answers the load-bearing
question the roadmap defers to it: **which abstraction, if any, does the M8 evidence now
genuinely justify scheduling — and is any track ready for its own ADR + milestone?**

It **supersedes `mvp-complete.md` §3** for the per-track findings; `mvp-complete.md`
remains the record of the offline-only status and the 10-step demonstration map.

---

## 1. The running-pilot evidence base

Milestone 8 landed four real-I/O slices over one spine (loopback mTLS + live enrollment +
the full M1.4 dsh runtime + file-backed persistence + the M2.4 stream), changing **only**
the piece each slice names. What is now proven **against real I/O**:

| Slice | What became real | Key figures / findings |
|---|---|---|
| **M8.1** handshake | Two **separate OS node processes** complete a mutually-authenticated `paios-node-protocol@1` handshake on loopback (TLS 1.3) over a **live dsh runtime**; six adversary peers refused. | ~1s full path; fail-closed at **two tiers** (TLS + app) — a tier the offline proofs never exercised. |
| **M8.2** enrollment + turn | A `service.gateway@1` client **live-enrolls** over real ed25519 material, opens a durable session, drives a bounded turn (model stubbed), reads **durable replay + a live tail**; a **mid-turn disconnect** leaves the node to finish autonomously; reconnect replays exactly the missing suffix. | No-gap/no-duplicate is a **coverage-cursor** property (projected events are a sparse subset). Node autonomy holds with the client gone (rule 3). |
| **M8.3** restart | A node is **SIGKILLed** mid-life; a **fresh process re-opens the same file-backed sqlite DB** and rebuilds node-owned state (cold list/inspect/resume) **before any client**; the client resumes with no gap/duplicate. | Crash-durable cursor read straight from the file; recovery is a pure re-open, independent of the client (rules 3, 8). |
| **M8.4** real model | The stub is replaced by a **real pinned provider adapter** (`@deepseek-ai/dsh-llm-deepseek`, over the `LlmAdapter` seam); a bounded turn's model call is a **real HTTPS request that leaves the process and returns**. | Success: **~1.7–1.9 s** per bounded turn. Failure: a real **`401` → a bounded provider-neutral `AUTH` code** (~0.1–0.5 s), the failed turn durably recorded as an **error turn**, the node not crashing. The **model seam is the only change** — a provider is hot-swappable with no ripple; the `baseURL` config seam already drove both DeepSeek-native and an OpenAI-compatible OpenRouter route with no fork. |

**No M8 slice revised an authority or protocol boundary.** The production concerns
surfaced — binding the paios trust root/enrollment identity to real X.509 CA material, a
real operator pairing channel — are recorded as **adapter/config matters**, not
ADR-0003/0004 changes. The one product-code change (a `MODEL_TOKEN` admitting
gateway-style `vendor/model` ids) is exactly the implementation revision ADR-0006 permits.

### The updated honest boundary — what M8 did **not** exercise

M8 proved the contracts **run** against real I/O. It did **not** prove them running
**continuously**, and it built only the **server half** of the pilot. Every M8 slice is an
**ephemeral test harness** — spawn, assert, tear down in seconds. Deliberately still
unexercised (deployment-gated, not defects):

1. **Continuous operation.** No standing service under a real supervisor over hours/days;
   no observed cert rotation, long-run reconnect under network churn, or accrued model
   cost. M7.1's service lifecycle is proven as a **contract**, not run under systemd.
2. **The client half.** No real client **renderer** (no DOM/React/browser), no real OIDC
   Authorization-Code/PKCE user or device session, and **no real gateway relay process** —
   M8.2's "gateway" is a test client, not the standing ADR-0003 relay.
3. **Cross-node delegation over the wire.** M8 ran one node + a client; the M6 coordinator
   / destination-authorization path is still proven **offline only**.
4. **Multi-user reality.** Single operator throughout (an ADR-0006 boundary).
5. **A second real node process in the knowledge/coordination plane.** M8.1 stood up two
   real node processes for the **handshake**; the shared-knowledge plane ran offline.

---

## 2. Per-track findings, updated

Categories (unchanged from `mvp-complete.md` §3): **PROVEN-AGNOSTIC** (implementing
contracts, no new abstraction — build when a concrete need appears); **NOT-YET-JUSTIFIED**
(no evidence demands it — rule 9 forbids building); **ADR-GATED** (a concrete need crosses
a durable boundary — a protocol event or the authority model — needing an ADR + milestone
first).

| Track | Prior (offline) finding | M8 evidence | Updated finding | Moved? |
|---|---|---|---|---|
| **Offline / local models** | NOT-YET-JUSTIFIED (no model exercised anywhere) | **M8.4** ran a real provider behind the pinned `LlmAdapter` seam; the seam is **hot-swappable** and the **`baseURL` override already reached an OpenAI-compatible endpoint** with no fork | **PROVEN-AGNOSTIC** *(provider seam)* — a local model server (ollama/llama.cpp/vLLM, all OpenAI-compatible) is reachable through the **same `baseURL` seam + a pinned adapter**: config + a pinned dep, not a new abstraction | **YES** ↑ |
| **Additional UI workspaces** | PROVEN-AGNOSTIC (M7.7 — kind is a field, not a fork) | M8 built no UI | **PROVEN-AGNOSTIC** (unchanged) | no |
| **More nodes (N > 2)** | PROVEN-AGNOSTIC (M7.6 — N-agnostic projections) | **M8.1** stood up **two real, independent node processes**; each is a peer, not a fixture | **PROVEN-AGNOSTIC** (strengthened — real peers, not fixtures) | no |
| **Richer IDE features** | ADR-GATED (content/hunks/terminal need a new protocol event; M5.4 excluded tool results) | M8 ran no coding tool; the M2.4 stream carried only assistant messages | **ADR-GATED** (unchanged; no demanding evidence) — still a new-protocol-event decision | no |
| **Multi-user separation** | ADR-GATED (only single-user exercised) | **M8.1/M8.2** proved the mTLS/identity substrate + context tiers (node/gateway/service) run for real and fail-closed — but **single-operator only** | **ADR-GATED** (unchanged) — the transport substrate is proven real, so multi-user is a **policy/authority layer over a proven substrate**, but real per-user isolation still crosses the security/authority boundary → ADR + milestone | no |
| **Remote execution providers** | ADR-GATED (delegation capped at read-only `observe`) | M8 exercised **no** cross-node delegation over real I/O | **ADR-GATED** (unchanged; near a stated non-goal) — elevating to remote *execution* changes the authority model → ADR + milestone; weigh against `docs/mvp.md` non-goals | no |
| **Native mobile clients** | NOT-YET-JUSTIFIED (deployment-gated; renderer unbuilt) | M8 built the **server** spine for real; the **client renderer + real OIDC/device sessions remain unbuilt** | **NOT-YET-JUSTIFIED** (deployment-gated; unchanged) — the pilot's **client half is now the largest concrete gap**, but building a renderer is *implementing shipped contracts*, not a new abstraction | no |
| **Semantic / graph knowledge** | NOT-YET-JUSTIFIED (substring search suffices; no measured failure) | M8 exercised the knowledge plane with **no** real I/O or scale | **NOT-YET-JUSTIFIED** (unchanged) — rule 9; build only when metadata search demonstrably fails | no |
| **Wider integrations** | NOT-YET-JUSTIFIED (none exercised) | **M8.4** proved the OpenAI-compatible **egress** path is real (OpenRouter via `baseURL`) — one narrow data point, not a broad need | **NOT-YET-JUSTIFIED** (unchanged) — each integration is its own scoped need | no |

### Why only one track moved

The M8 pilot changed **one** category. **Offline/local models** moved from
not-yet-justified to **proven-agnostic** because M8.4 supplied the missing evidence
directly: the `LlmAdapter` seam accepts a hot-swapped pinned adapter with **no ripple into
any other seam**, and its `baseURL` config already reached a non-canonical
OpenAI-compatible endpoint without a fork. A local/offline model exposes exactly that
interface, so it is reachable as **config + a pinned adapter** — the definition of
"implementing contracts." This is precisely vision **principle 10** ("model providers are
pinned adapters") proven against real I/O.

Two important non-moves:

- **The ADR-gated tracks got no demanding evidence.** M8 ran no coding tool (richer IDE),
  no cross-node delegation over the wire (remote execution), and no second user
  (multi-user). Each **stays ADR-gated and unscheduled** — rule 9 forbids building without
  a measured need, and M8 measured none. The only positive signal is that the identity/
  mTLS substrate multi-user would build on is now proven real.
- **What "offline/local models moved" does *not* license.** A **multi-provider
  routing/selection abstraction** (choosing among providers, fallback chains, per-workspace
  model policy) stays out of scope — M8.4 explicitly kept it so. Proven-agnostic means a
  *single* pinned local adapter drops in; it does **not** justify a provider-abstraction
  layer, which remains NOT-YET-JUSTIFIED (rule 9) until a concrete multi-provider need
  appears.

---

## 3. Load-bearing conclusion and recommendation

**No new abstraction is justified by the M8 running-pilot evidence, and no feature-track
ADR should be opened this session.** This is the honest rule-9 answer: of the eight tracks,
seven are unchanged, and the one that moved (offline/local models) moved *toward*
proven-agnostic — i.e. it needs **less** abstraction, not more. Every ADR-gated track
(richer IDE, multi-user, remote execution) was handed **no** demanding evidence by M8, so
each stays gated exactly where `mvp-complete.md` left it. **No ADR is drafted here.**

The genuine remaining gaps M8 surfaced are **deployment gaps, not abstraction gaps**:

1. **Continuous operation** — M8's slices are ephemeral (spawn → assert → teardown in
   seconds). No standing node/gateway has run under a real supervisor long enough to
   observe cert rotation, long-run reconnect, or accrued model cost.
2. **The client half** — M8 built the server spine; the **real gateway relay process, the
   web-shell renderer, and real OIDC/device sessions** are still unbuilt. This is the
   single largest concrete gap, and it is **implementing already-decided contracts**
   (ADR-0003/0004/0005), not a new abstraction.

Both are **further ADR-0006-style real-deployment work** — "run the already-decided
contracts as real processes and observe them" — and neither needs a new ADR or a new
abstraction. Because ADR-0006 already frames M8 as the *first* such slice, extending the
pilot is squarely within its scope.

### Recommendation

- **Do not schedule any "Beyond the MVP" feature track, and do not open a feature-track
  ADR.** (Rule 9.) The strongest post-M8 move is to **deepen the pilot, not widen the
  system.**
- **The single highest-leverage next step is to run the pilot for real, continuously**,
  before building the client renderer — turn the ephemeral harness into a **standing
  loopback pilot** (a long-lived node + gateway process under a supervisor) and observe it
  over time. Continuous-operation evidence is the one thing M8 could not produce, and it is
  the precondition for good decisions about the client half and about native mobile.
- **When the client half is built, it is deployment work under the existing ADRs**, not a
  new abstraction — so it belongs to a *real-deployment continuation* milestone, not a
  feature milestone.

A **proposed Milestone 9 shell** (real-deployment continuation, under ADR-0006 — **no new
ADR**) is recorded in `ROADMAP.md` to hold this: a continuous standing pilot first, the
client half second. It is a **shell, not a scheduled task** — its slices are defined when a
session picks it up, and it may be deliberately deferred in favour of simply **running the
M8 pilot longer** if that is judged more valuable than building the client renderer next.

### For the record — the ADR-gated candidates and their boundaries

If a concrete need later forces one of these, the boundary each crosses (so a future ADR
knows its scope):

- **Richer IDE features** → a **new protocol event** carrying tool-result content
  (hunks/terminal output), which M2.1 deliberately excludes and M5.4 kept as a node-owned
  snapshot.
- **Multi-user separation** → the **authority model** — real per-user isolation, concurrent
  device sessions, and per-user policy over the (now-real) mTLS/identity substrate.
- **Remote execution providers** → the **authority model** — elevating cross-node delegation
  above the read-only `observe` tier; weigh against `docs/mvp.md`'s explicit non-goals.

---

## 4. Provenance

Verified in-session: `pnpm test` (51 files / 559 tests pass, +1 key-gated skip) on dsh
`0.1.1-rc.2` / cordis `4.0.1`; 28 `@paios/*` packages. Companion artifacts:
`plans/retrospective-post-m8.md` (this pass's plan); `docs/mvp-complete.md` (the prior,
offline-only retrospective this updates); `docs/decisions/0006-real-deployment-foundation.md`
(the M8 track boundaries); `reference/findings/M8.1-*` … `M8.4-*` (the running-pilot
evidence); `ROADMAP.md` "Beyond the MVP".
