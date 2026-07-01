# 01 — Architecture & Layout (deployment-interface)

> Feature: `deployment-interface` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> How the operator integration path is structured in the repository: the two new stdlib-only
> modules, the single additive change to `tools/memory.py`, the public export surface, the CLI
> `drive` surface, and the dependency graph. Types referenced here are defined in
> `00-core-definitions.md`; per-module behavior lives in `02`–`03`; seams in `04`.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-OP-01 | `drive` reachable as a `memory.py` subcommand (no new UI/stack) | 2, 5 |
| REQ-OP-02 | Importable `drive_task` seam | 4, 5 |
| REQ-CON-01 | Reuse substrate; new code is orchestration + thin client only | 1, 3 |
| REQ-TEST-01 | Hermetic default suite (stdlib-only, no socket) | 3, 6 |
| REQ-TEST-02 | Tests runnable via `testCommand` | 6 |
| REQ-DIR-01 | Windows/phone directional only, not built | 7 |
| REQ-DIR-02 | No single-machine lock-in (vault/conventions I/O only) | 1, 7 |
| REQ-SEC-03 | Credentials env-only, never persisted | 3 |

## 1. Design constraints

- **No new stack or bespoke UI (REQ-OP-01, pillar-5).** The interface remains the repository
  and the `tools/memory.py` CLI. This feature adds two sibling modules and *one* subcommand;
  it builds no server, no GUI, no web app.
- **Reuse over reimplementation (REQ-CON-01).** Recall (`mcp_vault_server`), routing
  (`model_routing`), audit + note-render (`memory`), and capture/verify (`memory`) are
  imported. New code is strictly orchestration (`operator_flow.py`) + the thin invocation
  client (`model_invocation.py`).
- **Flat `tools/` layout.** Single-file modules, no package `__init__.py`, matching
  `memory.py` / `model_routing.py` / `mcp_vault_server.py` (tech-spec §2). Each module uses
  the sibling-path shim (`00-core-definitions.md` §1).
- **Stdlib-only core path (REQ-TEST-01).** `urllib.request`, `json`, `argparse`, `unittest`,
  `dataclasses`, `enum`, `typing`. No third-party or provider-SDK dependency. `ANTHROPIC_API_KEY`
  (env) is read only on the opt-in live transport.
- **No single-machine lock-in (REQ-DIR-02).** All I/O is expressed against vault paths
  (`vault_root()/…`) and `tools/memory.py` surfaces; no absolute host path or machine-bound
  resource outside the vault is a precondition (§7).

## 2. Directory tree

Full tree of everything this feature adds or touches (▲ = new, ✎ = modified, · = unchanged
reused seam):

```
paios/
├── tools/
│   ├── memory.py                       ✎  +1 subparser block in build_parser() (§3)
│   ├── model_routing.py                ·  route / get_policy / types (reused, unchanged)
│   ├── mcp_vault_server.py             ·  handle_recall / RecallEnvelope (reused, unchanged)
│   ├── operator_flow.py                ▲  orchestration + drive_task() seam + Approver + cmd_drive
│   ├── model_invocation.py             ▲  thin injectable invocation client + transport + audit
│   ├── test_operator_flow.py           ▲  integrated flow, 5 REQ-UX checks, approval gates, DIR-02, SEC-05
│   └── test_model_invocation.py        ▲  gate re-check, fail-closed, injectable transport, audit, cred non-leak
├── knowledge/
│   ├── inbox/                          ·  capture target (REQ-UX-02, unchanged)
│   └── notes/                          ·  durable-write target (REQ-OP-07 persists here)
├── .cache/fts5/audit.log              ·  shared audit sink; gains op:"invoke" records (§3)
└── forge.config.json                   ·  typeCheckCommand / testCommand extended (§6)
```

No new directories are created by the feature at rest; `knowledge/notes/` is created lazily on
first durable write (`target.parent.mkdir(parents=True, exist_ok=True)`, `02-operator-flow.md` §5).

## 3. Module responsibilities

| Module | Responsibility | Imports (internal) | Egress? |
|---|---|---|---|
| `tools/operator_flow.py` (▲) | Driven-task orchestration (REQ-OP-01..07): recall → assemble → route → approve? → invoke → write?; owns the `Approver` boundary, prompt assembly, durable write, and the approval-stage `op:"invoke"` record. | `mcp_vault_server` (recall), `model_routing` (route/types), `memory` (tiers, note-render, audit), `model_invocation` (invoke) | never directly — delegates to `model_invocation` |
| `tools/model_invocation.py` (▲) | Thin injectable invocation client (REQ-INV-01..06): call-site egress re-check (fail-closed), transport seam, credential sourcing, per-invocation `op:"invoke"` record. | `model_routing` (`get_policy`, types), `memory` (audit writer, tiers) | yes — the **only** module that places bytes on the wire, via injected `Transport` |
| `tools/memory.py` (✎) | Adds one `sub.add_parser("drive", …).set_defaults(func=cmd_drive)` block; `cmd_drive` lazy-imports `operator_flow`. Otherwise unchanged. | — (lazy `operator_flow`) | no |

**Credential handling (REQ-SEC-03):** `ANTHROPIC_API_KEY` is read only inside
`model_invocation.invoke()`, lazily, after the egress re-check passes and only for an
actual-egress (`hosted`) transport (`03-model-invocation.md` §4). It is never persisted, never
logged, never placed in an exception message or the assembled prompt.

### 3.1 `memory.py` change detail (REQ-OP-01)

One additive block in `build_parser()` (`memory.py:3081`); dispatch in `main()`
(`memory.py:3160`) is unchanged (it dispatches via `args.func`):

```python
# in build_parser(), alongside the other sub.add_parser(...) blocks
p_drive = sub.add_parser("drive", help="Drive one task end-to-end: recall → route → invoke → write")
p_drive.add_argument("--task", required=True, help="Free-text task to drive")
p_drive.add_argument("--tier", required=True, choices=[t.value for t in SensitivityTier],
                     help="Caller-declared sensitivity tier (never inferred; REQ-OP-06)")
p_drive.add_argument("--task-type", required=True, choices=[t.value for t in TaskType],
                     help="Routing task type")
p_drive.add_argument("--recall-query", default=None, help="Recall query (defaults to --task)")
p_drive.add_argument("--yes", action="store_true",
                     help="Pre-authorize approvals this run (still per-action audited)")
p_drive.set_defaults(func=cmd_drive)   # cmd_drive lazy-imports operator_flow (§3)
```

`cmd_drive` is a thin wrapper — see `02-operator-flow.md` §2. `TaskType` is imported from
`model_routing` for the `choices=`; `SensitivityTier` is already available in `memory.py`.

## 4. Public export surface

Neither new module defines `__all__` today (nor do the siblings); public surface is the set of
non-underscore module-level names. The exports each consumer relies on:

### `operator_flow.py`

| Symbol | Kind | Consumed by |
|---|---|---|
| `drive_task(task, tier, task_type, *, recall_query=None, approver=None, transport=None) -> DriveResult` | function | agent harness (REQ-OP-02); `cmd_drive` |
| `cmd_drive(args) -> int` | function | `memory.py` `drive` subcommand (`args.func`) |
| `assemble_prompt(task, results) -> str` | function | tests (REQ-SEC-05); internal to the flow |
| `DriveResult` | dataclass | callers, tests |
| `ProposedWrite` | dataclass | invocation-result → write path, tests |
| `Approver` | Protocol | agent callers injecting their own approver |
| `CliApprover` | class | default CLI approver |
| `EgressApproval`, `WriteApproval` | dataclass | approver implementations |
| `OperatorFlowError` (+ `DriveInputError`, `RecallStageError`, `RouteRefusedError`, `ApprovalDeniedError`, `WriteRejectedError`) | exceptions | callers, tests |

### `model_invocation.py`

| Symbol | Kind | Consumed by |
|---|---|---|
| `invoke(decision, prompt, tier, *, transport=None, approved=False) -> InvocationResult` | function | `operator_flow` (step 5); tests |
| `Transport` | Protocol | fake transport (tests); `AnthropicHttpTransport` |
| `AnthropicHttpTransport` | class | opt-in live lane only |
| `InvocationResult` | dataclass | `operator_flow`, tests |
| `InvocationOutcome` | Enum | `operator_flow`, audit assertions |
| `InvocationError`, `EgressRefused` | exceptions | `operator_flow`, tests |

All type definitions live in `00-core-definitions.md`; this table only pins *where they are
exported from* and *who imports them*.

## 5. CLI surface & importable seam (REQ-OP-01, REQ-OP-02, REQ-OP-06, REQ-ERR-01)

```
python3 tools/memory.py drive \
    --task '<free-text task>' \
    --tier {open|sensitive|secret} \
    --task-type {codegen|summarize|reason|classify|extract|converse} \
    [--recall-query '<text>']   # defaults to --task
    [--yes]                     # pre-authorize approvals this run (still per-action audited)
```

- `--tier` / `--task-type` are **required** argparse `choices=` drawn from `SensitivityTier` /
  `TaskType`; an unknown/missing value is rejected by argparse before any recall/route
  (REQ-ERR-01, REQ-OP-06 — caller-declared, never inferred).
- The importable seam mirrors the CLI exactly and performs its **own** up-front validation so
  agent callers that bypass argparse (REQ-OP-02) reject malformed input identically
  (`02-operator-flow.md` §2):

```python
def drive_task(
    task: str,
    tier: SensitivityTier,
    task_type: TaskType,
    *,
    recall_query: str | None = None,
    approver: Approver | None = None,
    transport: Transport | None = None,
) -> DriveResult: ...
```

Agent callers bypass the CLI and call `drive_task` with their own `approver` / `transport`;
a non-interactive caller with no approver fails closed on any gated action (REQ-SEC-06).

## 6. Build, type-check & test integration

- **Type-check (`typeCheckCommand`):** both new modules and both test files are appended to the
  `py_compile` list in `forge.config.json` so a syntax/annotation error fails the check:

  ```
  python3 -m py_compile tools/memory.py tools/test_memory.py tools/test_recall.py \
      tools/semantic.py tools/test_semantic.py tools/mcp_vault_server.py \
      tools/test_mcp_vault_server.py tools/model_routing.py tools/test_model_routing.py \
      tools/operator_flow.py tools/test_operator_flow.py \
      tools/model_invocation.py tools/test_model_invocation.py
  ```

- **Tests (`testCommand`):** `python3 -m unittest discover -s tools -p 'test_*.py'` auto-discovers
  the two new `test_*.py` files (REQ-TEST-02). The default run is fully hermetic — no socket, no
  real egress (REQ-TEST-01); the live `AnthropicHttpTransport` lane is gated behind
  `PAIOS_LIVE_INVOKE` and skipped by default (`06-testing-strategy.md` §5).
- **No new runtime dependency** — stdlib only; nothing added to any requirements file.

## 7. Deployment & lock-in considerations (REQ-DIR-01, REQ-DIR-02)

- **REQ-DIR-01 (directional, not built):** Windows-desktop and phone surfaces are **not**
  implemented. No transport, client, or UI beyond the CLI + importable seam is added.
- **REQ-DIR-02 (no lock-in, checkable):** the entry point's inputs/outputs are expressed against
  vault paths (`vault_root()/"notes"`, `knowledge/inbox/`) and `memory.py` surfaces, holding no
  host-local-only precondition. This is asserted by relocating `PAIOS_REPO_ROOT` to a temp dir
  and confirming the flow runs with no absolute host path or machine-bound resource
  (`06-testing-strategy.md` §4). The reused audit sink (`.cache/fts5/audit.log`) and the vault
  are both repo-root-relative, so a later multi-surface client can reuse the same path unchanged.

## Dependency graph

```
memory.py (drive subparser, lazy) ──▶ operator_flow.drive_task
                                          │
             ┌────────────────────────────┼───────────────────────────────┐
             ▼                            ▼                                 ▼
 mcp_vault_server.handle_recall   model_routing.route / get_policy   model_invocation.invoke
 (RecallEnvelope, provenance)     (RoutingDecision, policy)                 │
             │                            │                                 ▼
             └──────────── memory (SensitivityTier, _render_note, slug, vault_root, _rotate_audit, _audit_path)
```

`operator_flow` depends on all three siblings + `model_invocation`; `model_invocation` depends
only on `model_routing` (policy re-check) + `memory` (audit writer, tiers). Neither sibling
depends on this feature except `memory.py`'s lazy subcommand import. Exact import paths and
verified line numbers are in `04-integration-points.md` §2.

## Dependencies

- `00-core-definitions.md` — all type/enum/error definitions referenced here.

## Verification

- [ ] `python3 tools/memory.py drive --help` lists `--task`, `--tier`, `--task-type`,
      `--recall-query`, `--yes`; `--tier`/`--task-type` reject unknown values via argparse.
- [ ] `import operator_flow; operator_flow.drive_task` and `import model_invocation;
      model_invocation.invoke` both resolve from a flat `tools/` run dir.
- [ ] `py_compile` over the extended list passes; `unittest discover` finds both new test files.
- [ ] The default `testCommand` run opens no socket and reads no `ANTHROPIC_API_KEY`.
- [ ] Grep confirms `memory.py` gained exactly one `add_parser("drive"…)` block and no other change.
