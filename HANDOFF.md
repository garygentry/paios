# Handoff — MILESTONE 5 COMPLETE (remote coding vertical slice); M6.1 next (new milestone)

**Last updated:** 2026-08-21

## Current state

**Milestone 5 (remote coding vertical slice) is COMPLETE on `codex/foundation`, and
the Milestone 5 gate is MET.** M5.1 (coding workspace plugin), M5.2 (worktree
lifecycle), M5.3 (coding tool policy), M5.4 (structured activity), M5.5 (mobile-to-
desktop scenario), and M5.6 (failure recovery) are **done**. Milestones 0–4 remain
complete. The M5 gate — "remote coding works as a coherent product flow, not a
collection of manual dsh commands" — is demonstrated by two integrated offline
scenarios: M5.5 (the clean six-step flow) and M5.6 (the same flow under faults).

**M5.6 completes a roadmap milestone GATE, so AGENTS.md rule 13 applies:** the
recommendation is to **continue in a new session** on the next milestone, **M6.1
(shared entity schema)**. The paste-ready M6.1 prompt is at the bottom of this file
and is the source of truth if context is lost.

## What M5.6 built

**Key decision — a composition proof under faults, not a new contract (rule 9).**
M5.6 hardens the same six-step flow M5.5 proved: where M5.5's disconnect was a
*clean* mid-turn handoff, M5.6's interruptions are *faults*. Like M3.6 and M5.5, it
lands as one deterministic, offline `tests/` file (`tests/failure-recovery.test.ts`)
wiring **real instances** of every seam. No source package changed.

**Key decision — the node's own durable artifacts are the recovery source of
truth (rules 3, 8).** A crash discards only in-memory control-plane/manager state;
the node-owned `WorktreeRecord[]`, projected events, and session descriptor cursor
survive. Recovery is a pure fold of those artifacts (`WorktreeManager.fromRecords`,
`projectActivitySummary`), byte-identical to pre-crash.

**Key decision — command idempotency expressed purely.** The sqlite-backed
`SessionCommandService` is not instantiated (it touches `node:sqlite`/`node:fs`);
the M2.5 property is asserted via the pure `canonicalCommandDigest` (identical for a
retry, distinct for a conflicting reuse) and typed closed/receipt values built
through the public `parseSessionCommandValue` schema.

The four interruptions and their explicit recoverable outcomes:

1. **Node crash/restart mid-turn** — the worktree registry and session projection
   rebuild byte-identically from node-owned records/events; the worktree is still
   `active` at the same `generation`, the same cursor, identical coding panels — no
   lost or re-done work.
2. **UI/control-plane loss during the turn** — node A advances its own order to the
   recorded result with every UI object discarded; a reconnecting device cold-
   replays with no gap/duplicate, byte-identical to a one-shot consumer.
3. **Command interruption/retry** — a retry has an identical `canonicalCommandDigest`
   (dedup ⇒ no duplicate message); a conflicting reuse of a spent `requestId` is an
   explicit `conflict`; an interrupt yields an explicit typed `interrupted`/
   `cancelled` closed value (never a silent hang); the folded order is unchanged.
4. **Worktree teardown failure** — `release` → `fail('remove-failed')` = explicit
   terminal `failed` with a bounded reason (no leaked git error); every coding tool
   then denies `worktree-inactive` (rule 5 — approval never rescues it); recovery is
   a fresh epoch (new `generation`) under the stable id that re-activates and re-
   admits tools; a crash-mid-`releasing` variant recovers as `releasing`, denied
   until finished.

## Artifacts changed

- **Additions** (no new package, rule 9): `tests/failure-recovery.test.ts` — the
  12-test integrated, deterministic, offline four-interruption scenario (a real
  `WorktreeManager` driven into `failed`/`releasing` + fresh epoch, a crash rebuild
  via `fromRecords`, pure command-digest idempotency, and typed closed/receipt
  outcomes over a `Device` replay harness).
- **Edits:** none to source/packages.
- **Docs:** `reference/findings/M5.6-failure-recovery.md`;
  `plans/m5.6-failure-recovery.md`; `plans/README.md`; `ROADMAP.md` (M5.6 → done,
  Milestone 5 gate MET); this handoff. `packages/README.md` unchanged (no new
  package). No lockfile change.

## Repository state to preserve

Do not rewrite completed history. `origin/codex/foundation` is at `80c1c6e` (M3.3);
the unpushed commits above it are M3.4–M3.6, M4.1–M4.8 (through `6ae9771`), the M4.8
handoff note (`219f20f`), M5.1 (`973c1df`), the M5.1 handoff note (`f8a6121`), M5.2
(`ec4163a`), the M5.2 handoff note (`c3a1bef`), M5.3 (`deb5f06`), the M5.3 handoff
note (`31d7cb8`), M5.4 (`02c2a7f`), the M5.4 handoff note (`74a9a0c`), M5.5
(`60a7e19`), the M5.5 handoff note (`8014209`), and M5.6 (this commit).

## Validation

- `pnpm test`: **33 files / 398 tests pass** (M5.5 baseline 32 / 386; +1 file / +12
  tests, all in `failure-recovery`).
- `pnpm typecheck` / `pnpm build`: pass for the root and all private packages; root
  `tsc` (which includes `tests/**/*.ts`) is clean.
- `git diff --check`: clean; no source/package/lockfile change (rule 9 — no new
  package). Active-change scan: no credential, private key, portable path, runtime
  state, socket, or timer; the only `sha256:`/secret/git-error-shaped literals are
  synthetic sentinels the no-leak assertions prove **absent** from every projection,
  record, and outcome.

## Next task (paste-ready prompt for M6.1 — start a NEW session)

```
Continue the paios roadmap on branch codex/foundation. MILESTONE 5 (remote coding
vertical slice) is COMPLETE — M5.1–M5.6 are all done and the M5 gate is MET (two
integrated offline scenarios: tests/mobile-to-desktop-scenario.test.ts for the clean
six-step flow, tests/failure-recovery.test.ts for the same flow under faults).
Milestones 0–4 are also complete. Begin MILESTONE 6 (shared knowledge and bounded
coordination) with its FIRST task: M6.1 — Shared entity schema ("Nodes, workspaces,
repos, services, projects, documents, provenance").

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules. M6.1 introduces the shared-knowledge data model, so rule
   8 (one source of truth per datum — shared records are authoritative WITH source
   provenance and rebuildable; local/sensitive host data stays local), rule 9 (keep
   the system small — no general vector platform; a schema/contract only, no engine),
   rule 4 (local authority stays local — the shared plane must not centralize node
   credentials, canonical logs, or repositories), rule 5 (security stays on), rule 10
   (evidence completes work), and rule 1 (no dsh fork/patch/vendor) all govern.
2. HANDOFF.md — current state; M5 complete, M6.1 next.
3. ROADMAP.md — the Milestone 6 rows (M6.1 Shared entity schema … through M6.7 MVP
   integration) and the Milestone 6 Gate ("the complete MVP demonstration passes on
   two nodes and two devices"). Read the whole M6 table so M6.1's schema leaves room
   for M6.2 publication, M6.3 search/freshness, M6.4 coordinator tools, M6.5
   destination authorization, and M6.6 revocation/deletion.
4. docs/architecture/overview.md (the "Shared knowledge plane" section) and
   docs/architecture/knowledge.md — the durable boundaries for shared knowledge,
   provenance, and what stays local by default. docs/mvp.md steps 7–10 are the flow
   M6 will ultimately complete (NOT M6.1 alone).
5. The seams M6.1 builds on / mirrors (reuse the discipline, do not rebuild): the
   M2.1 protocol schema style (@paios/protocol — versioned, bounded, redaction-aware,
   fail-closed), the M3.1 node-registry projection style (a node-owned source
   snapshot → a pure, rebuildable, order-independent projection keyed by source
   revision), and the M5.2 worktree-lifecycle rule-9 justification style (a NEW
   package is warranted only when a genuinely new datum/boundary emerges). Decide
   M6.1 as a PURE, DETERMINISTIC, OFFLINE contract — the shared entity schema
   (nodes, workspaces, repos, services, projects, documents) with PROVENANCE (source
   node, source revision, observed-at) and strict redaction/bounds — WITHOUT a real
   dsh runtime, database, network, socket, timer, embedding model, or toolchain bump.
   A new package (e.g. @paios/knowledge-schema or @paios/shared-entities) is likely
   the right home (rule 9 justified — a distinct shared-knowledge datum neither the
   node registry nor the session directory models); confirm the boundary and record
   the rationale before adding it.

FIRST ACTION: create plans/m6.1-shared-entity-schema.md following plans/README.md's
template and the M5.x plan style. Decide: the entity taxonomy and each entity's
bounded fields; how provenance is carried (source node + source revision +
observed-at) so every shared record is authoritative-with-provenance and rebuildable
(rule 8); what stays LOCAL and never enters the shared plane (credentials, canonical
logs, repositories, sensitive host data — rules 4, 8); the redaction stance (opaque
ids, no secret/host detail); where it lands (a new @paios/* package if the boundary
is genuinely new, with rationale); and the offline acceptance (schema parse/round-
trip, a pure rebuildable projection, order-independence, fail-closed, and no leak).

NON-GOALS (do not implement): M6.2–M6.7 (publication, search/freshness, coordinator
tools, destination authorization, revocation, MVP integration); any retrieval engine,
full-text index, embedding/vector store, or ingestion pipeline; a real database,
network, socket, or timer; cross-node delegation or remote execution; centralizing
node credentials/logs/repositories; stock dsh HTTP exposure; forking/patching/
vendoring dsh; a toolchain bump.

EVIDENCE & CLOSE-OUT (AGENTS.md rules 8, 5, 10, 11): write
reference/findings/M6.1-shared-entity-schema.md; update ROADMAP.md (M6.1 → done),
plans/README.md, packages/README.md (if a package lands), and HANDOFF.md; run pnpm
typecheck, pnpm build, pnpm test (baseline 33 files / 398 tests), link checks, git
diff --check, and the active-change credential/private-key/runtime/path scan. Commit
with a conventional prefix (knowledge:/docs: as fits). NOTE: M6.1 is NOT a milestone
gate, so rule 13 does not apply on its completion — continue through Milestone 6.
DO NOT rewrite existing history; origin/codex/foundation is at 80c1c6e and the
M3.4–M5.6 commits are the only unpushed commits above it.

Work only on M6.1 this session.
```
