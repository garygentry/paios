# Handoff — M7.2 COMPLETE (observability); MILESTONE 7 underway; M7.3 next

**Last updated:** 2026-08-21

## Current state

**Milestone 7 (pilot hardening) is underway on `codex/foundation` — M7.1 (service
management) and M7.2 (observability) are COMPLETE.** Milestones 0–6 remain complete (the M6
gate is MET). The next task, **M7.3 (resource governance)**, continues Milestone 7. Rule 13
does **not** apply until the M7 gate (M7.7) completes — continue in the **same
session/branch** across M7.x.

## What M7.2 built

**Key decision — a new package `@paios/observability` (rule 9 justified, the M6.4/M6.5/M5.2
reasoning).** Audit already exists at its enforcement points (`@paios/capability`
`AuditEntry`, `@paios/delegation-authorization` `DelegationAuditEntry`/`DelegationAuditTrail`)
and rebuildable session folds already exist in `@paios/projection-store`. M7.2 does **not**
re-implement any of them. It defines **one normalized, redaction-safe, node-owned
observability record** over the five dimensions (`node`/`session`/`task`/`policy`/`transport`)
and **three pure projections of the same record stream**, *composing* the existing
audit/lifecycle vocabularies. It is a distinct operational datum with an operator/SLO
consumer, not the UI-facing session projection — the M6.4/M6.5 boundary, not the M6.3/M6.6
same-datum one.

- **The record (`src/record.ts`).** `ObservabilityRecord` carries only opaque ids, the
  dimension/outcome enums, a bounded `code` (the source's own code carried through), a
  `correlationId` trace key, a per-correlation `seq`, and one instant — **no payload**. A
  strict parse fails any leak-shaped field closed.
- **Audit log (`foldAuditLog`).** A rebuildable, keyed-by-`recordId`, sorted, frozen
  `AuditLog` — the M6.5 `DelegationAuditTrail` shape generalized across sources;
  order-independent, idempotent, fail-closed `audit-conflict`/`capacity` (rules 4, 8).
- **Metrics (`projectMetrics`).** A bounded `MetricSnapshot`: total, by dimension, by
  outcome, a bounded sorted deny-code breakdown (with `denialsTruncated`), and the latest
  node lifecycle **phase gauge** — counts and enums only (rule 9).
- **Traces (`foldTrace`).** A correlation-scoped ordered `Trace` with per-step `elapsedMs`
  and total `durationMs` derived by **pure parse** of the record instants — a real causal
  trace without a backend (rule 8).
- **Normalizers (`src/normalize.ts`).** `fromCapabilityAudit`/`fromDelegationAudit`/
  `fromLifecycleRecord` compose the M2.6/M6.5/M7.1 sources in, each pinned by a **type-only
  compat assertion** (erased at build; `dist/index.js` imports only zod). Session/transport
  records the node emits directly.

## Artifacts changed

- **New package:** `@paios/observability` (`packages/observability/` — `package.json` with
  **type-only** `@paios/capability`/`@paios/delegation-authorization`/`@paios/service-lifecycle`
  deps + zod; `tsconfig.json`; `src/record.ts`, `src/audit.ts`, `src/metrics.ts`,
  `src/trace.ts`, `src/normalize.ts`, `src/index.ts`).
- **New test:** `tests/observability.test.ts` — an 11-test offline suite.
- **Lockfile:** `pnpm-lock.yaml` (adds the new workspace package; no dsh/version bump).
- **Docs:** `plans/m7.2-observability.md`; `reference/findings/M7.2-observability.md`;
  `ROADMAP.md` (M7.2 → done); `plans/README.md`; `packages/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M6.7, M7.1, plus the new M7.2 commit.

## Validation

- `pnpm test`: **42 files / 501 tests pass** (M7.1 baseline 41 / 490; +1 file / +11 tests,
  all in `observability`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all 28 private packages.
- `git diff --check`: clean. Active-change scan on the new package + test: no `createHash`,
  `node:fs`/`node:crypto`/`node:net`, `randomUUID`, `Math.random`, timer, argless
  `new Date()`/`Date.now()`, `process.*`, host path, socket, or dsh fork; `Date.parse` is a
  pure parse of a provided instant, not a clock read; the only secret-shaped literal is the
  synthetic `sk-live-DEADBEEF` sentinel the no-leak assertion proves absent.

## Next task (paste-ready prompt for M7.3 — CONTINUE in the SAME session on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 7 (pilot hardening) is
underway — M7.1 (service management) and M7.2 (observability) are COMPLETE. Milestones 0–6
are complete. 42 files / 501 tests pass. Continue with M7.3 — RESOURCE GOVERNANCE: "Durable
rate/token/tool/delegation budgets and backpressure." Rule 13 does NOT apply until the M7
gate (M7.7) — continue in the same session/branch.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M7.3 is a hardening task, so these govern: rule 4 (local
   authority stays local — budgets are node-owned enforcement, not centralized), rule 5
   (security stays on — budgets are a policy layer that fail closed when exhausted, never a
   convenience bypass), rule 8 (one source of truth — budget state is rebuildable from
   node-owned records), rule 9 (keep the system small — no cluster scheduler or global rate
   limiter; a bounded, node-owned budget contract), and rule 10 (evidence completes work).
   docs/security.md lists "Model, token, tool, and wake budgets" and "Cross-node delegation
   depth and fan-out" as separate policy dimensions, and the privilege-tier table's default
   postures are the backpressure baseline.
2. HANDOFF.md — current state; M7.1/M7.2 complete, M7.3 next.
3. ROADMAP.md — the Milestone 7 rows and the M7 gate ("sustained pilot operation with
   documented SLOs, recovery procedures, and no architecture change required for a third
   node or second UI workspace"). Read M7.4–M7.7 so M7.3's contract points at them.
4. docs/security.md (the privilege tiers + separate policy dimensions incl. budgets and
   delegation depth/fan-out) and docs/architecture/overview.md — where budgets belong. The
   M2.6 capability `usage-exhausted` deny code and M6.4/M6.5 delegation contracts are the
   enforcement seams M7.3 supplies budget state to.
5. The seams M7.3 builds on: @paios/capability (M2.6 tiers + the usage-exhausted deny),
   @paios/coordinator + @paios/delegation-authorization (M6.4/M6.5 delegation depth/fan-out),
   @paios/observability (M7.2 — budget consumption is an observable metric/audit dimension),
   and the M1.5 dynamic-coding-preset budget policy — M7.3 is the bounded, node-owned,
   rebuildable budget-accounting contract these consult, not a new scheduler.

FIRST ACTION: create plans/m7.3-resource-governance.md following plans/README.md's template
and the M7.1/M7.2 plan style. Decide: whether M7.3 is a new @paios/* package or a module on
an existing one (justify against rule 9 — the M6.3/M6.6 same-datum vs M6.4/M6.5/M5.2
new-package reasoning); the durable budget record + rebuildable accounting fold (the
M7.1/M7.2 node-owned-records precedent, rule 8); the budget dimensions (rate/token/tool/
delegation depth+fan-out) as bounded, fail-closed policies that yield an explicit
backpressure decision (reuse the M2.6 usage-exhausted vocabulary, rule 5); and the offline
acceptance (deterministic budget accounting, rebuildable, fail-closed exhaustion/backpressure
— no real clock, timer, rate limiter, or scheduler).

NON-GOALS (do not implement): a cluster scheduler, global/distributed rate limiter, or token
bucket service (rule 9); real clock/timer/network integration (model them as pure contracts
over injected seams, the M5.x discipline); M7.4 security review, M7.5 upgrade drill, M7.6
third-node, or M7.7 second-workspace; stock dsh HTTP exposure; forking/patching/vendoring
dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 8, 10, 11): write
reference/findings/M7.3-resource-governance.md; update ROADMAP.md (M7.3 → done),
plans/README.md, packages/README.md (if a new package), and HANDOFF.md; run pnpm typecheck,
pnpm build, pnpm test (baseline 42 files / 501 tests), git diff --check, and the
active-change credential/private-key/runtime/path scan. Commit with a conventional prefix
(e.g. node: or security:). Rule 13 does NOT apply (M7.3 is not the M7 gate) — continue in
the same session toward M7.4. DO NOT rewrite existing history; origin/codex/foundation is at
80c1c6e and the M3.4–M7.2 commits are the only unpushed commits above it.

Work only on M7.3 this session.
```
</content>
