# 04 — Integration Points (deployment-interface)

> Feature: `deployment-interface` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> This document is the **seam map**: every existing substrate surface this feature imports, the
> EXACT verified signature (with `file:line`) of each, the direction of the dependency, the data
> that crosses each boundary, and the contract notes an implementer must honor. It also pins the
> **single additive edit** to `tools/memory.py` and reproduces the tech-spec §6 migration/conflict
> analysis and its WARNING.
>
> All type/enum/error shapes referenced here are defined in `00-core-definitions.md`; the module
> layout and export surface are in `01-architecture-layout.md`. Per-module behavior lives in
> `02-operator-flow.md` (orchestration) and `03-model-invocation.md` (invocation client). This
> document does **not** redefine any shape — it pins where each is imported from and what its
> contract is at the boundary.

## Purpose & scope

`deployment-interface` builds **no new capability**; it is orchestration (`operator_flow.py`) plus
a thin invocation client (`model_invocation.py`) that compose four already-shipped substrate
surfaces (REQ-CON-01): recall (`mcp_vault_server`), routing (`model_routing`), and tiers /
audit-writer / note-render / CLI-parser (`memory`). This document is the authoritative record of
those seams so an implementer wires against the **real, current** exports rather than guessing.

Scope of this document:
- The **integration map** (§1) — every boundary, its direction, and what crosses it.
- **Per-seam contracts** (§2) — exact import statement + verified signature (`file:line`) +
  data-flow + contract note, one subsection each.
- The **`memory.py` modification** (§3) — the one additive `build_parser()` block, lazy import,
  unchanged dispatch.
- **Migration / conflict considerations** (§4) — reproduced from tech-spec §6, including the
  `notes_dir()`-absence WARNING.
- **Adapter/bridge code** (§5) — the sibling-path shim; nothing beyond it.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-OP-01 | `drive` reachable as a `memory.py` subcommand (parser seam) | 2.8, 3 |
| REQ-OP-02 | Importable `drive_task` seam; reverse dep from agent harness | 1, 3 |
| REQ-OP-04 | Recall via `mcp_vault_server.handle_recall` (not raw grep), provenance preserved | 2.1, 2.5 |
| REQ-OP-05 | Route through `model_routing.route`; one `RoutingDecision` | 2.2, 2.9 |
| REQ-INV-02 | Honor the routing decision; never re-select the model | 2.2, 2.3 |
| REQ-INV-03 | Call-site egress re-check via `get_policy()` / `ModelEntry` flags | 2.3 |
| REQ-CON-01 | Reuse recall/route/audit/note-render surfaces, not reimplement | 1, all of 2 |
| REQ-SEC-02 | Reuse canonical `memory.SensitivityTier` | 2.4 |
| OQ-C | `op:"invoke"` audit record via reused `_audit_path`/`_rotate_audit` | 2.6 |

## 1. Integration map

Every boundary this feature crosses, with direction. "Depends-on" = this feature imports the
surface; "Depended-upon-by" = an external caller imports this feature.

| Boundary | Direction | Surface (from → to) | What crosses (types / tokens) |
|---|---|---|---|
| Recall | depends-on | `operator_flow` → `mcp_vault_server.handle_recall` | out: `query`, `scope`; in: `RecallEnvelope` (`list[RecallResult]`, `degraded`, `count`); errors: `VaultServerError` subclasses |
| Route | depends-on | `operator_flow` → `model_routing.route` | out: `RouteTask`, `tier`, `approved_model`; in: `RoutingDecision`; token: `RECALL_TOOL_NAME` |
| Route policy | depends-on | `model_invocation` → `model_routing.get_policy` | in: `Policy.model_index` → `ModelEntry.{hosted,trusted,enabled}` |
| Tiers | depends-on | both new modules → `memory.SensitivityTier` | the canonical tier enum (imported, never redefined) |
| Recall shape | depends-on (type) | `operator_flow` → `memory.RecallResult` | `.path` provenance; 9-key `TypedDict`, **no** `sensitivity` field |
| Audit writer | depends-on | `model_invocation` + `operator_flow` → `memory._audit_path` / `_rotate_audit` | appends one `op:"invoke"` JSONL line to shared `audit.log` |
| Note render | depends-on | `operator_flow` → `memory._render_note` / `slug` / `vault_root` | durable-note text + `knowledge/notes/` path |
| CLI parser | depended-upon-by | `memory.build_parser` → `operator_flow.cmd_drive` | one additive subparser; `func=cmd_drive` default |
| Enums / token | depends-on (type) | both new modules → `model_routing.TaskType` / `Outcome` / `RECALL_TOOL_NAME` | task construction, outcome branching, required-tool token |
| Invocation client | internal | `operator_flow` → `model_invocation.invoke` | `RoutingDecision`, prompt, tier → `InvocationResult` |

**Reverse dependencies (who imports this feature).** Only two callers, both at the `operator_flow`
seam — no substrate module takes a hard dependency on the feature:

1. **`tools/memory.py`** imports `operator_flow` **lazily**, inside `cmd_drive`, only when the
   `drive` subcommand runs (§3). This keeps unrelated `memory.py` commands free of the heavier
   import graph and avoids an import cycle (`operator_flow` imports `memory`).
2. **The agent harness** calls `operator_flow.drive_task(...)` **directly** (REQ-OP-02), bypassing
   argparse entirely, with its own injected `approver` / `transport`. It exercises the identical
   path as the CLI (`02-operator-flow.md` §2).

`model_invocation` is imported only by `operator_flow` (step 5 of the pipeline) and by its own
test module. No sibling substrate module imports either new file.

## 2. Per-integration-point contracts

Each subsection gives the **exact** import statement, the verified signature as read from source
(with `file:line`), the data-flow across the boundary, and the contract note an implementer must
honor. Line numbers were read from the current tree at spec time; the `## Verification` checklist
re-confirms each at implementation time.

### 2.1 Recall — `mcp_vault_server.handle_recall` (REQ-OP-04, REQ-CON-01)

```python
from mcp_vault_server import handle_recall, RecallEnvelope
```

Verified signature (`tools/mcp_vault_server.py:485`):

```python
def handle_recall(
    *,
    query: "str | None" = None,
    tag: "str | None" = None,
    type: "str | None" = None,
    status: "str | None" = None,
    scope: "list[str] | None" = None,
    limit: "int | None" = None,
) -> RecallEnvelope:
```

`RecallEnvelope` (`tools/mcp_vault_server.py:81`) is a `TypedDict`:

```python
class RecallEnvelope(TypedDict):
    results: list[RecallResult]   # the 9-key projection (§2.5)
    degraded: bool                # True == lexical-only
    count: int                    # results returned (post-limit slice)
```

**Data flow.** `operator_flow` calls, keyword-only:

```python
envelope = handle_recall(query=recall_query, scope=["inbox", "notes", "archive"])
results = envelope["results"]          # list[RecallResult] — provenance via .path (§2.5)
degraded = envelope["degraded"]        # passed through with a note, not a hard failure
```

`handle_recall` applies its own scope validation, defense-in-depth path re-check, and writes its
own `op:"mcp-recall"` audit record — the feature never re-implements recall or grep (REQ-OP-04
forbids substituting a raw file grep). The returned `results` feed `assemble_prompt`
(`02-operator-flow.md` §3), each preserving its source note via `.path`.

**Contract notes:**
- **Keyword-only.** All parameters are keyword-only (`*,`). The feature passes `query=` and
  `scope=` only; `tag`/`type`/`status`/`limit` are left at their defaults.
- **Scope ⊆ `{inbox, notes, archive}`.** `scope` is a `list[str]`; passing a value outside the
  vault's known folders is rejected by the server layer (`ScopeRejectedError`). The feature passes
  exactly `["inbox", "notes", "archive"]`.
- **Errors.** `handle_recall` may raise `ToolInputError`, `ScopeRejectedError`, or
  `ToolUnavailableError` — all subclasses of `VaultServerError`
  (`tools/mcp_vault_server.py:48/58/64/70`). `operator_flow` catches `VaultServerError` and maps
  it to `RecallStageError` (`00-core-definitions.md` §6.1), surfacing the reason (REQ-ERR-01/02).
- **`degraded=True` is not an error** — a lexical-only envelope is passed through with a note;
  recall degradation never blocks the flow.

Import statement:

```python
from mcp_vault_server import handle_recall, RecallEnvelope     # mcp_vault_server.py:485, :81
```

### 2.2 Router — `model_routing.route` (REQ-OP-05, REQ-INV-02)

```python
from model_routing import route, RouteTask, RoutingDecision
```

Verified signature (`tools/model_routing.py:807`):

```python
def route(
    task: RouteTask,
    tier: object,
    *,
    approved_model: str | None = None,
    exclude: frozenset[str] = frozenset(),
) -> RoutingDecision:
```

`RouteTask` (`tools/model_routing.py:92`):

```python
@dataclass(frozen=True)
class RouteTask:
    task_type: TaskType
    requires_tools: frozenset[str] = frozenset()
    context_budget: int | None = None
    cost_budget: float | None = None
    latency_budget_ms: int | None = None
    eval_history: dict | None = None
```

`RoutingDecision` (`tools/model_routing.py:105`) — fields the feature reads:

```python
@dataclass(frozen=True)
class RoutingDecision:
    outcome: Outcome
    chosen_model: str | None
    candidate_model: str | None
    tier: SensitivityTier
    task_type: TaskType
    gate: GateOutcome
    rationale: str
    dimensions: dict
    corr_id: str                      # join key for the op:"invoke" record (OQ-C)
    ts: str
    refusal_reason: str | None = None
```

**Data flow.**

```python
task = RouteTask(task_type=task_type, requires_tools=frozenset({RECALL_TOOL_NAME}))
decision = route(task, tier)                    # writes exactly one op:"route" record itself
# on NEEDS_APPROVAL + approval:
decision = route(task, tier, approved_model=decision.candidate_model)
```

**Contract notes:**
- **Authoritative model selection (REQ-OP-05, REQ-INV-02).** `route` is the sole selector; the
  model is never hardcoded. `decision.chosen_model` is carried verbatim into `invoke`.
- **`chosen_model` usable only when `outcome is Outcome.ROUTED`.** For `REFUSED` /
  `NEEDS_APPROVAL`, `chosen_model` is not an egress target — the call-site re-check (§2.3) enforces
  this independently.
- **Exactly one route record.** `route` writes its own `op:"route"` audit line; the feature never
  writes a route record. The companion `op:"invoke"` record (§2.6) joins to it by `corr_id`.
- **Approval hand-back.** On `NEEDS_APPROVAL` and operator approval, re-call with
  `approved_model=decision.candidate_model`; if the re-call is not `ROUTED`, treat as a surfaced
  `RouteRefusedError` (`02-operator-flow.md` §3, tech-spec §3.3).
- **`tier` param is typed `object`.** `route` fails closed on a bad tier (records + SECRET); it
  raises `RouteInputError` only for a structurally malformed `RouteTask`, which the feature never
  constructs.

Import statement:

```python
from model_routing import route, RouteTask, RoutingDecision     # model_routing.py:807, :92, :105
```

### 2.3 Router policy — `model_routing.get_policy` (REQ-INV-03, call-site re-check)

```python
from model_routing import get_policy
```

Verified signature (`tools/model_routing.py:405`):

```python
def get_policy(*, force_reload: bool = False) -> Policy:
```

`Policy.model_index` (`tools/model_routing.py:172`) maps model id → `ModelEntry`
(`tools/model_routing.py:144`):

```python
@dataclass(frozen=True)
class ModelEntry:
    id: str          # :147
    hosted: bool     # :148
    trusted: bool    # :149
    tools: bool      # :150
    enabled: bool    # :151
```

> NOTE: `ModelEntry` is at `tools/model_routing.py:144` with fields `id` :147, `hosted` :148,
> `trusted` :149, `tools` :150, `enabled` :151 — matching the tech-spec §3.5 citation. The three
> flags the re-check reads (`hosted`, `trusted`, `enabled`) are all present and public on
> `class ModelEntry`. Re-confirm exact lines at implementation time (the seam, not the line, is
> the contract).

**Data flow.** `model_invocation._egress_permitted` re-derives the egress verdict independently of
the passed `RoutingDecision` (fail-closed, REQ-INV-03, `03-model-invocation.md` §3):

```python
entry = get_policy().model_index.get(decision.chosen_model)
if entry is None or not entry.enabled:
    return False                       # unknown/disabled model → fail closed
if not entry.hosted:
    return True                        # local model → no egress, always safe
# hosted from here: SECRET→False; SENSITIVE→approved and entry.trusted; OPEN→True
```

**Contract notes:**
- **Public surface only.** The re-check uses `get_policy()` (public, `:405`), `Policy.model_index`
  (public field, `:172`), and `ModelEntry.{hosted,trusted,enabled}` (public fields) — never the
  internal `_apply_egress_gate`. (`class Policy` and `class ModelEntry` are annotated "internal,
  not part of the public surface" in the routing spec, but the *fields* are plain frozen-dataclass
  attributes and are read-only here; the feature treats them as a stable data seam and asserts it
  in a test.)
- **Cached, no I/O.** `get_policy()` returns a process-lifetime cached `Policy`; the re-check adds
  no file read on the hot path.
- **Fail closed on any uncertainty.** A missing entry, `enabled=False`, non-`ROUTED` decision,
  empty `chosen_model`, or unexpected tier all yield `False` → `EgressRefused` (REQ-SEC-01).

Import statement:

```python
from model_routing import get_policy      # model_routing.py:405 (Policy :172, ModelEntry :144)
```

### 2.4 Sensitivity tiers — `memory.SensitivityTier` (REQ-SEC-02)

```python
from memory import SensitivityTier
```

Verified (`tools/memory.py:56`):

```python
class SensitivityTier(str, Enum):
    """Documented (un-enforced) data-sensitivity tiers (00 §5, REQ-SEC-01)."""
```

**Data flow.** Both new modules import `SensitivityTier` and branch on `SensitivityTier.OPEN` /
`.SENSITIVE` / `.SECRET`. The CLI `--tier choices=` is drawn from `[t.value for t in
SensitivityTier]`.

**Contract note — do NOT redefine (REQ-SEC-02, REQ-CON-01).** Tier semantics derive from the
canonical owner (`memory`), reflecting `meta/security-posture.md`; the feature never defines a
local tier taxonomy. `00-core-definitions.md` §5 pins this as a reused type.

Import statement:

```python
from memory import SensitivityTier         # memory.py:56 — canonical, never redefined
```

### 2.5 Recall shape — `memory.RecallResult` (provenance, REQ-OP-04)

`RecallResult` (`tools/memory.py:377`) is a **9-key** `TypedDict`. Verified keys, in order:

```python
class RecallResult(TypedDict):
    path: str            # repo-relative source-note path — the citation target, never absent
    title: str | None
    snippet: str
    type: str | None
    status: str | None
    created: str | None
    score: float
    markers: list[str]   # zero or more raw MARKER_* strings
    origin: Origin       # Literal["lexical","semantic","both"] — memory.Origin alias (memory.py:373)
```

**Data flow.** `assemble_prompt(task, results)` reads `result["path"]` for the provenance label and
`result["snippet"]` for the delimited data block (`02-operator-flow.md` §3, REQ-SEC-05). The
durable-write path may reuse `result["path"]` to build a `[[wikilink]]` provenance `source`.

**Contract notes:**
- **Provenance via `.path`.** `path` is the repo-relative source note and is never absent — it is
  the mechanism satisfying REQ-OP-04's "provenance preserved" and REQ-UX-03's "each result points
  back to its source."
- **NO `sensitivity` field.** `RecallResult` carries no tier/sensitivity key. The feature MUST NOT
  read one or infer a tier from a recalled item — the tier is caller-declared (REQ-OP-06), never
  derived from content. Any implementation that reaches for `result["sensitivity"]` is wrong.
- **`TypedDict` access is subscript, not attribute.** Access is `result["path"]`, not
  `result.path` (it is a `dict` at runtime).

Import: `RecallResult` is used only as the element type of `RecallEnvelope["results"]`; it does not
need a separate runtime import unless referenced in an annotation. When annotated explicitly, import
from the canonical owner:

```python
from memory import RecallResult            # memory.py:377 — 9-key TypedDict, no sensitivity field
```

### 2.6 Audit writer — `memory._audit_path` / `memory._rotate_audit` (OQ-C, REQ-INV-06)

```python
from memory import _audit_path, _rotate_audit
```

Verified signatures:

```python
def _audit_path() -> Path:      # memory.py:543 — <repo>/.cache/fts5/audit.log
def _rotate_audit() -> None:    # memory.py:1653 — bound audit.log to AUDIT_KEEP_LINES on overflow
```

**Data flow.** Both `model_invocation.invoke()` and (for the approval-stage short-circuit)
`operator_flow` write **exactly one** `op:"invoke"` JSONL line, joined to the routing decision by
`corr_id` (write-locus table, tech-spec §3.8):

```python
_rotate_audit()                                   # rotate first (bounded growth)
line = json.dumps({
    "ts": ..., "op": "invoke", "corr_id": decision.corr_id,
    "tier": tier.value, "chosen_model": decision.chosen_model,
    "outcome": outcome.value, "refusal_reason": refusal_reason,
})
try:
    with _audit_path().open("a", encoding="utf-8") as fh:
        fh.write(line + "\n")
except OSError as exc:
    print(f"warning: could not write invoke audit record: {exc}", file=sys.stderr)
```

**Contract notes:**
- **Reuse the shipped rotate-then-append pattern.** Call `_rotate_audit()` before appending;
  demote `OSError` to a stderr warning, never raise it (tech-spec §7). This mirrors how
  `memory`/`model_routing` write their own records to the same file.
- **Shared sink, discriminated by `op`.** `_audit_path()` is the single `<repo>/.cache/fts5/audit.log`
  shared with `op` values `recall`/`index`/`eval`/`mcp-recall`/`route`; the new `op:"invoke"`
  value does not collide (§4).
- **No secret content (REQ-SEC-03/05).** The record contains no prompt text, recalled content,
  task body, or credentials — only routing/outcome metadata. `outcome ∈ {sent, refused,
  needs_approval}`.
- **Underscore-prefixed but module-level.** Both are module-level functions (non-`__all__`-gated);
  they are importable today. The §4 WARNING flags them as private seams to re-confirm at
  implementation time.

Import statement:

```python
from memory import _audit_path, _rotate_audit     # memory.py:543, :1653 — shared audit.log seam
```

### 2.7 Note render — `memory._render_note` / `slug` / `vault_root` (REQ-OP-07)

```python
from memory import _render_note, slug, vault_root
```

Verified signatures:

```python
def _render_note(
    *,
    title: str,
    note_type: str,
    tags: list[str],
    created: str,
    up: str | None,
    source: str | None,
    body: str,
) -> str:                       # memory.py:833 — full Markdown note text (frontmatter + H1 + body)

def slug(title: str) -> str:    # memory.py:565 — title → filename slug
def vault_root() -> Path:       # memory.py:508 — <repo>/knowledge, honors PAIOS_REPO_ROOT
```

**Data flow.** On an approved durable write (`02-operator-flow.md` §5, tech-spec §3.9):

```python
content = _render_note(
    title=proposed.title, note_type=proposed.note_type,
    tags=[*proposed.type_tags, "status/developing"],   # durable status tag (REQ-UX-05)
    created=proposed.created, up=None,
    source=proposed.source, body=proposed.body,
)
target = vault_root() / "notes" / f"{slug(proposed.title)}.md"   # durable folder
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text(content, encoding="utf-8")
```

**Contract notes:**
- **`_render_note` is keyword-only and folder-agnostic.** All arguments are keyword-only (`*,`); it
  renders note text without deciding a folder. The feature composes the `notes/` path itself
  (see §4 WARNING — there is no `notes_dir()` helper).
- **`vault_root()` honors `PAIOS_REPO_ROOT`.** It resolves to `<repo>/knowledge` through
  `repo_root()`, so relocating the repo root (tests, REQ-DIR-02) relocates the write target — no
  host-local absolute path is baked in.
- **Durable legibility (REQ-UX-05).** `notes/` folder + `status/developing` tag make the result
  unambiguously durable and `memory.py verify`-clean; `inbox_dir()` (`memory.py:520`,
  `<vault>/inbox`) is the working-tier capture target and is **not** used for durable writes.

Import statement:

```python
from memory import _render_note, slug, vault_root    # memory.py:833, :565, :508 — durable write
```

### 2.8 CLI parser — `memory.build_parser` (REQ-OP-01)

Verified (`tools/memory.py:3081`): `def build_parser() -> argparse.ArgumentParser:` — builds the
top-level parser with a required subparser (`sub = parser.add_subparsers(dest="command",
required=True)`), each subparser setting a `func` default to its handler. `main()`
(`tools/memory.py:3160`) dispatches via `return int(args.func(args))` and is **unchanged**.

This is a **depended-upon-by** seam: the feature adds one subparser block here (full detail in §3
and `01-architecture-layout.md` §3.1). `TaskType` is imported into `memory.py` from `model_routing`
for the `--task-type choices=`; `SensitivityTier` is already in scope in `memory.py`.

### 2.9 Enums & token — `model_routing.TaskType` / `Outcome` / `RECALL_TOOL_NAME`

```python
from model_routing import TaskType, Outcome, RECALL_TOOL_NAME
```

Verified:
- `TaskType` (`tools/model_routing.py:36`) — six members: `codegen`, `summarize`, `reason`,
  `classify`, `extract`, `converse`. Drives the CLI `--task-type choices=` and `RouteTask.task_type`.
- `Outcome` (`tools/model_routing.py:48`) — `ROUTED = "routed"`, `REFUSED = "refused"`,
  `NEEDS_APPROVAL = "needs_approval"`. The flow branches on `decision.outcome` against these.
- `RECALL_TOOL_NAME` (`tools/model_routing.py:183`) — `str = "vault_recall"`. The required-tool
  token placed in `RouteTask.requires_tools=frozenset({RECALL_TOOL_NAME})`.

**Contract notes:**
- **Closed enums.** `TaskType` and `Outcome` are fixed; a value outside `TaskType` is a contract
  violation (`route` raises `RouteInputError`). The feature's seam-level validation coerces a bare
  `task_type` string through `TaskType(...)`, raising `DriveInputError` on an unknown value
  (`00-core-definitions.md` §6.1, REQ-ERR-01).
- **`RECALL_TOOL_NAME == "vault_recall"`.** It mirrors `mcp_vault_server`'s recall-tool token
  (drift-guarded upstream); the feature imports the token, never hardcodes the literal.

Import statement:

```python
from model_routing import TaskType, Outcome, RECALL_TOOL_NAME   # model_routing.py:36, :48, :183
```

## 3. The `memory.py` modification (the only edit to an existing file)

Exactly **one** additive change to `tools/memory.py` — a new `sub.add_parser("drive", …)` block in
`build_parser()` (`memory.py:3081`) whose `.set_defaults(func=…)` points at
`operator_flow.cmd_drive`. `main()` dispatch (`memory.py:3160`) is **unchanged** (it dispatches via
`args.func`). Full block is specified in `01-architecture-layout.md` §3.1:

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
p_drive.set_defaults(func=cmd_drive)
```

**Lazy import to break the cycle & keep unrelated commands light.** `operator_flow` imports
`memory` (§2.4, §2.6, §2.7); a top-level `import operator_flow` in `memory.py` would create an
import cycle and pull the heavier graph into every `memory.py` invocation. Therefore `cmd_drive`
imports `operator_flow` **inside the handler**:

```python
def cmd_drive(args: argparse.Namespace) -> int:
    from operator_flow import cmd_drive as _cmd_drive   # lazy: avoids import cycle + heavy import
    return _cmd_drive(args)
```

`TaskType` is imported into `memory.py` from `model_routing` (a lightweight enum import) for the
`--task-type choices=`; `SensitivityTier` is already defined in `memory.py`.

**Nothing else in `memory.py` changes** — the WARNING-guarded seams (`_render_note`, `slug`,
`vault_root`, `_audit_path`, `_rotate_audit`, `inbox_dir`) are imported *by* the feature, not
modified. A grep MUST confirm exactly one `add_parser("drive"…)` addition and no other diff (§ Verification).

## 4. Migration & conflict considerations (reproduced from tech-spec §6)

**Conflicts with in-progress features: none.** `semantic-recall`, `mcp-vault-server`, and
`model-routing` are all complete; no in-flight feature touches these surfaces. The **only shared
mutable surface** is the append-only audit log `<repo>/.cache/fts5/audit.log`, and it is
discriminated by the new `op:"invoke"` value — no collision with the existing
`recall` / `index` / `eval` / `mcp-recall` / `route` op values (§2.6). No schema migration, no data
migration, no config-file change is required (both new modules are stdlib-only and add no runtime
dependency; see `01-architecture-layout.md` §6).

**No new store.** Audit → shared `audit.log`; durable notes → `knowledge/notes/` (created lazily on
first write); credentials → env only (`ANTHROPIC_API_KEY`), never persisted (`00-core-definitions.md`
§7).

> **WARNING — verify before implementing (reproduced from tech-spec §6):** `memory.py` exposes **no
> `notes_dir()` helper** and **no public durable-write function**. Do NOT invent one and do NOT
> assume one exists. The durable-write path (§2.7, `02-operator-flow.md` §5) composes
> `vault_root() / "notes"` and reuses the folder-agnostic `_render_note` + `slug`. The seams relied
> on — `_render_note` (`:833`), `slug` (`:565`), `vault_root` (`:508`), `_audit_path` (`:543`),
> `_rotate_audit` (`:1653`), and `model_routing.get_policy` (`:405`) — are **module-level and
> importable today** (confirmed at spec time; several are underscore-prefixed but not `__all__`-gated).
> Re-confirm each import resolves at implementation time (§ Verification). If any is missing or has
> moved, halt and reconcile rather than re-implementing the capability.

All expected exports were located in the current tree at spec time; there is **no** unresolved
`WARNING: Could not locate X export` for this document.

## 5. Adapter / bridge code

The only bridge code the feature needs is the **sibling-path shim** used by every flat-`tools/`
module so a single-file module can import its siblings whether run as
`python3 tools/memory.py drive …` or imported directly by the agent harness. It is the identical
shim `model_routing` uses and is specified in `00-core-definitions.md` §1:

```python
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
```

No other adapter, wrapper, or compatibility layer is required — the feature imports the substrate
surfaces directly at their verified signatures (§2). The `Transport` and `Approver` Protocols
(`00-core-definitions.md` §4) are injection seams *owned by this feature*, not adapters over an
existing surface.

## Dependencies

- `00-core-definitions.md` — every type/enum/error shape crossing these seams (`RecallEnvelope`,
  `RoutingDecision`, `SensitivityTier`, `RecallResult`, `InvocationResult`, `ProposedWrite`,
  `Approver`, `Transport`, the error trees) is defined there and only referenced here.
- `01-architecture-layout.md` — the module layout, export surface, dependency graph, and the full
  `drive` subparser block reproduced in §3.
- `02-operator-flow.md` builds on the recall/route/approval/note-render seams pinned here (§2.1,
  §2.2, §2.7).
- `03-model-invocation.md` builds on the policy re-check and audit-writer seams pinned here (§2.3,
  §2.6).

This document depends on no other document for its own definitions; it pins where imported surfaces
live and what their contracts are.

## Verification

An implementation matches this document when:

- [ ] Each import statement in §2 resolves from a flat-`tools/` run dir: `from mcp_vault_server
      import handle_recall, RecallEnvelope`; `from model_routing import route, RouteTask,
      RoutingDecision, get_policy, TaskType, Outcome, RECALL_TOOL_NAME`; `from memory import
      SensitivityTier, RecallResult, _audit_path, _rotate_audit, _render_note, slug, vault_root`.
- [ ] `handle_recall` is called keyword-only with `scope=["inbox","notes","archive"]`; its
      `VaultServerError` subclasses are caught and mapped to `RecallStageError`.
- [ ] `route` is called with `RouteTask(task_type=…, requires_tools=frozenset({RECALL_TOOL_NAME}))`;
      the feature writes **no** `op:"route"` record itself; the model is never hardcoded.
- [ ] The call-site re-check reads only `get_policy().model_index[...]` and
      `ModelEntry.{hosted,trusted,enabled}` — never `_apply_egress_gate`; fails closed on
      missing/disabled entry or non-`ROUTED` decision.
- [ ] `RECALL_TOOL_NAME == "vault_recall"` is imported, not hardcoded.
- [ ] A grep over `RecallResult` usage confirms **no** `sensitivity` key is read (the TypedDict has
      none — verified 9 keys: `path,title,snippet,type,status,created,score,markers,origin`).
- [ ] The `op:"invoke"` record is written via `_rotate_audit()` then append to `_audit_path()`, with
      `OSError` demoted to a stderr warning; the record contains no prompt/recalled/credential/task text.
- [ ] The durable write composes `vault_root()/"notes"/f"{slug(title)}.md"` and calls `_render_note`
      keyword-only with a `status/developing` tag; no `notes_dir()` is referenced.
- [ ] `grep -n 'add_parser("drive"' tools/memory.py` returns **exactly one** hit; `git diff` shows
      the only `memory.py` change is that additive subparser block; `main()` dispatch is unchanged.
- [ ] `cmd_drive` in `memory.py` imports `operator_flow` **lazily** inside the handler (no
      top-level `import operator_flow` in `memory.py`).
- [ ] `python3 tools/memory.py drive --help` lists `--task`, `--tier`, `--task-type`,
      `--recall-query`, `--yes`, and rejects unknown `--tier`/`--task-type` via argparse.
