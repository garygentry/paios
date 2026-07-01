# 00 — Core Definitions (deployment-interface)

> Feature: `deployment-interface` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> The shared type system, enums, error hierarchy, and reused-type contracts for the operator
> integration path. Every other document in this suite (`01`–`06`) binds to the definitions
> here and does **not** redefine them.
>
> `deployment-interface` delivers the epic's **operator integration path** and its **first real
> model egress** as two new stdlib-only modules under `tools/` — `operator_flow.py`
> (orchestration + `drive_task()` seam) and `model_invocation.py` (thin injectable client) —
> plus a thin `drive` subcommand wired into `tools/memory.py` (tech-spec §1, §2). This document
> defines the **shapes**; the orchestration lives in `02-operator-flow.md`, the invocation
> client in `03-model-invocation.md`, the integration seams in `04-integration-points.md`, and
> the test strategy in `06-testing-strategy.md`.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-INV-01 | Thin model-invocation client shape | 3 (`InvocationResult`), 4 (`Transport`) |
| REQ-INV-04 | Injectable transport seam | 4 (`Transport` Protocol) |
| REQ-INV-06 | One audit record per invocation (outcome enum) | 2 (`InvocationOutcome`) |
| REQ-OP-01 | Driven-task result shape | 3 (`DriveResult`) |
| REQ-OP-07 | Durable-write proposal shape | 3 (`ProposedWrite`) |
| REQ-SEC-02 | Reuse canonical `SensitivityTier` | 5 (reused enum) |
| REQ-SEC-04 | Approval-boundary request shapes | 4 (`Approver`, `EgressApproval`, `WriteApproval`) |
| REQ-SEC-06 | Fail-closed authority scoping | 4 (`Approver` contract) |
| REQ-ERR-01 | Malformed input → structured error | 6 (`OperatorFlowError` subtree) |
| REQ-ERR-02 | Surfaced refusals carry a reason | 3 (`DriveResult.refusals`), 6 |
| REQ-SEC-01 | Fail-closed refusal type | 6 (`EgressRefused`) |
| OQ-A | Approval representation | 4 (`Approver` Protocol) |
| OQ-C | Per-invocation audit shape | 3 (`InvocationResult`), `03-model-invocation.md` §5 |

## 1. Module seam & imports

Both new modules are **stdlib-only** on the core path and flat under `tools/`, matching the
existing `memory.py` / `model_routing.py` / `mcp_vault_server.py` convention (tech-spec §2).
Each file opens with `from __future__ import annotations` and the sibling-path shim used by
`model_routing`:

```python
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
```

The shim lets the flat-`tools/` modules import their siblings (`memory`, `model_routing`,
`mcp_vault_server`) whether invoked as `python3 tools/memory.py drive …` or imported directly
by the agent harness (REQ-OP-02). See `01-architecture-layout.md` §1 for the full import graph.

## 2. Enumerations

### 2.1 `InvocationOutcome` (REQ-INV-06)

The discriminator for every invocation *attempt* — including refusals and the
approval-required short-circuit. Subclasses `str` so the value serializes directly into the
`op:"invoke"` audit record (`03-model-invocation.md` §5).

```python
from enum import Enum


class InvocationOutcome(str, Enum):
    """Outcome of a single model-invocation attempt (REQ-INV-06). Every attempt — including
    a fail-closed refusal or an approval-required short-circuit — resolves to exactly one of
    these values and produces exactly one audit record (tech-spec §3.8 write-locus table)."""

    SENT = "sent"                      # bytes left the host via transport.send()
    REFUSED = "refused"                # fail-closed re-check or denied approval → no egress
    NEEDS_APPROVAL = "needs_approval"  # egress approval required but unresolved (no approver)
```

**Note on the `NEEDS_APPROVAL` locus:** `invoke()` itself never *produces* `NEEDS_APPROVAL` —
approval is resolved in `operator_flow` before `invoke()` is reached, so this value is only
ever written by `operator_flow` for the approval-required-but-unresolved path (tech-spec §3.8).
`invoke()` only ever writes `SENT` or `REFUSED`.

### 2.2 Reused task/outcome enums

`TaskType` (six members: `codegen`, `summarize`, `reason`, `classify`, `extract`, `converse`)
and `Outcome` (`routed`, `refused`, `needs_approval`) are **imported from `model_routing`**,
never redefined (`04-integration-points.md` §2). The CLI `--task-type` `choices=` is drawn
from `TaskType`; the flow branches on `RoutingDecision.outcome` (an `Outcome`).

## 3. Core data types

All new value types are `@dataclass(frozen=True)`, matching the substrate convention
(`memory.py` / `model_routing.py`). None carry mutable default containers.

### 3.1 `InvocationResult` (REQ-INV-01, REQ-INV-02, OQ-C)

The single result type of `model_invocation.invoke()`. One shape for every outcome.

```python
from dataclasses import dataclass


@dataclass(frozen=True)
class InvocationResult:
    """Result of one `model_invocation.invoke()` attempt (REQ-INV-01). One shape for every
    outcome (REQ-INV-06). `text` is populated ONLY when `outcome is InvocationOutcome.SENT`;
    on any refusal it is None and `refusal_reason` names the fail-closed cause."""

    outcome: InvocationOutcome
    corr_id: str                 # == decision.corr_id — joins the op:"invoke" record to op:"route"
    chosen_model: str | None     # decision.chosen_model verbatim (REQ-INV-02); None when never sent
    text: str | None             # model output when SENT; None otherwise
    refusal_reason: str | None   # the fail-closed cause when REFUSED/NEEDS_APPROVAL; None when SENT
```

**Invariants:**
- `outcome is SENT` ⇒ `text is not None` and `chosen_model is not None` and `refusal_reason is None`.
- `outcome in {REFUSED, NEEDS_APPROVAL}` ⇒ `text is None` and `refusal_reason is not None`.
- `corr_id` is always the source `RoutingDecision.corr_id` — never regenerated (join key, §OQ-C).

### 3.2 `ProposedWrite` (REQ-OP-07, REQ-UX-04, REQ-UX-05)

A durable-note proposal surfaced for approval **before** persistence. Carries everything
`memory._render_note` needs to render a verify-clean durable note (`02-operator-flow.md` §5).
The exact *convention* by which a model response signals a proposed write is deferred to the
worked flow (tech-spec §10, "Deferred to implementation"); this shape is fixed regardless.

```python
@dataclass(frozen=True)
class ProposedWrite:
    """A durable memory write proposed by the driven task, surfaced for operator approval
    before persistence (REQ-OP-07). Fields map directly onto `memory._render_note` args
    (`04-integration-points.md` §2); persistence targets `knowledge/notes/` with a
    `status/developing` durable tag (REQ-UX-05)."""

    title: str                       # note H1 + slug source
    note_type: str                   # frontmatter `type:` value
    type_tags: tuple[str, ...]       # domain tags (durable `status/developing` is appended at write)
    body: str                        # note body (may be empty)
    created: str                     # ISO YYYY-MM-DD
    source: str | None               # provenance wikilink "[[..]]", or None
```

### 3.3 `DriveResult` (REQ-OP-01, REQ-OP-03, REQ-ERR-02)

The single result type of `operator_flow.drive_task()` — the full record of one driven task.

```python
@dataclass(frozen=True)
class DriveResult:
    """The end-to-end result of one driven task (REQ-OP-01). `invocation` is None only when the
    flow refused before any invocation attempt was resolved (e.g. a recall/route error upstream
    of the egress stage). `refusals` accumulates every surfaced refusal reason across stages so
    no refusal is silently dropped (REQ-ERR-02)."""

    decision: RoutingDecision            # the single op:"route" decision (model_routing)
    invocation: InvocationResult | None  # None only if the flow never reached the egress stage
    written_path: str | None             # repo-relative path of a persisted durable note, or None
    refusals: tuple[str, ...]            # surfaced refusal reasons across stages (REQ-ERR-02)
```

## 4. Protocols & approval-request types

### 4.1 `Approver` Protocol (OQ-A, REQ-OP-07, REQ-INV-05, REQ-SEC-04, REQ-SEC-06)

No approval primitive exists in the substrate; this feature introduces one. A single `Approver`
gates **both** approval actions (live sensitive egress and durable write). Structural typing
(`typing.Protocol`) lets the CLI, the `--yes` auto-approver, and an agent-injected approver all
satisfy it without a shared base class.

```python
from typing import Protocol, Union


class Approver(Protocol):
    def approve(self, request: "ApprovalRequest") -> bool:
        """Return True to authorize the action, False to block it. Called BEFORE the action;
        a False return (or no approver wired) blocks it (fail-closed, REQ-SEC-01). Confers no
        authority beyond the requested action (REQ-SEC-06)."""
        ...


@dataclass(frozen=True)
class EgressApproval:
    """Approval request for a live `sensitive`-tier model call (REQ-INV-05). Carries no prompt
    text, recalled content, or credentials (REQ-SEC-03)."""

    tier: SensitivityTier
    candidate_model: str
    reason: str


@dataclass(frozen=True)
class WriteApproval:
    """Approval request for a durable memory write (REQ-OP-07)."""

    proposed: ProposedWrite


# The tagged union passed to Approver.approve (a runtime isinstance check discriminates).
ApprovalRequest = Union[EgressApproval, WriteApproval]
```

**Contract (REQ-SEC-06 authority scoping):** an `Approver` returning `True` authorizes only the
single action described by its `request`. The agent-driven seam (REQ-OP-02) confers no authority
beyond these boundaries: any `sensitive`-tier egress (REQ-INV-05) and any durable write
(REQ-OP-07) still require an approving `Approver` regardless of human vs. agent caller. A caller
that wires **no** approver fails closed on any gated action.

`open`-tier work routes and invokes with **no** approval gate (REQ-SEC-04); `Approver` is
consulted only for sensitive egress and durable writes.

Concrete approvers (`CliApprover`, and the `--yes` auto-approver) are specified in
`02-operator-flow.md` §4.

### 4.2 `Transport` Protocol (REQ-INV-04, REQ-TEST-01)

The injectable seam that actually places bytes on the wire. The default hermetic suite injects
a fake; the reference `AnthropicHttpTransport` is the only real implementation and is exercised
opt-in only (`03-model-invocation.md` §4).

```python
class Transport(Protocol):
    def send(self, *, model: str, prompt: str, api_key: str) -> str:
        """Send `prompt` to `model` and return the model's text response. Called ONLY after the
        call-site egress re-check passes (fail-closed, `03-model-invocation.md` §3). `api_key`
        is `""` for a non-egress/injected transport and never logged (REQ-SEC-03)."""
        ...
```

## 5. Reused types (imported, never redefined)

Per REQ-CON-01 / REQ-SEC-02, this feature imports canonical types rather than redefining them.
Exact import paths and line numbers are pinned in `04-integration-points.md` §2.

| Type | Owner module | Contract note |
|---|---|---|
| `SensitivityTier` (`open`/`sensitive`/`secret`) | `memory` | Canonical tier taxonomy — **do not redefine** (REQ-SEC-02). |
| `RecallResult` | `memory` | 9-key `TypedDict`; provenance via `.path`; **no** `sensitivity` field — do not rely on one. |
| `RecallEnvelope` | `mcp_vault_server` | `{results: list[RecallResult], degraded: bool, count: int}`. |
| `RouteTask` | `model_routing` | Frozen; constructed with `task_type` + `requires_tools`. |
| `RoutingDecision` | `model_routing` | Frozen; `chosen_model` usable for egress ONLY when `outcome is Outcome.ROUTED`; carries `corr_id`. |
| `TaskType`, `Outcome` | `model_routing` | Closed enums; §2.2. |
| `RECALL_TOOL_NAME` | `model_routing` | `== "vault_recall"`; the required-tool token for `RouteTask`. |

## 6. Error hierarchy

Typed hierarchy mirroring the codebase convention (`XxxError` with `.code` / `.message`;
`OSError` on the audit-write path is demoted to a stderr warning, never raised — tech-spec §7).

### 6.1 `operator_flow` errors

```python
class OperatorFlowError(Exception):
    """Base for driven-task orchestration failures. Carries a stable `.code` and a
    human-readable `.message`; the message NEVER contains credentials, prompt text, or recalled
    content (REQ-SEC-03)."""

    code: str = "OPERATOR_FLOW_ERROR"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class DriveInputError(OperatorFlowError):
    """Malformed operator/seam input: blank task, blank explicit recall_query, or a
    non-member tier/task_type (REQ-ERR-01, REQ-OP-06). Raised by `drive_task`'s own up-front
    validation so CLI and agent seams reject identically before any recall/route."""
    code = "DRIVE_INPUT_ERROR"


class RecallStageError(OperatorFlowError):
    """Recall failed: maps a `mcp_vault_server.VaultServerError` subclass
    (ToolInputError / ScopeRejectedError / ToolUnavailableError) to a surfaced refusal
    (REQ-ERR-01/02). A `degraded=True` envelope is NOT an error (passed through)."""
    code = "RECALL_STAGE_ERROR"


class RouteRefusedError(OperatorFlowError):
    """The router returned REFUSED (or NEEDS_APPROVAL/REFUSED on the post-approval re-route);
    carries `decision.refusal_reason`. No invocation occurs (REQ-ERR-02, tech-spec §3.3)."""
    code = "ROUTE_REFUSED"


class ApprovalDeniedError(OperatorFlowError):
    """A required egress approval was denied or unresolved. Surfaced with the reason; the
    op:"invoke" record is written by operator_flow (tech-spec §3.8) before this is raised."""
    code = "APPROVAL_DENIED"


class WriteRejectedError(OperatorFlowError):
    """A durable-write approval was rejected; persistence is blocked and nothing is written
    (REQ-OP-07). Not an op:"invoke" event (write approval gates persistence only)."""
    code = "WRITE_REJECTED"
```

> **Note (surfaced vs. raised):** most stage refusals are *accumulated* into
> `DriveResult.refusals` and returned, not raised — the flow returns a `DriveResult` describing
> the refusal so the caller/audit sees exactly one record per attempt (tech-spec §3.1, §3.8).
> The `OperatorFlowError` subclasses above are raised for the input-validation and
> hard-refusal paths where no `DriveResult` can be meaningfully constructed; `02-operator-flow.md`
> §3 states, per stage, which behavior applies.

### 6.2 `model_invocation` errors

```python
class InvocationError(Exception):
    """Base for invocation-client failures. Carries `.code` / `.message`; the message NEVER
    names the API key value or env-var contents (REQ-SEC-03). A missing live key raises this
    generic error, not a KeyError that could leak the var."""

    code: str = "INVOCATION_ERROR"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class EgressRefused(InvocationError):
    """The call-site egress re-check failed closed (secret tier, unknown/disabled model,
    unapproved sensitive, non-ROUTED decision, or any uncertainty). Carries the reason; no
    bytes left the host (REQ-INV-03, REQ-SEC-01). `invoke()` writes the op:"invoke" record
    with outcome=REFUSED before signalling this condition (tech-spec §3.8)."""
    code = "EGRESS_REFUSED"
```

## 7. The feature-shaped boundary (what is NOT defined here)

- **No new sensitivity taxonomy** — `SensitivityTier` is imported (§5, REQ-SEC-02).
- **No new audit store** — the `op:"invoke"` record is appended to the shared
  `<repo>/.cache/fts5/audit.log` via `memory._rotate_audit` / `_audit_path`
  (`03-model-invocation.md` §5).
- **No new note-render machinery** — durable writes reuse `memory._render_note` / `slug` /
  `vault_root` (`02-operator-flow.md` §5).
- **No provider SDK types** — the live transport is stdlib `urllib.request` only
  (`03-model-invocation.md` §4).

## Dependencies

None — this is the foundation document. All other documents in this suite depend on it.

## Verification

- [ ] Every type in §3–§4 is a `@dataclass(frozen=True)` or `Protocol`, matching substrate convention.
- [ ] `InvocationOutcome`, `InvocationResult`, `ProposedWrite`, `DriveResult`, `Approver`,
      `EgressApproval`, `WriteApproval`, `Transport`, and the two error trees are exported from
      their owning modules (see `01-architecture-layout.md` §4).
- [ ] No new definition of `SensitivityTier`, `RecallResult`, `RoutingDecision`, `TaskType`, or
      `Outcome` appears anywhere in the feature (all imported).
- [ ] Error messages in §6 contain no credential/prompt/recalled-content interpolation (REQ-SEC-03).
