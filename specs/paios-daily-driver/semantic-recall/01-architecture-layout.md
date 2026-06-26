# 01 — Architecture & Layout (semantic-recall)

> Feature: `semantic-recall` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> How semantic-recall is structured in the project: the file layout, the new third-party
> dependency and its offline-install path, the `.cache/fts5/` cohabitation, the module
> export/import seam, and the build/verify story. Binds to types/constants in
> `00-core-definitions.md`. All domain docs (`02`–`06`) assume this layout.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| C-LOCAL / REQ-SEC-01 | Local-only embeddings, offline-installable dep | 4 (deps), 5 (offline install) |
| REQ-MAINT-01 / C-7 | Pinned, documented, swappable model/store | 4 (pin manifest), 3 (cache layout) |
| REQ-IDX-02 / REQ-SEC-03 | Derived cache outside `knowledge/`, gitignored | 3 (`.cache/fts5/`) |
| REQ-DEGRADE-01 | Import seam IS the degradation boundary | 2 (module seam), 6 (exports) |
| REQ-IDX-05 | One-command build (extend `index`) | 6 (CLI surface) |
| REQ-RECALL-05 | CLI surface unchanged (parity) | 6 (CLI surface) |
| SC-6 | Rebuildable: delete `.cache/`, rebuild, lose nothing | 3 (cache layout) |

## 1. Design constraints on the layout

Two hard constraints from the PRD/tech-spec shape every structural decision:

1. **`memory.py` stays stdlib-pure** (C-FTS5-BUILD, the `ImportHygieneTest` floor). No
   third-party import may appear in it. → All `fastembed`/`numpy` code lives in a **separate
   module**, imported optionally.
2. **A missing embedding dep must degrade, not break** (REQ-DEGRADE-01). → The new module is
   imported through a `try/except` seam (`00` §1.1); its absence leaves `semantic = None` and
   recall falls back to lexical-only.

These force the **two-module split**: `memory.py` (lexical, stdlib, always works) +
`semantic.py` (embedding, third-party, optional). The import boundary between them is the
degradation boundary — no degradation logic is scattered elsewhere (tech-spec §3.5).

## 2. File layout

Single-project Python, flat `tools/` directory, **no packages** (the established single-file
convention from `specs/bootstrap/02-memory-cli.md` §0.2, preserved). Three **new** files
(`semantic.py`, `test_semantic.py`, `requirements-semantic.txt`), additive edits to **four**
existing files (`memory.py`, `test_recall.py`, `recall_eval.json`, and `forge.config.json` — the
`typeCheckCommand`, §7). Nothing under `knowledge/` changes (read path only,
PRD §6).

```
paios/
├── tools/
│   ├── memory.py              # EDIT (additive): see §2.1 edit map below
│   ├── semantic.py            # NEW: ALL fastembed + numpy code; the ONLY third-party module
│   ├── test_memory.py         # UNCHANGED
│   ├── test_recall.py         # EDIT: ImportHygieneTest gains semantic.py w/ its own allowed set
│   ├── test_semantic.py       # NEW: embedding-path, fusion, degradation, no-egress, secret tests
│   ├── recall_eval.json       # EDIT: add the `semantic` criterion block (keys == EVAL_CRITERIA)
│   └── requirements-semantic.txt  # NEW: pinned, offline-installable fastembed deps (§4)
├── .cache/                    # gitignored (already): derived caches only — NEVER committed
│   └── fts5/
│       ├── index.db           # EXISTING DB; gains the `embeddings` table (00 §4)
│       ├── audit.log          # EXISTING audit log; gains semantic-recall + embed-rebuild ops
│       └── models/            # NEW: the pre-fetched ONNX model cache (fastembed cache_dir)
│           └── ... (BAAI/bge-small-en-v1.5 ONNX + tokenizer files)
└── knowledge/                 # UNCHANGED — source of truth, never written by this feature
```

> There is **no `pyproject.toml`/`setup.py`** in this repo today (verified): the project is run
> as loose scripts under `tools/`. semantic-recall does **not** introduce packaging — it adds a
> plain pinned `requirements-semantic.txt` (§4) rather than an `optional-dependencies` table,
> matching the repo's existing minimal posture. If packaging is later added, `fastembed` belongs
> in an **optional** extra (e.g. `[project.optional-dependencies] semantic = [...]`) so the
> stdlib-only core install path is preserved.

### 2.1 `memory.py` edit map (all additive — `00` §1.1, §4, §6)

| Edit | What | Trace |
|------|------|-------|
| Guarded import | `try: import semantic / except Exception: semantic = None` | REQ-DEGRADE-01, `00` §1.1 |
| Cache path | Add **NEW** helper `_models_dir()` → `_cache_dir()/"models"` (does **not** exist today; sibling of the shipped `_index_path`/`_audit_path`) | REQ-SEC-03, §3 |
| Schema | Add `embeddings` table DDL to the index-create path; **bump `SCHEMA_VERSION` 1→2** | REQ-IDX-02, `00` §4 |
| Constants | Add `EVAL_SCHEMA_VERSION=1`, `RRF_K=60`; amend `EVAL_CRITERIA` (+`semantic`) | `00` §6, spec `05` |
| Refresh | Hook incremental embedding refresh into `_refresh_index` (same staleness loop) | REQ-IDX-03, spec `03` |
| Recall | Factor `cmd_recall`'s pipeline into importable `recall()`; add RRF fusion + `origin` | REQ-RECALL-02, spec `04` |
| Footer/audit | Thread recall-time `semantic_used`; extend `_audit` op coverage | REQ-OBS-01, spec `04` §5 |
| Eval | Decouple `_validate_eval_dataset` to `EVAL_SCHEMA_VERSION`; update "exactly seven"→eight wording | REQ-EVAL, spec `05` §3 |
| Docs | Document the 9-key `RecallResult` (`00` §2) at the `--json`/`recall()` site | REQ-RECALL-04 |

## 3. `.cache/fts5/` cohabitation (REQ-IDX-02, REQ-SEC-03, SC-6)

The model cache and the vector store both live under the **existing** gitignored
`.cache/fts5/` directory (`fts5-recall` `00` §5: `_cache_dir()` == `<repo>/.cache/fts5/`,
honoring the `PAIOS_REPO_ROOT` test override). No new top-level cache dir, **no new
`.gitignore` entry** — `/.cache/` is already ignored (verified):

| Path | Owner | Content |
|------|-------|---------|
| `.cache/fts5/index.db` | `memory.py` | FTS5 `notes_fts` + `manifest` + **new `embeddings`** table |
| `.cache/fts5/models/` | `semantic.py` | fastembed `cache_dir` — the pre-fetched ONNX model + tokenizer |
| `.cache/fts5/audit.log` | `memory.py` | existing audit log, now also recording semantic ops |

The models directory path is resolved from `_cache_dir()` so it follows the same test
isolation. This is a **NEW** `memory.py` helper (it does not exist today — it is a sibling of the
shipped `_index_path()`/`_audit_path()`; see the §2.1 edit-map row), added by this feature:

```python
def _models_dir() -> "Path":
    """Return <repo>/.cache/fts5/models/, creating it on demand. fastembed's cache_dir.

    Co-located with the index DB under the gitignored cache (REQ-SEC-03); honors
    PAIOS_REPO_ROOT via the reused _cache_dir() (fts5-recall 00 §5).
    """
    d = _cache_dir() / "models"
    d.mkdir(parents=True, exist_ok=True)
    return d
```

**Rebuildability (SC-6):** deleting `.cache/` loses nothing — re-running `index` re-embeds
from the source files and re-fetches the model from the offline cache (or the documented
pre-fetch step). The vault is authoritative; the cache is pure derived state (REQ-IDX-02).

## 4. Dependencies

**Runtime (NEW, third-party — isolated in `semantic.py`, pinned, REQ-MAINT-01/C-7):**

`fastembed` provides the ONNX-Runtime embedding backend — **no PyTorch** (rejected as
multi-GB overkill at REQ-SCALE-01, tech-spec §3.1). It transitively pulls `onnxruntime`,
`numpy`, and `tokenizers`. All are pinned in `tools/requirements-semantic.txt` for an
offline, reproducible install:

```
# tools/requirements-semantic.txt
# Local-only embedding runtime for semantic-recall (C-LOCAL, REQ-SEC-01).
# Pinned (REQ-MAINT-01, C-7 — mid-2026 snapshot). Offline-installable; never auto-installed
# by memory.py. The exact versions are confirmed and frozen at implementation time against
# the current official fastembed release (C-7: cite current docs, not these example pins).
fastembed==<PINNED>          # ONNX-backed embeddings; pulls onnxruntime, numpy, tokenizers
numpy==<PINNED>              # brute-force cosine matrix math (also pulled by fastembed)
# onnxruntime / tokenizers are transitive — pin them in the frozen lock at impl time.
```

> **WARNING — pin at implementation time, not now.** The exact `fastembed`/`onnxruntime`
> version numbers are a volatile C-7 detail and MUST be frozen against the current official
> release when the offline install is first run (`pip freeze` the working set). Do not invent
> version strings into the shipped file — verify them on the operator's Linux host.

**Runtime (UNCHANGED):** `memory.py` and the lexical path stay **stdlib-only**, Python
3.10–3.12. `sqlite3` (with FTS5) is the only "engine" dep and is stdlib.

**Model artifact (NEW, derived/rebuildable):** `BAAI/bge-small-en-v1.5` — 384-dim, ~67 MB
ONNX — pre-fetched once into `.cache/fts5/models/`, then loaded `local_files_only=True`
(REQ-SEC-01). Treated as a **derived/rebuildable** concern (re-fetchable), never committed
(REQ-SEC-03).

## 5. Offline install & model pre-fetch (C-LOCAL, REQ-SEC-01)

A one-time, **documented** setup (the stdlib-only constraint is explicitly relaxed for this
feature, C-LOCAL). Two steps, both producing only gitignored derived state:

```bash
# 1. Install the pinned embedding runtime (offline-installable; isolated to semantic.py's deps).
python3 -m pip install -r tools/requirements-semantic.txt

# 2. Pre-fetch the pinned model ONCE into the gitignored cache, so query/index time can run
#    with local_files_only=True and make NO network call (REQ-SEC-01, SC-4). The exact
#    pre-fetch incantation is the current fastembed API at impl time (C-7); conceptually:
python3 - <<'PY'
from fastembed import TextEmbedding
# cache_dir == <repo>/.cache/fts5/models/ ; this is the ONLY step permitted network access.
TextEmbedding(model_name="BAAI/bge-small-en-v1.5", cache_dir=".cache/fts5/models")
PY
```

After step 2, **all** index- and query-time embedding runs with `local_files_only=True` —
verified by the no-egress socket monkeypatch test (spec `06` §2). This step is the **only**
point in the feature's lifecycle that touches the network, and it is an explicit, documented,
operator-run install action — not part of `recall`/`index` (which stay offline).

> This narrows the epic charter (which had allowed a hosted embedding path for OPEN-tier data):
> v1 is **local-only**, hosted deferred (PRD C-LOCAL, §6). The README/QUICKSTART setup docs are
> updated to include these two steps (forge-6-docs scope).

## 6. Module exports & public surface

### 6.1 CLI surface (unchanged shape — REQ-RECALL-05 parity, REQ-IDX-05)

No new subcommands, no new flags. Semantic recall is **on by default** (REQ-RECALL-02):

```
memory.py recall <query> [--tag T --type T --status S --json --include-sources --include-aged]
        # now returns a FUSED (semantic+lexical) ranked list; degrades to lexical-only silently
        # + a stderr notice when semantic is unavailable. All filters/output modes at parity.

memory.py index  [--rebuild --status --include-sources]
        # now ALSO builds/refreshes the embeddings table alongside notes_fts (one command).

memory.py eval   [--json]      # the gate now scores EIGHT criteria (adds `semantic`).
memory.py verify [...]         # UNCHANGED.
```

### 6.2 Importable Python surface (the charter contract)

```python
# tools/memory.py — NEW importable entry point for mcp-vault-server (charter `recall`):
def recall(
    query: str | None,
    *,
    tag: str | None = None,
    type: str | None = None,
    status: str | None = None,
    scope: tuple[str, ...] = INDEX_SCOPE_DEFAULT,
    include_aged: bool = False,
) -> list[RecallResult]:
    """The factored recall pipeline cmd_recall calls (spec 04 §2). Returns the public
    RecallResult contract (00 §2). This is the charter `recall` function downstream consumes.

    Scope is passed RESOLVED (no `include_sources` flag here): `cmd_recall` maps the CLI
    `--include-sources` flag to `scope=INDEX_SCOPE_SOURCES` (else `INDEX_SCOPE_DEFAULT`)
    BEFORE calling `recall()`, so the importable contract stays scope-explicit for
    `mcp-vault-server` (spec 04 §2.3). `include_sources` is therefore a CLI-only concern."""

# tools/semantic.py — consumed by memory.py ONLY (00 §5):
#   is_available, embed_texts, embed_query, cosine_topk, matrix_from_blobs,
#   vector_to_blob, blob_to_vector, MODEL_ID, EMBED_DIM, EMBED_DTYPE
```

`RankedHit`/`Hit`/`SemanticHit`/`FusionResult` stay **internal** (`00` §2/§3). The only stable
external surfaces are: the CLI, the `--json` `RecallResult` projection, and the importable
`recall()`/`RecallResult` (SC-7).

### 6.3 Import-hygiene amendment (`ImportHygieneTest`, REQ-SEC-01)

The shipped test (`test_recall.py`) AST-walks `("memory.py", "test_recall.py")` against a
single `allowed = stdlib | {memory, test_memory}` set. The amendment makes the allowed set
**per-file** and **adds `semantic.py` to the scanned set** with its own roots (spec `06` §3):

```python
PER_FILE_ALLOWED = {
    "memory.py":      set(sys.stdlib_module_names) | {"memory", "test_memory"},
    "test_recall.py": set(sys.stdlib_module_names) | {"memory", "test_memory", "semantic"},
    "semantic.py":    set(sys.stdlib_module_names) | {"fastembed", "numpy", "memory"},
}
```

This **positively constrains** `semantic.py` to the two pinned deps (a stray `import requests`
fails the suite) while keeping `memory.py` strictly stdlib-only — extending the no-egress floor
to the new module and documenting the pins in the test itself (additive, not a subtractive
exemption — tech-spec §3.5).

## 7. Build, verify & deployment

No build step (interpreted Python). Verification commands (from `forge.config.json`):

```bash
# Type/syntax check (the configured typeCheckCommand):
python3 -m py_compile tools/memory.py tools/test_memory.py tools/test_recall.py
python3 -m py_compile tools/semantic.py tools/test_semantic.py        # NEW files added

# Full suite (the configured testCommand) — must pass with AND without the embedding dep:
python3 -m unittest discover -s tools -p 'test_*.py'
```

> **Extend `forge.config.json` `typeCheckCommand`.** The shipped `typeCheckCommand` is a fixed
> string listing only `tools/memory.py tools/test_memory.py tools/test_recall.py` — it will **not**
> pick up the new modules, so the configured verify command would silently never type-check
> `semantic.py`/`test_semantic.py`. **Append `tools/semantic.py tools/test_semantic.py`** to the
> `typeCheckCommand` in `forge.config.json` (this is the fourth edited file, §2). The `testCommand`
> uses `discover`, so it auto-picks up `test_semantic.py` — that lane needs no change.

**Degradation must be CI-safe:** the suite MUST pass on a host **without** `fastembed`
installed (the `semantic = None` path) — the no-dep CI lane exercises lexical-only behavior;
a separate lane with the pinned deps + pre-fetched model exercises the embedding path
(spec `06` §1). Neither lane makes a network call (REQ-SEC-01, enforced by the socket
monkeypatch).

## 8. Dependencies (spec-doc ordering)

- **Implemented first:** `00-core-definitions.md` (types, constants, schema, the import seam).
- **This doc enables:** `02` (semantic.py module shape), `03` (embeddings table location +
  refresh hook), `04` (recall()/fusion exports), `05` (eval edits), `06` (test layout + hygiene).

## 9. Verification

- [ ] `tools/semantic.py` and `tools/requirements-semantic.txt` exist; no `pyproject.toml`/`setup.py` was introduced.
- [ ] `.gitignore` is unchanged and `/.cache/` already covers `index.db`, `models/`, `audit.log` (nothing under `.cache/` is committed).
- [ ] `memory.py` contains no third-party import (`ImportHygieneTest` green); `semantic.py` imports only `fastembed`/`numpy`/`memory`/stdlib.
- [ ] `_models_dir()` resolves under `PAIOS_REPO_ROOT` when set; fastembed `cache_dir` points there.
- [ ] The CLI surface (subcommands + flags) is byte-for-byte the fts5-recall surface — no new flag; semantic on by default.
- [ ] The full suite passes both WITH and WITHOUT `fastembed` installed; neither lane opens a socket.
- [ ] After deleting `.cache/`, `memory.py index` rebuilds `index.db` (incl. `embeddings`) and recall returns identical results (SC-6).
