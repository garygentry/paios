# Handoff — **Milestone 9 COMPLETE** (M9.1 + M9.2 + M9.3 all done); next: post-M9 "Beyond the MVP" review

**Last updated:** 2026-08-22

## Current state

**Milestones M0–M8 are COMPLETE**, the **post-M8 retrospective is DONE**, and **Milestone 9
(real-deployment continuation, ADR-0006 — no new ADR) is now COMPLETE — the M9 gate is MET.**
The pilot **runs continuously** (M9.1) and its **client half exists, authenticated end to end**
(M9.2 + M9.3): ADR-0006's outcome — "the contracts run, observed over time, end to end" —
is met with **zero product-code change** across all three slices (rule 9).

- **M9.1 (continuous standing pilot):** a real supervisor keeps a long-lived node standing and
  drives the shipped **M7.1** `@paios/service-lifecycle` for real across reconnect churn, a
  repeated crash→respawn loop, a cert/enrollment rotation, and a graceful drain→stop; reboot
  survival folded from node-owned records; retention over a real accrual.
- **M9.2 (real gateway relay + client half):** a real two-sided **ADR-0003** gateway relay
  (client-facing bearer web session + node-facing mTLS peer, one upstream per client session)
  between a real node and the **shipped client-half packages** (`@paios/connection-manager`,
  `routing`, `projection-store`, `ui-runtime`, `conversation`), over real sockets. The client
  folds **real node events** for the first time; the **mobile matrix re-enters over real I/O** —
  narrow-screen, a real socket-drop reconnect (no gap/duplicate), a node-autonomous suspension
  (a detached turn completes with the client gone — rule 3), and device-handoff (byte-identical).
- **M9.3 (real OIDC user + revocable device sessions):** replaced the M9.2 bearer with a real
  **Authorization-Code + PKCE (S256)** ceremony (a throwaway in-harness OIDC issuer, ed25519
  id_token) that binds a `@paios/identity` **`DeviceIdentity`**; the gateway **ed25519-signs** a
  `@paios/capability` `CallerAssertion` the node validates via the **shipped
  `CapabilityAuthorizer`** (M2.6) — the first real caller-identity validation (M8–M9.2 validated
  only the gateway service peer). **Device revocation is enforced at the node**
  (`principal-revoked`, rule 4) after distribution + the gateway refuses re-auth; the node
  **fail-closes** a **forged** (`assertion-invalid`) / **wrong-audience** (`assertion-audience`)
  assertion. Mobile device-session matrix: session-drop → reconnect + re-auth; mobile/desktop as
  separate device records.

**Key M9.3 finding (real-vs-offline):** transport-peer authentication and caller-identity
authentication are **distinct validated layers** — a rogue peer that passes mTLS but signs the
assertion with an unpinned key is refused; the **node issues the grant** while the **gateway
mints only the assertion** (and cannot forge the node grant); **revocation is enforced at the
node** (rule 4). All realizations of ADR-0004, not boundary changes. The OIDC/PKCE + assertion
times are anchored to the fixed transport window (the M8/M9 deterministic discipline); real
ed25519 + S256 crypto; throwaway issuer, no external dependency.

Baseline: **54 files / 568 tests pass** (+3 skips: the M8.4 success axis + the M9.1 soak & cost
axes — all env-gated); dsh `0.1.1-rc.2` (M7.5 guard green); cordis `4.0.1`; 28 `@paios/*`
packages (unchanged); toolchain unmoved. From the 53/564 (+3 skip) M9.2 baseline: +1 test file,
+4 passing tests, skips unchanged.

## What this session did

1. Committed **M9.2** (`119c800`), then took up **M9.3** — confirmed the scope with the user: a
   **throwaway in-harness OIDC issuer** and the **auth + device-revocation core** (rich grant
   binding + WebAuthn step-up deferred).
2. Surveyed the shipped identity/assertion/grant seams — found `@paios/capability` (M2.6)
   already ships the full `CallerAssertion`/`CapabilityAuthorizer` validator and `@paios/identity`
   (M2.2) the user/device records + revocation. M9.3 builds the **minting** side and **reuses**
   the shipped validator.
3. Wrote `plans/m9.3-oidc-user-device-sessions.md`, then the harness:
   `tests/m9-harness/oidc-issuer.ts` (PKCE S256 + ed25519 id_token), `gateway-auth.ts` (OIDC RP +
   device binding + assertion minting), `ed25519.ts` (signing helper); extended
   `tests/m8-harness/turn-node-process.ts` (additive `callerAuth` — the shipped
   `CapabilityAuthorizer` on the prompt path, a node-issued grant, `issue-grant`/`revoke-principal`
   frames), `tests/m9-harness/gateway-relay.ts` (additive OIDC `auth` mode + `revokeDevice`),
   `web-client.ts` (OIDC hello + requestId), and `supervisor.ts` (callerAuth passthrough).
4. Wrote `tests/m9.3-oidc-user-device-sessions.test.ts` and
   `reference/findings/M9.3-oidc-user-device-sessions.md`; updated `ROADMAP.md` (M9.3 done, **M9
   complete**), `plans/README.md`, the plan checklist, and this handoff.

**No new ADR, `@paios/*` package, export, protocol event, dsh dependency, pin, or toolchain
change** (rules 1, 2, 9). M9.3 is an evidence/harness slice reusing the shipped M2.2/M2.6
contracts; M8.1–M9.2 are inert to the additive config.

## Artifacts changed

- **New:** `plans/m9.3-oidc-user-device-sessions.md`; `tests/m9-harness/oidc-issuer.ts`;
  `tests/m9-harness/gateway-auth.ts`; `tests/m9-harness/ed25519.ts`;
  `tests/m9.3-oidc-user-device-sessions.test.ts`;
  `reference/findings/M9.3-oidc-user-device-sessions.md`.
- **Modified (additive):** `tests/m8-harness/turn-node-process.ts`;
  `tests/m9-harness/gateway-relay.ts`; `tests/m9-harness/web-client.ts`;
  `tests/m9-harness/supervisor.ts`; `ROADMAP.md`; `plans/README.md`; the M9.3 plan; this handoff.
- **No `packages/` source, protocol, dsh dependency, pin, or toolchain change.**

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M9.2, `119c800`) are on
`codex/foundation`. This session's M9.3 commit lands on top.

## Validation

- `pnpm test`: **54 files / 568 tests pass, 3 skipped** (env-gated: M8.4 success axis + M9.1 soak
  & cost). M8.1–M9.2 unaffected by the additive `callerAuth`/OIDC config; M7.5 version guard
  green (dsh unmoved).
- `pnpm typecheck` / `pnpm build`: green.
- `git diff --check` clean; no `.key`/`.crt`/`.csr`/`.db`/id_token/`$DSH_HOME`/runtime/scratch
  added; secrets scan of the active change clean (throwaway ed25519 [issuer/gateway/node-grant] +
  TLS + DB live only in an OS temp dir, removed on teardown; no id_token/verifier/assertion/key
  crosses a bounded outcome or view).

## Next — Milestone 9 is COMPLETE (rule 13): start a FRESH session for the post-M9 review

Per AGENTS.md rule 13, a completed milestone gate should continue in a **new session**. Milestone
9 delivered the running, authenticated pilot end to end; the roadmap schedules **no** post-MVP
feature track "until the gates show which abstractions are genuinely needed." The next step is a
**post-M9 review**, not a default into building: with the pilot now running end to end, decide
(with the user) whether any "Beyond the MVP" track is demanded by evidence (rule 9 + an ADR) or
whether to deepen the pilot further.

### Paste-ready prompt for a FRESH session (post-M9 review / next decision)

```
The paios roadmap on branch codex/foundation is COMPLETE through Milestone 9. M0–M8 (the offline
MVP), the post-M8 retrospective, and Milestone 9 (real-deployment continuation, ADR-0006 — NO new
ADR) are all DONE: M9.1 (continuous standing pilot over a real M7.1 supervisor), M9.2 (real
ADR-0003 gateway relay + the shipped client-half packages driving a real node, mobile matrix over
real I/O), and M9.3 (real OIDC Auth-Code/PKCE user + revocable device sessions; the gateway mints
a signed @paios/capability CallerAssertion the node validates via the shipped CapabilityAuthorizer;
device revocation enforced at the node; forged/wrong-audience fail-closed). The pilot now runs
continuously and its client half exists, authenticated end to end — zero product-code change
across all three slices. Baseline: 54 files / 568 tests pass (+3 env-gated skips); dsh 0.1.1-rc.2;
cordis 4.0.1; 28 @paios/* packages; toolchain unmoved.

DO NOT default into building. Milestone 9 met its gate; the roadmap opens no post-MVP feature
track "until the gates show which abstractions are genuinely needed" (rule 9). FIRST run a
POST-M9 REVIEW and decide WITH THE USER:

ORIENT — (1) AGENTS.md hard rules (esp. rule 9 keep-it-small / no abstraction without a measured
need + ADR; rules 1, 2 pins; rule 13); (2) HANDOFF.md; (3) docs/post-m8-retrospective.md
§"Beyond the MVP" and docs/mvp-complete.md §3 — the feature-track gating; (4) the M9 findings
reference/findings/M9.1-*, M9.2-*, M9.3-* (what the running, authenticated, client-connected
pilot now reveals); (5) docs/decisions/0006-real-deployment-foundation.md and the ADRs it
continues (0003/0004/0005). THEN write a short post-M9 review (a retrospective doc, e.g.
plans/retrospective-post-m9.md, the M8 precedent) that answers: does the running end-to-end pilot
now DEMAND any "Beyond the MVP" track by evidence (each track is either rule-9 not-yet-justified
or ADR-gated), or is the strongest next move to DEEPEN the pilot further? Candidate directions to
weigh (NONE scheduled): an operator soak/cost run over a longer window (the M9.1 PAIOS_M91_SOAK_MS
/ DEEPSEEK_API_KEY axes); a second workspace surface over the real client half (M7.7 contracts,
real-I/O); richer node-grant BINDING (scopes/operations/tiers/delegation — M9.3 used a minimal
grant) with operation-bound approval + WebAuthn step-up (ADR-0004 §caller-context, deferred);
additional UI workspaces / native mobile clients (deployment-gated); multi-user separation or
remote execution providers (ADR-gated). Recommend ONE, with the evidence and the rule-9/ADR gate
it clears, and CONFIRM with the user before implementing.

HARD BOUNDARIES (unchanged): loopback/private only, no unauthenticated exposure (rule 6); local
authority stays local (rule 4); NO new @paios/* abstraction or protocol surface without a
measured need + ADR (rule 9); no dsh fork/patch (rule 1); no side-effect dsh pin move (rule 2 —
dsh stays 0.1.1-rc.2); single-user product scope (multi-user stays ADR-gated); security stays on
(rule 5); throwaway key/cert/DB/token material only, nothing tracked (rules 4, 12). If a chosen
direction crosses a durable boundary (a protocol event or the authority model), it needs its own
ADR BEFORE implementation.
```
