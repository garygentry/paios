# Handoff — Milestone 9 IN PROGRESS; **M9.1 (continuous standing pilot) DONE**; next candidate M9.2 (client half)

**Last updated:** 2026-08-22

## Current state

**Milestones M0–M8 are COMPLETE**, the **post-M8 retrospective is DONE**, and **Milestone 9
(real-deployment continuation, ADR-0006 — no new ADR) is now IN PROGRESS with M9.1 DONE.**

M9.1 delivered the **continuous-operation evidence M8 could not produce.** M8's four
real-I/O slices were **ephemeral** (spawn → assert → teardown in seconds) and built only
the **server half**. M9.1 turns the ephemeral harness into a **standing, supervised node**:
a **real supervisor** (`tests/m9-harness/supervisor.ts`, harness — not a `@paios/*`
package) keeps a long-lived M8 node process up and drives the shipped **M7.1
`@paios/service-lifecycle`** contract for real — the real-I/O analogue of M7.1, as M8.3 was
of M3.6/M5.6, with **zero product-code change** (rule 9).

**What M9.1 proved against real I/O:** boot → `ready` (`projectServiceHealth`); reconnect
churn against one long-lived pid (bounded turns, replay-from-cursor, no gap/duplicate —
M2.4); a **repeated crash → respawn loop** (2× SIGKILL → `failed` → fresh generation on the
same file-backed DB via the M8.3 `resumeOnStart` rebuild — **extends** M8.3's one-shot); a
**compressed cert/enrollment rotation** (fresh throwaway CA/leaf epoch → re-establish,
durable session intact); and a **graceful drain → stop** (node exits 0; the M7.1
no-abrupt-kill edge asserted). Reboot survival folds byte-identically from node-owned
records (`foldServiceLifecycle` = `ServiceLifecycle.fromRecords`); retention is decided over
a **real** log-segment accrual.

**Key finding (real-vs-offline):** the lifecycle authority is realized as the node's
**local supervisor** — the only party that outlives a SIGKILLed process, holding **one**
`ServiceLifecycle` so the node-owned record `seq` stays contiguous/rebuildable. This is an
**implementation realization of M7.1, not an ADR-0003/0004 boundary change.** Cert rotation
is a **graceful restart-with-new-material** (the node reads TLS material at startup).

Baseline: **52 files / 561 tests pass** (+3 skips: the M8.4 success axis + the M9.1 soak &
cost axes — all env-gated); dsh `0.1.1-rc.2` (M7.5 guard green); cordis `4.0.1`; 28
`@paios/*` packages; toolchain unmoved. From the 51/559 (+1 skip) baseline: +1 test file,
+2 passing tests, +2 env-gated skips.

## What this session did

1. **Confirmed the direction with the user** (per the retrospective): pursue **M9.1
   continuous standing pilot** first (continuous-operation evidence before the client
   renderer).
2. **Wrote `plans/m9.1-continuous-standing-pilot.md`** (first action) — objective, non-goals,
   the shipped seams reused, key decisions, ordered steps, acceptance evidence.
3. **Extended `tests/m8-harness/turn-node-process.ts` additively** (harness, not a product
   package): bounded `health` (node-core `NodeHealthSnapshot`), `log-segment` (M7.1
   `LogSegmentRef` shape, per-process-nonce ids), and graceful `draining`/`stopped` SIGTERM
   signals — **inert for M8.1–M8.4** (they still pass).
4. **Wrote `tests/m9-harness/supervisor.ts`** — the supervisor: holds one `ServiceLifecycle`,
   spawns/kills/signals the real node, captures health + accrued segments, drives
   boot/churn/crash/respawn/rotate/drain-stop, folds reboot survival, plans retention. Plus a
   reusable `Gateway` client (the M8.4 shape).
5. **Wrote `tests/m9.1-continuous-standing-pilot.test.ts`** — the deterministic supervised
   scenario + a pure no-abrupt-kill guard + the duration-gated **soak** and key-gated
   **cost** axes.
6. **Wrote `reference/findings/M9.1-continuous-standing-pilot.md`** and updated `ROADMAP.md`
   (M9 → in progress, M9.1 done), `plans/README.md`, and this handoff.

**No new ADR, `@paios/*` package, export, protocol event, dsh dependency, pin, or toolchain
change** (rules 1, 2, 9). M9.1 is an evidence/harness slice (the M8.1/M8.3 precedent).

## Artifacts changed

- **New:** `plans/m9.1-continuous-standing-pilot.md`; `tests/m9-harness/supervisor.ts`;
  `tests/m9.1-continuous-standing-pilot.test.ts`;
  `reference/findings/M9.1-continuous-standing-pilot.md`.
- **Modified:** `tests/m8-harness/turn-node-process.ts` (additive harness emits);
  `ROADMAP.md`; `plans/README.md`; this handoff.
- **No `packages/` source, protocol, dsh dependency, pin, or toolchain change.**

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M8.4 + the post-M8
retrospective) are on `codex/foundation`. This session's M9.1 commit lands on top.

## Validation

- `pnpm test`: **52 files / 561 tests pass, 3 skipped** (the M8.4 success axis + M9.1 soak &
  cost — all env-gated). M8.1–M8.4 unaffected by the additive harness emits.
- `pnpm typecheck` (root `tsc` over `tests/**` + per-package) / `pnpm build`: green.
- `git diff --check` clean; no `.key`/`.crt`/`.csr`/`.db`/`$DSH_HOME`/runtime/scratch added;
  secrets scan of the active change clean (throwaway material lives only in an OS temp dir,
  regenerated per run and per rotation epoch, removed on teardown).

## Next task — M9.2 (the client half) is the next candidate

M9.1 delivered continuous-operation evidence; the remaining M9 gap is the **client half**
(M9.2/M9.3), **implementing already-decided contracts** (ADR-0003/0004/0005), not a new
abstraction. **First DECIDE:** confirm the client renderer is the highest-value next step vs.
accumulating more standing-pilot/soak evidence (run the M9.1 soak/cost axes over a longer
window). Then, if picking up M9.2, ORIENT and write `plans/m9.2-*.md` before implementation.

### Paste-ready prompt for a FRESH session (M9.2 — the client half)

```
The paios roadmap on branch codex/foundation is complete through M8, the post-M8
retrospective is DONE, and Milestone 9 (real-deployment continuation, ADR-0006 — NO new ADR)
is IN PROGRESS: M9.1 (continuous standing pilot) is DONE. M9.1 proved the shipped M7.1
@paios/service-lifecycle contract runs for real under a real supervisor (a long-lived M8 node
across reconnect churn, a repeated crash→respawn loop, a cert/enrollment rotation, and a
graceful drain→stop; reboot survival folded from node-owned records; retention over a real
accrual) — the real-I/O analogue of M7.1, zero product-code change. Baseline: 52 files / 561
tests pass (+3 env-gated skips: M8.4 success axis, M9.1 soak & cost); dsh 0.1.1-rc.2; cordis
4.0.1; toolchain unmoved.

FIRST, DECIDE (do not default into building): is the highest-value next step to build the
CLIENT HALF (M9.2) now, or to accumulate more continuous-operation evidence first by running
the M9.1 soak/cost axes over a longer window (PAIOS_M91_SOAK_MS / DEEPSEEK_API_KEY against
tests/m9.1-continuous-standing-pilot.test.ts)? The retrospective and M9.1 finding point to the
client half as the remaining concrete gap. Confirm the choice with the user, then proceed.

If picking up M9.2 (the client half): ORIENT FIRST — (1) AGENTS.md hard rules (esp. rule 6 no
unauthenticated exposure, rule 3 node autonomy, rule 7 MOBILE IS AN ACCEPTANCE TARGET — M9.2 is
where the mobile matrix is re-entered, rule 9 keep-it-small, rules 2/11/13); (2) HANDOFF.md;
(3) docs/decisions/0003-ui-node-transport.md (the gateway-relayed transport), 0004 (OIDC
users/devices), 0005 (dsh UI composition), and 0006 (the deployment boundary this continues);
(4) the M9.1 supervisor + M8 spine — tests/m9-harness/supervisor.ts,
tests/m8-harness/turn-node-process.ts, reference/findings/M9.1-* and M8.1..M8.4-* (the real-I/O
transport the client half connects to); (5) the shipped UI packages M9.2 renders — @paios/ui-runtime
(M4.2), @paios/conversation (M4.3–M4.8), and the M5.x coding surfaces — plus M4.1/ADR-0005 (the dsh
composition kernel reuse). THEN write plans/m9.2-<slug>.md BEFORE implementation. Deliver one
independently-verifiable slice with real-I/O acceptance evidence under reference/findings/M9.2-*,
and DEFINE + TEST the mobile matrix (narrow-screen, reconnect, suspension, device-handoff) for the
real renderer (rule 7).

HARD BOUNDARIES (unchanged): loopback/private only, no unauthenticated exposure (rule 6); no new
@paios/* abstraction or protocol surface without a measured need + ADR (rule 9); the client half
IMPLEMENTS already-decided contracts (ADR-0003/0004/0005) — it opens no new authority/protocol
boundary without a superseding ADR; no dsh fork/patch (rule 1); no side-effect dsh pin move (rule 2
— dsh stays 0.1.1-rc.2); single-user (multi-user stays ADR-gated); security stays on (rule 5);
throwaway key/cert/DB material only, nothing tracked (rules 4, 12).
```
