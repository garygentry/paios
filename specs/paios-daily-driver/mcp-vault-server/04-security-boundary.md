# 04 — Security Boundary (mcp-vault-server)

> Feature: `mcp-vault-server` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> The cross-cutting security mechanisms that make the MCP vault server an **independent
> trust boundary** — it does not rely solely on the recall layer's filtering, it
> **re-asserts** the substrate's secret/exempt floor at its own edge (REQ-SEC-01,
> defense-in-depth). This document owns and fully specifies the four security functions
> that `02-recall-tool.md` and `03-status-tool.md` call: `assert_descriptors_pinned()`
> (descriptor-drift check), `validate_scope()` (scope guard), `filter_hits_to_scope()`
> (path re-check), and `isolated_handler` (the shared handler-isolation wrapper). It binds
> to the types, constants, and error model in `00-core-definitions.md` and the layout in
> `01-architecture-layout.md`; it does **not** redefine the error classes
> (`DescriptorDriftError`, `ScopeRejectedError`, `ToolInputError`, `ToolUnavailableError`,
> `VaultServerError`) or the pinning constants (`DESCRIPTOR_HASH`, `DESCRIPTOR_LOCK_PATH`)
> — those live in `00-core-definitions.md` §7/§8 and are referenced here.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-SEC-01 | Secret-tier floor re-asserted independently at the boundary (defense-in-depth) | 1, 3, 4, 5 |
| REQ-SEC-02 | Exempt-folder rule honored (`sources`/`maps` refused) | 3 |
| REQ-SEC-03 | Pinned, content-hashed descriptors; loud drift failure | 2 |
| REQ-SEC-04 | Local trust boundary: on-host, read-only, no writes | 6 |
| REQ-MCP-03 | A tool-call error never crashes the process | 7 |
| SC-2 | A secret-matching query returns zero secret content over MCP | 4, 5 |
| SC-4 | Descriptor tamper → loud startup/test failure | 2 |

## 1. Purpose & scope

The server is the **outermost edge** of the recall pipeline reachable by an external
harness. PRD REQ-SEC-01 requires it to **independently re-assert** the secret/exempt-folder
floor — "it MUST NOT rely solely on the recall layer's filtering, even where redundant."
This is a deliberate **defense-in-depth** posture: the recall layer (`tools/memory.py`)
already excludes secret-tier rows and exempt folders at index-time and query-time
(tech-spec §3.5), but the server adds a second, structurally independent line of defense
so that a regression, a future refactor, or a poisoned descriptor on the recall side
cannot silently leak content over the protocol.

This document defines the four mechanisms that constitute that boundary:

1. **Descriptor pinning** (§2) — the advertised tool contract cannot silently change
   (REQ-SEC-03, SC-4).
2. **The scope guard** (§3) — `validate_scope()` pins requests to `ALLOWED_SCOPE` and
   refuses exempt folders before any recall runs (REQ-SEC-01, REQ-SEC-02).
3. **The path re-check** (§4) — `filter_hits_to_scope()` drops any returned hit whose
   `path` is not under an allowed folder before serialization (REQ-SEC-01, belt-and-
   suspenders).
4. **The handler-isolation wrapper** (§7) — `isolated_handler` converts any exception into
   a structured MCP error so a bad call never crashes the process (REQ-MCP-03).

Sections §5 (secret-tier floor rationale) and §6 (local trust boundary) record the
non-code constraints (REQ-SEC-01/SC-2, REQ-SEC-04) the mechanisms uphold.

The crucial design fact (tech-spec §3.5, confirmed against `tools/memory.py:377`): the
`RecallResult` contract carries **no `sensitivity` field**. The server therefore enforces
the floor **structurally — via scope pinning and path containment — not via a per-hit
sensitivity check** (which is impossible given the contract, and was explicitly rejected
rather than widen the epic-exposed contract).

## 2. Descriptor pinning — `assert_descriptors_pinned()` (REQ-SEC-03, SC-4)

The tool descriptors (name, description, input schema) are the trust anchor: once an
operator grants the harness access to `vault_recall`, a silently-changed descriptor could
alter what the tool advertises and how a harness calls it (tool-poisoning,
`meta/security-posture.md` §3 item 2). The mitigation pins the descriptors to a
content-hash checked into version control and **fails loudly** on any drift.

The live hash `DESCRIPTOR_HASH` (the SHA-256 of the canonical-JSON serialization of both
descriptors) and the lock path `DESCRIPTOR_LOCK_PATH` are defined in
`00-core-definitions.md` §8; the on-disk file format (one line of lowercase hex + trailing
newline) is fixed in `01-architecture-layout.md` §2. This function is the comparison.

```python
def assert_descriptors_pinned() -> None:
    """Assert the live tool-descriptor hash matches the pinned hash on disk.

    Reads the pinned SHA-256 hex from ``DESCRIPTOR_LOCK_PATH`` (00 §8 / 01 §2) and compares
    it, after normalization, to the live ``DESCRIPTOR_HASH`` (00 §8) computed from the pure
    descriptor builders. They MUST match exactly. (REQ-SEC-03, SC-4)

    The lock file is a single line of lowercase SHA-256 hex plus a trailing newline; the
    read value is ``.strip()``-ed before comparison so a trailing newline (or its absence)
    is not treated as drift.

    Raises:
        DescriptorDriftError: the live hash != the pinned hash, OR the lock file is missing
            or unreadable. The message states both hashes (the pinned and the live) and
            points at the re-pin procedure (below) — it carries NO descriptor body and NO
            stack trace (00 §7 leak-free rule). A missing/unreadable lock is treated as
            drift (fail-closed): an un-pinned server must not start (REQ-SEC-03).

    Called TWICE (tech-spec §3.4):
        (a) at startup, FIRST in serve() before tool registration (01 §5) — drift refuses
            to start the server; and
        (b) in CI, by a unit test in 05-testing-strategy.md — a descriptor edit that forgets
            to re-pin fails the test loudly.

    Pure read-only check: it computes a hash and reads one file. No writes, no network.
    """
    try:
        pinned = DESCRIPTOR_LOCK_PATH.read_text(encoding="utf-8").strip()
    except OSError as exc:
        raise DescriptorDriftError(
            f"descriptor lock unreadable at {DESCRIPTOR_LOCK_PATH.name}: {exc.strerror}; "
            f"re-pin with the procedure in 04-security-boundary.md §2"
        ) from None
    if pinned != DESCRIPTOR_HASH:
        raise DescriptorDriftError(
            f"tool-descriptor drift: pinned={pinned!r} != live={DESCRIPTOR_HASH!r}; "
            f"a descriptor changed without re-pinning. If intentional, re-pin the .lock "
            f"as a reviewed change (04-security-boundary.md §2)."
        )
```

**Why caught twice (tech-spec §3.4, alternatives-considered):** a test-only assertion is
insufficient — a tampered descriptor could still launch un-tested in production. A
startup-only assertion is insufficient — a forgotten re-pin would only surface when someone
next runs the server. Both together close the gap: CI catches the forgotten re-pin, and the
startup gate (`serve()` calls this **before** registering any tool — `01` §5) guarantees a
drifted server refuses to serve.

### Re-pinning (the deliberate, reviewable act)

A descriptor change is legitimate (e.g. clarifying a description, adding a documented
input). When it happens, the `.lock` must be re-pinned **as a reviewed change** so the new
contract is consciously re-trusted. The procedure is to write the current `DESCRIPTOR_HASH`
plus a trailing newline to `DESCRIPTOR_LOCK_PATH`:

```python
# Re-pin procedure (run deliberately when the descriptor legitimately changes).
# This is the ONLY supported way to update the lock; it is a reviewed commit, never automated
# as part of normal startup. (REQ-SEC-03 — re-pinning is a deliberate reviewable act.)
DESCRIPTOR_LOCK_PATH.write_text(DESCRIPTOR_HASH + "\n", encoding="utf-8")
```

> The server itself NEVER writes the lock (REQ-SEC-04 / §6 — the server performs no
> writes). Re-pinning is an operator/developer action performed out-of-band and committed
> for review; the diff to `mcp_descriptors.lock` is the review surface that records the
> re-grant of trust. An implementation MAY provide a tiny developer CLI (e.g.
> `python3 tools/mcp_vault_server.py --repin`) for this, but the resulting `.lock` change
> is still a reviewed commit, not a runtime side effect.

## 3. The scope guard — `validate_scope()` (REQ-SEC-01, REQ-SEC-02)

Before any recall runs, the requested `scope` is validated against the positive set
`ALLOWED_SCOPE` (`00` §6 — `frozenset(INDEX_SCOPE_DEFAULT)` == `{"inbox","notes",
"archive"}`). A request may only **narrow** to a subset of those three lifecycle folders;
it may never widen to an exempt folder (`memory.EXEMPT_FOLDERS` == `{"sources","maps"}`,
`tools/memory.py:86`) or to anything outside the allowed universe. The server **never
passes `memory.INDEX_SCOPE_SOURCES`** (`tools/memory.py:119`) downstream — the only scope
tuples that ever reach `recall_with_meta` are subsets of `INDEX_SCOPE_DEFAULT`.

```python
def validate_scope(scope: "list[str] | None") -> tuple[str, ...]:
    """Validate and normalize a requested recall scope to a safe, allowed tuple.

    Implements the secret/exempt floor at the boundary (REQ-SEC-01, REQ-SEC-02, tech-spec
    §3.5). The returned tuple is what 02-recall-tool.md passes as the ``scope=`` argument to
    ``memory.recall_with_meta`` (00 §2).

    Rules:
        * ``None`` / absent ⇒ default to ``INDEX_SCOPE_DEFAULT`` (memory.py:118 —
          ("inbox","notes","archive")). The common case: an unscoped recall over the full
          lifecycle set.
        * A provided ``scope`` MUST be a non-empty list of strings, and every element MUST
          be a member of ``ALLOWED_SCOPE`` (00 §6). The result is the validated subset, in a
          deterministic order (sorted), de-duplicated.
        * ANY element in ``EXEMPT_FOLDERS`` ("sources"/"maps") or ANY element outside
          ``ALLOWED_SCOPE`` ⇒ reject. The server never serves exempt-folder content and
          never passes INDEX_SCOPE_SOURCES downstream.

    Args:
        scope: The optional ``scope`` field from the parsed tool input (00 §6,
            ``RecallToolInput.scope``), or None when absent.

    Returns:
        A validated ``tuple[str, ...]`` that is a subset of ``INDEX_SCOPE_DEFAULT`` —
        safe to pass to ``recall_with_meta``. Never contains an exempt folder.

    Raises:
        ToolInputError: ``scope`` is present but not a list of strings, or is an empty list.
            (Malformed input — REQ-ERR-01, 00 §7.)
        ScopeRejectedError: any element names an exempt folder or any value outside
            ALLOWED_SCOPE. The message names the offending value(s) and the allowed set;
            it carries NO note content (00 §7 leak-free rule). (REQ-SEC-01, REQ-SEC-02.)
    """
    if scope is None:
        return INDEX_SCOPE_DEFAULT
    if not isinstance(scope, list) or not all(isinstance(s, str) for s in scope):
        raise ToolInputError("scope must be an array of strings")
    if not scope:
        raise ToolInputError("scope, if provided, must be a non-empty array")
    requested = {s.strip() for s in scope}
    rejected = requested - ALLOWED_SCOPE          # catches "sources"/"maps" AND anything else
    if rejected:
        raise ScopeRejectedError(
            f"scope value(s) {sorted(rejected)!r} not permitted; "
            f"allowed scope is {sorted(ALLOWED_SCOPE)!r} "
            f"(exempt folders {sorted(EXEMPT_FOLDERS)!r} are never served)"
        )
    return tuple(sorted(requested))
```

> **Why `requested - ALLOWED_SCOPE` covers both checks:** `EXEMPT_FOLDERS`
> (`{"sources","maps"}`) is disjoint from `ALLOWED_SCOPE` (`{"inbox","notes","archive"}`),
> so any exempt value is automatically in the `rejected` set, as is any typo or unknown
> folder. The positive allow-list is the floor; the explicit mention of `EXEMPT_FOLDERS` in
> the error message is for operator clarity, not a second code path. This keeps the guard a
> single allow-list decision (fail-closed by construction).

### Example usage (in `02-recall-tool.md`'s handler)

```python
safe_scope = validate_scope(args.get("scope"))       # raises on exempt/out-of-range
results, stats, semantic_used = recall_with_meta(query, scope=safe_scope, ...)
```

## 4. Path re-check — `filter_hits_to_scope()` (REQ-SEC-01, defense-in-depth)

The scope guard (§3) constrains what the server *asks* the recall layer for. The path
re-check independently constrains what the server is *willing to return*: every hit's
`path` must live under one of the allowed scope folders, or it is dropped before
serialization. This is the second, structurally independent line of defense — it should
**never fire** if the recall layer holds (the recall layer already filtered), but it is the
server's own boundary check that does not trust upstream (REQ-SEC-01: "MUST NOT rely solely
on the recall layer's filtering").

```python
def filter_hits_to_scope(
    hits: list[RecallResult],
    allowed_scope: tuple[str, ...],
) -> list[RecallResult]:
    """Drop any hit whose ``path`` is not under an allowed scope folder (defense-in-depth).

    The independent boundary re-check of the secret/exempt floor (REQ-SEC-01, tech-spec
    §3.5). A hit is KEPT only if its repo-relative ``path`` first segment is a member of
    ``allowed_scope`` (the validated tuple from validate_scope, §3). A hit outside the
    allowed set is DROPPED and the drop is logged (count + the rejected top-level folder,
    NEVER the full path or any note content — 00 §7 leak-free rule), because a drop here
    means an upstream invariant was violated and is worth surfacing.

    NOTE: ``RecallResult`` has NO ``sensitivity`` field (memory.py:377). The floor cannot be
    enforced by inspecting a per-hit sensitivity flag; it is enforced structurally by path
    containment under the allowed lifecycle folders. Exempt folders ("sources"/"maps") and
    secret-tier notes are excluded upstream; this re-check is the server's independent
    re-assertion that nothing outside the allowed lifecycle scope is serialized (SC-2).

    Args:
        hits: The results list returned by ``recall_with_meta`` (pre-serialization).
        allowed_scope: The validated scope tuple from validate_scope (§3); each hit's path
            top-level folder must be in this set to be kept.

    Returns:
        A new list containing only the in-scope hits, in the original order (ranking is
        preserved — REQ-TOOL-05 / SC-1: the server does not re-rank).

    Raises:
        nothing. A non-conforming hit is dropped, not raised — dropping is the safe action
        and must not fail the whole call. (Belt-and-suspenders, not a hard gate.)

    Runs in 02-recall-tool.md's pipeline AFTER recall_with_meta returns and BEFORE the limit
    slice + envelope serialization.
    """
    allowed = set(allowed_scope)
    kept: list[RecallResult] = []
    dropped: list[str] = []
    for hit in hits:
        top = hit["path"].split("/", 1)[0] if hit.get("path") else ""
        if top in allowed:
            kept.append(hit)
        else:
            dropped.append(top or "<no-path>")
    if dropped:
        # Defense-in-depth WARNING — should never fire if upstream holds (00 §7: no path/body).
        _log_scope_drop(count=len(dropped), folders=sorted(set(dropped)))
    return kept
```

> **`_log_scope_drop` (helper, this module):** writes a single stderr/audit-adjacent
> warning line carrying only the drop count and the offending top-level folder name(s) —
> never the full `path`, `snippet`, `title`, or any note-derived field (`00` §7 leak-free
> rule). Its exact sink (stderr vs. the recall audit log) is an implementation detail; the
> binding requirement is that a drop is observable and leak-free. A drop firing in practice
> is a **defect signal** — it means the recall layer returned an out-of-scope hit and the
> upstream invariant must be investigated.

> **Path-segment convention:** `RecallResult.path` is repo-relative (`tools/memory.py:386`,
> "the citation target — never absent"), and the recall corpus is rooted at the vault's
> top-level lifecycle folders (`inbox/`, `notes/`, `archive/`, plus the exempt `sources/`,
> `maps/`). Taking the first `/`-segment as the folder is therefore the containment test.
> If the actual on-disk layout nests these under a vault root prefix, the implementer MUST
> adjust the segment extraction to the segment that corresponds to the lifecycle folder and
> verify against a real `recall()` result path before shipping.
> `WARNING: confirm the exact path prefix shape of RecallResult.path against a live
> recall() result — the first-segment test above assumes lifecycle folders are the leading
> path component.`

## 5. Secret-tier floor rationale (REQ-SEC-01, SC-2)

The substrate's permanent floor is that **no secret-tier note ever leaves the vault over
MCP** (PRD §6 — "never, under any tool or parameter … a permanent floor"). The enforcement
is layered:

- **Upstream (recall layer, already shipped):** secret-tier rows are excluded at
  index-time and query-time. `IndexStats.skipped_secret` (`00` §2, `tools/memory.py:443`)
  counts notes excluded by `sensitivity: secret`. The server consumes a recall pipeline
  that has already removed secret content; this is necessary but, per REQ-SEC-01, **not
  sufficient to rely on alone**.
- **Server (this boundary, independent re-assertion):** the scope guard (§3) restricts
  retrieval to the lifecycle folders, and the path re-check (§4) drops anything that
  surfaces outside that set. Because the server **never** asks for exempt folders and
  **never** serializes an out-of-scope path, a query that matches a secret note (which
  lives outside the served scope, or is excluded upstream) yields **zero secret content
  over MCP** (SC-2).

Crucially, this re-assertion is achieved **without a per-hit sensitivity check**:
`RecallResult` has no `sensitivity` field (`tools/memory.py:377`–`407`), and the tech-spec
(§3.5, alternatives-considered) explicitly **rejected** adding one to the epic-exposed
contract consumed by `model-routing`/`deployment-interface`. The floor is therefore
enforced via **scope + path containment**, which the upstream exclusion already covers and
the server independently re-verifies.

**Verified by the protocol-lane test** (`05-testing-strategy.md`): a query crafted to match
a secret-tier note returns zero secret content over an in-process MCP session (SC-2),
demonstrating the boundary holds end-to-end and not merely in the recall layer.

## 6. Local trust boundary (REQ-SEC-04)

The server is a **local, single-operator, on-host** boundary (`meta/security-posture.md`
§3 item 5). Concretely:

- **stdio only, no network listener.** Transport is local stdio (the harness launches the
  server as a subprocess); the server opens **no** HTTP/SSE/socket surface (REQ-MCP-02 —
  see `01-architecture-layout.md` §5 `serve()`, which configures no host/port/socket and
  calls `server.run()` over stdio). There is no remote attack surface to authenticate
  against because there is no listener.
- **Reads only what recall reads.** The server's only data access is through the two
  read-only `memory.py` seams (`01` §3): `recall_with_meta()` (the recall pipeline) and
  `index_status()` (read-only stats for `vault_status`). It opens no vault files directly
  and reaches no folder the recall layer does not already read.
- **No vault writes.** The server performs **no** writes to the vault under any tool or
  parameter (recall-only in v1, PRD §6). Both `memory.py` seams are read-only (`01` §3:
  `index_status()` never calls `_refresh_index()`/`_open_index_or_rebuild()`; it only reads
  current `IndexStats`). The only file the feature ever writes is `mcp_descriptors.lock`,
  and that is written by the **out-of-band re-pin procedure** (§2), a reviewed developer
  action — **never** by `serve()` or by a tool handler at runtime.

This trust boundary is what makes the descriptor pin (§2) meaningful: trust is granted once
to a local, read-only, non-listening process, and the pin guarantees the advertised
contract under which that trust was granted cannot silently change.

## 7. Shared handler-isolation wrapper — `isolated_handler` (REQ-MCP-03)

REQ-MCP-03 (P0): a single tool call that errors **MUST NOT crash the server process**; the
server must remain available for subsequent calls. The mechanism is **one** shared
wrapper applied identically to **both** tool handlers (`vault_recall`, `vault_status`) and
to any future tool — so per-call robustness is a single audited code path, not
copy-pasted per-handler boilerplate that a future tool author could forget (tech-spec §7).

```python
from functools import wraps
from typing import Callable, TypeVar

_F = TypeVar("_F", bound="Callable[..., dict[str, Any]]")

# Recall-layer error types caught and mapped to the structured RECALL_UNAVAILABLE error.
# IndexUnavailableError (memory.py:221) subclasses IndexError_ (memory.py:214); both are raised
# by the index-open/refresh step inside recall_with_meta (01 §3.1). This is the CENTRAL mapping
# point (00 §7). NOTE: catching the base IndexError_ alone already covers IndexUnavailableError.
from memory import IndexError_, IndexUnavailableError   # both confirmed exported (memory.py:214,221)


def isolated_handler(fn: _F) -> _F:
    """Wrap a tool handler so NO exception ever propagates out to FastMCP / the process.

    The single per-call isolation point that guarantees REQ-MCP-03: a handler that raises is
    converted into a STRUCTURED MCP error result and returned, so the server stays available
    for the next call. Applied identically to vault_recall (02) and vault_status (03) and any
    future tool (tech-spec §7 — robustness is not per-handler boilerplate).

    Mapping (00 §7 error model):
        * VaultServerError subclasses (ToolInputError, ScopeRejectedError,
          ToolUnavailableError, DescriptorDriftError) ⇒ structured error carrying their
          stable ``.code`` and leak-free ``.message`` (00 §7).
        * IndexUnavailableError / IndexError_ from the recall layer ⇒ mapped HERE to
          ToolUnavailableError (code RECALL_UNAVAILABLE, REQ-ERR-02) — the central mapping
          point so 02/03 do not each re-map. A missing embedding runtime is NOT caught here:
          the recall layer degrades it to lexical-only internally (REQ-DEGRADE-01,
          tech-spec §3.7), so it never reaches this except clause.
        * ANY other exception ⇒ generic structured error with code "VAULT_SERVER_ERROR"
          (00 §7 VaultServerError.code) and a fixed, leak-free message — NO stack trace, NO
          note content, NO raw exception text that could carry a path/snippet (REQ-ERR-01).

    The returned value is the structured MCP error result shape FastMCP expects (an error
    object with ``code`` + ``message``, distinct from a successful envelope). The exact
    construction of that error result is the SDK-specific bit and is the OQ-T3 touch-point
    (below).

    Returns:
        A wrapped handler with the identical signature that returns either the handler's
        normal envelope (RecallEnvelope / StatusEnvelope, 00 §5) on success or a structured
        error result on ANY failure. It NEVER re-raises.

    BELT-AND-SUSPENDERS vs LOAD-BEARING (tech-spec §7 / OQ-T3): this MUST be validated
    against FastMCP's actual error-propagation semantics. If FastMCP already converts an
    uncaught handler exception into a tool-error result without crashing the process, this
    wrapper is belt-and-suspenders (it standardizes the code/message and the mapping). If
    FastMCP instead lets the exception propagate to process exit, this wrapper is
    load-bearing for REQ-MCP-03. Either way it is correct; confirm which when the SDK is
    pinned (00 §1 WARNING).
    """
    @wraps(fn)
    def wrapper(*args: Any, **kwargs: Any) -> "dict[str, Any]":
        try:
            return fn(*args, **kwargs)
        except VaultServerError as exc:                       # already-structured (00 §7)
            return _error_result(exc.code, exc.message)
        except (IndexUnavailableError, IndexError_) as exc:   # central recall-layer mapping
            return _error_result(
                ToolUnavailableError.code,                    # "RECALL_UNAVAILABLE"
                "recall is unavailable: the index could not be built or opened",
            )
        except Exception:                                     # anything else — never propagate
            return _error_result(
                VaultServerError.code,                        # "VAULT_SERVER_ERROR"
                "an internal server error occurred handling the tool call",
            )
    return wrapper  # type: ignore[return-value]
```

> **`_error_result(code: str, message: str) -> dict[str, Any]` (helper, this module):**
> constructs the structured MCP error result FastMCP returns to the harness, carrying the
> stable machine-readable `code` and the leak-free `message`. Its exact shape is the
> SDK-specific concern flagged at OQ-T3 (`00` §1 / `01` §5 WARNING) — confirm against the
> pinned SDK whether FastMCP error results are a dict with `isError`/`content`, an exception
> type the SDK serializes, etc. The contract this document fixes is: **stable `code`,
> leak-free `message`, no exception ever escapes the handler.**

The **read side** of that same error-result contract — used by the core-lane tests
(`05-testing-strategy.md` §3.1) to assert a handler returned a structured error rather than
raising — is exposed by two companion inspectors. They share `_error_result`'s
SDK-dependent shape (OQ-T3); pin all three together:

```python
def _is_error_result(result: "dict[str, Any]") -> bool:
    """True iff ``result`` is a structured error result (not a success envelope).

    The inverse predicate to `_error_result` — inspects the same SDK-dependent shape
    (OQ-T3). Used by tests and by callers that must distinguish an error result from a
    RecallEnvelope / StatusEnvelope (00 §5) without re-raising.
    """
    ...

def _error_code(result: "dict[str, Any]") -> str:
    """Return the stable machine-readable ``code`` carried by an error result.

    Precondition: ``_is_error_result(result)`` is True. Returns the same ``code`` string
    `_error_result` embedded (e.g. "SCOPE_REJECTED", "RECALL_UNAVAILABLE",
    "VAULT_SERVER_ERROR" — 00 §7), letting a test assert the *kind* of failure.
    """
    ...
```

> **Why catch `Exception` and not `BaseException`:** `KeyboardInterrupt`/`SystemExit`
> (process-lifecycle signals) must still terminate the process; REQ-MCP-03 concerns *tool-
> call* errors, not operator shutdown. Catching `Exception` covers every tool-call failure
> while leaving process control intact.

### Application (in `serve()`)

`serve()` (`01` §5) registers each tool with the wrapper applied, so the isolation is
uniform and unforgettable:

```python
@server.tool(...)            # metadata sourced from build_recall_descriptor() (00 §3)
@isolated_handler
def vault_recall(**kwargs): ...     # body defined in 02-recall-tool.md

@server.tool(...)            # metadata sourced from build_status_descriptor() (00 §4)
@isolated_handler
def vault_status(): ...             # body defined in 03-status-tool.md
```

## Dependencies

- **`00-core-definitions.md`** — the error model (`VaultServerError`, `ToolInputError`,
  `ScopeRejectedError`, `ToolUnavailableError`, `DescriptorDriftError`; §7), the pinning
  constants (`DESCRIPTOR_HASH`, `DESCRIPTOR_LOCK_PATH`; §8), the scope constant
  `ALLOWED_SCOPE` (§6), the `RecallResult` shape (§2), and the response envelopes (§5).
  This document **references** these and does **not** redefine them.
- **`01-architecture-layout.md`** — the module layout (`mcp_vault_server.py`,
  `mcp_descriptors.lock`), the `serve()` entry point and registration order (§5, which
  calls `assert_descriptors_pinned()` first), and the read-only `memory.py` seams (§3).
- **Upstream `tools/memory.py`** (semantic-recall, complete): `EXEMPT_FOLDERS`
  (`memory.py:86`), `INDEX_SCOPE_DEFAULT`/`INDEX_SCOPE_SOURCES` (`memory.py:118`–`119`),
  `RecallResult` (no `sensitivity` field — `memory.py:377`), `IndexUnavailableError`
  (`memory.py:221`).
- Consumed by **`02-recall-tool.md`** (calls `validate_scope`, `filter_hits_to_scope`, and
  is wrapped by `isolated_handler`) and **`03-status-tool.md`** (wrapped by
  `isolated_handler`), and exercised by **`05-testing-strategy.md`**.

## Verification

- [ ] **Drift → loud failure (SC-4):** `assert_descriptors_pinned()` raises
      `DescriptorDriftError` when the lock hex ≠ live `DESCRIPTOR_HASH`, and when the lock
      file is missing/unreadable (fail-closed). `serve()` calls it before tool registration
      so a drifted server refuses to start (REQ-SEC-03).
- [ ] **Re-pin restores green:** writing `DESCRIPTOR_HASH + "\n"` to the lock makes
      `assert_descriptors_pinned()` pass again; the change is a reviewable diff.
- [ ] **Scope guard rejects (REQ-SEC-01/02):** `validate_scope(["sources"])` and
      `validate_scope(["maps"])` raise `ScopeRejectedError`; `validate_scope(["bogus"])`
      (out-of-range) raises `ScopeRejectedError`; `validate_scope(None)` returns
      `INDEX_SCOPE_DEFAULT`; `validate_scope(["notes"])` returns `("notes",)`; a non-list
      or empty-list scope raises `ToolInputError`.
- [ ] **Never passes INDEX_SCOPE_SOURCES:** no return path of `validate_scope` yields a
      tuple containing `"sources"` or `"maps"`.
- [ ] **Path re-check drops out-of-scope hit (REQ-SEC-01):** `filter_hits_to_scope` with a
      hit whose `path` starts with `sources/` (or any folder ∉ allowed scope) returns a
      list without it, preserves order of kept hits, and logs the drop leak-free (no
      path/snippet).
- [ ] **No sensitivity check assumed:** the path re-check operates purely on `path`
      containment — confirmed the implementation reads no `sensitivity` field
      (`RecallResult` has none, `memory.py:377`).
- [ ] **Handler isolation (REQ-MCP-03):** a handler body that raises an arbitrary exception
      returns a structured error result (with a stable `code` + leak-free `message`) rather
      than propagating; a `VaultServerError` subclass surfaces its own `.code`; an
      `IndexUnavailableError` maps to code `RECALL_UNAVAILABLE`.
- [ ] **No stack-trace / content leak:** the generic error path returns a fixed message
      carrying no exception text, path, or note content (REQ-ERR-01, `00` §7).
- [ ] **No network listener (REQ-SEC-04/REQ-MCP-02):** `serve()` configures no host/port/
      socket; transport is stdio only (`01` §5).
- [ ] **No writes at runtime (REQ-SEC-04):** neither `serve()` nor any tool handler writes
      to the vault or to `mcp_descriptors.lock`; the only writer of the lock is the
      out-of-band re-pin procedure (§2).
- [ ] **FastMCP semantics confirmed (OQ-T3):** the structured error-result shape and
      whether the wrapper is belt-and-suspenders or load-bearing are validated against the
      pinned SDK version.
