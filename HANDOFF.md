# Handoff — Milestone 9 IN PROGRESS; **M9.2 (client half) DONE**; next candidate M9.3 (real OIDC user/device sessions)

**Last updated:** 2026-08-22

## Current state

**Milestones M0–M8 are COMPLETE**, the **post-M8 retrospective is DONE**, and **Milestone 9
(real-deployment continuation, ADR-0006 — no new ADR) is IN PROGRESS with M9.1 + M9.2 DONE.**

M9.2 delivered the **client half** the retrospective named as the largest concrete gap. M8
built and M9.1 made continuous the **server half** (a real node process serving
`paios-node-protocol@1` over loopback mTLS), but **no client half had ever driven a real
node** — every client-half package (`@paios/connection-manager` M3.3, `routing` M3.5,
`projection-store` M3.4, `ui-runtime` M4.2, `conversation` M4.3–M4.8) was proven only
**offline against fixtures**. M9.2 stands up the **real ADR-0003 gateway relay** between them
and a real node and drives the shipped client-half **for real** — the real-I/O analogue of
M3.3+M3.5+M4.2+M4.3, with **zero product-code change** (rule 9).

**What M9.2 proved against real I/O:** a standing **two-sided gateway relay**
(`tests/m9-harness/gateway-relay.ts`) — a **client-facing authenticated bearer web session**
+ a **node-facing mTLS `Gateway` peer** (one upstream per client session) — resolves
session→node via `resolveRoute`, forwards the node's M2.4 stream frames **verbatim** (peeking
only the coverage envelope), and holds **no canonical log or node credential** (ADR-0003). A
real client (`tests/m9-harness/web-client.ts`), wired from the shipped packages (the M4.4
`Device` wiring made real), connects through the relay, creates a session, drives a bounded
turn, and **folds the real node's events into `@paios/projection-store` for the first time**
(M8/M9.1 read only the replay *cursor*). The **mobile acceptance matrix re-enters over real
I/O (rule 7):** narrow-screen (`layoutFor` compact/expanded), a **real socket-drop reconnect**
(resume from the retained cursor, no gap/duplicate — a past-cursor batch refused fail-closed),
a node-autonomous **suspension** (a **detached** turn completes durably with the client gone —
rule 3), and **device-handoff** (a bounded `HandoffTicket` → a second device → a
**byte-identical** activity fold — M4.4). A wrong bearer and an unroutable session are refused
(rule 5).

**Key finding (real-vs-offline):** the relay is a **verbatim frame forwarder** holding no
log/credential; it dials **one 1:1 mTLS upstream per client session** (the node app-frame loop
is single-flight); and **catch-up-from-cursor** is the single client primitive (serving initial
load, reconnect, suspension-resume, and handoff). The first real event fold succeeds with **no
adapter** because both M2.4 session-stream and M3.4 projection-store consume the shared
`@paios/protocol` `ProtocolEvent`. These are **implementation realizations of
ADR-0003/0004/0005, not boundary changes.** Client-facing auth is a **single-user bearer** — the
explicit **M9.3/OIDC seam**.

Baseline: **53 files / 564 tests pass** (+3 skips: the M8.4 success axis + the M9.1 soak &
cost axes — all env-gated); dsh `0.1.1-rc.2` (M7.5 guard green); cordis `4.0.1`; 28
`@paios/*` packages (unchanged); toolchain unmoved. From the 52/561 (+3 skip) baseline: +1 test
file, +3 passing tests, skips unchanged.

## What this session did

1. **Confirmed the direction** (per the M9.1 handoff decision point): build the **client half
   (M9.2)** now, rather than accumulate more soak evidence.
2. **Wrote `plans/m9.2-gateway-relay-client-renderer.md`** (first action) — objective,
   non-goals, the shipped seams reused, key decisions, ordered steps, acceptance evidence.
3. **Wrote `tests/m9-harness/gateway-relay.ts`** — the standing two-sided ADR-0003 relay
   (client bearer web session + node mTLS upstream; routing; verbatim frame forwarding; the
   reconnect reconcile), and **`tests/m9-harness/web-client.ts`** — the real client wired from
   the shipped client-half packages, plus **`tests/m9-harness/snapshots.ts`** (shared M3
   source snapshots).
4. **Wrote `tests/m9.2-gateway-relay-client-renderer.test.ts`** — the deterministic real-I/O
   scenario (auth, turn, render at phone/desktop, real reconnect no-gap/dup, suspension
   catch-up, device-handoff byte-identity) + fail-closed negatives (wrong bearer, unroutable
   session).
5. **Wrote `reference/findings/M9.2-gateway-relay-client-renderer.md`** and updated `ROADMAP.md`
   (M9.2 done), `plans/README.md`, the plan checklist, and this handoff.

**No new ADR, `@paios/*` package, export, protocol event, dsh dependency, pin, or toolchain
change** (rules 1, 2, 9). M9.2 is an evidence/harness slice (the M8.1/M9.1 precedent): the
relay + client are harness composing shipped contracts, like the M9.1 supervisor.

## Artifacts changed

- **New:** `plans/m9.2-gateway-relay-client-renderer.md`; `tests/m9-harness/gateway-relay.ts`;
  `tests/m9-harness/web-client.ts`; `tests/m9-harness/snapshots.ts`;
  `tests/m9.2-gateway-relay-client-renderer.test.ts`;
  `reference/findings/M9.2-gateway-relay-client-renderer.md`.
- **Modified:** `ROADMAP.md`; `plans/README.md`; the M9.2 plan checklist; this handoff.
- **No `packages/` source, protocol, dsh dependency, pin, or toolchain change** (the M9.1
  supervisor + M8 node process are reused unchanged).

## Repository state to preserve

Do not rewrite completed history. Prior milestone commits (through M9.1) are on
`codex/foundation`. This session's M9.2 commit lands on top.

## Validation

- `pnpm test`: **53 files / 564 tests pass, 3 skipped** (the M8.4 success axis + M9.1 soak &
  cost — all env-gated). M8.1–M9.1 unaffected; M7.5 version guard green (dsh unmoved).
- `pnpm typecheck` (root `tsc` over `tests/**` + per-package) / `pnpm build`: green.
- `git diff --check` clean; no `.key`/`.crt`/`.csr`/`.db`/bearer/`$DSH_HOME`/runtime/scratch
  added; secrets scan of the active change clean (throwaway TLS + ed25519 + DB + bearer live
  only in an OS temp dir, removed on teardown; no bearer/body/fingerprint/address crosses any
  relayed frame, view, ticket, or summary).

## Next task — M9.3 (real OIDC user/device sessions) is the next candidate

M9.2 delivered the client half over a **single-user bearer** web session. The remaining M9
gap is **M9.3** — replacing that bearer seam with **real OIDC user sessions + revocable device
sessions** at the gateway (ADR-0004, already decided). It **implements an already-decided
contract**, not a new abstraction. If picking up M9.3, ORIENT and write `plans/m9.3-*.md`
before implementation. (M9.3, if it completes the M9 outcome — "the pilot runs continuously
and its client half exists, end to end" — may be the M9 gate; decide at completion whether
rule 13 applies.)

### Paste-ready prompt for a FRESH session (M9.3 — real OIDC user/device sessions)

```
The paios roadmap on branch codex/foundation is complete through M8, the post-M8 retrospective
is DONE, and Milestone 9 (real-deployment continuation, ADR-0006 — NO new ADR) is IN PROGRESS:
M9.1 (continuous standing pilot) and M9.2 (client half) are DONE. M9.2 stood up the real
ADR-0003 gateway relay — a two-sided relay (a client-facing authenticated BEARER web session +
a node-facing mTLS Gateway peer, one upstream per client session) between a real M8/M9 node and
the shipped client-half packages (@paios/connection-manager, routing, projection-store,
ui-runtime, conversation), driven over real loopback sockets, with the mobile matrix
(narrow-screen, a real socket-drop reconnect, a node-autonomous suspension, device-handoff)
re-proven over real I/O — zero product-code change. The relay forwards the node's M2.4 stream
frames verbatim and holds no canonical log or node credential (ADR-0003). Baseline: 53 files /
564 tests pass (+3 env-gated skips); dsh 0.1.1-rc.2; cordis 4.0.1; toolchain unmoved.

FIRST, DECIDE (do not default into building): is the highest-value next step to build M9.3
(REAL OIDC user + revocable device sessions, replacing M9.2's single-user bearer seam at the
gateway), or to deepen the M9.2 client half further first (e.g. more of the mobile matrix, a
second workspace surface, or the operator soak/cost axes)? The retrospective and the M9.2
finding point to M9.3 as the remaining concrete client-half gap (ADR-0004 is already decided).
Confirm the choice with the user, then proceed.

If picking up M9.3: ORIENT FIRST — (1) AGENTS.md hard rules (esp. rule 6 no unauthenticated
exposure, rule 4 local authority stays local / no centralized credentials, rule 5 security
stays on, rule 3 node autonomy, rule 7 MOBILE IS AN ACCEPTANCE TARGET — carry the device-session
matrix, rules 2/9/11/13); (2) HANDOFF.md; (3) docs/decisions/0004-identity-authentication.md
(OIDC Authorization-Code/PKCE users, mTLS nodes/services, node-local grants, revocable device
sessions — THE contract M9.3 implements), plus 0003 (the gateway relay carrying
caller/device/grant context) and 0006 (the deployment boundary this continues); (4) the M9.2
relay + client + the M8/M9.1 spine — tests/m9-harness/gateway-relay.ts (the BEARER seam M9.3
replaces), web-client.ts, supervisor.ts, tests/m8-harness/turn-node-process.ts, and
reference/findings/M9.2-* + M9.1-* + M8.1..M8.4-* (the real transport M9.3 authenticates); (5)
@paios/identity (M2.2 enrollment) and any user/device/session identity seams already shipped.
THEN write plans/m9.3-<slug>.md BEFORE implementation. Deliver one independently-verifiable
slice with real-I/O acceptance evidence under reference/findings/M9.3-*, carrying the mobile
device-session matrix (a revoked device is refused; a user session drop reconnects; rule 7).

HARD BOUNDARIES (unchanged): loopback/private only, no unauthenticated exposure (rule 6);
local authority stays local — no centralized node/user credentials for convenience (rule 4); no
new @paios/* abstraction or protocol surface without a measured need + ADR (rule 9); M9.3
IMPLEMENTS the already-decided ADR-0004 — it opens no new authority/protocol boundary without a
superseding ADR; no dsh fork/patch (rule 1); no side-effect dsh pin move (rule 2 — dsh stays
0.1.1-rc.2); single-user product scope stays as decided (multi-user separation stays
ADR-gated); security stays on (rule 5); throwaway key/cert/DB/token material only, nothing
tracked (rules 4, 12).
```
