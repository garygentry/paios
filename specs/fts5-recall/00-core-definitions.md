# 00 — Core Definitions (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> The shared type system, constants, SQL schema, error model, and exit-code contract for
> fts5-recall. Every other spec document in this suite (`02`–`06`) binds to the definitions
> here and does **not** redefine them. All code is **Python 3 stdlib-only** (C-1/SC-8) and
> lives in the single file `tools/memory.py` (no internal package — the single-file
> convention of `specs/bootstrap/02-memory-cli.md` §0.2 is preserved). Where this doc shows a
> type, it is the definition to inline into `memory.py`.
>
> This feature **extends** the existing `memory.py` type layer (`specs/bootstrap/00-core-definitions.md`
> §6: `NoteType`, `SensitivityTier`, `ParsedNote`, `Violation`, `VerifyResult`, `STATUS_TAGS`,
> `FOLDER_STATUS`, `EXEMPT_FOLDERS`, `RECALL_FOLDERS`). Those are reused as-is; this document
> adds only what fts5-recall introduces.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-IDX-01 | Searchable index over note content + metadata | 4 (schema), 3 (`IndexRow`) |
| REQ-IDX-02 | Index is a derived, disposable artifact | 4 (schema/`meta`), 5 (paths) |
| REQ-IDX-05 / REQ-SEC-02 | Secret-tier never indexed/recalled | 2.1 (`sensitivity`), 4 (`excluded`) |
| REQ-RECALL-01/02 | Ranked, cited hits (path+title+snippet) | 3 (`Hit`/`RankedHit`) |
| REQ-RECALL-03 | `--tag/--type/--status` filter parity | 3 (`RecallQuery`), 6 (tag delimiter) |
| REQ-RECALL-04 | Human + opt-in `--json` output | 3 (`RankedHit` fields) |
| REQ-QUAL-01 | Freshness: status weighting + stale marker | 6 (`STATUS_WEIGHTS`, markers) |
| REQ-QUAL-02 | Conflict flagging | 2.2 (`conflicts-with`), 3 (markers) |
| REQ-QUAL-03 | Retention/decay of aged seed notes | 6 (`SEED_DECAY_DAYS`, `MARKER_AGED`) |
| REQ-OBS-01 | Local hashed-query audit log, bounded | 3 (`AuditRecord`), 6 (audit constants) |
| REQ-OBS-02 | Freshness + indexed/skipped transparency | 3 (`IndexStats`) |
| REQ-MAINT-01 | Stable vs. volatile markers | 6 (volatility notes) |
| C-1 / SC-8 | stdlib-only | 1 (imports) |

## 1. Imports (stdlib only — C-1)

All new code uses only the Python standard library. Adds to the existing `memory.py` imports:

```python
import hashlib          # SHA-256 for content-hash freshness (3.3) and audit query hashing
import json             # --json recall output, eval dataset, audit JSONL
import sqlite3          # the FTS5 engine (volatile detail, REQ-MAINT-01)
import time             # built_at timestamps, audit ts
# (already imported by memory.py: argparse, datetime, os, re, sys, dataclasses, enum, pathlib)
```

> **FTS5 availability (volatile detail).** FTS5 ships compiled into CPython's bundled SQLite on
> the 3.10–3.12 CI matrix. The tool probes for it once per process (`_assert_fts5()`, spec `02`
> §2) and fails fast with `IndexUnavailableError` rather than degrading silently.

## 2. New Frontmatter Fields (additive, optional — C-3)

Both fields are **additive and optional**. `parse_note()` already preserves arbitrary scalar
frontmatter keys as strings (`memory.py` `_parse_frontmatter_lines`), and `verify_note()` only
checks the required core, so notes carrying these fields still pass `verify` and the CI SC-3 gate
(no schema change to the required core; C-3 honored).

### 2.1 `sensitivity:` (REQ-IDX-05, REQ-SEC-02, OQ-2)

A scalar whose values are the existing `SensitivityTier` enum (`memory.py` §6: `open` |
`sensitive` | `secret`). A note with `sensitivity: secret` is the **negative-memory floor**: never
inserted into the FTS table and filtered at query time (two-layer, spec `02` §4 + `03` §6).

```yaml
sensitivity: secret      # -> SensitivityTier.SECRET; note excluded from index + recall
```

Accessor added to `ParsedNote` (or computed in the indexer; the indexer form is canonical):

```python
def _note_sensitivity(note: ParsedNote) -> str | None:
    """Return the note's `sensitivity` value as a lowercased string, or None if absent.

    Unknown/empty values are treated as None (== `open`, the default tier). Only the exact
    string ``"secret"`` triggers negative-memory exclusion (REQ-IDX-05) — be conservative:
    an unrecognized value does NOT exclude, it is logged and treated as `open`.
    """
    raw = note.frontmatter.get("sensitivity")
    return raw.strip().lower() if isinstance(raw, str) and raw.strip() else None
```

### 2.2 `conflicts-with:` (REQ-QUAL-02, OQ-3)

An optional wikilink string declaring a known contradiction with another note. It is the
**deterministic floor** for conflict flagging (spec `04` §2). Parsed as a raw string; the target
is resolved to a repo-relative path by stripping the `[[ ]]` and matching against indexed note
titles/slugs (spec `04` §2.1).

```yaml
conflicts-with: "[[routing-policy-b]]"     # -> flags both notes when co-returned
```

```python
def _note_conflicts_with(note: ParsedNote) -> str | None:
    """Return the inner target of a `conflicts-with: "[[target]]"` wikilink, or None.

    Strips the surrounding ``[[`` / ``]]``. Returns the raw target text (e.g. ``routing-policy-b``);
    resolution to a manifest path is done by the conflict detector (spec 04 §2.1).
    """
    raw = note.frontmatter.get("conflicts-with")
    if not isinstance(raw, str) or not raw.strip():
        return None
    inner = raw.strip()
    if inner.startswith("[[") and inner.endswith("]]"):
        inner = inner[2:-2].strip()
    return inner or None
```

## 3. Core Data Types

> **Public surface.** The only consumer-facing contract is the CLI subcommands (per
> `01-architecture-layout.md` §2) plus the two `--json` shapes — the `RankedHit` projection
> (`{path, title, snippet, type, status, created, score, markers}`) and the `eval --json`
> summary object. Every `_`-prefixed helper and every dataclass defined in this document is
> internal/single-file and may change.

All are `@dataclass(frozen=True)` (the `memory.py` convention). Field docs are normative.

```python
@dataclass(frozen=True)
class IndexRow:
    """One note's indexed metadata — the `manifest` table row (§4) in memory form.

    Built by the indexer (spec 02 §3) from a ParsedNote. `tags` is the delimiter-bounded
    form (§6, `|t1|t2|`) used for exact `--tag` membership. `excluded` is True for secret-tier
    notes (tracked for staleness but never placed in `notes_fts`).
    """
    path: str               # repo-relative, e.g. "knowledge/notes/routing-policy.md"
    sha256: str             # content hash of the file bytes (freshness, REQ-IDX-03)
    mtime: float            # st_mtime (stat fast-path, spec 02 §3.2)
    size: int               # st_size (stat fast-path)
    folder: str             # top-level lifecycle folder: inbox|notes|archive|sources|maps
    note_type: str | None   # frontmatter `type`
    status: str | None      # first `status/*` tag (via _first_status)
    tags: str               # delimiter-bounded: "|tag-a|tag-b|" (§6); "" if no tags
    theme: str              # delimiter-bounded theme/* tags only: "|theme/x|"
    created: str | None     # frontmatter `created` (YYYY-MM-DD)
    title: str | None       # H1 (via extract_h1)
    sensitivity: str | None # §2.1
    conflicts_with: str | None  # §2.2 (resolved target text)
    excluded: bool          # True == secret; tracked but not in notes_fts (REQ-IDX-05)


@dataclass(frozen=True)
class Hit:
    """A raw FTS candidate row joined to its manifest metadata (spec 03 §3), pre-ranking.

    `bm25` is SQLite's raw relevance (lower == more relevant); the ranker (spec 03 §5)
    converts and weights it. `snippet` is the rendered matched excerpt (spec 03 §7), or the
    leading body text when the match is in title/tags only.
    """
    path: str               # repo-relative, == manifest.path
    title: str | None       # H1 via extract_h1, None if no H1
    snippet: str            # FTS5 snippet() excerpt
    note_type: str | None   # frontmatter `type`
    status: str | None      # first status/* tag, None if none
    created: str | None     # frontmatter `created` (YYYY-MM-DD), None if absent
    tags: str               # delimiter-bounded form (for conflict theme checks, spec 04)
    theme: str              # delimiter-bounded theme/* tags
    conflicts_with: str | None  # resolved conflicts-with target (00 §2.2), None if absent
    bm25: float             # raw bm25() score, lower == more relevant


@dataclass(frozen=True)
class RankedHit:
    """A scored, marker-annotated result ready to render (spec 03 §5/§8).

    `markers` holds zero or more of the MARKER_* constants (§6): "stale", "aged",
    "conflict", "possible-conflict". `score` is the final descending-sort key.
    """
    hit: Hit                # the underlying Hit
    score: float
    markers: tuple[str, ...]

    # --json projection (REQ-RECALL-04) — exact key set the machine contract exposes:
    #   {path, title, snippet, type, status, created, score, markers}


@dataclass(frozen=True)
class RecallQuery:
    """Parsed recall request (spec 03 §2). Mirrors today's cmd_recall args plus new flags.

    `query` None/empty == list-all (filter-only) mode (REQ-RECALL-05). `status` is already
    normalized to the `status/<name>` form via the reused _normalize_status.
    """
    query: str | None
    tag: str | None             # exact --tag membership filter, None if unset
    note_type: str | None       # --type filter (frontmatter `type`), None if unset
    status: str | None          # normalized
    as_json: bool               # --json flag: emit the RankedHit projection (REQ-RECALL-04)
    include_sources: bool       # --include-sources flag: widen scope to sources/maps
    include_aged: bool          # --include-aged flag: surface aged seed notes


@dataclass(frozen=True)
class IndexStats:
    """Transparency counters for the OBS-02 footer + audit (spec 02 §3, 03 §8).

    Emitted to stderr after recall and by `index --status`.
    """
    indexed: int            # notes present in notes_fts after refresh
    refreshed: int          # notes re-indexed this run (changed/new)
    deleted: int            # notes removed this run
    skipped_exempt: int     # notes in sources/maps skipped (scope excluded)
    skipped_secret: int     # notes excluded by sensitivity: secret (REQ-IDX-05)
    built_at: float         # meta.built_at epoch seconds
    scope: tuple[str, ...]  # the indexed scope, e.g. ("inbox","notes","archive")


@dataclass(frozen=True)
class AuditRecord:
    """One local audit-log line (REQ-OBS-01, spec 02 §5). Serialized as a JSONL object.

    `q_sha256` is the SHA-256 of the normalized query (never the plaintext). `op` is one of
    "recall" | "index" | "eval". `q_sha256` is None for ops without a query (e.g. index).
    """
    ts: str                 # ISO-8601 UTC timestamp
    op: str                  # one of "recall" | "index" | "eval"
    q_sha256: str | None     # SHA-256 of normalized query; None for query-less ops (e.g. index)
    hits: int                # result/affected count
    scope: tuple[str, ...]   # active scope folder tuple


@dataclass(frozen=True)
class CriterionResult:
    """One recall-eval criterion's outcome (spec 05 §3). REQ-EVAL-02 pass/fail is structural.

    `passed` is True iff every `expected` case matched AND every `failure` case was avoided.
    """
    criterion: str          # one of the seven (§6 EVAL_CRITERIA)
    passed: bool
    detail: str             # human summary of which case(s) failed, if any
```

## 4. Index Schema (SQL DDL — volatile detail, REQ-MAINT-01)

The derived store (spec `02` §2). Authoritative DDL — engine specifics cite
https://sqlite.org/fts5.html (C-7).

```sql
-- meta: index-level bookkeeping. schema_version mismatch -> full rebuild (REQ-SCALE-01).
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
--   keys: 'schema_version', 'built_at', 'scope'

-- manifest: per-note staleness + filter metadata (NOT the searchable text).
CREATE TABLE IF NOT EXISTS manifest(
  path        TEXT PRIMARY KEY,    -- repo-relative
  sha256      TEXT NOT NULL,       -- content hash (REQ-IDX-03)
  mtime       REAL,
  size        INTEGER,
  folder      TEXT,
  type        TEXT,
  status      TEXT,                -- first status/* tag
  tags        TEXT,                -- delimiter-bounded "|t1|t2|" (§6) for exact --tag
  theme       TEXT,                -- delimiter-bounded theme/* tags
  created     TEXT,
  title       TEXT,
  sensitivity TEXT,
  conflicts_with TEXT,
  excluded    INTEGER NOT NULL DEFAULT 0   -- 1 = secret; tracked, NOT in notes_fts
);

-- notes_fts: the searchable content ONLY. Secret notes never get a row here.
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  path UNINDEXED,      -- join key back to manifest
  title,
  tags,                -- tokenized tag text for free-text MATCH only (NOT --tag filtering, §6)
  body,
  tokenize = 'porter unicode61'
);
```

`manifest` and `notes_fts` are linked on `path`; the recall query joins them (spec `03` §4). The
inner join naturally drops `excluded` notes (they have no `notes_fts` row); the query *also*
filters `excluded`/`sensitivity` as belt-and-braces (spec `03` §6).

## 5. Filesystem Paths (REQ-IDX-02, REQ-SEC-03)

Derived artifacts live **outside `knowledge/`**, under a gitignored cache dir. Resolved via the
reused `repo_root()` so the `AI_OS_REPO_ROOT` test override is honored.

```python
def _cache_dir() -> Path:
    """Return <repo>/.cache/fts5/, creating it on demand. Outside knowledge/ (REQ-SEC-03)."""
    d = repo_root() / ".cache" / "fts5"
    d.mkdir(parents=True, exist_ok=True)
    return d

def _index_path() -> Path:   # <repo>/.cache/fts5/index.db
    return _cache_dir() / "index.db"

def _audit_path() -> Path:   # <repo>/.cache/fts5/audit.log
    return _cache_dir() / "audit.log"
```

`.gitignore` gains `/.cache/` (spec `01` §5). The vault is **never written** — only `.cache/fts5/*`
is mutated (REQ-SEC-03).

## 6. Constants (volatility marked — REQ-MAINT-01)

```python
SCHEMA_VERSION = 1                 # bump -> full rebuild on mismatch (REQ-SCALE-01). VOLATILE.
TOKENIZER = "porter unicode61"     # VOLATILE (engine detail, C-7).

INDEX_SCOPE_DEFAULT: tuple[str, ...] = ("inbox", "notes", "archive")   # lifecycle (OQ-1)
INDEX_SCOPE_SOURCES: tuple[str, ...] = ("inbox", "notes", "archive", "sources", "maps")

TAG_DELIM = "|"                    # manifest.tags = "|t1|t2|"; exact membership via LIKE (REQ-RECALL-03)

# Freshness/retention ranking (REQ-QUAL-01/03). ALL VOLATILE — tune once seed corpus exists (Q-T1).
STATUS_WEIGHTS: dict[str, float] = {
    "status/stable": 1.0, "status/open": 1.0,
    "status/developing": 0.8,
    "status/seed": 0.6,
    "status/archived": 0.3,
}
DEFAULT_STATUS_WEIGHT = 0.6        # notes with an unknown/absent status
SEED_DECAY_DAYS = 30               # working-tier seed notes older than this are [aged] + hidden
SEED_AGE_PENALTY = 1000.0          # demotion magnitude applied to aged seeds so they sort below
                                   # every fresh hit (hidden by default; --include-aged shows them).
                                   # VOLATILE — large enough to dominate any bm25*weight term (spec 03 §5).

# Markers (REQ-QUAL-01/02/03).
MARKER_STALE = "stale"             # archived hit
MARKER_AGED = "aged"              # seed note past SEED_DECAY_DAYS
MARKER_CONFLICT = "conflict"               # explicit conflicts-with floor (spec 04 §2)
MARKER_POSSIBLE_CONFLICT = "possible-conflict"   # heuristic (spec 04 §3)

# Audit log bounds (REQ-OBS-01). VOLATILE.
AUDIT_MAX_BYTES = 1_000_000        # rotate when audit.log exceeds ~1 MB
AUDIT_KEEP_LINES = 5000            # keep most-recent N lines on rotation

# The seven recall-eval criteria (REQ-EVAL-01, memory pillar). STABLE (criteria), names fixed.
EVAL_CRITERIA: tuple[str, ...] = (
    "usefulness", "precision", "provenance", "freshness",
    "conflict", "retention", "negative-memory",
)
```

## 7. Error Model & Exit Codes

Follows the established taxonomy (`specs/bootstrap/00-core-definitions.md` §7): `0` success,
`1` domain error, `2` argparse usage. fts5-recall **extends** the exit-`1` sources (tech-spec §5):

| Exit | Meaning | Sources |
|------|---------|---------|
| 0 | success / recall ran / eval passed | `recall` (incl. no-match), `index`, `eval` (7/7) |
| 1 | domain error | `eval` gate fail (<7/7), `index`/recall I/O or FTS-unavailable error, eval dataset error (`EvalDatasetError`) |
| 2 | usage error | argparse (unchanged) |

New exception types (caught at the command boundary, mapped to exit 1 with a stderr message —
they never escape as tracebacks):

```python
class IndexError_(Exception):
    """Base for index-store failures (DB open/corruption/IO). Maps to exit 1.

    Named with a trailing underscore to avoid shadowing the builtin ``IndexError``.
    """

class IndexUnavailableError(IndexError_):
    """SQLite was built without FTS5 (probe failed, spec 02 §2). Actionable message; exit 1."""

class EvalDatasetError(Exception):
    """The recall-eval dataset is malformed or unsupported (spec 05). Maps to exit 1.

    Standalone — NOT an index-store failure (no index is involved). Raised for three modes:
    (1) a bad/unsupported ``schema_version``; (2) a ``criteria`` object that does not contain
    exactly the seven ``EVAL_CRITERIA`` keys; (3) an eval case with no assertion field.
    """
```

**Per-note resilience (unchanged pattern):** parse/read failures on an individual note during
indexing are skipped with a stderr warning and never abort the run (mirrors today's
`_iter_recall_notes`). A malformed FTS `MATCH` is sanitized (spec `03` §6) and, as a backstop,
caught and treated as no-results — recall never crashes (REQ-RECALL-05).

## 8. Dependencies

- **Implemented first:** none (this is the foundation doc).
- **Consumed by:** `01-architecture-layout.md` (paths/exports), `02`–`06` (all types/constants/DDL).
- **Binds to existing `memory.py`:** `repo_root`, `vault_root`, `parse_note`, `ParsedNote`,
  `extract_h1`, `_normalize_status`, `_first_status`, `_display_path`, `SensitivityTier`,
  `RECALL_FOLDERS`, `EXEMPT_FOLDERS` (`specs/bootstrap/00-core-definitions.md` §6).

## 9. Verification

- [ ] `sensitivity`/`conflicts-with` parse via existing `parse_note` with no parser change; a note carrying them still passes `memory.py verify`.
- [ ] `_note_sensitivity` returns `"secret"` only for an exact `secret` value; unknown values → None (treated as `open`).
- [ ] DDL creates `meta`, `manifest`, `notes_fts` on a fresh DB; `notes_fts` MATCH works (FTS5 present).
- [ ] `_cache_dir()` resolves under `AI_OS_REPO_ROOT` when set (temp-vault isolation).
- [ ] All constants importable; `STATUS_WEIGHTS` covers every status in `STATUS_TAGS`.
- [ ] Exit-code table matches §7; new exceptions map to exit 1, never traceback.
