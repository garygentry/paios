# Handoff — M4.1 complete (dsh client-extension spike); M4.2 next

**Last updated:** 2026-08-21

## Current state

**Milestone 4 (mobile-first application shell) is in progress on
`codex/foundation`.** M4.1 — the dsh client-extension spike — is **done**. It is a
documented spike (AGENTS.md rule 10): **no production code**, its output is a
decision that moved the UI/client boundary. M3 remains complete (all six tasks);
M4.1 is the first M4 task and the first engagement with the UI/client seams.

M4.1 is **not** a milestone gate, so a fresh session is optional; M4.2 can
continue here. The paste-ready prompt for M4.2 is at the bottom of this file.

## What M4.1 decided

Inventoried the ~40 installed rc.6 `@deepseek-ai/dsh-client-*` packages from their
READMEs and emitted `.d.ts` (version-qualified API truth) and fixed the
reuse/replace boundary for the mobile-first paios shell:

- **Reuse the composition kernel** — `dsh-client-web` (composition-free two-stage
  boot over `window.__DSH_BOOT__`, with the `BootSeams.loadBundle` transport
  override), `dsh-client-modules` (browser module table behind the cordis Loader's
  `internal` seam), the React-free/cordis-free `dsh-client-ui-slots` +
  `dsh-client-web-react` renderer, and `dsh-client-ui-primitives` (pure atoms).
- **Replace the wire** — `dsh-client-connection` (`ctx.connection`) is single-host,
  loopback-only, and by its own README **not authentication** (`dsh web
  --host 0.0.0.0` unsupported). Paios owns a multi-node connection/session service
  in its place and never speaks the stock wire remotely (rule 6, ADR-0003, M0.7).
- **Replace the session/workspace runtime** — `dsh-client-runtime`'s single Host
  stream + Host-born `session.create` (api-contracts v3) is re-implemented as a
  paios multi-node runtime that projects the M3 read models (`@paios/routing`,
  `session-directory`, `node-registry`, `connection-manager`, `projection-store`)
  and exposes a runtime-shaped standard kit (`useSession`/`useSessions`/
  `useWorkspaces`/`useProjection` + slot declarations).
- **Rebuild layout for mobile, adopt feature plugins selectively** —
  `dsh-client-ui-layout` owns the slot topology but proves **no** narrow-viewport
  case, so mobile is paios-owned (M4.3/M4.8); the conversation/sidebar/workspace/
  approval/theme/locale plugins depend on the runtime standard kit (not the wire)
  and are the presentation target adopted only where the paios runtime satisfies
  them and no loopback-privileged/single-host assumption blocks them.

The paios multi-node abstraction sits **exactly where `ctx.connection` +
`SessionRuntime` sit today** — beneath the slot system, above the transport — but
speaks the versioned paios node protocol through the ADR-0003 gateway relay.

## Artifacts changed (rule 10)

- **ADR-0005** `docs/decisions/0005-dsh-ui-composition.md` (accepted; index row
  flipped from pending).
- **Finding** `reference/findings/M4.1-dsh-client-extension-spike.md` (the
  version-qualified inventory + decision table).
- **Architecture** `docs/architecture/overview.md` — "Purpose-built UI
  applications" and "Dsh boundary" sharpened to name the reused seams and the
  replaced wire/runtime.
- **Plan** `plans/m4.1-dsh-client-extension-spike.md`; `plans/README.md`,
  `ROADMAP.md` (M4.1 → done), this handoff.

## Repository state to preserve

The completed history must not be rewritten. `origin/codex/foundation` is at
`80c1c6e` (M3.3); the unpushed commits above it are M3.4 (`a9657d9`), M3.5
(`0258020`), M3.6 (`be78fac`), and this M4.1 docs commit (run `git log --oneline`
for its hash). M4.1 adds no package, dependency, or lockfile change.

## Validation

- `pnpm test`: 20 files, 207 tests pass — unchanged (M4.1 adds no code).
- `pnpm typecheck` / `pnpm build`: unaffected; no source under `src/` or
  `packages/` changed.
- Active-change scan: the M4.1 change is docs/plan/finding/ADR only — no
  production code, no new package, no dependency or lockfile change, no
  credential, private key, portable path, runtime state, socket, or timer.

## Next task (paste-ready prompt for M4.2)

```
Continue the paios roadmap on branch codex/foundation. Milestone 3 is COMPLETE and
M4.1 (dsh client-extension spike) is DONE — its reuse/replace boundary is fixed in
docs/decisions/0005-dsh-ui-composition.md and
reference/findings/M4.1-dsh-client-extension-spike.md. Execute the next task:
M4.2 — Shared UI services.

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M4.2 builds the paios-owned client runtime, so rules 1
   (never fork/patch/vendor dsh; reuse client modules/UI slots over documented
   seams), 3 (node autonomy), 6 (no unauthenticated exposure; stock dsh wire stays
   loopback), 7 (mobile is an acceptance target), 8 (one source of truth; the UI is
   a projection consumer, not a second authority), and 9 (keep it small) are
   central. Also execution and commit conventions.
2. HANDOFF.md — current state; M4.1 done, M4.2 next.
3. ROADMAP.md — the M4.2 row ("Auth, node/session navigation, connection state,
   event projection, commands") and the Milestone 4 Outcome and Gate.
4. ADR-0005 (the composition boundary this task implements), ADR-0003 (gateway
   relay), ADR-0004 (identity), Finding M4.1, and docs/architecture/overview.md
   ("Purpose-built UI applications", "Dsh boundary", "MVP transport path").
5. The M3 read models the runtime projects: @paios/routing, @paios/session-directory,
   @paios/node-registry, @paios/connection-manager, @paios/projection-store, and
   @paios/protocol. The runtime is a projection consumer; it must not become a
   second source of truth.

WHAT M4.2 IS (per ADR-0005): the paios multi-node client runtime and its
standard kit — the layer that sits where dsh's ctx.connection + SessionRuntime sit,
but speaks the paios node protocol through the gateway relay, resolves the
authoritative node per session from the M3 read models, reconnects via
@paios/connection-manager, projects activity via @paios/projection-store, and
exposes a runtime-shaped standard kit (session/workspace/connection-state/event-
projection hooks + slot declarations) so the REUSED dsh composition kernel
(dsh-client-web boot, dsh-client-modules, dsh-client-ui-slots, dsh-client-web-react,
dsh-client-ui-primitives) and the adopted feature plugins compose above it. Decide,
plugin by plugin, which stock feature registrants adopt unmodified.

FIRST ACTION: create plans/m4.2-shared-ui-services.md following plans/README.md's
template and the style of the M3.x plans. Specify the runtime contract (the
standard-kit hooks and slot declarations paios must expose to satisfy the reused
plugins), the connection-state/auth/event-projection/command surfaces, how each
projects the M3 read models without becoming a second authority, and the mobile +
reconnect acceptance. Prefer a tested @paios/* contract over UI chrome this task.

NON-GOALS (do not implement): the responsive conversation UI (M4.3), device handoff
(M4.4), approval surface (M4.5), installable app (M4.6), notifications (M4.7),
accessibility matrix (M4.8); remote execution, delegation, scheduler, or event bus;
stock dsh HTTP exposure or any unauthenticated surface; forking/patching/vendoring
dsh; a toolchain bump. Keep the system small (rule 9).

EVIDENCE & CLOSE-OUT (AGENTS.md rules 10, 11): write
reference/findings/M4.2-shared-ui-services.md; update ROADMAP.md (M4.2 -> done),
plans/README.md, packages/README.md, and HANDOFF.md; run pnpm typecheck, pnpm
build, pnpm test (baseline 20 files / 207 tests), link checks, git diff --check,
and the active-change credential/private-key/runtime/path scan. Commit with a
conventional prefix (ui:/docs:). DO NOT rewrite existing history;
origin/codex/foundation is at 80c1c6e and the M3.4–M3.6 and M4.1 commits are the
only unpushed commits above it.

Work only on M4.2 this session.
```
