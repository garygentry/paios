# 03 — Model Invocation Client (deployment-interface)

> Feature: `deployment-interface` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> The thin, injectable model-invocation client `tools/model_invocation.py` — the **only**
> module in the feature that places bytes on the wire. It re-checks the tier egress gate
> **independently** at the call site (fail-closed), sources the provider credential lazily and
> only for an actual-egress transport, sends via an injectable `Transport`, and writes exactly
> one `op:"invoke"` audit record per attempt.
>
> All shared types/enums/errors used here are **defined in `00-core-definitions.md`** and are
> only referenced (not redefined) below. The layout, export surface, and module dependency graph
> are in `01-architecture-layout.md`. The orchestration that calls this client — and the
> approval-stage `op:"invoke"` records it writes itself — lives in `02-operator-flow.md`. Exact
> import paths / line numbers for reused seams are pinned in `04-integration-points.md`.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-INV-01 | Thin client that actually calls a hosted model | 2, 4 |
| REQ-INV-02 | Honor the routing decision — never select/override the model | 2, 4 |
| REQ-INV-03 | Gate re-checked at the call site — fail closed | 3 |
| REQ-INV-04 | Injectable transport seam | 4 |
| REQ-INV-05 | Approval before live sensitive egress (re-honored here via `approved`) | 3 |
| REQ-INV-06 | Exactly one audit record per invocation attempt | 6 |
| REQ-SEC-01 | Fail closed on any uncertainty (no egress) | 3, 7 |
| REQ-SEC-03 | Credentials env-only; never logged / in errors / in prompt | 5, 6, 7 |
| REQ-TEST-01 | Hermetic default suite — no socket, no key, injected fake | 4, 5 |
| OQ-C | Per-invocation audit record shape joined by `corr_id` | 6 |

## 1. Purpose & scope

`model_invocation.py` is the feature's **first real model egress** (tech-spec §1). It exists so
that "drives real model-backed work" is literally true end-to-end: given a `RoutingDecision`
already produced by `model_routing.route`, an assembled prompt, and the caller-declared tier, it
either sends the request to the chosen model and returns its text, or refuses to send and returns
a structured refusal. It **never** decides *which* model to call — that authority belongs to
`route` (REQ-INV-02); this client only *executes or refuses* the routed decision.

Responsibilities (and non-responsibilities):

- **Does**: independent call-site egress re-check (§3), lazy egress-only credential sourcing
  (§5), transport dispatch (§4), one `op:"invoke"` audit record per attempt (§6), fail-closed
  refusal signalling (§7).
- **Does NOT**: select/override the model (uses `decision.chosen_model` verbatim — REQ-INV-02);
  perform recall, prompt assembly, or durable writes (those are `operator_flow`, §`02`); resolve
  the approval *interaction* — it receives an already-resolved `approved: bool` from
  `operator_flow` (§3.4 of the tech-spec). Because approval is resolved upstream **before**
  `invoke()` is reached, `invoke()` itself only ever writes outcome `sent` or `refused` — never
  `needs_approval` (that locus is `operator_flow`; see §6 write-locus table and
  `00-core-definitions.md` §2.1).

**OQ-C** is answered here (§6): the record is a **companion** `op:"invoke"` JSON line joined to
the router's `op:"route"` record by `corr_id`, containing no secret content and guaranteeing one
record per attempt including refusals.

## 2. `invoke()` — public entry point (REQ-INV-01, REQ-INV-02)

The single public function. Signature and docstring (tech-spec §3.7); binds to `InvocationResult`
/ `InvocationOutcome` from `00-core-definitions.md` §2–§3 and `EgressRefused` / `InvocationError`
from `00-core-definitions.md` §6.2.

```python
from __future__ import annotations

import os
import sys

from memory import SensitivityTier, _audit_path, _rotate_audit   # 04-integration-points.md §2
from model_routing import Outcome, RoutingDecision, get_policy    # 04-integration-points.md §2

# InvocationOutcome, InvocationResult, Transport, InvocationError, EgressRefused
# are defined in 00-core-definitions.md §2/§3/§4.2/§6.2 and live in this module.


def invoke(
    decision: RoutingDecision,
    prompt: str,
    tier: SensitivityTier,
    *,
    transport: Transport | None = None,
    approved: bool = False,
) -> InvocationResult:
    """Execute or refuse the routed model call for one driven task (REQ-INV-01).

    NEVER selects or overrides the model — uses ``decision.chosen_model`` verbatim
    (REQ-INV-02). Before any bytes leave the host, re-derives the egress verdict
    INDEPENDENTLY from ``get_policy()`` (``_egress_permitted``, §3); if egress is
    forbidden it fails closed, writes a single ``op:"invoke"`` record with
    ``outcome=REFUSED`` (§6), and raises ``EgressRefused`` — no bytes leave the host
    (REQ-INV-03, REQ-SEC-01). Otherwise it sources ``ANTHROPIC_API_KEY`` lazily and
    only for a ``hosted`` transport (§5), calls ``transport.send(...)``, writes a
    single ``op:"invoke"`` record with ``outcome=SENT`` (§6), and returns the model
    text.

    Args:
        decision:  The single ``RoutingDecision`` from ``model_routing.route`` for this
                   task. ``chosen_model`` is used verbatim; ``corr_id`` joins the audit
                   records. Only ``outcome is Outcome.ROUTED`` is usable for egress.
        prompt:    The assembled prompt (``operator_flow.assemble_prompt``, §02/§3.6).
                   Opaque payload — never logged, never placed in any exception (REQ-SEC-03).
        tier:      The caller-declared ``SensitivityTier`` (never inferred; REQ-OP-06).
        transport: Injectable ``Transport`` seam (REQ-INV-04). Defaults to
                   ``AnthropicHttpTransport`` for the live path; the hermetic suite always
                   injects a fake (REQ-TEST-01). A ``None`` default is materialized only on
                   the actual-egress path, after the gate passes.
        approved:  Whether the upstream approval boundary (``operator_flow``, tech-spec §3.4)
                   authorized live ``sensitive``-tier egress. Re-honored by the gate (§3);
                   an unapproved ``sensitive`` hosted call fails closed (REQ-INV-05).

    Returns:
        InvocationResult with ``outcome is InvocationOutcome.SENT`` and populated ``text``
        on success. (A fail-closed verdict RAISES ``EgressRefused`` rather than returning a
        REFUSED result — see §7 for the return-vs-raise contract.)

    Raises:
        EgressRefused:   the §3 re-check failed closed (secret tier, unknown/disabled model,
                         unapproved sensitive, non-ROUTED decision, or any uncertainty). Carries
                         the reason; the ``op:"invoke"`` record (outcome=REFUSED) is already
                         written before this is raised (REQ-INV-06).
        InvocationError: a live-path failure that is NOT a gate refusal — missing credential on
                         the egress path (§5) or a ``transport.send`` failure. The message names
                         neither the key value nor the env-var contents (REQ-SEC-03).
    """
```

### 2.1 Control flow (normative)

```
1. verdict = _egress_permitted(decision, tier, approved=approved)      # §3, independent re-derive
2. if not verdict:
       reason = _refusal_reason(decision, tier, approved=approved)     # §3.1
       _write_invoke_record(decision, tier, InvocationOutcome.REFUSED, reason)   # §6
       raise EgressRefused(reason)                                      # §7
3. # verdict is True → egress or a safe local send is permitted
   entry = get_policy().model_index[decision.chosen_model]             # present: gate proved it
   transport = transport or AnthropicHttpTransport()                   # §4 default (live path only)
   api_key = _api_key_for(entry)                                       # §5 lazy, egress-only
   try:
       text = transport.send(model=decision.chosen_model, prompt=prompt, api_key=api_key)
   except Exception as exc:
       raise InvocationError("model transport failed") from exc        # §7 no payload/key leak
   _write_invoke_record(decision, tier, InvocationOutcome.SENT, None)  # §6
   return InvocationResult(
       outcome=InvocationOutcome.SENT,
       corr_id=decision.corr_id,
       chosen_model=decision.chosen_model,
       text=text,
       refusal_reason=None,
   )
```

Exactly one `_write_invoke_record` call is reached on every path through `invoke()` (the refusal
branch writes then raises; the send branch writes then returns) — REQ-INV-06 (§6).

## 3. Call-site egress re-check — fail closed (REQ-INV-03, REQ-INV-05, REQ-SEC-01)

`invoke()` does **not** trust the passed `RoutingDecision`'s embedded trust. It re-derives the
egress verdict **independently** from `model_routing`'s public policy surface. Reproduce this
function verbatim from tech-spec §3.5:

```python
def _egress_permitted(
    decision: RoutingDecision,
    tier: SensitivityTier,
    *,
    approved: bool,
) -> bool:
    """Independently re-derive whether egress is permitted for this decision+tier.

    Uses ONLY the public policy surface (``get_policy().model_index`` →
    ``ModelEntry.{hosted,trusted,enabled}``), never the decision's own trust claim and
    never a ``model_routing`` internal. Any uncertainty yields False → refusal, never
    egress (REQ-INV-03, REQ-SEC-01)."""
    if decision.outcome is not Outcome.ROUTED or not decision.chosen_model:
        return False                                    # only ROUTED is usable for egress
    entry = get_policy().model_index.get(decision.chosen_model)
    if entry is None or not entry.enabled:
        return False                                    # unknown/disabled model → fail closed
    if not entry.hosted:
        return True                                     # local model → no egress, always safe
    # hosted model from here on:
    if tier is SensitivityTier.SECRET:
        return False                                    # secret never egresses (REQ-INV-03)
    if tier is SensitivityTier.SENSITIVE:
        return approved and entry.trusted               # sensitive hosted needs approval + trusted
    return tier is SensitivityTier.OPEN                 # open may egress; any other value → False
```

**Branch-by-branch rationale:**

1. **Non-`ROUTED` / no `chosen_model` → `False`.** `chosen_model` is usable for egress ONLY when
   `outcome is Outcome.ROUTED` (`00-core-definitions.md` §5; `RoutingDecision` docstring,
   `model_routing.py:105`). A `REFUSED` or `NEEDS_APPROVAL` decision, or a null model, is never
   egressable. (In the normal flow `operator_flow` resolves `NEEDS_APPROVAL` upstream and only
   calls `invoke()` on a `ROUTED` re-route — tech-spec §3.3 — but the guard is defense-in-depth.)
2. **Unknown / disabled model → `False`.** The re-check indexes `get_policy().model_index` fresh.
   If the chosen model is absent (policy reloaded/renamed) or `not entry.enabled`, egress fails
   closed regardless of what the decision claimed.
3. **`not entry.hosted` (local model) → `True`.** A local model performs no network egress, so a
   send to it is always safe — no tier restriction applies, no credential is needed (§5).
4. **Hosted + `SECRET` → `False`.** The `secret`-no-egress floor: secret-tier data never leaves
   the host, even under approval or config error (REQ-INV-03, REQ-SEC-01).
5. **Hosted + `SENSITIVE` → `approved and entry.trusted`.** Sensitive hosted egress requires
   BOTH the resolved upstream approval (REQ-INV-05) AND a `trusted` provider entry. Missing
   either fails closed.
6. **Hosted + `OPEN` → `True`.** Open work may egress without an approval gate (REQ-SEC-04).
7. **Any other tier value → `False`** (the final `return tier is SensitivityTier.OPEN` yields
   `False` for anything not matched above) — most-restrictive outcome on uncertainty (REQ-SEC-01).

**Independence guarantee.** This function re-derives the verdict from `get_policy().model_index`
(NOT from the passed decision's trust), which is exactly the point of REQ-INV-03 / REQ-SEC-01: a
stale, tampered, or optimistic `RoutingDecision` cannot force egress that the current policy would
forbid. The public seams it relies on, verified against source:

- `get_policy(*, force_reload: bool = False) -> Policy` — public, `model_routing.py:405`.
- `Policy.model_index: dict[str, ModelEntry]` — public field on `class Policy`,
  `model_routing.py:172` (class at `:163`).
- `class ModelEntry` — `model_routing.py:144`; public fields `hosted: bool` (`:148`),
  `trusted: bool` (`:149`), `enabled: bool` (`:151`) — verified present. (`id: str` `:147`,
  `tools: bool` `:150` also public but unused by this gate.)
- `Outcome.ROUTED` — `model_routing.py:50` (enum at `:48`).
- `RoutingDecision.{outcome, chosen_model, corr_id, refusal_reason}` — `model_routing.py:105`
  (fields `:109`, `:110`, `:117`, `:119`).

The gate never touches `model_routing._apply_egress_gate` or any other underscore-internal.

### 3.1 Refusal reason mapping

On a `False` verdict `invoke()` derives a stable, content-free reason string for the audit record
and the `EgressRefused` message. It re-runs the same predicate branches to classify (no payload,
no model trust internals leaked):

| Condition (first match wins) | `refusal_reason` |
|---|---|
| `decision.outcome is not Outcome.ROUTED` or no `chosen_model` | `"not_routed"` |
| model absent from `model_index` or `not entry.enabled` | `"unknown_or_disabled_model"` |
| hosted + `SECRET` | `"secret_no_egress"` |
| hosted + `SENSITIVE` + `not approved` | `"sensitive_requires_approval"` |
| hosted + `SENSITIVE` + `approved` + `not entry.trusted` | `"sensitive_untrusted_model"` |
| any other (unexpected tier) | `"fail_closed_uncertain"` |

These reason codes are the only tier/model classification that appears in the log — never the
prompt, recalled content, task body, or credential (REQ-SEC-03/05).

## 4. `Transport` Protocol & reference `AnthropicHttpTransport` (REQ-INV-04, REQ-INV-02, REQ-TEST-01)

### 4.1 `Transport` Protocol

The injectable seam is **defined in `00-core-definitions.md` §4.2** and is not redefined here.
For reference, its contract:

```python
class Transport(Protocol):
    def send(self, *, model: str, prompt: str, api_key: str) -> str: ...  # returns model text
```

- Called **only after** the §3 re-check passes (fail-closed).
- `model` is `decision.chosen_model` verbatim — the client never substitutes a model (REQ-INV-02).
- `api_key` is `""` for a non-egress / injected-fake transport and is never logged (REQ-SEC-03).
- The default hermetic suite injects a fake implementation; the client opens **no socket** in the
  default suite (REQ-TEST-01, asserted by a `socket.socket`-raises guard — `06-testing-strategy.md`).

### 4.2 Reference `AnthropicHttpTransport` (opt-in / manual only)

The single real implementation: a stdlib `urllib.request` POST to the Anthropic Messages API. It
is the default `transport` materialized only on the actual-egress path (§2.1) but is exercised
**opt-in / manually only** — never in the default suite (REQ-TEST-01; the live lane is gated
behind `PAIOS_LIVE_INVOKE`, `06-testing-strategy.md` §5). No provider SDK; stdlib only, per the
repo's stdlib-only convention (`01-architecture-layout.md` §1).

```python
import json
import urllib.request

_ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages"
_ANTHROPIC_VERSION = "2023-06-01"
_ANTHROPIC_MAX_TOKENS = 1024
_ANTHROPIC_TIMEOUT_S = 60


class AnthropicHttpTransport:
    """Reference live transport: stdlib ``urllib.request`` POST to the Anthropic Messages API.

    ``decision.chosen_model`` (passed as ``model``) is the request model id — this transport
    NEVER chooses or overrides the model (REQ-INV-02). Opt-in / manual only; never in the
    default suite (REQ-TEST-01). No SDK — stdlib only."""

    def send(self, *, model: str, prompt: str, api_key: str) -> str:
        body = json.dumps(
            {
                "model": model,                         # decision.chosen_model verbatim
                "max_tokens": _ANTHROPIC_MAX_TOKENS,
                "messages": [{"role": "user", "content": prompt}],
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            _ANTHROPIC_MESSAGES_URL,
            data=body,
            method="POST",
            headers={
                "content-type": "application/json",
                "anthropic-version": _ANTHROPIC_VERSION,
                "x-api-key": api_key,                   # never logged (REQ-SEC-03)
            },
        )
        with urllib.request.urlopen(req, timeout=_ANTHROPIC_TIMEOUT_S) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        # Anthropic Messages API returns {"content": [{"type": "text", "text": "..."}], ...}
        blocks = payload.get("content", [])
        return "".join(
            b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text"
        )
```

Note: `AnthropicHttpTransport.send` never inspects, logs, or re-emits `api_key`; it flows into the
`x-api-key` header only. Any `urllib`/`json` failure propagates as a plain exception and is
wrapped by `invoke()` into a payload-free `InvocationError` (§2.1, §7).

## 5. Credential sourcing — lazy, egress-only (REQ-SEC-03, REQ-TEST-01)

`ANTHROPIC_API_KEY` is read from the **environment only** (never a file, never the vault), and
**lazily**: only *after* the §3 re-check has returned `True` **and** only for an actual-egress
(`hosted`) transport, immediately before `transport.send(...)`.

```python
def _api_key_for(entry: ModelEntry) -> str:
    """Source the provider credential lazily, egress-only (REQ-SEC-03).

    Returns "" for a non-egress (local, ``hosted=False``) send — no credential is needed and
    none is read, so the hermetic suite runs with NO ``ANTHROPIC_API_KEY`` set (REQ-TEST-01).
    For a ``hosted`` model a missing/empty key raises a generic ``InvocationError`` whose
    message names NEITHER the key value NOR the env-var contents (REQ-SEC-03)."""
    if not entry.hosted:
        return ""                                       # local send: no credential needed/read
    key = os.environ.get("ANTHROPIC_API_KEY", "")
    if not key:
        raise InvocationError("model credential is not configured")   # no key/var contents leaked
    return key
```

Consequences (all REQ-SEC-03 / REQ-TEST-01):

- **Fail-closed / refused path** (§3 verdict `False`): `_api_key_for` is never reached — the key
  is never read for a refusal.
- **Local (`hosted=False`) path**: returns `""`; no env read of the key value is required.
- **Injected-fake transport** (default suite): the transport is `hosted`-agnostic, but because the
  fake is only ever injected for tests that route to whatever the fixture policy declares, and the
  default suite sets **no** `ANTHROPIC_API_KEY`, tests exercising a local/non-egress model receive
  `api_key=""`; tests exercising the hosted-egress path either set a dummy key in-fixture or assert
  the missing-key `InvocationError`. The client never opens a socket regardless (§4.1).
- **Missing live key on a hosted send**: generic `InvocationError("model credential is not
  configured")` — the message contains neither the key value nor the variable's contents; it does
  not even echo the variable name's *value*. (Using the literal string `ANTHROPIC_API_KEY` as a
  configuration hint is acceptable; the prohibition is on leaking the *secret value*, per
  REQ-SEC-03 and `00-core-definitions.md` §6.2.)

The credential is used **solely** to fulfill the routed decision (REQ-INV-02) and is never
re-delegated to any tool or downstream call (REQ-SEC-06); it never enters the prompt, the audit
record (§6), or any exception (§7).

## 6. Per-invocation audit record — `op:"invoke"` (REQ-INV-06, OQ-C)

Every invocation attempt writes **exactly one** companion record with `op:"invoke"` to the shared
audit log, joined to the routing decision by `corr_id`. Reproduce the shape from tech-spec §3.8:

```json
{"ts":"…","op":"invoke","corr_id":"<decision.corr_id>","tier":"sensitive",
 "chosen_model":"frontier-a","outcome":"sent","refusal_reason":null}
```

Written via the reused `memory` audit seams (rotate-then-append one JSON line, catching `OSError`
→ stderr warning), mirroring the established `memory` write pattern (`memory.py:1645-1650`):

```python
import datetime
import json


def _write_invoke_record(
    decision: RoutingDecision,
    tier: SensitivityTier,
    outcome: InvocationOutcome,
    refusal_reason: str | None,
) -> None:
    """Append exactly one ``op:"invoke"`` JSONL record to the shared audit log (REQ-INV-06).

    Joined to the router's ``op:"route"`` record by ``decision.corr_id`` (OQ-C). Contains NO
    prompt text, recalled content, credential, or task body (REQ-SEC-03/05). Reuses
    ``memory._rotate_audit`` + ``memory._audit_path`` (rotate-then-append). An ``OSError`` on the
    write is demoted to a stderr warning — observability is best-effort and never blocks or
    changes the egress decision (matches ``memory``'s audit convention)."""
    payload = {
        "ts": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "op": "invoke",
        "corr_id": decision.corr_id,
        "tier": tier.value,
        "chosen_model": decision.chosen_model,          # may be None on a not_routed refusal
        "outcome": outcome.value,                        # "sent" | "refused" (invoke() never writes needs_approval)
        "refusal_reason": refusal_reason,                # reason code (§3.1) on refusal; None on sent
    }
    try:
        _rotate_audit()                                  # memory.py:1653
        with _audit_path().open("a", encoding="utf-8") as fh:   # memory.py:543
            fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
    except OSError as exc:                               # best-effort, never fatal
        print(f"warning: could not write invoke audit log: {exc}", file=sys.stderr)
```

Verified reused seams:

- `memory._rotate_audit() -> None` — `memory.py:1653` (rotate-then-append; bounds the shared
  `audit.log`).
- `memory._audit_path() -> Path` — `memory.py:543` (returns `<repo>/.cache/fts5/audit.log`).

The `op:"invoke"` value does not collide with any existing op (`recall`/`index`/`eval`/
`mcp-recall`/`route`) — tech-spec §6. The record deliberately carries **no** prompt, recalled
content, credential, or task body — only routing/outcome metadata and the join key (REQ-SEC-03/05,
OQ-C).

### 6.1 Write-locus table (reproduced from tech-spec §3.8)

Exactly one `op:"invoke"` record per attempt, written by whichever component actually resolves the
attempt — so approval-stage refusals that `invoke()` never sees still yield exactly one record:

| Attempt resolution | Writer | `outcome` |
|---|---|---|
| Egress sent | `model_invocation.invoke()` | `sent` |
| Fail-closed re-check inside `invoke()` (§3) | `model_invocation.invoke()` | `refused` |
| Sensitive-egress approval **denied** at step 4 (before `invoke()`) | `operator_flow` (§`02`) | `refused` |
| Egress approval **required but unresolved** (no approver wired / non-interactive) | `operator_flow` (§`02`) | `needs_approval` |

**`invoke()` only ever writes `sent` or `refused`.** Approval is resolved in `operator_flow`
*before* step 5, so `invoke()` never itself observes a `needs_approval` state — that outcome is
produced only by `operator_flow` (`00-core-definitions.md` §2.1; `02-operator-flow.md` §3). Both
writers use the identical `memory._rotate_audit`/`_audit_path` writer, the same `payload` shape,
and the same `decision.corr_id` join key, so the record is indistinguishable by locus. The flow
guarantees each attempt is resolved by exactly one path (an approval-denied/unresolved attempt
short-circuits before `invoke()`), so no attempt produces zero records and none produces two
(REQ-INV-06, Success Criterion 4).

## 7. Error handling (REQ-INV-06, REQ-SEC-01, REQ-SEC-03)

The error types are **defined in `00-core-definitions.md` §6.2** and only referenced here:

- `InvocationError` (base) — `.code = "INVOCATION_ERROR"`, `.message`; the message never names the
  API key value or env-var contents (REQ-SEC-03). Raised for a **non-gate** live-path failure:
  a missing credential on the egress path (§5) or a wrapped `transport.send` failure (§2.1). The
  original transport exception is chained via `raise ... from exc` for local debugging but never
  interpolated into the message (payload/URL/key could otherwise leak).
- `EgressRefused(InvocationError)` — `.code = "EGRESS_REFUSED"`. The fail-closed refusal from the
  §3 re-check (secret tier, unknown/disabled model, unapproved sensitive, non-`ROUTED`, or any
  uncertainty). Carries the §3.1 reason code; **no bytes left the host**.

**Return-vs-raise contract.** `invoke()` **raises** `EgressRefused` on a fail-closed verdict
rather than returning an `InvocationResult(outcome=REFUSED)`. The `REFUSED`/`NEEDS_APPROVAL`
`InvocationResult` shapes (`00-core-definitions.md` §3.1) exist so that `operator_flow` can
**construct** an equivalent result for the approval-stage refusals it resolves itself (§6.1) and
fold the reason into `DriveResult.refusals`; `invoke()`'s own contract is send-or-raise. Callers
(`operator_flow`, tech-spec §3.1) catch `EgressRefused`, surface the reason, and continue —
the audit record was already written before the raise.

**One record before signalling (REQ-INV-06).** On the refusal path `invoke()` calls
`_write_invoke_record(..., REFUSED, reason)` **before** `raise EgressRefused(reason)` (§2.1 step
2). On the send path it writes `..., SENT, None` before returning. Thus every refusal writes
exactly one record before signalling, and there is no silent egress (REQ-ERR-02, REQ-SEC-01).

**Credential non-leak (REQ-SEC-03).** No exception raised by this module interpolates `api_key`,
the prompt, recalled content, or the task body. The missing-key error uses a fixed string (§5);
the transport-failure error uses a fixed string and chains the cause without re-emitting the
request body or headers.

## Dependencies

Implement **after**:

- `00-core-definitions.md` — provides `InvocationOutcome`, `InvocationResult`, the `Transport`
  Protocol (§4.2), and the `InvocationError` / `EgressRefused` error tree used throughout.
- `01-architecture-layout.md` — the flat-`tools/` layout, the sibling-path shim, the export
  surface (`invoke`, `Transport`, `AnthropicHttpTransport`, `InvocationResult`,
  `InvocationOutcome`, `InvocationError`, `EgressRefused`), and the stdlib-only constraint.

Reused external (already shipped) seams — pinned in `04-integration-points.md` §2:

- `model_routing.get_policy` (`model_routing.py:405`), `Policy.model_index`
  (`model_routing.py:172`), `ModelEntry.{hosted,trusted,enabled}` (`model_routing.py:144`,
  `:148`/`:149`/`:151`), `Outcome` (`model_routing.py:48`), `RoutingDecision`
  (`model_routing.py:105`).
- `memory.SensitivityTier` (`memory.py:56`), `memory._rotate_audit` (`memory.py:1653`),
  `memory._audit_path` (`memory.py:543`).

**Caller (reverse dependency):** `operator_flow.py` (`02-operator-flow.md`) is the only in-repo
caller of `invoke()` — it calls it at pipeline step 5 and writes the approval-stage `op:"invoke"`
records itself (§6.1). Tests (`test_model_invocation.py`, `06-testing-strategy.md`) call `invoke()`
directly with a fake transport.

## Verification

An implementation matches this spec when:

- [ ] **Gate truth-table (REQ-INV-03, REQ-SEC-01).** `_egress_permitted` returns the exact §3
      verdict for every (tier ∈ {open,sensitive,secret}) × (hosted/local) × (approved/not) ×
      (enabled/disabled) × (known/unknown model) combination, and for a non-`ROUTED` decision.
      Notably: hosted+secret → `False` always; hosted+sensitive → `True` iff `approved and
      entry.trusted`; unknown/disabled model → `False`; non-`ROUTED` → `False`; any unexpected
      tier → `False`.
- [ ] **Independence.** The verdict is derived from `get_policy().model_index` on every call, not
      from the passed decision's trust — a decision claiming a disabled/untrusted model still fails
      closed. No `model_routing` underscore-internal is referenced.
- [ ] **No-socket guard (REQ-TEST-01).** The default suite runs `invoke()` with an injected fake
      transport and opens no socket (a `socket.socket`-raises guard passes); a live socket is opened
      only by `AnthropicHttpTransport` under the opt-in `PAIOS_LIVE_INVOKE` lane.
- [ ] **Model verbatim (REQ-INV-02).** `transport.send` receives `decision.chosen_model` unchanged;
      `invoke()` contains no model-selection logic.
- [ ] **Lazy egress-only credential (REQ-SEC-03, REQ-TEST-01).** `ANTHROPIC_API_KEY` is read only
      after the gate passes and only for a `hosted` entry; a refusal, a local send, and an injected
      fake never read the key value. With no key set, the hermetic suite passes; a hosted send with
      no key raises `InvocationError` whose message contains no secret value.
- [ ] **One record per attempt (REQ-INV-06).** Exactly one `op:"invoke"` record is written on the
      send path (`sent`) and on the fail-closed path (`refused`), the latter **before** the
      `EgressRefused` raise. `invoke()` never writes `needs_approval`. The record joins the
      `op:"route"` record by `corr_id`.
- [ ] **No secret content in the record (REQ-SEC-03/05, OQ-C).** The `op:"invoke"` payload contains
      only `ts`, `op`, `corr_id`, `tier`, `chosen_model`, `outcome`, `refusal_reason` — no prompt,
      recalled content, credential, or task body.
- [ ] **Credential non-leak (REQ-SEC-03).** No exception raised by the module interpolates the key,
      prompt, recalled content, or task body; `AnthropicHttpTransport` never logs `api_key`.
- [ ] **OSError demotion.** An audit-write `OSError` becomes a stderr warning and does not change or
      block the invocation outcome.

## Warnings

- None. All integration seams cited (`get_policy` `model_routing.py:405`; `Policy.model_index`
  `:172`; `ModelEntry.{hosted,trusted,enabled}` `:144`/`:148`/`:149`/`:151`; `Outcome` `:48`;
  `RoutingDecision` `:105`; `memory._audit_path` `:543`; `memory._rotate_audit` `:1653`;
  `SensitivityTier` `memory.py:56`) were verified present in source at the cited lines.
