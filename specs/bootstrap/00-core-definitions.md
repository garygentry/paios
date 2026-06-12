# 00 — Core Definitions

> Feature: `bootstrap` · Based on PRD v3, tech-spec v2 · Forge implementation spec
>
> This document defines the **shared contract** every other bootstrap spec binds to.
> Unlike a typical code feature, bootstrap's "type system" is primarily the **convention
> contract** — the frontmatter schema, tag taxonomy, folder↔status invariant, filename
> rule, and sensitivity tiers — that both AI agents and the `tools/memory.py` glue depend
> on (tech-spec §2.2). The second half defines the internal Python data types and the
> error/exit-code taxonomy for the one executable artifact.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-MEM-02 | Hand-usable memory conventions (schema, templates, tagging, recall) | 1, 2, 3, 4 |
| REQ-MEM-04 | Conventions serve all three domains, specialized to none | 2.3 |
| REQ-SCAF-02 | Conventions written down, human + machine legible, stable paths | 1, 2, 3, 4 |
| REQ-NFR-AGENT-01 | One authoritative home per rule; unambiguous, parseable | 1, 8 |
| REQ-SEC-01 | Data-sensitivity posture stated (3 tiers); negative-memory floor | 5 |
| REQ-MEM-05 | Negative-memory class (`secret`) defined as never-persist floor | 5 |
| SC-3 | Required-field predicate for the agent-actionable done bar | 1.3, 6, 7 |
| REQ-GLUE-01 | Internal data types backing capture/recall/verify | 6 |
| REQ-GLUE-02 | Exit-code taxonomy for one-command runnable glue | 7 |

## 1. The Convention Contract (overview)

The convention contract is the **single durable interface** of bootstrap. It is authored
canonically in `knowledge/CONVENTIONS.md` (see `03-knowledge-conventions.md`), summarized
for agents in `AGENTS.md` (see `01-architecture-layout.md`), and enforced for lifecycle
notes by `tools/memory.py verify` (see `02-memory-cli.md`). This document is the
**normative reference** for the contract's shape; the authored docs must not contradict it
(REQ-NFR-AGENT-01: exactly one authoritative home per rule — and where a rule is restated
for humans/agents, the restatement must match this definition verbatim in meaning).

The contract has five parts:

1. **Frontmatter schema** (§2) — the YAML header every lifecycle note carries.
2. **Tag taxonomy** (§2.2) — the closed set of `type`, `status/*`, and open `theme/*` tags.
3. **Folder↔status invariant** (§3) — which `status/*` tags are legal in which folder.
4. **Filename / identity rule** (§4) — `filename == slug(H1 title) + ".md"`.
5. **Sensitivity tiers** (§5) — the documented (un-enforced) privacy posture.

### 1.1 Lifecycle folders vs. exempt folders

The contract's enforced surface is the three **lifecycle folders**:

```
knowledge/inbox/     knowledge/notes/     knowledge/archive/
```

Two folders are **exempt** from the schema/invariant/filename checks (tech-spec §4.1/§4.3):

```
knowledge/sources/   knowledge/maps/
```

Exempt rationale: relocated research reports carry no frontmatter, and legacy MOC/source
titles may contain spaces or emoji. `verify` reports `exempt` (exit 0) for any note under
an exempt folder rather than flagging violations. Because `capture` always writes into a
lifecycle folder (`inbox/`), the SC-3 agent-capture check is never affected by exemption.

**Folder READMEs** (`knowledge/inbox/README.md`, `knowledge/notes/README.md`,
`knowledge/archive/README.md`) carry `tags: [folder-readme]` and no `type:` or `status/*`
fields. They are **never passed to `verify`** — they are structural scaffold, not lifecycle
notes. Running `verify` on a folder README would emit false violations; this is expected
and irrelevant. The SC-3 CI check (`meta/sc3-check.md`) must not glob these files.

### 1.2 Term definitions used throughout this suite

These terms are defined here once and used by all later docs. The user-facing glossary is
`meta/glossary.md` (REQ-SCAF-07, see `05-meta-foundation-roadmap.md`); this subsection is
the spec-internal precise meaning.

- **Lifecycle note** — a Markdown file under a lifecycle folder (§1.1) subject to the
  required-field predicate (§1.3).
- **Required core** — the three frontmatter fields every lifecycle note must carry:
  `type`, `tags`, `created`.
- **Identity** — a note's stable handle = its filename (no separate `id:` field, §4).
- **Conformant note** — a lifecycle note that satisfies the §1.3 predicate.

### 1.3 The SC-3 required-field predicate (normative)

A lifecycle note is **conformant** (SC-3 PASS for that note) if and only if **all** hold:

1. The file begins with a parseable frontmatter block (`---\n … \n---`).
2. `type` is present, non-empty, and ∈ `NoteType` enum (§2.1).
3. `tags` is present and non-empty.
4. `tags` contains **≥1** `status/*` tag (§2.2).
5. `created` is present and non-empty (a `YYYY-MM-DD` string, §2.1).
6. The note has an H1 heading (`# …`) and `slug(H1) == <filename without .md>` (§4).
7. The note's folder admits its `status/*` tag under the §3 invariant.

This predicate is the machine-checkable form of the PRD's fixed SC-3 pass/fail bar
(PRD §8 SC-3). `tools/memory.py verify` implements exactly these checks (§6, §7,
`02-memory-cli.md` §5.3). Notes under exempt folders (§1.1) are out of scope for this
predicate.

## 2. Frontmatter Schema (REQ-MEM-02, SC-3)

### 2.1 Schema (unified, keyed by `type`)

One schema spans all note types. The **required core** is small; everything else is
optional. The title is the H1 heading (§4), **not** a frontmatter field — avoiding
duplicate identity, the same anti-duplication rationale that rejects a `tier:` field (§3).

```yaml
---
# ---- REQUIRED CORE ----
type:     <source | concept | question | capture>   # NoteType enum
tags:     [<type-tag>, status/<...>, theme/<topic>...]  # ≥1 status/* required
created:  <YYYY-MM-DD>                                # ISO date, capture writes today
# ---- OPTIONAL ----
up:        "[[Parent MOC]]"            # hierarchy / MOC link
source:    "[[aois-deep-research-…]]"  # provenance link to a source note/report
source-url:                            # external URL when applicable
# ---- SOURCE NOTES ALSO USE (all optional) ----
source-kind:    # report | paper | article | video | transcript
author:
date-published:
date-ingested:
raw-file:       # e.g. "[[reports/My Report.pdf]]"
---
# <Note Title>     # H1 heading == filename slug (§4) — the note's identity
```

**Field reference:**

| Field | Required | Type | Meaning |
|-------|----------|------|---------|
| `type` | yes | enum `NoteType` | Note archetype; drives template + (loosely) which optional fields apply. |
| `tags` | yes | list of strings | Must include exactly one type tag and ≥1 `status/*`; may include `theme/*`. |
| `created` | yes | `YYYY-MM-DD` | Creation date. `capture` sets today; hand-authored notes fill manually. |
| `up` | no | wikilink | Parent MOC / hierarchy link. |
| `source` | no | wikilink | Provenance link to a source note or relocated report. |
| `source-url` | no | URL string | External URL for the source. |
| `source-kind` | no | enum-ish string | `report\|paper\|article\|video\|transcript` (source notes). |
| `author`, `date-published`, `date-ingested`, `raw-file` | no | string/wikilink | Source-note provenance detail. |

`NoteType` enum (closed set): `source`, `concept`, `question`, `capture`.

> **Note:** the legacy MOC/vision notes use type tags `moc` and `vision` (§2.2). Those
> notes live in exempt folders (`maps/`, `archive/`) and are **not** governed by the
> `NoteType` enum or the §1.3 predicate.

### 2.2 Tag taxonomy (REQ-MEM-02)

Three tag families. The first two are **closed sets**; `theme/*` is **open**.

- **Type tags** (closed, one per note): `source`, `concept`, `question`, `capture`.
  Legacy/exempt: `moc`, `vision`, `folder-readme`.
- **Status tags** (closed, ≥1 per lifecycle note): `status/seed`, `status/developing`,
  `status/stable`, `status/open`, `status/archived`.
- **Theme tags** (open, optional, ≥0): `theme/<topic>` — e.g. `theme/memory`,
  `theme/agents`, `theme/work`, `theme/personal`. The topic space is free.

### 2.3 Domain neutrality (REQ-MEM-04)

No field, note type, folder, or status tag is specialized to any one of the three domains
(coding, work, personal). **Domain is expressed only via optional `theme/*` tags**, which
span all three. `knowledge/CONVENTIONS.md` states this property explicitly and lists at
least one example `theme/*` tag per domain (e.g. `theme/agents` for coding, `theme/work`,
`theme/personal`) so the neutrality is concrete, not asserted (see
`03-knowledge-conventions.md`).

## 3. Folder ↔ Status Invariant (REQ-MEM-02; enforced by `verify`)

The three memory tiers map onto folders; the fine-grained lifecycle onto `status/*` tags.
There is **no separate `tier:` field** (it would duplicate the folder and can desync).

| Tier (report model) | Folder | Allowed `status/*` |
|---|---|---|
| working  | `knowledge/inbox/`   | `status/seed` |
| durable  | `knowledge/notes/`   | `status/developing`, `status/stable`, `status/open` |
| archival | `knowledge/archive/` | `status/archived` |
| — (exempt) | `knowledge/sources/`, `knowledge/maps/` | **exempt** (not checked) |

`status/open` is admitted in `notes/` because question notes are durable. The
**capture → distill → recall lifecycle** (REQ-MEM-01) traverses these:

```
capture → inbox/ (status/seed)
        → distill: promote to notes/, bump status (developing → stable)
        → age: move to archive/ (status/archived)
recall  → by hand: Obsidian tag/text search + MOC traversal + wikilink following
        → automated: memory.py recall  (02-memory-cli.md §4)
```

The invariant is enforced by `verify` on lifecycle folders only (check #7 of §1.3).

## 4. Filename / Identity Rule (REQ-MEM-02, SC-3)

**Filename = `slug(H1 title) + ".md"`.** The note's title is its H1 heading — not a
frontmatter field. The filename is the note's stable identity; wikilinks reference it by
name (Obsidian-native). There is **no `id:` field** and no uniqueness ledger to maintain.

### 4.1 `slug()` (normative algorithm)

```
slug(title):
  1. lowercase the title
  2. replace every run of non-alphanumeric characters with a single "-"
  3. strip leading/trailing "-"
```

The same `slug()` is implemented once in `tools/memory.py` (§6) and used by both `capture`
(to derive the output filename from `--title`) and `verify` (to check `slug(H1) ==
filename`). Authored-by-hand notes must satisfy `slug(H1) == filename` to pass `verify`.

**Worked examples** (these are normative test vectors; `06-testing-strategy.md` reuses
them):

| H1 title | slug | filename |
|----------|------|----------|
| `Memory tiers` | `memory-tiers` | `memory-tiers.md` |
| `RAG vs. GraphRAG` | `rag-vs-graphrag` | `rag-vs-graphrag.md` |
| `What is an AI OS?` | `what-is-an-ai-os` | `what-is-an-ai-os.md` |
| `  Leading/trailing  ` | `leading-trailing` | `leading-trailing.md` |

### 4.2 No-overwrite rule

`capture` **refuses to overwrite** an existing file: if `knowledge/inbox/<slug>.md` already
exists, it errors (exit 1) and prints the colliding path. This prevents silent identity
collisions (§7).

## 5. Sensitivity Tiers (REQ-SEC-01, REQ-MEM-05, OQ-4)

The documented data-sensitivity posture is **three tiers**, recorded canonically in
`meta/security-posture.md` (see `05-meta-foundation-roadmap.md`). **Posture only — no
enforcement in bootstrap** (PRD §6). No `sensitivity:` frontmatter field exists yet; it is
roadmap work.

| Tier | `SensitivityTier` | Meaning |
|------|-------------------|---------|
| open | `OPEN` | Fine to send to any hosted model. |
| sensitive | `SENSITIVE` | Personal/business; trusted frontier providers only; no retention/training. |
| secret | `SECRET` | Credentials/keys; never leaves the host; local-only. |

The `secret` tier **is** the **negative-memory floor** (REQ-MEM-05): the class of data that
must never be persisted to the vault or sent to hosted models (secrets, credentials,
transient chat, sensitive personal data). This cross-references the memory pillar's
negative-memory evaluation criterion (`04-architecture-definition.md`) and the threat model
(`05-meta-foundation-roadmap.md`).

## 6. Internal Data Types — `tools/memory.py` (REQ-GLUE-01, SC-3)

The glue is Python 3 stdlib-only (tech-spec §3.6). These are its internal types — complete,
not pseudocode. `02-memory-cli.md` specifies the functions that produce/consume them.
Documentation comments use Google-style docstrings (python stack profile).

```python
from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum


class NoteType(str, Enum):
    """The closed set of lifecycle note archetypes (§2.1).

    Inherits from ``str`` so values compare/serialize as plain strings and
    membership can be tested with ``value in NoteType._value2member_map_``.
    """

    SOURCE = "source"
    CONCEPT = "concept"
    QUESTION = "question"
    CAPTURE = "capture"


class SensitivityTier(str, Enum):
    """Documented (un-enforced) data-sensitivity tiers (§5, REQ-SEC-01).

    Defined for completeness/forward use; bootstrap does not read a
    ``sensitivity:`` field (none exists yet) so the glue does not act on it.
    """

    OPEN = "open"
    SENSITIVE = "sensitive"
    SECRET = "secret"


# Closed status-tag set (§2.2) and the folder->allowed-status invariant (§3).
# NOTE: STATUS_TAGS is a documented constant; tools/memory.py verify uses
# t.startswith("status/") prefix matching rather than STATUS_TAGS membership
# (open design — the prefix check is more permissive than the closed set).
STATUS_TAGS: frozenset[str] = frozenset(
    {"status/seed", "status/developing", "status/stable", "status/open", "status/archived"}
)

# NOTE: The dict constant FOLDER_STATUS and the ViolationCode string "FOLDER_STATUS"
# (§6.1) share a name but occupy different namespaces (one is the module-level dict;
# the other is a string literal on Violation.code). The name collision is cosmetic only.
FOLDER_STATUS: dict[str, frozenset[str]] = {
    "inbox": frozenset({"status/seed"}),
    "notes": frozenset({"status/developing", "status/stable", "status/open"}),
    "archive": frozenset({"status/archived"}),
}

# Folders that `verify` skips entirely (§1.1, tech-spec §4.3).
EXEMPT_FOLDERS: frozenset[str] = frozenset({"sources", "maps"})

# Folders `recall` walks (§ recall, tech-spec §5.2).
RECALL_FOLDERS: tuple[str, ...] = ("inbox", "notes", "archive", "sources", "maps")


@dataclass(frozen=True)
class ParsedNote:
    """The result of parsing one Markdown note's frontmatter + body (§7, §5.4).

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
    """A single convention violation found by `verify` (§7, SC-3).

    Attributes:
        code: Stable machine-readable code from the ``ViolationCode`` set below.
        message: Human-readable explanation, suitable for printing after a ``✗``.
    """

    code: str
    message: str


@dataclass(frozen=True)
class VerifyResult:
    """Outcome of verifying one note against the convention contract (§1.3).

    Attributes:
        path: The note that was checked.
        exempt: True when the note is under an exempt folder (§1.1); when True,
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
```

### 6.1 `ViolationCode` set (stable codes)

`verify` emits these codes (one per failed check of §1.3). They are stable identifiers the
tests assert on (`06-testing-strategy.md`):

| Code | Triggered when |
|------|----------------|
| `PARSE_ERROR` | Frontmatter block missing or unparseable (predicate #1). |
| `MISSING_TYPE` | `type` absent/empty (predicate #2). |
| `BAD_TYPE` | `type` not in `NoteType` enum (predicate #2). |
| `MISSING_TAGS` | `tags` absent or empty (predicate #3). |
| `NO_STATUS_TAG` | No `status/*` tag present (predicate #4). |
| `MISSING_CREATED` | `created` absent/empty (predicate #5). |
| `NO_H1` | No H1 heading found (predicate #6). |
| `SLUG_MISMATCH` | `slug(H1) != filename` (predicate #6). |
| `FOLDER_STATUS` | `status/*` tag illegal for the note's folder (predicate #7). |

## 7. Error & Exit-Code Taxonomy (REQ-GLUE-02)

The only executable artifact is `memory.py`. Exit codes are uniform across subcommands so
the one-command smoke run and CI-later can assert on them (tech-spec §7):

| Exit | Meaning | Source |
|------|---------|--------|
| `0` | Success. `verify`: zero violations or `exempt`. `recall`: ran (even with no matches). | all subcommands |
| `1` | Domain error. `capture`: missing field / refused overwrite. `verify`: ≥1 violation. | `capture`, `verify` |
| `2` | Usage/argument error (argparse), printed to stderr. | argparse (all) |

Behavioral rules (normative; `02-memory-cli.md` §6 elaborates per-subcommand):

- **`capture`** — missing required field → error + exit 1; target path exists → refuse (no
  overwrite) + exit 1, printing the colliding path (§4.2).
- **`recall`** — no matches → exit 0 with a stderr note; an unparseable note is **skipped**
  with a stderr warning (does not abort the run).
- **`verify`** — any violation → enumerate **all** violations on stdout, exit 1; clean →
  exit 0. A `PARSE_ERROR` is itself a violation. Exempt note → print `exempt`, exit 0.
- **Document artifacts** carry no runtime error handling; their "errors" are convention
  violations surfaced by `verify` and the SC-3 procedure (`meta/sc3-check.md`).

## 8. One Authoritative Home Per Rule (REQ-NFR-AGENT-01)

Each convention rule has exactly one canonical home; other docs **link**, never redefine:

| Rule | Canonical home | Restated (link-only) in |
|------|----------------|--------------------------|
| Frontmatter schema, tags, folder↔status, filename | `knowledge/CONVENTIONS.md` | `AGENTS.md`, this spec |
| Sensitivity tiers + negative-memory floor | `meta/security-posture.md §5.1` (user-facing canonical) | this spec §5 (forge-internal normative mirror — must agree with `meta/security-posture.md`) |
| Domain vocabulary | `meta/glossary.md` | all docs link |
| SC-3 predicate (machine form) | `tools/memory.py verify` + this spec §1.3 | `meta/sc3-check.md` |

This spec (`00-core-definitions.md`) is the **forge-internal normative reference** for the
shape of these rules; the authored docs are their **user-facing canonical home**. The two
must agree — verification (`06-testing-strategy.md`, TRACEABILITY) checks they do.

## Dependencies

None. This is the foundation document; every other bootstrap spec depends on it.

## Verification

- [ ] The §1.3 predicate matches the `verify` checks in `02-memory-cli.md` §5.3 field-for-field.
- [ ] `NoteType` and `SensitivityTier` enums match the authored values in
      `knowledge/CONVENTIONS.md` and `meta/security-posture.md`.
- [ ] `FOLDER_STATUS` matches the §3 table and the folder↔status table in
      `03-knowledge-conventions.md`.
- [ ] Every `ViolationCode` maps to exactly one predicate check (§1.3 #1–#7).
- [ ] `slug()` worked examples (§4.1) are reused as test vectors in `06-testing-strategy.md`.
- [ ] No rule in §8's "canonical home" column is also defined (not just linked) elsewhere.
