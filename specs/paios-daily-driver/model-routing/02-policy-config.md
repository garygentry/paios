# 02 — Policy Configuration (model-routing)

> Feature: `model-routing` · Epic member of **paios-daily-driver** · Based on PRD v2,
> tech-spec v1 · Forge implementation spec
>
> The **policy configuration subsystem**: the `routing_policy.json` schema, the shipped
> minimal default table, the loader + path-override resolution, the process-lifetime
> in-memory cache, config validation, and the deterministic candidate-resolution helper.
>
> This document binds to the shapes, constants, and error hierarchy in
> `00-core-definitions.md` and the layout in `01-architecture-layout.md`; it does **not**
> redefine them. It implements tech-spec §3.6 (policy config), §4.2 (schema), §3.10 (cache
> aspect of REQ-PERF-01), and resolves **TQ-4** (process-lifetime cache).
>
> **Scope boundary — the table only proposes.** Everything here produces an *ordered
> candidate list* of model ids. It never makes the final egress decision. The
> **egress gate** (`04-egress-gate.md`) is applied **unconditionally** to the resolved
> candidate set and is the **last word**: no `defaults` or `by_task_type` entry can route
> `secret` to a hosted model or bypass the `sensitive` approval gate (gate universality,
> tech-spec §4.2, REQ-GATE-01/REQ-SEC-01). The routing engine (`03-routing-engine.md`) is
> the consumer that feeds these candidates through the gate.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-CFG-01 | External, editable policy table + shipped real-but-minimal default | 1 (schema), 2 (default content), 3 (loader path resolution) |
| REQ-CFG-02 | Config validation; inconsistent config → setup error distinct from per-call refusal | 5 (validation) |
| REQ-MAINT-02 | Dimension set + gate stable; table/model choices volatile via config | 1, 6 (resolution), 7 (no code change) |
| REQ-PERF-01 (cache aspect) | No per-call file I/O; process-lifetime in-memory cache | 4 (cache, TQ-4) |
| REQ-ROUTE-05 (ordering) | Deterministic total order of candidates | 6 (resolution determinism) |

Supporting requirements referenced (owned elsewhere, not implemented here):
REQ-GATE-01/02/03 and REQ-SEC-01 (the gate — `04-egress-gate.md`), REQ-FALL-01/02
(fallback by re-call — `03-routing-engine.md`).

---

## 1. The `routing_policy.json` schema (tech-spec §4.2, REQ-CFG-01)

The dimension→model default table lives in **external editable JSON**, not source
(REQ-CFG-01, REQ-MAINT-02, C-7). It has exactly three top-level keys: `models`, `defaults`,
and `by_task_type`.

```json
{
  "models": [
    {"id": "frontier-a", "hosted": true,  "trusted": true,  "tools": true,  "enabled": true},
    {"id": "frontier-b", "hosted": true,  "trusted": false, "tools": true,  "enabled": true},
    {"id": "local-x",    "hosted": false, "trusted": true,  "tools": true,  "enabled": true}
  ],
  "defaults": {
    "open":      {"primary": "frontier-a", "fallback": ["frontier-b", "local-x"]},
    "sensitive": {"primary": "local-x",    "frontier_candidate": "frontier-a"},
    "secret":    {"primary": "local-x",    "fallback": []}
  },
  "by_task_type": { "codegen": {"open": {"primary": "frontier-a"}} }
}
```

### 1.1 `models` — the model inventory (array, required, non-empty)

Each entry is a model the policy may propose. Every field is **required** and typed:

| Field | Type | Meaning | Used by |
|-------|------|---------|---------|
| `id` | `str` (non-empty, unique within `models`) | The model identifier returned in `RoutingDecision.chosen_model` / `candidate_model`. The router never invents an id; it returns one of these verbatim (REQ-ROUTE-01, decide-only). | resolution (§6), engine (`03`) |
| `hosted` | `bool` | `true` = egress (hosted/frontier provider); `false` = local/on-host. The **single property the secret no-egress floor keys on** (REQ-GATE-01). | gate (`04`) |
| `trusted` | `bool` | Provider is trusted / no-retention (security-posture §1). **Required** for any `sensitive`-tier *frontier* candidate (REQ-GATE-03). For a local model it is informational. | gate (`04`) |
| `tools` | `bool` | Model supports tool calling. A task with non-empty `RouteTask.requires_tools` (REQ-DIM-03) restricts eligible models to those with `tools: true`. | engine filtering (`03`) |
| `enabled` | `bool` | **Policy-declared availability** — there is **no network probe** (decide-only, C-3, tech-spec §3.9). A disabled model is never proposed. Runtime failure of an enabled model is handled separately via `exclude=` fallback by re-call (`03-routing-engine.md` §4). | resolution (§6) |

> The `trusted` flag is exactly the "trusted / no-retention provider" property the PRD
> requires for `sensitive` frontier routes (REQ-GATE-03, REQ-SEC-02). It lives **here in
> config**, not as a router-local constant (`00-core-definitions.md` §2 note).

### 1.2 `defaults` — per-tier default routes (object, required)

Keyed by the three `SensitivityTier` values (`"open"`, `"sensitive"`, `"secret"` —
the literal enum values from `memory.SensitivityTier`, `00-core-definitions.md` §2). Each
tier value is a **tier-route object**:

| Field | Type | Meaning |
|-------|------|---------|
| `primary` | `str` (a `models[].id`) | The first-choice model id for this tier. **Required** for every tier. |
| `fallback` | `list[str]` (each a `models[].id`) | Ordered downgrade chain within the tier, consulted after `primary` (REQ-FALL-01, applied by the engine). Optional; defaults to `[]`. |
| `frontier_candidate` | `str` (a `models[].id`), optional | For `sensitive` only: the gated frontier model offered when the operator opts into egress (REQ-GATE-03/REQ-ROUTE-06). The gate forces this candidate down the `needs_approval` path and requires it be `hosted: true, trusted: true`. Ignored for `open`/`secret`. |

The schema **shape is uniform** across tiers (any tier *may* carry any of the three keys);
**meaning** is tier-specific and the **gate** (`04`) enforces the tier semantics regardless
of what the table proposes. For example, a `frontier_candidate` placed under `secret` is
silently dropped by the gate (and flagged by validation, §5) — it can never widen the secret
floor (tech-spec §4.2, gate universality).

### 1.3 `by_task_type` — per-task-type overrides (object, optional)

Keyed by `TaskType` values (`"codegen"` … `"converse"`, `00-core-definitions.md` §2). Each
value is `{tier: tier-route-object}` using the same tier-route shape as `defaults`. This is
where **volatile per-task tuning lives** (C-7, REQ-MAINT-02). An override is **shallow-merged
over the tier's `defaults` entry** (§6): a key present in the override replaces the same key
from `defaults`; absent keys fall through to `defaults`. Missing → `{}` (no overrides).

> **Override never bypasses the gate.** `by_task_type` only *proposes* a different candidate
> ordering; the gate is still applied unconditionally afterward (tech-spec §4.2). A
> `by_task_type` entry naming a hosted model for `secret` work is overridden by the gate and
> surfaced by config validation (§5) — never honored.

### 1.4 Parsed in-memory shapes

The loader parses the raw JSON into frozen dataclasses (stdlib-only, mirrors the
`00-core-definitions.md` dataclass style). These are **internal** to `model_routing.py` (not
part of the public surface in `01-architecture-layout.md` §4):

```python
@dataclass(frozen=True)
class ModelEntry:
    """One entry of the policy `models` array (§1.1). Frozen/hashable so the cached `Policy`
    is immutable for the process lifetime (§4) and deterministic to iterate (REQ-ROUTE-05)."""
    id: str
    hosted: bool
    trusted: bool
    tools: bool
    enabled: bool


@dataclass(frozen=True)
class TierRoute:
    """A per-tier route proposal (§1.2). `fallback` is a tuple (frozen/hashable) preserving
    the declared order. `frontier_candidate` is set only for the `sensitive` tier (REQ-GATE-03)."""
    primary: str
    fallback: tuple[str, ...] = ()
    frontier_candidate: str | None = None


@dataclass(frozen=True)
class Policy:
    """The fully-parsed, validated, immutable policy table (§5). Held in the process-lifetime
    cache (§4). `models` preserves the declared array order — that order is the deterministic
    tie-break for candidate resolution (§6, REQ-ROUTE-05). `model_index` is an id→ModelEntry
    map built once at load for O(1) lookup on the hot path (REQ-PERF-01)."""
    models: tuple[ModelEntry, ...]
    defaults: dict[str, TierRoute]              # keyed by SensitivityTier value: "open"/"sensitive"/"secret"
    by_task_type: dict[str, dict[str, TierRoute]]  # task_type value -> {tier value -> TierRoute}
    model_index: dict[str, ModelEntry]          # id -> ModelEntry (derived, §5)
    model_order: dict[str, int]                 # id -> position in `models` (derived; tie-break, §6)
```

---

## 2. Shipped minimal default `routing_policy.json` (REQ-CFG-01)

The router **ships** `tools/routing_policy.json` (`01-architecture-layout.md` §2) — a **real
but minimal** default: at least one frontier model and one local fallback, satisfying the gate
for **all three tiers** (REQ-CFG-01). This is the exact file content to ship:

```json
{
  "models": [
    {"id": "frontier-sonnet", "hosted": true,  "trusted": true,  "tools": true, "enabled": true},
    {"id": "frontier-flash",  "hosted": true,  "trusted": false, "tools": true, "enabled": true},
    {"id": "local-llama",     "hosted": false, "trusted": true,  "tools": true, "enabled": true}
  ],
  "defaults": {
    "open":      {"primary": "frontier-sonnet", "fallback": ["frontier-flash", "local-llama"]},
    "sensitive": {"primary": "local-llama",     "frontier_candidate": "frontier-sonnet"},
    "secret":    {"primary": "local-llama",     "fallback": []}
  },
  "by_task_type": {
    "codegen": {"open": {"primary": "frontier-sonnet", "fallback": ["local-llama"]}}
  }
}
```

Why this satisfies the gate for every tier (verified against `04-egress-gate.md`):

- **`open`** — `primary` is a hosted frontier model (`frontier-sonnet`); routes freely with no
  approval (REQ-ROUTE-04, REQ-GATE-04). Fallback chain ends in `local-llama` so an exhausted
  hosted chain still has a route.
- **`sensitive`** — `primary` is a **trusted local** model (`local-llama`), the local-default
  inversion (REQ-ROUTE-06); `frontier_candidate` is a **`trusted: true`** hosted model
  (`frontier-sonnet`), the only kind the gate will offer on the `needs_approval` path
  (REQ-GATE-03). `frontier-flash` (`trusted: false`) is **never** offered for `sensitive`.
- **`secret`** — `primary` is the local model `local-llama` (`hosted: false`), and **at least
  one `enabled` local model exists**, so `secret` work is satisfiable (the validation
  invariant, §5). No hosted id can be reached because the gate drops every `hosted: true`
  candidate for `secret` (REQ-GATE-01).

> Model ids here are deliberately generic snapshot names (C-7). Editing this file changes the
> chosen model for a task class with **no code change** (SC-6, §7).

---

## 3. Loader & path resolution (tech-spec §3.6, REQ-CFG-01, OQ-B)

### 3.1 Path resolution

Resolution order, using the constants from `00-core-definitions.md` §8 verbatim
(`POLICY_ENV_VAR = "PAIOS_ROUTING_POLICY"`, `DEFAULT_POLICY_FILENAME = "routing_policy.json"`):

1. If `$PAIOS_ROUTING_POLICY` is set and non-empty → use it as the policy path (an **absolute
   path**, mirroring the established `$PAIOS_REPO_ROOT` pattern, tech-spec §1 decision 5).
2. Otherwise → `DEFAULT_POLICY_FILENAME` **alongside `model_routing.py`** in `tools/`
   (`01-architecture-layout.md` §2).

```python
def _policy_path() -> Path:
    """Resolve the policy file path (REQ-CFG-01, OQ-B).

    Precedence (highest first):
      1. $PAIOS_ROUTING_POLICY (POLICY_ENV_VAR) — an absolute path override, mirroring the
         established $PAIOS_REPO_ROOT convention (tech-spec §1).
      2. DEFAULT_POLICY_FILENAME alongside this module in tools/ (the shipped default, §2).

    Returns the resolved Path WITHOUT reading it (existence/readability is checked by the
    loader, §3.2, so a missing file maps to PolicyConfigError, not a bare OSError).
    """
    override = os.environ.get(POLICY_ENV_VAR)
    if override:
        return Path(override)
    return Path(__file__).resolve().parent / DEFAULT_POLICY_FILENAME
```

### 3.2 Parse

```python
def _load_policy_file(path: Path) -> dict:
    """Read and JSON-parse the policy file at `path` (tech-spec §3.6).

    Args:
        path: The resolved policy path from `_policy_path()`.

    Returns:
        The raw parsed object (validated into a `Policy` by `_validate_policy`, §5).

    Raises:
        PolicyConfigError (code POLICY_CONFIG_INVALID, 00 §7): the file is missing, unreadable,
            not valid UTF-8, not valid JSON, or not a JSON object. This is a SETUP error,
            distinct from a per-call `refused` outcome (REQ-CFG-02). The message names the path
            but contains NO task content (leak-free, 00 §7).
    """
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise PolicyConfigError(f"routing policy not readable at {path}: {exc}") from exc
    try:
        raw = json.loads(text)
    except (json.JSONDecodeError, ValueError) as exc:
        raise PolicyConfigError(f"routing policy at {path} is not valid JSON: {exc}") from exc
    if not isinstance(raw, dict):
        raise PolicyConfigError(f"routing policy at {path} must be a JSON object, got {type(raw).__name__}")
    return raw
```

**Every** failure on the load path collapses to `PolicyConfigError` — a missing file, bad
encoding, malformed JSON, or wrong top-level type. The loader **never** returns a partial or
defaulted policy: a broken config is a setup error the operator must fix (REQ-CFG-02). It is
**not** swallowed into a per-call refusal — the per-call `secret` refusal (REQ-GATE-02) is a
separate runtime backstop owned by `03`/`04`.

> **Fail-closed interaction (REQ-GATE-05, REQ-SEC-01).** A `PolicyConfigError` raised on first
> access propagates to the caller of `route()` (it is declared in the `route` docstring,
> `00-core-definitions.md` §6). The most-restrictive-on-uncertainty rule for an *unknown tier*
> (which fails closed *with* a record) is handled by `04-egress-gate.md` §4 and is distinct
> from a *config* error, which is a setup-time raise. Both directions never permit egress.

---

## 4. Process-lifetime cache (TQ-4, REQ-PERF-01)

**TQ-4 resolution: cache for the process lifetime.** The policy is loaded **once per process**
and held in a module-level cache; `route()` reads the in-memory `Policy` — there is **no
per-call file I/O** on the hot decision path (REQ-PERF-01, tech-spec §3.6/§3.10). A long-lived
process does **not** re-stat or re-read the file on mtime change; SC-6 ("editing the config
changes the chosen model with no code change") is satisfied **across process restarts**, which
is the operative granularity for a CLI/library surface.

```python
_POLICY_CACHE: Policy | None = None


def get_policy(*, force_reload: bool = False) -> Policy:
    """Return the validated `Policy`, loading + validating it once per process (TQ-4).

    The first call resolves the path (§3.1), parses (§3.2), and validates (§5), caching the
    immutable `Policy`. Subsequent calls return the cached instance with no file I/O — the
    REQ-PERF-01 "no per-call file I/O on the hot path" guarantee.

    Args:
        force_reload: Re-resolve, re-read, and re-validate, replacing the cache. Provided ONLY
            for tests (e.g. SC-6 / SC-7, which point $PAIOS_ROUTING_POLICY at a temp file then
            reload). Production `route()` calls NEVER pass force_reload=True.

    Returns:
        The cached, immutable `Policy` (§1.4).

    Raises:
        PolicyConfigError: invalid/inconsistent config (§3.2, §5). On a raise the cache is NOT
            populated, so a subsequent corrected reload can succeed.
    """
    global _POLICY_CACHE
    if _POLICY_CACHE is None or force_reload:
        raw = _load_policy_file(_policy_path())
        _POLICY_CACHE = _validate_policy(raw, _policy_path())
    return _POLICY_CACHE
```

Notes:

- The cache is **module-global** and the `Policy` is **frozen/immutable** (§1.4), so concurrent
  readers cannot observe a torn table; there is no in-place mutation.
- `force_reload` is the only invalidation mechanism (no mtime watch — TQ-4). Tests that change
  `$PAIOS_ROUTING_POLICY` MUST call `get_policy(force_reload=True)` to pick up the new file
  (tech-spec §8 temp-vault isolation pattern).
- A `PolicyConfigError` leaves `_POLICY_CACHE` untouched (`None` on first load), so the
  failure is re-raised on the next access rather than caching a bad state.

### 4.1 Cache-reset seam (`_reset_policy_cache`, test-only)

`get_policy(force_reload=True)` re-reads in place, but a process-lifetime cache (TQ-4) pins the
**first-loaded** table for the whole run. A single test process that must observe **two
distinct policy tables** — e.g. SC-6 (edit policy → chosen model changes) and SC-7 (invalid
config raises) loading different temp files within one `unittest` run — needs a way to drop the
cached `Policy` so the **next** `get_policy()` re-reads from disk / `$PAIOS_ROUTING_POLICY`
cleanly. `_reset_policy_cache()` is that seam.

It is **single-underscore, private-but-importable**, mirroring the established `memory.py`
convention for test seams (importable by tests in the same package while signalling "not part
of the public surface in `01-architecture-layout.md` §4"). The cache it clears is the
module-level mutable `_POLICY_CACHE` defined in §4.

```python
def _reset_policy_cache() -> None:
    """Clear the process-lifetime in-memory policy cache (`_POLICY_CACHE`, §4).

    After this returns, the next `get_policy()` call re-resolves the path (§3.1), re-reads the
    file (§3.2), and re-validates (§5) from disk / `$PAIOS_ROUTING_POLICY` as if no prior load
    had occurred.

    Intended for TESTS (so a single process can load distinct policy tables in sequence — e.g.
    SC-6 then SC-7 — without the first-loaded table pinning the run) and for rare runtime
    reconfiguration. Production code relies on the process-lifetime cache and does NOT call this
    (TQ-4); `route()` never invokes it on the hot path.

    Returns:
        None. Idempotent: calling it when the cache is already empty is a no-op.
    """
    global _POLICY_CACHE
    _POLICY_CACHE = None
```

> A test typically pairs the seam with the env override: set `$PAIOS_ROUTING_POLICY` to a temp
> file, call `_reset_policy_cache()`, then `get_policy()` to load the new table (equivalent to
> `get_policy(force_reload=True)` but also valid when the next call site is out of the test's
> direct control). See `06-testing-strategy.md` for the SC-6/SC-7 harness that references
> `_POLICY_CACHE` and this seam.

---

## 5. Config validation (REQ-CFG-02)

`_validate_policy` runs the consistency checks **on load** and returns the immutable `Policy`,
or raises `PolicyConfigError` (code `POLICY_CONFIG_INVALID`, `00-core-definitions.md` §7). It
**reuses the existing error type — it invents none** (REQ-CFG-02 binds to `00` §7).

```python
def _validate_policy(raw: dict, path: Path) -> Policy:
    """Validate raw policy JSON for structure and internal consistency, returning a frozen
    `Policy` (REQ-CFG-02, tech-spec §3.6). All failures raise PolicyConfigError — a SETUP error
    distinct from the per-call `refused` outcome (REQ-GATE-02 remains the runtime backstop).

    Checks (each → PolicyConfigError with a leak-free message naming `path`):

      Structural:
        S1. `models` is a non-empty list; each entry is an object with id:str (non-empty),
            hosted/trusted/tools/enabled all present and bool. (§1.1)
        S2. Model ids are unique within `models`.
        S3. `defaults` is an object containing every SensitivityTier value
            ("open","sensitive","secret"); each tier value is a tier-route object with a
            `primary`:str, optional `fallback`:list[str], optional `frontier_candidate`:str.
        S4. `by_task_type` (if present) is an object keyed by TaskType values; each value is an
            object keyed by SensitivityTier values mapping to tier-route objects.
        S5. Every model id referenced anywhere (defaults/by_task_type primary, fallback,
            frontier_candidate) exists in `models` (no dangling reference).

      Consistency (the safety-floor invariants):
        C1. At least one `enabled` model with hosted == false exists. Otherwise `secret` work
            is UNSATISFIABLE by construction (no local route can ever be offered), so the floor
            is structurally broken — this is the canonical REQ-CFG-02 inconsistency. (Distinct
            from the per-call REQ-GATE-02 refusal, which handles a SATISFIABLE config that
            happens to have no eligible local at call time.)
        C2. For `sensitive`, if `frontier_candidate` is set it MUST reference a model with
            hosted == true AND trusted == true — a non-trusted or local frontier candidate can
            never pass the gate (REQ-GATE-03), so naming one is a config error.
        C3. For `secret`, no tier-route (defaults["secret"] or any by_task_type[*]["secret"])
            may name a `frontier_candidate`, and its `primary`/`fallback` SHOULD name local
            models. A hosted id under `secret` is rejected here (it could never be honored —
            gate universality, tech-spec §4.2) rather than silently dropped at runtime.

    Args:
        raw:  The parsed JSON object from `_load_policy_file`.
        path: The source path, for actionable error messages.

    Returns:
        A frozen `Policy` (§1.4) with `model_index` and `model_order` derived.

    Raises:
        PolicyConfigError: any check S1–S5 / C1–C3 fails.
    """
```

### 5.1 The C1 invariant — setup error vs. per-call refusal (REQ-CFG-02 vs REQ-GATE-02)

This is the distinction the PRD calls out (REQ-CFG-02, SC-7) and MUST be implemented exactly:

| | Setup error (here, §5 C1) | Per-call refusal (`03`/`04`) |
|---|---|---|
| **Trigger** | The config has **no `enabled` local model at all** → `secret` can *never* be satisfied. | A satisfiable config where, **for this call**, the gate-eligible local set is empty (e.g. the only local was `exclude`-d during fallback, REQ-FALL-02, or filtered out by `requires_tools`). |
| **Surfacing** | `PolicyConfigError` raised on load (no `RoutingDecision`, no audit record — it is a setup failure). | `RoutingDecision(outcome=REFUSED, refusal_reason=REFUSAL_NO_ELIGIBLE_LOCAL / REFUSAL_FALLBACK_EXHAUSTED)` **+ exactly one audit record** (REQ-GATE-02/REQ-FALL-02, REQ-OBS-01). |
| **Requirement** | REQ-CFG-02 | REQ-GATE-02, REQ-FALL-02 |

REQ-GATE-02 remains the **runtime backstop** even if validation is somehow bypassed: the gate
(`04`) independently refuses rather than escalating to a hosted model. C1 is the *early,
explicit* surfacing the operator gets at setup time (SC-7).

### 5.2 Construction of derived fields

After the checks pass, build the immutable `Policy`:

- `models` — a tuple of `ModelEntry` in the **declared JSON array order** (this order is the
  deterministic tie-break, §6).
- `model_index` — `{m.id: m for m in models}` for O(1) lookup (REQ-PERF-01).
- `model_order` — `{m.id: i for i, m in enumerate(models)}` (the total-order key, §6).
- `defaults` / `by_task_type` — tier-route objects parsed into `TierRoute` (with `fallback`
  coerced to a tuple).

---

## 6. Candidate resolution helper (REQ-MAINT-02, REQ-ROUTE-05)

`resolve_candidates` merges the per-task-type override over the tier default and returns an
**ordered list of model ids** to propose. It does **not** apply the gate and does **not** pick
a winner — that is the engine (`03`) feeding the gate (`04`).

```python
def resolve_candidates(
    policy: Policy,
    task_type: TaskType,
    tier: SensitivityTier,
) -> list[str]:
    """Resolve the ordered candidate model-id list for a (task_type, tier), merging
    `by_task_type[task_type][tier]` over `defaults[tier]` (REQ-MAINT-02, §1.3).

    Merge semantics (shallow, key-by-key over the tier-route shape, §1.2):
      - `primary`            : override value if present, else the default.
      - `fallback`           : override list if present, else the default list.
      - `frontier_candidate` : override value if present, else the default (sensitive only).

    Ordering (the deterministic total order — REQ-ROUTE-05, tech-spec §3.7):
      1. `primary`
      2. each id in `fallback`, in declared order
      3. `frontier_candidate` (when set — sensitive tier)
      then de-duplicated preserving FIRST occurrence; any residual ambiguity is broken by
      `policy.model_order` (the position in the `models` array). Only `enabled` models that
      exist in `policy.model_index` are emitted (a disabled or unknown id is skipped — unknown
      ids cannot occur after validation S5, but the guard keeps resolution total).

    This function is PURE and side-effect-free: identical (policy, task_type, tier) always
    yields the identical list (the basis for REQ-ROUTE-05 determinism). It performs NO file
    I/O — it reads only the cached in-memory `Policy` (REQ-PERF-01).

    Args:
        policy:    The validated, cached `Policy` (§4).
        task_type: The closed-enum task type (00 §2).
        tier:      The caller-declared tier (00 §2). NOTE: a fail-closed unknown/missing tier
                   is resolved to the most-restrictive tier by the gate (04 §4) BEFORE this
                   helper is reached with a valid SensitivityTier; this helper assumes a valid
                   tier value.

    Returns:
        An ordered, de-duplicated list of `enabled` model ids to propose to the gate. May be
        empty (e.g. all referenced models disabled) — the engine then produces a refusal
        (REQ-GATE-02 / REQ-FALL-02) via the gate.
    """
    default_route = policy.defaults[tier.value]
    override = policy.by_task_type.get(task_type.value, {}).get(tier.value)

    primary = override.primary if (override and override.primary) else default_route.primary
    fallback = override.fallback if (override and override.fallback) else default_route.fallback
    frontier = (
        override.frontier_candidate
        if (override and override.frontier_candidate is not None)
        else default_route.frontier_candidate
    )

    ordered: list[str] = [primary, *fallback]
    if frontier is not None:
        ordered.append(frontier)

    # De-dup preserving first occurrence; emit only known, enabled models.
    seen: set[str] = set()
    candidates: list[str] = []
    for mid in ordered:
        if mid in seen:
            continue
        seen.add(mid)
        entry = policy.model_index.get(mid)
        if entry is not None and entry.enabled:
            candidates.append(mid)
    return candidates
```

> **Determinism (REQ-ROUTE-05, SC-9).** The candidate ordering is a **deterministic total
> order over the configured model list**: it follows the explicit (primary → fallback →
> frontier_candidate) sequence, de-duplicates by first occurrence, and uses `policy.model_order`
> (the position in `models`) as the only tie-break. There is no randomness and no
> wall-clock-dependent ordering. Given the same `Policy`, `task_type`, and `tier`, the list is
> byte-for-byte identical across runs and processes — the foundation the engine relies on so
> `route()` returns identical decisions (the `corr_id`/`ts` vary, the decision does not;
> `00-core-definitions.md` §4).

### 6.1 Example

With the shipped default (§2):

```python
get_policy()                                              # loads + caches once
resolve_candidates(p, TaskType.CODEGEN, SensitivityTier.OPEN)
#   defaults["open"]      = primary frontier-sonnet, fallback [frontier-flash, local-llama]
#   by_task_type["codegen"]["open"] = primary frontier-sonnet, fallback [local-llama]  (override)
#   merged: primary=frontier-sonnet, fallback=[local-llama]  → ["frontier-sonnet", "local-llama"]

resolve_candidates(p, TaskType.REASON, SensitivityTier.SENSITIVE)
#   no by_task_type override → defaults["sensitive"]
#   primary=local-llama, frontier_candidate=frontier-sonnet
#   → ["local-llama", "frontier-sonnet"]   (gate then routes local-llama, offers frontier-sonnet
#                                            only on the needs_approval path — 04)

resolve_candidates(p, TaskType.EXTRACT, SensitivityTier.SECRET)
#   defaults["secret"] primary=local-llama, no fallback, no frontier_candidate
#   → ["local-llama"]   (all hosted ids are absent; the gate would drop them anyway — 04)
```

The gate (`04-egress-gate.md`) is what turns these proposals into the final
`RoutingDecision` — including dropping `hosted` candidates for `secret`, forcing the
`sensitive` frontier candidate onto the `needs_approval` path, and refusing when the
resolved list is empty.

---

## 7. Editing without code change (REQ-MAINT-02, SC-6)

Because the entire table — model inventory, per-tier defaults, and per-task overrides — lives
in `routing_policy.json` and is read through `get_policy()`, an operator changes the chosen
model for a task class by **editing JSON and restarting the process** (the process-lifetime
cache granularity, §4). No enforcement code changes (REQ-MAINT-02, C-7). The **dimension set
and the gate are the stable contract**; only the table is volatile. The gate's safety floor
(`04`) is unaffected by any table edit — it is the unconditional last word (tech-spec §4.2).

---

## Dependencies

Must be implemented first / read alongside:

- **`00-core-definitions.md`** — binds to: `SensitivityTier` (reused from `memory.py`),
  `TaskType`, `PolicyConfigError` (code `POLICY_CONFIG_INVALID`), and the constants
  `DEFAULT_POLICY_FILENAME` / `POLICY_ENV_VAR` (§8). This document **uses these verbatim and
  defines no new types or errors.**
- **`01-architecture-layout.md`** — the file layout (`tools/routing_policy.json` alongside
  `model_routing.py`), the load-discipline summary (§3), and the single-source-file decomposition.

Consumed by (depend on this document):

- **`03-routing-engine.md`** — the consumer of `get_policy()` and `resolve_candidates()`; it
  applies dimension filtering (e.g. `requires_tools`) and feeds candidates to the gate.
- **`04-egress-gate.md`** — applies the unconditional gate over the resolved candidates; relies
  on the `ModelEntry.hosted` / `trusted` / `tools` flags defined here.
- **`06-testing-strategy.md`** — uses the `_reset_policy_cache()` seam (§4.1) and references
  `_POLICY_CACHE` (§4) so a single test process can load distinct policy tables (SC-6, SC-7).

This document depends on no source change to `memory.py` or `mcp_vault_server.py`.

## Verification

- [ ] `tools/routing_policy.json` ships with the §2 content; it loads and validates without
      error and satisfies the gate for all three tiers (at least one frontier + one local).
- [ ] `_policy_path()` returns `$PAIOS_ROUTING_POLICY` when set/non-empty, else
      `routing_policy.json` alongside `model_routing.py`.
- [ ] `_load_policy_file` raises `PolicyConfigError` (code `POLICY_CONFIG_INVALID`) for: a
      missing file, invalid UTF-8, malformed JSON, and a non-object top-level — never a partial
      or defaulted policy.
- [ ] `get_policy()` reads the file exactly once per process; a second call performs no file
      I/O (assert via patched open / mtime, or a call counter). `force_reload=True` re-reads.
- [ ] A `PolicyConfigError` on load leaves `_POLICY_CACHE` unset so a corrected reload succeeds.
- [ ] `_reset_policy_cache()` sets `_POLICY_CACHE` back to `None` so the next `get_policy()`
      re-reads from disk / `$PAIOS_ROUTING_POLICY`; it is importable from the module (single
      underscore, `memory.py` convention), idempotent on an already-empty cache, and lets one
      test process load two distinct tables in sequence (SC-6, SC-7 — `06-testing-strategy.md`).
- [ ] Validation rejects (with `PolicyConfigError`): duplicate model ids; a dangling id
      reference; a `defaults` missing any tier; a config with **no `enabled` local model** (C1,
      SC-7); a `sensitive` `frontier_candidate` that is not `hosted && trusted` (C2); a hosted
      id / `frontier_candidate` under `secret` (C3).
- [ ] The C1 setup error is distinct from a per-call refusal: with a *no-local* config,
      `get_policy()` raises `PolicyConfigError`; with a *satisfiable* config a per-call secret
      with no eligible local still returns `outcome=REFUSED` + one audit record (SC-7,
      cross-checked in `03`/`04`).
- [ ] `resolve_candidates` merges `by_task_type` over `defaults` key-by-key; the codegen/open
      example (§6.1) returns `["frontier-sonnet", "local-llama"]`.
- [ ] `resolve_candidates` is deterministic: identical (policy, task_type, tier) → identical
      list across repeated calls and process restarts (REQ-ROUTE-05); disabled/duplicate ids are
      dropped; ordering is primary → fallback → frontier_candidate with `model_order` tie-break.
- [ ] No function in this document performs network I/O or imports a provider/MCP SDK; only
      stdlib (`json`, `os`, `pathlib`, `dataclasses`) plus types from `00`.
```
