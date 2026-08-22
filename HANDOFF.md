# Handoff — Milestone 8 (real-deployment foundation) IN PROGRESS; **M8.1 COMPLETE**; next task is M8.2

**Last updated:** 2026-08-21

## Current state

**Milestones M0–M7 are COMPLETE** (all gates MET) and **Milestone 8 — real-deployment
foundation (ADR-0006) has BEGUN.** **M8.1 — Two-node loopback handshake — is DONE:** the
**first real-I/O slice of the whole program**. Every M0–M7 proof was deterministic and
offline; M8.1 turns the offline-proven contracts into two **real, mutually authenticated
node processes** on the loopback boundary and observes their behavior.

M8 introduces **no** new architecture, package abstraction, or protocol surface (rule 9);
loopback/private only (rule 6); no dsh fork or side-effect pin move (rules 1, 2); single-user;
security on (rule 5).

Baseline: **48 files / 554 tests pass**; dsh `0.1.1-rc.2`; cordis `4.0.1`; 28 `@paios/*`
packages; toolchain unmoved.

## What this session did (M8.1)

**Zero product-code change** — a smoke harness + one real-I/O test (evidence task, rule 9):

1. **Two real, separate OS node processes** (`child_process.spawn`) each mount an **actual
   dsh runtime** (live Cordis `Context` + `@deepseek-ai/dsh-session` store +
   `dsh-session-persistence-sqlite`, the M1.1 mount) and `@paios/node-core`, then complete a
   **mutually authenticated `paios-node-protocol@1` handshake on loopback** (TLS 1.3,
   `requestCert`+`rejectUnauthorized`) using **only the shipped M2.3 `@paios/transport`
   validators** (`peerCertificateFingerprint`/`validateNodePeer`/`validateHandshake`/frames/
   `TransportTrustState`) over M2.2 identities + the M2.1 node value. Both directions
   authenticate at the paios app layer atop the TLS mutual cert-chain; the post-auth frame
   carries the **live** node value (`runtime.dshVersion = 0.1.1-rc.2` from `NodeCore.metadata`).
2. **Six adversary peers refused against real I/O:** `wrong-profile`/`wrong-audience`/
   `untrusted-issuer`/`credential-expired`/`identity-mismatch` at the **app** layer (mirroring
   M2.3/M7.4) + a forged/untrusted-CA leaf `unauthenticated` at the **TLS** layer
   (`tlsClientError`, socket destroyed). The transmitted credential is **bound to the live TLS
   leaf fingerprint** before validation, so a substituted/replayed credential fails closed.
3. **Real-vs-offline findings recorded** (`reference/findings/M8.1-*`): a two-tier (TLS + app)
   fail-closed path the offline proofs don't exercise; the `CertificateView` confirmed a bounded
   adapter over the real leaf (only the fingerprint is cert-derived); and the paios trust-root/
   revocation **not yet cryptographically bound to the X.509 CA** — an adapter/config matter,
   **not** an ADR-0003/0004 boundary change.
4. **Throwaway key material** (CA + node leaves + a rogue-CA leaf) generated per run via openssl
   in an OS temp dir, used in-process, removed on teardown — **nothing tracked** (rules 4, 12).
   The test skips cleanly on `EPERM`/`EACCES` or missing openssl (portable).

## Artifacts changed

- **New:** `plans/m8.1-two-node-loopback-handshake.md`;
  `tests/m8.1-two-node-loopback-handshake.test.ts`; `tests/m8-harness/`
  (`node-process.ts` — the real node process; `register-ts.mjs` + `ts-hooks.mjs` — the
  self-contained TS module hook so a child runs current source; `throwaway-certs.mjs`);
  `reference/findings/M8.1-two-node-loopback-handshake.md`.
- **Updated:** `ROADMAP.md` (M8.1 → done); `plans/README.md`; this handoff.
- **No `packages/` source change**; no dsh dependency/pin/toolchain change.

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits are pushed. This session's M8.1
commit lands on top of `codex/foundation`.

## Validation

- `pnpm test`: **48 files / 554 tests pass** (was 47/552 — +1 file, +2 real-I/O tests). The
  M8.1 test runs where loopback sockets are permitted; skips on `EPERM`/missing openssl.
- `pnpm typecheck` / `pnpm build`: green.
- `git diff --check` clean; no key/cert/`$DSH_HOME`/runtime/scratch added (secrets scan clean).

## Next task (paste-ready prompt for a FRESH session — begin M8.2)

```
The paios M0–M7 MVP roadmap on branch codex/foundation is COMPLETE, and Milestone 8
(real-deployment foundation, ADR-0006) has BEGUN. M8.1 — Two-node loopback handshake — is DONE:
two REAL, separate node processes complete a mutually authenticated paios-node-protocol@1
handshake on loopback over an actual dsh runtime, with wrong-profile/forged/expired peers refused
against real I/O (reference/findings/M8.1-two-node-loopback-handshake.md; tests/m8.1-two-node-
loopback-handshake.test.ts + tests/m8-harness/). Baseline: 48 files / 554 tests pass; dsh
0.1.1-rc.2; cordis 4.0.1; toolchain unmoved.

This session BEGINS M8.2 — Live enrollment + bounded turn. Building on the M8.1 authenticated
transport, a SECOND real process enrolls a node, opens a session, drives ONE bounded turn (model
call STUBBED for this slice — a real provider is M8.4), and reads DURABLE REPLAY + LIVE TAIL from
the running node — the real-I/O analogue of the M5.5 step-1–6 flow. Real reconnect-from-sequence
behavior (M2.4 cursor, no gap/duplicate) is exercised against real I/O and recorded. M8 adds NO
new architecture, package abstraction, or protocol surface (rule 9).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. Especially rule 6 (loopback/private only — no unauthenticated exposure,
   no stock dsh HTTP), rule 1 (no dsh fork/patch/vendor), rule 2 (no side-effect pin move — stays
   0.1.1-rc.2), rule 3 (node autonomy — admitted work survives client/control-plane loss), rule 5
   (security on), rule 10 (evidence completes work).
2. HANDOFF.md — current state.
3. docs/decisions/0006-real-deployment-foundation.md — the governing decision and M8 boundaries.
4. ROADMAP.md Milestone 8 (M8.2 row + the gate). reference/findings/M8.1-* — the handshake this
   session builds on, and its recorded real-vs-offline divergences.
5. reference/findings/M2.2-* (enrollment/identity), M2.4-* (durable replay/live tail cursor
   contract), M2.5-* (idempotent commands), M1.4-* (session lifecycle adapter), and M5.5-* (the
   offline step-1–6 scenario this slice now runs against real I/O). tests/m8-harness/node-process.ts
   is the real node process to extend (reuse its TS module hook + throwaway-cert harness).

M8.2 ACCEPTANCE: over the M8.1 authenticated loopback transport, a second REAL process performs a
live enrollment, opens a durable dsh session on the running node, drives ONE bounded turn (model
STUBBED), and reads durable replay + a live tail with NO gap/duplicate from the node-owned event
order (M2.4). A mid-turn disconnect + reconnect-from-sequence is exercised against REAL I/O and the
node keeps working while the client is gone (rule 3). The smoke harness generates/rotates its own
THROWAWAY key material — never commit keys, $DSH_HOME, session logs, or runtime state. Record a
reference/findings/M8.2-* finding (real enrollment/turn/replay behavior, real reconnect timing, any
offline-vs-real-I/O divergence).

FIRST ACTION: write plans/m8.2-live-enrollment-bounded-turn.md (objective, non-goals, dependencies/
contracts, files expected to change, test/acceptance strategy, security/mobile implications,
completion checklist) BEFORE non-trivial implementation. Then implement the smallest real
enrollment+turn+replay that satisfies the acceptance, and update ROADMAP.md (M8.2 → done),
plans/README.md, and HANDOFF.md.

NON-GOALS this session: a real model provider (that is M8.4 — M8.2 stubs the model); a real
process RESTART recovery (that is M8.3); internet/public exposure or stock dsh HTTP (rule 6);
multi-user separation; any new rule-9 abstraction; a dsh pin move (rule 2); forking/patching dsh
(rule 1); rewriting completed history.
```
