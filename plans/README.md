# Execution plans

Plans turn one roadmap task into an executable session. The canonical workflow
is defined in [`docs/execution.md`](../docs/execution.md).

## Next plan

**Milestone 9's gate is MET (through M9.3) and the POST-M9 REVIEW is DONE.** The review
([`../docs/post-m9-review.md`](../docs/post-m9-review.md)) found **M9 moved no "Beyond the MVP"
track** — all three slices implemented already-decided contracts, so no abstraction is
justified and no feature-track ADR is opened (rule 9); the remaining gaps are **deployment
gaps**. The recommendation (**confirmed with the user**) is **M9.4 — a second workspace surface
over the real client half**: drive a **knowledge (or operations)** session end to end through
the real ADR-0003 relay + the shipped client half (M9.2/M9.3 proved only *coding* over real
I/O), re-proving the M7.7 kind-agnostic UI platform + the M6 shared-knowledge plane over **real
I/O** — an additive continuation slice under ADR-0006 (**no new ADR**), expected zero
product-code change (rule 9). Its first action is `plans/m9.4-*.md`. See
[`../HANDOFF.md`](../HANDOFF.md) for the paste-ready M9.4 prompt.

## Completed plans

- [`retrospective-post-m9.md`](./retrospective-post-m9.md) — the **post-M9 review**
  (docs/decision, no roadmap number): produced [`../docs/post-m9-review.md`](../docs/post-m9-review.md),
  which **updates `docs/post-m8-retrospective.md` §2** with the M9 evidence (a continuous,
  client-connected, authenticated pilot). **Load-bearing conclusion: M9 moved no track** — its
  three slices implemented already-decided contracts (ADR-0003/0004/0005), which by definition
  justifies no new abstraction; every ADR-gated track (richer IDE, multi-user, remote
  execution) was handed no demanding evidence and stays gated, **no feature-track ADR opened**
  (rule 9). The genuine remaining gaps are **deployment gaps** (the soak/cost window never
  actually run; the renderer still headless; grant binding minimal; only coding driven over
  real I/O). **Recommendation (confirmed with the user): deepen the pilot with M9.4 — a second
  workspace surface over the real client half** (a proven-agnostic contract driven over real
  I/O; M7.7's `kind` is a field, the M6 plane is shipped — no new abstraction, no ADR).
  Recorded M9.4 as a `pending` continuation slice in `ROADMAP.md` and refreshed "Beyond the
  MVP" to cite the review. Docs-only: no package/module/protocol event/ADR/dsh/pin/toolchain
  change; baseline unchanged (54 files / 568 tests pass, +3 env-gated skips)

- [`m9.3-oidc-user-device-sessions.md`](./m9.3-oidc-user-device-sessions.md) — the third and
  **final Milestone 9** slice (the client-half **auth**, under ADR-0004/0006, **no new ADR**):
  **real OIDC Authorization-Code + PKCE (S256) user + revocable device sessions**, replacing the
  M9.2 bearer — the real-I/O analogue of M2.2/M2.6's deferred **minting** side, **zero
  product-code change** (rule 9). A throwaway in-harness OIDC issuer returns an **ed25519-signed
  id_token** (wrong verifier / reused code refused); the gateway (`gateway-auth.ts`, wired into
  the M9.2 relay additively) verifies it, maps `sub`→userId, binds a `@paios/identity`
  **`DeviceIdentity`**, and **ed25519-signs** a `@paios/capability` `CallerAssertion` relayed with
  a **node-issued** grant; the node (additive `callerAuth`) validates it via the **shipped
  `CapabilityAuthorizer`** and **allows** the turn — the first real caller-identity validation
  (M8–M9.2 validated only the gateway service peer). **Key finding:** transport-peer and
  caller-identity are **distinct validated layers**; the node issues the grant while the gateway
  mints only the assertion (cannot forge the node grant); **device revocation is enforced at the
  node** (`principal-revoked`, rule 4) after distribution, the gateway also refusing re-auth; the
  node fail-closes a **forged** (`assertion-invalid`) / **wrong-audience** (`assertion-audience`)
  assertion. Mobile device-session matrix (session-drop → reconnect + re-auth; mobile/desktop
  separate device records; narrow-screen under enforcement). Harness (`oidc-issuer.ts`,
  `gateway-auth.ts`, `ed25519.ts` + additive node/relay/client), not a package; throwaway
  material, nothing tracked (rules 4, 6, 12); skips on `EPERM`/openssl. **54 files / 568 tests, +3
  skips.** Finding:
  [`../reference/findings/M9.3-oidc-user-device-sessions.md`](../reference/findings/M9.3-oidc-user-device-sessions.md).

- [`m9.2-gateway-relay-client-renderer.md`](./m9.2-gateway-relay-client-renderer.md) — the second
  **Milestone 9** slice (**the client half**, under ADR-0006, **no new ADR**): the standing
  **ADR-0003 gateway relay** — a real two-sided relay (a client-facing authenticated **bearer**
  web session + a node-facing **mTLS** `Gateway` peer, one upstream per client session) — between a
  **real** M8/M9 node and the **shipped client-half packages** (`@paios/connection-manager`,
  `routing`, `projection-store`, `ui-runtime`, `conversation`), driven over real loopback sockets:
  the real-I/O analogue of M3.3+M3.5+M4.2+M4.3, **zero product-code change** (rule 9). The relay
  resolves session→node (`resolveRoute`), forwards the node's M2.4 stream frames **verbatim**
  (peeking only the coverage envelope), and holds **no canonical log or node credential**
  (ADR-0003). The client folds **real node events** into `@paios/projection-store` for the first
  time; the **mobile matrix re-enters over real I/O (rule 7)** — narrow-screen, a **real socket-drop
  reconnect** (resume from the retained cursor, no gap/duplicate), a node-autonomous **suspension**
  (a detached turn completes durably with the client gone — rule 3), and **device-handoff** (a
  `HandoffTicket` → a second device → **byte-identical** fold — M4.4). **Key finding:** the relay is
  a verbatim forwarder holding no log/credential, one 1:1 mTLS upstream per client session (the node
  channel is single-flight), catch-up-from-cursor the single client primitive — realizations of
  ADR-0003/0004/0005, not boundary changes; client auth is a single-user bearer, the explicit
  **M9.3/OIDC seam**. Harness (`tests/m9-harness/gateway-relay.ts` + `web-client.ts`), not a package;
  fail-closed on a wrong bearer / unroutable session; throwaway material, nothing tracked (rules 4,
  6, 12); skips on `EPERM`/openssl. **53 files / 564 tests, +3 skips.** Finding:
  [`../reference/findings/M9.2-gateway-relay-client-renderer.md`](../reference/findings/M9.2-gateway-relay-client-renderer.md).

- [`m9.1-continuous-standing-pilot.md`](./m9.1-continuous-standing-pilot.md) — the first
  **Milestone 9** slice (real-deployment continuation under ADR-0006, **no new ADR**):
  **continuous standing pilot** — turn the ephemeral M8 harness into a **standing, supervised
  node** and drive the shipped **M7.1 `@paios/service-lifecycle`** contract for real (the
  real-I/O analogue of M7.1, as M8.3 was of M3.6/M5.6) — **zero product-code change** (rule 9).
  **Key decision: the lifecycle authority is the node's LOCAL SUPERVISOR** — a real supervisor
  (`tests/m9-harness/supervisor.ts`, harness not a package) holds **one** `ServiceLifecycle`
  across the run and executes the real process control the pure contract does not (spawn, SIGKILL,
  SIGTERM, respawn), because a SIGKILLed process cannot record its own `failed` and one manager
  keeps the node-owned record `seq` contiguous/rebuildable (rules 3, 8). It drives **boot → ready**
  (`projectServiceHealth` → `ready`/`alive`); **reconnect churn** against the same pid (bounded
  turns, replay-from-cursor, no gap/duplicate — M2.4); a **repeated crash → respawn loop** (2×
  SIGKILL → `failed` → fresh generation on the same file-backed DB via the M8.3 `resumeOnStart`
  rebuild — **extends** M8.3's one-shot); a **compressed cert/enrollment rotation** (fresh
  throwaway CA/leaf epoch → re-establish, durable session intact — **key finding:** rotation is a
  graceful restart-with-new-material, the node reads TLS material at startup); and a **graceful
  drain → stop** (node exits 0; the M7.1 no-abrupt-kill edge — `stop` without `drain` →
  `illegal-transition`, not-quiesced → `not-quiesced`). **Reboot survival:** the registry rebuilds
  byte-identically from node-owned records (`foldServiceLifecycle` = `ServiceLifecycle.fromRecords`).
  **Retention** decided over a real log-segment accrual. Two **skip-gated** axes record wall-clock
  evidence when an operator runs them (the M8.4 precedent): a **duration-gated soak**
  (`PAIOS_M91_SOAK_MS`) and a **key-gated real-cost** run (`DEEPSEEK_API_KEY`). The M8.2 node
  harness is **extended additively** (bounded `health`/`log-segment`/`draining`/`stopped` NDJSON —
  inert for M8.1–M8.4, which still pass). Throwaway TLS + ed25519 + DB per run **and per rotation
  epoch**, nothing tracked (rules 4, 12); skips on `EPERM`/missing openssl. Delivered a real-I/O
  suite (**52 files / 561 tests pass, +3 skips**). No new package/export/protocol event, no dsh
  dependency, no pin/toolchain move (rules 1, 2, 9). Rule 13 does **not** apply (M9.1 is not an M9
  gate)
- [`retrospective-post-m8.md`](./retrospective-post-m8.md) — the **post-M8 retrospective**
  (docs/decision, no roadmap number): produced [`../docs/post-m8-retrospective.md`](../docs/post-m8-retrospective.md),
  which **updates `docs/mvp-complete.md` §3** with the M8 running-pilot evidence. Per "Beyond the
  MVP" track, the updated abstraction finding tied to specific M8 evidence: **offline/local models
  moved from not-yet-justified → proven-agnostic** (M8.4 proved the `LlmAdapter` seam
  hot-swappable + `baseURL`-portable, so a local model is config + a pinned adapter — principle 10
  against real I/O); every other track **unchanged** (more nodes/additional UI workspaces
  proven-agnostic, strengthened by M8.1's two real node processes; semantic-graph/native-mobile/
  wider-integrations not-yet-justified; richer-IDE/multi-user/remote-execution ADR-gated, handed
  no demanding M8 evidence). **Load-bearing conclusion: no new abstraction is justified and no
  feature-track ADR is opened (rule 9)** — the remaining gaps are **deployment gaps, not
  abstraction gaps** (M8's slices are ephemeral and built only the server half). Recorded a
  **proposed Milestone 9 shell** (continuous standing pilot + the client half) under the existing
  ADR-0006 (**no new ADR**), noting the strongest move may be to run the pilot longer first.
  Docs-only: no package/module/protocol event/ADR/dsh/pin/toolchain change; baseline unchanged
  (51 files / 559 tests pass, +1 key-gated skip)
- [`m8.4-real-model-provider.md`](./m8.4-real-model-provider.md) — the fourth and **last**
  Milestone 8 task (**the M8 gate**): **real model provider** — the M8.2/M8.3 **stubbed** model
  (`DeterministicAdapter`) replaced by **one real provider**, the pinned dsh-ecosystem **DeepSeek
  adapter** (`@deepseek-ai/dsh-llm-deepseek@0.1.1-rc.2`, route `deepseek-official`), mounted over
  the documented `@deepseek-ai/dsh-llm` `LlmAdapter` seam **in place of** the stub (vision
  principle 10: providers are pinned adapters; rule 1 — reuse, not a fork). Over the identical
  M8.2/M8.3 real-I/O spine, a **bounded turn runs end to end through the real dsh agent loop** —
  the model call is a **real HTTPS request that leaves the process to the provider API and
  returns**, its streamed reply assembled and durably flushed. **Key decision: the MODEL SEAM is
  the only change** (transport/enrollment/persistence/stream byte-identical), so the M2.4
  invariants hold exactly as before: a turn **advances the node-owned cursor** and the client
  reads **durable replay + a live tail with no gap/duplicate** (observed live: turn 1 → cursor 15
  at ~1.87 s, replay `[2,5,13,15]`; turn 2 → 28 at ~1.66 s, live `[17,20,26,28]`). **Key
  decision: two independently-skippable axes keep the suite portable/CI-safe** — a **success
  axis** (real model output; **key-gated**, skips without a provider key) and a **failure axis**
  (a deliberately-invalid key → a **real `401`** surfaced as a **bounded** provider-neutral `AUTH`
  code at ~0.13–0.47 s, **never a leaked provider body**; **egress-gated**). **Key finding: a
  failed model call is a durably-recorded error turn, not a throw** — `whenIdle` resolves, the
  cursor advances, the node stays alive, and replay stays consistent (the M5.6 recoverable-outcome
  property at the model boundary). **Key finding + the one product change:** a real gateway's
  `vendor/model` ids surfaced that `@paios/session-lifecycle`'s shared identifier token rejected
  `/`; a **separate `MODEL_TOKEN`** now admits gateway-style model ids **only** on the model
  field, identity constraints unchanged (the implementation revision ADR-0006 permits). The
  provider **API key is read from the ENVIRONMENT** (rule 4 — never argv/printed/committed). **One
  deliberate dep** at the **same** `0.1.1-rc.2` (auto-covered by the M7.5 pin guard; **no dsh pin
  move**, rule 2); **no new ADR** (the pinned-adapter boundary is pre-decided; DeepSeek is a
  slice/config choice). Throwaway TLS + ed25519 + DB per run, nothing tracked (rules 4, 12); skips
  on `EPERM`/missing openssl/absent key/blocked egress. Delivered a 2-axis real-I/O suite (**51
  files / 559 tests pass, 1 key-gated skip**). No new package/export/protocol event (rule 9), no
  dsh fork (rule 1), no pin/toolchain move (rule 2). Rule 13 **applies** (M8.4 is the M8 gate) —
  **completing Milestone 8**
- [`m8.3-real-restart-recovery.md`](./m8.3-real-restart-recovery.md) — the third Milestone 8
  task and **third real-I/O slice**: node state survives a **real process RESTART**, rebuilt
  from node-owned data (the real-I/O analogue of M3.6/M5.6) — **zero product-code change**
  (rule 9). A first real node process drives bounded turns (model **STUBBED**) durably flushed
  to a **file-backed** sqlite DB (M8.2 used `:memory:`): the client reads replay to `C1 = 14`; a
  second turn advances the durable cursor to `C2 = 26` the client does not consume. The process
  is then **SIGKILLed** (a real crash) and its exit awaited; a **fresh** process re-opens the
  **same DB file** and, **before any client and with no control plane** (rule 3, rule 8),
  rebuilds node-owned state — `sessionLifecycle.list()` (discoverable, activation `cold`),
  `inspect`, the **crash-durable cursor read from the file = `26` = C2**, then `resume()` →
  activation `live`. The client reconnects with **afterSeq `14`** and replays **exactly** the
  persisted suffix (coverage → `27`, projected `[16, 19, 24, 26]`, **no gap/duplicate**) against
  persistence written by a now-dead process (M2.4); a further turn advances to `C3 = 40`,
  followed **live** (`[29, 32, 38, 40]`). A **fresh-DB control** proves discoverability is
  genuine (empty `list`, `unknown-session` resume). **Real-vs-offline finding:** `resume` appends
  **one** unprojected `session/end-seed` record (the M1.4 rehydration analogue of the
  `todo/write` create-seed at seq 0), advancing the durable end `C2 → C2+1` — it advances the
  coverage cursor but is not an M2.4 wire event (the M8.2 divergence-2 pattern). Throwaway TLS +
  ed25519 material **and the sqlite DB** per run, nothing tracked (rules 4, 12); skips on
  `EPERM`/missing openssl. Delivered a 2-test real-I/O suite (**50 files / 558 tests**). No new
  package/export/protocol event, no dsh dependency, no pin/toolchain move. Rule 13 does **not**
  apply (not the M8 gate)
- [`m8.2-live-enrollment-bounded-turn.md`](./m8.2-live-enrollment-bounded-turn.md) — the second
  Milestone 8 task and **second real-I/O slice**: over the M8.1 authenticated loopback
  transport, a **second real process** (an ADR-0003 `service.gateway@1` client) authenticates
  to a running node (`validateGatewayPeer` + `validateHandshake` → a **`service`** context;
  M8.1 was symmetric node↔node) and against that node's **full M1.4 dsh runtime** (live Cordis
  `Context` + `@deepseek-ai/dsh-session` + sqlite + `dsh-agent`/`dsh-agent-loop`/`dsh-llm`, the
  model **STUBBED**) runs the real-I/O analogue of the M5.5 step-1–6 flow — **zero product-code
  change** (rule 9): a **live M2.2 enrollment** over real generated ed25519 material (an active
  `NodeIdentity`, real `sha256:` fingerprint); a **durable session** (`sessionLifecycle.create`);
  **one bounded turn** through the real agent loop (`followup`→`whenIdle`→`flush`), durably
  flushed; and **durable replay + a live tail** via `DshSessionStreamSource` +
  `SessionStreamService` (M2.4) with no gap/duplicate. **Rule-3 autonomy against real I/O:** the
  gateway drops the socket mid-turn and the node **completes + durably records the turn with no
  client attached** (cursor `14 → 26`); a reconnecting gateway replays **exactly the missing
  suffix** from its last applied cursor (resumes at `14`, no re-send) then follows a **live tail**
  (`26 → 38`). **Fail-closed:** a forged/untrusted-CA gateway refused at the **TLS** layer
  (`unauthenticated`); a fingerprint-mismatched gateway refused at the **app** layer
  (`identity-mismatch`); deny-by-default stream admission. Real-vs-offline findings recorded (the
  turn is real, only the model stubbed — M8.4; the M2.4 no-gap/dup guarantee is a **coverage-cursor**
  property, not event-seq contiguity — projected events are a sparse subset; enrollment stays
  node-local with the X.509 binding + operator pairing channel out of scope; in-memory sqlite —
  real restart durability is M8.3). Throwaway TLS + ed25519 material per run, nothing tracked
  (rules 4, 12); skips on `EPERM`/missing openssl. Delivered a 2-test real-I/O suite (**49 files /
  556 tests**). No new package/export/protocol event, no dsh dependency, no pin/toolchain move.
  Rule 13 does **not** apply (not the M8 gate)
- [`m8.1-two-node-loopback-handshake.md`](./m8.1-two-node-loopback-handshake.md) — the first
  Milestone 8 task and **the first real-I/O slice of the program**: **two real, separate OS node
  processes** stand up `@paios/node-core` over an **actual dsh runtime** (live Cordis `Context` +
  `@deepseek-ai/dsh-session` + sqlite persistence) and complete a **mutually authenticated**
  `paios-node-protocol@1` handshake on **loopback** (TLS 1.3, mTLS) using only the shipped M2.3
  `@paios/transport` validators over M2.2 identities + the M2.1 node value — **zero product-code
  change** (rule 9). Six adversary peers refused against **real I/O**: `wrong-profile`/
  `wrong-audience`/`untrusted-issuer`/`credential-expired`/`identity-mismatch` at the app layer
  (mirroring M2.3/M7.4) + a forged/untrusted-CA leaf `unauthenticated` at the **TLS layer** — a
  refusal tier the offline proofs do not exercise. The transmitted credential is bound to the live
  TLS leaf fingerprint before validation. Real-vs-offline findings recorded (two-tier fail-closed;
  `CertificateView` a bounded adapter over the real leaf; trust-root/revocation not yet bound to
  the X.509 CA — an adapter/config matter, not an ADR-0003/0004 boundary change). Throwaway key
  material per run, nothing tracked (rules 4, 12); skips on `EPERM`/missing openssl. Delivered a
  2-test real-I/O suite (**48 files / 554 tests**). No new package/export/protocol event, no dsh
  dependency, no pin/toolchain move. Rule 13 does **not** apply (not the M8 gate)

- [`retrospective-mvp-complete.md`](./retrospective-mvp-complete.md) — the MVP-complete
  retrospective / consolidation pass (docs-only, no roadmap number): produced
  [`../docs/mvp-complete.md`](../docs/mvp-complete.md) — (1) status & baseline (gates MET; 47
  files / 552 tests on `0.1.1-rc.2`; the 10-step `docs/mvp.md` demonstration mapped to its
  proving suite); (2) known gaps / evidence boundary (**every proof is deterministic and
  offline** — no real transport/TLS/OIDC/socket/clock, live dsh runtime, LLM provider, sqlite
  multi-process, DOM/React renderer, or homelab deployment); (3) abstraction findings per
  "Beyond the MVP" track (additional UI workspaces + more nodes **proven-agnostic**;
  semantic/graph knowledge, native mobile clients, offline/local models, wider integrations
  **not-yet-justified** under rule 9; richer IDE features, multi-user separation, remote
  execution providers **ADR-gated**). Load-bearing conclusion: the largest gap is offline-only
  proof, so a real loopback/authenticated deployment (its own ADR) is the recommended next step.
  No package/module/protocol/ADR/dsh/toolchain change

- [`m7.7-second-workspace-type.md`](./m7.7-second-workspace-type.md) — the seventh and **last**
  Milestone 7 task (**the M7 gate**): **second workspace type** — "Knowledge UI validates shared
  platform contracts beyond coding" (the gate clause "no architecture change required for a …
  second UI workspace"; M7.6 proved the "third node" clause) — as an **evidence task** (the
  M5.5/M5.6/M6.7/M7.6 composition-proof precedent, **no new package/module/surface**, rule 9):
  `tests/second-workspace-type.test.ts` drives a **knowledge** session through the shipped UI
  platform. **Key decision: evidence-only — the platform is ALREADY workspace-type-agnostic, so
  a second workspace type needs ZERO new code** (the strongest proof of "no architecture
  change"). `ConversationView.kind` (M4.3), `SessionNavEntry.kind` (M4.2), and the directory
  `kind` already enumerate `coding/knowledge/operations/general`; the conversation/approval/
  notification/accessibility/routing/snapshot projections read `kind` as **data** and branch on
  none of it, and the coding-only panels hang off the **optional** `views.coding`/
  `views.workspaces` seams (M5.1/M5.4), so a knowledge node gets them **cleanly omitted, never
  forced**. **Key evidence: byte-identical except kind** — the same node/session/event fixture
  projected as `knowledge` vs `coding` yields a `ConversationView` differing in **exactly** the
  `kind` field; routing is identical (workspace-type-independent). **Key decision: the knowledge
  workspace's context is the shipped M6 shared-knowledge plane** (publish/search/provenance) —
  the analogue of coding's diff/test, composed with the **same** conversation surface;
  `projectCodingWorkspace` on a knowledge session omits `files`/`diff`/`tests`/`activity`
  entirely. The **mobile matrix (rule 7)** is re-run for `knowledge` (phone/desktop focus
  order/landmarks, an `external.effect` knowledge-publish approval through the same surface,
  notification feed, suspension, byte-identical device-handoff). Leaks nothing node-owned.
  Delivered a 12-test offline scenario (47 files / 552 tests) — **completing Milestone 7**. No
  new package, no dsh dependency, no protocol event, no toolchain bump. Rule 13 **applies**
  (M7.7 is the M7 gate)
- [`m7.6-third-node-test.md`](./m7.6-third-node-test.md) — the sixth Milestone 7 task (pilot
  hardening): **third-node test** — "add a node without UI rebuild or topology change" — as an
  **evidence task** (the M5.5/M5.6/M6.7 composition-proof precedent, **no new package/surface**,
  rule 9): `tests/third-node.test.ts` adds a **third node C** to the shipped two-node fixtures.
  **Key decision: the control plane and UI are N-agnostic PROJECTIONS of node-owned records** —
  no central topology (no fixed node list/cluster membership/hardcoded-2); C enters through the
  **same** ingest path as A and B, and the existing A/B records + UI entries are **byte-identical**
  whether or not C exists. **Key evidence: no topology change** — the registry/directory record
  shape and `resolveRoute` decision shape are invariant with 2 vs 3 nodes (only the count grows;
  C routes to C with no invented mapping). **Key evidence: no UI rebuild** — `projectUiSnapshot`
  (M4.2) maps over the registry/directory lists, so the 2- and 3-node snapshots share the
  identical top-level + per-entry structure; C's entries only **append**. **Key decision: C is a
  first-class peer in every plane** — authenticated (M2.2/M2.3, impostor rejected), routable
  (M3.1/M3.2/M3.5), and a knowledge/coordination peer (M6.1–M6.5): C publishes into the same
  shared catalog (search finds both B's and C's runbooks) and is a delegation destination whose
  address is **derived from node data** (no coordinator authority), authorizing on its OWN policy
  (deny `peer-unrecognized`). **Key decision: loss + autonomy generalize to three nodes** — the
  plane rebuilds byte-identically and routes identically after control-plane loss (M3.6
  generalized), and a solo-C plane still resolves/resumes/re-derives C's data independent of A/B
  (rule 3). Leaks nothing node-owned (rules 4, 8). Delivered a 10-test offline scenario (46 files
  / 540 tests). No dsh dependency, no protocol event, no toolchain bump. Rule 13 does **not**
  apply (M7.6 is not the M7 gate)
- [`m7.5-upgrade-drill.md`](./m7.5-upgrade-drill.md) — the fifth Milestone 7 task (pilot
  hardening): **upgrade drill** — the next dsh pin upgrade through compatibility and vertical
  tests, **the** deliberate-upgrade task (AGENTS.md rule 2). **Key decision: a newer pin
  existed, so M7.5 LANDED a real upgrade** — `0.1.0-rc.6` → the latest `0.1.1-rc.2` (a minor
  bump), not the doc-only fallback the handoff anticipated for an rc.6-terminal case. **Key
  outcome: the upgrade is clean** — every `@paios/*` package builds and typechecks on the new
  pin with **no source change**; the **only** paios accommodation was the M1.1 seam contract
  test absorbing **one** real dsh API change (`@deepseek-ai/dsh-session-projection`
  `register()`/`ProjectionDefinition` split into a host `SessionProjectionStateMap` + client
  `SessionProjectionMap`, `schema`→`stateSchema`, `view`→a `wire` sub-object), fixed in paios
  code, **never** a dsh patch (rule 1). **Key decision: re-verify the compatibility gate, don't
  trust the bump** — the M1.1 upgrade contract set (all 8 items), the M2.7 conformance runner,
  and the dsh-coupled vertical suites all pass on `0.1.1-rc.2`; cordis stays `4.0.1` and the
  toolchain is unmoved (no side-effect bump, rule 2). **Key decision: a version-pin guard makes
  future drift loud** — `tests/dsh-version-guard.test.ts` fails if the pin drifts across the
  root + six consuming manifests (catching the root-only-bump pitfall that pulls a parallel
  rc.6 subtree); `DSH_VERSION` → `0.1.1-rc.2`. Two benign, documented install side effects: 15
  lower-level dsh **leaf** packages remain transitively at `0.1.0-rc.6` (dsh-internal, not
  paios seams; consistent resolution proven by clean typecheck/build), and `pnpm-workspace.yaml`
  gained an auto-populated `minimumReleaseAgeExclude` (the age-gate admitting the fresh pins).
  The finding records the **repeatable upgrade procedure + compatibility checklist** — the M7
  gate's "documented upgrade path". Delivered a new guard suite (45 files / 530 tests). No new
  package (rule 9), no protocol event, no toolchain bump. Rule 13 does **not** apply (M7.5 is
  not the M7 gate)
- [`m7.4-security-review.md`](./m7.4-security-review.md) — the fourth Milestone 7 task
  (pilot hardening): **security review** — threat tests in `docs/security.md`, a secrets
  scan, and a recovery exercise — as an **evidence task** (the M5.5/M5.6/M6.7
  composition-proof precedent, **no new package/surface**). **Key decision: prove the
  shipped seams already defend the threats, don't add surface** — `tests/security-review.test.ts`
  exercises each `docs/security.md` threat against **real seam instances** and asserts the
  fail-closed outcome: coordinator over-reach (`tier-too-broad`/`scope-too-broad`/
  `audience-mismatch`/`peer-unrecognized`, M6.4/M6.5); repeated consequential command
  (identical `canonicalCommandDigest`, M2.5); wrong cert profile/audience + forged/expired
  metadata (`wrong-profile`/`wrong-audience`/`untrusted-issuer`/`credential-expired`, M2.3);
  replayed pairing/substituted fingerprint (`invalid-state`/`fingerprint-mismatch`/
  `invalid-proof`, M2.2); lost-device monotonic revocation (`stale-revocation`, M2.2);
  leak-into-projections (strict redaction rejects it; the local path/byte-size never cross,
  M6.1/M6.2). **Key decision: the recovery exercise reuses the node-owned folds** — with the
  control plane + in-memory managers discarded, the service registry, audit log, and budget
  ledger rebuild byte-identically from node-owned records (M3.6/M5.6 generalized over
  M7.1/M7.2/M7.3, rules 3, 8). The capability-layer equivalents (`grant-operation`,
  `assertion-replay`, `approval-stale`) are cross-referenced to the seams' own suites. A
  repeatable **secrets scan** over the tracked tree is recorded (clean — synthetic
  redaction-rejection sentinels only). No defense gap found. Delivered a 14-test offline
  suite (44 files / 525 tests). No new package, no dsh dependency, no protocol event, no
  toolchain bump. Rule 13 does **not** apply (M7.4 is not the M7 gate)
- [`m7.3-resource-governance.md`](./m7.3-resource-governance.md) — the third Milestone 7
  task (pilot hardening): **resource governance** — durable rate/token/tool/delegation
  budgets and backpressure — as a **pure, deterministic, offline, node-owned contract** in
  the M7.1/M7.2 discipline, delivered as a **new package** `@paios/resource-governance`
  (rule 9 justified — the M6.4/M6.5/M5.2 reasoning: a durable, rebuildable, multi-dimension
  budget datum that neither `@paios/capability` — in-flight per-grant in-memory use counting
  — nor `@paios/dynamic-coding-preset` — a live tool counter — nor the read-only
  `@paios/observability` models; **not** the M6.3/M6.6 same-datum precedent). **Key
  decision: durable, rebuildable ledger** — `foldBudgetLedger` folds node-owned consumption
  records into a per-scope `BudgetLedger` (cumulative token/tool/delegation totals +
  a bounded recent rate window; order-independent, byte-identical on rebuild — rules 4, 8).
  **Key decision: return a decision as data, compose the M2.6 deny** — `evaluateBudget`
  yields `allow`/`throttle`/`exhausted` (the M6.5 pattern); a spent cumulative cap is
  `exhausted` carrying `code: 'usage-exhausted'`, pinned by a **type-only compat assertion**
  as a `CapabilityDenyCode`, so the authorizer's existing deny path enforces it (rule 5).
  **Key decision: explicit backpressure** — a full rate window (`maxRequests` in `windowMs`)
  is `throttle` with a `retryAfterMs` hint derived by pure comparison of the injected `now`;
  the window slides deterministically. It enforces nothing — the capability authorizer /
  preset / coordinator remain the enforcement points; node-owned, never a wire endpoint
  (rule 6); no scheduler or distributed limiter (rule 9). Delivered a 10-test offline suite
  (43 files / 511 tests). No dsh dependency, no protocol event, no toolchain bump. Rule 13
  does **not** apply (M7.3 is not the M7 gate)
- [`m7.2-observability.md`](./m7.2-observability.md) — the second Milestone 7 task
  (pilot hardening): **observability** — metrics, traces, and a durable audit log for
  node/session/task/policy/transport state — as a **pure, deterministic, offline,
  node-owned contract** in the M7.1/M3.4 discipline, delivered as a **new package**
  `@paios/observability` (rule 9 justified — the M6.4/M6.5/M5.2 reasoning: a unified
  operational observability datum with an operator/SLO consumer that neither
  `@paios/projection-store` — the UI-facing session projection — nor the
  single-enforcement-point audit records of `@paios/capability`/`@paios/delegation-authorization`
  model as a whole; **not** the M6.3/M6.6 same-datum precedent). **Key decision: compose the
  existing audit/lifecycle sources, do not re-implement audit** — `fromCapabilityAudit`/
  `fromDelegationAudit`/`fromLifecycleRecord` normalize the M2.6 `AuditEntry`, M6.5
  `DelegationAuditEntry`, and M7.1 `ServiceLifecycleRecord` into one `ObservabilityRecord`,
  each pinned by a **type-only compat assertion** (erased at build; `dist` imports only zod)
  — the M6.5/M3.4 precedent (rule 4). **Key decision: one normalized record, three sibling
  projections** (the M4.5/M4.7/M6.3 read-side precedent) — `foldAuditLog` (a rebuildable,
  keyed, order-independent, fail-closed trail generalizing the M6.5 `DelegationAuditTrail`),
  `projectMetrics` (bounded counts by dimension/outcome + a sorted deny-code breakdown + the
  latest node lifecycle **phase gauge**), and `foldTrace` (a correlation-scoped ordered
  timeline with per-step `elapsedMs`/total `durationMs` by **pure parse** — a real trace
  without a backend), keeping the surface small (rule 9). **Key decision: node-owned read
  models, never a wire endpoint** — the projections carry no payload (ids/enums/codes/seq/
  instant only) and add no HTTP/metrics endpoint (rules 6, 8). Delivered an 11-test offline
  suite (42 files / 501 tests). No dsh dependency, no protocol event, no toolchain bump.
  Rule 13 does **not** apply (M7.2 is not the M7 gate)
- [`m7.1-service-management.md`](./m7.1-service-management.md) — the first Milestone 7
  task (pilot hardening): **service management** — clean startup/shutdown, reboot
  survival, health checks, and log retention — as a **pure, deterministic, offline,
  node-owned contract** in the M5.2/M1.7 discipline, delivered as a **new package**
  `@paios/service-lifecycle` (rule 9 justified — the M6.4/M6.5/M5.2 new-package reasoning:
  a distinct node-owned datum **and** purity that neither `@paios/node-core` — a live
  cordis kernel modeling only `alive|stopping` node health — nor the dsh-coupled
  `@paios/session-lifecycle` models; **not** the M6.3/M6.6 same-datum precedent, since the
  datum, charter, and purity all differ). **Key decision: extend M1.2 bounded health, do
  not fork it** — `projectServiceHealth` carries the kernel's own `NodeHealthState`/
  `issues` verbatim and adds only the operational `phase`, proven node-core's by a
  **type-only compat assertion** (erased at build; `dist` imports only zod) — the M6.5/M3.4
  compat precedent — and it is a **read model, never a new wire endpoint** (the M5.4
  node-owned-snapshot precedent, rule 6). **Key decision: clean shutdown always quiesces
  first** — a `stop` requires a prior `drain` (no abrupt-kill edge) **and** a quiesced
  `QuiescenceProbe` seam (`not-quiesced`), reusing the M1.2 quiescent-disposal contract
  modeled as a pure injected probe. **Key decision: reboot survival is a fold of
  node-owned records** — `foldServiceLifecycle`/`fromRecords` reconstruct the phase/
  generation/seq registry byte-identically and order-independently, a reboot re-opening the
  service as a fresh `generation` (the M5.6/M3.6 + M5.2 precedents, rules 3, 8). **Key
  decision: log retention is a node-local metadata decision, not a deletion** —
  `planRetention` decides retain/prune over the node's own log-segment metadata (opaque
  ids + coarse `sizeUnits`, never a path/body) at an injected `now`; no centralized log
  platform (rule 9), no session-log copy (rule 4). The manager **executes nothing** (an
  opaque `LifecyclePlan` grants nothing). Delivered an 18-test offline suite (41 files /
  490 tests). No dsh dependency, no protocol event, no toolchain bump. Rule 13 does **not**
  apply (M7.1 is not the M7 gate)
- [`m6.7-mvp-integration.md`](./m6.7-mvp-integration.md) — the seventh and **last**
  Milestone 6 task (**the Milestone 6 gate**): steps **seven through ten of `docs/mvp.md`**
  reproduced as **one deterministic, offline, integrated scenario test**
  (`tests/mvp-integration-scenario.test.ts`) in the M5.5/M5.6 style, composing **real
  instances** of the shipped seams across **two nodes** (A coding, B knowledge) and **two
  devices** — **no new package** (rule 9), event, ADR, dsh dependency, or toolchain bump.
  **Key decision: a composition proof, not new surface** — steps 7–10 are already covered
  by shipped seams, so M6.7 is evidence (a passing scenario), not product surface. **Key
  decision: the effective policy the UI displays is the destination's own decision** —
  node B's M6.5 `authorizeDelegation` allow yields an `EffectivePolicy { tier: observe }`
  that node B stamps onto the M6.4 `DelegationResult.effectivePolicy.tier`, and
  `collectResult` fail-closes anything broader (`effect-overreach`), so step 8's "effective
  policy" is the destination's independently-decided scope, not a UI invention (rules 5, 8).
  **Key decision: the delegation authorization and the publish approval are two independent
  grants** — M6.5 authorizes *reading* node B (read-only, entity-scoped); step 9's approval
  authorizes *writing* a local commit on node A (`repository.publish`, worktree-bound,
  **single-use + time-bound**); neither rescues the other, and the commit grant expires
  after use (rule 5). **Key decision: loss recovery is a fold of node-owned data** — the
  registry, directory, shared catalog, coordination ledger, and node-B audit trail all
  reconstruct byte-identically after a control-plane restart, and the delegation re-plans +
  re-collects identically, with no event bus/replicated log/cache TTL (rules 3, 8).
  Cross-cutting: node B's underlying source (local path, exact byte size), enrollment
  credentials, and authenticated addresses never cross; the destination is derivable from
  node data with no coordinator authority. Delivered a 15-test offline scenario (40 files /
  472 tests) — **completing Milestone 6**. Rule 13 **applies** (M6.7 is the M6 gate)
- [`m6.6-revocation-deletion.md`](./m6.6-revocation-deletion.md) — the sixth Milestone 6
  task: **revocation/deletion** — a source node's **explicit withdrawal** of a previously
  published record, propagated **predictably by revision through a tombstone** rather than
  best-effort cache expiry — as a **pure, deterministic, offline contract** in the M6.2/M6.1
  discipline, delivered as a **new module** `src/withdrawal.ts` in
  `@paios/knowledge-publication` (**no new package**, rule 9: the M6.3 same-datum precedent —
  the source-node publisher that emits `published` records is exactly the owner that emits
  the `withdrawn` tombstone, the counterpart of `publishCollection`). **Key decision: withdraw
  from kept published snapshots, not the live inventory** — `withdrawCollection(published,
  selection)` takes the node's kept `DocumentSnapshot`s so revocation works even when the
  underlying document is **deleted** locally; the tombstone reuses the exact published shell,
  flipping only `lifecycle` and stamping a higher revision, guarded by `projectSharedEntity`
  (rules 3, 4, 8). **Key decision: supersede by revision, fail-closed** — the withdraw
  revision must strictly exceed each published record's revision or it throws
  `stale-withdrawal`, so **no resurrection** holds both at emission and at the catalog's
  monotonic reconciliation; fail-closed `unknown-document`/`collection-mismatch`/
  `invalid-selection`/`invalid-source`. **Key decision: the read-side already existed,
  reserved for M6.6** — `SharedEntityCatalog` retains the tombstone and reconciles by
  revision, M6.3 `searchSharedEntities` already excludes it, and a catalog-backed M6.5
  `sharingCeiling` yields `entity-unavailable`, so the whole chain invalidates predictably
  from node data alone, with no event bus, replicated log, or cache TTL (rule 9). Delivered a
  7-test offline suite (39 files / 457 tests). No dsh dependency, no protocol event, no
  toolchain bump. Rule 13 does **not** apply (M6.6 is not the M6 gate)
- [`m6.5-destination-authorization.md`](./m6.5-destination-authorization.md) — the fifth
  Milestone 6 task: **destination authorization** — the **destination node** independently
  approves the scope of one bounded cross-node delegation against its OWN local policy and
  records an audit trail — as a **pure, deterministic, offline contract** in the M2.6/M6.4
  discipline, delivered as a **new package** `@paios/delegation-authorization` (rule 9
  justified, the M5.3 reasoning: a distinct destination-side enforcement point + node-owned
  audit datum that neither `@paios/coordinator` — the control plane that "forms and collects,
  never executes or grants" — nor `@paios/capability` — which authorizes a `ProtocolCommand`
  with a signed `NodeGrant` over a transport context — models; it **composes** capability's
  tier/audit vocabulary, no new engine). **Key decision: the coordinator's intent is input,
  never trusted** — `authorizeDelegation` re-parses the raw request with the destination's
  OWN `destinationRequestSchema` (accepting **any** `PrivilegeTier`, not M6.4's
  `observe`-literal) precisely so an over-broad tier becomes an auditable `scope-too-broad`
  **deny** rather than being trusted (rule 5); structural misuse it cannot key throws
  `invalid-input`. **Key decision: decide on OWN policy; allow narrows to exactly the
  entity** — a `DestinationPolicy` seam (the M2.6 `LocalPolicy` style) supplies
  `recognizesPeer` (a local check, not centralized credentials — rule 4), `sharingCeiling`
  (or `undefined` ⇒ `entity-unavailable`), and `isSharingEnabled`; the delegating peer id
  comes from the authenticated transport (M2.2/M2.3); an allow yields `EffectivePolicy
  { tier, resource: entityRef }` capped by the ceiling (`minTier`, never widened) and scoped
  to the single entity — narrower than the target workspace (knowledge.md: "a shared summary
  does not grant access to its underlying source"). **Key decision: bounded, rebuildable
  audit** — every decision (allow AND every deny) is returned **as data** with a
  redaction-safe `DelegationAuditEntry` (ids/enums/timestamps only), and
  `DelegationAuditTrail` rebuilds entries by `requestId` (order-independent, idempotent,
  fail-closed `audit-conflict`/`capacity`), so the node-local audit is rebuildable after loss
  (rules 4, 8). It executes nothing and issues no signed grant (the `EffectivePolicy` is a
  scope decision, not a credential); a type-only `DelegationRequest` compat assertion proves
  it authorizes exactly the M6.4 shape. Delivered a 9-test offline suite (38 files / 450
  tests). No dsh dependency, no protocol event, no toolchain bump. Rule 13 does **not** apply
  (M6.5 is not the M6 gate)
- [`m6.4-coordinator-tools.md`](./m6.4-coordinator-tools.md) — the fourth Milestone 6 task:
  **coordinator tools** — discover a source, delegate one bounded request, collect the result
  — as a **pure, deterministic, offline contract** in the M3.5/M6.3 discipline, delivered as a
  **new package** `@paios/coordinator` (rule 9 justified: the cross-node task record is a
  control-plane datum — "Coordinator; Node-local execution references" — that `@paios/routing`
  (stateless location), `@paios/capability` (node-side authorization), and
  `@paios/shared-entities` (discovery/read) each model no part of; coordination composes them
  into a new boundary). **Key decision: discovery reuses M3.5 routing; the coordinator holds
  no address** — `planDelegation` derives the source `(nodeId, workspaceId)` from a hit,
  resolves it via an injected `RouteResolver` (`routeResolverFor` adapts `resolveRoute`), and
  keeps only the resolved `nodeId`, never the endpoints/addresses routing returns (rules 3, 4).
  **Key decision: the request is bounded and read-only** — a `DelegationRequest` may carry
  only `observe` (`PRIVILEGE_TIERS[0]`, the M2.6 read-only floor; broader ⇒ `tier-too-broad`)
  and no grant/credential/address; `collectResult` fail-closes unless a destination-produced
  result **binds** (`requestId`, `sourceNodeId`) and carries provenance
  (`sourceSessionId`/`sourceRevision`) with an effective policy no broader than read-only
  (`request-mismatch`/`effect-overreach`) (rules 5, 8). **Key decision: the task record keeps
  node-local references, rebuildable** — `deriveTaskRecord` is pure and body-free (no summary/
  log; the answer stays on the source node), and `CoordinationLedger` rebuilds records by
  `requestId` (order-independent, fail-closed). The coordinator **forms and collects, never
  executes or grants** — the destination independently authorizes in M6.5. Delivered a 9-test
  offline suite (37 files / 441 tests). No dsh dependency, no protocol event, no remote
  execution/scheduler/agent hierarchy, no toolchain bump. Rule 13 does **not** apply (M6.4 is
  not the M6 gate)
- [`m6.3-search-and-freshness.md`](./m6.3-search-and-freshness.md) — the third Milestone 6
  task: **search and freshness** — a bounded **metadata/full-text query** over the shared
  catalog, **with authorization and source revision** — as a **pure, deterministic, offline
  contract** in the M6.1/M3.1 discipline, delivered as a **new module** `src/search.ts` in
  `@paios/shared-entities` (**no new package**, rule 9: search is the read-side of the same
  catalog datum, the M4.5/M4.7 sibling-read-model precedent, not the M6.2 new-local-datum
  precedent). **Key decision: authorization is a caller scope applied before retrieval,
  fail-closed** — a `CallerScope` of cleared `classification`s filters candidates before they
  are returned; an empty scope returns nothing (default deny); M6.5 widens the scope model
  (rule 5, knowledge.md: "Search results are filtered by caller identity before retrieval").
  **Key decision: full-text without an index** — every query term must appear (AND,
  case-insensitive substring) in a record's `title`/`label`, a deterministic containment test
  over the in-memory catalog, no index/vector/ranking engine (rule 9). Every `SearchHit`
  carries **provenance + source revision + a `freshness` verdict** (rule 8); a stale record
  is returned **and labelled stale**, never silently current; `withdrawn` tombstones are
  never hits. Bounded + fail-closed (`invalid-query`), `truncated` reported (no silent cap),
  a hit is the redacted M6.1 shell + a freshness enum only — no content, token, or grant
  (rules 4, 5). Extracted a shared `isFreshnessWindow` so a malformed window fails closed even
  on an empty match. Delivered a 10-test offline suite (36 files / 432 tests). No new package,
  no dsh dependency, no protocol event, no toolchain bump. Rule 13 does **not** apply (M6.3 is
  not the M6 gate)
- [`m6.2-explicit-publication.md`](./m6.2-explicit-publication.md) — the second Milestone 6
  task: **explicit publication** — how one source node publishes **one selected
  documentation collection** into the shared plane — as a **pure, deterministic, offline
  contract** in the M6.1/M5.1 discipline, delivered as a **new package**
  `@paios/knowledge-publication` (rule 9 justified: the source-node publisher holds the
  *local* documentation inventory — content digest source, exact byte size, local path map —
  and the *explicit publish policy* that `@paios/shared-entities` deliberately models none of;
  folding them in would break that package's structural-redaction guarantee — the M5.2
  reasoning). **Key decision: the redaction split keeps content, size, and path local** —
  a `LocalDocument` carries shared fields + local-only `byteSize`/`localPathId`, and
  publication emits only the shell + a **coarse `sizeClass`** bucket + provenance (rules 4,
  8); the package never sees content and imports no crypto/filesystem (the digest is the
  node's to compute, like path resolution in M5.2). **Key decision: publication is explicit,
  opt-in, fail-closed** — an unselected document is never published (default unpublished);
  `unknown-document`/`collection-mismatch`/`invalid-selection` fail closed; every emitted
  shell is round-tripped through M6.1's `projectSharedEntity`, so nothing invalid or
  leak-shaped can cross (rule 5). **Key decision: pure and rebuildable** — `publishCollection`
  is deterministic (identical inputs ⇒ byte-identical snapshots + a node-owned
  `PublicationManifest`, order-independent), so the node re-derives the exact publication
  from its kept inventory + selection after any loss (rules 3, 8). `classification: 'shared'`
  only (M6.5 widens); emits `published` records only (M6.6 adds the `withdrawn` tombstone).
  Delivered a 9-test offline suite (35 files / 422 tests). No dsh dependency, no protocol
  event, no index/hash/filesystem, no toolchain bump. Rule 13 does **not** apply (M6.2 is
  not the M6 gate)
- [`m6.1-shared-entity-schema.md`](./m6.1-shared-entity-schema.md) — the first Milestone 6
  task (shared knowledge and bounded coordination): the **shared entity schema** — the typed
  catalog of homelab entities a coordinator discovers across nodes — as a **pure,
  deterministic, offline contract** in the M2.1/M3.1 discipline, delivered as a **new
  package** `@paios/shared-entities` (rule 9 justified: a knowledge-service-owned,
  provenance-carrying, multi-kind inventory that neither `@paios/node-registry` — a
  control-plane routing directory keyed to one node kind, carrying credential lifecycle —
  nor `@paios/session-directory` — session→node routing — models). A discriminated
  `SharedEntity` over six kinds (`node`/`workspace`/`repo`/`service`/`project`/`document`)
  with bounded typed fields and typed opaque-id references (**relationships without a graph
  engine**), and **provenance** (`sourceNodeId` + `sourceRevision` + `observedAt`) on every
  record. **Key decision: the shared plane points at node authority, never copies it** —
  every node reference is an opaque token, and the package **deliberately imports no
  `@paios/identity` credential material** (rule 4). **Key decision: structural redaction is
  guaranteed, semantic redaction is a policy layer** — the type carries no field for
  content/URL/path/branch/address/port/credential/fingerprint/key/log (a strict `zod` object
  fails a leak-shaped snapshot closed), while the free-text `label`/`title` is bounded and
  its secret-freedom is a publisher/M6.5 concern. **Key decision: reserved fields leave room
  for M6.5/M6.6** — `classification: 'shared'` (M6.5 widens) and `lifecycle:
  published/withdrawn` (a tombstone M6.6 propagates by revision) without a schema break.
  `projectSharedEntity` is the single source of truth (fail-closed `invalid-source` → a
  frozen record); `SharedEntityCatalog` ingests/rebuilds by source revision (max wins,
  order-independent, atomic, capacity-bounded; `source-conflict`/`provenance-conflict`
  fail-closed) and is rebuildable byte-identically from node snapshots with the catalog
  discarded (rule 8); `freshnessOf` reports stale/future-dated context; `referencesOf` +
  `unresolvedRefs` report referential integrity without enforcing it. Holds no authority and
  executes nothing. Delivered a 15-test offline suite (34 files / 413 tests). No dsh
  dependency, no protocol event, no retrieval/index/vector engine, no toolchain bump. Rule 13
  does **not** apply (M6.1 is not the M6 gate)
- [`m5.6-failure-recovery.md`](./m5.6-failure-recovery.md) — the sixth and **last** Milestone
  5 task (**the Milestone 5 gate**): node/UI/process interruption producing **explicit,
  recoverable outcomes**, as **one deterministic, offline, integrated scenario test**
  (`tests/failure-recovery.test.ts`) in the M3.6/M5.5 style hardening the same six-step flow
  — **no new package** (rule 9), event, ADR, dsh dependency, or toolchain bump. **Key
  decision: the node's own durable artifacts are the recovery source of truth** — a crash
  discards only in-memory control-plane/manager state, so recovery is a pure fold of the
  node-owned records/events (`WorktreeManager.fromRecords`, `projectActivitySummary`),
  byte-identical to pre-crash (rules 3, 8). **Key decision: command idempotency expressed
  purely** — the sqlite-backed `SessionCommandService` is not instantiated; the M2.5
  property is asserted via the pure `canonicalCommandDigest` (identical for a retry, distinct
  for a conflicting reuse) and typed closed/receipt values built through the public
  `parseSessionCommandValue` schema. Four faults each resolve to a typed, bounded outcome:
  (1) node crash/restart mid-turn rebuilds worktree registry + session projection
  byte-identically (same `active`/`generation`/cursor, identical panels); (2) UI/control-plane
  loss lets node A advance while a reconnecting device replays with no gap/duplicate
  (M2.4/M3.3); (3) command interruption/retry is idempotent (same digest ⇒ no duplicate
  message; conflicting reuse ⇒ explicit `conflict`; interrupt ⇒ explicit `interrupted`/
  `cancelled`); (4) worktree teardown failure ⇒ explicit terminal `failed` (bounded reason,
  no leaked git error), every tool denied `worktree-inactive` (rule 5), recovery a fresh
  epoch (new `generation`) under the stable id, plus a crash-mid-`releasing` variant.
  Holds no execution authority; the no-leak assertion proves nothing node-owned crosses any
  projection, record, or outcome. Delivered a 12-test offline scenario (33 files / 398 tests)
  — **completing Milestone 5**. Rule 13 **applies** (M5.6 is the M5 gate)
- [`m5.5-mobile-to-desktop-scenario.md`](./m5.5-mobile-to-desktop-scenario.md) — the fifth
  Milestone 5 task: the first **six steps of `docs/mvp.md`** reproduced as **one
  deterministic, offline, integrated scenario test** (`tests/mobile-to-desktop-scenario.test.ts`)
  in the M3.6/M4.4 style, composing **real instances** of every seam — **no new package**
  (rule 9), event, ADR, dsh dependency, or toolchain bump. **Key decision: a composition
  proof, not a new contract** — the six steps are already covered by shipped seams, so the
  task is evidence (a passing scenario), not new product surface. A `Device` harness (each
  device an independent projection consumer with its own `ConnectionManager` +
  `ProjectionStore` over a shared registry/directory) drives a node A fixture whose **single
  node-owned event order + coding snapshots advance to a higher revision while the mobile is
  disconnected** (the M3.6 `bravoCodeAfterWork` precedent); both devices converge
  byte-identically (M3.4/M4.4). Step 1 authenticated enrollment (M2.2 `identityStateAt` +
  M2.3 `validateNodePeer`; `paios-node-protocol@1` only — rule 6); step 2 phone
  `projectRepoSelection`; step 3 a durable node-owned session + an active isolated M5.2
  worktree as the workspace-scoped agent; step 4 a planned `session.prompt` + the M5.4
  activity feed + M5.1 diff/test panels, **no host-wide privilege** via M5.3
  `authorizeCodingTool` (inspect/edit/test allowed active, commit/push/PR denied
  `approval-required`, unknown worktree `worktree-inactive`); step 5 node autonomy records
  the result during the disconnect (M2.4/rule 3); step 6 desktop replay-then-live, handoff
  floor met, idempotent no-gap/no-duplicate (M2.4/M4.4). Holds no execution authority; the
  no-leak assertion proves nothing node-owned crosses any projection or ticket. Delivered a
  14-test offline scenario (32 files / 386 tests). Rule 13 does **not** apply (M5.6 is the M5
  gate)
- [`m5.4-structured-activity.md`](./m5.4-structured-activity.md) — the fourth Milestone 5
  task: structured tool progress/outputs projected into bounded, redaction-safe mobile/
  desktop activity nodes, as **pure, offline view-models** in the M5.1 discipline with **no
  new package** (rule 9), **no new protocol event**, no dsh dependency, no toolchain bump.
  **Key decision: node-owned snapshot, not a new wire event** — M2.1 deliberately excludes
  tool arguments/results from its event family, and M5.1 already models coding state as
  node-owned snapshots, so M5.4 projects a bounded tool-activity snapshot (each node's
  `phase` advances as the `network-only` read refreshes per revision, keyed by `sourceSeq`),
  leaving a genuine streaming event as future protocol work. `@paios/ui-runtime`
  `src/coding.ts` adds `projectToolActivity` → frozen `ToolActivityView` (opaque
  `activityId`/`pathId`, `kind`/`phase` enums — incl. `awaiting-approval` surfacing the M5.3
  gate — `seq`, timestamps; never a tool argument, output, content, hunk, or path),
  seq-ordered/order-independent/single-source/fail-closed `invalid-source`, on the optional
  `CodingContextView.getActivity` seam, plus `projectSessionToolActivity`. `@paios/
  conversation` `src/coding.ts` embeds the `activity` feed in `projectCodingWorkspace` (M4.3
  `details` region — phone `sheet`/desktop `panel`, conversation primary), dropping a
  snapshot naming a different session/node. Holds no execution authority; mobile matrix via
  the M4.8 accessibility contract. Delivered an 11-test offline suite (31 files / 372 tests)
  proving projection/ordering/truncation/fail-closed, composition + placement, gate-state
  phase, device-handoff, and no-leak
- [`m5.3-coding-tool-policy.md`](./m5.3-coding-tool-policy.md) — the third Milestone 5
  task: the coding tool policy — which coding tools a node authorizes inside an isolated
  worktree, and how commit/push/PR are separately gated — as a **pure, deterministic,
  offline, node-local contract**, delivered as a **new package**
  `@paios/coding-tool-policy` (rule 9 justified: a distinct enforcement point — node-local
  tool gating — that composes `@paios/capability`'s tier vocabulary × the M5.2 worktree
  state via seams, keeping capability's remote-command-authorization charter and the M1.5
  preset's live-composition charter intact). Inspect/edit/test (`read`/`git-inspect`/
  `write`/`edit`/`test`) are node-authorized inside an **active** worktree; commit/push/PR
  map to the M2.6 `repository.publish` operation at the `publish` tier and require a fresh,
  worktree-bound approval (`publishApprovalStatus` → `ApprovalFreshnessState`). Every tool
  is worktree-bound (isolation — a non-active/unknown worktree denies `worktree-inactive`;
  a publish approval never rescues an inactive worktree). `authorizeCodingTool` is a pure,
  fail-closed decision (active-worktree gate → node-authorized allow or approval-freshness
  check) that executes nothing, grants nothing, and weakens no enforcement (rule 5); the
  approval seam is consulted only for gated tools. Delivered a 15-test offline suite
  (30 files / 361 tests, wiring a real `WorktreeManager`) proving taxonomy, allowed
  inspect/edit/test, gated commit/push/PR, worktree binding, fail-closed, and no-leak. No
  dsh dependency, no event, no toolchain bump
- [`m5.2-worktree-lifecycle.md`](./m5.2-worktree-lifecycle.md) — the second Milestone 5
  task: the worktree lifecycle — isolated per-task Git worktrees with collision rules and
  cleanup — as a **pure, deterministic, offline, node-owned contract** in the M1.x/M4.x
  discipline, delivered as a **new package** `@paios/worktree-lifecycle` (rule 9 justified:
  an ephemeral per-task worktree is a datum/boundary neither the immutable
  `@paios/workspace-catalog` nor the dsh-coupled `@paios/session-lifecycle` models). It is
  **path-free** — `worktreeId`/`branchId`/`pathId` derive deterministically from
  `(workspaceId, taskId)` via a length-prefixed FNV-1a hash (same task ⇒ same worktree,
  idempotent recovery; distinct tasks ⇒ distinct worktrees, isolation), and the node maps
  ids → real path/branch locally and never relays them (rules 4, 8). `src/registry.ts`
  adds the node-owned `WorktreeRecord` + `foldWorktreeRegistry` → frozen
  `WorktreeRegistry` (order-independent, transition-validating, fail-closed
  `identity-mismatch`/`seq-gap`/`illegal-transition`/bounds). `src/manager.ts` adds
  `WorktreeManager` — the authority driving `planned → active → releasing → removed`
  (+ `failed`): `request` is idempotent by identity (active `reuse`, planned re-drive,
  terminal fresh-epoch, `releasing-conflict` mid-teardown), `activate`/`release`/`remove`/
  `fail` drive cleanup, `WorktreePlan` (create/remove/reuse) carries only opaque ids and
  grants nothing, and `records`/`registry`/`fromRecords` make the state rebuildable after
  loss (node autonomy, rule 3). Holds no execution authority; commit/push/PR (M5.3) and
  structured output (M5.4) stay out of scope. Delivered a 25-test offline suite (29 files /
  346 tests) proving identity, creation, idempotent recovery, collision/isolation, cleanup,
  rebuildable/order-independent fold, fail-closed, and no-leak. No dsh dependency, no event,
  no toolchain bump
- [`m5.1-coding-workspace-plugin.md`](./m5.1-coding-workspace-plugin.md) — the first
  Milestone 5 task (remote coding vertical slice): the coding workspace surface —
  repo/session selection, conversation, files/context, diff, and test status — as **pure,
  offline view-models** with **no new package** (rule 9), no new protocol event, no dsh
  dependency, no toolchain bump. Because M2.1 has no diff/file/test event, the working
  set, diff, and test status are modeled as **node-owned source snapshots** projected into
  bounded, redaction-safe view-models (the M3.2 `projectSessionEntry` pattern), tested
  offline against fixtures. `@paios/ui-runtime` `src/coding.ts` adds
  `projectWorkspaceContext`/`projectDiffSummary`/`projectTestStatus` → frozen
  `WorkspaceContext`/`DiffSummary`/`TestStatus` (strict `zod`, fail-closed `invalid-source`,
  single-source), the optional `workspaces?`/`coding?` seams on `UiRuntimeViews`, and
  `projectRepoSelection` (repos with M3.1 `reachabilityOf` + coding sessions with M3.2
  `routabilityOf`, order-independent). `@paios/conversation` `src/coding.ts` adds
  `projectCodingWorkspace` composing the selection + the M4.3 `ConversationView` + the
  three panels in the `details` region (phone `sheet` / desktop `panel`, conversation
  primary), fail-closed and dropping a snapshot that names a different session/node. The
  redaction stance is strict — paths as opaque `pathId`s (the node keeps the path map
  local), diffs as change kinds + line counts (no hunk), tests as a status enum + outcome
  counts (no output). Holds no execution authority: any dispatch flows through the embedded
  `conversation.controls`; session creation, worktrees (M5.2), commit/push/PR (M5.3), and
  structured output (M5.4) are out of scope. Delivered a 21-test offline suite (28 files /
  321 tests) proving selection, the three projections' redaction/single-source/truncation/
  fail-closed behavior, composition and responsive placement, the mobile matrix via the
  M4.8 accessibility contract, and no leak
- [`m4.8-accessibility-mobile-matrix.md`](./m4.8-accessibility-mobile-matrix.md) — the
  last M4 task (accessibility and mobile matrix; NFR-09), as a **pure projection of a
  projection** in `@paios/conversation` `src/accessibility.ts` (no new package, rule 9),
  tested offline (no real DOM/jsdom, React, browser, screen reader, socket, or timer):
  `projectAccessibilityView(view, feed?)` consumes the already-projected M4.3
  `ConversationView` (+ optional M4.7 `NotificationFeed`) and yields an `AccessibilityView`
  — a responsive `focusOrder` whose every control's keyboard/touch `operable` state **is**
  the M4.3 enabled gate (touch and keyboard share one gate; the 44px `MIN_TOUCH_TARGET_PX`;
  a disabled control stays focusable and carries its `aria-disabled` reason), `Landmark`
  ARIA roles + conversation-primary reading order, redaction-safe accessible names (verb +
  operation tier only), a `managedFocus` for the approval composer-takeover, and one
  priority-ordered screen-reader `announcement` (assertive for unknown/degraded/approval/
  failure; polite for reconnect/catching-up/completion/working). It holds no authority (no
  grant, dispatch, caller, clock, or routing) and is fail-closed (`invalid-query` on a
  mismatched feed; unknown session ⇒ conversation-only landmark + empty focus order).
  Delivered a 13-test offline matrix (27 files / 300 tests) proving operability =
  dispatchability, focus order + names at phone/desktop, the takeover focus move vs desktop
  inline panel, the announcement per salient state, the suspension/reconnect/node-offline/
  device-handoff (byte-identical continuing-device view)/narrow-viewport cross-product, and
  fail-closed/no-leak — **completing Milestone 4**. No new ADR, no new package, no dsh
  dependency, no toolchain bump
- [`m4.7-notification-adapter.md`](./m4.7-notification-adapter.md) — the M4.7 roadmap
  row (completion/approval/failure notifications without sensitive payloads) as **pure
  contracts and view-models**, tested offline (no service worker/Web Push/socket/timer/
  DOM), split across their owning packages exactly as M4.5 did (no new package, rule 9):
  `@paios/projection-store` `src/notifications.ts` adds a **redacted sibling fold**
  beside `foldOpenApprovals` (`foldNotifications`/`projectNotifications` →
  `NotificationsProjection` of `Notification` signals keyed by source `seq`, a bounded
  most-recent-128 tray, order-independent, `stale-source` on a re-delivered prefix,
  cleared on rebuild) plus a store map + `getNotifications`; `@paios/ui-runtime` adds
  the `ActivityView.getNotifications` seam + `projectSessionNotifications` +
  `UiRuntime.sessionNotifications`; `@paios/conversation` `src/notification.ts` adds the
  **adapter** `projectNotificationFeed` → `NotificationFeed` (the `unseen` notifications
  past an `acknowledgedSeq` cursor — idempotent delivery across an M2.4 reconnect since
  the id is the source `seq` — with per-kind counts and `mustRederive` on a not-fresh
  connection), holding no authority. A notification carries only session/node ids, a
  kind enum, an approval operation tier, a `seq`, and a timestamp — never a message/
  error body, credential, fingerprint, address, `requestId`, or failure outcome
  sub-type — so it is safe to hand to a later out-of-band push transport. Delivered a
  7-test offline acceptance + 3 projection-store cases (26 files / 287 tests) proving
  each kind is produced, rebuildable/order-independent/single-source, the feed cursor +
  counts, idempotent reconnect delivery, fail-closed (unknown session, stale
  connection, malformed inputs), and no leak — no new ADR, no new package, no dsh
  dependency, no toolchain bump
- [`m4.6-installable-web-app.md`](./m4.6-installable-web-app.md) — the M4.6 roadmap
  row (manifest, icons, safe caching, deep links, lifecycle) as **pure contracts and
  view-models**, tested offline (no service worker/socket/timer/DOM), split across
  their owning packages (no new package, rule 9): `@paios/ui-runtime` `src/install.ts`
  holds the host-free `appManifest` + icon set, the fail-closed caching policy
  (`cachePolicyFor`/`cachePolicyForResource` — only `app-shell`/`static-asset` are
  `cache-shell`; `projection` is `network-only`; `session-log`/`node-authority`/
  `credential` and any unrecognized input are `never-store`, so no node-owned resource
  is ever cached — rules 3, 6, 8), and `projectAppLifecycle` (suspend/reconnect/
  resume with `mustRederive` + the M2.4 `resumeFromSeq`, rule 7); `@paios/conversation`
  `src/deeplink.ts` makes a deep link the **URL form of the M4.4 handoff ticket**
  (`deepLinkFor`/`parseDeepLink`, `paios://session/<id>?node=<id>[&seq=<n>]`),
  validated through the *same* `handoffTicketSchema` (fail-closed `invalid-deep-link`),
  resolving to a session through the same routing + `meetsHandoffFloor` seams and
  carrying no authority/credential/log. Delivered a 13-test offline acceptance
  (25 files / 277 tests) proving the manifest is static/host-free, the caching
  invariant (nothing node-owned is ever `cache-shell`; unknown ⇒ `never-store`), deep
  links round-trip and resolve with no desktop-only step, fail-closed link parsing, an
  unknown-session link resolving to no authority, the lifecycle phases and
  re-derivation, and no leak — no new ADR, no new package, no dsh dependency, no
  toolchain bump
- [`m4.5-approval-surface.md`](./m4.5-approval-surface.md) — the Milestone 4 gate's
  approval clause: each in-flight, node-owned approval is projected into a bounded,
  redaction-safe, touch-friendly view-model (operation tier, requested-at, and grant
  duration/expiry as a horizon) with approve/deny gated by the **same**
  `approval.respond` planner the UI dispatches through. The projected events already
  carry operation/expiry/requested-at, but `@paios/projection-store` folds approvals
  to counts only (its `ActivitySummary` keeps "no approval id"), so M4.5 adds a
  **distinct sibling projection** there (`foldOpenApprovals`/`projectOpenApprovals` +
  a store map + the `ActivityView.getOpenApprovals` seam), leaving the summary
  unchanged, and shapes the touch presentation (`composer-takeover` at phone/tablet,
  `inline-panel` at desktop) in `@paios/conversation` (`projectApprovalSurface`,
  embedded on `ConversationView.approvals`). A projection consumer: the node issues,
  decides, dedupes, and enforces the grant; the UI displays and plans, never
  self-approving or widening. Delivered a 10-test offline acceptance +3
  projection-store cases (24 files / 264 tests) proving visibility, the expiry
  horizon, touch presentation, gated dispatch, fail-closed refusals,
  no-authority/rebuildable/order-independent, reconnect while open, and no leak — no
  new package (rule 9), no new ADR, no dsh dependency, no toolchain bump
- [`m4.4-device-handoff.md`](./m4.4-device-handoff.md) — the Milestone 4 cross-device
  requirement (rule-7 device-handoff behavior M4.3 deferred): device handoff is not a
  new authority, a second event order, or a copy of the log — the node owns one event
  order (M2.4) and two devices folding it converge (M3.4 order-independence), so
  handoff is the M2.4 reconnect cursor carried across a device boundary as a bounded,
  credential-free ticket; added `HandoffTicket`/`deriveHandoff`/`parseHandoffTicket`/
  `meetsHandoffFloor` to `@paios/conversation` (no new package, rule 9) and a 7-test
  integrated offline acceptance in the M3.6 style proving start-on-mobile/
  continue-on-desktop under one event order, a byte-identical activity projection on
  both devices, resume with no gap/duplicate including a reconnect mid-turn, an
  in-flight approval visible and actionable on both, identical controllability, that
  the ticket carries no authority or log, and no leak — no new ADR
- [`m4.3-responsive-conversation.md`](./m4.3-responsive-conversation.md) — the
  first user-visible UI workflow: a pure, framework-free, projection-consumer
  view-model over the M4.2 runtime that composes the five surfaces into one
  per-session `ConversationView` at a viewport and exposes it on the
  `SnapshotSource` renderer seam (the shape `dsh-client-web-react` binds hooks to,
  ADR-0005) — a paios-owned responsive `layoutFor` concession chain (phone → sidebar
  drawer + details sheet, conversation primary, composer docked), redaction-safe
  stream/progress/errors from the `ActivitySummary`, a derived progress indicator
  (`reconnecting`/`catching-up`/`running`/`idle`) that makes reconnect and
  suspension explicit, the reconnect cursor as resume readiness, and
  prompt/steer/interrupt controls gated by the **same M4.2 `planCommand`** the UI
  dispatches through (so an enabled control is always dispatchable and a
  reconnecting phone is never handed an enabled Send against a stale node, rule 7);
  delivered `@paios/conversation` and a 20-test offline suite proving narrow-screen,
  reconnect, suspension/resume, fail-closed dispatch, planner agreement, the
  projection-consumer property, and no leak — no new ADR, no dsh dependency, no
  toolchain bump
- [`m4.2-shared-ui-services.md`](./m4.2-shared-ui-services.md) — the paios-owned
  client runtime standard kit ADR-0005 reserves beneath the reused dsh slot system:
  a pure, framework-free, projection-consumer `@paios/ui-runtime` over the five M3
  read models with the five M4.2 surfaces — `parseCallerContext` (auth; bounded,
  credential-rejecting), `projectUiSnapshot` (node/session navigation + connection
  state, reusing the M3 `reachabilityOf`/`routabilityOf`/`connectionFreshnessOf`
  classifiers), `projectSessionActivity`/`projectSubscription` (event projection +
  reconnect cursor), and a fail-closed `planCommand` that locates a session
  command's destination and yields endpoints only when dispatchable, never
  executing; delivered `@paios/ui-runtime` and a suite proving each surface, the
  fail-closed outcomes, no execution authority (destination derivable without the
  runtime), the projection-consumer property, and no leak — no new ADR, no dsh
  dependency
- [`m4.1-dsh-client-extension-spike.md`](./m4.1-dsh-client-extension-spike.md) —
  the first Milestone 4 task and first engagement with the UI/client seams: a
  documented spike that inventoried the ~40 rc.6 `dsh-client-*` surfaces from the
  installed API truth and fixed the reuse/replace boundary — **reuse** the
  composition kernel (`dsh-client-web` boot, `dsh-client-modules`, the React-/
  cordis-free `dsh-client-ui-slots` + `dsh-client-web-react` renderer, and
  `dsh-client-ui-primitives`), **replace** the single-host loopback-only wire
  (`dsh-client-connection`/`ctx.connection`) and the single-host session runtime
  (`dsh-client-runtime`) with a paios multi-node runtime that projects the M3 read
  models and speaks the ADR-0003 gateway relay, and treat the conversation/
  sidebar/workspace/approval/theme/locale plugins as the presentation target
  adopted only where the paios standard kit satisfies them; recorded in
  [`ADR-0005`](../docs/decisions/0005-dsh-ui-composition.md),
  [`Finding M4.1`](../reference/findings/M4.1-dsh-client-extension-spike.md), and
  an amended architecture overview — no production code
- [`m3.6-control-plane-loss-test.md`](./m3.6-control-plane-loss-test.md) — the
  Milestone 3 exit gate: an integrated, deterministic, offline test (no new
  package) that derives all four M3 projections (registry, directory, projection
  store, routing) plus the connection-manager re-seed from a single per-session
  node-owned description over a two-node fixture, then proves node autonomy while
  the control plane is discarded, byte-identical reconstruction of registry +
  directory + store after total loss (order-independent, routing identical), and
  reconciliation of node-owned work done during the outage after recovery;
  delivered `tests/control-plane-loss.test.ts` demonstrating "register two nodes,
  list their workspaces and sessions, restart the control plane, and reconstruct
  an accurate directory from node data"
- [`m3.5-routing-api.md`](./m3.5-routing-api.md) — selected the bounded, ID-only
  routing intent (`session` / `workspace`, the latter with an optional `node`
  scope) and its fail-closed `RoutingDecision` (a destination present only when
  `routable`), the pure `resolveRoute` over structural `NodeRouteView` /
  `SessionRouteView` seams that reconciles the M3.2 directory and M3.1 registry by
  **reusing** each owner's own classifier (`routabilityOf`, `reachabilityOf`)
  rather than redefining freshness, and the explicit non-authority boundary (no
  execution, delegation, command dispatch, or invented workspace→node mapping —
  a shared `workspaceId` is `ambiguous`); delivered `@paios/routing` and a suite
  proving a session/workspace intent resolves to its owning node, the fail-closed
  refusals, and that routing adds no execution authority (the destination is
  derivable directly from the directory + registry without the `Router`)
- [`m3.4-projection-store.md`](./m3.4-projection-store.md) — selected the
  versioned, redaction-safe `ActivitySummary` carrying its source revision
  (`sourceSeq`), the pure `foldActivitySummary`/`projectActivitySummary` from
  M2.4 projected events (reusing `@paios/protocol`'s `ProtocolEvent` with a
  type-only session-stream compat assertion and no dsh runtime dependency),
  monotonic idempotent live ingest and order-independent byte-identical rebuild
  keyed by source revision, and bounded fail-closed queries/freshness; delivered
  `@paios/projection-store` and a suite proving rebuild-after-total-loss and that
  the summary is re-derivable directly from node events with the store discarded
- [`m3.3-connection-manager.md`](./m3.3-connection-manager.md) — selected the
  bounded reconnect/backoff policy and pure `computeBackoffDelay`, the
  subscription cursor reusing the M2.4 resume contract (`afterSeq`) via a
  structural `AppliedBatch` seam with no session-stream runtime dependency, the
  injected-clock reconnect engine over a transport seam (no sockets/timers), and
  explicit fail-closed stale-state semantics; delivered `@paios/connection-manager`
  and a suite proving resume-from-revision reconnect with no gaps/duplicates and
  that a session stays resumable from its node descriptor with the manager
  discarded
- [`m3.2-session-directory.md`](./m3.2-session-directory.md) — selected the
  session source snapshot (reusing the M2.1 session descriptor), the pure
  `projectSessionEntry` projection with monotonic order-independent
  ingest/rebuild, a `NodeResolver` seam reconciling entries against the M3.1
  registry without copying node records, and bounded fail-closed
  node/workspace/kind/lifecycle queries; delivered `@paios/session-directory`
  and a suite proving byte-identical rebuild-after-loss and that a session stays
  resumable with the directory discarded
- [`m3.1-node-registry.md`](./m3.1-node-registry.md) — selected the node source
  snapshot (reusing the M2.1 descriptor and M2.2 enrollment schemas), the pure
  `projectRegistryRecord` projection with monotonic order-independent
  ingest/rebuild, and bounded fail-closed capability/health queries; delivered
  `@paios/node-registry` and a suite proving the directory rebuilds
  byte-identically from node data after total loss and that a node stays
  directly reachable with the registry discarded
- [`m2.7-protocol-test-kit.md`](./m2.7-protocol-test-kit.md) — selected the
  transport-agnostic IUT adapter seam, the versioned deterministic vector
  format, and the schema/transport/replay/idempotency/capability behaviors the
  runner asserts; delivered `@paios/protocol-test-kit` and a reference run
  proving it passes a conforming node and fails deliberately broken ones,
  closing the M2 gate
- [`m2.6-capability-enforcement.md`](./m2.6-capability-enforcement.md) — proved
  the strict caller assertion, node-self-signed grant, narrowing delegation,
  operation/tier mapping, approval freshness, revocation/offline tolerance,
  audit-safe denials, and the authorization-before-idempotency boundary
- [`m2.5-idempotent-commands.md`](./m2.5-idempotent-commands.md) — proved
  bounded node-owned request binding, duplicate/conflict behavior, conservative
  interrupted recovery, and public rc.6 prompt/steer/interrupt/approval seams
- [`m2.4-durable-replay-live-tail.md`](./m2.4-durable-replay-live-tail.md) —
  proved bounded cold replay, live overlap reconciliation, backpressure,
  reconnect, and restart over the authoritative node sequence
- [`m1.1-dsh-seam-contract-inventory.md`](./m1.1-dsh-seam-contract-inventory.md)
  — selected and tested the public rc.6 node-adapter inputs
- [`m0-architecture-baselines.md`](./m0-architecture-baselines.md) — accepted
  the gateway-relay and identity/enrollment baselines
- [`m0-foundation-reset.md`](./m0-foundation-reset.md) — tagged and archived the
  experimental POC, sanitized the active tree, and established the clean scaffold

Legacy POC plans are archived under
[`../reference/experiments/dsh-rc6-poc/plans/`](../reference/experiments/dsh-rc6-poc/plans/).

## Plan template

Each new plan includes:

1. Roadmap task and objective
2. Non-goals
3. Dependencies and decisions
4. Expected file/package changes
5. Ordered implementation steps
6. Tests and acceptance evidence
7. Security and mobile considerations
8. Handoff checklist
