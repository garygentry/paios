# MVP complete — status, evidence boundary, and abstraction findings

**Date:** 2026-08-21 · **Branch:** `codex/foundation` · **Baseline:** 47 test files /
552 tests green.

This is the retrospective the roadmap requires. `ROADMAP.md`'s "Beyond the MVP"
section schedules **no** next task "until the MVP gates show which abstractions are
genuinely needed." This document turns the completed gates into that evidence: what
was proven, the honest boundary of *how* it was proven, and — per candidate later
track — whether the pilot already showed it needs a new abstraction. A future
ADR/milestone should cite this rather than re-derive it.

---

## 1. Status and validation baseline

The MVP question (`docs/mvp.md`) — *can dsh support a simple, secure, mobile-first
distributed agent platform in which durable sessions run on autonomous remote nodes
and appear coherently in a purpose-built UI?* — is answered **yes, by construction**:
every gate M0–M7 in `ROADMAP.md` is **MET**, and the `docs/mvp.md` success gate
("adding a third node or a second UI workspace requires implementing contracts rather
than redesigning topology") is demonstrated by M7.6 and M7.7.

| Fact | Value (verified this session) |
|---|---|
| Milestone gates | M0–M7 all **MET** |
| Test suite | **47 files / 552 tests pass** (`pnpm test`) |
| `@paios/*` packages | **28** private packages, all typecheck + build |
| dsh pin | **`0.1.1-rc.2`** (M7.5 upgrade from `0.1.0-rc.6`) |
| cordis pin | **`4.0.1`** (unmoved) |
| Node engines | `^22.19.0 \|\| >=24.0.0` (toolchain unmoved) |
| Unpushed commits | 40 (`origin/codex/foundation` at `80c1c6e`; M3.4–M7.7 above it) |

### The 10-step demonstration, mapped to its proof

The `docs/mvp.md` demonstration is reproduced end to end across three integrated
scenario suites, each composing **real seam instances** (not mocks):

- **Steps 1–6** (enroll → discover → open coding session → inspect/modify/test/diff
  with no host-wide privilege → disconnect while the node continues → resume on
  desktop with no gap/duplicate) — `tests/mobile-to-desktop-scenario.test.ts` (M5.5),
  hardened by `tests/failure-recovery.test.ts` (M5.6).
- **Steps 7–10** (consult shared knowledge + one bounded read-only cross-node
  delegation → display with provenance + effective policy → single-use expiring mobile
  approval for a commit → restart the control plane and rebuild byte-identically) —
  `tests/mvp-integration-scenario.test.ts` (M6.7), across two nodes and two devices.
- **Success-gate clauses** — a third node with no topology change
  (`tests/third-node.test.ts`, M7.6) and a second UI workspace type with zero new code
  (`tests/second-workspace-type.test.ts`, M7.7).

Pilot-hardening contracts (`@paios/service-lifecycle`, `@paios/observability`,
`@paios/resource-governance`) add clean startup/shutdown, a node-owned metrics/trace/
audit read model, and durable budgets/backpressure (M7.1–M7.3); the security review
(M7.4) exercises every `docs/security.md` threat against real seams and finds no gap;
the upgrade drill (M7.5) records a repeatable dsh-pin upgrade procedure.

---

## 2. Known gaps — the honest boundary of the evidence

**Every proof in this repository is deterministic and offline.** The suites compose
the real `@paios/*` seam instances and fold real node-owned record/event orders, but
they deliberately exercise **no** live I/O. This is a genuine and correct strength for
proving *contract* and *composition* correctness — and it is also the single most
important thing a reader must understand before treating "the MVP works" as "the MVP is
deployed." It is not deployed. It is *proven composable*.

Deliberately **not** yet exercised (each is future, deployment-gated work, not a
defect in the current scope):

1. **Real authenticated transport.** No live TLS/mTLS handshake, OIDC token exchange,
   socket, or reconnect over a real wire. M2.2/M2.3 prove the enrollment/identity and
   transport *contracts* (profile/audience/issuer/expiry/fingerprint checks) as pure
   validators; standing up two actual node processes over the authenticated transport
   on loopback (rule 6 stays in force) is the natural first real-deployment step.
2. **A live dsh runtime.** No dsh session process, agent loop, sandbox, or shell is
   spawned. M1.1's seam-contract test pins the dsh API shape; the vertical suites run
   the paios contracts *around* dsh, not a dsh runtime. The sqlite session store is
   validated by schema round-trip, not by a real multi-process persistence run.
3. **An LLM / model provider.** No model is called anywhere. Sessions advance through
   scripted node-owned event orders. "Offline/local models" is entirely untouched.
4. **A real client renderer.** The mobile-first evidence (M4.3–M4.8) is proven at the
   **view-model** level — `projectConversationView` / `projectAccessibilityView` and
   siblings — with no DOM, React, browser, or screen reader. Focus order, landmarks,
   touch targets, and announcements are asserted as data; a real accessible client is a
   renderer over these contracts, not yet built.
5. **A real homelab deployment.** No service is installed, rebooted, or run
   continuously; M7.1 proves the lifecycle *contract* (phase machine, reboot-survival
   fold), not an actual service under systemd.
6. **Multi-user reality.** The identity layer models OIDC users/devices (M2.2,
   ADR-0004), but only a single user/operator is exercised. No concurrent second human,
   no per-user isolation under real load.

**Documented benign install side effects** (from M7.5, carried forward): 15 lower-level
dsh *leaf* packages remain transitively at `0.1.0-rc.6` (dsh-internal, not paios-imported
seams; consistent resolution proven by clean typecheck/build), and `pnpm-workspace.yaml`
carries an auto-populated `minimumReleaseAgeExclude` admitting the fresh pins. The
`tests/dsh-version-guard.test.ts` guard fails loudly if the deliberate pin drifts.

**Security posture within the boundary:** rules 4/5/6 hold throughout — no node-owned
datum (local path, exact byte size, credential, address, message/error body) crosses a
projection; approvals are single-use and time-bounded; the only node endpoint shape is
`paios-node-protocol@1`; the secrets scan is clean (synthetic redaction-rejection
sentinels only). These are proven **as contracts**; a deployed system must re-observe
them against real traffic.

---

## 3. Abstraction findings — which "Beyond the MVP" tracks are justified

> **Superseded for the findings by [`post-m8-retrospective.md`](./post-m8-retrospective.md)
> (2026-08-22).** This section records the findings **when the only evidence was offline
> and deterministic**. Milestone 8 (ADR-0006) turned the contracts into a running pilot;
> the post-M8 retrospective revisits every track below with that real-I/O evidence. The
> net change: **offline/local models moved from not-yet-justified to proven-agnostic** (a
> real provider proved the `LlmAdapter` seam hot-swappable and `baseURL`-portable); every
> other track is unchanged, and **no new abstraction is justified**. Read the two together;
> this table stays as the historical offline baseline.

The roadmap names candidate later tracks and refuses to schedule any until the gates
show a genuine need. Here is what the pilot actually established for each. Categories:
**PROVEN-AGNOSTIC** (adding it is implementing contracts, no new abstraction — the
success gate); **NOT-YET-JUSTIFIED** (no evidence yet demands it; do not build under
rule 9); **ADR-GATED** (a real, concrete need would cross a durable boundary and must
open an ADR + likely a milestone first).

| Track | Finding | Basis |
|---|---|---|
| **Additional UI workspaces** | **PROVEN-AGNOSTIC.** Workspace type is a `kind` field, not a fork; the conversation/approval/notification/accessibility/routing/snapshot projections branch on none of it, and coding panels hang off *optional* seams. A new workspace type is contracts + a renderer. | M7.7 — a knowledge session is byte-identical to coding except `kind`; zero new code. |
| **More nodes (N > 2)** | **PROVEN-AGNOSTIC.** The control plane and UI are N-agnostic projections of node-owned records; no central topology. A new node enters the same ingest path and only grows a count. | M7.6 — third node with no UI rebuild or topology change. |
| **Richer IDE features** | **ADR-GATED.** Coding panels are deliberately opaque count/enum projections (M5.4 excluded a streaming tool-result event from the protocol). Content/hunks/terminal output would require a **new protocol event** — a durable-boundary decision. | M5.1/M5.4 — panels carry no content by design; protocol (M2.1) excludes tool results. |
| **Semantic / graph knowledge** | **NOT-YET-JUSTIFIED.** The M6 plane uses deterministic substring full-text with provenance/freshness and **no** index/vector/graph engine (rule 9). No evidence that metadata search fails at pilot scale. Build only when it demonstrably does. | M6.1–M6.3 — search works without an engine; rule 9 forbids the platform without a measured need. |
| **Multi-user separation** | **ADR-GATED.** The identity model (OIDC users/devices, ADR-0004) has room, but only single-user is exercised. A real second human with isolation crosses the security/authority boundary → ADR + milestone. | M2.2/ADR-0004 exist; §2 gap 6 — not yet exercised. |
| **Remote execution providers** | **ADR-GATED (and near a stated non-goal).** Cross-node delegation is capped at read-only `observe` tier; the destination independently authorizes and the answer stays on the source node. Elevating to remote *execution* changes the authority model → ADR + milestone; weigh against `docs/mvp.md` non-goals. | M6.4/M6.5 — delegation is `observe`-only, executes nothing. |
| **Native mobile clients** | **NOT-YET-JUSTIFIED (deployment-gated).** The mobile matrix is proven at the view-model level; a native client is a renderer over shipped contracts, not a contract change. Defer until the web shell is actually deployed and its limits observed. | M4.3–M4.8 — accessibility/handoff proven without a DOM; §2 gap 4. |
| **Offline / local models** | **NOT-YET-JUSTIFIED.** No model provider is exercised at all; ADR-0006-style provider adapters are unbuilt. Needs a concrete provider requirement first. | §2 gap 3 — no LLM in the loop anywhere. |
| **Wider integrations** | **NOT-YET-JUSTIFIED.** None exercised; each is its own scoped need. | — |

### The load-bearing conclusion

The two things the success gate cares about — **more nodes** and **more UI workspaces**
— are **proven to need no new abstraction**. Everything else is either not yet
demanded by evidence (rule 9 says don't build it) or crosses a durable boundary that
requires an ADR when a concrete need appears (rule 10).

Critically, **the largest gap is not a missing abstraction — it is that the entire
system is proven offline.** The roadmap wants "the MVP gates to show which abstractions
are genuinely needed," but composition proofs cannot surface the needs that only a
*running* pilot reveals (real reconnect behavior, real approval latency, real
persistence under reboot, real model cost). The highest-leverage next step is therefore
**a real (loopback, authenticated — rule 6) deployment of the offline-proven contracts**,
scoped by its own ADR — not the premature construction of any track in the table above.
Until a pilot runs, every NOT-YET-JUSTIFIED row stays justified in its refusal.

---

## 4. Provenance

Verified in-session: `pnpm test` (47 files / 552 tests), package/pin inventory, and
`git rev-list` counts. Companion artifacts: `plans/retrospective-mvp-complete.md`
(this pass's plan), `ROADMAP.md` "Beyond the MVP", and the per-task findings under
`reference/findings/`.
