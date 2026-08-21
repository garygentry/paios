# Handoff — M7.1 COMPLETE (service management); MILESTONE 7 underway; M7.2 next

**Last updated:** 2026-08-21

## Current state

**Milestone 7 (pilot hardening) is underway on `codex/foundation` — M7.1 (service
management) is COMPLETE.** Milestones 0–6 remain complete (the M6 gate is MET). The next
task, **M7.2 (observability)**, continues Milestone 7. Rule 13 does **not** apply until
the M7 gate (M7.7) completes — continue in the **same session/branch** across M7.x.

## What M7.1 built

**Key decision — a new package `@paios/service-lifecycle` (rule 9 justified, the
M6.4/M6.5/M5.2 reasoning).** node-core (M1.2) is a *live cordis kernel* modeling only
`alive | stopping` node health; session-lifecycle (M1.4) is *dsh-coupled* session
create/dispose/resume. Neither models the *service's operational lifecycle* — a phase
machine, its records, reboot survival as a fold, and a log-retention policy — and the
**purity differs** (an offline pure contract vs a live cordis `Service`). That is the M5.2
(vs workspace-catalog) boundary, **not** the M6.3/M6.6 same-datum one. It is the
service-level generalization of M1.7's node autonomy: the node starts, becomes ready,
drains quiescently, and stops, and reconstructs its phase after a reboot from its own
records — all with the control plane offline (rule 3).

- **Phase machine (`src/registry.ts`, `src/manager.ts`).** `starting → ready → draining →
  stopped` (+ `failed`), idempotent transitions, a `generation` epoch bumped on each fresh
  `start` (the M5.2 fresh-epoch rule). A clean `stop` requires a prior `drain` (no
  abrupt-kill edge — `illegal-transition`) **and** a quiesced `QuiescenceProbe` seam
  (`not-quiesced`), reusing the M1.2 quiescent-disposal contract as a pure injected probe.
  The `ServiceLifecycle` manager **executes nothing** — each transition emits a node-owned
  record + an opaque `LifecyclePlan` (`boot`/`serve`/`drain`/`halt`/`abort`).
- **Reboot survival (`foldServiceLifecycle`/`ServiceLifecycle.fromRecords`).** A
  byte-identical, order-independent, fail-closed fold of node-owned records reconstructs
  the phase/generation/seq registry with nothing external (the M5.6/M3.6
  rebuildable-from-node-data precedent, rules 3, 8).
- **Health check (`src/health.ts`).** `projectServiceHealth` **extends** M1.2 bounded
  health with the operational `phase` — the kernel `state`/`issues` carried verbatim (id +
  code only), proven node-core's by a **type-only compat assertion** (a `@paios/node-core`
  type import, erased at build so `dist/index.js` imports only zod). It is a redaction-safe
  **read model, never a new wire endpoint** (the M5.4 node-owned-snapshot precedent, rule
  6); fail-closed `invalid-source`.
- **Log retention (`src/retention.ts`).** `planRetention` is a bounded, node-local
  retain/prune **decision** over the node's OWN log-segment metadata (opaque `segmentId`,
  bounded `kind`, `seq`, one instant, coarse `sizeUnits` — never a path/body) against a
  `RetentionPolicy` at an injected `now`. A decision, not a deletion (the node's log layer
  prunes); no centralized log platform (rule 9); no session-log copy (rule 4).

## Artifacts changed

- **New package:** `@paios/service-lifecycle` (`packages/service-lifecycle/` — `package.json`
  with a **type-only** `@paios/node-core` dep + zod; `tsconfig.json`; `src/identity.ts`,
  `src/registry.ts`, `src/health.ts`, `src/retention.ts`, `src/manager.ts`, `src/index.ts`).
- **New test:** `tests/service-lifecycle.test.ts` — an 18-test offline suite.
- **Lockfile:** `pnpm-lock.yaml` (adds the new workspace package; no dsh/version bump).
- **Docs:** `plans/m7.1-service-management.md`; `reference/findings/M7.1-service-management.md`;
  `ROADMAP.md` (M7.1 → done); `plans/README.md`; `packages/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M6.7, plus the new M7.1 commit.

## Validation

- `pnpm test`: **41 files / 490 tests pass** (M6.7 baseline 40 / 472; +1 file / +18 tests,
  all in `service-lifecycle`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all 27 private packages.
- `git diff --check`: clean. Active-change scan on the new package + test: no `createHash`,
  `node:fs`/`node:crypto`/`node:net`, `randomUUID`, `Math.random`, timer, argless
  `new Date()`/`Date.now()`, `process.*`, host path, socket, or dsh fork; the only
  secret-shaped literals are synthetic sentinels the no-leak / strict-parse assertions
  prove absent (`sk-live-DEADBEEF`, `/var/log/secret`).

## Next task (paste-ready prompt for M7.2 — CONTINUE in the SAME session on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 7 (pilot hardening) is
underway — M7.1 (service management) is COMPLETE (@paios/service-lifecycle: a pure,
deterministic, offline, node-owned phase machine + reboot-survival fold + health projection
extending M1.2 bounded health + node-local log retention; 41 files / 490 tests pass).
Milestones 0–6 are complete. Continue with M7.2 — OBSERVABILITY: "Metrics/traces/audit for
node, session, task, policy, and transport state." Rule 13 does NOT apply until the M7 gate
(M7.7) — continue in the same session/branch.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M7.2 is a hardening task, so these govern: rule 4 (local
   authority stays local — metrics/traces/audit are node-owned; do not centralize the
   canonical records), rule 6 (no unauthenticated exposure — no new metrics wire endpoint
   unless behind the authenticated transport), rule 8 (one source of truth — observability
   projections are rebuildable from node-owned records/events), rule 9 (keep the system
   small — no metrics/trace/log platform, no general telemetry bus; a bounded, node-owned,
   redaction-safe observability contract), and rule 10 (evidence completes work). The M7.1
   audit stance is the precedent: bounded, redaction-safe (ids/enums/codes/timestamps only,
   never a message/path/address/credential/log body), rebuildable, and never a new wire
   endpoint.
2. HANDOFF.md — current state; M7.1 complete, M7.2 next.
3. ROADMAP.md — the Milestone 7 rows and the M7 gate ("sustained pilot operation with
   documented SLOs, recovery procedures, and no architecture change required for a third
   node or second UI workspace"). Read M7.3–M7.7 so M7.2's contract points at them.
4. docs/security.md ("Audit": durable audit records cover enrollment, grants, approval
   decisions, elevated tool calls, cross-node delegation, cancellation, and policy refusal;
   records link to session events WITHOUT duplicating sensitive payloads) and
   docs/architecture/overview.md — where observability belongs. Reuse the M7.1
   redaction-safe read-model discipline and the M3.x rebuildable-projection precedent
   (foldActivitySummary/foldNotifications) rather than a new engine.
5. The seams M7.2 builds on: @paios/service-lifecycle (M7.1 phase/health), @paios/projection-store
   (M3.4/M4.7 rebuildable folds), @paios/delegation-authorization (M6.5 DelegationAuditTrail),
   @paios/capability (M2.6 audit-safe denials), and the M2.1 protocol event family — M7.2 is
   the bounded, node-owned observability projection over these, not a telemetry platform.

FIRST ACTION: create plans/m7.2-observability.md following plans/README.md's template and
the M7.1 plan style. Decide: whether M7.2 is a new @paios/* package or a module on an
existing one (justify against rule 9 — the M6.3/M6.6 same-datum vs M6.4/M6.5/M5.2
new-package reasoning; note @paios/delegation-authorization and @paios/capability already
own audit vocabularies, and @paios/projection-store already owns rebuildable folds); the
metrics/trace/audit record schema (bounded, redaction-safe, rebuildable — the M7.1 stance);
whether traces are node-owned spans or a projection of existing M2.1 events; and the offline
acceptance (deterministic, rebuildable projections, redaction-safe, fail-closed — no real
clock, timer, metrics backend, or trace exporter).

NON-GOALS (do not implement): a metrics/trace/log aggregation platform, a general telemetry
bus, or an OpenTelemetry exporter (rule 9); real clock/timer/network/socket/backend
integration (model them as pure contracts over injected seams, the M5.x discipline); M7.3
budgets, M7.4 security review, or M7.5 upgrade drill; stock dsh HTTP exposure;
forking/patching/vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 8, 10, 11): write
reference/findings/M7.2-observability.md; update ROADMAP.md (M7.2 → done), plans/README.md,
packages/README.md (if a new package), and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm
test (baseline 41 files / 490 tests), git diff --check, and the active-change
credential/private-key/runtime/path scan. Commit with a conventional prefix (e.g. node: or
control:). Rule 13 does NOT apply (M7.2 is not the M7 gate) — continue in the same session
toward M7.3. DO NOT rewrite existing history; origin/codex/foundation is at 80c1c6e and the
M3.4–M7.1 commits are the only unpushed commits above it.

Work only on M7.2 this session.
```
</content>
