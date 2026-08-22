# Handoff — Milestone 8 (real-deployment foundation) IN PROGRESS; **M8.2 COMPLETE**; next task is M8.3

**Last updated:** 2026-08-21

## Current state

**Milestones M0–M7 are COMPLETE** (all gates MET) and **Milestone 8 — real-deployment
foundation (ADR-0006) has BEGUN.** **M8.1** (two-node loopback handshake) and now **M8.2 —
Live enrollment + bounded turn — are DONE.** M8.2 is the **second real-I/O slice**: over the
M8.1 authenticated loopback transport, a second real process runs the real-I/O analogue of
the M5.5 step-1–6 flow against a **live dsh runtime** — a live enrollment, a durable session,
a real bounded turn (model stubbed), durable replay + a live tail, and a mid-turn
disconnect/reconnect the node survives autonomously.

M8 introduces **no** new architecture, package abstraction, or protocol surface (rule 9);
loopback/private only (rule 6); no dsh fork or side-effect pin move (rules 1, 2); single-user;
security on (rule 5).

Baseline: **49 files / 556 tests pass**; dsh `0.1.1-rc.2`; cordis `4.0.1`; 28 `@paios/*`
packages; toolchain unmoved.

## What this session did (M8.2)

**Zero product-code change** — a smoke harness + one real-I/O test (evidence task, rule 9):

1. **A real node process** (`tests/m8-harness/turn-node-process.ts`) stands up the **full
   M1.4 dsh runtime** — a live Cordis `Context` with `@deepseek-ai/dsh-session` + sqlite +
   `dsh-agent`/`dsh-agent-loop`/`dsh-llm`/`dsh-tools`/`dsh-system-prompt`/`dsh-settings` (the
   model **STUBBED** by a deterministic `LlmAdapter`) plus `@paios/node-core`,
   `@paios/workspace-catalog`, and `@paios/session-lifecycle`. It runs a **real M2.2
   `NodeEnrollment` ceremony over generated ed25519 key material** (an active `NodeIdentity`,
   real `sha256:` fingerprint) and listens on one loopback TLS 1.3 socket.
2. **A second real process — an ADR-0003 `service.gateway@1` client** — authenticates with the
   shipped `@paios/transport` `validateGatewayPeer` + `validateHandshake` (→ a **`service`**
   context; M8.1 was symmetric node↔node), its transmitted credential **bound to its live TLS
   leaf fingerprint**. Over that channel it: **creates a durable session**
   (`sessionLifecycle.create`, activation `live`); **drives one bounded turn** through the real
   agent loop (`followup`→`whenIdle`→`sessions.flush`), durably flushed; and **reads durable
   replay + a live tail** via the shipped `@paios/session-stream` `DshSessionStreamSource` +
   `SessionStreamService` (M2.4), one length-prefixed `session.events` frame at a time, with
   **no gap/duplicate**.
3. **Rule-3 autonomy proven against real I/O:** the gateway issues a turn `detach` then **drops
   the TLS socket**; the node **completes + durably records the turn with no client attached**
   (node-owned cursor `14 → 26`). A reconnecting gateway (fresh TLS + fresh stream) replays
   **exactly the missing suffix** from its last applied cursor (resumes at `14`, the applied
   prefix is not re-sent; coverage reaches `26`), then follows a **live tail** for a further
   turn (`26 → 38`).
4. **Fail-closed against real I/O (rules 5, 6):** a forged/untrusted-CA gateway is refused at
   the **TLS layer** (`unauthenticated`, socket destroyed); a CA-valid gateway whose leaf
   fingerprint ≠ the enrolled gateway's is refused at the **app layer** (`identity-mismatch`);
   `SessionStreamService` admission is deny-by-default. No key, cert byte, path, prompt/output,
   or address crosses a reported outcome.
5. **Real-vs-offline findings recorded** (`reference/findings/M8.2-*`): the bounded turn is real
   (only the model is stubbed — a real provider is M8.4); the M2.4 no-gap/dup guarantee is a
   **coverage-cursor** property, not event-seq contiguity (projected events are a sparse
   strictly-increasing subset — observed `[2,5,12,14]`); enrollment stays node-local with the
   operator-confirmation channel + real-X.509 binding out of scope (an adapter matter, not an
   ADR-0003/0004 boundary change); persistence is in-memory sqlite — **real restart durability
   is M8.3**.
6. **Throwaway key material** (TLS CA + node/gateway leaves + a rogue-CA leaf + the in-process
   ed25519 enrollment key) generated per run in an OS temp dir, used only in-process, removed on
   teardown — **nothing tracked** (rules 4, 12). The test skips cleanly on `EPERM`/`EACCES` or
   missing openssl (portable).

## Artifacts changed

- **New:** `plans/m8.2-live-enrollment-bounded-turn.md`;
  `tests/m8.2-live-enrollment-bounded-turn.test.ts`;
  `tests/m8-harness/turn-node-process.ts` (the real M8.2 node process);
  `reference/findings/M8.2-live-enrollment-bounded-turn.md`.
- **Updated:** `tests/m8-harness/throwaway-certs.mjs` (additive CA-signed `gateway` leaf;
  the M8.1 return shape is unchanged); `ROADMAP.md` (M8.2 → done); `plans/README.md`; this
  handoff.
- **No `packages/` source change**; no dsh dependency/pin/toolchain change. Reuses the M8.1
  harness spine (`register-ts.mjs` + `ts-hooks.mjs`) unchanged.

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M8.1) are pushed. This
session's M8.2 commit lands on top of `codex/foundation`.

## Validation

- `pnpm test`: **49 files / 556 tests pass** (was 48/554 — +1 file, +2 real-I/O tests). The
  M8.2 test runs where loopback sockets are permitted; skips on `EPERM`/missing openssl.
- `pnpm typecheck` (root `tsc` over `tests/**` + per-package) / `pnpm build`: green.
- `git diff --check` clean; no key/cert/`$DSH_HOME`/runtime/db added (secrets scan clean).

## Next task (paste-ready prompt for a FRESH session — begin M8.3)

```
The paios M0–M7 MVP roadmap on branch codex/foundation is COMPLETE, and Milestone 8
(real-deployment foundation, ADR-0006) has BEGUN. M8.1 (two-node loopback handshake) and M8.2
(live enrollment + bounded turn) are DONE: over a real mutually-authenticated loopback transport,
a service.gateway@1 client enrolls, opens a durable dsh session on a running node, drives one
bounded turn (model STUBBED) through the real dsh agent loop, and reads durable replay + a live
tail with no gap/duplicate — and the node completes + durably records a turn while the client is
disconnected, with the client reconnecting from its last applied cursor (reference/findings/
M8.2-live-enrollment-bounded-turn.md; tests/m8.2-live-enrollment-bounded-turn.test.ts +
tests/m8-harness/turn-node-process.ts). Baseline: 49 files / 556 tests pass; dsh 0.1.1-rc.2;
cordis 4.0.1; toolchain unmoved.

This session BEGINS M8.3 — Real restart recovery. Node state must survive a REAL process RESTART,
rebuilt from node-owned data — the real-I/O analogue of M3.6/M5.6: the same node process is
killed and a FRESH process re-opens FILE-BACKED sqlite persistence, and the session resumes from
its node-owned cursor with NO gap/duplicate against real persistence. M8.2 used in-memory sqlite
(durable within one process); M8.3 must use a real DB file in a throwaway $DSH_HOME-style temp dir
so the restart reads persisted state written by the prior process. M8 adds NO new architecture,
package abstraction, or protocol surface (rule 9).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. Especially rule 3 (node autonomy — admitted work survives client AND
   process loss), rule 6 (loopback/private only — no unauthenticated exposure, no stock dsh HTTP),
   rule 1 (no dsh fork/patch/vendor), rule 2 (no side-effect pin move — stays 0.1.1-rc.2), rule 5
   (security on), rule 8 (one source of truth — rebuild from node-owned data), rule 10 (evidence
   completes work), rule 12 (never commit keys/$DSH_HOME/session logs/runtime/db state).
2. HANDOFF.md — current state.
3. docs/decisions/0006-real-deployment-foundation.md — the governing decision and M8 boundaries
   (its Validation clause: "state survives a real process restart rebuilt from node-owned data").
4. ROADMAP.md Milestone 8 (M8.3 row + the gate). reference/findings/M8.2-* — the runtime this
   session builds on, especially divergence 4 (in-memory sqlite → M8.3 needs a file-backed DB)
   and the recorded real-vs-offline notes.
5. reference/findings/M5.6-* and M3.6-* (the offline restart/loss-recovery scenarios this slice
   now runs against real I/O), M2.4-* (durable replay/live-tail cursor contract), M1.4-* (session
   lifecycle: cold list/inspect via sessionPersistence.listSnapshots + resume; the fresh process
   cold-lists then resumes). tests/m8-harness/turn-node-process.ts is the real node process to
   extend/parameterize (reuse its TS module hook + throwaway-cert harness + full dsh runtime mount).

M8.3 ACCEPTANCE: a real node process drives a bounded turn to a durable cursor against a
FILE-BACKED sqlite DB, is then KILLED; a FRESH node process re-opens the SAME DB file and
rebuilds the node-owned session state (cold list/inspect + resume), and a client resumes the
session stream from its last applied cursor with NO gap/duplicate against the persisted suffix
(M2.4) — the real-I/O analogue of M3.6/M5.6. Any place a contract proven offline behaves
differently against real restart I/O is recorded. The smoke harness generates/rotates its own
THROWAWAY key material and DB in a temp $DSH_HOME — never commit keys, $DSH_HOME, session logs,
runtime state, or the DB. Record a reference/findings/M8.3-* finding (real restart behavior, real
persisted-suffix replay, real reconnect timing, any offline-vs-real-I/O divergence).

FIRST ACTION: write plans/m8.3-real-restart-recovery.md (objective, non-goals, dependencies/
contracts, files expected to change, test/acceptance strategy, security/mobile implications,
completion checklist) BEFORE non-trivial implementation. Then implement the smallest real
restart+resume+replay that satisfies the acceptance, and update ROADMAP.md (M8.3 → done),
plans/README.md, and HANDOFF.md.

NON-GOALS this session: a real model provider (that is M8.4 — keep the model STUBBED);
internet/public exposure or stock dsh HTTP (rule 6); multi-user separation; any new rule-9
abstraction; a dsh pin move (rule 2); forking/patching dsh (rule 1); rewriting completed history.
```
</content>
