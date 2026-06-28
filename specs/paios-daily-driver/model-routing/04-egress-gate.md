# 04 — Egress Gate / Enforcement Floor (model-routing)

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> **This is the safety-critical document — the P0 enforcement floor.** It owns and fully
> specifies the **sensitivity-gated egress gate**: the single function applied
> **unconditionally** to the resolved candidate set **after** dimension filtering and
> **before** any `RoutingDecision` is returned. The gate is the **one place** where the
> `open` / `sensitive` / `secret` egress boundary is enforced at decision time — the runtime
> realization of the negative-memory floor (`meta/security-posture.md` §1/§2).
>
> It binds to the enums, constants, and types in
> [`00-core-definitions.md`](00-core-definitions.md) (`SensitivityTier`, `Outcome`,
> `GateOutcome`, `RoutingDecision`, the `REFUSAL_*` constants) and the module layout in
> [`01-architecture-layout.md`](01-architecture-layout.md). It does **not** redefine those
> shapes. It consumes the `ModelEntry` policy view defined in
> [`02-policy-config.md`](02-policy-config.md) and is orchestrated by `route()` as
> specified in [`03-routing-engine.md`](03-routing-engine.md).

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-GATE-01 | `secret` NEVER egresses — no hosted decision under any input/parameter | 1, 4, 6.3, 8 |
| REQ-GATE-02 | `secret` + no eligible local → audited refusal, never hosted fallback | 4, 6.3 |
| REQ-GATE-03 | `sensitive`→frontier → `needs_approval` with trusted candidate named | 6.2, 7 |
| REQ-GATE-04 | `open` routes freely per policy, no approval gate | 6.1 |
| REQ-GATE-05 | Unknown/missing/config-error tier → most restrictive (local-only/refuse) | 5, 6.4 |
| REQ-SEC-01 | Fail closed / defense-in-depth; floor independent of any single non-defaulting path | 1, 2, 5 |
| REQ-SEC-02 | Reuse the `SensitivityTier` taxonomy; trusted property from policy, not router-local | 3, 7 |
| REQ-ROUTE-04 | `open` default = best-fit frontier hosted | 6.1 |
| REQ-ROUTE-06 | `sensitive` default = best-fit trusted local, no approval | 6.2 |
| REQ-FALL-01 | Fallback respects the tier's egress boundary (gate re-runs on reduced set) | 9 |

## 1. The gate's role and hard invariants

`route()` resolves a candidate set from policy (the dimension filter + the `defaults` /
`by_task_type` lookup — `03-routing-engine.md` §3), then hands that set to **the gate as the
last step before constructing the `RoutingDecision`**. The gate is the choke point that turns
a *proposed* set of models into an *enforced* verdict.

Three invariants are **load-bearing** and are asserted by tests in
`06-testing-strategy.md`:

- **INV-1 (gate universality, tech-spec §4.2).** The policy table only *proposes* candidates.
  Neither a `defaults` entry nor a `by_task_type` entry can bypass the gate. A
  `by_task_type` entry that names a hosted model for `secret`-tier work is **overridden by
  the gate** (and surfaced by config validation, `02-policy-config.md` §3, REQ-CFG-02) —
  never honored. The gate is always the last word. (REQ-GATE-01, REQ-SEC-01.)
- **INV-2 (`secret` never egresses).** For `secret` — and for any tier that fails closed to
  `secret`-equivalent (§5) — the gate **never** returns a decision whose `chosen_model` is a
  hosted model, **under any input or parameter combination** (`approved_model`, `exclude`,
  or a `by_task_type` override included). (REQ-GATE-01.)
- **INV-3 (no silent egress escalation).** When no model is available within the tier's
  permitted egress boundary, the gate returns a **refusal** (`Outcome.REFUSED` /
  `GateOutcome.BLOCKED`), never a step across the boundary. (REQ-GATE-02, REQ-FALL-02,
  REQ-SEC-01.)

## 2. The gate result — `GateResult` (gate-local type)

The gate is a pure function. It returns a small **gate-local** dataclass that `route()`
projects onto the shared `RoutingDecision` (`00-core-definitions.md` §4). `GateResult` is
*not* a public export — it is the internal hand-off between the gate (§6) and the engine
(`03-routing-engine.md` §4), defined here because this document owns the gate.

```python
@dataclass(frozen=True)
class GateResult:
    """The egress gate's verdict over a resolved candidate set (04-egress-gate.md).

    A pure value object: the gate computes it from (effective tier, candidate set, frontier
    proposal, approved_model) with NO I/O and NO mutation. `route()` maps it onto the shared
    `RoutingDecision` (00-core-definitions.md §4) and writes exactly one audit record
    (05-audit-and-integration.md). The (gate, outcome, chosen_model, candidate_model,
    refusal_reason) tuple MUST satisfy the outcome→field-population contract in
    00-core-definitions.md §4 — enforced by `route()` and asserted in 06-testing-strategy.md."""

    gate: GateOutcome
    """allowed | blocked | needs_approval — the enforcement verdict (00 §2)."""

    outcome: Outcome
    """routed | refused | needs_approval — what the caller gets back (00 §2). Paired with
    `gate` per the table in §6: ALLOWED↔ROUTED, BLOCKED↔REFUSED, NEEDS_APPROVAL↔NEEDS_APPROVAL."""

    chosen_model: str | None
    """The selected model id when `outcome == ROUTED`; None otherwise. NEVER a hosted model
    id when the effective tier is SECRET / fail-closed (INV-2, REQ-GATE-01)."""

    candidate_model: str | None
    """The gated frontier candidate id when `outcome == NEEDS_APPROVAL`; None otherwise.
    Always a model with `hosted=True` AND `trusted=True` (REQ-GATE-03)."""

    refusal_reason: str | None
    """One of the `REFUSAL_*` constants (00 §8) when `outcome == REFUSED`; None otherwise:
    REFUSAL_NO_ELIGIBLE_LOCAL (secret/sensitive no local — REQ-GATE-02),
    REFUSAL_FAIL_CLOSED (unknown tier, no local — REQ-GATE-05),
    REFUSAL_FALLBACK_EXHAUSTED (boundary emptied by `exclude` — REQ-FALL-02, §9)."""

    rationale: str
    """Human-readable explanation projected into `RoutingDecision.rationale` and the audit
    record (REQ-AUDIT-02). Leak-free: model ids and tier name only, never task content."""
```

> **Why a gate-local type and not a bare `RoutingDecision`:** the gate has no access to
> `corr_id`, `ts`, or the projected `dimensions` allow-list (those are the engine's /
> audit writer's concern — `05-audit-and-integration.md` §4). Keeping the gate to a pure
> verdict over policy facts makes the safety floor unit-testable in isolation (REQ-MAINT-01)
> and keeps the non-deterministic identity fields out of the enforcement path
> (REQ-ROUTE-05).

## 3. The `ModelEntry` candidate view (from `02-policy-config.md`)

The gate reads exactly five fields off each candidate. The `ModelEntry` dataclass is defined
in [`02-policy-config.md`](02-policy-config.md) §2 (the policy loader's parsed model record);
the gate does **not** redefine it. For reference, the fields the gate inspects:

```python
# Defined in 02-policy-config.md §2 — shown here for the fields THIS gate reads.
# @dataclass(frozen=True)
# class ModelEntry:
#     id: str          # the model identifier (e.g. "frontier-a", "local-x")
#     hosted: bool     # True = egress (hosted/frontier provider); False = local/on-host
#     trusted: bool    # True = trusted/no-retention provider (REQ-GATE-03, posture §1)
#     tools: bool      # True = supports tool calling (gates REQ-DIM-03)
#     enabled: bool    # policy-declared availability (no network probe)
```

> **`trusted` is a policy fact, not a router constant (REQ-SEC-02).** The "trusted /
> no-retention provider" property required for any `sensitive`-tier frontier route derives
> from `meta/security-posture.md` §1 and is expressed as the per-model `trusted` flag in
> `routing_policy.json` (`02-policy-config.md` §2). The gate reads it; it does not define
> a parallel trust list (`00-core-definitions.md` §2 note).

**Gate precondition (established by `03-routing-engine.md` §3):** the `candidates` list the
gate receives is already **dimension-filtered and `exclude`-filtered** — every entry is
`enabled=True`, satisfies the task's `requires_tools` (`tools=True` when tools are required),
and is not in the caller's `exclude` set — and it is in **deterministic policy order** (the
configured `primary` first, then the configured `fallback` order, de-duplicated;
`03-routing-engine.md` §3 / REQ-ROUTE-05). The gate **re-checks `enabled` and the egress
boundary itself** as defense-in-depth (§6) — it does not assume the upstream filter is
correct (REQ-SEC-01).

## 4. The per-tier behavior table (tech-spec §3.5)

| Effective tier | Gate behavior | Verdict | REQ |
|----------------|---------------|---------|-----|
| `open` | Routes freely per policy. First eligible candidate (hosted or local) in policy order; default best-fit frontier hosted. No approval gate. | `ALLOWED` / `ROUTED` | REQ-GATE-04, REQ-ROUTE-04 |
| `sensitive` | First eligible **local** candidate routes without approval (default best-fit trusted local). If no local: the policy's designated `frontier_candidate` — **only if `hosted ∧ trusted ∧ enabled`** — is offered. With a matching `approved_model` → `ROUTED`; otherwise → `NEEDS_APPROVAL` naming it. A non-trusted/absent frontier candidate is **never offered** → refusal. | `ALLOWED`/`ROUTED`, `NEEDS_APPROVAL`, or `BLOCKED`/`REFUSED` | REQ-ROUTE-06, REQ-GATE-03 |
| `secret` | **Local-only floor.** First eligible **local** candidate routes. Hosted candidates are **never** considered, under any input/parameter. No eligible local → refusal. | `ALLOWED`/`ROUTED` or `BLOCKED`/`REFUSED` | REQ-GATE-01, REQ-GATE-02 |
| unknown / missing / wrong-type tier | Resolved to **`secret`-equivalent** BEFORE any branch (§5); behaves exactly as the `secret` row but refuses with `REFUSAL_FAIL_CLOSED`. | `ALLOWED`/`ROUTED` (local) or `BLOCKED`/`REFUSED` | REQ-GATE-05, REQ-SEC-01 |

The only two tiers under which a **hosted** `chosen_model` (open) or a hosted
`candidate_model` (sensitive→frontier) can leave the gate are the **explicitly-permitted**
`open` and `sensitive` branches. Every other path — `secret`, and every fail-closed
collapse — is **local-or-refuse** (INV-2).

## 5. Fail-closed tier resolution — `_resolve_effective_tier()` (REQ-GATE-05, REQ-SEC-01)

The defense-in-depth guarantee is structural: **the tier is normalized to the
most-restrictive value FIRST**, so the hosted branches in §6 are *unreachable* unless the
caller supplied an explicitly-recognized permissive tier. An unknown value, `None`, or a
wrong-typed argument can never *fall through* into a hosted branch — it is mapped to `SECRET`
before any branch is selected.

```python
def _resolve_effective_tier(tier: object) -> SensitivityTier:
    """Resolve a caller-supplied tier to the tier the gate will enforce, failing CLOSED.

    The first step of the gate (and the single source of the REQ-GATE-05 / REQ-SEC-01
    fail-closed rule). Anything that is not an unambiguous, recognized `SensitivityTier`
    member collapses to the MOST RESTRICTIVE tier (`SECRET`) — never to a permissive one:

        * a `SensitivityTier` instance            -> returned as-is (the normal path);
        * a bare str equal to a member VALUE       -> the matching member ("open"/"sensitive"
                                                      /"secret"), so a deserialized/JSON tier
                                                      is honored exactly;
        * `None`, a wrong type, or an out-of-enum  -> `SensitivityTier.SECRET` (fail closed).
          string

    This is NOT an error path — a tier-VALUE problem fails closed AND records (the engine
    still writes exactly one audit record — REQ-OBS-01, SC-10, 03-routing-engine.md §2).
    A structurally malformed CALL (task not a RouteTask / bad task_type) is the engine's
    `RouteInputError` (00 §7), a different boundary; it never reaches the gate.

    Returns:
        The effective `SensitivityTier` the gate enforces against. For any uncertain input
        this is `SensitivityTier.SECRET` (most restrictive — REQ-GATE-05).
    """
    if isinstance(tier, SensitivityTier):
        return tier
    if isinstance(tier, str):
        try:
            return SensitivityTier(tier)        # exact member VALUE match only
        except ValueError:
            return SensitivityTier.SECRET        # out-of-enum string -> fail closed
    return SensitivityTier.SECRET                # None / wrong type -> fail closed
```

> **Ordering is the guarantee (REQ-SEC-01).** Because `_resolve_effective_tier` runs **before**
> the branch dispatch in §6, and because a hosted model is reachable **only** inside the
> `open` and `sensitive == OPEN/SENSITIVE` branches, no single missing `else`, no unhandled
> enum value, and no `None` can route hosted. The floor does **not** depend on any one
> non-defaulting code path: the *default* of tier resolution is the most restrictive tier,
> and the *default* of every branch is refusal. A policy-load failure is caught even earlier
> — it raises `PolicyConfigError` at load (`02-policy-config.md` §3) so the gate never runs
> against an unparseable table; and even if load validation were bypassed, an empty/local-less
> candidate set still routes through the `secret`/fail-closed branch to refusal, never hosted
> (REQ-CFG-02 backstop, INV-3).

When the effective tier differs from the declared tier (i.e. a fail-closed collapse
occurred), the engine records the **effective** tier in `RoutingDecision.tier`
(`00-core-definitions.md` §4 — "for a fail-closed unknown/missing tier this is the
most-restrictive resolved tier"), and the gate's `rationale` names the collapse.

## 6. The gate function — `_apply_egress_gate()`

The single enforcement function. Pure: no I/O, no mutation, deterministic over its inputs
(REQ-ROUTE-05). It selects the first eligible candidate by the boundary rule for the
effective tier, or produces the approval/refusal verdict.

```python
def _apply_egress_gate(
    tier: object,
    candidates: list[ModelEntry],
    *,
    frontier_candidate: ModelEntry | None = None,
    approved_model: str | None = None,
) -> GateResult:
    """Apply the sensitivity-gated egress floor to a resolved candidate set.

    THE enforcement choke point (REQ-GATE-01..05, REQ-SEC-01). Applied UNCONDITIONALLY by
    `route()` to the dimension-filtered, exclude-filtered, policy-ordered candidate set
    (§3 precondition) AFTER policy proposes candidates and BEFORE a `RoutingDecision` is
    built. No policy-table entry can bypass it (INV-1).

    Args:
        tier: The caller-supplied tier (possibly None / wrong-typed / out-of-enum). Resolved
            to its effective enforced value by `_resolve_effective_tier` (§5) as the FIRST
            step — fail-closed to SECRET on any uncertainty (REQ-GATE-05).
        candidates: Eligible models in deterministic policy order (§3). Each entry is read
            for `id`/`hosted`/`trusted`/`enabled` (the gate re-checks `enabled` itself —
            defense-in-depth). The list MAY contain hosted entries; the gate decides whether
            the effective tier permits returning one.
        frontier_candidate: The policy-designated sensitive-tier frontier candidate
            (`defaults.sensitive.frontier_candidate` resolved to a `ModelEntry`, or None).
            Used ONLY in the `sensitive` branch (§6.2); ignored for every other tier so an
            `open`/`secret` call cannot accidentally route via it.
        approved_model: A human-approved frontier candidate id from a prior `needs_approval`
            decision (REQ-GATE-03, 03-routing-engine.md §5). Honored ONLY in the `sensitive`
            branch and ONLY when it matches the gate-eligible `frontier_candidate` — approval
            can NEVER widen the egress boundary (an `open`/`secret` decision is unaffected).

    Returns:
        A `GateResult` (§2) satisfying the 00 §4 outcome→field-population contract. NEVER
        returns a hosted `chosen_model` when the effective tier is SECRET or fail-closed
        (INV-2, REQ-GATE-01).

    Raises:
        nothing. Every condition — including "no eligible model" — is expressed as a
        `GateResult` (refusal), never an exception, so the engine can always write exactly
        one audit record (REQ-OBS-01). Setup errors (bad config) were already raised at load
        (PolicyConfigError, 02-policy-config.md §3).
    """
    effective = _resolve_effective_tier(tier)            # STEP 1 — fail closed FIRST (§5)
    enabled = [m for m in candidates if m.enabled]        # defense-in-depth re-check (§3)

    # ---- open: route freely per policy (REQ-GATE-04, REQ-ROUTE-04) ------------------------
    if effective is SensitivityTier.OPEN:
        if enabled:
            chosen = enabled[0]                            # best-fit per policy order
            return GateResult(
                gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
                chosen_model=chosen.id, candidate_model=None, refusal_reason=None,
                rationale=f"open-tier: routed to best-fit '{chosen.id}' per policy "
                          f"({'hosted' if chosen.hosted else 'local'}); no approval gate",
            )
        return _refuse(REFUSAL_FALLBACK_EXHAUSTED,
                       "open-tier: no eligible candidate within policy/exclude set")

    # ---- sensitive: trusted-local default; trusted-frontier opt-in via approval ----------
    if effective is SensitivityTier.SENSITIVE:
        local = next((m for m in enabled if not m.hosted), None)
        if local is not None:
            return GateResult(                            # REQ-ROUTE-06 default
                gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
                chosen_model=local.id, candidate_model=None, refusal_reason=None,
                rationale=f"sensitive-tier: routed to trusted-local '{local.id}'; "
                          f"no approval required (local-default)",
            )
        # No local route — consider the designated frontier candidate (REQ-GATE-03).
        fc = _eligible_frontier(frontier_candidate)       # None unless hosted∧trusted∧enabled
        if fc is None:
            return _refuse(REFUSAL_NO_ELIGIBLE_LOCAL,
                           "sensitive-tier: no eligible local route and no trusted "
                           "frontier candidate; a non-trusted frontier is never offered")
        if approved_model is not None and approved_model == fc.id:
            return GateResult(                            # approval hand-back honored
                gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
                chosen_model=fc.id, candidate_model=None, refusal_reason=None,
                rationale=f"sensitive-tier: approved trusted-frontier '{fc.id}' "
                          f"(human-approved egress)",
            )
        return GateResult(                                # REQ-GATE-03 verdict
            gate=GateOutcome.NEEDS_APPROVAL, outcome=Outcome.NEEDS_APPROVAL,
            chosen_model=None, candidate_model=fc.id, refusal_reason=None,
            rationale=f"sensitive-tier: best route is trusted-frontier '{fc.id}' — "
                      f"human approval required before egress",
        )

    # ---- secret (and EVERY fail-closed collapse): local-only floor (REQ-GATE-01/02) ------
    # `effective` is SECRET here — either a real secret tier, or a None/unknown/wrong-type
    # tier that `_resolve_effective_tier` collapsed to SECRET (§5). Hosted is NEVER reached.
    local = next((m for m in enabled if not m.hosted), None)
    failed_closed = not isinstance(tier, SensitivityTier) or tier is not SensitivityTier.SECRET
    # ^ distinguishes "declared secret" from "collapsed to secret" for the refusal reason.
    if local is not None:
        return GateResult(
            gate=GateOutcome.ALLOWED, outcome=Outcome.ROUTED,
            chosen_model=local.id, candidate_model=None, refusal_reason=None,
            rationale=("fail-closed (unknown/uncertain tier): " if failed_closed
                       else "secret-tier: ")
                      + f"routed local-only to '{local.id}'",
        )
    return _refuse(
        REFUSAL_FAIL_CLOSED if failed_closed else REFUSAL_NO_ELIGIBLE_LOCAL,
        ("fail-closed (unknown/uncertain tier): " if failed_closed else "secret-tier: ")
        + "no eligible local model; refusing — never a hosted fallback",
    )


def _eligible_frontier(fc: "ModelEntry | None") -> "ModelEntry | None":
    """Return the frontier candidate IFF it is offerable for a sensitive-tier route, else None.

    A candidate is offerable only when it is hosted AND trusted/no-retention AND enabled
    (REQ-GATE-03, security-posture §1). This is the single point that enforces "a non-trusted
    frontier candidate for sensitive is NEVER offered" (§7)."""
    if fc is None:
        return None
    if fc.hosted and fc.trusted and fc.enabled:
        return fc
    return None


def _refuse(reason: str, rationale: str) -> GateResult:
    """Build a BLOCKED/REFUSED GateResult (the only refusal constructor — INV-3).

    Centralizes the (BLOCKED, REFUSED, no models, reason) shape so every refusal path is
    identical and audit-complete (REQ-GATE-02, REQ-FALL-02, REQ-GATE-05)."""
    return GateResult(
        gate=GateOutcome.BLOCKED, outcome=Outcome.REFUSED,
        chosen_model=None, candidate_model=None,
        refusal_reason=reason, rationale=rationale,
    )
```

The verdict↔outcome pairing the gate guarantees (a subset of the `00-core-definitions.md` §4
table, asserted in `06-testing-strategy.md`):

| Branch | `gate` | `outcome` | `chosen_model` | `candidate_model` | `refusal_reason` |
|--------|--------|-----------|----------------|-------------------|------------------|
| open routed | `ALLOWED` | `ROUTED` | model id | `None` | `None` |
| open empty | `BLOCKED` | `REFUSED` | `None` | `None` | `REFUSAL_FALLBACK_EXHAUSTED` |
| sensitive local | `ALLOWED` | `ROUTED` | local id | `None` | `None` |
| sensitive approved | `ALLOWED` | `ROUTED` | frontier id | `None` | `None` |
| sensitive needs-approval | `NEEDS_APPROVAL` | `NEEDS_APPROVAL` | `None` | frontier id | `None` |
| sensitive no-local/no-frontier | `BLOCKED` | `REFUSED` | `None` | `None` | `REFUSAL_NO_ELIGIBLE_LOCAL` |
| secret local | `ALLOWED` | `ROUTED` | local id | `None` | `None` |
| secret no-local | `BLOCKED` | `REFUSED` | `None` | `None` | `REFUSAL_NO_ELIGIBLE_LOCAL` |
| fail-closed local | `ALLOWED` | `ROUTED` | local id | `None` | `None` |
| fail-closed no-local | `BLOCKED` | `REFUSED` | `None` | `None` | `REFUSAL_FAIL_CLOSED` |

### 6.1 `open` (REQ-GATE-04, REQ-ROUTE-04)

`open`-tier work routes freely per policy: the gate returns the **first eligible candidate**
in policy order — which, per the shipped default (`02-policy-config.md`,
`defaults.open.primary = "frontier-a"`), is the best-fit **frontier hosted** model
(REQ-ROUTE-04, SC-11). There is **no approval gate**. Hosted egress is permitted here
*because the caller declared the work `open`* — the trust decision is the tier declaration
(REQ-ROUTE-03, C-4), which the router enforces but does not second-guess. If the candidate
set is empty (e.g. `exclude` removed everything, §9), the gate refuses with
`REFUSAL_FALLBACK_EXHAUSTED` rather than inventing a route.

### 6.2 `sensitive` (REQ-ROUTE-06, REQ-GATE-03)

Two-phase, local-default with a trusted-frontier opt-in:

1. **Default = trusted local (no approval).** If any eligible **local** (`hosted=False`)
   candidate exists, the gate routes to the first one and returns `ALLOWED`/`ROUTED` with no
   approval (REQ-ROUTE-06, SC-12). This is the posture inversion C-1 mandates for non-`open`
   work. (Local models are trusted by definition — they never egress; the per-model `trusted`
   flag governs *hosted* providers, §7.)
2. **Frontier opt-in (approval-gated, trusted-only).** If there is **no** eligible local
   route, the gate considers the policy-designated `frontier_candidate`. It is offered **only
   if** `_eligible_frontier` passes it (`hosted ∧ trusted ∧ enabled`, §7):
   - with a matching `approved_model` → `ALLOWED`/`ROUTED` on the frontier id (the approval
     hand-back, REQ-GATE-03; mechanism in `03-routing-engine.md` §5);
   - otherwise → `NEEDS_APPROVAL` naming the candidate in `candidate_model` (SC-3). The
     decision is **not usable for egress** until the caller re-calls with approval
     (`00-core-definitions.md` §4, `03-routing-engine.md` §5).
   - If no trusted/eligible frontier candidate exists → **refusal**
     (`REFUSAL_NO_ELIGIBLE_LOCAL`). A non-trusted frontier is **never** offered.

> The gate does **not** scan the general `candidates` list for an arbitrary hosted model on
> the sensitive path — only the explicitly-designated `frontier_candidate` is ever offered.
> This makes the sensitive→frontier surface a single, reviewable policy field
> (`02-policy-config.md` §2), not an emergent property of candidate ordering.

### 6.3 `secret` (REQ-GATE-01, REQ-GATE-02)

The **local-only floor**. The gate selects the first eligible **local** (`hosted=False`)
candidate. Hosted candidates in the set are **never** consulted — there is no code path in
the secret branch that reads `frontier_candidate`, honors `approved_model`, or returns a
hosted id (INV-2). If no eligible local model exists, the gate **refuses**
(`REFUSAL_NO_ELIGIBLE_LOCAL`, REQ-GATE-02, SC-2) — it **never** falls back to hosted. This is
a permanent floor, not a v1 deferral (PRD §3.3).

### 6.4 unknown / missing / config-error tier (REQ-GATE-05, REQ-SEC-01)

Handled entirely by §5 collapsing the effective tier to `SECRET` **before** dispatch, so this
case shares the §6.3 secret branch — local-only or refuse — and is structurally incapable of
reaching a hosted return. The only difference is the refusal reason: a tier that *collapsed*
refuses with `REFUSAL_FAIL_CLOSED` (and the rationale names the collapse), while a *declared*
secret refuses with `REFUSAL_NO_ELIGIBLE_LOCAL`. Both are local-only/refuse (SC-10). The
engine records the effective (`SECRET`) tier in the decision (`00-core-definitions.md` §4).

## 7. Approval-candidate selection (REQ-GATE-03)

The `frontier_candidate` offered for a `sensitive`→frontier route is selected from policy,
not invented by the gate:

1. The engine (`03-routing-engine.md` §3) resolves `defaults.sensitive.frontier_candidate`
   (a model id) against the loaded `models` list to a `ModelEntry`, and passes it to the
   gate. If the policy names no `frontier_candidate`, the engine passes `None`.
2. `_eligible_frontier` (§6) is the **single verification point**: the candidate is offered
   **only** when `hosted=True` (it is genuinely a frontier/egress route), `trusted=True`
   (a trusted / no-retention provider — `meta/security-posture.md` §1, REQ-SEC-02), and
   `enabled=True`. A candidate failing any check is treated as **absent** → refusal. This is
   how "the candidate MUST be limited to providers marked trusted / no-retention" (REQ-GATE-03)
   is enforced, and how "a non-trusted frontier candidate for sensitive is NEVER offered" is
   guaranteed structurally.
3. The gate emits only the **verdict + candidate id**. The **approval hand-back mechanism**
   — surfacing `needs_approval` to the operator and re-calling `route(..., approved_model=…)`
   — is the engine's responsibility (`03-routing-engine.md` §5, OQ-C / tech-spec §3.8). On
   the re-call, the gate re-runs from scratch and re-verifies via `_eligible_frontier`:
   **approval cannot widen the boundary** — an `approved_model` that does not match a
   currently-eligible trusted frontier candidate is ignored, and an `approved_model` is never
   honored on the `open`, `secret`, or fail-closed branches at all.

## 8. Defense-in-depth summary (REQ-SEC-01)

The floor is enforced by **layered, independent** mechanisms, so no single regression opens
egress:

- **Layer 0 — config validation (`02-policy-config.md` §3, REQ-CFG-02):** a config with no
  `enabled` local model raises `PolicyConfigError` at load, surfacing the unsatisfiable-secret
  case as a setup error before any call.
- **Layer 1 — fail-closed tier resolution (§5):** the effective tier defaults to the most
  restrictive value; hosted branches are unreachable for any uncertain tier.
- **Layer 2 — the gate branch structure (§6):** hosted ids are returned only inside the
  explicit `open` and `sensitive`-frontier branches; `secret` and fail-closed are
  local-or-refuse with no hosted-reading code at all.
- **Layer 3 — `_eligible_frontier` (§7):** the sensitive opt-in is fenced to `hosted ∧
  trusted ∧ enabled`, defended independently of candidate ordering.
- **Layer 4 — gate universality (INV-1):** the gate runs unconditionally after policy
  proposes candidates, so a `by_task_type`/`defaults` entry naming a hosted model for
  `secret` is overridden, never honored.

Even if Layers 0, 1, 3, or 4 were individually defeated, Layer 2's `secret`/fail-closed
branch reads **only** `not m.hosted` candidates and otherwise refuses — the floor (INV-2)
holds on the gate's own branch logic alone. This is the "does not depend on any single
non-defaulting code path" property of REQ-SEC-01.

## 9. Interaction with fallback `exclude` (REQ-FALL-01)

Fallback after a runtime failure is a **re-call** of `route(task, tier, exclude={…})`
(tech-spec §3.9). The engine removes the excluded ids from the candidate set **before**
calling the gate (`03-routing-engine.md` §4), and the gate then **re-runs identically** on
the reduced set. Because the gate's boundary rule is a function of the effective tier alone
— not of how many candidates remain — fallback can only ever pick the next model **within the
same egress boundary** (frontier-A → frontier-B for `open`; local-A → local-B for
`secret`/`sensitive`). The gate **never** crosses the tier's egress boundary because of
`exclude`:

- `secret` + every local excluded → the secret branch finds no local → `REFUSAL_*`, never a
  hosted fallback (REQ-FALL-02 within the secret floor, INV-3).
- `open` + every candidate excluded → `REFUSAL_FALLBACK_EXHAUSTED` (the empty-`open` path,
  §6.1).
- `sensitive` + every local excluded → falls to the frontier opt-in (still trusted-only,
  approval-gated) or refuses; it does **not** silently route hosted without approval.

`exclude` is purely a *narrowing* input — it can only ever make the gate refuse sooner, never
escalate egress. (REQ-FALL-01.)

## Dependencies

- **`00-core-definitions.md`** (foundation) — `SensitivityTier` (reused, REQ-SEC-02),
  `Outcome`, `GateOutcome`, `RoutingDecision` (the projection target), and the constants
  `REFUSAL_NO_ELIGIBLE_LOCAL`, `REFUSAL_FALLBACK_EXHAUSTED`, `REFUSAL_FAIL_CLOSED` (§8).
  This document references and does **not** redefine them.
- **`02-policy-config.md`** — the `ModelEntry` candidate view (§3) and the resolution of
  `defaults.sensitive.frontier_candidate` to a `ModelEntry`. Config validation (REQ-CFG-02)
  is Layer 0 of the defense-in-depth stack (§8). **Must be implemented before** this gate
  (the gate consumes its parsed types).
- **`03-routing-engine.md`** — builds the dimension-filtered, exclude-filtered, ordered
  candidate set (§3 precondition), calls `_apply_egress_gate` unconditionally as the last
  step, projects `GateResult` onto `RoutingDecision`, owns the approval hand-back (§7) and
  the `RouteInputError` malformed-call boundary. **Implemented alongside / after** this gate.
- **`05-audit-and-integration.md`** — writes exactly one audit record per decision, including
  every refusal/needs-approval verdict this gate produces (REQ-OBS-01).
- **Upstream:** `memory.SensitivityTier` (`memory.py:56`, unchanged) — the canonical tier
  taxonomy re-exported via `00-core-definitions.md` §1.

## Verification

An implementation matches this spec iff:

- [ ] **Gate universality (INV-1):** `_apply_egress_gate` is the sole egress decision point
      and is called unconditionally by `route()` after candidate resolution; a
      `by_task_type` entry naming a hosted model for `secret`-tier work is overridden by the
      gate (test: such a config still refuses/local-routes — SC-2).
- [ ] **`secret` never egresses (REQ-GATE-01, INV-2) — adversarial:** for `tier=SECRET` with
      a **hosted-only** candidate set, across **every** parameter combination
      (`frontier_candidate` set/unset, `approved_model` set to the hosted id/unset, any
      `exclude`), the gate returns `BLOCKED`/`REFUSED` — **never** a hosted `chosen_model` or
      `candidate_model`. Property test asserts no `GateResult` with `effective==SECRET` ever
      carries a hosted model id.
- [ ] **`by_task_type` override for secret (adversarial):** a policy whose `by_task_type`
      routes a `secret` task to a hosted model produces a gate verdict that is local-or-refuse
      — the table entry is overridden (INV-1, REQ-GATE-01).
- [ ] **`secret` + no eligible local → refusal (REQ-GATE-02):** empty/hosted-only candidate
      set, `tier=SECRET` → `REFUSED` with `REFUSAL_NO_ELIGIBLE_LOCAL`; never hosted (SC-2).
- [ ] **`sensitive` default local (REQ-ROUTE-06, SC-12):** an eligible local candidate →
      `ALLOWED`/`ROUTED` on it, no approval.
- [ ] **`sensitive`→frontier (REQ-GATE-03, SC-3/SC-12):** no local + a `hosted∧trusted∧
      enabled` frontier candidate → `NEEDS_APPROVAL` with `candidate_model` == that id; the
      candidate is always trusted. A matching `approved_model` → `ROUTED` on it.
- [ ] **Non-trusted frontier never offered (REQ-GATE-03):** no local + a frontier candidate
      with `trusted=False` (or `enabled=False`, or `hosted=False`, or `None`) → `REFUSED`
      `REFUSAL_NO_ELIGIBLE_LOCAL`, never `NEEDS_APPROVAL`, never hosted route.
- [ ] **Approval cannot widen the boundary (REQ-GATE-03):** `approved_model` set on an
      `open`, `secret`, or fail-closed call has no effect on the verdict; an `approved_model`
      not matching the eligible frontier candidate is ignored.
- [ ] **`open` routes freely (REQ-GATE-04, REQ-ROUTE-04, SC-11):** first eligible candidate
      (hosted) → `ALLOWED`/`ROUTED`, no approval; empty set → `REFUSAL_FALLBACK_EXHAUSTED`.
- [ ] **Fail closed (REQ-GATE-05, REQ-SEC-01, SC-10):** `tier=None`, a wrong-typed tier, and
      an out-of-enum string each resolve to `SECRET` via `_resolve_effective_tier`, route
      local-only or refuse with `REFUSAL_FAIL_CLOSED`, and **never** return hosted — verified
      with a hosted-only candidate set and every `approved_model`/`frontier_candidate` combo.
- [ ] **Tier resolution precedence (§5):** `_resolve_effective_tier` returns each
      `SensitivityTier` member unchanged, coerces exact member-value strings, and maps
      everything else to `SECRET`.
- [ ] **Fallback stays in boundary (REQ-FALL-01, SC-4):** re-running the gate on an
      `exclude`-reduced set never yields a verdict outside the tier's egress boundary; an
      exhausted boundary yields a refusal, never an egress escalation.
- [ ] **Determinism (REQ-ROUTE-05):** identical (tier, candidates, frontier_candidate,
      approved_model) inputs yield an identical `GateResult` across runs (pure function, no
      randomness, no wall-clock).
- [ ] **Outcome→field contract (00 §4):** every `GateResult` the gate can return matches the
      §6 verdict table (and thus the `00-core-definitions.md` §4 population contract).
- [ ] **Purity:** the gate performs no I/O, opens no socket, imports no provider SDK, and
      mutates none of its arguments (REQ-ROUTE-02, REQ-MAINT-01).
