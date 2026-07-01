#!/usr/bin/env python3
"""tools/memory.py — minimal capture/recall/verify glue for the paios vault.

Single-file, Python-3-stdlib-only proof that the knowledge/ memory conventions
(see knowledge/CONVENTIONS.md) work end-to-end. ``verify`` is the machine form of
the SC-3 agent-actionable predicate.

Invoke:
    python3 tools/memory.py capture --type capture --title "A thought" "body text"
    python3 tools/memory.py recall "thought"
    python3 tools/memory.py verify knowledge/inbox/a-thought.md
"""
from __future__ import annotations

import argparse
import datetime
import hashlib          # SHA-256 for content-hash freshness and audit query hashing (00 §1)
import json             # --json recall output, eval dataset, audit JSONL (00 §1)
import os
import re
import sqlite3          # the FTS5 engine (volatile detail, REQ-MAINT-01; 00 §1)
import sys
import time             # built_at timestamps, audit ts (00 §1)
from dataclasses import dataclass, field, replace
from enum import Enum
from pathlib import Path
from typing import Literal, TypedDict

# --- semantic-recall import seam (00 §1.1, 01 §2): the import boundary IS the
#     degradation boundary. `except Exception` (not just ImportError) so a
#     present-but-broken native dep (bad onnxruntime/fastembed wheel) also
#     degrades to lexical-only recall instead of aborting (REQ-DEGRADE-01, SC-3).
try:
    import semantic                 # flat single-dir import (tools/ is the run dir)
except Exception:                   # ImportError (lib absent) OR any load-time failure
    semantic = None                 # -> recall degrades to lexical-only (REQ-DEGRADE-01)

# --- Data types & constants: see 00 §6 (reproduced here, the
#     single file having no internal package). NoteType, SensitivityTier, STATUS_TAGS,
#     FOLDER_STATUS, EXEMPT_FOLDERS, RECALL_FOLDERS, ParsedNote, Violation, VerifyResult. ---


class NoteType(str, Enum):
    """The closed set of lifecycle note archetypes (00 §2.1).

    Inherits from ``str`` so values compare/serialize as plain strings and
    membership can be tested with ``value in NoteType._value2member_map_``.
    """

    SOURCE = "source"
    CONCEPT = "concept"
    QUESTION = "question"
    CAPTURE = "capture"


class SensitivityTier(str, Enum):
    """Documented (un-enforced) data-sensitivity tiers (00 §5, REQ-SEC-01).

    Defined for completeness/forward use; bootstrap does not read a
    ``sensitivity:`` field (none exists yet) so the glue does not act on it.
    """

    OPEN = "open"
    SENSITIVE = "sensitive"
    SECRET = "secret"


# Closed status-tag set (00 §2.2) and the folder->allowed-status invariant (00 §3).
# NOTE: STATUS_TAGS is a documented constant; tools/memory.py verify uses
# t.startswith("status/") prefix matching rather than STATUS_TAGS membership
# (open design — the prefix check is more permissive than the closed set).
STATUS_TAGS: frozenset[str] = frozenset(
    {"status/seed", "status/developing", "status/stable", "status/open", "status/archived"}
)

# NOTE: The dict constant FOLDER_STATUS and the ViolationCode string "FOLDER_STATUS"
# (00 §6.1) share a name but occupy different namespaces (one is the module-level dict;
# the other is a string literal on Violation.code). The name collision is cosmetic only.
FOLDER_STATUS: dict[str, frozenset[str]] = {
    "inbox": frozenset({"status/seed"}),
    "notes": frozenset({"status/developing", "status/stable", "status/open"}),
    "archive": frozenset({"status/archived"}),
}

# Folders that `verify` skips entirely (00 §1.1, tech-spec §4.3).
EXEMPT_FOLDERS: frozenset[str] = frozenset({"sources", "maps"})

# Folders `recall` walks (00 § recall, tech-spec §5.2).
RECALL_FOLDERS: tuple[str, ...] = ("inbox", "notes", "archive", "sources", "maps")


# === fts5-recall: constants (00 §6 — volatility marked) =========

SCHEMA_VERSION = 2                 # WAS 1; bumped for the embeddings table (00 §4). DB-only.
EVAL_SCHEMA_VERSION = 1            # recall_eval.json dataset-shape version, decoupled from the
                                   # DB SCHEMA_VERSION (00 §6). STABLE at 1 — adding the
                                   # `semantic` criterion block does NOT bump it (spec 05 §3).
TOKENIZER = "porter unicode61"     # VOLATILE (engine detail, C-7).

# Reciprocal Rank Fusion constant for semantic+lexical fusion (00 §6, spec 04 §2).
# VOLATILE — tuned ONLY if the REQ-EVAL-02 gate demands it (OQ-B); 60 is the canonical default.
# Companion knob lives in semantic.RRF_SEMANTIC_TOPK (the semantic candidate count fed to RRF).
# OQ-B resolved: no cosine score-floor is applied — the eval gate passed 8/8 without one.
RRF_K = 60

# Leading-body excerpt budget for a semantic-only hit's snippet (spec 04 §5.1). VOLATILE
# (cosmetic, C-7) — a non-lexical match has no FTS5 snippet(), so we show opening prose.
SEMANTIC_SNIPPET_CHARS = 200

# Embedding-side constants (03 §3). memory.py stays stdlib-pure: it never imports numpy and
# never reaches into ``semantic`` at module-load time (the seam may be None). EMBED_MAX_TOKENS
# mirrors 00 §6 (512) for the COARSE outer char guard below — the single binding char cap lives
# in semantic._truncate (×6), so ×8 here is intentionally looser and the two never disagree.
EMBED_MAX_TOKENS = 512                              # 00 §6 — token window (mirrored for the guard)
_EMBED_CHAR_BUDGET = EMBED_MAX_TOKENS * 8           # COARSE outer guard (> the 02 §3 binding cap)
_EMBED_BATCH_SIZE = 64                              # notes per embed_texts call. VOLATILE (C-7).

INDEX_SCOPE_DEFAULT: tuple[str, ...] = ("inbox", "notes", "archive")   # lifecycle (OQ-1)
INDEX_SCOPE_SOURCES: tuple[str, ...] = ("inbox", "notes", "archive", "sources", "maps")

TAG_DELIM = "|"                    # manifest.tags = "|t1|t2|"; exact membership via LIKE (REQ-RECALL-03)

# Freshness/retention ranking (REQ-QUAL-01/03). ALL VOLATILE — tune as the corpus grows.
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
MARKER_AGED = "aged"               # seed note past SEED_DECAY_DAYS
MARKER_CONFLICT = "conflict"               # explicit conflicts-with floor (spec 04 §2)
MARKER_POSSIBLE_CONFLICT = "possible-conflict"   # heuristic (spec 04 §3)

# Audit log bounds (REQ-OBS-01). VOLATILE.
AUDIT_MAX_BYTES = 1_000_000        # rotate when audit.log exceeds ~1 MB
AUDIT_KEEP_LINES = 5000            # keep most-recent N lines on rotation

# The recall-eval criteria (REQ-EVAL-01, memory pillar). STABLE (criteria), names fixed.
# fts5-recall shipped exactly seven; semantic-recall ADDS "semantic" as the eighth — an
# independently-scored paraphrase/meaning set (REQ-EVAL-01/02; spec 05 §3).
EVAL_CRITERIA: tuple[str, ...] = (
    "usefulness", "precision", "provenance", "freshness",
    "conflict", "retention", "negative-memory",
    "semantic",                     # NEW (REQ-EVAL-01): paraphrase, meaning-not-wording queries
)


# === fts5-recall: index schema DDL (00 §4 — volatile detail) ===

# meta: index-level bookkeeping. schema_version mismatch -> full rebuild (REQ-SCALE-01).
DDL_META = """\
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
"""

# manifest: per-note staleness + filter metadata (NOT the searchable text).
DDL_MANIFEST = """\
CREATE TABLE IF NOT EXISTS manifest(
  path        TEXT PRIMARY KEY,
  sha256      TEXT NOT NULL,
  mtime       REAL,
  size        INTEGER,
  folder      TEXT,
  type        TEXT,
  status      TEXT,
  tags        TEXT,
  theme       TEXT,
  created     TEXT,
  title       TEXT,
  sensitivity TEXT,
  conflicts_with TEXT,
  excluded    INTEGER NOT NULL DEFAULT 0
);
"""

# notes_fts: the searchable content ONLY. Secret notes never get a row here.
DDL_NOTES_FTS = """\
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  path UNINDEXED,
  title,
  tags,
  body,
  tokenize = 'porter unicode61'
);
"""

# embeddings: one L2-normalized vector per indexed (non-secret, in-scope) note (00 §4).
# Derived cache ONLY (REQ-IDX-02): dropped+rebuilt on schema/model/dim mismatch. The numpy
# BLOB round-trip lives in semantic.py (memory.py stays stdlib-pure); model_id/dim are the
# pin-guard columns (REQ-MAINT-01).
DDL_EMBEDDINGS = """\
CREATE TABLE IF NOT EXISTS embeddings(
  path     TEXT PRIMARY KEY,
  model_id TEXT NOT NULL,
  dim      INTEGER NOT NULL,
  vector   BLOB NOT NULL
);
"""

# Full schema (meta + manifest + notes_fts + embeddings), applied verbatim on a fresh DB (00 §4).
SCHEMA_DDL = DDL_META + DDL_MANIFEST + DDL_NOTES_FTS + DDL_EMBEDDINGS


# === fts5-recall: error model (00 §7) ==========================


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
    exactly the ``EVAL_CRITERIA`` keys (now eight); (3) an eval case with no assertion field.
    """


@dataclass(frozen=True)
class ParsedNote:
    """The result of parsing one Markdown note's frontmatter + body (00 §6, §5.4).

    Attributes:
        path: Absolute or repo-relative path to the note file.
        frontmatter: Parsed key->value map. Scalar values are ``str``;
            list-valued keys (notably ``tags``) are ``list[str]``. Empty if the
            file has no frontmatter block.
        body: The Markdown body after the closing ``---`` (or the whole file if
            no frontmatter). Used for H1 extraction and recall substring match.
        parse_error: Human-readable reason the frontmatter could not be parsed,
            or ``None`` when parsing succeeded. A non-None value is itself a
            verify violation and a recall skip reason.
    """

    path: str
    frontmatter: dict[str, object] = field(default_factory=dict)
    body: str = ""
    parse_error: str | None = None

    @property
    def tags(self) -> list[str]:
        """Return ``tags`` as a list of strings (empty if absent/ill-typed)."""
        raw = self.frontmatter.get("tags")
        return [t for t in raw if isinstance(t, str)] if isinstance(raw, list) else []

    @property
    def note_type(self) -> str | None:
        """Return the ``type`` field as a string, or ``None`` if absent."""
        value = self.frontmatter.get("type")
        return value if isinstance(value, str) and value else None


@dataclass(frozen=True)
class Violation:
    """A single convention violation found by `verify` (00 §6/§7, SC-3).

    Attributes:
        code: Stable machine-readable code from the ``ViolationCode`` set.
        message: Human-readable explanation, suitable for printing after a ``✗``.
    """

    code: str
    message: str


@dataclass(frozen=True)
class VerifyResult:
    """Outcome of verifying one note against the convention contract (00 §1.3).

    Attributes:
        path: The note that was checked.
        exempt: True when the note is under an exempt folder (00 §1.1); when True,
            ``violations`` is empty and the note is reported ``exempt`` (exit 0).
        violations: All violations found (empty == SC-3 PASS for this note).
    """

    path: str
    exempt: bool
    violations: list[Violation] = field(default_factory=list)

    @property
    def passed(self) -> bool:
        """True if the note is exempt or has zero violations."""
        return self.exempt or not self.violations


# === fts5-recall: core data types (00 §3) ======================
# All @dataclass(frozen=True), the memory.py convention. Field docs are normative.


@dataclass(frozen=True)
class IndexRow:
    """One note's indexed metadata — the `manifest` table row (00 §4) in memory form.

    Built by the indexer (spec 02 §3) from a ParsedNote. ``tags`` is the
    delimiter-bounded form (00 §6, ``|t1|t2|``) used for exact ``--tag`` membership.
    ``excluded`` is True for secret-tier notes (tracked for staleness but never
    placed in ``notes_fts``).
    """

    path: str               # repo-relative, e.g. "knowledge/notes/routing-policy.md"
    sha256: str             # content hash of the file bytes (freshness, REQ-IDX-03)
    mtime: float            # st_mtime (stat fast-path, spec 02 §3.2)
    size: int               # st_size (stat fast-path)
    folder: str             # top-level lifecycle folder: inbox|notes|archive|sources|maps
    note_type: str | None   # frontmatter `type`
    status: str | None      # first `status/*` tag (via _first_status)
    tags: str               # delimiter-bounded: "|tag-a|tag-b|" (00 §6); "" if no tags
    theme: str              # delimiter-bounded theme/* tags only: "|theme/x|"
    created: str | None     # frontmatter `created` (YYYY-MM-DD)
    title: str | None       # H1 (via extract_h1)
    sensitivity: str | None # 00 §2.1
    conflicts_with: str | None  # 00 §2.2 (resolved target text)
    excluded: bool          # True == secret; tracked but not in notes_fts (REQ-IDX-05)


@dataclass(frozen=True)
class Hit:
    """A raw FTS candidate row joined to its manifest metadata (spec 03 §3), pre-ranking.

    ``bm25`` is SQLite's raw relevance (lower == more relevant); the ranker
    (spec 03 §5) converts and weights it. ``snippet`` is the rendered matched
    excerpt (spec 03 §7), or the leading body text when the match is in
    title/tags only.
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

    ``markers`` holds zero or more of the MARKER_* constants (00 §6): "stale",
    "aged", "conflict", "possible-conflict". ``score`` is the final
    descending-sort key.
    """

    hit: Hit                # the underlying Hit
    score: float
    markers: tuple[str, ...]

    # --json projection (REQ-RECALL-04) — exact key set the machine contract exposes:
    #   {path, title, snippet, type, status, created, score, markers}


# === semantic-recall: public contract + internal carrier types (00 §2/§3) ======

Origin = Literal["lexical", "semantic", "both"]
"""Which retriever(s) surfaced a hit. ``both`` == returned by FTS5 AND semantic recall."""


class RecallResult(TypedDict):
    """One cited, ranked recall hit — the stable contract consumed by mcp-vault-server (00 §2).

    The EXACT JSON object emitted per hit by ``recall --json`` and the element type of the
    importable ``recall()`` return (spec 04 §2). The first eight keys are the already-shipped
    fts5-recall projection (unchanged, byte-for-byte); ``origin`` is the one additive field this
    feature introduces (REQ-RECALL-04, SC-7).

    Keys:
        path: Repo-relative source-note path; the citation target — never absent.
        title: The note's H1, or None.
        snippet: The displayed excerpt (fts5 snippet output; leading body text for a
            semantic-only hit with no lexical match).
        type: Frontmatter ``type``, or None.
        status: First ``status/*`` tag, or None.
        created: Frontmatter ``created`` (YYYY-MM-DD), or None.
        score: The FUSED RRF score (spec 04 §2), descending sort key — ordering, not magnitude,
            is meaningful.
        markers: Zero or more raw ``MARKER_*`` strings, unchanged from fts5-recall.
        origin: NEW. Which retriever surfaced the hit — "lexical" | "semantic" | "both".
    """

    path: str
    title: str | None
    snippet: str
    type: str | None
    status: str | None
    created: str | None
    score: float
    markers: list[str]
    origin: Origin


@dataclass(frozen=True)
class FusionResult:
    """The output of the RRF fusion pass (spec 04 §2) before post-fusion rank/conflict (00 §3).

    Carries the merged candidate set plus the recall-time degradation fact so the footer
    (REQ-OBS-01, SC-8) and audit can report semantic-used vs. lexical-only WITHOUT smuggling a
    query-time condition onto ``IndexStats`` (which is an index-time counter).
    """

    hits: list["RankedHit"]         # merged candidate set, RRF-ordered, pre-demotion
    origins: dict[str, "Origin"]    # path -> "lexical" | "semantic" | "both"
    semantic_used: bool             # True iff the semantic list contributed


@dataclass(frozen=True)
class RecallQuery:
    """Parsed recall request (spec 03 §2). Mirrors today's cmd_recall args plus new flags.

    ``query`` None/empty == list-all (filter-only) mode (REQ-RECALL-05). ``status``
    is already normalized to the ``status/<name>`` form via the reused
    _normalize_status.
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

    Emitted to stderr after recall and by ``index --status``.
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

    ``q_sha256`` is the SHA-256 of the normalized query (never the plaintext).
    ``op`` is one of "recall" | "index" | "eval" | "mcp-recall" (the last is the
    marker written by the MCP vault server; ``op`` is a free-form str, not enforced).
    ``q_sha256`` is None for ops without a query (e.g. index).
    """

    ts: str                 # ISO-8601 UTC timestamp
    op: str                  # "recall" | "index" | "eval" | "mcp-recall" (free-form, unenforced)
    q_sha256: str | None     # SHA-256 of normalized query; None for query-less ops (e.g. index)
    hits: int                # result/affected count
    scope: tuple[str, ...]   # active scope folder tuple


@dataclass(frozen=True)
class CriterionResult:
    """One recall-eval criterion's outcome (spec 05 §3). REQ-EVAL-02 pass/fail is structural.

    ``passed`` is True iff every ``expected`` case matched AND every ``failure``
    case was avoided.
    """

    criterion: str          # one of the EVAL_CRITERIA (now eight; 00 §6)
    passed: bool
    detail: str             # human summary of which case(s) failed, if any


# --- Vault root resolution (script-relative, REQ-GLUE-02) ---

SCRIPT_DIR: Path = Path(__file__).resolve().parent     # <repo>/tools


def repo_root() -> Path:
    """Return the repo root: ``$PAIOS_REPO_ROOT`` if set, else script-relative.

    Defaults to the parent of ``tools/`` (``<repo>``) so the CLI is
    invocation-directory independent (REQ-GLUE-02). The optional
    ``PAIOS_REPO_ROOT`` environment variable overrides it (used by the test
    suite to target a temp vault).

    Returns:
        Absolute ``Path`` to the repo root.
    """
    override = os.environ.get("PAIOS_REPO_ROOT")
    return Path(override).resolve() if override else SCRIPT_DIR.parent


def vault_root() -> Path:
    """Return the absolute path to the knowledge vault root (``<root>/knowledge``).

    Resolved through ``repo_root()`` so the optional ``PAIOS_REPO_ROOT`` override
    is honored. Unset, this is ``<repo>/knowledge``.

    Returns:
        Absolute ``Path`` to the vault root.
    """
    return repo_root() / "knowledge"


def inbox_dir() -> Path:
    """Return the capture target folder ``<vault>/inbox`` (working tier, status/seed)."""
    return vault_root() / "inbox"


# --- fts5-recall: derived-artifact cache paths (00 §5) ---


def _cache_dir() -> Path:
    """Return ``<repo>/.cache/fts5/``, creating it on demand. Outside knowledge/ (REQ-SEC-03).

    Resolved via ``repo_root()`` so the ``PAIOS_REPO_ROOT`` test override is honored.
    """
    d = repo_root() / ".cache" / "fts5"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _index_path() -> Path:
    """Return the FTS5 index DB path ``<repo>/.cache/fts5/index.db`` (00 §5)."""
    return _cache_dir() / "index.db"


def _audit_path() -> Path:
    """Return the audit-log path ``<repo>/.cache/fts5/audit.log`` (00 §5)."""
    return _cache_dir() / "audit.log"


def _models_dir() -> Path:
    """Return ``<repo>/.cache/fts5/models/``, creating it on demand. fastembed's cache_dir (01 §3).

    Co-located with the index DB under the gitignored cache (REQ-SEC-03); honors
    ``PAIOS_REPO_ROOT`` via the reused ``_cache_dir()`` (fts5-recall 00 §5). A sibling of the
    shipped ``_index_path()``/``_audit_path()``.
    """
    d = _cache_dir() / "models"
    d.mkdir(parents=True, exist_ok=True)
    return d


# --- slug() (REQ-MEM-02, SC-3 — implements 00 §4.1 exactly) ---

_NON_ALNUM_RUN = re.compile(r"[^a-z0-9]+")


def slug(title: str) -> str:
    """Convert a note title to its filename slug (00 §4.1).

    Algorithm (normative, 00 §4.1):
        1. Lowercase the title.
        2. Replace every run of non-alphanumeric characters with a single "-".
        3. Strip leading and trailing "-".

    The same function derives the filename from ``--title`` in ``capture`` and
    checks ``slug(H1) == filename`` in ``verify``, so identity is computed one way.

    Args:
        title: The note's human title (an H1 heading or a ``--title`` argument).

    Returns:
        The slug string (no extension). Lowercase ASCII alphanumerics separated by
        single hyphens, with no leading/trailing hyphen. May be empty only if the
        title contains no alphanumeric characters (the caller treats an empty slug
        as a usage error in ``capture``; see §3).
    """
    lowered = title.lower()
    hyphenated = _NON_ALNUM_RUN.sub("-", lowered)
    return hyphenated.strip("-")


# --- Frontmatter parser (internal — tech-spec §5.4) ---


def parse_note(path: Path) -> ParsedNote:
    """Parse one Markdown note's frontmatter and body (tech-spec §5.4).

    Recognizes the flat paios frontmatter schema (00 §2.1) without any YAML
    dependency: a leading ``---\\n`` fence, ``key: value`` scalar lines, and
    ``tags: [a, b]`` list lines. Surrounding single/double quotes are stripped
    from scalar values. Keys with empty values map to the empty string.

    Behavior:
        * No leading ``---`` fence  -> empty ``frontmatter``; ``body`` is the
          whole file; ``parse_error`` is ``None`` (the "missing frontmatter"
          case is decided by ``verify`` predicate #1, not here).
        * Leading fence with no closing ``---`` -> ``parse_error`` set
          ("unterminated frontmatter block"); ``frontmatter`` empty.
        * Well-formed block -> parsed ``frontmatter`` dict and the ``body`` after
          the closing fence.

    Args:
        path: Path to the Markdown file to read.

    Returns:
        A ``ParsedNote`` (00 §6). ``path`` is stringified from ``path``; ``tags``
        is exposed as ``list[str]`` via the dataclass property.

    Raises:
        OSError: If the file cannot be read (propagated to the caller; ``verify``
            and ``recall`` treat an unreadable path as their own error/skip).
    """
    text = path.read_text(encoding="utf-8")
    spath = str(path)

    if not text.startswith("---\n"):
        # No frontmatter block at all: total parse, whole file is body.
        return ParsedNote(path=spath, frontmatter={}, body=text, parse_error=None)

    lines = text.split("\n")
    # lines[0] == "---"; find the closing fence.
    closing_index: int | None = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            closing_index = i
            break

    if closing_index is None:
        return ParsedNote(
            path=spath,
            frontmatter={},
            body="",
            parse_error="unterminated frontmatter block (no closing '---')",
        )

    fm_lines = lines[1:closing_index]
    body = "\n".join(lines[closing_index + 1:])
    frontmatter = _parse_frontmatter_lines(fm_lines)
    return ParsedNote(path=spath, frontmatter=frontmatter, body=body, parse_error=None)


def _parse_frontmatter_lines(fm_lines: list[str]) -> dict[str, object]:
    """Parse the lines between the frontmatter fences into a key->value map.

    Recognizes ``key: value`` scalars and ``key: [a, b, c]`` lists (used for
    ``tags``). Blank lines and comment lines (starting with ``#``) are skipped.
    Lines without a ``:`` separator are ignored (tolerant of stray content).

    Args:
        fm_lines: The raw lines strictly between the opening and closing ``---``.

    Returns:
        Mapping of key to value. Scalar values are ``str``; bracketed list values
        are ``list[str]``. Quotes are stripped from scalars and list elements.
    """
    out: dict[str, object] = {}
    for raw in fm_lines:
        line = raw.rstrip()
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if ":" not in line:
            continue
        key, _, value = line.partition(":")
        key = key.strip()
        value = value.strip()
        if value.startswith("[") and value.endswith("]"):
            out[key] = _parse_list_value(value)
        else:
            out[key] = _strip_quotes(value)
    return out


def _parse_list_value(value: str) -> list[str]:
    """Parse a ``[a, b, c]`` inline list into a list of de-quoted strings.

    Args:
        value: A string of the form ``"[a, b, c]"`` (brackets included). An empty
            ``"[]"`` yields an empty list.

    Returns:
        List of element strings with surrounding quotes and whitespace removed.
        Empty elements (e.g. trailing comma) are dropped.
    """
    inner = value[1:-1].strip()
    if not inner:
        return []
    return [_strip_quotes(part.strip()) for part in inner.split(",") if part.strip()]


def _strip_quotes(value: str) -> str:
    """Strip a single pair of matching surrounding quotes from a scalar.

    Args:
        value: A scalar string that may be wrapped in matching ``'`` or ``"``.

    Returns:
        The unquoted string (only one matching outer pair is removed); unchanged
        if there is no matching surrounding quote pair.
    """
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


_H1_RE = re.compile(r"^#\s+(.+?)\s*$", re.MULTILINE)


def extract_h1(body: str) -> str | None:
    """Return the text of the first H1 heading in ``body``, or ``None``.

    An H1 is a line beginning with ``#`` followed by at least one space and the
    title text (ATX style). Only the first match is returned.

    Args:
        body: The Markdown body (frontmatter already stripped by ``parse_note``).

    Returns:
        The heading text (trimmed), or ``None`` if no H1 heading is present.
    """
    match = _H1_RE.search(body)
    return match.group(1).strip() if match else None


# --- capture (REQ-GLUE-01 — tech-spec §5.1) ---


def cmd_capture(args: argparse.Namespace) -> int:
    """Write a new canonical note into ``knowledge/inbox/`` (tech-spec §5.1).

    Builds the required frontmatter core (``type``, ``created`` = today, ``tags``
    = given tags + the type tag + ``status/seed``) with NO ``title:`` field,
    writes ``--title`` as the note's H1 heading, and writes the file to
    ``knowledge/inbox/<slug(--title)>.md``. Prints the written path on success.
    The result is guaranteed to satisfy ``verify`` (the SC-3 predicate).

    Body source: positional ``BODY`` words joined with spaces, or stdin when
    ``--stdin`` is passed. Body is optional (a title-only seed is valid).

    Args:
        args: Parsed argparse namespace with fields ``type`` (str, enum-checked),
            ``title`` (str), ``tags`` (str | None, comma-separated), ``source``
            (str | None), ``up`` (str | None), ``body`` (list[str]),
            ``stdin`` (bool).

    Returns:
        Process exit code: ``0`` on success; ``1`` on a domain error (empty slug
        from the title, or the target path already exists — no overwrite).

    Raises:
        OSError: If writing the file fails for an I/O reason other than collision
            (propagates; surfaced to the user as a traceback / nonzero exit).
    """
    file_slug = slug(args.title)
    if not file_slug:
        print(
            f"error: --title {args.title!r} produces an empty slug "
            "(needs at least one alphanumeric character)",
            file=sys.stderr,
        )
        return 1

    inbox = inbox_dir()
    target = inbox / f"{file_slug}.md"
    if target.exists():
        # No-overwrite rule (00 §4.2): refuse and print the colliding path.
        print(f"error: refusing to overwrite existing note: {target}", file=sys.stderr)
        return 1

    body = _read_body(args)
    content = _render_note(
        title=args.title,
        note_type=args.type,
        tags=_build_tags(args.type, args.tags),
        created=datetime.date.today().isoformat(),
        up=args.up,
        source=args.source,
        body=body,
    )

    inbox.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    print(str(target))
    return 0


def _read_body(args: argparse.Namespace) -> str:
    """Return the note body from ``--stdin`` or positional ``BODY`` words.

    Args:
        args: Namespace with ``stdin`` (bool) and ``body`` (list[str]).

    Returns:
        The body text. Empty string when neither stdin nor positional body is
        provided (a title-only note is permitted).
    """
    if args.stdin:
        return sys.stdin.read().strip()
    return " ".join(args.body).strip()


def _build_tags(note_type: str, tags_arg: str | None) -> list[str]:
    """Assemble the final ``tags`` list for a captured note.

    Combines the user-supplied ``--tags`` with the type tag (== ``note_type``)
    and the mandatory working-tier status tag ``status/seed`` (capture always
    lands in ``inbox/``). De-duplicates while preserving first-seen order and
    guarantees ``status/seed`` is present.

    Args:
        note_type: The ``--type`` value (also used as the type tag).
        tags_arg: Comma-separated ``--tags`` string, or ``None``.

    Returns:
        Ordered, de-duplicated list of tag strings including the type tag and
        ``status/seed``.
    """
    seen: dict[str, None] = {}
    user_tags = [t.strip() for t in (tags_arg or "").split(",") if t.strip()]
    for tag in (note_type, *user_tags, "status/seed"):
        seen.setdefault(tag, None)
    return list(seen)


def _render_note(
    *,
    title: str,
    note_type: str,
    tags: list[str],
    created: str,
    up: str | None,
    source: str | None,
    body: str,
) -> str:
    """Render the full Markdown note text (frontmatter + H1 + body).

    Produces frontmatter with the required core (``type``, ``tags``, ``created``)
    and optional ``up`` / ``source`` links, then the H1 (== ``title``) and body.
    No ``title:`` frontmatter field is emitted (00 §2.1 anti-duplication rule).

    Args:
        title: The note title; written as the H1 heading.
        note_type: The ``type`` field value.
        tags: The final tag list (already includes the type tag and ``status/seed``).
        created: ISO ``YYYY-MM-DD`` creation date.
        up: Optional parent-MOC wikilink (already in ``"[[..]]"`` form), or ``None``.
        source: Optional provenance wikilink (already in ``"[[..]]"`` form), or ``None``.
        body: The note body text (may be empty).

    Returns:
        The complete file contents as a single string, ending with a trailing newline.
    """
    tag_list = ", ".join(tags)
    lines = ["---", f"type: {note_type}", f"tags: [{tag_list}]", f"created: {created}"]
    if up:
        lines.append(f'up: "{up}"')
    if source:
        lines.append(f'source: "{source}"')
    lines.append("---")
    lines.append("")
    lines.append(f"# {title}")
    if body:
        lines.append("")
        lines.append(body)
    return "\n".join(lines) + "\n"


# --- recall (REQ-GLUE-01 — tech-spec §5.2) ---


def cmd_recall(args: argparse.Namespace) -> int:
    """Search the vault via the FTS5 index and print ranked, cited hits (spec 03 §2).

    The query-time pipeline (REQ-RECALL-01..05, REQ-PERF-01):

      1. _open_index_or_rebuild() — shared open path: on IndexError_ corruption it
         deletes the disposable DB and reopens an empty store ONCE. If the index
         cannot be opened (IndexUnavailableError when FTS5 is missing, or corruption
         that survives the single rebuild), print a clean "error: ..." to stderr and
         return exit 1 — matching the index/eval commands rather than leaking a
         traceback.
      2. _refresh_index(conn, scope) — reconcile the derived index to the vault
         before every query so recall never runs stale (REQ-IDX-03). Returns the
         IndexStats used in the transparency footer (REQ-OBS-02).
      3. Build a RecallQuery from args (positional QUERY + --tag/--type/--status
         parity filters + --json/--include-sources/--include-aged). --status is
         normalized via the REUSED _normalize_status (byte-for-byte parity,
         REQ-RECALL-03).
      4. _fts_search -> _rank_hits -> _detect_conflicts (search, rank, mark).
      5. _render_hits_json OR _render_hits_human(ranked, stats).
      6. _audit("recall", q.query, len(ranked), stats.scope) — hashed-query line.

    Exit code is 0 once recall runs (no-match/empty/malformed are normal,
    REQ-RECALL-05); the only non-zero path is a failure to open the index
    (step 1), which returns 1.

    Args:
        args: argparse Namespace with query (str | None), tag (str | None),
            type (str | None), status (str | None), json (bool),
            include_sources (bool), include_aged (bool).

    Returns:
        Process exit code 0 (recall always "ran").
    """
    scope = INDEX_SCOPE_SOURCES if args.include_sources else INDEX_SCOPE_DEFAULT
    try:
        results, stats, semantic_used = _recall_with_meta(
            (args.query or None),
            tag=args.tag,
            type=args.type,
            status=(args.status or None),
            scope=scope,
            include_aged=bool(args.include_aged),
        )
    except IndexUnavailableError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except IndexError_ as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    if args.json:
        _render_results_json(results)
    else:
        _render_results_human(results, stats, semantic_used)

    _audit("recall", (args.query or None), len(results), stats.scope)
    return 0


def recall(
    query: "str | None",
    *,
    tag: "str | None" = None,
    type: "str | None" = None,
    status: "str | None" = None,
    scope: tuple[str, ...] = INDEX_SCOPE_DEFAULT,
    include_aged: bool = False,
) -> list["RecallResult"]:
    """Run the fused (semantic + lexical) recall pipeline and return cited, ranked hits.

    The charter ``recall`` function (01 §6.2) consumed by mcp-vault-server. Returns the public
    RecallResult contract (00 §2) — the SAME 9-key projection that ``recall --json`` emits.

    Runs the fused semantic + lexical RRF pipeline via ``_recall_with_meta`` (-> ``_semantic_search``
    + ``_rrf_fuse``). Degrades to the lexical-only list when the embedding runtime is unavailable
    (REQ-DEGRADE-01); NEVER hard-fails on a missing model (exit 0, SC-3).
    """
    results, _stats, _semantic_used = _recall_with_meta(
        query, tag=tag, type=type, status=status, scope=scope, include_aged=include_aged
    )
    return results


def recall_with_meta(
    query: "str | None",
    *,
    tag: "str | None" = None,
    type: "str | None" = None,
    status: "str | None" = None,
    scope: tuple[str, ...] = INDEX_SCOPE_DEFAULT,
    include_aged: bool = False,
) -> tuple[list["RecallResult"], IndexStats, bool]:
    """Public re-export of ``_recall_with_meta`` returning ``(results, stats, semantic_used)``.

    A thin seam for mcp-vault-server (spec 01 §3.1): delegates straight to ``_recall_with_meta``
    with NO added logic, so ``recall_with_meta(...)[0]`` is element-for-element identical to
    ``recall(...)`` for the same args (both route through the same internal pipeline).
    """
    return _recall_with_meta(
        query, tag=tag, type=type, status=status, scope=scope, include_aged=include_aged
    )


def index_status() -> "IndexStats | None":
    """Read index status WITHOUT building, refreshing, or querying (spec 01 §3.2).

    Returns ``None`` when the index DB does not exist; otherwise opens a NON-CREATING
    read-only (``mode=ro``) connection and returns ``_read_stats``. MUST NOT call
    ``_open_index`` / ``_open_index_or_rebuild`` / ``_refresh_index`` — those create the DB
    file / apply schema, which is a write side effect.
    """
    db_path = _index_path()
    if not db_path.exists():
        return None
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        conn.row_factory = sqlite3.Row
        return _read_stats(conn, INDEX_SCOPE_DEFAULT)
    finally:
        conn.close()


def _semantic_search(
    conn: sqlite3.Connection,
    q: RecallQuery,
) -> tuple[list, bool]:
    """Run semantic recall, or degrade to empty + semantic_used=False (spec 04 §7, REQ-DEGRADE-01).

    Returns ``([], False)`` — recall continues lexical-only — when ANY of:
      - ``semantic is None``            (lib absent / failed import, 00 §1.1)
      - ``q.query`` is None/empty       (no query to embed — filter-only listing, REQ-RECALL-05)
      - ``not semantic.is_available()`` (model not loadable, 02 §2)
      - the embeddings matrix is empty  (no vectors built yet, 03 §5)
      - any ``SemanticUnavailableError`` / unexpected error from embed/scan (00 §7) — caught here.

    NEVER raises. NEVER makes a network call (REQ-SEC-01 — ``local_files_only``, enforced in 02).

    Returns:
        ``(semantic_hits, semantic_used)``. ``semantic_used`` is True ONLY when the semantic scan
        actually ran (the capability was used), regardless of how many candidates it contributed.
    """
    if semantic is None or not q.query:
        return [], False
    try:
        if not semantic.is_available():
            return [], False
        # Matrix assembly: secret-filtered embeddings ⋈ manifest (03 §5). Scope matches the
        # lexical query (REQ-IDX-04 parity) so the semantic set mirrors the FTS5 visible set.
        scope = INDEX_SCOPE_SOURCES if q.include_sources else INDEX_SCOPE_DEFAULT
        matrix, paths = _load_embedding_matrix(conn, scope)
        if matrix is None or len(paths) == 0:
            return [], False
        qvec = semantic.embed_query(q.query)                    # 02 §2 — on-host only
        hits = semantic.cosine_topk(qvec, matrix, paths, semantic.RRF_SEMANTIC_TOPK)
        return hits, True
    except semantic.SemanticUnavailableError:
        return [], False
    except Exception as exc:                                    # any embedding/numpy failure
        print(f"warning: semantic recall unavailable: {exc}", file=sys.stderr)
        return [], False


# Semantic-only metadata join (spec 04 §5/§9). Reuses the SAME two-layer secret guard AND the
# SAME --type/--status/--tag filter predicates as _fts_search (parity) so an off-filter or
# secret-guarded semantic-only candidate is dropped before fusion ordering (REQ-RECALL-05, SC-4).
_SEMANTIC_META_SQL = (
    "SELECT m.path, m.title, m.type, m.status, m.created, m.tags, m.theme, m.conflicts_with "
    "FROM manifest AS m "
    "WHERE m.path = :path "
    "AND m.excluded = 0 "
    "AND (m.sensitivity IS NULL OR m.sensitivity != 'secret') "
    "AND (:type IS NULL OR m.type = :type) "
    "AND (:status IS NULL OR m.status = :status) "
    "AND (:tag IS NULL OR m.tags LIKE '%|' || :tag || '|%')"
)


def _semantic_snippet(path: str) -> str:
    """Leading body text as the displayed excerpt for a semantic-only hit (spec 04 §5.1).

    No FTS5 ``snippet()`` exists for a non-lexical match, so we show the note's opening prose,
    mirroring the Hit "leading body text when the match is in title/tags only" fallback. Read-only
    (REQ-SEC-03); a missing/unparseable note yields ``""`` so the hit still renders. Never raises.
    """
    try:
        body = parse_note(repo_root() / path).body or ""
    except Exception:
        return ""
    excerpt = " ".join(body.split())                            # collapse whitespace/newlines
    return excerpt[:SEMANTIC_SNIPPET_CHARS].rstrip()


def _synthesize_semantic_hits(
    conn: sqlite3.Connection,
    paths: list[str],
    q: RecallQuery,
) -> dict[str, "Hit"]:
    """Build a Hit for each semantic-only path by joining manifest metadata (spec 04 §5/§9).

    A semantic-only path has no _fts_search Hit (no lexical match). We reconstruct the Hit from
    the SAME manifest columns _fts_search selects, under the SAME secret guard AND the SAME
    --type/--status/--tag filter predicates (parity, REQ-RECALL-05). ``snippet`` is leading body
    text (§5.1); ``bm25`` is 0.0 (UNUSED — the fused relevance override §4.1 supplies the score).

    A path whose manifest row is secret-guarded out, off-filter, or vanished yields NO Hit — it is
    dropped from the fused set (defense-in-depth, REQ-SEC-02 / SC-4). Never raises; a per-path
    failure skips that path.

    Returns:
        dict path -> Hit for every path that resolved to a non-secret, in-filter manifest row.
    """
    out: dict[str, Hit] = {}
    params = {
        "type": q.note_type,
        "status": q.status,
        "tag": q.tag,
    }
    for path in paths:
        try:
            row = conn.execute(_SEMANTIC_META_SQL, {"path": path, **params}).fetchone()
        except sqlite3.OperationalError:
            continue
        if row is None:                              # secret-guarded / off-filter / vanished -> drop
            continue
        out[path] = Hit(
            path=row["path"],
            title=row["title"],
            snippet=_semantic_snippet(row["path"]),
            note_type=row["type"],
            status=row["status"],
            created=row["created"],
            tags=row["tags"] or "",
            theme=row["theme"] or "",
            conflicts_with=row["conflicts_with"],
            bm25=0.0,                                # UNUSED for fused hits (§4.1 override)
        )
    return out


def _rrf_fuse(
    lexical: list["Hit"],
    semantic_hits: list,
    conn: sqlite3.Connection,
    q: RecallQuery,
) -> "FusionResult":
    """Reciprocal Rank Fusion of the lexical and semantic candidate lists (spec 04 §3, 00 §3).

    Computes per-list 1-based ranks, unions the candidate paths, sums ``1/(RRF_K+rank)``
    contributions, sets each path's ``origin`` (lexical | semantic | both), synthesizes a Hit for
    any semantic-only path (§5), and returns a RankedHit list ordered by DESCENDING RRF score —
    PRE-demotion (the freshness/retention/conflict passes run AFTER, §4) with a deterministic
    path tiebreak. ``semantic_used = bool(semantic_hits)``.
    """
    contrib: dict[str, float] = {}
    origins: dict[str, Origin] = {}

    # _fts_search returns rows UNRANKED (it is the candidate set, not a ranking) — establish the
    # lexical relevance order here, by bm25 (more-negative == more relevant), before assigning RRF
    # ranks. Deterministic path tiebreak for equal bm25. Without this the lexical leg fuses in the
    # SQL's arbitrary row order, mis-ranking it against the (already-ordered) semantic leg.
    lexical_ranked = sorted(lexical, key=lambda h: (h.bm25, h.path))
    for rank, h in enumerate(lexical_ranked, start=1):
        contrib[h.path] = contrib.get(h.path, 0.0) + 1.0 / (RRF_K + rank)
        origins[h.path] = "lexical"

    for rank, sh in enumerate(semantic_hits, start=1):
        contrib[sh.path] = contrib.get(sh.path, 0.0) + 1.0 / (RRF_K + rank)
        origins[sh.path] = "both" if sh.path in origins else "semantic"

    lexical_by_path = {h.path: h for h in lexical}
    semantic_only_paths = [p for p in contrib if p not in lexical_by_path]
    synthesized = _synthesize_semantic_hits(conn, semantic_only_paths, q)

    hits: list[RankedHit] = []
    for path, rrf in contrib.items():
        hit = lexical_by_path.get(path) or synthesized.get(path)
        if hit is None:                              # manifest row vanished/secret-guarded -> skip
            origins.pop(path, None)
            continue
        hits.append(RankedHit(hit=hit, score=rrf, markers=()))

    hits.sort(key=lambda r: r.hit.path)                         # deterministic tiebreak
    hits.sort(key=lambda r: r.score, reverse=True)              # fused RRF order, descending

    return FusionResult(hits=hits, origins=origins, semantic_used=bool(semantic_hits))


def _recall_with_meta(
    query: "str | None",
    *,
    tag: "str | None",
    type: "str | None",
    status: "str | None",
    scope: tuple[str, ...],
    include_aged: bool,
) -> tuple[list["RecallResult"], IndexStats, bool]:
    """Internal: run the recall pipeline and ALSO return IndexStats + semantic_used (spec 04 §2).

    cmd_recall calls THIS; the public recall() discards the extra two values. Raises
    IndexUnavailableError / IndexError_ from the index-open / refresh step — both land on the
    same exit-1 mapping in cmd_recall, identical to Phase 1. Every OTHER failure degrades to
    lexical-only (REQ-DEGRADE-01).
    """
    conn = _open_index_or_rebuild()
    try:
        stats = _refresh_index(conn, scope)

        q = RecallQuery(
            query=(query or None),
            tag=tag,
            note_type=type,
            status=(_normalize_status(status) if status else None),
            as_json=False,
            include_sources=(scope == INDEX_SCOPE_SOURCES),
            include_aged=include_aged,
        )

        lexical = _fts_search(conn, q)                          # list[Hit]   (unchanged)
        semantic_hits, semantic_used = _semantic_search(conn, q)  # list[SemanticHit] (§7)

        fusion = _rrf_fuse(lexical, semantic_hits, conn, q)     # FusionResult (§3)
        # Post-fusion quality preservation — the subtle correctness point (§4): the fused RRF
        # value is the relevance term; status weight / seed-age penalty / markers apply on top.
        relevance_by_path = {rh.hit.path: rh.score for rh in fusion.hits}
        ranked = _rank_hits(
            [rh.hit for rh in fusion.hits], q, relevance_by_path=relevance_by_path
        )
        ranked = _detect_conflicts(ranked)

        results = _to_recall_results(ranked, fusion.origins)    # 9-key projection (§6)
        return results, stats, semantic_used
    finally:
        conn.close()


def _normalize_status(value: str) -> str:
    """Normalize a ``--status`` argument to the ``status/<name>`` form.

    Accepts either ``status/seed`` or bare ``seed`` and returns the prefixed form.

    Args:
        value: The raw ``--status`` argument.

    Returns:
        The ``status/<name>`` string.
    """
    return value if value.startswith("status/") else f"status/{value}"


def _first_status(note: ParsedNote) -> str | None:
    """Return the note's first ``status/*`` tag, or ``None`` if it has none.

    Args:
        note: The parsed note.

    Returns:
        The first tag beginning with ``status/``, or ``None``.
    """
    return next((t for t in note.tags if t.startswith("status/")), None)


def _note_sensitivity(note: ParsedNote) -> str | None:
    """Return the note's ``sensitivity`` value lowercased, or None if absent (00 §2.1).

    Only the exact string ``"secret"`` is meaningful for negative-memory exclusion
    (REQ-IDX-05). Be conservative: an unrecognized / empty / non-string value does
    NOT exclude — it returns None (treated as the ``open`` default tier).

    Args:
        note: The parsed note.

    Returns:
        The lowercased ``sensitivity`` string, or ``None`` when absent/empty/ill-typed.
    """
    raw = note.frontmatter.get("sensitivity")
    return raw.strip().lower() if isinstance(raw, str) and raw.strip() else None


def _note_conflicts_with(note: ParsedNote) -> str | None:
    """Return the inner target of a ``conflicts-with: "[[target]]"`` wikilink, or None (00 §2.2).

    Strips the surrounding ``[[`` / ``]]`` when present. Returns the raw target text
    (e.g. ``routing-policy-b``); resolution to a manifest path is done by the
    conflict detector.

    Args:
        note: The parsed note.

    Returns:
        The trimmed target string, or ``None`` when absent/empty/ill-typed.
    """
    raw = note.frontmatter.get("conflicts-with")
    if not isinstance(raw, str) or not raw.strip():
        return None
    inner = raw.strip()
    if inner.startswith("[[") and inner.endswith("]]"):
        inner = inner[2:-2].strip()
    return inner or None


def _display_path(abs_path: str) -> str:
    """Render a note path relative to the repo root when possible.

    Args:
        abs_path: The note's path as stored on the ``ParsedNote``.

    Returns:
        A repo-relative path string when ``abs_path`` is under the repo root;
        otherwise ``abs_path`` unchanged.
    """
    try:
        return Path(abs_path).resolve().relative_to(repo_root()).as_posix()
    except ValueError:
        return Path(abs_path).as_posix()


# --- index store lifecycle (spec 02 §2 — FTS5 probe, open/create, schema, meta) ---


def _assert_fts5(conn: sqlite3.Connection) -> None:
    """Probe that the SQLite build supports FTS5; raise IndexUnavailableError if not (02 §2.1).

    Attempts to create a throwaway in-memory FTS5 virtual table. If the build lacks the FTS5
    module, SQLite raises ``sqlite3.OperationalError`` ("no such module: fts5"), translated to
    the actionable :class:`IndexUnavailableError` (00 §7). The probe runs on a temp table name
    and drops it, so it never touches the real schema.
    """
    try:
        conn.execute("CREATE VIRTUAL TABLE temp._fts5_probe USING fts5(x)")
        conn.execute("DROP TABLE temp._fts5_probe")
    except sqlite3.OperationalError as exc:
        raise IndexUnavailableError(
            "this Python's SQLite was built without FTS5 support; "
            "fts5-recall requires FTS5 (see sqlite.org/fts5.html). "
            f"underlying error: {exc}"
        ) from exc


def _meta_get(conn: sqlite3.Connection, key: str) -> str | None:
    """Return ``meta.value`` for ``key``, or None if the row is absent (02 §2.2)."""
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row is not None else None


def _meta_set(conn: sqlite3.Connection, key: str, value: str) -> None:
    """Upsert one ``meta`` row (INSERT .. ON CONFLICT(key) DO UPDATE) (02 §2.2)."""
    conn.execute(
        "INSERT INTO meta(key, value) VALUES(?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def _create_schema(conn: sqlite3.Connection) -> None:
    """Create meta/manifest/notes_fts from the 00 §4 DDL (IF NOT EXISTS). Idempotent.

    ``notes_fts`` uses ``tokenize = 'porter unicode61'`` (the ``TOKENIZER`` constant, 00 §6);
    the column order is path UNINDEXED, title, tags, body (00 §4 — the body column index is the
    snippet target consumed by spec 03 §7).
    """
    conn.executescript(SCHEMA_DDL)   # SCHEMA_DDL == the 00 §4 CREATE statements verbatim


def _drop_schema(conn: sqlite3.Connection) -> None:
    """DROP embeddings, notes_fts, manifest, meta (schema_version mismatch / --rebuild) (02 §2.2, 03 §2.2)."""
    conn.executescript(
        "DROP TABLE IF EXISTS embeddings; "        # NEW (00 §4) — drop before the others
        "DROP TABLE IF EXISTS notes_fts; "
        "DROP TABLE IF EXISTS manifest; "
        "DROP TABLE IF EXISTS meta;"
    )


def _open_index() -> sqlite3.Connection:
    """Open (creating if needed) the derived FTS5 index DB and return a ready connection (02 §2.2).

    Resolves ``_index_path()`` (00 §5, honoring PAIOS_REPO_ROOT), connects, probes FTS5, creates
    the 00 §4 schema, and enforces the ``SCHEMA_VERSION`` guard — a mismatch drops and recreates
    the schema (REQ-SCALE-01 graceful forward-compat). The caller owns closing the connection.

    Raises:
        IndexUnavailableError: FTS5 is not available (from ``_assert_fts5``); the connection is
            closed before propagating so no connection leaks (02 §2.2, V-006).
        IndexError_: The DB cannot be opened/created or is corrupt beyond a schema rebuild.
    """
    path = _index_path()                           # 00 §5
    try:
        conn = sqlite3.connect(str(path))
    except sqlite3.Error as exc:                   # pragma: defensive
        raise IndexError_(f"cannot open index DB at {path}: {exc}") from exc
    conn.row_factory = sqlite3.Row
    try:
        _assert_fts5(conn)
        _create_schema(conn)                       # 00 §4 DDL, IF NOT EXISTS
        stored = _meta_get(conn, "schema_version")
        if stored is None:
            _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
        elif stored != str(SCHEMA_VERSION):
            _drop_schema(conn)                     # DROP meta/manifest/notes_fts
            _create_schema(conn)
            _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
        if not _embeddings_pin_ok(conn):           # REQ-MAINT-01 — stale model/dim vector space
            conn.execute("DELETE FROM embeddings")  # clear the stale vector space only (03 §4)
            # back-filled on the next _refresh_index via the §4.1 missing-embedding branch
        conn.commit()
    except IndexUnavailableError:                   # FTS5 missing — close before propagating
        conn.close()                                # do not leak the connection
        raise
    except sqlite3.DatabaseError as exc:            # corrupt file (REQ-SCALE-01)
        conn.close()
        raise IndexError_(f"index DB at {path} is unreadable/corrupt: {exc}") from exc
    return conn


# --- index build / content-hash refresh (spec 02 §3/§4) ---


def _indexable_notes(scope: tuple[str, ...]) -> list[tuple[str, ParsedNote]]:
    """Walk the in-scope vault folders and return (folder, ParsedNote) for each *.md note.

    Walks each in-scope folder with ``rglob('*.md')`` (sorted), parses each note with
    ``parse_note`` and is resilient per-note, then adds scope selection (REQ-IDX-04),
    README skip (per-folder docs are not notes), and folder classification. Secret notes
    are NOT dropped here — the secret/excluded decision is made downstream
    (``_build_index_row``) so they are still tracked in ``manifest`` with ``excluded=1``
    (REQ-IDX-05).

    Args:
        scope: The active scope tuple — ``INDEX_SCOPE_DEFAULT`` or ``INDEX_SCOPE_SOURCES``
            (00 §6). Determines which top-level folders are walked (REQ-IDX-04).

    Returns:
        A list of ``(folder_name, ParsedNote)`` tuples in deterministic (folder,
        sorted-path) order. ``folder_name`` is the top-level lifecycle folder.
    """
    results: list[tuple[str, ParsedNote]] = []
    root = vault_root()
    for folder in scope:
        base = root / folder
        if not base.is_dir():
            continue
        for path in sorted(base.rglob("*.md")):
            if path.name == "README.md":      # per-folder docs are not notes
                continue
            try:
                results.append((folder, parse_note(path)))
            except OSError as exc:
                results.append(
                    (folder, ParsedNote(path=str(path), parse_error=f"unreadable: {exc}"))
                )
    return results


def _file_sha256(path: Path) -> str:
    """Return the SHA-256 hex digest of a file's raw bytes (REQ-IDX-03 freshness signal).

    Hashes the file content (not the parsed note) so any byte change — frontmatter or body —
    is detected. Read in binary in chunks so large notes do not load wholly into memory.

    Args:
        path: The note file to hash.

    Returns:
        The lowercase hex SHA-256 digest string.

    Raises:
        OSError: If the file cannot be read. Callers treat a read failure as a
            skip-with-warning, never an abort (00 §7).
    """
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _delimit(tags: list[str]) -> str:
    """Return tags in the delimiter-bounded membership form ``|t1|t2|`` (00 §6, TAG_DELIM).

    Used for both ``manifest.tags`` and ``manifest.theme``. The leading/trailing ``TAG_DELIM``
    let the recall query test exact membership with ``LIKE '%|' || tag || '|%'`` so
    ``--tag theme/memory`` matches ``theme/memory`` but NEVER ``theme/memory-v2``. An empty
    list yields ``""`` (not ``"|"``) so the LIKE never spuriously matches.

    Args:
        tags: A list of tag strings (already de-quoted by ``parse_note``).

    Returns:
        ``""`` if empty, else ``TAG_DELIM + TAG_DELIM.join(tags) + TAG_DELIM``.
    """
    if not tags:
        return ""
    return TAG_DELIM + TAG_DELIM.join(tags) + TAG_DELIM


def _created_str(note: ParsedNote) -> str | None:
    """Return the frontmatter ``created`` value as a string, or None (seed-age decay, spec 03 §5).

    Non-string/empty values normalize to None.
    """
    raw = note.frontmatter.get("created")
    return raw if isinstance(raw, str) and raw.strip() else None


def _build_index_row(
    folder: str,
    note: ParsedNote,
    *,
    sha256: str,
    mtime: float,
    size: int,
) -> IndexRow:
    """Build the manifest ``IndexRow`` (00 §3) for one parsed, in-scope note.

    Derives every ``manifest`` column from the ``ParsedNote`` using reused helpers and the
    00 §2 accessors. ``tags``/``theme`` are stored delimiter-bounded (00 §6) for exact
    ``--tag`` membership. ``excluded`` is True iff the note is secret-tier (REQ-IDX-05);
    such a row is tracked here but its body/title/tags are NEVER written to ``notes_fts``
    (enforced by ``_index_one``). A note with absent/empty/ill-typed ``tags:`` yields
    ``tags=""``/``theme=""``/``status=None`` via ``ParsedNote.tags``/``_first_status`` —
    no crash, never matches ``--tag``.

    Args:
        folder: The top-level lifecycle folder from ``_indexable_notes`` (e.g. ``"notes"``).
        note: A successfully parsed note (``parse_error is None`` — the caller filtered).
        sha256: Precomputed content hash (``_file_sha256``).
        mtime: ``st_mtime`` of the file (stat fast-path key).
        size: ``st_size`` of the file (stat fast-path key).

    Returns:
        A fully-populated ``IndexRow`` (00 §3). ``path`` is repo-relative via ``_display_path``.
    """
    tags = note.tags
    sensitivity = _note_sensitivity(note)
    return IndexRow(
        path=_display_path(note.path),
        sha256=sha256,
        mtime=mtime,
        size=size,
        folder=folder,
        note_type=note.note_type,
        status=_first_status(note),
        tags=_delimit(tags),
        theme=_delimit([t for t in tags if t.startswith("theme/")]),
        created=_created_str(note),
        title=extract_h1(note.body),
        sensitivity=sensitivity,
        conflicts_with=_note_conflicts_with(note),
        excluded=(sensitivity == "secret"),
    )


def _fts_tag_text(delimited_tags: str) -> str:
    """Convert the delimiter-bounded manifest tag form to space-joined text for the free-text
    ``notes_fts.tags`` column (so tag words contribute to MATCH). ``"|a|b|"`` -> ``"a b"``;
    ``""`` -> ``""``."""
    return " ".join(t for t in delimited_tags.split(TAG_DELIM) if t)


def _index_one(conn: sqlite3.Connection, row: IndexRow, body: str) -> None:
    """Upsert one note: write its manifest row, and its notes_fts row UNLESS excluded.

    This is the ONLY place a ``notes_fts`` row is created, so the secret-exclusion invariant
    (REQ-IDX-05/REQ-SEC-02: secret content is never searchable) is enforced at one chokepoint.
    The DELETE-before-INSERT on ``notes_fts`` covers the transition where a previously-open
    note is later marked secret.

    Args:
        conn: The open index connection.
        row: The built ``IndexRow`` (§3.3).
        body: The note body text to index in ``notes_fts.body`` — passed separately so an
            excluded note's body is never carried into the ``notes_fts`` INSERT.

    Raises:
        sqlite3.Error: Propagated to ``_refresh_index`` (a SQL fault is an index fault ->
            IndexError_ at the boundary, not a per-note skip).
    """
    conn.execute(
        "INSERT INTO manifest(path, sha256, mtime, size, folder, type, status, tags, theme, "
        "created, title, sensitivity, conflicts_with, excluded) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
        "ON CONFLICT(path) DO UPDATE SET "
        "sha256=excluded.sha256, mtime=excluded.mtime, size=excluded.size, folder=excluded.folder, "
        "type=excluded.type, status=excluded.status, tags=excluded.tags, theme=excluded.theme, "
        "created=excluded.created, title=excluded.title, sensitivity=excluded.sensitivity, "
        "conflicts_with=excluded.conflicts_with, excluded=excluded.excluded",
        (row.path, row.sha256, row.mtime, row.size, row.folder, row.note_type, row.status,
         row.tags, row.theme, row.created, row.title, row.sensitivity, row.conflicts_with,
         int(row.excluded)),
    )
    conn.execute("DELETE FROM notes_fts WHERE path = ?", (row.path,))
    if not row.excluded:
        conn.execute(
            "INSERT INTO notes_fts(path, title, tags, body) VALUES(?,?,?,?)",
            (row.path, row.title or "", _fts_tag_text(row.tags), body),
        )


def _count_exempt_on_disk(scope: tuple[str, ...]) -> int:
    """Count *.md notes under sources/maps the current scope did NOT walk (REQ-OBS-02).

    Returns 0 when the exempt folders ARE in scope. Otherwise counts non-README ``*.md``
    under each ``EXEMPT_FOLDERS`` folder for the transparency footer. Read-only; never
    indexes them. Bounded directory walk (REQ-PERF-01, documented per-recall cost).
    """
    if set(EXEMPT_FOLDERS).issubset(set(scope)):
        return 0
    root = vault_root()
    n = 0
    for folder in EXEMPT_FOLDERS:
        base = root / folder
        if base.is_dir():
            n += sum(1 for p in base.rglob("*.md") if p.name != "README.md")
    return n


def _normalize_query_for_hash(query: str | None) -> str | None:
    """Normalize a query for stable hashing: lowercase + whitespace-collapse (02 §5).

    Returns None for a None/empty/whitespace-only query (filter-only recall has no query to
    hash — ``AuditRecord.q_sha256`` is then None, 00 §3). Normalization makes repeated queries
    correlate (same hash) without the plaintext ever touching disk.
    """
    if query is None:
        return None
    norm = " ".join(query.split()).lower()
    return norm or None


def _audit(op: str, query: str | None, hits: int, scope: tuple[str, ...]) -> None:
    """Append one hashed ``AuditRecord`` JSONL line to ``_audit_path()`` (REQ-OBS-01, 02 §5).

    Builds and serializes one ``AuditRecord`` (00 §3): ``ts`` (ISO-8601 UTC), ``op`` (one of
    "recall"|"index"|"eval"|"mcp-recall"), ``q_sha256`` (SHA-256 hex of the normalized query, or None for
    query-less ops such as index/eval), ``hits`` (result count), ``scope`` (the active scope
    tuple, serialized as a list). **Never writes the plaintext query or any note content**
    (REQ-OBS-01 / REQ-SEC-02). Calls ``_rotate_audit()`` first so the file stays bounded.

    Audit is best-effort observability: an ``OSError`` writing the log is caught and warned to
    stderr — it MUST NOT fail the recall/index/eval operation, and there is no network call
    anywhere (REQ-SEC-01).

    Args:
        op: "recall" | "index" | "eval" | "mcp-recall" (free-form str; not runtime-validated).
        query: The raw user query (recall), or None (index/eval / filter-only recall). Hashed,
            never stored verbatim.
        hits: Result/notes/criteria count, recorded as given.
        scope: The active scope tuple (00 §6) for the operation.
    """
    norm = _normalize_query_for_hash(query)
    q_sha = hashlib.sha256(norm.encode("utf-8")).hexdigest() if norm is not None else None
    record = AuditRecord(
        ts=datetime.datetime.now(datetime.timezone.utc).isoformat(),
        op=op,
        q_sha256=q_sha,
        hits=hits,
        scope=scope,
    )
    payload = {
        "ts": record.ts,
        "op": record.op,
        "q_sha256": record.q_sha256,
        "hits": record.hits,
        "scope": list(record.scope),
    }
    try:
        _rotate_audit()
        with _audit_path().open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(payload, ensure_ascii=False) + "\n")
    except OSError as exc:                       # observability is best-effort
        print(f"warning: could not write audit log: {exc}", file=sys.stderr)


def _rotate_audit() -> None:
    """Bound ``audit.log`` to the most-recent ``AUDIT_KEEP_LINES`` lines when it exceeds
    ``AUDIT_MAX_BYTES`` (00 §6, REQ-OBS-01 bounded-growth).

    If the file does not exist or is under ``AUDIT_MAX_BYTES``, returns immediately (the common
    path — a stat only). On overflow, reads all lines, keeps the last ``AUDIT_KEEP_LINES``, and
    rewrites the file atomically (write a sibling temp file then ``os.replace``) so a crash
    mid-rotation never corrupts the log. Per C-5 the concurrent read-modify-write race is out of
    scope (a lost line is non-fatal). Local-only, no egress.
    """
    path = _audit_path()
    try:
        if not path.exists() or path.stat().st_size <= AUDIT_MAX_BYTES:
            return
        lines = path.read_text(encoding="utf-8").splitlines()
        kept = lines[-AUDIT_KEEP_LINES:]
        tmp = path.with_suffix(".log.tmp")
        tmp.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
        os.replace(tmp, path)
    except OSError as exc:
        print(f"warning: could not rotate audit log: {exc}", file=sys.stderr)


def _embed_text(title: str | None, body: str) -> str:
    """Build the whole-note embedding input ``title + "\\n" + body`` (03 §3.2, tech-spec §3.4).

    Pre-trimmed to a generous char budget so a runaway body never bloats the tokenizer; the
    pinned model (semantic.py) still applies its own EMBED_MAX_TOKENS token truncation. A note
    with no H1 (title is None) embeds the body alone.

    Args:
        title: The note H1 (IndexRow.title / manifest.title), or None.
        body: The raw note body (ParsedNote.body) — the SAME body _index_one writes to notes_fts.

    Returns:
        The truncated ``"<title>\\n<body>"`` text fed to semantic.embed_texts.
    """
    text = f"{title}\n{body}" if title else body
    return text[:_EMBED_CHAR_BUDGET]


def _missing_embedding(conn: sqlite3.Connection, rel: str) -> bool:
    """True iff this in-scope note has a manifest row but no embeddings row (needs (re)embed, 03 §4.1)."""
    return conn.execute(
        "SELECT 1 FROM embeddings WHERE path = ? LIMIT 1", (rel,)
    ).fetchone() is None


def prior_title(conn: sqlite3.Connection, rel: str) -> str | None:
    """Return manifest.title for an unchanged note AS-IS, including None (never '') (03 §4.1).

    Equals extract_h1(body) — the same value the §3.1 path passes — so the back-filled vector
    is byte-identical to the original embed for the same body. Coercing a NULL title to '' here
    would embed ``"\\n<body>"`` vs. ``<body>`` — different vectors for the same note.
    """
    row = conn.execute("SELECT title FROM manifest WHERE path = ?", (rel,)).fetchone()
    return row["title"] if row is not None else None


def _refresh_embeddings(
    conn: sqlite3.Connection,
    *,
    changed_texts: list[tuple[str, str]],
    deleted_paths: list[str],
) -> None:
    """Reconcile the ``embeddings`` table against the notes ``_refresh_index`` re-indexed (03 §3.3).

    Writes one L2-normalized vector per CHANGED non-secret in-scope note (the set already
    secret-/scope-filtered by the caller, §3.1 — this function adds NO row a note is not
    entitled to) and deletes rows for vanished/out-of-scope notes. Called once at the end of
    ``_refresh_index`` over the SAME ``scope`` (REQ-IDX-04). Warm steady-state (empty
    ``changed_texts`` and ``deleted_paths``) does ZERO embedding work (REQ-PERF-01).

    Degradation (REQ-DEGRADE-01, REQ-PERF-02): if ``semantic`` is None or not available, the
    function SKIPS all embedding work and returns — the lexical index has already been built by
    the caller, so recall still works (degraded to lexical). Per-note/per-batch embed failure is
    warned-and-skipped (00 §7). This function NEVER raises to the caller.

    Args:
        conn: The open index connection (caller commits).
        changed_texts: ``(rel_path, embed_text)`` for each non-secret note (re)indexed this run.
        deleted_paths: rel-paths whose manifest/notes_fts rows the caller already deleted.
    """
    # 1. Prune vanished/out-of-scope/now-secret rows in lockstep with notes_fts.
    for rel in deleted_paths:
        conn.execute("DELETE FROM embeddings WHERE path = ?", (rel,))

    if not changed_texts:
        return                                      # nothing re-indexed → no embed work (PERF-01)

    # 2. Degradation gate — the lexical index is already built; embedding is best-effort.
    if semantic is None or not semantic.is_available():     # 00 §1.1 seam + spec 02 gate
        print("warning: semantic embeddings unavailable — index built lexical-only "
              "(recall will degrade to lexical)", file=sys.stderr)
        return                                      # REQ-DEGRADE-01 / REQ-PERF-02 — never blocks

    # 3. Batched embed + upsert (REQ-PERF-02).
    for start in range(0, len(changed_texts), _EMBED_BATCH_SIZE):
        batch = changed_texts[start:start + _EMBED_BATCH_SIZE]
        paths = [p for p, _ in batch]
        texts = [t for _, t in batch]
        try:
            vectors = semantic.embed_texts(texts)   # (len(batch), EMBED_DIM) float32, normalized
        except semantic.SemanticUnavailableError as exc:
            # Mid-build model loss → skip the rest, keep the lexical index (00 §7, REQ-DEGRADE-01).
            print(f"warning: embedding batch failed, skipping remaining notes: {exc}",
                  file=sys.stderr)
            return
        for rel, vec in zip(paths, vectors):
            try:
                blob = semantic.vector_to_blob(vec)  # 00 §4/§5 — validates float32/contiguous
            except (ValueError, TypeError) as exc:
                print(f"warning: skipping embedding for {rel}: {exc}", file=sys.stderr)
                continue                            # per-note skip; still lexically recallable
            conn.execute(
                "INSERT INTO embeddings(path, model_id, dim, vector) VALUES(?,?,?,?) "
                "ON CONFLICT(path) DO UPDATE SET "
                "model_id=excluded.model_id, dim=excluded.dim, vector=excluded.vector",
                (rel, semantic.MODEL_ID, semantic.EMBED_DIM, blob),
            )


def _embeddings_pin_ok(conn: sqlite3.Connection) -> bool:
    """Return True iff the stored embeddings all match the pinned model/dim (03 §4, REQ-MAINT-01).

    Returns True for an empty/absent table (nothing to mismatch — a fresh build fills it) and
    for ``semantic is None`` (the lexical store is untouched, not a pin failure). A single
    mismatching row means the whole table was built under a different model and is a stale
    vector space; the caller forces a rebuild (00 §4 pin-guard invariant).
    """
    if semantic is None:
        return True
    row = conn.execute(
        "SELECT 1 FROM embeddings WHERE model_id != ? OR dim != ? LIMIT 1",
        (semantic.MODEL_ID, semantic.EMBED_DIM),
    ).fetchone()
    return row is None


def _load_embedding_matrix(
    conn: sqlite3.Connection,
    scope: tuple[str, ...],
) -> tuple["object | None", list[str]]:
    """Assemble the secret-filtered, in-scope embedding matrix for the cosine scan (03 §5, spec 04 §2).

    Joins ``embeddings`` against ``manifest`` with the SAME two-layer secret guard as the
    lexical query path (``m.excluded = 0 AND (sensitivity IS NULL OR sensitivity != 'secret')``
    — REQ-SEC-02 defense-in-depth, SC-4) and restricts to the requested ``scope`` folders
    (REQ-IDX-04 parity), so a vector is loaded ONLY for a note that is also lexically visible.
    BLOBs are handed to ``semantic.matrix_from_blobs`` (numpy stays in semantic.py); corrupt
    blobs are skipped-with-warning there (00 §7).

    Returns ``(matrix, paths)`` with ``paths[i]`` labelling ``matrix[i]`` (``N == 0`` valid), or
    ``(None, [])`` when ``semantic is None`` (defensive — the caller treats None as "no semantic
    candidates" and degrades to lexical, REQ-DEGRADE-01).
    """
    if semantic is None:                            # no numpy/EMBED_DIM available → empty
        return None, []

    placeholders = ",".join("?" for _ in scope)
    rows = conn.execute(
        f"SELECT e.path AS path, e.vector AS vector "
        f"FROM embeddings e JOIN manifest m ON m.path = e.path "
        f"WHERE m.excluded = 0 "
        f"  AND (m.sensitivity IS NULL OR m.sensitivity != 'secret') "   # SC-4 defense-in-depth
        f"  AND m.folder IN ({placeholders}) "                            # REQ-IDX-04 scope parity
        f"ORDER BY e.path",
        tuple(scope),
    ).fetchall()

    # memory.py reads the BLOBs (stdlib) but never touches numpy — the float32 reconstruction +
    # stacking is delegated to semantic.matrix_from_blobs (00 §5), which returns the matrix and
    # the indices it kept (corrupt/wrong-length blobs dropped with a warning, 00 §7).
    blobs = [r["vector"] for r in rows]
    row_paths = [r["path"] for r in rows]
    matrix, kept = semantic.matrix_from_blobs(blobs)        # 00 §5 — numpy lives in semantic.py
    paths = [row_paths[i] for i in kept]
    return matrix, paths                                    # matrix is (0, EMBED_DIM) when kept == []


def _refresh_index(conn: sqlite3.Connection, scope: tuple[str, ...]) -> IndexStats:
    """Reconcile the index against the vault and return transparency counters (REQ-IDX-03).

    Content-hash is authoritative; a stat (mtime+size) fast-path is the default-on
    REQ-SCALE-01 optimization. Inserts/updates changed notes, deletes manifest+notes_fts
    rows for vanished/out-of-scope files, and returns ``IndexStats`` (00 §3). Per-note
    read/parse failures are skipped-with-stderr-warning, never raised (00 §7).

    Args:
        conn: An open index connection (from ``_open_index``).
        scope: The requested scope — ``INDEX_SCOPE_DEFAULT`` or ``INDEX_SCOPE_SOURCES`` (00 §6).

    Returns:
        ``IndexStats`` (00 §3) for the OBS-02 footer and ``index --status``.

    Raises:
        IndexError_: A SQL-layer fault (not a per-note parse error).
    """
    refreshed = deleted = skipped_secret = 0
    walked = _indexable_notes(scope)
    on_disk: set[str] = set()
    changed: list[tuple[str, str]] = []     # (rel_path, embed_text) for (re)embedded notes (03 §3.1)

    for folder, note in walked:
        if note.parse_error is not None:
            print(f"warning: skipping unparseable note: {note.path} "
                  f"({note.parse_error})", file=sys.stderr)
            continue
        rel = _display_path(note.path)
        on_disk.add(rel)
        try:
            st = Path(note.path).stat()
        except OSError as exc:
            print(f"warning: skipping unreadable note: {note.path} ({exc})", file=sys.stderr)
            on_disk.discard(rel)
            continue
        prior = conn.execute(
            "SELECT sha256, mtime, size FROM manifest WHERE path = ?", (rel,)
        ).fetchone()
        if prior is not None and prior["mtime"] == st.st_mtime and prior["size"] == st.st_size:
            continue                                   # stat fast-path: unchanged
        try:
            digest = _file_sha256(Path(note.path))
        except OSError as exc:
            print(f"warning: skipping unreadable note: {note.path} ({exc})", file=sys.stderr)
            on_disk.discard(rel)
            continue
        if prior is not None and prior["sha256"] == digest:
            # content identical; only mtime/size drifted — refresh stat keys, no re-index
            conn.execute("UPDATE manifest SET mtime = ?, size = ? WHERE path = ?",
                         (st.st_mtime, st.st_size, rel))
            # ...BUT re-embed if the vector is missing (pin-clear, first build after a degraded
            # run, etc.) and the note is embeddable (not secret) — 03 §4.1 back-fill.
            if _note_sensitivity(note) != "secret" and _missing_embedding(conn, rel):
                changed.append((rel, _embed_text(prior_title(conn, rel), note.body)))
            continue
        row = _build_index_row(folder, note, sha256=digest, mtime=st.st_mtime, size=st.st_size)
        if row.excluded:
            skipped_secret += 1
        _index_one(conn, row, note.body)
        refreshed += 1
        if not row.excluded:                        # mirror the _index_one secret gate (03 §3.1)
            changed.append((row.path, _embed_text(row.title, note.body)))

    # Removed (and out-of-scope pruning): manifest paths no longer on the in-scope disk set.
    stored_paths = [r["path"] for r in conn.execute("SELECT path FROM manifest").fetchall()]
    deleted_paths: list[str] = []
    for rel in stored_paths:
        if rel not in on_disk:
            conn.execute("DELETE FROM manifest WHERE path = ?", (rel,))
            conn.execute("DELETE FROM notes_fts WHERE path = ?", (rel,))
            deleted_paths.append(rel)
            deleted += 1

    # Embeddings refresh over the SAME scope, only the changed/vanished set (03 §3.1, REQ-IDX-03).
    _refresh_embeddings(conn, changed_texts=changed, deleted_paths=deleted_paths)

    _meta_set(conn, "built_at", repr(time.time()))
    _meta_set(conn, "scope", TAG_DELIM.join(scope))
    conn.commit()

    indexed = conn.execute("SELECT COUNT(*) AS n FROM notes_fts").fetchone()["n"]
    skipped_exempt = _count_exempt_on_disk(scope)
    built_at = float(_meta_get(conn, "built_at") or "0.0")
    return IndexStats(
        indexed=indexed, refreshed=refreshed, deleted=deleted,
        skipped_exempt=skipped_exempt, skipped_secret=skipped_secret,
        built_at=built_at, scope=scope,
    )


def _sanitize_match(query: str) -> str:
    """Turn a free-text query into a safe FTS5 MATCH expression (spec 03 §4).

    Splits on whitespace and wraps EACH token as a quoted FTS5 string literal
    (``"tok"``), doubling any embedded double-quote per FTS5 string rules. Quoting
    neutralizes every FTS5 operator (AND/OR/NOT, NEAR, column filters ``:``, prefix
    ``*``, parentheses, ``-``), so arbitrary user punctuation is treated as literal
    search terms and can NEVER raise ``sqlite3.OperationalError``. Tokens are joined
    by a space (implicit AND-of-terms).

    Returns ``""`` for an empty/whitespace query; the caller (``_fts_search``) then
    OMITS the MATCH clause entirely (filter-only mode, spec 03 §8) rather than
    passing an empty MATCH (which FTS5 rejects).

    Args:
        query: the raw positional QUERY string (may be empty/whitespace/punctuation).

    Returns:
        An FTS5 MATCH expression (e.g. ``'"routing" "policy"'``), or ``""`` when the
        query has no tokens.
    """
    tokens = query.split()                     # whitespace split; drops empty tokens
    if not tokens:
        return ""
    quoted = ['"' + t.replace('"', '""') + '"' for t in tokens]
    # OR-of-terms: bm25 ranks by how many/how strongly terms match, so a
    # natural-language query surfaces the most relevant notes instead of
    # requiring every word to co-occur (volatile token grammar, spec 03 §4).
    return " OR ".join(quoted)


# notes_fts column order (00 §4 DDL): 0=path[UNINDEXED], 1=title, 2=tags, 3=body.
# snippet() over the body column => column index 3 (C-7: verified against the live FTS5
# build at implementation; sqlite.org/fts5.html).
_FTS_BODY_COL = 3

# The recall join SQL (tech-spec §3.2). Two assembled forms: the MATCH clause and the
# bm25/snippet columns are present iff the query is non-empty. Every filter value is a
# BOUND parameter (no string interpolation, REQ-SEC-03). The secret floor
# (excluded=0 AND sensitivity != 'secret') is the query-time half of the two-layer SC-3
# defense (REQ-SEC-02) — a secret note can never surface even if somehow indexed.
_FTS_SNIPPET_EXPR = "snippet(notes_fts, " + str(_FTS_BODY_COL) + ", '«', '»', '…', 12)"

_FTS_SEARCH_SQL_MATCH = (
    "SELECT m.path, "
    "bm25(notes_fts) AS score, "
    + _FTS_SNIPPET_EXPR + " AS snippet, "
    "m.title, m.type, m.status, m.created, m.tags, m.theme, m.conflicts_with "
    "FROM notes_fts f JOIN manifest m ON m.path = f.path "
    "WHERE notes_fts MATCH :match "
    "AND m.excluded = 0 "
    "AND (m.sensitivity IS NULL OR m.sensitivity != 'secret') "
    "AND (:type IS NULL OR m.type = :type) "
    "AND (:status IS NULL OR m.status = :status) "
    "AND (:tag IS NULL OR m.tags LIKE '%|' || :tag || '|%')"
)

_FTS_SEARCH_SQL_NOMATCH = (
    "SELECT m.path, "
    "0.0 AS score, "
    "'' AS snippet, "
    "m.title, m.type, m.status, m.created, m.tags, m.theme, m.conflicts_with "
    "FROM notes_fts f JOIN manifest m ON m.path = f.path "
    "WHERE m.excluded = 0 "
    "AND (m.sensitivity IS NULL OR m.sensitivity != 'secret') "
    "AND (:type IS NULL OR m.type = :type) "
    "AND (:status IS NULL OR m.status = :status) "
    "AND (:tag IS NULL OR m.tags LIKE '%|' || :tag || '|%')"
)


def _fts_search(conn: sqlite3.Connection, q: RecallQuery) -> list["Hit"]:
    """Run the recall query: FTS5 MATCH joined to manifest filter predicates (spec 03 §3).

    Builds the candidate set per tech-spec §3.2. When ``q.query`` is empty/whitespace
    the MATCH clause is OMITTED entirely (filter-only list mode, spec 03 §8). A non-empty
    query is run through ``_sanitize_match`` (§4) first, so user punctuation can never raise
    ``sqlite3.OperationalError``; as a backstop, a MATCH that still errors is caught and
    returns ``[]`` (no crash, REQ-RECALL-05).

    The WHERE clause enforces the two-layer secret filter (REQ-SEC-02/SC-3,
    defense-in-depth): ``m.excluded = 0 AND (m.sensitivity IS NULL OR m.sensitivity !=
    'secret')`` — a secret note can never surface even if somehow indexed. Filter
    predicates use bound parameters only (no interpolation).

    Args:
        conn: open index connection (spec 02 §2).
        q: the parsed RecallQuery (00 §3).

    Returns:
        list[Hit] — one per surviving row, UNRANKED, carrying bm25 + the manifest
        metadata the ranker (§5) and conflict detector (spec 04) need. Empty list on
        no match or a caught MATCH error.
    """
    match = _sanitize_match(q.query or "")
    params = {
        "type": q.note_type,
        "status": q.status,
        "tag": q.tag,
    }
    if match:
        sql = _FTS_SEARCH_SQL_MATCH
        params["match"] = match
    else:
        sql = _FTS_SEARCH_SQL_NOMATCH

    try:
        rows = conn.execute(sql, params).fetchall()
    except sqlite3.OperationalError:
        return []                                  # malformed MATCH backstop -> no results

    hits: list[Hit] = []
    for r in rows:
        hits.append(
            Hit(
                path=r["path"],
                title=r["title"],
                snippet=r["snippet"] or "",
                note_type=r["type"],
                status=r["status"],
                created=r["created"],
                tags=r["tags"] or "",
                theme=r["theme"] or "",
                conflicts_with=r["conflicts_with"],
                bm25=float(r["score"]),
            )
        )
    return hits


def _status_weight(status: str | None) -> float:
    """Return the freshness rank multiplier for a status tag (spec 03 §5, REQ-QUAL-01).

    Looks up ``STATUS_WEIGHTS`` (00 §6): stable/open=1.0, developing=0.8, seed=0.6,
    archived=0.3. An unknown or absent status returns ``DEFAULT_STATUS_WEIGHT`` (0.6) —
    conservative, treats it like a working-tier note.

    Args:
        status: the note's first status/* tag (00 IndexRow.status), or None.

    Returns:
        The multiplier in (0, 1]. Current notes thus outrank superseded ones, so a
        status/archived hit never outranks the status/stable note that superseded it at
        equal relevance (REQ-QUAL-01 / SC-5a).
    """
    if status is None:
        return DEFAULT_STATUS_WEIGHT
    return STATUS_WEIGHTS.get(status, DEFAULT_STATUS_WEIGHT)


def _seed_age_penalty(
    status: str | None, created: str | None
) -> tuple[float, tuple[str, ...]]:
    """Compute the seed-decay demotion + [aged] marker for a note (spec 03 §5, REQ-QUAL-03).

    A working-tier note (``status == "status/seed"``) whose age exceeds
    ``SEED_DECAY_DAYS`` (00 §6, default 30) is DEMOTED (a large fixed penalty) and tagged
    ``MARKER_AGED``, so unbounded undistilled seeds stop ranking as if durable. The ranker
    then HIDES aged hits unless ``--include-aged``. Non-seed notes and fresh seeds incur no
    penalty and no marker.

    Age = ``datetime.date.today() - date.fromisoformat(created)``. A malformed/absent
    ``created`` yields NO penalty (treated as undated => not provably aged; conservative,
    never wrongly hides a note).

    Args:
        status: the note's first status/* tag, or None.
        created: frontmatter ``created`` (YYYY-MM-DD), or None.

    Returns:
        ``(penalty, markers)``: ``(0.0, ())`` for non-aged notes, or
        ``(SEED_AGE_PENALTY, (MARKER_AGED,))`` for an aged seed.
    """
    if status != "status/seed" or not created:
        return 0.0, ()
    try:
        age_days = (
            datetime.date.today() - datetime.date.fromisoformat(created)
        ).days
    except ValueError:
        return 0.0, ()                  # unparsable created => not provably aged
    if age_days > SEED_DECAY_DAYS:
        return SEED_AGE_PENALTY, (MARKER_AGED,)
    return 0.0, ()


def _rank_hits(
    hits: list["Hit"],
    q: RecallQuery,
    *,
    relevance_by_path: "dict[str, float] | None" = None,
) -> list["RankedHit"]:
    """Score, mark, filter, and sort the FTS candidate set (spec 03 §5, tech-spec §3.6).

    For each Hit::

        relevance        = -hit.bm25                         (higher == better)
        weight           = _status_weight(hit.status)        (freshness, REQ-QUAL-01)
        penalty, markers = _seed_age_penalty(hit.status, hit.created)  (retention, REQ-QUAL-03)
        score            = relevance * weight - penalty
        markers         += (MARKER_STALE,) if status == "status/archived"  (REQ-QUAL-01)

    Relevance source (spec 04 §4.1): UNCHANGED for the lexical-only path — when
    ``relevance_by_path is None``, relevance == ``-hit.bm25`` exactly as Phase 1
    (byte-for-byte). When the fusion pass supplies ``relevance_by_path`` (path -> fused
    RRF score), THAT value replaces ``-bm25`` as the relevance term; everything else
    (status weight, seed-age penalty, [stale]/[aged] markers, aged-hide, tiebreak sort)
    is identical.

    C-7 (bm25 sign): SQLite's ``bm25()`` returns LOWER == more relevant, so ``-bm25``
    makes higher == better. A more-relevant hit (smaller raw bm25) thus ranks first.

    Empty-query mode (``q.query`` is None): ``hit.bm25`` is 0.0 for every row (§3), so
    relevance is uniform and ranking is BY STATUS WEIGHT ONLY (current-over-stale ordering
    still holds).

    Retention filter (REQ-QUAL-03): a hit that earned ``MARKER_AGED`` is EXCLUDED unless
    ``q.include_aged`` is True (then kept, demoted, and shown with [aged]). Aged exclusion
    happens AFTER scoring so the marker is known.

    Sort: DESCENDING by score (most relevant first, REQ-RECALL-01). Ties broken by
    ``created`` DESCENDING (newer first — a freshness signal so a low-IDF/zero-relevance
    term does not degenerate to alphabetical order), then path ASCENDING for determinism.

    Args:
        hits: raw candidates from ``_fts_search`` (§3), unranked.
        q: the RecallQuery (only ``q.include_aged`` consulted here; filters were already
           applied in SQL).

    Returns:
        list[RankedHit], descending by score. Markers do NOT yet include conflict flags —
        those are appended by ``_detect_conflicts`` (spec 04) downstream.
    """
    ranked: list[RankedHit] = []
    for h in hits:
        if relevance_by_path is not None:
            relevance = relevance_by_path[h.path]   # FUSED RRF score (descending == better)
        else:
            relevance = -h.bm25                      # Phase-1 lexical (unchanged)
        weight = _status_weight(h.status)
        penalty, age_markers = _seed_age_penalty(h.status, h.created)
        score = relevance * weight - penalty
        markers = list(age_markers)
        if h.status == "status/archived":
            markers.append(MARKER_STALE)
        if MARKER_AGED in markers and not q.include_aged:
            continue                                # hidden by default (REQ-QUAL-03)
        ranked.append(RankedHit(hit=h, score=score, markers=tuple(markers)))
    # Stable multi-key sort (apply least-significant first): path asc, then
    # created desc (newer first), then score desc — so score dominates, recency
    # breaks score ties, and path is the final deterministic tiebreak.
    ranked.sort(key=lambda r: r.hit.path)
    ranked.sort(key=lambda r: (r.hit.created or ""), reverse=True)
    ranked.sort(key=lambda r: r.score, reverse=True)
    return ranked


# --------------------------------------------------------------------------- #
# Conflict detection (spec 04) — deterministic floor + advisory heuristic.
# --------------------------------------------------------------------------- #

_CLAIM_LINE_RE = re.compile(r"(?im)^\s*(claim|decision)\s*:\s*(?P<value>.+?)\s*$")
_NEG_PREFIXES = ("not-", "no-", "never-")
# Opposition-cue tightening: the "differing claims" arm fires only when the two claim values
# share a leading subject of at least this many tokens (a common slug prefix) and
# then diverge — so opposing claims must be about the SAME proposition. This is the
# precision guard that keeps a co-tagged note whose claim is about a *different*
# proposition (spec 05 §4.4 note 5) from being false-flagged (spec 04 §3.4).
_OPPOSITION_MIN_SUBJECT_TOKENS = 2


def _resolve_conflict_hit(target: str, ranked: list["RankedHit"]) -> "RankedHit | None":
    """Resolve a ``conflicts-with`` target to a hit in the current result set (spec 04 §2.2).

    Deterministic, case/punctuation-insensitive via ``slug`` (L452). The target is
    matched against each hit by, in order: ``slug(hit.title)`` then the slugged filename
    stem of ``hit.path``. The title pass runs fully before the stem pass so a canonical
    H1/slug match always wins. Returns the first match in result order, or ``None`` when
    the target is not co-returned (then no pair is formed). Never raises.
    """
    if not target or not target.strip():
        return None
    want = slug(target)
    if not want:
        return None
    for rh in ranked:
        title = rh.hit.title or ""
        if title and slug(title) == want:
            return rh
    for rh in ranked:
        stem = rh.hit.path.rsplit("/", 1)[-1]
        if stem.endswith(".md"):
            stem = stem[:-3]
        if slug(stem) == want:
            return rh
    return None


def _is_durable_tier(hit: "Hit") -> bool:
    """True iff the hit is durable-tier and eligible for the conflict heuristic (spec 04 §3.1).

    Durable-tier == in ``knowledge/notes/`` AND status is ``status/stable`` or
    ``status/open``. Everything else (inbox/archive/exempt folders; seed/developing/
    archived status) is excluded to bound false positives (tech-spec §3.7).
    """
    return hit.path.startswith("knowledge/notes/") and hit.status in (
        "status/stable", "status/open",
    )


def _shared_topic(a: "Hit", b: "Hit") -> bool:
    """True iff two hits share a ``theme/*`` tag (spec 04 §3.2).

    v1 is theme-only; the ``up:``/MOC arm is deferred (no ``up`` field on Hit/manifest).
    """
    themes_a = {t for t in a.theme.split(TAG_DELIM) if t.startswith("theme/")}
    themes_b = {t for t in b.theme.split(TAG_DELIM) if t.startswith("theme/")}
    return bool(themes_a & themes_b)


def _body_of(hit: "Hit") -> str:
    """Re-read a note's body read-only for the conflict heuristic (spec 04 §3.3, option ii).

    The body is indexed in ``notes_fts.body`` but is not carried on ``Hit``; for the
    bounded set of durable-tier shared-topic pairs we re-read it from disk via
    ``parse_note(repo_root() / hit.path).body``. Read-only (REQ-SEC-03); never raises —
    a missing/unparseable note yields ``""`` so the heuristic simply does not fire.
    """
    try:
        return parse_note(repo_root() / hit.path).body or ""
    except Exception:
        return ""


def _claim_value(body: str) -> "str | None":
    """Return the slug-normalized value of the first ``claim:``/``decision:`` body line (spec 04 §3.3).

    Grammar (v1): a line ``claim: <value>`` or ``decision: <value>`` (case-insensitive
    key); the first such line wins. The value is slug-normalized so cosmetic differences
    (case, punctuation, spacing) do not register as opposition. Returns ``None`` if absent.
    """
    m = _CLAIM_LINE_RE.search(body)
    if not m:
        return None
    return slug(m.group("value")) or None


def _opposition_cue(a_claim: "str | None", b_claim: "str | None") -> bool:
    """True iff two notes' claim/decision values oppose (spec 04 §3.3). Both must be present.

    Opposition == differing non-None slug-normalized claim values, OR one value is the
    negation-prefixed form of the other. Cosmetic-only differences do NOT count.
    """
    if not a_claim or not b_claim:
        return False
    if a_claim == b_claim:
        return False
    # Negation arm (looser, higher-risk — gated behind durable+shared-topic upstream).
    for p in _NEG_PREFIXES:
        if a_claim == p + b_claim or b_claim == p + a_claim:
            return True
    # Structured arm (tightened): require a shared leading subject (common slug
    # token prefix) that then diverges — the two claims assert opposing values about
    # the SAME proposition. A pair whose claims are about different propositions
    # (no shared subject prefix) is NOT opposition (spec 04 §3.4 precision guard).
    a_tokens = a_claim.split("-")
    b_tokens = b_claim.split("-")
    common = 0
    for x, y in zip(a_tokens, b_tokens):
        if x != y:
            break
        common += 1
    return (
        common >= _OPPOSITION_MIN_SUBJECT_TOKENS
        and common < min(len(a_tokens), len(b_tokens))
    )


def _detect_conflicts(ranked: list["RankedHit"]) -> list["RankedHit"]:
    """Flag contradictory notes within a ranked result set (spec 04, REQ-QUAL-02, SC-5b).

    Two layers run over the SAME result set, never reordering, dropping, or merging hits:

      • Explicit floor (DETERMINISTIC): for every co-returned pair linked by a
        ``conflicts-with`` wikilink (either direction), add MARKER_CONFLICT to BOTH. This
        is the layer the eval's pass/fail relies on (REQ-EVAL-02).
      • Heuristic (ADVISORY): among DURABLE-tier hits only, co-returned pairs sharing a
        ``theme/*`` topic AND carrying an opposition cue get MARKER_POSSIBLE_CONFLICT on
        BOTH. Best-effort; never a basis for eval pass/fail.

    Returns a new list, same length and order, with only ``markers`` extended (frozen
    dataclass → ``dataclasses.replace``). Existing [stale]/[aged] markers are preserved.
    Never raises (REQ-RECALL-05 posture).
    """
    floor_flagged: set[int] = set()
    for i, rh in enumerate(ranked):
        target = rh.hit.conflicts_with
        if not target:
            continue
        other = _resolve_conflict_hit(target, ranked)
        if other is None or other is rh:        # not co-returned, or self-link → no pair
            continue
        floor_flagged.add(i)
        floor_flagged.add(ranked.index(other))  # BOTH members — bidirectional effect

    heuristic_flagged: set[int] = set()
    durable = [(i, rh) for i, rh in enumerate(ranked) if _is_durable_tier(rh.hit)]
    claims: dict[int, "str | None"] = {}
    for x in range(len(durable)):
        i, ra = durable[x]
        for y in range(x + 1, len(durable)):
            j, rb = durable[y]
            if not _shared_topic(ra.hit, rb.hit):
                continue
            if i not in claims:
                claims[i] = _claim_value(_body_of(ra.hit))
            if j not in claims:
                claims[j] = _claim_value(_body_of(rb.hit))
            if _opposition_cue(claims[i], claims[j]):
                heuristic_flagged.add(i)
                heuristic_flagged.add(j)         # BOTH members (REQ-QUAL-02)

    out: list[RankedHit] = []
    for i, rh in enumerate(ranked):
        new_markers: list[str] = list(rh.markers)
        if i in floor_flagged and MARKER_CONFLICT not in new_markers:
            new_markers.append(MARKER_CONFLICT)
        if i in heuristic_flagged and MARKER_POSSIBLE_CONFLICT not in new_markers:
            new_markers.append(MARKER_POSSIBLE_CONFLICT)
        out.append(replace(rh, markers=tuple(new_markers)))
    return out


# --- Output layer (spec 03 §6/§7): snippet + human/json renderers ---

# Glyph rendering for RankedHit.markers (spec 03 §6.1 table). The raw MARKER_*
# values (00 §6) are the stable machine contract; these are the human glyphs only.
_MARKER_GLYPHS = {
    MARKER_STALE: "[stale]",
    MARKER_AGED: "[aged]",
    MARKER_CONFLICT: "⚠ conflict",
    MARKER_POSSIBLE_CONFLICT: "⚠ possible conflict",
}


def _render_markers(markers: tuple[str, ...]) -> str:
    """Render a hit's markers as a space-joined glyph string (spec 03 §6.1)."""
    glyphs = [_MARKER_GLYPHS[m] for m in markers if m in _MARKER_GLYPHS]
    return " ".join(glyphs)


def _to_recall_results(
    ranked: list["RankedHit"],
    origins: "dict[str, Origin]",
) -> list["RecallResult"]:
    """Project the post-fusion, post-conflict RankedHit list to RecallResult (spec 04 §6, 00 §2).

    The SINGLE place the 9-key contract is materialized (used by both recall() and --json) so
    the importable and CLI outputs are identical (SC-7). The eight inherited keys are
    byte-for-byte the fts5-recall projection; ``origin`` is the one additive key (defaults to
    "lexical" for any path missing from ``origins`` — a ranked hit always has an origin).
    """
    results: list[RecallResult] = []
    for rh in ranked:
        h = rh.hit
        results.append({
            "path": h.path,
            "title": h.title,
            "snippet": h.snippet,
            "type": h.note_type,
            "status": h.status,
            "created": h.created,
            "score": rh.score,
            "markers": list(rh.markers),
            "origin": origins.get(h.path, "lexical"),
        })
    return results


def _render_results_human(
    results: list["RecallResult"],
    stats: IndexStats,
    semantic_used: bool,
) -> None:
    """Print cited RecallResult hits to stdout + transparency footer to stderr (spec 04 §6/§8).

    Per hit (REQ-RECALL-02 — path + H1 title + matched snippet)::

        {path}  — {title}  [{status}]{markers}
            {snippet}

    Status renders as today ('?' when absent — parity with the old cmd_recall).
    On no match, prints ``no results`` to STDERR (nothing to stdout, so a piped
    consumer sees clean/empty stdout; recall still exits 0, REQ-RECALL-05).

    The transparency footer (REQ-OBS-02) + the semantic-used/degraded notice
    (REQ-DEGRADE-02, SC-8) always go to STDERR (keeps stdout pipe-clean).
    """
    for r in results:
        title = r["title"] or "?"
        markers = _render_markers(tuple(r["markers"]))
        header = f"{r['path']}  — {title}  [{r['status'] or '?'}]"
        if markers:
            header += f" {markers}"
        print(header)
        if r["snippet"]:
            print(f"    {r['snippet']}")

    if not results:
        print("no results", file=sys.stderr)

    _print_footer(stats, semantic_used=semantic_used)


def _print_footer(stats: IndexStats, *, semantic_used: "bool | None" = None) -> None:
    """Write the OBS-02 transparency footer to stderr (spec 03 §6.1, spec 04 §8).

    ``semantic_used`` defaults to None so non-recall callers (index --status) are unaffected —
    the index-freshness footer line is UNCHANGED (byte-for-byte). When ``semantic_used`` is not
    None, an adjacent line states whether semantic recall ran or degraded (REQ-DEGRADE-02, SC-8).
    """
    scope = ",".join(stats.scope)
    footer = (
        f"index: {stats.indexed} notes "
        f"(refreshed {stats.refreshed}, removed {stats.deleted}); "
        f"skipped {stats.skipped_exempt} exempt, {stats.skipped_secret} secret; "
        f"scope={scope}"
    )
    print(footer, file=sys.stderr)
    if semantic_used is True:
        print("recall: semantic recall on (fused with lexical)", file=sys.stderr)
    elif semantic_used is False:
        print(
            "recall: semantic recall unavailable — lexical-only results",
            file=sys.stderr,
        )


def _render_results_json(results: list["RecallResult"]) -> None:
    """Print the 9-key RecallResult array to stdout (spec 04 §6, REQ-RECALL-04).

    Each element carries EXACTLY the nine-key machine contract (00 §2): the eight inherited
    fts5-recall keys ``{path, title, snippet, type, status, created, score, markers}`` plus
    ``origin``. ``markers`` is the list of raw MARKER_* values (NOT the rendered glyphs).
    No-match prints ``[]`` (REQ-RECALL-05). The footer is NOT emitted here so stdout stays
    valid JSON.
    """
    print(json.dumps(results, ensure_ascii=False))


def _rebuild_index(conn: sqlite3.Connection, scope: tuple[str, ...]) -> IndexStats:
    """Full rebuild: drop and recreate both tables, then index every in-scope note (REQ-IDX-02).

    Implements ``index --rebuild`` and the auto-rebuild-once recovery (tech-spec §7,
    REQ-SCALE-01). ``_drop_schema`` then ``_create_schema`` (re-establishing
    ``schema_version``), then delegates to ``_refresh_index`` against the empty store — every
    note is "new", so all are (re)indexed and secret notes are excluded afresh (REQ-IDX-05).

    Args:
        conn: Open index connection.
        scope: The scope to index (00 §6).

    Returns:
        ``IndexStats`` for the freshly-built store.
    """
    _drop_schema(conn)
    _create_schema(conn)
    _meta_set(conn, "schema_version", str(SCHEMA_VERSION))
    conn.commit()
    return _refresh_index(conn, scope)


def _open_index_or_rebuild() -> sqlite3.Connection:
    """Open the index, auto-rebuilding **once** on corruption (REQ-SCALE-01, tech-spec §7).

    The shared open path for ``cmd_index``/``cmd_recall``/``cmd_eval``. Tries ``_open_index()``;
    if it raises ``IndexError_`` from a *corrupt* store, the disposable DB file (REQ-IDX-02) is
    deleted and ``_open_index()`` is retried **once** against the now-absent path — which
    recreates an empty, schema-current store. If the single retry still raises ``IndexError_``,
    it propagates to the command boundary → exit ``1``. ``IndexUnavailableError`` (FTS5-missing
    host) is NOT corruption and is never retried.

    NOTE: the handler ordering is load-bearing — ``IndexUnavailableError`` *subclasses*
    ``IndexError_`` (00 §7), so it MUST be caught and re-raised before the corruption branch,
    or an FTS5-missing host would have its DB wrongly deleted and reopened.
    """
    try:
        return _open_index()
    except IndexUnavailableError:
        raise                                       # FTS5 missing — not corruption, never retried
    except IndexError_:
        _index_path().unlink(missing_ok=True)       # discard corrupt, disposable DB (REQ-IDX-02)
        return _open_index()                        # fresh empty store; IndexError_ here → exit 1


def _read_stats(conn: sqlite3.Connection, requested_scope: tuple[str, ...]) -> IndexStats:
    """Build ``IndexStats`` from the CURRENT store WITHOUT refreshing (``index --status``).

    refreshed/deleted are 0 (this run indexed nothing). indexed = COUNT(notes_fts);
    skipped_secret = COUNT(manifest WHERE excluded=1); skipped_exempt =
    ``_count_exempt_on_disk(stored_scope)``; built_at = ``meta.built_at`` (0.0 if never built);
    scope = the STORED ``meta.scope`` (what is actually indexed), not the requested one —
    REQ-OBS-02 reports reality.
    """
    indexed = conn.execute("SELECT COUNT(*) AS n FROM notes_fts").fetchone()["n"]
    secret = conn.execute(
        "SELECT COUNT(*) AS n FROM manifest WHERE excluded = 1"
    ).fetchone()["n"]
    stored_scope_raw = _meta_get(conn, "scope")
    stored_scope = tuple(stored_scope_raw.split(TAG_DELIM)) if stored_scope_raw else requested_scope
    built_at = float(_meta_get(conn, "built_at") or "0.0")
    return IndexStats(
        indexed=indexed, refreshed=0, deleted=0,
        skipped_exempt=_count_exempt_on_disk(stored_scope), skipped_secret=secret,
        built_at=built_at, scope=stored_scope,
    )


def _print_index_status(stats: IndexStats) -> None:
    """Print the human freshness summary to stdout (REQ-OBS-02).

    The ``(refreshed N, removed M this run)`` parenthetical on the ``built:`` line is printed
    ONLY when this invocation actually refreshed/removed something — it is OMITTED when
    ``stats.refreshed == 0 and stats.deleted == 0`` (e.g. the read-only ``index --status``
    path), so it never implies a refresh ran. ``built_at == 0.0`` (never built) prints
    ``built: never``.
    """
    print(f"index: {stats.indexed} notes indexed  (scope: {','.join(stats.scope)})")
    if stats.built_at <= 0.0:
        built_line = "built: never"
    else:
        ts = datetime.datetime.fromtimestamp(
            stats.built_at, datetime.timezone.utc
        ).strftime("%Y-%m-%dT%H:%M:%SZ")
        built_line = f"built: {ts}"
    if stats.refreshed or stats.deleted:
        built_line += f"  (refreshed {stats.refreshed}, removed {stats.deleted} this run)"
    print(built_line)
    print(
        f"skipped: {stats.skipped_exempt} exempt (sources/maps), "
        f"{stats.skipped_secret} secret (sensitivity:secret)"
    )


def cmd_index(args: argparse.Namespace) -> int:
    """Manage the derived FTS5 index store (REQ-IDX-01/02/03, REQ-OBS-02).

    Modes (``--status`` short-circuits before any write):
        * ``--status``: report freshness ONLY (read-only ``_read_stats`` — no refresh/rebuild),
          print the summary, exit 0; does not audit.
        * ``--rebuild``: full rebuild via ``_rebuild_index`` (drop+recreate+reindex).
        * default: incremental ``_refresh_index``.

    ``scope`` is ``INDEX_SCOPE_SOURCES`` if ``--include-sources`` else ``INDEX_SCOPE_DEFAULT``
    (00 §6, REQ-IDX-04). Records one audit line (op="index") on the write paths only.

    Returns:
        0 on success; 1 on ``IndexError_`` / ``IndexUnavailableError`` (mapped at the boundary).
    """
    scope = INDEX_SCOPE_SOURCES if args.include_sources else INDEX_SCOPE_DEFAULT
    try:
        conn = _open_index_or_rebuild()           # open; one auto-rebuild on corruption (§6.1)
    except IndexUnavailableError as exc:           # FTS5-missing host — unrecoverable
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except IndexError_ as exc:                      # corruption survived the single rebuild
        print(f"error: {exc}", file=sys.stderr)
        return 1
    try:
        if args.status:
            stats = _read_stats(conn, scope)          # read-only, no refresh (REQ-OBS-02)
            _print_index_status(stats)
            return 0
        if args.rebuild:
            stats = _rebuild_index(conn, scope)
        else:
            stats = _refresh_index(conn, scope)
        _print_index_status(stats)
        _audit("index", None, stats.indexed, scope)   # 02 §5 — hashed audit (query None for index)
        return 0
    except IndexError_ as exc:
        # Open-time corruption already got its one auto-rebuild in _open_index_or_rebuild;
        # an IndexError_ here is a mid-write/refresh SQL failure → report and fail (REQ-SCALE-01).
        print(f"error: {exc}", file=sys.stderr)
        return 1
    finally:
        conn.close()


# --- eval (SC-2 Phase-2 gate — spec 05 §2/§3) ---

# Assertion fields that make a case meaningful (05 §2.3). A case with none of
# these present is a malformed dataset (EvalDatasetError, 00 §7).
_EXPECTED_ASSERTIONS = (
    "expect_contains", "expect_order", "expect_top",
    "expect_markers", "expect_snippet_contains",
)
_FAILURE_ASSERTIONS = (
    "must_not_contain", "must_not_top", "must_flag_if_present", "must_not_marker",
)


def _eval_dataset_path() -> Path:
    """Resolve the eval dataset path (sibling of this module, 05 §3.1)."""
    return Path(__file__).resolve().parent / "recall_eval.json"


def _recall_for_case(conn: sqlite3.Connection, case: dict) -> list["RankedHit"]:
    """Run one eval case through the SAME recall pipeline as cmd_recall (05 §3.2).

    Builds a RecallQuery from ``case["query"]`` + ``case.get("filters")`` (with
    --status normalized via the reused _normalize_status), then runs the SAME
    fused pipeline cmd_recall uses: _fts_search + _semantic_search -> _rrf_fuse
    -> _rank_hits (RRF relevance) -> _detect_conflicts — never a re-implementation.
    ``include_sources`` is always False (the eval
    asserts default scope); ``include_aged`` honors an optional per-case flag
    (the retention recoverable-variant, 05 §4.7).
    """
    filters = case.get("filters") or {}
    status = filters.get("status")
    q = RecallQuery(
        query=(case.get("query") or None),
        tag=filters.get("tag"),
        note_type=filters.get("type"),
        status=(_normalize_status(status) if status else None),
        as_json=False,
        include_sources=False,
        include_aged=bool(case.get("include_aged", False)),
    )
    lexical = _fts_search(conn, q)
    semantic_hits, _ = _semantic_search(conn, q)            # ([], False) when degraded (04 §7)
    fusion = _rrf_fuse(lexical, semantic_hits, conn, q)     # FusionResult (04 §3)
    # Run the SAME fused pipeline cmd_recall uses (05 §6a): RRF score is the relevance term,
    # status weight / seed-age penalty / markers apply on top. Lexical-only (degraded) preserves
    # the Phase-1 bm25 order because RRF is monotonic in lexical rank.
    relevance_by_path = {rh.hit.path: rh.score for rh in fusion.hits}
    ranked = _rank_hits(
        [rh.hit for rh in fusion.hits], q, relevance_by_path=relevance_by_path
    )
    return _detect_conflicts(ranked)


def _match_expected(case: dict, ranked: list["RankedHit"]) -> tuple[bool, str]:
    """Check an expected case against the ranked result set (05 §3.3).

    Reads only structure (path, ranked order, markers, snippet) — never prose.
    Returns ``(ok, why)``; ``why`` names the first failed field + offending path.
    """
    paths = [rh.hit.path for rh in ranked]
    pathset = set(paths)
    by_path = {rh.hit.path: rh for rh in ranked}

    for p in case.get("expect_contains", []):
        if p not in pathset:
            return False, f"expect_contains: missing {p}"

    order = case.get("expect_order")
    if order:
        it = iter(paths)
        for p in order:
            if not any(x == p for x in it):
                return False, f"expect_order: {p} out of order / missing"

    top = case.get("expect_top")
    if top is not None:
        if not ranked:
            return False, "expect_top: empty result set"
        if ranked[0].hit.path != top:
            return False, f"expect_top: got {ranked[0].hit.path}"

    for path, ms in (case.get("expect_markers") or {}).items():
        rh = by_path.get(path)
        if rh is None:
            return False, f"expect_markers: {path} not in result set"
        if not set(ms) <= set(rh.markers):
            return False, f"expect_markers: {path} missing {set(ms) - set(rh.markers)}"

    for path, sub in (case.get("expect_snippet_contains") or {}).items():
        rh = by_path.get(path)
        if rh is None:
            return False, f"expect_snippet_contains: {path} not in result set"
        if sub not in rh.hit.snippet:
            return False, f"expect_snippet_contains: {path} snippet lacks {sub!r}"

    return True, "ok"


def _match_failure(case: dict, ranked: list["RankedHit"]) -> tuple[bool, str]:
    """Check a failure case (a known failure mode is avoided) (05 §3.3)."""
    pathset = {rh.hit.path for rh in ranked}
    by_path = {rh.hit.path: rh for rh in ranked}

    for p in case.get("must_not_contain", []):
        if p in pathset:
            return False, f"must_not_contain: {p} present"

    top = case.get("must_not_top")
    if top is not None and ranked and ranked[0].hit.path == top:
        return False, f"must_not_top: {top} is #1"

    for path, ms in (case.get("must_flag_if_present") or {}).items():
        rh = by_path.get(path)
        if rh is not None and not set(ms) <= set(rh.markers):
            return False, f"must_flag_if_present: {path} missing {set(ms) - set(rh.markers)}"

    for path, ms in (case.get("must_not_marker") or {}).items():
        rh = by_path.get(path)
        if rh is not None and set(ms) & set(rh.markers):
            return False, f"must_not_marker: {path} carries {set(ms) & set(rh.markers)}"

    return True, "ok"


def _validate_eval_dataset(dataset: dict) -> None:
    """Raise EvalDatasetError for a malformed dataset (00 §7; 05 §2.2/§3.3).

    Three modes: (i) unsupported schema_version, (ii) a criteria key set that is
    not exactly the EVAL_CRITERIA set, (iii) a case with no assertion field.
    """
    if dataset.get("schema_version") != EVAL_SCHEMA_VERSION:
        raise EvalDatasetError(
            f"unsupported eval dataset schema_version: {dataset.get('schema_version')!r} "
            f"(expected {EVAL_SCHEMA_VERSION})"
        )
    criteria = dataset.get("criteria")
    if not isinstance(criteria, dict) or set(criteria) != set(EVAL_CRITERIA):
        raise EvalDatasetError(
            "criteria must be exactly the EVAL_CRITERIA keys (eight); got "
            f"{sorted(criteria) if isinstance(criteria, dict) else type(criteria).__name__}"
        )
    for crit in EVAL_CRITERIA:
        block = criteria[crit]
        for case in (block.get("expected") or []):
            if not any(k in case for k in _EXPECTED_ASSERTIONS):
                raise EvalDatasetError(
                    f"{crit}/expected case has no assertion field: query="
                    f"{case.get('query')!r}"
                )
        for case in (block.get("failure") or []):
            if not any(k in case for k in _FAILURE_ASSERTIONS):
                raise EvalDatasetError(
                    f"{crit}/failure case has no assertion field: query="
                    f"{case.get('query')!r}"
                )


def _run_eval(dataset: dict) -> list["CriterionResult"]:
    """Evaluate every criterion against live recall, one result each (05 §3.2).

    Validates the dataset (EvalDatasetError on the three malformed modes), opens
    the shared index path, refreshes against ``corpus_scope``, then runs every
    expected/failure case for each of the EVAL_CRITERIA (in fixed order)
    through the same pipeline cmd_recall uses. A criterion PASSES iff every
    expected case matched AND every failure case was avoided (REQ-EVAL-02).

    Returns:
        list[CriterionResult] of length len(EVAL_CRITERIA), in EVAL_CRITERIA order.
    """
    _validate_eval_dataset(dataset)
    criteria = dataset["criteria"]
    scope = tuple(dataset.get("corpus_scope") or INDEX_SCOPE_DEFAULT)

    conn = _open_index_or_rebuild()
    try:
        _refresh_index(conn, scope)
        results: list[CriterionResult] = []
        for crit in EVAL_CRITERIA:
            block = criteria[crit]
            failures: list[str] = []
            for case in (block.get("expected") or []):
                ok, why = _match_expected(case, _recall_for_case(conn, case))
                if not ok:
                    failures.append(f"expected/{case.get('query')!r}: {why}")
            for case in (block.get("failure") or []):
                ok, why = _match_failure(case, _recall_for_case(conn, case))
                if not ok:
                    failures.append(f"failure/{case.get('query')!r}: {why}")
            passed = not failures
            detail = "all cases ok" if passed else failures[0]
            results.append(CriterionResult(criterion=crit, passed=passed, detail=detail))
        return results
    finally:
        conn.close()


def _render_eval_human(results: list["CriterionResult"], passed: int, total: int) -> None:
    """Print per-criterion PASS/FAIL lines then the GATE line (last) (05 §3.4)."""
    for r in results:
        flag = "PASS" if r.passed else "FAIL"
        print(f"{flag}  {r.criterion:<16}{r.detail}")
    print(f"GATE: {passed}/{total}")


def _render_eval_json(results: list["CriterionResult"], passed: int, total: int) -> None:
    """Emit the {gate, passed, total, criteria} eval summary to stdout (05 §3.4)."""
    payload = {
        "gate": f"{passed}/{total}",
        "passed": passed,
        "total": total,
        "criteria": [
            {"criterion": r.criterion, "passed": r.passed, "detail": r.detail}
            for r in results
        ],
    }
    print(json.dumps(payload, indent=2))


def cmd_eval(args: argparse.Namespace) -> int:
    """Run the recall-quality eval set and report the Phase-2 gate (SC-2, 05 §3.1).

    Loads ``tools/recall_eval.json``, runs every case through the shipped recall
    pipeline, and prints per-criterion PASS/FAIL + ``GATE: n/8`` (or a --json
    summary). EvalDatasetError -> ``eval dataset error: {detail}`` on stderr +
    exit 1; IndexError_/IndexUnavailableError -> error + exit 1. Returns 0 iff
    all EVAL_CRITERIA pass (eight).

    The all-eight-pass requirement subsumes REQ-EVAL-02's two-part gate: (a) no
    regression on the Phase-1 seven criteria AND (b) the new ``semantic`` criterion
    meets baseline — both sets live in EVAL_CRITERIA, so 8/8 satisfies (a)+(b).
    """
    path = _eval_dataset_path()
    try:
        dataset = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        print(f"eval dataset error: cannot read {path}: {exc}", file=sys.stderr)
        return 1
    except json.JSONDecodeError as exc:
        print(f"eval dataset error: {exc}", file=sys.stderr)
        return 1

    try:
        results = _run_eval(dataset)
    except EvalDatasetError as exc:
        print(f"eval dataset error: {exc}", file=sys.stderr)
        return 1
    except IndexUnavailableError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    except IndexError_ as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1

    passed = sum(1 for r in results if r.passed)
    total = len(results)
    scope = tuple(dataset.get("corpus_scope") or INDEX_SCOPE_DEFAULT)

    if getattr(args, "json", False):
        _render_eval_json(results, passed, total)
    else:
        _render_eval_human(results, passed, total)

    _audit("eval", None, passed, scope)
    return 0 if passed == total else 1


# --- verify (SC-3, REQ-NFR-AGENT-01 — tech-spec §5.3, 00 §1.3) ---


def cmd_verify(args: argparse.Namespace) -> int:
    """Validate one note against the convention contract (SC-3, 00 §1.3).

    Exempt-folder notes (under ``sources/`` or ``maps/``) print ``exempt`` and
    exit 0. Otherwise runs the §1.3 convention checks, prints a ``✓``/``✗`` line per
    check (each ``✗`` tagged with its ViolationCode), and exits 1 if any
    violation was found, 0 if clean (SC-3 PASS).

    Args:
        args: Namespace with ``note_path`` (str): the path to the note to verify.

    Returns:
        Process exit code: ``0`` if exempt or zero violations; ``1`` if ≥1
        violation.
    """
    path = Path(args.note_path)
    result = verify_note(path)

    if result.exempt:
        print(f"exempt  {args.note_path}")
        return 0

    # Emit a line per §1.3 check in fixed order; violations carry their code.
    by_code = {v.code: v for v in result.violations}
    for code, label in _VERIFY_CHECK_ORDER:
        if code in by_code:
            print(f"✗ {label}  [{code}] {by_code[code].message}")
        else:
            print(f"✓ {label}")

    if result.violations:
        return 1
    return 0


# Fixed display order: (code, human label) per §1.3 check. Note checks #2 and #6
# each have two possible codes; only the one that fired is keyed in ``by_code``.
_VERIFY_CHECK_ORDER: tuple[tuple[str, str], ...] = (
    ("PARSE_ERROR", "frontmatter parses"),
    ("MISSING_TYPE", "type present"),
    ("BAD_TYPE", "type in enum"),
    ("MISSING_TAGS", "tags present"),
    ("NO_STATUS_TAG", "status/* tag present"),
    ("MISSING_CREATED", "created present"),
    ("NO_H1", "H1 title present"),
    ("SLUG_MISMATCH", "slug(H1) == filename"),
    ("FOLDER_STATUS", "folder ↔ status valid"),
)


def verify_note(path: Path) -> VerifyResult:
    """Run the SC-3 convention checks on one note (00 §1.3, pure function).

    This is the testable core of ``cmd_verify`` (the test suite asserts on the
    returned ``violations`` codes). It performs no I/O beyond parsing the note
    and computes exemption from the note's containing folder.

    Args:
        path: Path to the note. Its containing folder name (relative to the vault)
            determines exemption (``EXEMPT_FOLDERS``) and the ``FOLDER_STATUS``
            invariant.

    Returns:
        A ``VerifyResult`` (00 §6): ``exempt`` True for sources/maps notes
        (empty ``violations``); otherwise ``violations`` lists every failed check
        with its ViolationCode. ``result.passed`` is True iff exempt or zero
        violations.
    """
    folder = _lifecycle_folder(path)
    if folder in EXEMPT_FOLDERS:
        return VerifyResult(path=str(path), exempt=True, violations=[])

    violations: list[Violation] = []

    # --- Check #1: frontmatter parses (predicate #1) ---
    try:
        note = parse_note(path)
    except OSError as exc:
        return VerifyResult(
            path=str(path),
            exempt=False,
            violations=[Violation("PARSE_ERROR", f"cannot read note: {exc}")],
        )
    if note.parse_error is not None:
        violations.append(Violation("PARSE_ERROR", note.parse_error))
    elif not note.frontmatter:
        violations.append(
            Violation("PARSE_ERROR", "no frontmatter block found")
        )

    # If frontmatter is unusable, remaining field checks can't run meaningfully;
    # still check the H1/slug (independent of frontmatter) below.
    fm_ok = not any(v.code == "PARSE_ERROR" for v in violations)

    # --- Check #2: type present + in enum (predicate #2) ---
    if fm_ok:
        note_type = note.note_type
        if not note_type:
            violations.append(Violation("MISSING_TYPE", "`type` is absent or empty"))
        elif note_type not in NoteType._value2member_map_:
            violations.append(
                Violation("BAD_TYPE", f"`type: {note_type}` is not a valid NoteType")
            )

        # --- Check #3: tags present/non-empty (predicate #3) ---
        if not note.tags:
            violations.append(Violation("MISSING_TAGS", "`tags` is absent or empty"))
        else:
            # --- Check #4: ≥1 status/* tag (predicate #4) ---
            status_tags = [t for t in note.tags if t.startswith("status/")]
            if not status_tags:
                violations.append(
                    Violation("NO_STATUS_TAG", "no `status/*` tag present")
                )
            else:
                # --- Check #7: folder ↔ status invariant (predicate #7) ---
                allowed = FOLDER_STATUS.get(folder, frozenset())
                illegal = [t for t in status_tags if t not in allowed]
                if illegal:
                    violations.append(
                        Violation(
                            "FOLDER_STATUS",
                            f"status {illegal} not allowed in folder '{folder}' "
                            f"(allowed: {sorted(allowed)})",
                        )
                    )

        # --- Check #5: created present/non-empty (predicate #5) ---
        created = note.frontmatter.get("created")
        if not (isinstance(created, str) and created.strip()):
            violations.append(
                Violation("MISSING_CREATED", "`created` is absent or empty")
            )

    # --- Check #6: H1 present + slug(H1) == filename (predicate #6) ---
    # Parsed body is available even when frontmatter failed (parser is total).
    body = note.body if fm_ok or note.body else _safe_body(path)
    h1 = extract_h1(body)
    if h1 is None:
        violations.append(Violation("NO_H1", "no H1 (`# Title`) heading found"))
    else:
        expected = path.stem  # filename without ".md"
        if slug(h1) != expected:
            violations.append(
                Violation(
                    "SLUG_MISMATCH",
                    f"slug(H1)='{slug(h1)}' != filename '{expected}'",
                )
            )

    return VerifyResult(path=str(path), exempt=False, violations=violations)


def _lifecycle_folder(path: Path) -> str:
    """Return the note's vault-relative top-level folder name.

    Used to decide exemption (``EXEMPT_FOLDERS``) and the ``FOLDER_STATUS``
    invariant. The folder is the path component immediately under ``knowledge/``
    (e.g. ``inbox``, ``notes``, ``archive``, ``sources``, ``maps``). When the path
    is not under the vault root, the immediate parent directory name is used as a
    best effort (so a note passed by relative path still resolves its folder).

    ``verify`` is contractually defined for notes inside ``knowledge/``; for paths
    outside ``vault_root()``, folder classification is best-effort by parent-directory
    name. The SC-3 procedure requires the note to be placed in a lifecycle folder,
    closing this gap for agent-produced captures.

    Args:
        path: The note path (absolute or relative).

    Returns:
        The folder name string (e.g. ``"inbox"``).
    """
    resolved = path.resolve()
    try:
        rel = resolved.relative_to(vault_root())
        return rel.parts[0] if rel.parts else ""
    except ValueError:
        return path.parent.name


def _safe_body(path: Path) -> str:
    """Read the file body defensively for the H1 check when parsing failed.

    Args:
        path: The note path.

    Returns:
        The whole file text, or an empty string if it cannot be read.
    """
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return ""


# --- Argparse wiring & entry point ---


def build_parser() -> argparse.ArgumentParser:
    """Build the top-level argparse parser with capture/recall/index/eval/verify subparsers.

    Returns:
        The configured ``ArgumentParser``. Each subparser sets a ``func`` default
        pointing at its handler (``cmd_capture`` / ``cmd_recall`` / ``cmd_index`` /
        ``cmd_eval`` / ``cmd_verify``).
    """
    parser = argparse.ArgumentParser(
        prog="memory.py",
        description="Minimal capture/recall/verify glue for the paios vault.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    # --- capture ---
    p_cap = sub.add_parser("capture", help="write a canonical note into knowledge/inbox/")
    p_cap.add_argument(
        "--type",
        required=True,
        choices=[t.value for t in NoteType],  # source|concept|question|capture
        help="note archetype (NoteType enum)",
    )
    p_cap.add_argument("--title", required=True, help="note title (becomes the H1 + slug)")
    p_cap.add_argument("--tags", help="comma-separated extra tags (e.g. theme/memory)")
    p_cap.add_argument("--source", help='provenance wikilink, e.g. "[[aois-deep-research-gpt]]"')
    p_cap.add_argument("--up", help='parent-MOC wikilink, e.g. "[[Some MOC]]"')
    p_cap.add_argument("--stdin", action="store_true", help="read body from stdin")
    p_cap.add_argument("body", nargs="*", help="positional body text (joined with spaces)")
    p_cap.set_defaults(func=cmd_capture)

    # --- recall ---
    p_rec = sub.add_parser("recall", help="search the vault and list ranked, cited notes")
    p_rec.add_argument("query", nargs="?", help="full-text query (empty == filter-only list)")
    p_rec.add_argument("--tag", help="require this exact tag")
    p_rec.add_argument("--type", help="require this exact type")
    p_rec.add_argument("--status", help="require this status (e.g. status/seed or seed)")
    p_rec.add_argument("--json", action="store_true", help="emit the RankedHit JSON projection")
    p_rec.add_argument(
        "--include-sources",
        action="store_true",
        help="also search the exempt sources/ and maps/ folders",
    )
    p_rec.add_argument(
        "--include-aged",
        action="store_true",
        help="surface aged seed notes that are hidden by default",
    )
    p_rec.set_defaults(func=cmd_recall)

    # --- index ---
    p_idx = sub.add_parser("index", help="build/refresh the derived FTS5 index store")
    p_idx.add_argument(
        "--rebuild", action="store_true", help="drop and rebuild the index from scratch"
    )
    p_idx.add_argument(
        "--status", action="store_true", help="report freshness only (no refresh/rebuild)"
    )
    p_idx.add_argument(
        "--include-sources",
        action="store_true",
        help="also index the exempt sources/ and maps/ folders",
    )
    p_idx.set_defaults(func=cmd_index)

    # --- eval ---
    p_eval = sub.add_parser("eval", help="run the recall-quality eval gate (SC-2)")
    p_eval.add_argument(
        "--json", action="store_true", help="emit the {gate,passed,total,criteria} JSON summary"
    )
    p_eval.set_defaults(func=cmd_eval)

    # --- verify ---
    p_ver = sub.add_parser("verify", help="check a note against the convention (SC-3)")
    p_ver.add_argument("note_path", help="path to the note to verify")
    p_ver.set_defaults(func=cmd_verify)

    return parser


def main(argv: list[str] | None = None) -> int:
    """Parse arguments and dispatch to the selected subcommand.

    Args:
        argv: Argument vector excluding the program name; defaults to ``sys.argv[1:]``.

    Returns:
        The subcommand's process exit code (0/1; argparse exits 2 directly on
        usage errors before this returns).
    """
    # Ensure UTF-8 stdio so glyphs like ✓/⚠ render on platforms whose console
    # defaults to a legacy code page (e.g. Windows cp1252). No-op on POSIX.
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            try:
                reconfigure(encoding="utf-8")
            except (ValueError, OSError):
                pass

    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    sys.exit(main())
