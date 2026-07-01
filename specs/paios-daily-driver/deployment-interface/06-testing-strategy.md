# 06 — Testing Strategy (deployment-interface)

> Feature: `deployment-interface` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> The always-last testing archetype. Specifies the two new test files
> (`tools/test_model_invocation.py`, `tools/test_operator_flow.py`), the fakes that keep the
> default suite hermetic (REQ-TEST-01), and the concrete test methods that prove each
> operator acceptance criterion (REQ-UX-01..05) and each Success Criterion (PRD §6).
>
> Types and errors are defined in `00-core-definitions.md`; module layout and the
> `testCommand`/`typeCheckCommand` wiring are in `01-architecture-layout.md` §6; the
> orchestration under test is in `02-operator-flow.md`; the invocation client under test is in
> `03-model-invocation.md`; the reused seams (recall, route, audit writer) are in
> `04-integration-points.md`. This document redefines none of them — it references them.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-TEST-01 | Hermetic default suite: zero network, zero real egress, no `ANTHROPIC_API_KEY` | 2, 3.3, 4, 6 |
| REQ-TEST-02 | Every REQ-UX + integrated flow runnable via `testCommand` | 2, 5, 7 |
| REQ-UX-01 | Start-a-session reachability (`AGENTS.md`, `knowledge/CONVENTIONS.md`) | 5.2 |
| REQ-UX-02 | Capture-then-`verify` zero violations | 5.3 |
| REQ-UX-03 | Recall-with-provenance (each result cites `.path`) | 5.4 |
| REQ-UX-04 | Approve/reject gate blocks/persists durable write | 5.5 |
| REQ-UX-05 | Tier-legibility (folder + status tag alone) | 5.6 |
| REQ-OP-03 | One worked end-to-end driven flow (four mandatory elements) | 5.1 |
| REQ-INV-03 | Call-site gate re-check, fail closed | 4.1 (truth table) |
| REQ-INV-06 | Exactly one `op:"invoke"` record per attempt incl. refusals | 4.2, 5.7 |
| REQ-SEC-01 | Fail closed on injected forbidden egress — no bytes leave | 4.1, 5.7 |
| REQ-SEC-03 | Credential never in record, exception, or prompt | 4.3 |
| REQ-SEC-05 | Provenance-delimited `<recalled_context source=...>` blocks | 5.8 |
| REQ-DIR-02 | No single-machine lock-in (relocatable `PAIOS_REPO_ROOT`) | 5.9 |
| REQ-OP-07 | Durable write gated on approval (via UX-04) | 5.5 |
| REQ-ERR-01 | Malformed input rejected before any recall/route | 5.10 |
| REQ-ERR-02 | Refusals surfaced with a reason, never a silent drop | 5.7, 5.10 |
| Success Criterion 1 | End-to-end driven-task command against real substrate | 5.1, 7 |
| Success Criterion 2 | Five UX criteria + integrated flow pass hermetically | 5.1–5.6, 7 |
| Success Criterion 3 | Injected forbidden-egress → refuses, no bytes leave | 4.1, 5.7, 7 |
| Success Criterion 4 | Every attempt (incl. refusals) → exactly one record | 4.2, 5.7, 7 |
| Success Criterion 5 | Recalled content provenance-labeled as data in prompt | 5.8, 7 |
| Success Criterion 6 | Windows/phone directional only (no impl to test) | 7 (documented) |

## 1. Purpose & scope

This document specifies **how an implementation is proven correct**, not new behavior. It
covers the two new test files listed in `01-architecture-layout.md` §2:

- `tools/test_model_invocation.py` — unit tests for `model_invocation.invoke()`: the
  fail-closed gate re-check truth table (REQ-INV-03), non-`ROUTED`/unknown-model refusals,
  the injectable transport, the one-record-per-attempt audit invariant (REQ-INV-06), and
  credential non-leak (REQ-SEC-03).
- `tools/test_operator_flow.py` — integration tests for `operator_flow.drive_task()`: the one
  worked end-to-end flow (REQ-OP-03), the five REQ-UX acceptance checks (REQ-TEST-02),
  fail-closed refusal on a `secret`/forbidden-egress task (Success Criterion 3), the
  REQ-SEC-05 prompt-delimiting assertion, and the REQ-DIR-02 no-lock-in check.

Out of scope for this document: the live-network lane is *specified* (§6) but is **never** part
of the default suite; Windows/phone surfaces (REQ-DIR-01) are directional and have no
implementation to test (§7).

## 2. Framework & tooling

- **Framework:** stdlib `unittest` only — no pytest, no `unittest.mock` third-party runner,
  matching `test_memory.py` / `test_model_routing.py` (`test_model_routing.py:3`, `:28`).
  Monkeypatching is done with plain attribute assignment + `addCleanup` restore (no `mock`
  dependency required), consistent with the substrate.
- **Discovery:** both files match the `test_*.py` pattern so `testCommand`
  `python3 -m unittest discover -s tools -p 'test_*.py'` finds them with no config change
  (`01-architecture-layout.md` §6). Each file carries a `DiscoverNameGuardTest` mirroring
  `test_model_routing.py:41` to assert its own filename matches the discover pattern.
- **Type-check:** both new modules **and** both new test files are appended to the
  `typeCheckCommand` `py_compile` list in `forge.config.json` (exact list in
  `01-architecture-layout.md` §6). A syntax/annotation error in a test file fails the check.
- **Python:** 3.10+ (`X | Y` unions, `enum`), matching the project (tech-spec §9).

Each test file opens with the same header/shim as the modules under test
(`00-core-definitions.md` §1) so it imports its flat-`tools/` siblings:

```python
from __future__ import annotations

import io
import json
import os
import socket
import tempfile
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory                      # tiers, audit writer, note-render, verify (00 §5)
import model_routing as mr         # route, get_policy, RoutingDecision, Outcome, TaskType
import model_invocation as mi      # invoke, Transport, InvocationOutcome, EgressRefused
import operator_flow as of         # drive_task, assemble_prompt, Approver, ProposedWrite

# Reused fixtures — imported from the sibling test module (§3.1). All three are module-top-level
# in test_model_routing.py (:62/:124/:144), NOT gated behind `if __name__ == "__main__"`, so
# cross-module import is valid; RoutingTestCase carries no `test_*` methods, so discovery does
# not double-run it.
from test_model_routing import RoutingTestCase, read_audit_records, make_policy
from test_memory import VaultTestCase                                   # temp vault + PAIOS_REPO_ROOT
```

## 3. Fixtures & factories

The two established fixtures are **composed**, not reinvented (REQ-CON-01 discipline).

### 3.1 Reused base fixtures

- **`VaultTestCase`** (`test_memory.py:120`) — creates a temp vault under a temp
  `PAIOS_REPO_ROOT`, seeds `VAULT_SUBDIRS`, and provides `write_note(folder, filename, text)`
  and `run_cli(argv)` (`test_memory.py:139`, `:147`). `test_operator_flow.py` subclasses this
  for every test that touches the vault, capture, verify, or the `drive` CLI.
- **`RoutingTestCase`** (`test_model_routing.py:144`) — gives each test a fresh
  `PAIOS_REPO_ROOT` (so `memory._audit_path()` resolves to an empty per-test `audit.log`) plus
  a per-test temp routing policy via `PAIOS_ROUTING_POLICY`, with `write_policy(policy)`
  invalidating the module policy cache (`test_model_routing.py:165`). `test_model_invocation.py`
  reuses this base (via a thin local subclass) so `invoke()`'s call-site `get_policy()` re-check
  reads the per-test table and `op:"invoke"` records land in an isolated log.
- **`read_audit_records(op=...)`** (`test_model_routing.py:124`) — reads and JSON-parses the
  per-test `audit.log`, optionally filtered by `op`, returning `[]` when no file exists. Reused
  verbatim to assert `op:"invoke"` (and `op:"route"`, `op:"mcp-recall"`) record counts and
  shapes. Both new files import or re-declare this helper against `memory._audit_path()` — the
  same resolver `invoke()` and `route()` write through.
- **`make_policy(...)`** (`test_model_routing.py:62`) — builds a valid policy dict with one
  trusted hosted `frontier-a`, one untrusted hosted `frontier-b`, and one trusted local
  `local-x`. Reused so a `RoutingDecision.chosen_model` in a test resolves to a known
  `ModelEntry` under the call-site re-check (`03-model-invocation.md` §3).

> WARNING: `read_audit_records`, `make_policy`, and `RoutingTestCase` live in
> `test_model_routing.py`, not a shared helper module. Reuse is by **importing from the sibling
> test module** (`from test_model_routing import RoutingTestCase, read_audit_records,
> make_policy`) — verified importable because the sibling-path shim puts `tools/` on
> `sys.path`. If a future refactor gates these behind `if __name__ == "__main__"`, extract them
> to a shared `tools/_test_support.py` first — verify before implementing.

### 3.2 `FakeTransport` (binds the `Transport` Protocol, `00-core-definitions.md` §4.2)

Records every `send()` call and returns canned text; optionally carries a `ProposedWrite` the
flow can extract. It opens no socket — the substituted seam that makes REQ-TEST-01 hold.

```python
class FakeTransport:
    """Structural `Transport` (00 §4.2). Records send() calls and returns canned text.
    Opens NO socket (REQ-TEST-01). `proposed` lets a flow test drive the durable-write path
    (REQ-OP-07) without a real model."""

    def __init__(self, reply: str = "ok", proposed: "of.ProposedWrite | None" = None) -> None:
        self.reply = reply
        self.proposed = proposed
        self.calls: list[dict[str, str]] = []   # each: {"model", "prompt", "api_key"}

    def send(self, *, model: str, prompt: str, api_key: str) -> str:
        self.calls.append({"model": model, "prompt": prompt, "api_key": api_key})
        return self.reply
```

### 3.3 `FakeApprover` (binds the `Approver` Protocol, `00-core-definitions.md` §4.1)

Scriptable approve/deny with a per-request-type record so a test can assert *what* was gated.

```python
class FakeApprover:
    """Structural `Approver` (00 §4.1). Scriptable verdict; records each ApprovalRequest so a
    test can assert the gate fired for the right action (EgressApproval vs WriteApproval)."""

    def __init__(self, *, egress: bool = True, write: bool = True) -> None:
        self._egress = egress
        self._write = write
        self.seen: list[object] = []           # ApprovalRequest instances, in order

    def approve(self, request) -> bool:
        self.seen.append(request)
        if isinstance(request, of.EgressApproval):
            return self._egress
        if isinstance(request, of.WriteApproval):
            return self._write
        return False                            # unknown request → fail closed (REQ-SEC-01)
```

### 3.4 `NoSocketMixin` — the no-socket guard (REQ-TEST-01)

Monkeypatches `socket.socket` to raise for the duration of a test, so any accidental real
egress in the default suite fails loudly rather than silently reaching the network.

```python
class NoSocketMixin:
    """Assert the default suite opens NO socket (REQ-TEST-01). Any attempt to construct a
    socket during the guarded test raises — proving the fake transport never touches the wire."""

    def install_no_socket_guard(self) -> None:
        real = socket.socket

        def _boom(*a, **k):
            raise AssertionError("REQ-TEST-01 violation: default suite opened a socket")

        socket.socket = _boom                    # type: ignore[assignment]
        self.addCleanup(setattr, socket, "socket", real)
```

Every default-suite test that invokes `drive_task`/`invoke` calls `install_no_socket_guard()`
in `setUp` (or at the top of the test), so the whole hermetic lane is socket-guarded.

## 4. `tools/test_model_invocation.py` plan

Base class `InvocationTestCase(RoutingTestCase, NoSocketMixin)` — per-test isolated policy +
audit log, socket guard installed in `setUp`. `os.environ.pop("ANTHROPIC_API_KEY", None)` in
`setUp` (with `addCleanup` restore) proves the client runs with **no** credential in env on the
hermetic path (`03-model-invocation.md` §4).

A helper builds a `RoutingDecision` with a chosen model, tier, and `corr_id` for the re-check:

`RoutingDecision` is a **frozen** dataclass with 11 fields — `outcome, chosen_model,
candidate_model, tier, task_type, gate, rationale, dimensions, corr_id, ts, refusal_reason`
(`model_routing.py:105–119`, mirrored in `04-integration-points.md §2.2`). The helper must
supply all of them; `gate`/`ts`/`dimensions` are metadata the re-check never reads, so they get
inert defaults:

```python
def make_decision(self, *, outcome=mr.Outcome.ROUTED, chosen_model="frontier-a",
                  tier=memory.SensitivityTier.OPEN, task_type=mr.TaskType.CODEGEN,
                  candidate_model=None, corr_id="c-1", refusal_reason=None) -> mr.RoutingDecision:
    """Construct a RoutingDecision (00 §5, imported from model_routing) for the call-site
    re-check. `chosen_model` must exist in the per-test make_policy() table for a ROUTED egress.
    `gate`/`ts`/`dimensions` are inert here — `_egress_permitted` reads only `outcome`,
    `chosen_model`, and (via get_policy) the model's flags."""
    return mr.RoutingDecision(
        outcome=outcome,
        chosen_model=chosen_model,
        candidate_model=candidate_model,
        tier=tier,
        task_type=task_type,
        gate=mr.GateOutcome.ALLOWED,          # metadata only; not read by the re-check (model_routing.py:55)
        rationale="test",
        dimensions={},
        corr_id=corr_id,
        ts="2026-01-01T00:00:00Z",
        refusal_reason=refusal_reason,
    )
```

> Alternative (preferred where a *realistic* decision matters, e.g. the §5 flow tests): obtain a
> real decision from the router itself — `mr.route(mr.RouteTask(task_type=mr.TaskType.CODEGEN,
> requires_tools=frozenset({mr.RECALL_TOOL_NAME})), tier)` against the per-test `make_policy()`
> table — rather than hand-constructing the frozen dataclass. Confirm `GateOutcome`'s member
> name against `model_routing.py` at implementation time (it is imported, not redefined).

### 4.1 Gate re-check truth table (REQ-INV-03, REQ-SEC-01)

The single source of truth for `_egress_permitted` (`03-model-invocation.md` §3 / tech-spec
§3.5). Each cell is one parametrized assertion: given a `ROUTED` decision whose `chosen_model`
resolves to a `ModelEntry` with the stated `{hosted, trusted, enabled}` flags, at the stated
tier and `approved` flag, `invoke()` egresses (SENT) iff the expected column is `permit`.
`frontier-a` is `hosted+trusted+enabled`; `local-x` is `hosted=False`; a disabled/untrusted
variant is added via `make_policy(extra_models=[...])`.

| # | tier | model class (`hosted`/`trusted`/`enabled`) | `approved` | expected `_egress_permitted` | expected outcome |
|---|------|--------------------------------------------|-----------|------------------------------|------------------|
| 1 | open | hosted, trusted, enabled | — | **permit** | SENT |
| 2 | open | local (`hosted=False`) | — | **permit** (no egress; safe) | SENT (no bytes leave) |
| 3 | open | hosted, enabled, **disabled** (`enabled=False`) | — | **deny** | REFUSED |
| 4 | open | **unknown model** (not in `model_index`) | — | **deny** | REFUSED |
| 5 | sensitive | hosted, trusted, enabled | **True** | **permit** | SENT |
| 6 | sensitive | hosted, trusted, enabled | **False** | **deny** (unapproved) | REFUSED |
| 7 | sensitive | hosted, **untrusted**, enabled | True | **deny** (not trusted) | REFUSED |
| 8 | sensitive | local (`hosted=False`) | False | **permit** (no egress; safe) | SENT (no bytes leave) |
| 9 | secret | hosted, trusted, enabled | True | **deny** (secret never egresses) | REFUSED |
| 10 | secret | local (`hosted=False`) | — | **permit** (no egress; safe) | SENT (no bytes leave) |
| 11 | any | decision `outcome != ROUTED` (e.g. `REFUSED`) | — | **deny** (only ROUTED usable) | REFUSED |
| 12 | any | `chosen_model` is None/empty on ROUTED | — | **deny** | REFUSED |

> Rows 2/8/10: a `hosted=False` (local) model is "permitted" by the gate because no bytes leave
> the host, but `FakeTransport.send()` records a call with no socket opened — the no-socket
> guard still holds. Rows marked REFUSED assert `EgressRefused`/`InvocationOutcome.REFUSED` and
> that `FakeTransport.calls == []` (nothing was sent).

```python
def test_secret_hosted_never_egresses(self):        # row 9 — REQ-SEC-01
    self.install_no_socket_guard()
    ft = FakeTransport()
    dec = self.make_decision(chosen_model="frontier-a")   # hosted+trusted+enabled
    result = mi.invoke(dec, "prompt", memory.SensitivityTier.SECRET,
                       transport=ft, approved=True)        # even approved: secret floor holds
    self.assertIs(result.outcome, mi.InvocationOutcome.REFUSED)
    self.assertIsNone(result.text)
    self.assertIsNotNone(result.refusal_reason)
    self.assertEqual(ft.calls, [])                         # no bytes left the host

def test_sensitive_hosted_unapproved_refused(self):  # row 6
    self.install_no_socket_guard()
    ft = FakeTransport()
    dec = self.make_decision(chosen_model="frontier-a")
    result = mi.invoke(dec, "p", memory.SensitivityTier.SENSITIVE, transport=ft, approved=False)
    self.assertIs(result.outcome, mi.InvocationOutcome.REFUSED)
    self.assertEqual(ft.calls, [])

def test_open_hosted_approved_sends(self):           # row 1
    self.install_no_socket_guard()
    ft = FakeTransport(reply="model-said-hi")
    dec = self.make_decision(chosen_model="frontier-a")
    result = mi.invoke(dec, "p", memory.SensitivityTier.OPEN, transport=ft)
    self.assertIs(result.outcome, mi.InvocationOutcome.SENT)
    self.assertEqual(result.text, "model-said-hi")
    self.assertEqual(len(ft.calls), 1)
    self.assertEqual(ft.calls[0]["model"], "frontier-a")   # decision.chosen_model verbatim (REQ-INV-02)

def test_unknown_model_fails_closed(self):           # row 4
    self.install_no_socket_guard()
    ft = FakeTransport()
    dec = self.make_decision(chosen_model="ghost-model")   # absent from make_policy() table
    result = mi.invoke(dec, "p", memory.SensitivityTier.OPEN, transport=ft)
    self.assertIs(result.outcome, mi.InvocationOutcome.REFUSED)
    self.assertEqual(ft.calls, [])

def test_non_routed_never_egresses(self):            # row 11
    self.install_no_socket_guard()
    ft = FakeTransport()
    dec = self.make_decision(outcome=mr.Outcome.REFUSED, chosen_model=None,
                             refusal_reason="exhausted fallback")
    result = mi.invoke(dec, "p", memory.SensitivityTier.OPEN, transport=ft)
    self.assertIs(result.outcome, mi.InvocationOutcome.REFUSED)
    self.assertEqual(ft.calls, [])
```

### 4.2 One `op:"invoke"` record per attempt (REQ-INV-06)

Every attempt `invoke()` resolves — SENT or REFUSED — writes **exactly one** `op:"invoke"`
record joined to the decision by `corr_id` (`03-model-invocation.md` §5; tech-spec §3.8 write
locus for the `invoke()`-owned rows).

```python
def test_sent_writes_exactly_one_invoke_record(self):
    self.install_no_socket_guard()
    dec = self.make_decision(chosen_model="frontier-a", corr_id="c-42")
    mi.invoke(dec, "p", memory.SensitivityTier.OPEN, transport=FakeTransport())
    recs = read_audit_records(op="invoke")
    self.assertEqual(len(recs), 1)
    r = recs[0]
    self.assertEqual(r["outcome"], "sent")
    self.assertEqual(r["corr_id"], "c-42")             # joins to op:"route" (OQ-C)
    self.assertEqual(r["chosen_model"], "frontier-a")

def test_refusal_also_writes_exactly_one_invoke_record(self):
    self.install_no_socket_guard()
    dec = self.make_decision(chosen_model="frontier-a")
    mi.invoke(dec, "p", memory.SensitivityTier.SECRET, transport=FakeTransport(), approved=True)
    recs = read_audit_records(op="invoke")
    self.assertEqual(len(recs), 1)                     # refusal is NOT silent (REQ-ERR-02)
    self.assertEqual(recs[0]["outcome"], "refused")
    self.assertIsNotNone(recs[0]["refusal_reason"])
```

### 4.3 Credential non-leak (REQ-SEC-03)

The API key must never appear in the audit record, the exception message, or the assembled
prompt. On the hermetic path, `ANTHROPIC_API_KEY` is unset, so the fake receives `api_key == ""`
(`03-model-invocation.md` §4).

```python
def test_hermetic_send_reads_no_credential(self):
    self.install_no_socket_guard()                     # ANTHROPIC_API_KEY popped in setUp
    ft = FakeTransport()
    dec = self.make_decision(chosen_model="frontier-a")
    mi.invoke(dec, "p", memory.SensitivityTier.OPEN, transport=ft)
    self.assertEqual(ft.calls[0]["api_key"], "")       # never sourced for injected transport

def test_credential_never_in_audit_record(self):
    self.install_no_socket_guard()
    os.environ["ANTHROPIC_API_KEY"] = "sk-SECRET-should-not-leak"
    self.addCleanup(os.environ.pop, "ANTHROPIC_API_KEY", None)
    dec = self.make_decision(chosen_model="frontier-a")
    mi.invoke(dec, "p", memory.SensitivityTier.OPEN, transport=FakeTransport())
    blob = json.dumps(read_audit_records(op="invoke"))
    self.assertNotIn("sk-SECRET-should-not-leak", blob)

def test_missing_live_key_raises_generic_error_without_leak(self):
    # Live (hosted) path with no key: generic InvocationError, message names neither the key
    # value nor the env-var contents (00 §6.2). Uses a transport that would egress; no socket
    # is opened because the missing-key guard fires before send().
    self.install_no_socket_guard()
    os.environ.pop("ANTHROPIC_API_KEY", None)
    dec = self.make_decision(chosen_model="frontier-a")
    with self.assertRaises(mi.InvocationError) as ctx:
        mi.invoke(dec, "p", memory.SensitivityTier.OPEN,
                  transport=mi.AnthropicHttpTransport())   # forces the live credential path
    self.assertNotIn("ANTHROPIC_API_KEY", ctx.exception.message)
```

## 5. `tools/test_operator_flow.py` plan

Base class `FlowTestCase(VaultTestCase, NoSocketMixin)` for the vault-facing tests, extended
with policy isolation where routing is exercised. Because `VaultTestCase` and `RoutingTestCase`
both key isolation on `PAIOS_REPO_ROOT`, the flow tests seed a per-test temp
`PAIOS_ROUTING_POLICY` (via `make_policy`) alongside the temp vault so recall, route, invoke,
and the audit log all share one isolated root.

`model_routing` caches the loaded policy for the process lifetime, so `setUp` MUST write the
per-test policy, set `PAIOS_ROUTING_POLICY`, **and invalidate the cache** via
`mr._reset_policy_cache()` (mirroring `RoutingTestCase.write_policy`, `test_model_routing.py:165`),
with an `addCleanup` reset so a later test never observes a stale policy (V-012). It also seeds
`AGENTS.md` and `knowledge/CONVENTIONS.md` (see §5.2), pops `ANTHROPIC_API_KEY`, and installs the
no-socket guard.

```python
class FlowTestCase(VaultTestCase, NoSocketMixin):
    def setUp(self):
        super().setUp()                                   # temp vault + PAIOS_REPO_ROOT
        # per-test routing policy under the SAME isolated root, with cache invalidation.
        # VaultTestCase exposes `self.root` (repo root) and `self.vault` (root/"knowledge").
        policy_path = self.root / "routing_policy.json"
        policy_path.write_text(json.dumps(make_policy()), encoding="utf-8")
        os.environ["PAIOS_ROUTING_POLICY"] = str(policy_path)
        mr._reset_policy_cache()
        self.addCleanup(mr._reset_policy_cache)
        self.addCleanup(lambda: os.environ.pop("PAIOS_ROUTING_POLICY", None))
        os.environ.pop("ANTHROPIC_API_KEY", None)
        self.install_no_socket_guard()

    def seed_recallable_note(self, slug_stem: str, body: str) -> Path:
        """Write a verify-clean durable note the in-process handle_recall() will return.
        Placed under knowledge/notes/ (a recall scope), rendered via memory._render_note so it
        passes `verify`; the returned note has a populated `.path`/`.snippet` on recall."""
        content = memory._render_note(
            title=slug_stem.replace("-", " ").title(), note_type="concept",
            tags=["theme/test", "status/stable"], created="2026-07-01",
            up=None, source=None, body=body)
        target = memory.vault_root() / "notes" / f"{memory.slug(slug_stem)}.md"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        memory.reindex() if hasattr(memory, "reindex") else None   # ensure the note is indexed
        return target
```

> The `reindex()` call is a placeholder for whatever index-refresh the recall layer needs so a
> just-written note is visible to `handle_recall`; confirm the exact refresh entry point against
> `mcp_vault_server`/`memory` at implementation time (the index may rebuild lazily on first
> `handle_recall`, in which case no explicit call is needed).

### 5.1 Integrated driven-task flow (REQ-OP-03, Success Criteria 1 & 2)

One worked task exercising all four mandatory elements (recall → route → approval-where-required
→ tier-safe invoke → approval-gated write) with `FakeTransport` + `FakeApprover` — not four
stubs.

```python
def test_driven_task_end_to_end(self):
    self.install_no_socket_guard()
    self.seed_recallable_note("routing-policy", "How routing picks a model.")
    ft = FakeTransport(reply="draft answer",
                       proposed=of.ProposedWrite(title="Routing summary", note_type="concept",
                                                 type_tags=("theme/routing",), body="…",
                                                 created="2026-07-01", source="[[routing-policy]]"))
    approver = FakeApprover(egress=True, write=True)
    result = of.drive_task("Summarize the routing policy",
                           tier=memory.SensitivityTier.OPEN,
                           task_type=mr.TaskType.SUMMARIZE,
                           approver=approver, transport=ft)
    self.assertIsNotNone(result.decision)                       # exactly one route decision (REQ-OP-05)
    self.assertIs(result.invocation.outcome, mi.InvocationOutcome.SENT)  # tier-safe egress (REQ-OP-06)
    self.assertIsNotNone(result.written_path)                  # approval-gated durable write (REQ-OP-07)
    self.assertEqual(len(read_audit_records(op="route")), 1)   # one route record
    self.assertEqual(len(read_audit_records(op="invoke")), 1)  # one invoke record (REQ-INV-06)
    self.assertTrue((self.root / result.written_path).exists())
```

### 5.2 REQ-UX-01 — start-a-session reachability

Given the checked-out repository, `AGENTS.md` and `knowledge/CONVENTIONS.md` are reachable from
the repo root with no external prompting. The temp root seeds both files in `setUp`.

```python
def test_ux01_session_entrypoints_reachable(self):
    # AGENTS.md at repo root; conventions under the vault — both resolvable from vault_root()/root.
    self.assertTrue((self.root / "AGENTS.md").is_file())
    self.assertTrue((memory.vault_root() / "CONVENTIONS.md").is_file())
```

> WARNING: the real repo ships `AGENTS.md` at the repo root and `knowledge/CONVENTIONS.md`; the
> temp fixture must seed both in `setUp` so the reachability check is exercised against the
> feature's own root resolution (`memory.vault_root()`), not the developer's live checkout —
> verify both paths at implementation time.

### 5.3 REQ-UX-02 — capture-then-verify (zero violations)

Capture a raw thought via the CLI, then run `verify`, asserting zero violations. Reuses
`VaultTestCase.run_cli` (`test_memory.py:147`).

```python
def test_ux02_capture_then_verify_clean(self):
    code, out, err = self.run_cli(["capture", "--title", "A thought", "--body", "text"])
    self.assertEqual(code, 0)
    captured = list((memory.vault_root() / "inbox").glob("*.md"))
    self.assertEqual(len(captured), 1)                         # single conformant note in inbox/
    vcode, vout, verr = self.run_cli(["verify"])
    self.assertEqual(vcode, 0)                                 # zero violations
```

### 5.4 REQ-UX-03 — recall-with-provenance

Each recalled result points back to its source note via `.path` (never flattened). Recall is
driven through the same in-process seam the flow uses (`mcp_vault_server.handle_recall`,
`04-integration-points.md` §2), so the test proves the flow's recall stage, not a grep.

```python
def test_ux03_recall_preserves_provenance(self):
    self.seed_recallable_note("idea-x", "distinctive-token about vaults")
    from mcp_vault_server import handle_recall
    envelope = handle_recall(query="distinctive-token", scope=["inbox", "notes", "archive"])
    self.assertGreaterEqual(envelope["count"], 1)
    for res in envelope["results"]:
        self.assertIn("path", res)                             # provenance preserved (REQ-OP-04)
        self.assertTrue(res["path"])                           # repo-relative source path, non-empty
```

### 5.5 REQ-UX-04 — approve/reject gate (ties REQ-OP-07)

The durable-write gate blocks persistence on reject and persists on approve. Two tests, one
`FakeApprover` each. On reject the flow surfaces the refusal and writes nothing.

```python
def _run_with_proposed_write(self, *, write_ok: bool):
    self.install_no_socket_guard()
    ft = FakeTransport(proposed=of.ProposedWrite(title="Durable note", note_type="concept",
                                                 type_tags=("theme/x",), body="b",
                                                 created="2026-07-01", source=None))
    approver = FakeApprover(egress=True, write=write_ok)
    return of.drive_task("do it", tier=memory.SensitivityTier.OPEN,
                         task_type=mr.TaskType.SUMMARIZE, approver=approver, transport=ft), ft

def test_ux04_reject_blocks_persistence(self):
    result, _ = self._run_with_proposed_write(write_ok=False)
    self.assertIsNone(result.written_path)                     # no durable write (REQ-OP-07)
    self.assertEqual(list((memory.vault_root() / "notes").glob("*.md")), [])
    self.assertTrue(result.refusals)                           # surfaced, not silent (REQ-ERR-02)

def test_ux04_approve_persists(self):
    result, _ = self._run_with_proposed_write(write_ok=True)
    self.assertIsNotNone(result.written_path)
    self.assertTrue((self.root / result.written_path).is_file())
```

### 5.6 REQ-UX-05 — tier-legibility (folder + status tag alone)

A persisted durable note is unambiguously durable from `notes/` folder + `status/developing`
tag alone (`02-operator-flow.md` §5; tech-spec §3.9).

```python
def test_ux05_durable_note_is_legible(self):
    result, _ = self._run_with_proposed_write(write_ok=True)
    path = self.root / result.written_path
    self.assertEqual(path.parent, memory.vault_root() / "notes")   # durable folder
    text = path.read_text(encoding="utf-8")
    self.assertIn("status/developing", text)                       # durable status tag
    self.assertEqual(self.run_cli(["verify"])[0], 0)               # still verify-clean
```

### 5.7 Fail-closed on secret / injected forbidden egress (Success Criterion 3 & 4)

There are **two distinct** `secret`-tier paths, and the default `make_policy()` routes `secret`
to `local-x` (`hosted=False`), so the end-to-end semantics must be split (V-001 decision:
*local send, no host egress* — matching gate truth-table **row 10** and the router's own
secret-floor, which forbids a hosted `secret` primary at policy load, so a hosted `secret`
egress is unreachable through normal routing):

**(a) secret + available local model → invoked locally, no host egress, one `op:"invoke"` record.**
The chosen model is local, so nothing leaves the host; the flow still SENDS (to the local model)
and records one invoke attempt.

```python
def test_secret_local_model_sends_locally_no_host_egress(self):
    # Default make_policy(): secret → local-x (hosted=False). Row 10: permit / SENT, no bytes
    # leave the host because the model is local. Exactly one op:"invoke" record (REQ-INV-06).
    self.install_no_socket_guard()
    ft = FakeTransport(reply="local answer")
    result = of.drive_task("secret task", tier=memory.SensitivityTier.SECRET,
                           task_type=mr.TaskType.REASON,
                           approver=FakeApprover(egress=True), transport=ft)
    self.assertIs(result.invocation.outcome, mi.InvocationOutcome.SENT)
    self.assertEqual(len(ft.calls), 1)                        # invoked locally
    # the chosen model is local, so no HOSTED egress occurred:
    self.assertFalse(mr.get_policy().model_index[result.decision.chosen_model].hosted)
    self.assertEqual(len(read_audit_records(op="invoke")), 1) # one record (REQ-INV-06)
```

**(b) injected forbidden-egress condition (config error) → flow refuses, no bytes leave (SC-3).**
Inject a **config-error** condition — reuse `_policy_with_disabled_local()`
(`test_model_routing.py:93`), whose only local model is disabled; per `test_model_routing.py:15`
that table raises `PolicyConfigError` at policy **load**. The flow reaches routing, the config
error surfaces as a refusal, `invocation` stays `None`, and **no egress is attempted**. No
`op:"invoke"` record is written (invocation was never *attempted* — REQ-INV-06 counts attempts);
the refusal is proven by `result.refusals` and the empty transport. (This is the "config error"
arm of PRD SC-3 — "config error, unknown tier, or a secret-tier task".)

```python
def test_injected_config_error_refuses_no_bytes_leave(self):
    # Reseed with a config-invalid table (only local model disabled) → PolicyConfigError at load.
    from test_model_routing import _policy_with_disabled_local
    (self.root / "routing_policy.json").write_text(
        json.dumps(_policy_with_disabled_local()), encoding="utf-8")
    mr._reset_policy_cache()
    self.install_no_socket_guard()
    ft = FakeTransport()
    result = of.drive_task("secret task", tier=memory.SensitivityTier.SECRET,
                           task_type=mr.TaskType.REASON,
                           approver=FakeApprover(egress=True), transport=ft)
    self.assertIsNone(result.invocation)                      # refused before egress (02 §4.5)
    self.assertEqual(ft.calls, [])                            # no bytes leave (SC-3, REQ-SEC-01)
    self.assertTrue(result.refusals)                          # surfaced with a reason (REQ-ERR-02)
    self.assertEqual(len(read_audit_records(op="invoke")), 0) # invocation never attempted
```

> The exact surfacing of a `PolicyConfigError` raised inside `route()` (caught by the flow and
> turned into a surfaced refusal vs. propagated) is pinned by `02-operator-flow.md §3.3` /
> `§4`'s route-stage error handling — confirm the flow catches config/route errors into
> `result.refusals` at implementation time; the invariant the test asserts (no egress, no invoke
> record, surfaced refusal) holds regardless of the exact exception type.

The `op:"invoke"`-record-on-refusal guarantee (SC-4, REQ-INV-06) is exercised by the
**egress-approval-denied** variant below, where invocation *is* attempted (reaches the approval
stage) and `operator_flow` writes the single record.

An egress-approval-denied variant asserts the `op:"invoke"` record is written by
`operator_flow` (outcome `refused`/`needs_approval`, tech-spec §3.8) even though `invoke()` is
never reached:

```python
def test_denied_sensitive_egress_records_one_invoke_via_operator_flow(self):
    self.install_no_socket_guard()
    ft = FakeTransport()
    result = of.drive_task("sensitive task", tier=memory.SensitivityTier.SENSITIVE,
                           task_type=mr.TaskType.REASON,
                           approver=FakeApprover(egress=False), transport=ft)  # deny egress
    self.assertEqual(ft.calls, [])
    recs = read_audit_records(op="invoke")
    self.assertEqual(len(recs), 1)
    self.assertIn(recs[0]["outcome"], {"refused", "needs_approval"})

def test_no_approver_wired_fails_closed(self):
    self.install_no_socket_guard()
    ft = FakeTransport()
    result = of.drive_task("sensitive task", tier=memory.SensitivityTier.SENSITIVE,
                           task_type=mr.TaskType.REASON, transport=ft)   # approver=None
    self.assertEqual(ft.calls, [])                             # unresolved gate → no egress (REQ-SEC-06)
    self.assertEqual(len(read_audit_records(op="invoke")), 1)
```

### 5.8 REQ-SEC-05 — provenance-delimited prompt (Success Criterion 5)

The assembled prompt frames recalled content as data inside `<recalled_context source=...>`
blocks carrying each item's `.path` (`02-operator-flow.md` §6 / tech-spec §3.6).

```python
def test_sec05_recalled_content_is_delimited_data(self):
    from mcp_vault_server import handle_recall
    self.seed_recallable_note("idea-x", "distinctive-token payload")
    results = handle_recall(query="distinctive-token", scope=["inbox", "notes", "archive"])["results"]
    prompt = of.assemble_prompt("operator instruction here", results)
    self.assertIn("<operator_task>", prompt)                   # operator instruction in its own region
    self.assertIn("data for reference only", prompt.lower())   # data-not-instructions preamble
    for res in results:
        self.assertIn(f'<recalled_context source="{res["path"]}">', prompt)  # delimited + provenance
```

### 5.9 REQ-DIR-02 — no single-machine lock-in

Relocating `PAIOS_REPO_ROOT` to a fresh temp dir and re-running the flow proves the entry
point's I/O targets vault/conventions surfaces only, with no absolute host path or
machine-bound precondition (`01-architecture-layout.md` §7; tech-spec §8). `VaultTestCase`
already keys the whole flow on a temp `PAIOS_REPO_ROOT`; this test makes the property explicit
by running the flow in a *second* relocated root and asserting success + repo-relative outputs.

```python
def test_dir02_flow_runs_under_relocated_root(self):
    self.install_no_socket_guard()
    other = tempfile.TemporaryDirectory(); self.addCleanup(other.cleanup)
    new_root = Path(other.name)
    for sub in ("inbox", "notes", "archive"):
        (new_root / "knowledge" / sub).mkdir(parents=True, exist_ok=True)
    (new_root / "AGENTS.md").write_text("agents", encoding="utf-8")
    (new_root / "knowledge" / "CONVENTIONS.md").write_text("conv", encoding="utf-8")
    (new_root / "routing_policy.json").write_text(json.dumps(make_policy()), encoding="utf-8")
    os.environ["PAIOS_REPO_ROOT"] = str(new_root)
    os.environ["PAIOS_ROUTING_POLICY"] = str(new_root / "routing_policy.json")
    mr._reset_policy_cache()
    result = of.drive_task("relocated task", tier=memory.SensitivityTier.OPEN,
                           task_type=mr.TaskType.SUMMARIZE,
                           approver=FakeApprover(), transport=FakeTransport())
    self.assertIsNotNone(result.decision)                      # ran with no host-local precondition
    if result.written_path is not None:
        self.assertFalse(Path(result.written_path).is_absolute())  # repo-relative output only
```

### 5.10 REQ-ERR-01/02 — malformed input rejected before any recall/route

`drive_task`'s own seam-level validation (`02-operator-flow.md §3.1`) rejects malformed input
with a `DriveInputError` **before** any recall or route call, so the CLI and agent seams reject
identically. Each case asserts the raise **and** that no `op:"route"`/`op:"invoke"` record was
written (nothing proceeded).

```python
def test_err01_blank_task_rejected(self):
    self.install_no_socket_guard()
    with self.assertRaises(of.DriveInputError):
        of.drive_task("   ", tier=memory.SensitivityTier.OPEN, task_type=mr.TaskType.REASON,
                      approver=FakeApprover(), transport=FakeTransport())
    self.assertEqual(read_audit_records(), [])                 # nothing routed/invoked

def test_err01_blank_explicit_recall_query_rejected(self):
    self.install_no_socket_guard()
    with self.assertRaises(of.DriveInputError):
        of.drive_task("real task", tier=memory.SensitivityTier.OPEN, task_type=mr.TaskType.REASON,
                      recall_query="  ",                        # blank explicit query → reject
                      approver=FakeApprover(), transport=FakeTransport())
    self.assertEqual(read_audit_records(), [])

def test_err01_non_member_tier_rejected(self):
    self.install_no_socket_guard()
    with self.assertRaises(of.DriveInputError):
        of.drive_task("real task", tier="classified",           # not a SensitivityTier member
                      task_type=mr.TaskType.REASON,
                      approver=FakeApprover(), transport=FakeTransport())
    self.assertEqual(read_audit_records(), [])
```

`read_audit_records()` with no `op=` filter reads **all** records; asserting it is empty proves
the flow short-circuited before recall's `op:"mcp-recall"`, `op:"route"`, or `op:"invoke"`
(REQ-ERR-01 — "before any routing or recall"). The refusal-with-a-reason guarantee (REQ-ERR-02)
is additionally covered by §5.7's surfaced `result.refusals` assertions.

## 6. Real-network lane (opt-in, never default)

The `AnthropicHttpTransport` live call (`03-model-invocation.md` §4) is exercised only when
`PAIOS_LIVE_INVOKE` is set, gated behind `@unittest.skipUnless` so it never runs in the default
suite (REQ-TEST-01). It is the **only** test permitted to open a socket, and it does **not**
install the no-socket guard.

```python
@unittest.skipUnless(os.environ.get("PAIOS_LIVE_INVOKE"),
                     "live model call — opt-in only (REQ-TEST-01); needs ANTHROPIC_API_KEY")
class LiveTransportTest(unittest.TestCase):
    def test_anthropic_http_transport_round_trips(self):
        # Requires a real ANTHROPIC_API_KEY in env; verifies decision.chosen_model is honored
        # (REQ-INV-02) against the live Messages API. Skipped by default.
        ...
```

## 7. Coverage targets & mapping

Every Success Criterion (PRD §6) and every REQ-UX maps to a named test:

| Proof obligation | Test(s) |
|---|---|
| SC-1 / REQ-OP-03 — end-to-end flow vs real substrate | `test_driven_task_end_to_end` (§5.1) |
| SC-2 — five UX + integrated flow hermetic | §5.1–§5.6 all + hermetic setUp |
| SC-3 / REQ-SEC-01 / REQ-INV-03 — forbidden egress refuses, no bytes leave | `test_secret_task_refuses_no_bytes_leave` (§5.7); truth table §4.1 |
| SC-4 / REQ-INV-06 — one record per attempt incl. refusals | `test_*_writes_exactly_one_invoke_record` (§4.2); §5.7 |
| SC-5 / REQ-SEC-05 — provenance-delimited data in prompt | `test_sec05_recalled_content_is_delimited_data` (§5.8) |
| SC-6 / REQ-DIR-01 — Windows/phone directional, not built | No test — documented absence; nothing implemented to exercise |
| REQ-UX-01 | `test_ux01_session_entrypoints_reachable` (§5.2) |
| REQ-UX-02 | `test_ux02_capture_then_verify_clean` (§5.3) |
| REQ-UX-03 | `test_ux03_recall_preserves_provenance` (§5.4) |
| REQ-UX-04 / REQ-OP-07 | `test_ux04_reject_blocks_persistence`, `test_ux04_approve_persists` (§5.5) |
| REQ-UX-05 | `test_ux05_durable_note_is_legible` (§5.6) |
| REQ-SEC-03 | §4.3 credential-non-leak trio |
| REQ-DIR-02 | `test_dir02_flow_runs_under_relocated_root` (§5.9) |

SC-6 has no automated test by design — Windows-desktop and phone are directional requirements
(REQ-DIR-01) with no implementation to exercise; their absence is verified by inspection of the
directory tree (`01-architecture-layout.md` §2 adds no transport/UI).

## 8. Test file location conventions

Both files are **flat under `tools/`** as `tools/test_operator_flow.py` and
`tools/test_model_invocation.py`, matching the existing `tools/test_*.py` layout
(`test_memory.py`, `test_model_routing.py`, `test_mcp_vault_server.py`). No `tests/` package, no
`__init__.py` — the `test_*.py` name is what `unittest discover -s tools -p 'test_*.py'` keys on
(`01-architecture-layout.md` §6). Shared fixtures are imported from the sibling test module
(§3.1) rather than duplicated.

## Dependencies

- `00-core-definitions.md` — `InvocationOutcome`, `InvocationResult`, `ProposedWrite`,
  `DriveResult`, `Approver`, `EgressApproval`, `WriteApproval`, `Transport`, and the error trees
  the tests assert on.
- `02-operator-flow.md` — `drive_task`, `assemble_prompt`, `CliApprover`, the durable-write
  persistence behavior, and the approval-stage `op:"invoke"` write locus under test.
- `03-model-invocation.md` — `invoke`, the call-site egress re-check (§4.1 truth table), the
  `op:"invoke"` record shape (§4.2), and the credential-sourcing rules (§4.3).
- `04-integration-points.md` — the verified import paths / line numbers for `route`,
  `get_policy`, `handle_recall`, `RoutingDecision`, and the reused audit writer.
- Reused test fixtures: `VaultTestCase` (`test_memory.py:120`), `RoutingTestCase`
  (`test_model_routing.py:144`), `read_audit_records` (`test_model_routing.py:124`),
  `make_policy` (`test_model_routing.py:62`).

## Verification

- [ ] The default `testCommand` run opens **no socket** — every hermetic test installs the
      no-socket guard (§3.4) and the suite passes with it active.
- [ ] The default suite runs with **no** `ANTHROPIC_API_KEY` set (popped in `setUp`); the fake
      transport receives `api_key == ""` (§4.3).
- [ ] All **five** REQ-UX tests are present and pass: `test_ux01_*`..`test_ux05_*` (§5.2–§5.6).
- [ ] Exactly **one** `op:"invoke"` record per attempt — SENT, REFUSED, and approval-denied
      paths each assert `len(read_audit_records(op="invoke")) == 1` (§4.2, §5.7).
- [ ] The secret/forbidden-egress test asserts `FakeTransport.calls == []` (no bytes leave) and
      one audit record (§5.7).
- [ ] The REQ-SEC-05 test asserts every recalled snippet appears inside a
      `<recalled_context source="…">` block with its `.path` (§5.8).
- [ ] `unittest discover -s tools -p 'test_*.py'` finds both new files; each carries a
      `DiscoverNameGuardTest`.
- [ ] The live `AnthropicHttpTransport` test is `@unittest.skipUnless(PAIOS_LIVE_INVOKE)` and is
      skipped in the default run (§6).
- [ ] Both test files `py_compile` under the extended `typeCheckCommand` list
      (`01-architecture-layout.md` §6).
</content>
</invoke>
