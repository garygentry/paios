# 03 — Status Tool (mcp-vault-server)

> Feature: `mcp-vault-server` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> The read-only `vault_status` tool: how the handler reports the three operational signals
> (`index_available`, `fresh`, `degraded`) **without running a recall and without triggering
> any index build or refresh side effect** (tech-spec §3.10, REQ-STAT-02). It binds to the
> `StatusEnvelope` and error model in `00-core-definitions.md`, the read-only
> `memory.index_status()` seam in `01-architecture-layout.md` §3.2, and the shared
> handler-isolation wrapper in `04-security-boundary.md` §5. It defines **no** types of its
> own and does **no** query work.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-STAT-01 | Read-only status tool: index freshness/availability + degraded mode | 2, 3 |
| REQ-STAT-02 | Status returns operational metadata ONLY — no contents/bodies/paths/recalled material | 1, 3, 6 |
| REQ-MCP-03 | A tool-call error never crashes the process (status handler isolation) | 5 (refs `04` §5) |
| OQ-T2 (tech-spec §3.10) | `fresh` boolean vs last-build timestamp — chosen rule | 3.2 |

## 1. Purpose & scope

`vault_status` is the second of the server's two tools (`00-core-definitions.md` §4). It
answers a single question for a harness or downstream pipeline: *can I trust the recall
results I would get right now?* — by reporting whether the index exists, whether it is
reconciled with the vault, and whether recall is degraded to lexical-only (REQ-STAT-01).

Two hard constraints govern everything below:

1. **Operational metadata ONLY (REQ-STAT-02).** The response is the three-field
   `StatusEnvelope` (`00` §5). It carries **no** note contents, bodies, titles, snippets,
   paths, scores, or any recalled material. The fields it must NOT contain are enumerated in
   §6.
2. **No side effects (tech-spec §3.10).** A status ping MUST NOT run a recall query and MUST
   NOT trigger an index build or refresh. It reflects current state only; (re)build is left
   to the recall auto-build path (`02-recall-tool.md` §5) or the explicit CLI `index`
   command. This is the reason `vault_status` does **not** go through `recall_with_meta()`
   (which calls `_open_index_or_rebuild()` + `_refresh_index()`); it uses the dedicated
   read-only seam instead (§3, §4).

This document does **not** redefine `StatusEnvelope` (see `00` §5), the error hierarchy
(`00` §7), or the handler-isolation wrapper (`04` §5). It specifies only the `vault_status`
handler body and its data seam.

## 2. The `vault_status` handler

The tool takes **no inputs** — its descriptor's input schema is an empty object
(`build_status_descriptor()`, `00` §4). The handler builds and returns a `StatusEnvelope`
(`00` §5). Like every tool body it is registered through the shared handler-isolation
wrapper in `serve()` (`01` §5, `04` §5), so it never needs its own `try/except` for process
robustness (§5).

```python
def handle_status() -> StatusEnvelope:
    """Build the read-only vault status envelope (REQ-STAT-01, REQ-STAT-02).

    Reports ONLY operational metadata: whether an index exists, whether it is reconciled
    with the vault, and whether recall is degraded to lexical-only. Runs NO recall query and
    triggers NO index build/refresh (tech-spec §3.10) — it reads signals exclusively through
    the read-only `memory.index_status()` seam (01 §3.2) and a `semantic.is_available()`
    probe (semantic.py:165). Returns NO note contents, bodies, paths, or recalled material
    (REQ-STAT-02, §6).

    Returns:
        StatusEnvelope (00 §5) with exactly the three keys index_available / fresh / degraded.

    Errors:
        Does not raise for the "no index" case — that is reported as index_available=False
        (§3.1, §5). Any unexpected failure (e.g. an unreadable index db) propagates to the
        shared handler-isolation wrapper (04 §5), which converts it to a structured MCP error
        result — it never crashes the process (REQ-MCP-03).
    """
    stats: "IndexStats | None" = index_status()      # read-only, no build/refresh (01 §3.2)
    index_available: bool = stats is not None
    fresh: bool = _derive_fresh(stats)               # §3.2
    degraded: bool = not semantic.is_available()     # §3.3 — probe, no query
    return StatusEnvelope(
        index_available=index_available,
        fresh=fresh,
        degraded=degraded,
    )
```

> The handler does no input parsing — there are no inputs. It does no path handling, no
> snippet shaping, and no `recall_with_meta()` call. Its entire body is the three signal
> derivations below.

## 3. The data seam (tech-spec §3.10)

`vault_status` reads its signals through exactly **two** read-only entry points and nothing
else:

| Signal | Source | Import / location |
|--------|--------|-------------------|
| `index_available` / `fresh` | `memory.index_status() -> IndexStats \| None` | `from memory import index_status` — NEW read-only seam, `01-architecture-layout.md` §3.2; reuses `_read_stats` (`tools/memory.py:2479`), never `_open_index_or_rebuild` (`tools/memory.py:2456`) or `_refresh_index` |
| `degraded` | `semantic.is_available() -> bool` | `import semantic` then `semantic.is_available()` — `tools/semantic.py:165`; "MUST NOT raise … MUST make no network call" |

Neither entry point runs a query, and neither builds or refreshes the index. `index_status()`
opens the existing cache db **read-only** if present and reads current `IndexStats` via the
same `_read_stats()` path that `index --status` uses; it returns `None` when no index db
exists (`01` §3.2). `is_available()` only triggers a `local_files_only=True` model load — no
retrieval (`semantic.py:165` contract).

### 3.1 `index_available`

```python
index_available = index_status() is not None
```

`index_status()` returns `None` exactly when no index db exists yet (`01` §3.2). A missing
index is **not an error** (§5) — it is reported as `index_available=False`, which tells the
harness recall would have to cold-build before serving.

### 3.2 `fresh` (OQ-T2)

`fresh` is derived from the returned `IndexStats` (`00` §5; `IndexStats` is read, never
constructed, by this server — `tools/memory.py:443`). The relevant fields, as read by the
non-refreshing `_read_stats()` path (`tools/memory.py:2479`):

| Field | Value on the `index_status()` read path | Meaning for `fresh` |
|-------|------------------------------------------|---------------------|
| `built_at` | `meta.built_at` epoch seconds; `0.0` if the index was never built | `0.0` ⇒ never built ⇒ not fresh |
| `indexed` | `COUNT(notes_fts)` in the current store | present-state count |
| `refreshed` / `deleted` | always `0` on the read-only `_read_stats` path (this run indexed/removed nothing — `tools/memory.py:2482`) | NOT usable as a freshness signal here (see note) |

**Chosen rule (resolving OQ-T2 toward the `00` §5 boolean):**

```python
def _derive_fresh(stats: "IndexStats | None") -> bool:
    """Derive the `fresh` boolean from IndexStats WITHOUT refreshing (tech-spec §3.10, OQ-T2).

    `fresh` means: an index actually exists AND has been built (reconciled with the vault).
    Concretely fresh == (stats is not None and stats.built_at > 0.0). A never-built index
    (built_at == 0.0) or an absent index (stats is None) is reported as fresh=False.

    NOTE on `refreshed`/`deleted`: on the read-only index_status() path these are always 0
    (the status read indexes nothing — memory.py:2482), so "deleted/refreshed == 0" CANNOT be
    used to mean "reconciled" here — it would be 0 even for a stale index. Freshness is
    therefore anchored on `built_at` (was the index ever reconciled with the vault), not on
    this-run counters. (REQ-STAT-02 floor holds regardless — no contents are read.)
    """
    return stats is not None and stats.built_at > 0.0
```

> **Why `built_at`, not `deleted`/`refreshed`.** The dispatch note suggests
> `deleted/refreshed == 0` as a candidate "reconciled" signal. That signal is only meaningful
> on a path that *just ran a refresh* — and `vault_status` deliberately does **not** refresh
> (§1, tech-spec §3.10). `_read_stats()` returns `refreshed=0, deleted=0`
> unconditionally on the read-only path (`tools/memory.py:2496`), so it cannot distinguish a
> fresh index from a stale one. The non-side-effecting signal that *does* survive a read-only
> open is `built_at`: it is `0.0` only when the index was never built, and `> 0.0` once it has
> been reconciled with the vault. `fresh` is therefore "the index exists and has been built."
>
> **OQ-T2 remains open** on whether to additionally surface the `built_at` timestamp itself
> (PRD OQ-B): the implementation MAY widen `StatusEnvelope.fresh` to a last-build timestamp
> later. Either representation derives from the same `built_at` field and **upholds the
> REQ-STAT-02 floor** (a timestamp is operational metadata, not note content). The pinned
> descriptor is unaffected — the `vault_status` *output* envelope is not hashed (`00` §5).

### 3.3 `degraded`

```python
degraded = not semantic.is_available()
```

`degraded` is the boundary's view of whether semantic recall is currently usable: `False`
means semantic is available (recall fuses lexical + semantic); `True` means the host has
degraded to **lexical-only** (REQ-STAT-01). It is derived from a pure availability probe
(`semantic.is_available()`, `semantic.py:165`) that runs **no query** and **never raises**.
This mirrors the same gate the recall layer uses for `semantic_used`, so a harness sees a
consistent degraded picture across `vault_status` and the `vault_recall` envelope's
`degraded` flag (`00` §5, `02-recall-tool.md` §5).

## 4. Side-effect-free guarantee

This is the load-bearing contrast with the recall path (tech-spec §3.10):

| Path | Index entry point | Side effects |
|------|-------------------|--------------|
| `vault_recall` (`02`) | `memory.recall_with_meta()` → `_open_index_or_rebuild()` + `_refresh_index()` | **builds/refreshes** the index on demand (REQ-DEGRADE-02) and runs the query |
| `vault_status` (this doc) | `memory.index_status()` → read-only `_read_stats()` only | **none** — no build, no refresh, no write, no query |

`vault_status` MUST NOT call `recall_with_meta()` and MUST NOT call
`_open_index_or_rebuild()` (`tools/memory.py:2456`, which *rebuilds when the db is missing*).
It is **report-only**: it reflects current state and leaves any (re)build to the recall
auto-build (`02` §5) or the explicit CLI `index` command (`01` §3.2). This is directly
testable and is asserted by the core test lane (`05-testing-strategy.md`): a `vault_status`
call must invoke `index_status()` and must NOT invoke `recall_with_meta()` or trigger an
index build/refresh.

## 5. Error handling

- **No index present is NOT an error.** `index_status()` returns `None`; the handler reports
  `index_available=False` (and `fresh=False`) and returns a normal `StatusEnvelope`. There is
  no exception and no structured error for this case — absence of an index is a reportable
  state, not a failure (§3.1).
- **`semantic.is_available()` never raises** (`semantic.py:165` contract); a probe failure is
  already returned as `False`, surfacing as `degraded=True`. No mapping is needed.
- **Any unexpected failure** (e.g. an index db that exists but cannot be opened read-only) is
  caught by the **shared handler-isolation wrapper** (`04-security-boundary.md` §5), which
  converts it to a structured MCP error result with a stable `code` and a leak-free `message`
  — it **never crashes the process** (REQ-MCP-03). `vault_status` does **not** define or
  duplicate that wrapper; it relies on the same one `vault_recall` uses (registered in
  `serve()`, `01` §5). The status handler therefore carries no `try/except` of its own.

`vault_status` raises none of the recall-specific errors: `ToolInputError` (no inputs to
validate), `ScopeRejectedError` (no scope argument), and `ToolUnavailableError` (no recall /
index build attempted) are all out of scope for this handler (`00` §7).

## 6. REQ-STAT-02 negative guarantee (fields the response MUST NOT contain)

The `StatusEnvelope` (`00` §5) carries **exactly three** keys — `index_available`, `fresh`,
`degraded` — all booleans (or, under OQ-T2, `fresh` as a timestamp). It MUST NOT contain, and
the handler MUST NOT populate, any of the following (REQ-STAT-02):

- `results` or any list of hits
- `path` (or any repo-relative note path / citation target)
- `title`, `snippet`, `type`, `status`, `created`, `score`, `markers`, `origin` — i.e. **any**
  `RecallResult` field (`00` §2)
- note bodies, frontmatter, or any other recalled/vault-derived content
- query text, query hashes, or anything echoing an input (there is no input)
- raw `IndexStats` internals beyond the single derived boolean — the handler reads
  `IndexStats` to compute `fresh`/`index_available` but does **not** serialize its fields
  (e.g. `skipped_secret`, `scope`, `indexed`) into the response

The status handler constructs the envelope **only** from `index_status()` and
`semantic.is_available()` (§3) — never from a recall — which is what structurally guarantees
no note-derived field can appear.

## Dependencies

Must be implemented first (by filename):

- `00-core-definitions.md` — `StatusEnvelope` (§5), the error model (§7), the
  `VaultServerError` base used by the shared wrapper, and the consumed `IndexStats` shape
  (§2). This doc does NOT redefine any of these.
- `01-architecture-layout.md` — the **read-only `memory.index_status()` seam** (§3.2) that
  this tool depends on, and the `serve()` registration that applies the shared wrapper (§5).
- `04-security-boundary.md` — the **shared handler-isolation wrapper** (§5) that converts any
  status-handler exception into a structured MCP error (REQ-MCP-03). Referenced, not redefined.

Upstream symbols (semantic-recall, **complete** — except the NEW `index_status` seam added by
`01`):

- `memory.index_status() -> IndexStats | None` — NEW read-only helper, `01` §3.2 (reuses
  `_read_stats`, `tools/memory.py:2479`).
- `memory.IndexStats` — frozen dataclass, `tools/memory.py:443` (read, never constructed).
- `semantic.is_available() -> bool` — `tools/semantic.py:165` (probe, no query, never raises).

## Verification

- [ ] `handle_status()` returns a `StatusEnvelope` with **exactly** the three keys
      `index_available`, `fresh`, `degraded` and no note-derived field (REQ-STAT-02, §6).
- [ ] Calling `handle_status()` triggers **no** index build or refresh: it invokes
      `memory.index_status()` and does **not** invoke `memory.recall_with_meta()` or
      `_open_index_or_rebuild()` (tech-spec §3.10; asserted by `05-testing-strategy.md`).
- [ ] `index_available` is `False` when no index exists (`index_status()` returns `None`) and
      `True` when an index db is present — and the "no index" case is **not** an error (§5).
- [ ] `fresh` is `False` for an absent or never-built index (`built_at == 0.0`) and `True` for
      a built index (`built_at > 0.0`), without reading any note content (§3.2).
- [ ] `degraded` mirrors `semantic.is_available()` — `True` exactly when the probe returns
      `False` (lexical-only), `False` when semantic is available (§3.3).
- [ ] An unexpected failure inside the handler yields a structured MCP error via the shared
      wrapper (`04` §5) and does **not** crash the process (REQ-MCP-03).
