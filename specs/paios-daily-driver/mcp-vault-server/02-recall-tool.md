# 02 — The `vault_recall` Tool Handler Pipeline (mcp-vault-server)

> Feature: `mcp-vault-server` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> The end-to-end request pipeline for the **recall tool** — from a harness tool-call to the
> served `RecallEnvelope`. This document owns the `vault_recall` handler: input parse +
> cross-field validation, the call into `memory.recall_with_meta(...)`, the post-recall limit
> slice, the degraded-mode flag, the order of the boundary path re-check, envelope shaping,
> and the MCP-sourced audit write. It binds to `00-core-definitions.md` for every type
> (`RecallToolInput`, `RecallEnvelope`, `RecallResult`, `ToolInputError`, `ToolUnavailableError`,
> `ALLOWED_SCOPE`) and to `04-security-boundary.md` for the scope guard, the path re-check, and
> the shared handler-isolation wrapper. It **does not** redefine any of those, and it **does
> not** re-specify ranking, fusion, citation, filtering, or degradation — those are owned by the
> semantic-recall layer and reached **only** through `memory.recall_with_meta` (REQ-TOOL-05,
> REQ-MAINT-02).

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-TOOL-01 | One recall tool wrapping `recall` | 2 (handler), 3 (the recall call) |
| REQ-TOOL-02 | Inputs: query + filters + scope + limit | 2 (parse/validate), 4 (limit slice) |
| REQ-TOOL-03 | Cited 9-key `RecallResult` output | 3 (results pass-through), 7 (envelope) |
| REQ-TOOL-04 | Degraded-mode flag in the envelope | 5 (`degraded = not semantic_used`) |
| REQ-TOOL-05 | No behavioral divergence from the CLI | 3 (delegate), 4 (server-layer slice), 7 (verbatim projection) |
| REQ-DEGRADE-01 | Embedding-runtime-unavailable degrades, never errors | 5 (inherited), 9 (error table) |
| REQ-DEGRADE-02 | Auto-build/refresh before serving | 5 (inherited from recall layer) |
| REQ-OBS-01 | MCP-sourced audit marker | 8 (`_audit("mcp-recall", …)`) |
| REQ-ERR-01 | Empty/malformed input → structured error (input portion) | 2 (cross-field rule), 9 (error table) |
| REQ-ERR-02 | Unsatisfiable recall → structured error | 9 (`IndexUnavailableError` → `ToolUnavailableError`) |
| REQ-PERF-01 | Negligible wrapper overhead (context) | 10 (data-flow; the slice/recheck are the only added work) |

## 1. Purpose & scope

This document specifies the **happy path plus errors** of the single recall tool the server
exposes (REQ-TOOL-01). Everything the handler does is one of: (a) validating the harness's
arguments into a `RecallToolInput`, (b) delegating retrieval to `memory.recall_with_meta`,
(c) presentation-only post-processing (limit slice, defense-in-depth path re-check, envelope
shaping), and (d) the MCP-sourced audit write. No retrieval behavior is implemented here.

**Owned here vs. deferred:**

| Owns (specified here) | Defers to |
|---|---|
| `vault_recall` handler body + ordering (§2–§8) | scope guard, path re-check, handler wrapper → `04-security-boundary.md` |
| Cross-field "at least one of query\|filter" rule (§2) | `ToolInputError` / `ToolUnavailableError` types → `00` §7 |
| Post-recall limit slice (§4) | ranking/fusion/citation/filtering/degradation → `memory.recall_with_meta` (`01` §3.1) |
| Degraded flag derivation (§5) | `semantic_used` semantics → recall layer (`01` §3.1) |
| Envelope shaping (§7) | `RecallEnvelope` / `RecallResult` shapes → `00` §5, §2 |
| Audit write (§8) | `_audit` body (hashing, best-effort) → `memory.py:1569` |

## 2. The `vault_recall` handler — parse & validate (REQ-TOOL-01, REQ-TOOL-02, REQ-ERR-01)

The handler receives the harness arguments (FastMCP unmarshals the JSON `inputSchema` of
`00` §3 into keyword arguments). Its first job is to produce a validated `RecallToolInput`
(`00` §6) and reject empty/malformed input with a structured error.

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
    """Run the `vault_recall` tool: validate → scope-guard → recall → slice → re-check →
    envelope → audit. Returns the `RecallEnvelope` (00 §5).

    This is the core handler body. It is registered with FastMCP **wrapped by the shared
    handler-isolation decorator** (04-security-boundary.md §7), so any exception it raises is
    converted to a structured MCP error result and NEVER crashes the process (REQ-MCP-03). The
    body therefore raises the typed errors of 00 §7 freely; it does not catch-all itself.

    Raises:
        ToolInputError: entirely empty input, or a malformed field (REQ-ERR-01) — §2 below.
        ScopeRejectedError: `scope` names an exempt/out-of-range folder — via the scope guard
            (04-security-boundary.md §3), re-raised unchanged.
        ToolUnavailableError: the recall layer cannot build the index (REQ-ERR-02) — §9.
    """
    parsed = _validate_recall_input(
        query=query, tag=tag, type=type, status=status, scope=scope, limit=limit
    )
    ...  # §3 onward
```

### 2.1 Cross-field validation (REQ-ERR-01)

The JSON schema (`00` §3) deliberately has **no `required` array** because "at least one of
`query` or a filter" is a cross-field rule JSON-Schema cannot express. The handler enforces it:

```python
def _validate_recall_input(
    *,
    query: "str | None",
    tag: "str | None",
    type: "str | None",
    status: "str | None",
    scope: "list[str] | None",
    limit: "int | None",
) -> RecallToolInput:
    """Normalize + validate the raw tool arguments into a RecallToolInput (00 §6).

    Validation rules (REQ-ERR-01; the secret/exempt scope rule is delegated to §2.2):
      - `query` is normalized: a whitespace-only or empty string is treated as ABSENT.
      - At least ONE of {query, tag, type, status} must be present after normalization;
        an entirely empty call raises ToolInputError ("provide a query or at least one
        filter (tag/type/status)").
      - `scope`, if present, must be a list[str]; a non-list raises ToolInputError. Its
        VALUES are validated by the scope guard (§2.2), not here.
      - `limit`, if present, must be an int > 0; `limit <= 0` or a non-int raises
        ToolInputError ("limit must be a positive integer"). Absent limit ⇒ no slice (§4).

    Returns the validated RecallToolInput; raises ToolInputError on any violation. The
    message is actionable and leak-free (no stack trace, no note content — 00 §7).
    """
    q = query.strip() if isinstance(query, str) else None
    q = q or None  # whitespace-only ⇒ None
    has_filter = any(v for v in (tag, type, status))
    if q is None and not has_filter:
        raise ToolInputError(
            "provide a query or at least one filter (tag/type/status)"
        )
    if scope is not None and not (
        isinstance(scope, list) and all(isinstance(s, str) for s in scope)
    ):
        raise ToolInputError("scope must be an array of strings")
    if limit is not None and (not isinstance(limit, int) or limit <= 0):
        raise ToolInputError("limit must be a positive integer")
    out: RecallToolInput = {}
    if q is not None:
        out["query"] = q
    if tag:
        out["tag"] = tag
    if type:
        out["type"] = type
    if status:
        out["status"] = status
    if scope is not None:
        out["scope"] = scope
    if limit is not None:
        out["limit"] = limit
    return out
```

> The status string is passed through **as the operator gave it** (bare `seed` or prefixed
> `status/seed`); normalization to the `status/*` form happens **downstream** in
> `_recall_with_meta` via `_normalize_status` (`memory.py:1151`, `1175`). The server does not
> normalize it (REQ-TOOL-05 — no behavioral divergence).

### 2.2 Scope handling — delegated to the scope guard

The `scope` **values** are validated and resolved by the scope guard defined in
`04-security-boundary.md` §3 — **not redefined here**. The guard:

- accepts an absent/empty `scope` and returns the full `INDEX_SCOPE_DEFAULT` tuple
  (`("inbox","notes","archive")`, `00` §6);
- accepts a `scope` that is a **subset** of `ALLOWED_SCOPE` and returns it as a validated
  tuple (in canonical order);
- **rejects** any value naming an exempt folder (`sources`/`maps`, i.e. `EXEMPT_FOLDERS`) or
  any value outside `ALLOWED_SCOPE`, raising `ScopeRejectedError` (`00` §7) — the server then
  **never** passes such a scope downstream (REQ-SEC-01/02).

```python
    scope_tuple: tuple[str, ...] = validate_scope(parsed.get("scope"))  # 04 §3 — may raise ScopeRejectedError
```

The validated `scope_tuple` (never the raw list) is what flows into the recall call (§3) and
the audit write (§8). `validate_scope` is owned by `04-security-boundary.md`; this document
only states **where** in the pipeline it runs (immediately after input validation, before
recall).

## 3. The recall call (REQ-TOOL-01, REQ-TOOL-05)

The handler delegates **all** retrieval to the public seam (`01` §3.1; `memory.py` wrapper
over `_recall_with_meta` at `memory.py:1127`). It passes the validated filters and the
**validated scope tuple**:

```python
    results, _stats, semantic_used = recall_with_meta(
        parsed.get("query"),
        tag=parsed.get("tag"),
        type=parsed.get("type"),
        status=parsed.get("status"),
        scope=scope_tuple,            # the validated tuple from §2.2 — never the raw list
    )
```

- `recall_with_meta` returns `(results, stats, semantic_used)` (`01` §3.1). The server uses
  `results` and `semantic_used`; `stats` is unused by the recall tool (it feeds
  `vault_status` via the separate `index_status()` seam — `03-status-tool.md`).
- `results` is the **already-cited, already-ranked, already-secret/exempt-filtered** list of
  `RecallResult` (`00` §2). The server does not re-rank, re-fuse, re-cite, or re-filter
  (REQ-TOOL-05, REQ-MAINT-02). It does not pass `include_aged` (CLI default `False` —
  parity).
- Because both `recall()` and `recall_with_meta()` delegate to the same `_recall_with_meta`,
  `results` here is element-for-element what the CLI would return for the same query+filters
  (REQ-TOOL-05, SC-1; parity asserted by the `memory.py` test in `05-testing-strategy.md`).

## 4. Limit slice (REQ-TOOL-02; tech-spec §3.3)

`recall_with_meta` has **no `limit` parameter** (it is a shared recall-layer concern the
server must not invade — tech-spec §3.3). The limit is applied **in the server layer**,
**after** recall returns and **before** the path re-check / envelope build, **only** when a
positive `limit` was supplied:

```python
    served = results
    limit = parsed.get("limit")
    if limit:                         # present and > 0 (validated in §2.1); absent/0 ⇒ no slice
        served = results[:limit]
```

- A slice of `results[:limit]` always yields **≤ `limit`** items, and preserves the recall
  layer's descending rank order (it is a head slice). CLI parity is preserved because the CLI
  applies its own head slice the same way over the same ranked list (tech-spec §3.3).
- When `limit` is absent (or, defensively, falsy), the full ranked list is served — identical
  to an unbounded CLI recall.

## 5. Degraded flag (REQ-TOOL-04, REQ-DEGRADE-01, REQ-DEGRADE-02)

The envelope's `degraded` flag is derived **directly** from the `semantic_used` value the
recall layer returns — the server computes nothing else:

```python
    degraded = not semantic_used      # True == lexical-only fallback (00 §5, REQ-TOOL-04)
```

- `semantic_used == False` means the recall pipeline ran lexical-only (the embedding runtime
  or vector index was unavailable, or there was no query to embed). `degraded` mirrors it.
- **The server adds NO degradation logic.** Auto-build/refresh of a missing or stale index
  (REQ-DEGRADE-02) and the lexical-only fallback when the embedding runtime is missing
  (REQ-DEGRADE-01) are **inherited** from `_recall_with_meta`, which already calls
  `_open_index_or_rebuild()` + `_refresh_index()` and degrades embedding failures internally
  (`01` §3.1; tech-spec §3.7; `memory.py:1143`). The server only surfaces the resulting
  `semantic_used` as a flag — it never converts a missing embedding runtime into an error
  (REQ-DEGRADE-01; see §9).

## 6. Path re-check before serialization (defense-in-depth)

Immediately **after** the limit slice and **before** building the envelope, every served
hit's `path` is re-validated against the allowed scope by the **path re-check defined in
`04-security-boundary.md` §4** — **not redefined here**. It drops any hit whose `path` does
not live under an allowed scope folder (it should never fire if the upstream secret/exempt
floor holds; it is belt-and-suspenders for REQ-SEC-01):

```python
    served = filter_hits_to_scope(served, scope_tuple)   # 04 §4 — drops out-of-scope hits, logs drops
```

This document states only the **pipeline position** of the re-check (post-slice, pre-envelope,
so the envelope `count` in §7 reflects the post-recheck list). The drop logic, logging, and
the allowed-prefix derivation belong to `04-security-boundary.md`.

## 7. Build the `RecallEnvelope` (REQ-TOOL-03)

The envelope is the `RecallEnvelope` TypedDict (`00` §5). It is built from the **post-slice,
post-recheck** served list:

```python
    envelope: RecallEnvelope = {
        "results": served,            # the 9-key RecallResult projection, passed VERBATIM (00 §2)
        "degraded": degraded,         # §5 — REQ-TOOL-04
        "count": len(served),         # number actually served (post-slice, post-recheck)
    }
```

- `results` is passed through **unchanged** — the server adds, drops, or rewrites **no** key
  of any `RecallResult` (REQ-TOOL-03; every hit stays cited via its `path`; snippets returned
  verbatim per PRD §6). FastMCP serializes the envelope to the JSON wire shape of tech-spec §4.
- `count == len(served)`; with a limit it is `≤ limit`.

## 8. Audit — the MCP-source marker (REQ-OBS-01; tech-spec §3.6, OQ-T4)

After the envelope is built (i.e. **after serving is determined**), the handler records the
call in the existing audit log via the shared `_audit` (`memory.py:1569`):

```python
    _audit("mcp-recall", parsed.get("query"), len(served), scope_tuple)
    return envelope
```

- **Op string `"mcp-recall"`** is the MCP-source marker (REQ-OBS-01) — distinct from the CLI
  op `"recall"` so audit entries are attributable to the MCP server. It is the only new value;
  `_audit`'s signature and record schema are unchanged (tech-spec §3.6).
- **`served_hits` is the POST-slice count** `len(served)` — the number of results actually
  returned to the harness, not the pre-slice retrieved count (tech-spec §3.6, OQ-T4).
- `_audit` **hashes the query** (SHA-256; `memory.py:1589`) and never writes the plaintext
  query or note content (REQ-OBS-01). It is **best-effort**: it catches `OSError` and warns to
  stderr (`memory.py:1609`), so an audit-write failure **never** fails the recall call. The
  handler does not wrap the `_audit` call in its own try/except.
- The audit `scope` is the validated `scope_tuple` (§2.2), serialized by `_audit` as a list.

## 9. Error handling

Every error path either raises a typed `00` §7 error (which the shared wrapper converts to a
structured MCP result) or is a non-error (degradation). The handler body itself does **not**
catch-all — the shared handler-isolation wrapper (`04-security-boundary.md` §7) is the single
catch-all guaranteeing REQ-MCP-03.

| Condition | Where | Outcome | REQ |
|---|---|---|---|
| Entirely empty input (no query, no filter) | §2.1 | raise `ToolInputError` (`TOOL_INPUT_INVALID`) | REQ-ERR-01 |
| Malformed field (`scope` not a list; `limit <= 0`/non-int) | §2.1 | raise `ToolInputError` | REQ-ERR-01 |
| `scope` names exempt/out-of-range folder | §2.2 (`04` §3) | raise `ScopeRejectedError` (`SCOPE_REJECTED`) | REQ-SEC-01/02 |
| Index cannot be built/opened (`IndexUnavailableError` / `IndexError_` from the recall layer) | §3 | map to `ToolUnavailableError` (`RECALL_UNAVAILABLE`) with an actionable message | REQ-ERR-02 |
| Embedding runtime / vector index missing | §5 | **NOT an error** — lexical-only result, `degraded=true` | REQ-DEGRADE-01 |
| Any other exception escaping the handler | wrapper (`04` §7) | converted to a generic `VAULT_SERVER_ERROR` result; process stays up | REQ-MCP-03 |

The `IndexUnavailableError`/`IndexError_` → `ToolUnavailableError` mapping (the only mapping
the handler performs) follows `00` §7's mapping rule. A missing embedding runtime is
explicitly **not** an error (REQ-DEGRADE-01); it surfaces only through the `degraded` flag
(§5). Error messages are actionable and leak-free (no stack trace, no note content — `00` §7).

```python
    try:
        results, _stats, semantic_used = recall_with_meta(...)   # §3
    except (IndexUnavailableError, IndexError_) as exc:          # memory.py — index cannot be built
        raise ToolUnavailableError(
            "vault index is unavailable and could not be built; "
            "run `python3 tools/memory.py index` and retry"
        ) from exc
```

> `IndexUnavailableError` is imported in `00` §1; `IndexError_` (its base class) is
> import-guarded at the central mapping site in `04-security-boundary.md` §7. They are raised
> by the index-open/refresh step inside `_recall_with_meta` (`memory.py:1143`, documented at
> `memory.py:1138`) — the same exit-1 conditions the CLI maps.

## 10. Data-flow summary

```
harness (MCP stdio)
  → handle_recall(**args)                                  [wrapped by 04 §7 handler-isolation]
    → _validate_recall_input(...)                          §2.1  (REQ-ERR-01)
    → validate_scope(scope) -> scope_tuple                  §2.2  (04 §3; may raise ScopeRejectedError)
    → recall_with_meta(query, tag, type, status, scope=scope_tuple)
        -> (results, stats, semantic_used)                 §3   (01 §3.1; REQ-TOOL-05)
    → served = results[:limit] if limit else results       §4   (tech-spec §3.3)
    → degraded = not semantic_used                         §5   (REQ-TOOL-04)
    → served = filter_hits_to_scope(served, scope_tuple)          §6   (04 §4; defense-in-depth)
    → envelope = {results: served, degraded, count: len(served)}  §7 (REQ-TOOL-03)
    → _audit("mcp-recall", query, len(served), scope_tuple)       §8 (REQ-OBS-01; best-effort)
  → envelope back to harness
```

The only work the server adds over a direct `recall_with_meta()` call is input validation,
the scope guard, the limit slice, the path re-check, envelope shaping, and the (best-effort)
audit write — all O(results) and non-retrieval. This is the wrapper overhead the
≤ 50 ms p50 bound covers (REQ-PERF-01, tech-spec §3.9); the bound itself is **asserted in
`05-testing-strategy.md`**, not here.

## Dependencies

Must be implemented / available before this document:

- **`00-core-definitions.md`** — `RecallToolInput`, `RecallEnvelope`, `RecallResult`,
  `ToolInputError`, `ToolUnavailableError`, `ScopeRejectedError`, `ALLOWED_SCOPE`, the import
  seam.
- **`01-architecture-layout.md`** — the `memory.recall_with_meta` public seam (`01` §3.1) and
  the module layout / export surface.
- **`04-security-boundary.md`** — `validate_scope` (§3), `filter_hits_to_scope` (§4), and the shared
  handler-isolation wrapper (§7). This document **references** all three; it does not redefine
  them.
- **Upstream `memory.py` (semantic-recall, complete):**
  `recall_with_meta(query, *, tag, type, status, scope, include_aged)` (the new public wrapper,
  `memory.py:1127` internal), `_audit(op, query, hits, scope)` (`memory.py:1569`),
  `IndexUnavailableError` / `IndexError_` (raised by `_recall_with_meta`, `memory.py:1143`).

## Verification

An implementation matches this spec when:

- [ ] An entirely empty `vault_recall` call (no `query`, no `tag`/`type`/`status`) returns a
      structured `ToolInputError` (`TOOL_INPUT_INVALID`) — not a crash, no stack trace
      (REQ-ERR-01).
- [ ] A `limit` of `N` yields an envelope with `len(results) <= N` and `count == len(results)`;
      an absent `limit` returns the full ranked list (tech-spec §3.3).
- [ ] The limit slice is applied **after** `recall_with_meta` returns and is a head slice
      (rank order preserved) — verifiable by injecting a fake `recall_with_meta` that returns a
      known ordered list (`05` core lane).
- [ ] `degraded == (not semantic_used)` — inject a fake `recall_with_meta` returning
      `semantic_used=False` and assert `degraded is True`, and vice versa (REQ-TOOL-04).
- [ ] A missing embedding runtime produces a result with `degraded=true`, **never** an error
      (REQ-DEGRADE-01).
- [ ] `_audit` is invoked exactly once per successful call with op `== "mcp-recall"` and
      `hits == len(served)` (the post-slice count) and the validated scope tuple (spy/monkeypatch;
      REQ-OBS-01, OQ-T4).
- [ ] An audit-write failure (forced `OSError`) does **not** fail the recall call (best-effort).
- [ ] `recall_with_meta` raising `IndexUnavailableError` surfaces as a `ToolUnavailableError`
      (`RECALL_UNAVAILABLE`) with an actionable, leak-free message (REQ-ERR-02).
- [ ] `results` keys are byte-for-byte the 9-key `RecallResult` projection — the handler adds,
      drops, or rewrites no key (REQ-TOOL-03), and the served list equals the CLI's for the same
      query+filters (REQ-TOOL-05, SC-1).
- [ ] The handler raises typed errors and relies on the shared wrapper (`04` §7) for
      isolation — a handler that raises yields a structured error, not a process crash
      (REQ-MCP-03).
