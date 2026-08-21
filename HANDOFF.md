# Handoff — M2.7 protocol test kit complete (M2 gate closed)

**Last updated:** 2026-08-20

## Current state

M2.7 is complete on `codex/foundation`, and with it the **M2 milestone gate is
met**. The branch began this task clean at the M2.6 commit `80f6219`
(`security: enforce destination-node capabilities`), which sits above
`origin/codex/foundation` at `6a30ae7`; the protected history through M2.6 was
preserved without rewriting or pushing. M2.7 is committed with a `protocol:`
prefix; resolve its hash from Git.

The new private `@paios/protocol-test-kit` package is a conformance kit — a
transport-agnostic IUT adapter seam, versioned deterministic offline vectors,
and a `runConformance` runner — usable against **any** node implementation of
the paios node protocol. It drives an implementation through the proven
M2.1–M2.6 contract and returns a frozen, redacted pass/fail report per behavior.

## Proven contract

- **IUT seam (`NodeProtocolAdapter`)** imports no `@paios/*` type. It speaks
  plain wire JSON: `transportContext(variant)`, `authorize(command, defect)`,
  `submit(...)`, `openStream(...)`, plus optional `mintTransportContext` and
  `validate`. Credential materialisation is delegated to the adapter so a
  non-`@paios` node can be certified without our signing scheme.
- **Vectors** are versioned (`PROTOCOL_TEST_KIT_VERSION`,
  `CONFORMANCE_VECTORS_VERSION`), deterministic, and offline: opaque synthetic
  IDs, timestamps from one injected clock, declared replay ranges and live
  scripts, and the eleven-defect capability sweep. No network, model,
  credential, or runtime state.
- **Behaviors asserted:** schema (M2.1: malformed ⇒ `invalid-request` and never
  echoed, version mismatch ⇒ `unsupported-version`, streamed events validate
  against `@paios/protocol`); transport binding (M2.3: bad context variants ⇒
  `unauthenticated` with no identity leak; freshness via real
  `validateGatewayPeer`); replay/live tail (M2.4: full replay and
  resume-from-revision with no gaps/duplicates, caught-up markers, bounded
  batches, `stale-cursor`/`cursor-ahead`); idempotency (M2.5: duplicate ⇒
  identical receipt, different-payload ⇒ `conflict`, stale `expectedEventSeq` ⇒
  conflict receipt, retry-after-completion ⇒ identical receipt); capability
  (M2.6: every defect collapses to one byte-identical `forbidden` value — no
  oracle — and authorization runs strictly before idempotency).
- **Report** is frozen with `{ kitVersion, vectorsVersion, nodeId, results[],
  summary, conformant }`. `detail` strings are built only from codes/enums/
  integers and pass a redaction guard; `conformant` is `failed === 0`; skips are
  surfaced, never silently passed.

The reference run (`tests/protocol-test-kit.test.ts`) wires the real
`@paios/{session-commands,session-stream,capability,transport,identity}` behind
the seam and proves the kit passes a conforming node with zero failures and zero
skips, fails five mutant nodes each on exactly the behavior they break, and
leaks no secret/signature/receipt payload in its report.

M2.7 adds no remote execution, UI, control plane, scheduler, event bus, agent
hierarchy, external model/credential/runtime state, or stock dsh HTTP exposure.
The kit depends only on `@paios/protocol` (the wire spec); all node
implementations are wired only in the reference test.

## Immediate next task

M2 is complete. Begin **Milestone 3 — thin control plane** with **M3.1 Node
registry** (see the paste-ready prompt below and in "Next session"). Per
AGENTS.md rule 13, start M3.1 in a fresh session.

## Repository state to preserve

The completed history beneath M2.7 is unchanged and must not be rewritten:

- `80f6219` `security: enforce destination-node capabilities` (M2.6)
- `8f47f25` `protocol: add idempotent session commands` (M2.5)
- `0e77579` `protocol: add durable session stream` (M2.4)
- `78a0559` `security: add authenticated transport` (M2.3)
- `38d908a` `identity: add enrollment state machine` (M2.2)
- `6a30ae7` `protocol: specify versioned node values` (M2.1, `origin` head)

M2.2 through M2.7 have not been pushed by this session; `origin/codex/foundation`
remains at `6a30ae7`.

## Validation

- `pnpm typecheck`: passes for root contracts and all twelve private packages
- `pnpm build`: passes for all private packages
- `pnpm test`: 14 files, 132 tests pass (M2.6 baseline was 13 / 125)
- Targeted M2.7 evidence: 1 file, 7 tests pass (conforming pass, five mutant
  fails, one skipped-surfacing case)
- Canonical/active Markdown links: all local targets resolve
- `git diff --check`: passes
- Active-change credential/private-key/runtime/path/raw-event/queue scan:
  passes; the only sensitive-looking strings are synthetic HMAC test secrets and
  a synthetic schema-leak sentinel in test fixtures; no private material,
  portable path, runtime state, or unbounded queue is tracked. The only lockfile
  change links the new `@paios/protocol-test-kit` workspace package with no
  dependency drift.

## Next session (paste-ready prompt for M3.1)

```
Continue the paios roadmap on branch codex/foundation. Execute the next task:
M3.1 — Node registry. This opens Milestone 3 (thin control plane).

ORIENT FIRST (in this order):
1. AGENTS.md — hard rules (especially rule 4 "local authority stays local",
   rule 8 "one source of truth per datum", rule 9 "keep the system small"),
   execution conventions, and commit conventions.
2. HANDOFF.md — current state; M2 is complete and its gate is met.
3. ROADMAP.md (M3.1 row + the M3 "Outcome" and "Gate" paragraphs) and
   plans/README.md ("Next plan").
4. docs/architecture/overview.md and docs/architecture/session-model.md — the
   control plane may CACHE but never DRIVE node/session lifecycle; every
   control-plane projection must be rebuildable from node data.
5. The M2 packages the registry will read from: @paios/identity (M2.2
   enrollment records), @paios/protocol (M2.1 node/workspace/session/capability
   descriptors), @paios/transport (M2.3 endpoints/credentials), and the
   @paios/protocol-test-kit conformance surface (M2.7).

WHAT M3.1 IS: a rebuildable node registry — a directory of enrollment records,
node endpoints, protocol/software versions, health, and advertised capabilities
— that is a PROJECTION of node-owned data, never an authority over it. A node
must keep operating and be directly reachable when the registry is absent,
stale, or rebuilt from scratch (AGENTS.md rules 3, 4, 8).

FIRST ACTION: create plans/m3.1-node-registry.md following plans/README.md's
template and the style of plans/m2.7-protocol-test-kit.md. BEFORE writing code,
specify in the plan:
- the registry record contract (versioned, bounded, redaction-safe; reuses the
  M2.1 descriptor and M2.2 identity schemas; carries source revisions so it is
  rebuildable and staleness is detectable)
- how a record is INGESTED from a node and how the whole directory is REBUILT
  from node data after total registry loss (no data the node does not own)
- query/list semantics (by node, capability, health) with bounds and
  fail-closed behavior on stale or missing sources
- the seam that keeps the registry a cache: node autonomy and direct session
  resumption must not depend on it (demonstrate with a registry-loss test)

NON-GOALS (do not implement): remote execution, routing/delegation authority,
the session directory (M3.2), connection manager (M3.3), projection store
(M3.4), routing API (M3.5), UI, scheduler, event bus, external
models/credentials/runtime state, or stock dsh HTTP exposure. Do not
fork/patch/vendor dsh internals. Do not bump the toolchain. Keep the system
small (AGENTS.md rule 9).

IMPLEMENTATION: likely a new private @paios/* package (e.g. @paios/node-registry)
exporting the record schema, an ingest/rebuild API, and bounded queries, with
deterministic offline tests including a rebuild-after-loss test proving the
directory reconstructs accurately from node data alone.

EVIDENCE & CLOSE-OUT (AGENTS.md rule 10):
- Write reference/findings/M3.1-node-registry.md
- Update ROADMAP.md (M3.1 -> done), plans/README.md, packages/README.md, and
  HANDOFF.md
- Run: pnpm typecheck, pnpm build, pnpm test (baseline is currently green:
  14 files / 132 tests). Run link checks, `git diff --check`, and the
  active-change credential/private-key/runtime/path/raw-event/queue scan.
- Commit with a conventional prefix (control: or protocol:). DO NOT rewrite or
  push existing history; M2.2–M2.7 remain unpushed local commits above
  origin/codex/foundation at 6a30ae7.

Work only on M3.1 this session.
```
