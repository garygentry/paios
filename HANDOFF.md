# Handoff — Milestone 8 (real-deployment foundation) IN PROGRESS; **M8.3 COMPLETE**; next task is M8.4 (the M8 gate)

**Last updated:** 2026-08-22

## Current state

**Milestones M0–M7 are COMPLETE** (all gates MET) and **Milestone 8 — real-deployment
foundation (ADR-0006) is IN PROGRESS.** **M8.1** (two-node loopback handshake), **M8.2**
(live enrollment + bounded turn), and now **M8.3 — Real restart recovery — are DONE.** M8.3
is the **third real-I/O slice**: node state survives a **real process RESTART**, rebuilt from
node-owned data (the real-I/O analogue of M3.6/M5.6). A first real node process drives bounded
turns durably flushed to a **file-backed** sqlite DB, is then **SIGKILLed**, and a **fresh**
process re-opens the same DB file, autonomously rebuilds its session state (cold list/inspect
+ resume) with no client attached, and a client resumes the stream from its last applied
cursor with **no gap/duplicate** against the persisted suffix the dead process wrote.

M8 introduces **no** new architecture, package abstraction, or protocol surface (rule 9);
loopback/private only (rule 6); no dsh fork or side-effect pin move (rules 1, 2); single-user;
security on (rule 5). **M8.4 is the last M8 task and completes the milestone gate.**

Baseline: **50 files / 558 tests pass**; dsh `0.1.1-rc.2`; cordis `4.0.1`; 28 `@paios/*`
packages; toolchain unmoved.

## What this session did (M8.3)

**Zero product-code change** — the M8.2 harness parameterized + one real-I/O test (evidence
task, rule 9):

1. **File-backed durable turns (process A).** The M8.2 node process
   (`tests/m8-harness/turn-node-process.ts`) is extended **additively**: `sqlitePath` (already
   in its Config) now points at a real DB **file** (M8.2 passed `:memory:`); an optional
   `resumeOnStart` directive marks a fresh, post-restart process. Process A enrolls, admits a
   `service.gateway@1` client, creates a durable session, and drives turns (model **STUBBED**)
   durably flushed to the file: the client reads replay to **C1 = 14**; a second turn advances
   the node-owned cursor to **C2 = 26** the client does not consume.
2. **A real crash (SIGKILL) + autonomous rebuild (process B).** Process A is **SIGKILLed** (no
   graceful dispose; in-memory state discarded) and its exit awaited so the DB file is released.
   A **fresh** process B re-opens the **same DB file** and, **before any client and with no
   control plane** (rule 3, rule 8), rebuilds node-owned state: `sessionLifecycle.list()` →
   discoverable (activation `cold`); `inspect` → `cold`; the **crash-durable cursor read
   straight from the file = `26` = C2** (turn 2 survived the kill); `resume()` → activation
   `live`.
3. **Reconnect over the persisted suffix (M2.4).** The client reconnects to B (fresh TLS 1.3 +
   `validateGatewayPeer` + a fresh stream) with **afterSeq `14`** and replays **exactly** the
   missing suffix from the file A wrote before it died — first batch input cursor `14` (no
   duplicate), coverage chained to `27`, projected events `[16, 19, 24, 26]` (all in `(C1, C2]`,
   strictly increasing), **no gap/duplicate**. A further turn on B advances the durable cursor
   to **C3 = 40**, followed **live** (`[29, 32, 38, 40]`).
4. **Fresh-DB control + fail-closed.** A process on a fresh empty DB has an empty `list()` and
   an `unknown-session` `inspect`/`resume` — discoverability is genuinely from A's file. The
   M8.2 forged/mismatched-gateway refusals (TLS + app tiers) already cover the negative
   transport cases; M8.3 adds the **restart** axis, not new transport surface.
5. **Real-vs-offline finding recorded** (`reference/findings/M8.3-*`): `resume` appends **one**
   unprojected `session/end-seed` record (the M1.4 rehydration analogue of the `todo/write`
   create-seed at seq 0), advancing the durable end `C2 → C2+1 = 27`; it advances the coverage
   cursor but is **not** an M2.4 wire event (the M8.2 divergence-2 pattern) — so the
   crash-durable end is exactly C2 while the post-resume durable end is C2+1, and the client's
   reconnect chains coverage `14 → 27` with the projected list the sparse turn-2 subset.
   `DshSessionStreamSource` reads replay directly from the file, so replay survives the restart
   regardless of in-memory state; the live tail needs the `resume`.
6. **Throwaway key material AND DB** (TLS CA + node/gateway leaves + a rogue-CA leaf + the
   in-process ed25519 enrollment key + the sqlite DB **file**) generated per run in an OS temp
   dir, used only in-process, removed on teardown — **nothing tracked** (rules 4, 12). The test
   skips cleanly on `EPERM`/`EACCES` or missing openssl (portable).

## Artifacts changed

- **New:** `plans/m8.3-real-restart-recovery.md`;
  `tests/m8.3-real-restart-recovery.test.ts`;
  `reference/findings/M8.3-real-restart-recovery.md`.
- **Updated:** `tests/m8-harness/turn-node-process.ts` (additive: an optional `resumeOnStart`
  startup rebuild — `cold-list`/`cold-inspect`/`cold-cursor`/`resumed` bounded emits + a
  `persistedLastSeq` helper; the M8.2 create/turn/stream frame loop is unchanged, so **M8.2
  behavior is identical when `resumeOnStart` is unset**); `ROADMAP.md` (M8.3 → done);
  `plans/README.md`; this handoff.
- **No `packages/` source change**; no dsh dependency/pin/toolchain change. Reuses the
  M8.1/M8.2 harness spine (`register-ts.mjs` + `ts-hooks.mjs` + `throwaway-certs.mjs`)
  unchanged.

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M8.2) are pushed. This
session's M8.3 commit lands on top of `codex/foundation`.

## Validation

- `pnpm test`: **50 files / 558 tests pass** (was 49/556 — +1 file, +2 real-I/O tests). The
  M8.3 test runs where loopback sockets are permitted; skips on `EPERM`/missing openssl.
- `pnpm typecheck` (root `tsc` over `tests/**` + per-package) / `pnpm build`: green.
- `git diff --check` clean; no key/cert/`$DSH_HOME`/runtime/DB added (secrets scan clean).

## Next task (paste-ready prompt for a FRESH session — begin M8.4, the M8 gate)

```
The paios M0–M7 MVP roadmap on branch codex/foundation is COMPLETE, and Milestone 8
(real-deployment foundation, ADR-0006) is IN PROGRESS. M8.1 (two-node loopback handshake), M8.2
(live enrollment + bounded turn), and M8.3 (real restart recovery) are DONE: over a real
mutually-authenticated loopback transport, a service.gateway@1 client enrolls, opens a durable
dsh session on a running node, drives bounded turns (model STUBBED) through the real dsh agent
loop, and reads durable replay + a live tail with no gap/duplicate — the node completes/durably
records a turn while the client is disconnected AND survives a real process SIGKILL, with a fresh
process re-opening a FILE-BACKED sqlite DB, rebuilding node-owned session state (cold list/inspect
+ resume) autonomously, and the client resuming from its last applied cursor with no gap/duplicate
against the persisted suffix (reference/findings/M8.3-real-restart-recovery.md;
tests/m8.3-real-restart-recovery.test.ts + tests/m8-harness/turn-node-process.ts). Baseline: 50
files / 558 tests pass; dsh 0.1.1-rc.2; cordis 4.0.1; toolchain unmoved.

This session BEGINS M8.4 — Real model provider, the LAST M8 task and the M8 milestone GATE.
Replace the M8.2/M8.3 STUBBED model (the deterministic LlmAdapter) with ONE REAL model provider
behind the pinned-adapter boundary (vision principle 10 — providers are pinned adapters), and
drive a bounded turn END TO END through the real dsh agent loop so REAL model cost, latency, and
failure are observed and recorded. This is the first slice where a turn's model output is not
deterministic; keep the turn BOUNDED (maxTokens small, one turn) and the assertions robust to
non-deterministic content (assert the transport/runtime/persistence/stream invariants — a turn
advances the node-owned cursor, replay/live-tail chain with no gap/duplicate — NOT exact text).
M8 adds NO new architecture, package abstraction, or protocol surface (rule 9).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. Especially rule 2 (no side-effect pin move — dsh stays 0.1.1-rc.2; a
   provider-SDK dependency, if any, is a DELIBERATE, pinned choice recorded as such — prefer the
   provider's HTTP API over a new SDK dependency where practical), rule 1 (no dsh fork/patch/
   vendor), rule 4 (local authority stays local — the provider API KEY is read from the
   environment, never committed, never centralized), rule 5 (security on), rule 6 (loopback/
   private INBOUND only — a real provider is OUTBOUND egress to the provider API, which is
   allowed; do NOT add any inbound network exposure or stock dsh HTTP), rule 10 (evidence
   completes work), rule 12 (never commit credentials/keys/$DSH_HOME/session logs/runtime/db),
   rule 13 (M8.4 COMPLETES the M8 gate — at the end, recommend a fresh session and print a
   paste-ready prompt, preserved in HANDOFF.md).
2. HANDOFF.md — current state.
3. docs/decisions/0006-real-deployment-foundation.md — the governing decision and M8 boundaries
   ("a model call may be STUBBED for this first smoke — a real provider is a later M8 slice");
   ROADMAP.md Milestone 8 (M8.4 row + the GATE).
4. reference/findings/M8.3-*, M8.2-*, M8.1-* — the runtime this session builds on (the full M1.4
   dsh mount, the stubbed DeterministicAdapter to replace, the bounded-turn drive
   followup→whenIdle→flush, the M2.4 coverage-cursor property). docs/vision.md principle 10
   (pinned provider adapters).
5. tests/m8-harness/turn-node-process.ts is the real node process to extend/parameterize — its
   DeterministicAdapter (an @deepseek-ai/dsh-llm LlmAdapter subclass) is exactly the seam a real
   provider adapter replaces; reuse its TS module hook + throwaway-cert harness + full dsh runtime.

M8.4 ACCEPTANCE: a real node process drives ONE bounded turn end to end through the real dsh
agent loop against ONE REAL model provider (the model call actually leaves the process to the
provider API and returns), durably flushed; the turn advances the node-owned cursor and the
client reads durable replay + a live tail with no gap/duplicate (M2.4) exactly as M8.2/M8.3 —
proving the model seam is the only thing that changed. Real model cost/latency/failure are
observed and recorded (including at least one real failure mode — e.g. an auth/rate-limit/timeout
path — surfaced as a bounded outcome, never a leaked provider error body). The provider API key is
read from the ENVIRONMENT; the test SKIPS cleanly (like the openssl/EPERM skip) when the key is
absent, so the deterministic suite stays portable and CI-safe. A provider-adapter decision, if
durable, gets its own ADR. Record a reference/findings/M8.4-* finding (real cost/latency/failure,
the pinned-adapter boundary, any offline-vs-real-I/O divergence).

FIRST ACTION: write plans/m8.4-real-model-provider.md (objective, non-goals, dependencies/
contracts incl. the exact provider + how the key is supplied + the skip condition, files expected
to change, test/acceptance strategy robust to non-deterministic output, security/credential/
mobile implications, completion checklist) BEFORE non-trivial implementation. Then implement the
smallest real-provider bounded turn that satisfies the acceptance, and update ROADMAP.md (M8.4 →
done; the M8 GATE → MET), plans/README.md, and HANDOFF.md. Because M8.4 completes the M8 gate,
rule 13 applies: end by recommending a fresh session and printing a paste-ready prompt for
whatever comes after M8 (a post-M8 retrospective that revisits the "Beyond the MVP" tracks with
the running-pilot evidence M8 produced), preserved in HANDOFF.md.

NON-GOALS this session: internet/public INBOUND exposure or stock dsh HTTP (rule 6); multi-user
separation; any new rule-9 abstraction; a dsh pin move (rule 2 — dsh stays 0.1.1-rc.2); forking/
patching dsh (rule 1); rewriting completed history; a full provider abstraction layer over
multiple providers (ONE real provider is the slice; multi-provider is later and ADR-gated).
```
