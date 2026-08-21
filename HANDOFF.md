# Handoff — M7.3 COMPLETE (resource governance); MILESTONE 7 underway; M7.4 next

**Last updated:** 2026-08-21

## Current state

**Milestone 7 (pilot hardening) is underway on `codex/foundation` — M7.1 (service
management), M7.2 (observability), and M7.3 (resource governance) are COMPLETE.** Milestones
0–6 remain complete (the M6 gate is MET). The next task, **M7.4 (security review)**,
continues Milestone 7. Rule 13 does **not** apply until the M7 gate (M7.7) completes —
continue in the **same session/branch** across M7.x.

## What M7.3 built

**Key decision — a new package `@paios/resource-governance` (rule 9 justified, the
M6.4/M6.5/M5.2 reasoning).** The existing usage limits are in-flight and live
(`@paios/capability` counts uses per grant in memory; `@paios/dynamic-coding-preset` counts
tool calls live; `@paios/observability` is read-only). None owns a **durable, rebuildable,
multi-dimension budget ledger + a backpressure decision**. That is a distinct
enforcement-input datum — the M6.4/M6.5 boundary, not the M6.3/M6.6 same-datum one.

- **The record (`src/record.ts`).** `BudgetRecord` is a durable, node-owned, redaction-safe
  consumption event: `scopeId`, `dimension ∈ {rate, token, tool, delegation}`, `amount`,
  `seq`, `at` — **no payload**.
- **The ledger (`foldBudgetLedger`/`scopeLedger`).** A rebuildable per-scope `BudgetLedger`:
  cumulative token/tool/delegation totals (commutative) + a bounded recent rate window
  (policy-agnostic, so the fold needs no clock); order-independent, byte-identical on
  rebuild, fail-closed (rules 4, 8).
- **The decision (`evaluateBudget`).** Returned **as data** (the M6.5 pattern):
  `allow`/`throttle`/`exhausted`. A spent cumulative cap is `exhausted` carrying
  `code: 'usage-exhausted'` — the M2.6 map, pinned by a **type-only compat assertion** as a
  `CapabilityDenyCode` (erased at build; `dist/index.js` imports only zod), so the
  authorizer's deny path enforces it (rule 5). A full rate window (`maxRequests` in
  `windowMs`) is `throttle` with a `retryAfterMs` backpressure hint derived by pure
  comparison of the injected `now`; the window slides deterministically. An absent policy
  dimension is ungoverned.
- It **enforces nothing** — the capability authorizer / preset / coordinator remain the
  enforcement points; node-owned, never a wire endpoint (rule 6); no scheduler or
  distributed limiter (rule 9).

## Artifacts changed

- **New package:** `@paios/resource-governance` (`packages/resource-governance/` —
  `package.json` with a **type-only** `@paios/capability` dep + zod; `tsconfig.json`;
  `src/record.ts`, `src/policy.ts`, `src/ledger.ts`, `src/decision.ts`, `src/index.ts`).
- **New test:** `tests/resource-governance.test.ts` — a 10-test offline suite.
- **Lockfile:** `pnpm-lock.yaml` (adds the new workspace package; no dsh/version bump).
- **Docs:** `plans/m7.3-resource-governance.md`;
  `reference/findings/M7.3-resource-governance.md`; `ROADMAP.md` (M7.3 → done);
  `plans/README.md`; `packages/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M6.7, M7.1, M7.2, plus the new M7.3 commit.

## Validation

- `pnpm test`: **43 files / 511 tests pass** (M7.2 baseline 42 / 501; +1 file / +10 tests,
  all in `resource-governance`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all 29 private packages.
- `git diff --check`: clean. Active-change scan on the new package + test: no `createHash`,
  `node:fs`/`node:crypto`/`node:net`, `randomUUID`, `Math.random`, timer, argless
  `new Date()`/`Date.now()`, `process.*`, host path, socket, or dsh fork; `Date.parse` is a
  pure parse of a provided instant, not a clock read; the only secret-shaped literal is the
  synthetic `sk-live-DEADBEEF` sentinel the no-leak assertion proves absent.

## Next task (paste-ready prompt for M7.4 — CONTINUE in the SAME session on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 7 (pilot hardening) is
underway — M7.1 (service management), M7.2 (observability), and M7.3 (resource governance)
are COMPLETE. Milestones 0–6 are complete. 43 files / 511 tests pass. Continue with M7.4 —
SECURITY REVIEW: "Threat tests in docs/security.md; secrets scan and recovery exercise."
Rule 13 does NOT apply until the M7 gate (M7.7) — continue in the same session/branch.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M7.4 is the security-hardening task, so ALL of rules 4/5/6/8/9
   govern, and rule 10 (evidence completes work — the acceptance is the threat tests passing
   and a demonstrated recovery exercise). This is primarily a TEST/EVIDENCE task: it proves
   the shipped seams already defend docs/security.md's named threats, adding threat-scenario
   tests (the M5.5/M5.6/M6.7 integrated-scenario style) rather than new product surface
   unless a genuine gap is found.
2. HANDOFF.md — current state; M7.1–M7.3 complete, M7.4 next.
3. ROADMAP.md — the Milestone 7 rows and the M7 gate. Read M7.5–M7.7 so M7.4's evidence
   points at them.
4. docs/security.md — THE source: the "Threats the MVP must test" list (a malicious prompt/
   webhook seeking broader authority; a coordinator requesting outside its destination grant;
   a disconnected mobile repeating a consequential command; a node presenting stale/forged
   capability metadata; sensitive tool output leaking into shared projections/notifications;
   an expired approval replayed; the control plane unavailable/compromised; a pairing code
   replayed or its fingerprint substituted; a lost device reusing a session/grant; a peer/
   gateway presenting the wrong certificate profile or audience). Each maps to a shipped seam
   (M2.2/M2.3 enrollment/transport, M2.5 idempotency, M2.6 capability, M6.4/M6.5 delegation,
   M6.1/M6.3 redaction, M7.3 budgets) whose fail-closed behavior M7.4 demonstrates.
5. The seams under test: @paios/identity (M2.2), @paios/transport (M2.3), @paios/capability
   (M2.6), @paios/coordinator + @paios/delegation-authorization (M6.4/M6.5),
   @paios/shared-entities + @paios/knowledge-publication (M6.1/M6.3 redaction), and the M0.5
   sanitize/secrets-scan precedent.

FIRST ACTION: create plans/m7.4-security-review.md following plans/README.md's template and
the M7.x plan style. Decide: whether M7.4 is a NEW-SURFACE task or an EVIDENCE task (strongly
prefer evidence — a threat-scenario test suite proving each docs/security.md threat is
already defended, the M5.5/M5.6/M6.7 composition-proof precedent, no new package unless a gap
is found); the secrets-scan procedure over the active tree (the M0.5 precedent — an explicit,
repeatable scan, no tracked credential); and the recovery exercise (a deterministic offline
scenario: control-plane loss + node autonomy + rebuildable recovery, reusing the M3.6/M5.6
harness). If a genuine defense GAP surfaces, note it and close it minimally.

NON-GOALS (do not implement): real network/TLS/OIDC/mTLS handshakes, a real secrets vault, a
real CA, or penetration tooling (model threats as pure offline scenarios over the shipped
seams, the M5.x discipline); M7.5 upgrade drill, M7.6 third-node, or M7.7 second-workspace;
stock dsh HTTP exposure; forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 8, 10, 11): write
reference/findings/M7.4-security-review.md; update ROADMAP.md (M7.4 → done), plans/README.md,
packages/README.md (if changed), and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test
(baseline 43 files / 511 tests), git diff --check, and the active-change
credential/private-key/runtime/path scan. Commit with a security: prefix. Rule 13 does NOT
apply (M7.4 is not the M7 gate) — continue in the same session toward M7.5. DO NOT rewrite
existing history; origin/codex/foundation is at 80c1c6e and the M3.4–M7.3 commits are the
only unpushed commits above it.

Work only on M7.4 this session.
```
</content>
