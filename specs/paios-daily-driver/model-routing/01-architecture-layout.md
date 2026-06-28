# 01 — Architecture & Layout (model-routing)

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> How the feature is structured in the project: the file layout, the public export surface,
> the policy-config file, the `forge.config.json` change, and the dependency graph. Type and
> error definitions live in `00-core-definitions.md` and are not repeated here.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-API-01 | `route` + `RoutingDecision` importable surface | 4 (public exports) |
| REQ-MAINT-01 | Dependency isolation / thin boundary | 2 (layout), 5 (dep graph) |
| REQ-MAINT-02 | Dimension set + gate stable; table volatile | 3 (config file), 5 |
| REQ-CFG-01 | External editable policy table | 3 (`routing_policy.json`) |
| REQ-AUDIT-03 | Reuse the existing audit log | 5 (memory.py seam) |
| C-7 | Volatile model market lives in config | 3 |

## 1. Module overview

model-routing is a **single-file** module following the flat `tools/` convention
(`memory.py`, `semantic.py`, `mcp_vault_server.py`). The router has **no provider SDK
dependency** in v1 (decide-only, C-3), so the REQ-MAINT-01 "thin boundary" is an *internal*
section of the module — the only external I/O surface is the JSON policy loader. There are no
packages and no `__init__.py`.

## 2. Directory tree

```
tools/
  model_routing.py        # route(), RoutingDecision, RouteTask, enums, errors,
                          #   policy load + cache, egress gate, _audit_route writer
  test_model_routing.py   # unittest — core lane + gated recall-integration lane (06)
  routing_policy.json     # external, editable policy table (REQ-CFG-01, 02-policy-config.md)
  memory.py               # UNCHANGED — routing imports _audit_path/_rotate_audit/SensitivityTier
  mcp_vault_server.py     # UNCHANGED — source of the RECALL_TOOL_NAME value the router mirrors
```

> **Single source file (`model_routing.py`).** All of `00`–`05`'s code lands in this one
> module: the dataclasses/enums/errors from `00`, the policy loader/validator from `02`, the
> routing engine from `03`, the egress gate from `04`, and the audit writer from `05`. The
> numbered spec docs are a *logical* decomposition of one physical module — they do not imply
> separate files (mirrors the sibling `mcp_vault_server.py`, which is one file across specs
> `00`–`04`).

Test files resolve siblings via the established pattern:

```python
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import model_routing  # noqa: E402
```

## 3. Policy config file (REQ-CFG-01, C-7, OQ-B)

The dimension→model default table lives in **external editable JSON**, not source:

- **Default path:** `tools/routing_policy.json` (shipped with a *real but minimal* default —
  at least one frontier model and one local fallback per the gate, REQ-CFG-01).
- **Override:** `$PAIOS_ROUTING_POLICY` (absolute path), mirroring the established
  `$PAIOS_REPO_ROOT` pattern (`00-core-definitions.md` §8, `POLICY_ENV_VAR`).
- **Load discipline:** loaded once and cached for the process lifetime; `route()` reads the
  in-memory table — **no per-call file I/O** on the hot path (REQ-PERF-01, TQ-4 → v1 leans
  process-lifetime cache, satisfying SC-6 across process restarts). Full loader + validation
  contract in `02-policy-config.md`.

The **dimension set and the egress gate are the stable contract**; the concrete table and
model choices are **volatile policy** changeable without touching enforcement code (REQ-MAINT-02,
C-7). Editing `routing_policy.json` changes the chosen model for a task class with **no code
change** (SC-6).

## 4. Public export surface (REQ-API-01, charter `exposes`)

`tools/model_routing.py` exposes an on-host, library-style surface importable by harnesses and
the MCP layer:

```python
from model_routing import (
    route,             # the decide-only entry point
    RoutingDecision,   # the single result type
    RouteTask,         # the typed input
    TaskType,          # closed task-type enum
    Outcome,           # routed | refused | needs_approval
    GateOutcome,       # allowed | blocked | needs_approval
    RoutingError,      # base error
    RouteInputError,   # malformed-call error (REQ-ERR-01)
    PolicyConfigError, # setup/config error (REQ-CFG-02)
)
# SensitivityTier is re-exported transitively from memory.py (the canonical owner) — callers
# may `from memory import SensitivityTier` or rely on the transitive re-export.
```

`__all__` in `model_routing.py` SHOULD list exactly these names plus `SensitivityTier`,
`RouteAuditRecord`, and the `RECALL_TOOL_NAME` / `REFUSAL_*` constants intended for callers.

> **Downstream consumer:** `deployment-interface` (the next epic member, depends on
> model-routing) consumes `route` + `RoutingDecision` as a library surface
> (`05-audit-and-integration.md` §5). No other in-progress feature writes this surface.

## 5. Dependency graph

```
                       ┌─────────────────────────┐
   harness / MCP /     │   model_routing.py      │
   deployment-interface│  route(), RoutingDecision│
        ──── import ──▶│  (decide-only, stdlib)   │
                       └───────────┬──────────────┘
                  import-only (read; no mutation)
            ┌──────────────────────┼───────────────────────┐
            ▼                      ▼                        ▼
   memory.SensitivityTier   memory._audit_path        routing_policy.json
   memory._audit_path       memory._rotate_audit      ($PAIOS_ROUTING_POLICY
   memory._rotate_audit     (shared audit.log)         override) — external,
   (memory.py UNCHANGED)    → .cache/fts5/audit.log    editable table
            │
            ▼
   RECALL_TOOL_NAME value mirrored from mcp_vault_server.py:113
   (local constant + drift-guard test — NOT a hard import; TQ-1, 05 §3)
```

- **External runtime deps:** none. Core router is stdlib-only (`dataclasses`, `enum`, `json`,
  `uuid`, `os`, `sys`, `pathlib`, `datetime`) — the REQ-MAINT-01 minimal-dependency bar that
  keeps the safety floor auditable in isolation. No provider SDK in v1.
- **Internal deps (import-only, no mutation):** `memory.py` (`SensitivityTier`, `_audit_path`,
  `_rotate_audit`); `mcp_vault_server.py` (the `RECALL_TOOL_NAME` *value*, mirrored locally —
  `05-audit-and-integration.md` §3).
- **Config:** `tools/routing_policy.json` (shipped default), `$PAIOS_ROUTING_POLICY` override.

## 6. Build / toolchain configuration

No build step (Python source, flat `tools/`). The only repo-config change is **additive** to
`forge.config.json`:

- **`typeCheckCommand`** is extended to compile the new files (matches the sibling pattern —
  the command is a `python3 -m py_compile <files>` list):

  ```
  ... tools/mcp_vault_server.py tools/test_mcp_vault_server.py \
      tools/model_routing.py tools/test_model_routing.py
  ```

- **`testCommand`** is **unchanged** — `python3 -m unittest discover -s tools -p 'test_*.py'`
  already discovers `test_model_routing.py`.

Both changes are additive and non-breaking (tech-spec §6.4).

## 7. Module internal organization (informative)

Suggested top-to-bottom order within `model_routing.py`, so the safety-critical pieces read in
dependency order:

1. Imports + constants (`00` §1, §8)
2. Enums: `TaskType`, `Outcome`, `GateOutcome` (`00` §2)
3. Error hierarchy: `RoutingError`, `RouteInputError`, `PolicyConfigError` (`00` §7)
4. Dataclasses: `RouteTask`, `RoutingDecision`, `RouteAuditRecord` (`00` §3–§5)
5. Policy loader + validator + process cache (`02-policy-config.md`)
6. Dimension projection + candidate selection (`03-routing-engine.md`)
7. Egress gate (`04-egress-gate.md`) — the unconditional last word over candidates
8. `_audit_route` writer (`05-audit-and-integration.md`)
9. `route()` — orchestrates 5→8 and returns a `RoutingDecision`

## Dependencies

- `00-core-definitions.md` — all types/enums/errors/constants referenced here.
- Upstream shipped modules `memory.py` (unchanged) and `mcp_vault_server.py` (unchanged, value
  source only).

## Verification

- [ ] `tools/model_routing.py`, `tools/test_model_routing.py`, `tools/routing_policy.json`
      exist; `memory.py` and `mcp_vault_server.py` are unmodified (`git diff` clean for them).
- [ ] `from model_routing import route, RoutingDecision, RouteTask, TaskType, Outcome,
      GateOutcome, RoutingError, RouteInputError, PolicyConfigError` succeeds.
- [ ] `forge.config.json` `typeCheckCommand` includes the two new files; `testCommand`
      unchanged and discovers `test_model_routing.py`.
- [ ] The module imports with the stdlib + `memory.py` only — no MCP/provider SDK required.
