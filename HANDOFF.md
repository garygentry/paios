# Handoff — M7.4 COMPLETE (security review); MILESTONE 7 underway; M7.5 next

**Last updated:** 2026-08-21

## Current state

**Milestone 7 (pilot hardening) is underway on `codex/foundation` — M7.1 (service
management), M7.2 (observability), M7.3 (resource governance), and M7.4 (security review)
are COMPLETE.** Milestones 0–6 remain complete (the M6 gate is MET). The next task, **M7.5
(upgrade drill)**, continues Milestone 7. Rule 13 does **not** apply until the M7 gate
(M7.7) completes — continue in the **same session/branch** across M7.x.

## What M7.4 built

**Key decision — an evidence task, no new surface (the M5.5/M5.6/M6.7 composition-proof
precedent).** Every `docs/security.md` threat already maps to a shipped, fail-closed seam;
M7.4 makes that defense **demonstrated evidence** (rule 10). `tests/security-review.test.ts`
is a 14-test, offline, threat-oriented suite composing **real seam instances**, one describe
per threat:

- **Coordinator over-reach** (M6.4/M6.5): `planDelegation` refuses `tier-too-broad`; the
  destination independently denies `scope-too-broad`/`audience-mismatch`/`peer-unrecognized`;
  an allow narrows to exactly the entity, binding the coordinator-formed request.
- **Repeated consequential command** (M2.5): identical retry ⇒ identical
  `canonicalCommandDigest`; conflicting reuse ⇒ distinct digest.
- **Wrong cert profile/audience + forged/expired metadata** (M2.3): `validateGatewayPeer`
  rejects `wrong-profile`/`wrong-audience`/`untrusted-issuer`/`credential-expired`.
- **Replayed pairing / substituted fingerprint** (M2.2): `invalid-state`/`fingerprint-mismatch`/
  `invalid-proof`; the proof never serializes.
- **Lost-device reuse** (M2.2): revoked device is `revoked`; monotonic revocation refuses a
  rolled-back epoch (`stale-revocation`).
- **Leak into projections** (M6.1/M6.2): a leak-shaped shared record fails the strict
  projection closed; the local path/exact byte size never cross.
- **Control-plane loss (recovery exercise)** (M3.6/M5.6 generalized over M7.1/M7.2/M7.3):
  with the control plane + in-memory managers discarded, the service registry, audit log,
  and budget ledger rebuild byte-identically from node-owned records.

Cross-referenced (proven in the seams' own suites): capability `grant-operation`/
`assertion-replay`/`approval-stale` (`tests/capability.test.ts`), M6.7 single-use approval.
A repeatable **secrets scan** over the tracked tree is recorded in the finding (clean —
synthetic redaction-rejection sentinels only). **No defense gap found.**

## Artifacts changed

- **New test:** `tests/security-review.test.ts` — a 14-test offline threat-scenario suite.
- **No `packages/` source change; no lockfile change** — a pure evidence/composition proof.
- **Docs:** `plans/m7.4-security-review.md`; `reference/findings/M7.4-security-review.md`;
  `ROADMAP.md` (M7.4 → done); `plans/README.md`; this handoff.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3); the
unpushed commits above it are M3.4–M6.7, M7.1, M7.2, M7.3, plus the new M7.4 commit.

## Validation

- `pnpm test`: **44 files / 525 tests pass** (M7.3 baseline 43 / 511; +1 file / +14 tests,
  all in `security-review`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all 28 private packages.
- `git diff --check`: clean. Active-change + whole-tree secrets scan: clean (synthetic
  redaction-rejection sentinels only — `/home/user/x`, `path.local.secret`, `10.0.0.4:8443`,
  each proven refused/never-crossed). No real network/TLS/OIDC/socket/clock — the transport
  suite drives only the pure `validate*` functions.

## Next task (paste-ready prompt for M7.5 — CONTINUE in the SAME session on `codex/foundation`)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 7 (pilot hardening) is
underway — M7.1 (service management), M7.2 (observability), M7.3 (resource governance), and
M7.4 (security review) are COMPLETE. Milestones 0–6 are complete. 44 files / 525 tests pass.
Continue with M7.5 — UPGRADE DRILL: "Next dsh pin upgrade through compatibility and vertical
tests." Rule 13 does NOT apply until the M7 gate (M7.7) — continue in the same session/branch.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M7.5 is THE deliberate-upgrade task, so rule 2 governs directly
   (dsh/Cordis/provider/protocol/client pins are deliberate; upgrades are roadmap tasks with
   compatibility and vertical integration evidence) alongside rule 1 (never fork/patch/vendor
   dsh — the upgrade goes through the @paios/* seam adapters, not a dsh patch) and rule 10
   (evidence completes work). The Toolchain note in AGENTS.md ("do not bump it as a side
   effect") means M7.5 is where a bump becomes a DELIBERATE, evidenced act — but only if a
   next pin actually exists to move to.
2. HANDOFF.md — current state; M7.1–M7.4 complete, M7.5 next.
3. ROADMAP.md — the Milestone 7 rows and the M7 gate ("...and a documented upgrade path").
   Read M7.6/M7.7 so M7.5's evidence points at them.
4. reference/findings/M1.1-dsh-seam-contract-inventory.md (the selected/tested public rc.6
   seam contracts — the exact surface an upgrade must re-verify) and the dsh version constants
   (@paios/node-core DSH_VERSION = '0.1.0-rc.6'; the root package.json dsh pin 0.1.0-rc.6 and
   the @deepseek-ai/* devDependencies). docs/execution.md's upgrade guidance if any.
5. The compatibility seam: @paios/protocol-test-kit (M2.7 conformance runner — the vertical
   check an upgraded node must still pass) and the ~40 dsh-client-* / dsh-* surfaces the
   packages depend on.

FIRST ACTION: create plans/m7.5-upgrade-drill.md following plans/README.md's template and
the M7.x plan style. Decide FIRST whether a next dsh pin actually EXISTS to move to
(check the installed @deepseek-ai/dsh version and whether a newer one is available); the
drill's shape depends on it:
  - If a newer pin exists: perform the bump as a DELIBERATE act (rule 2) — update the pin,
    re-run the M1.1 seam contract inventory tests + the M2.7 conformance runner + the full
    vertical suite, record the compatibility evidence, and note any adapter changes (rule 1:
    no dsh patch — only @paios/* compat adapters).
  - If NO newer pin exists yet (the likely case at rc.6): deliver the drill as a DOCUMENTED,
    REPEATABLE upgrade PROCEDURE + a compatibility CHECKLIST/GATE (the M0.5 secrets-scan-as-
    procedure precedent), plus a test/assertion that pins the current dsh version constants
    (so an accidental bump fails loudly) and re-verifies the M1.1 contract surface against the
    installed pin. The "documented upgrade path" the M7 gate requires is itself the
    deliverable.
Decide: whether M7.5 is a doc+evidence task or a real bump; the compatibility gate (which
seam contracts + the M2.7 conformance run must pass); and the version-pin guard (a test that
fails if the dsh pin drifts unexpectedly).

NON-GOALS (do not implement): forking/patching/vendoring dsh (rule 1); bumping Node/pnpm/
TypeScript/vitest or protocol schemas as a side effect (rule 2 — only a deliberate, evidenced
dsh pin move); M7.6 third-node or M7.7 second-workspace; stock dsh HTTP exposure; a real
network upgrade of a running node.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 2, 10, 11): write
reference/findings/M7.5-upgrade-drill.md; update ROADMAP.md (M7.5 → done), plans/README.md,
and HANDOFF.md; run pnpm typecheck, pnpm build, pnpm test (baseline 44 files / 525 tests),
git diff --check, and the active-change credential/private-key/runtime/path scan. Commit with
a foundation: or reference: prefix. Rule 13 does NOT apply (M7.5 is not the M7 gate) —
continue in the same session toward M7.6. DO NOT rewrite existing history;
origin/codex/foundation is at 80c1c6e and the M3.4–M7.4 commits are the only unpushed commits
above it.

Work only on M7.5 this session.
```
</content>
