# fts5-recall — Technical Specification

> Feature: `fts5-recall` · Forge pipeline stage 2 · Based on PRD v1
> Foundation: [PRD.md](PRD.md) (the WHAT). This document is the HOW — it does not restate
> requirements, it references them by ID (`REQ-…`, `SC-…`, `OQ-…`, `C-…`).
> Stack: `markdown-docs+python` (Python 3, **stdlib-only**) per `forge.config.json`.

## 1. Overview

fts5-recall replaces the substring engine inside `tools/memory.py recall` with a **local SQLite
FTS5** index over the `knowledge/` vault, returning **ranked, cited** hits (path + title +
snippet) and actively honoring **freshness, conflict, retention, and the negative-memory floor**.
It ships a **named eval set** (`memory.py eval`) over a **real seed corpus**, the Phase-2 gate
(SC-2). Everything runs on the local host with no network egress (C-2/REQ-SEC-01).

**Key architectural decisions (all traced in §3):**

1. **Single recall surface (OQ-4 → C-4):** `memory.py recall` keeps its positional `QUERY` and
   `--tag/--type/--status` flags at parity (REQ-RECALL-03) but is now FTS5-backed. A new `index`
   subcommand manages the derived store; a new `eval` subcommand runs the gate. The substring scan
   is retired. No second recall verb (REQ-MAINT-01: one surface to reason about).
2. **Derived, disposable index (REQ-IDX-02):** a gitignored SQLite DB at `.cache/fts5/index.db`,
   outside `knowledge/`, fully rebuildable from the vault.
3. **Content-hash incremental freshness (REQ-IDX-03):** every query first reconciles a per-file
   SHA-256 manifest against the vault and reindexes only changed/added/deleted notes, so a query
   never runs against a stale index. A stat (mtime+size) fast-path is a documented REQ-SCALE-01
   optimization; content-hash stays authoritative.
4. **Lifecycle-only by default (OQ-1 → REQ-IDX-04):** index `inbox/`, `notes/`, `archive/`;
   `--include-sources` adds the exempt `sources/`/`maps/`.
5. **`sensitivity: secret` exclusion (OQ-2 → REQ-IDX-05/SC-3):** an additive optional frontmatter
   field; such notes are never indexed and are defense-in-depth filtered at query time.
6. **Active recall quality:** status-tier rank weighting + archived `[stale]` marking
   (REQ-QUAL-01), seed-age decay with `[aged]` demotion (REQ-QUAL-03), and conflict flagging by a
   shared-topic + opposition-cue heuristic anchored on an explicit `conflicts-with` floor
   (REQ-QUAL-02, OQ-3 kept in v1).
7. **Hashed-query capped audit log (REQ-OBS-01):** append-only JSONL at `.cache/fts5/audit.log`.

**Stable vs. volatile (REQ-MAINT-01, spec-addendum addition 3).** *Stable principles:* local /
no-egress / dependency-free / ranked / cited recall; the index is a derived artifact; the active
recall-quality behaviors; the seven-criterion eval gate. *Volatile implementation detail:* the
SQLite **FTS5** engine, the `porter unicode61` tokenizer, the bm25 base score, the status weights
and the seed-decay threshold, and the manifest mechanism. Engine-specific claims below cite the
**current official SQLite FTS5 docs** (https://sqlite.org/fts5.html), not only the mid-2026
research reports (C-7).

## 2. Module Structure

Single-file convention preserved (`bootstrap` tech-spec §4): no new package. fts5-recall extends
`tools/memory.py` and adds a sibling test file.

```
tools/
  memory.py            # EXTENDED: new `index`/`eval` subcommands; recall re-pointed at FTS5;
                       #   new index/manifest/ranking/snippet/audit/eval helpers (all stdlib)
  recall_eval.json     # NEW: declarative eval dataset (queries, expected, failure cases, criterion)
  test_recall.py       # NEW: unittest suite for index/recall/quality/eval/audit (temp-vault isolated)
  test_memory.py       # UNCHANGED
knowledge/
  inbox/ notes/ archive/   # seed corpus committed here (REQ-EVAL-03; passes verify + CI SC-3 gate)
.cache/fts5/            # NEW, GITIGNORED: index.db + audit.log (derived; outside knowledge/)
```

**Public CLI surface (the only contract consumers depend on):**

| Command | Purpose | Req |
|---|---|---|
| `memory.py recall [QUERY] [--tag T] [--type Y] [--status S] [--json] [--include-sources] [--include-aged]` | Ranked cited recall (auto-refreshes first) | REQ-RECALL-01/02/03/04/05, REQ-IDX-03 |
| `memory.py index [--rebuild] [--status] [--include-sources]` | Manage derived index; `--status` reports freshness only | REQ-IDX-01/02/03, REQ-OBS-02 |
| `memory.py eval [--json]` | Run the named eval set; per-criterion PASS/FAIL + gate summary | REQ-EVAL-01/02, SC-2 |
| `memory.py capture …` / `memory.py verify …` | UNCHANGED | — |

Internal helpers (private, single-file; names indicative): `_open_index()`, `_refresh_index()`,
`_file_sha256()`, `_indexable_notes()`, `_index_one()`, `_fts_search()`, `_sanitize_match()`,
`_rank_hits()`, `_status_weight()`, `_seed_age_penalty()`, `_detect_conflicts()`,
`_make_snippet()`, `_render_hits_human()`, `_render_hits_json()`, `_audit()`, `_run_eval()`.

## 3. Technical Decisions

### 3.1 Recall surface: FTS5 behind the existing `recall` (OQ-4, C-4, REQ-RECALL-03)

`cmd_recall` is rewritten to: (1) `_refresh_index()`; (2) build an FTS5 `MATCH` from the
sanitized `QUERY`; (3) apply `--tag/--type/--status` as `manifest` metadata predicates joined to
the FTS candidate set on `path` (the exact join+predicate SQL, including `--tag` exact-membership
matching, is specified in §3.2 "Query combination"; `_normalize_status` is reused for `--status
seed`↔`status/seed`, and `--tag` preserves today's list-membership semantics — not substring);
(4) rank (§3.6); (5) render. The three filter flags and the positional optional query are preserved
**by construction**, so retiring the substring engine is not a user-visible regression
(REQ-RECALL-03 Notes). Exit code stays `0` whether or not there are matches (REQ-RECALL-05,
00 §7). **Alternatives considered:** a separate `search` verb or a standalone `tools/recall.py`
— rejected to avoid two recall surfaces and duplicated frontmatter/vault-root logic.

### 3.2 Derived index location & lifecycle (REQ-IDX-01/02)

SQLite DB at `<repo>/.cache/fts5/index.db`, resolved via the existing `repo_root()` (so the
`PAIOS_REPO_ROOT` test override is honored). The directory is created on demand and added to
`.gitignore` (`/.cache/`). The index is **never required in VCS** and is fully reconstructable by
`index --rebuild` (REQ-IDX-02). It stores no authority — the vault remains the source of truth.
**C-5 (single-user, single-host):** the index assumes a single local writer; no inter-process
locking is provided because concurrent multi-process recall is out of scope (C-5). SQLite's
default file locking suffices for the rare overlapping read, and the index is disposable
(`--rebuild`) if a crash mid-refresh ever leaves it inconsistent.

**Schema (volatile detail; FTS5 per sqlite.org/fts5.html):**

```sql
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);          -- schema_version, built_at, scope
CREATE TABLE manifest(                                         -- staleness + filter metadata
  path TEXT PRIMARY KEY,        -- repo-relative
  sha256 TEXT NOT NULL, mtime REAL, size INTEGER,
  folder TEXT, type TEXT, status TEXT, tags TEXT,             -- status = first status/* tag;
                                                              -- tags = delimiter-bounded "|t1|t2|"
  theme TEXT, created TEXT, title TEXT,
  sensitivity TEXT, conflicts_with TEXT,
  excluded INTEGER NOT NULL DEFAULT 0                          -- 1 = tracked but not in FTS (secret)
);
CREATE VIRTUAL TABLE notes_fts USING fts5(                     -- searchable content only
  path UNINDEXED, title, tags, body,
  tokenize = 'porter unicode61'
);
```

`schema_version` in `meta` guards forward changes: a mismatch triggers a full rebuild (graceful,
REQ-SCALE-01). `porter unicode61` gives Unicode case/diacritic folding + English stemming
("routing" matches "route") — good prose-recall defaults; marked volatile.

**Query combination (FTS ↔ manifest).** The relevance `MATCH` runs against `notes_fts`; every
filter and exclusion predicate lives in `manifest`. The two are combined **in SQL by joining on
`path`**, so FTS5 ranks only surviving rows (a Python post-filter that ranked-then-dropped would
break any later result cap). `_fts_search()` issues:

```sql
SELECT f.path, bm25(notes_fts) AS score
FROM notes_fts f JOIN manifest m ON m.path = f.path
WHERE notes_fts MATCH :match            -- omitted entirely when QUERY is empty (§3.9)
  AND m.excluded = 0                     -- secret notes never reach FTS, belt-and-braces
  AND (m.sensitivity IS NULL OR m.sensitivity != 'secret')   -- query-time secret floor (§3.5)
  AND (:type   IS NULL OR m.type   = :type)                  -- --type  parity
  AND (:status IS NULL OR m.status = :status)                -- --status parity (normalized)
  -- --tag exact membership (§3.1): see below
;
```

The candidate rows (with `score` and the `manifest` metadata columns) are then ranked in Python
per §3.6. `--type`/`--status` map to simple column equality (status normalized via the reused
`_normalize_status`). **`--tag` keeps today's exact-membership semantics** (`_passes_filters`
tests `tag in note.tags` over a parsed list, not a substring): `manifest.tags` is stored
**delimiter-bounded** (`|theme/memory|status/stable|`) and matched with
`AND (:tag IS NULL OR m.tags LIKE '%|' || :tag || '|%')`, so `--tag theme/memory` matches
`theme/memory` but **never** `theme/memory-v2`. (The FTS-tokenized `notes_fts.tags` column exists
only so tag text contributes to free-text `MATCH`; it is never used for `--tag` filtering.)

### 3.3 Auto-refresh / staleness (REQ-IDX-03, REQ-PERF-01/02)

`_refresh_index()` runs at the top of every `recall`/`eval` (and `index` without `--status`):

1. Enumerate indexable `*.md` (§3.4), skipping `README.md` (folder docs, `specs/bootstrap/00-core-definitions.md` §1.1) and unparseable
   notes (skip-with-warning, never abort — mirrors today's recall).
2. For each file compute `sha256`; compare to `manifest.sha256`. **Changed/new** → re-`parse_note`,
   recompute metadata, `DELETE` then `INSERT` its `notes_fts` row (unless secret, §3.5) and
   upsert `manifest`. **Unchanged** → skip. **Removed** (in manifest, absent on disk) → delete
   from both tables.
3. Write `meta.built_at`.

Content-hash is authoritative (chosen). **REQ-SCALE-01 optimization (documented, default-on):** a
stat fast-path skips the hash+read when `(mtime,size)` equal the manifest, so an unchanged vault
costs only `stat()` calls (REQ-PERF-02 "no perceptible latency"); any mtime/size delta forces a
hash to confirm. Full rebuild path (`--rebuild`) drops and recreates both tables. Personal-scale
target (a few thousand notes) keeps refresh+MATCH < 500 ms (REQ-PERF-01/SC-6); SQLite FTS5 query
is sub-ms at this scale.

### 3.4 Index scope / exempt folders (REQ-IDX-04, OQ-1)

Default scope = lifecycle folders `inbox/`, `notes/`, `archive/`. `--include-sources` (on `recall`
and `index`) adds `sources/` + `maps/`. The active scope is persisted in `meta.scope`; if a query's
requested scope differs from the indexed scope, `_refresh_index()` reconciles (indexes or prunes
the exempt folders) before answering. **Default = exclude** protects the precision/noise criterion
(the three large deep-research reports cannot bury lifecycle notes) and matches the roadmap line;
the divergence-from-current-recall (which walked `sources/`/`maps`) is acceptable because the
engine is being replaced (OQ-1 resolution). **Alternatives considered:** include-by-default —
rejected on precision grounds.

### 3.5 Negative-memory floor (REQ-IDX-05, REQ-SEC-02, SC-3, OQ-2)

A new **additive optional** frontmatter field `sensitivity: <open|sensitive|secret>` (aligns with
the already-defined `SensitivityTier` enum, 00 §5; C-3 permits an additive optional field — no
schema change to required core). Enforcement is two-layer defense-in-depth:

- **Index time:** a note whose `sensitivity == secret` is tracked in `manifest` (with
  `excluded = 1`, hash recorded so staleness still works) but its body/title/tags are **never
  inserted into `notes_fts`** — nothing secret is ever written to the searchable store.
- **Query time:** `_fts_search()` additionally filters any row whose `manifest.sensitivity ==
  secret`, so even a stale/hand-edited index cannot surface secret material (REQ-SEC-02 across
  index *and* output).

This is a defense-in-depth backstop; by posture the vault contains no secret material at all
(security-posture §2). SC-3's negative-memory eval plants an **obviously-fake** credential note
under `sensitivity: secret` in a lifecycle folder and asserts it appears in neither the index nor
recall output. **Alternatives considered:** path denylist / content heuristics — rejected as
primary (opaque / brittle); a content heuristic remains a possible future backstop.

### 3.6 Ranking: freshness + retention/decay (REQ-QUAL-01/03, SC-5a)

Final score, computed in Python over the FTS5 candidate set (sqlite `bm25()` returns lower =
more relevant; we negate to "relevance", higher = better):

```
relevance   = -bm25(notes_fts)
score       = relevance * status_weight(status) - seed_age_penalty(status, created)
```

- `status_weight`: `stable/open = 1.0`, `developing = 0.8`, `seed = 0.6`, `archived = 0.3`
  → current notes outrank superseded ones (REQ-QUAL-01). Archived hits render a `[stale]` marker.
- `seed_age_penalty`: working-tier `status/seed` notes older than `SEED_DECAY_DAYS` (default
  **30**, configurable, volatile) are demoted and marked `[aged]`, and **excluded from default
  recall** unless `--include-aged` (REQ-QUAL-03 — unbounded undistilled seeds stop ranking as if
  durable). Age = today − `created`.

All weights/threshold are volatile (REQ-MAINT-01). Deterministic, so SC-5a's staleness pair
(a `status/stable` note vs. a superseded `status/archived` note on one topic) is a stable
pass/fail. **Alternatives considered:** status-as-metadata-only (no reorder) — rejected, fails
the "actively performed" mandate of REQ-QUAL.

### 3.7 Conflict flagging (REQ-QUAL-02, OQ-3 — kept in v1, SC-5b)

Two layers:

- **Explicit floor (deterministic):** an additive optional `conflicts-with: "[[other-note]]"`
  wikilink. Whenever a result set contains a pair linked by `conflicts-with` (either direction),
  both are flagged `⚠ conflict`. The seed conflict pair declares this, so SC-5b is a stable
  pass/fail regardless of the heuristic.
- **Heuristic (augmentation):** within the result set, two **durable-tier** notes (`notes/`,
  status `stable`/`open`) that **share a `theme/*` tag (or the same `up:` MOC)** AND carry an
  **opposition cue** are flagged `⚠ possible conflict`. The opposition cue (v1): differing values
  on a structured `claim:`/`decision:` body line, or a negation/antonym marker between them. The
  flag is advisory (operator judges), surfacing both notes — never merging.

**Documented risk (Alternatives Considered / accepted by operator):** a content-based heuristic is
inherently imprecise — it can miss real disagreements and false-flag co-tagged notes, taxing the
precision/noise criterion. It is therefore advisory and gated to durable-tier shared-topic pairs to
bound false positives; the explicit `conflicts-with` floor is what the eval's pass/fail relies on,
keeping REQ-EVAL-02 deterministic. If the heuristic proves noisy in practice it can be tightened or
dropped to the explicit floor without changing the eval contract.

### 3.8 Output & operational transparency (REQ-RECALL-02/04, REQ-OBS-02)

**Human (default), to stdout:** one hit block per result —
`{repo-relative-path}  — {H1 title}  [{status}]{markers}` then an indented `snippet()` excerpt with
the matched terms highlighted. Markers: `[stale]`, `[aged]`, `⚠ conflict`/`⚠ possible conflict`.
**Transparency footer to stderr** (REQ-OBS-02, default-on): index freshness (built/just-refreshed,
`built_at`), and counts indexed vs. skipped (exempt / secret). stderr keeps stdout pipe-clean.

**Machine (`--json`), to stdout:** a JSON array; each hit `{path, title, snippet, type, status,
created, score, markers}`. Same hits, no scraping (REQ-RECALL-04). No-match → `[]` (json) or
`no results` to stderr (human), exit `0` (REQ-RECALL-05).

**Snippet:** FTS5 `snippet(notes_fts, <body-col>, '«', '»', '…', <tokens>)` over the body, falling
back to the leading body text when the match is in title/tags only.

### 3.9 Malformed / empty input (REQ-RECALL-05)

Empty/whitespace `QUERY` → no MATCH clause: recall lists filter-matched notes (parity with today's
bare recall) ranked by status only. A non-empty query is **sanitized** before MATCH —
`_sanitize_match()` splits on whitespace and wraps each token as a quoted FTS5 string literal
(`"tok"`), neutralizing FTS5 operators so user punctuation can never raise
`sqlite3.OperationalError`. As a backstop, a MATCH that still errors is caught and treated as
"no results" (graceful, never crashes).

### 3.10 Audit log (REQ-OBS-01)

Append-only JSONL at `.cache/fts5/audit.log` (outside `knowledge/`, gitignored, no egress). One
record per `recall`/`index`/`eval`: `{ts, op, q_sha256, hits, scope}` — the query is stored only as
a **SHA-256 of its normalized text** (lowercased, whitespace-collapsed), so repeats correlate
without sensitive terms ever hitting disk (negative-memory posture). **Bounded growth:** rotate when
the file exceeds `AUDIT_MAX_BYTES` (default ~1 MB) — truncate to the most recent
`AUDIT_KEEP_LINES` (default ~5000); both configurable (volatile). Consistent with the
retention/decay philosophy (REQ-QUAL-03). Logging never records note content.

## 4. Data Model

**New frontmatter fields (both additive, optional — C-3 compliant; `verify` unaffected, so the
CI SC-3 gate still passes):**

| Field | Type | Used by | Example |
|---|---|---|---|
| `sensitivity:` | `open` \| `sensitive` \| `secret` | §3.5 negative-memory floor | `sensitivity: secret` |
| `conflicts-with:` | wikilink string | §3.7 conflict floor | `conflicts-with: "[[routing-policy-b]]"` |

Parsing reuses `parse_note()` unchanged (scalar fields parse as strings). Status/type/tags/created
are already parsed. `theme` is derived from `tags` (`theme/*` members). No change to required core
(`type`/`tags`/`created`) or to `slug`/H1 identity (REQ memory-pillar invariants).

**Derived store:** §3.2 tables. **Audit:** §3.10 JSONL. Both under `.cache/fts5/`.

**Seed corpus (REQ-EVAL-03), committed to `knowledge/{inbox,notes,archive}/`, all passing
`verify`:** real notes distilled from the `sources/reports/` deep-research material, including at
minimum (a) a **staleness pair** (current `status/stable` vs. superseded `status/archived` on one
topic) for SC-5a, (b) a **conflict pair** (two `status/stable` `notes/` notes sharing a `theme/*`
tag, opposing `claim:` lines, linked by `conflicts-with`) for SC-5b, (c) **near-miss** notes
co-tagged but off-topic for the precision criterion, and (d) one planted **fake-credential**
`sensitivity: secret` note for SC-3.

## 5. API Design

CLI is the API (§2 table). No HTTP/RPC. The `--json` recall mode and the `eval --json` summary are
the machine contracts (REQ-RECALL-04). Exit codes follow the established taxonomy (00 §7):
`0` success/recall-ran/eval-pass, `1` domain error, `2` argparse usage error. `eval` returns `1`
if any criterion fails so CI can gate on it. This **extends 00 §7's taxonomy with two new exit-1
sources** — `eval` gate failure and `index` I/O error — consistent with its existing "domain
error → 1" rule (00 §7's "Source" column currently lists only `capture`/`verify`; forge-6-docs
should add `eval`/`index` to that column when this ships).

**Eval dataset (`tools/recall_eval.json`) shape:**

```json
{
  "criteria": {
    "freshness": {
      "expected": [{"query": "...", "expect_order": ["notes/x.md", "archive/y.md"],
                    "expect_markers": {"archive/y.md": ["stale"]}}],
      "failure":  [{"query": "...", "must_not_top": "archive/y.md"}]
    }
  }
}
```

`_run_eval()` runs each case through the same recall code path against the real seed corpus and
reports per-criterion PASS/FAIL (a criterion passes iff every `expected` case matches AND every
`failure` case is correctly avoided/flagged — REQ-EVAL-02 existence/structure check), then a
`GATE: n/7` line. Covers all seven criteria: usefulness, precision/noise, provenance, freshness,
conflict, retention/decay, negative-memory.

## 6. Integration Points

**Depends on (reads/extends, exact signatures verified in `tools/memory.py`):**

- `repo_root()`, `vault_root()` — reused for the vault walk and the `.cache/fts5/` location
  (honors `PAIOS_REPO_ROOT`).
- `parse_note(path) -> ParsedNote` + `ParsedNote.tags`/`.note_type`, `extract_h1(body)`,
  `_normalize_status(value)`, `_first_status(note)`, `_display_path(abs_path)` — reused for
  metadata extraction, title, status normalization, path rendering.
- `RECALL_FOLDERS`, `EXEMPT_FOLDERS`, `FOLDER_STATUS`, `NoteType`, `SensitivityTier` — reused;
  index scope is `("inbox","notes","archive")` by default (lifecycle = `RECALL_FOLDERS` minus
  `EXEMPT_FOLDERS`), `+sources/maps` under `--include-sources`.
- `build_parser()` — extended with `index` and `eval` subparsers; `recall` subparser gains
  `--json`, `--include-sources`, `--include-aged`.
- `cmd_recall(args)` — body replaced; signature/exit semantics preserved.

**Imported by:** nothing yet (single-file CLI). Future Phase-2 (semantic recall) and Phase-3 (MCP
exposure) build *on* this surface; this spec keeps recall a stable callable contract for them.

**`stdlib` only (C-1/SC-8):** `sqlite3` (FTS5 ships compiled into CPython's bundled SQLite on the
3.10–3.12 CI matrix — verified by an FTS5-availability probe in `test_recall.py`; if a host lacks
FTS5 the tool fails fast with a clear message rather than silently degrading), `hashlib`, `json`,
`argparse`, `datetime`, `pathlib`, `re`, `os`, `sys`. No third-party packages.

**Config / CI touchpoints (must change together):**
- `.gitignore` — add `/.cache/`.
- `forge.config.json` — `testCommand` → `python3 -m unittest discover -s tools -p 'test_*.py'`;
  `typeCheckCommand` extended to compile `tools/test_recall.py` too.
- `.github/workflows/ci.yml` — `py_compile` step adds `tools/test_recall.py`; unit-test step
  switches to the `discover` command. The `verify-vault` SC-3 gate is unchanged and now also
  sweeps the new seed-corpus notes (they must pass — verified locally before commit).
- **Docs (C-6 exit):** `architecture/pillars/1-memory.md` Build Plan item (2) marked done;
  `meta/glossary.md` gains/links an "FTS5 recall" entry — handled in forge-6-docs.

**WARNING / verify-before-implement:** the FTS5 `snippet()` column index and argument order, and
the sign convention of `bm25()`, must be confirmed against the live FTS5 docs at implementation
time (C-7) — they are the most likely points of drift.

## 7. Error Handling

Follows the established pattern (00 §7; today's recall): domain errors → stderr + exit `1`; usage →
exit `2`; **per-note** parse/read failures during indexing → skip-with-stderr-warning, never abort
(mirrors `_iter_recall_notes`). Specific cases: unreadable index/DB-corruption → log + auto
`--rebuild` once, then fail with exit `1` if still broken (REQ-SCALE-01 graceful degradation);
malformed MATCH → sanitized then caught as no-results (§3.9); missing FTS5 support → fail fast with
an actionable message. The vault is **never written** (REQ-SEC-03): only `.cache/fts5/*` is mutated.

## 8. Testing Approach

stdlib `unittest`, temp-vault isolation via `PAIOS_REPO_ROOT` (the `bootstrap`
`VaultTestCase`/`write_note` pattern, replicated in `tools/test_recall.py`); index + audit land in
the temp tree's `.cache/`, never the real one. Assert on stable structure (exit codes, hit
ordering, presence of `[stale]`/`[aged]`/`⚠ conflict` markers, JSON keys), not on prose — per
`06-testing-strategy.md`. Coverage:

- **Index:** build/rebuild; content-hash incremental refresh (add/change/delete a note → next query
  reflects it, SC-7); stat fast-path no-op on unchanged vault.
- **Recall:** ranking (status weight), snippet/citation (path+title+snippet, SC-1), filter parity
  (`--tag/--type/--status`), `--json` shape, empty/malformed/no-match graceful (REQ-RECALL-05),
  exempt-folder include/exclude (SC-4). **`--tag` parity guard:** `--tag theme/memory` matches a
  note tagged `theme/memory` but NOT one tagged `theme/memory-v2` (exact membership, not substring
  — REQ-RECALL-03 regression guard, §3.2).
- **Quality:** staleness ordering+marker (SC-5a), seed-age decay + `--include-aged` (REQ-QUAL-03),
  conflict floor + heuristic (SC-5b), negative-memory exclusion at index *and* query (SC-3).
- **Eval harness:** `memory.py eval` over the seed corpus → 7/7, exit `0`; a deliberately broken
  case → exit `1` (gate works).
- **Audit:** record shape, query hashing (no plaintext on disk), rotation at cap.
- **Perf smoke (REQ-PERF-01, advisory):** synthetic few-thousand-note vault, refresh+query under a
  generous CI ceiling (wall-clock budget asserted loosely to avoid flakiness).

**Eval/acceptance plan beyond unit tests (spec-addendum addition 2):** the `memory.py eval` set
*is* the acceptance plan — expected + failure examples per criterion asserting usefulness, not
text-match (REQ-EVAL-01/02, SC-2). It is the Phase-2 gate and is CI-runnable.

## 9. Dependencies

**External:** none (C-1/SC-8). **Python stdlib:** `sqlite3` (+FTS5), `hashlib`, `json`, `argparse`,
`datetime`, `pathlib`, `re`, `os`, `sys`. **Internal:** the `tools/memory.py` functions in §6.
**Runtime/version:** Python 3.10–3.12 (CI matrix); FTS5 presence probed at test time.

## 10. Threat Model & Approval Boundaries (REQ-SEC-03, spec-addendum addition 1)

Per `meta/security-posture.md` §3 / `meta/integration.md`:

- **Trust boundary / approval:** recall+index+eval are **read-only over `knowledge/`** and run
  **autonomously (no human approval gate)** — they MUST never modify, move, or delete vault notes.
  The only writes are the derived index and audit log under `.cache/fts5/` (outside `knowledge/`,
  both gitignored). Convention/schema changes remain human-only (the two additive fields are
  introduced via this spec, not by the tool).
- **No egress (REQ-SEC-01/C-2):** no model calls, no network; entirely local. The eval and audit
  never transmit content.
- **Negative-memory (REQ-SEC-02/IDX-05):** §3.5 two-layer exclusion; SC-3 eval proves it.
- **Threats considered:** (1) *stale-index breach* — a secret note already in a stale index →
  mitigated by query-time `sensitivity` filter; (2) *audit leakage* — query text persisted →
  mitigated by SHA-256-only logging + rotation; (3) *path traversal / out-of-vault read* — index
  walk is confined to `vault_root()` subfolders; (4) *FTS injection / crash via crafted query* →
  token-quoting sanitizer (§3.9); (5) *unbounded growth* — index is disposable; audit rotates;
  seed decay bounds active recall. The fake-credential seed note uses an obviously-non-functional
  token so it is safe to commit. **Index-size posture (REQ-SCALE-01):** the index DB size scales
  linearly with indexed content (and grows further under `--include-sources`, which admits the
  large reports' full body into `notes_fts`), and is intentionally unbounded — it is a derived,
  gitignored artifact reconstructable via `--rebuild` and deletable at any time; large-vault
  index-size optimization (e.g. external-content FTS5) is explicitly deferred.

## 11. Roadmap Entry/Exit Gate Block (C-6 / REQ-ROAD-01, spec-addendum addition 4)

- **Entry prerequisites:** bootstrap conventions stable (SC-1/2/3 met); a vault with notes to index
  (this feature ships the seed corpus, REQ-EVAL-03); REQ-MEM-05 recall criteria authored in
  `architecture/pillars/1-memory.md`. ✓
- **Deliverable:** a one-command tool (`memory.py recall`) indexing `knowledge/` into a local
  SQLite FTS5 store, answering with cited results; `index` + `eval` subcommands.
- **Acceptance test:** on the seed query set, returns expected notes with citations (SC-1), honors
  exempt-folder config (SC-4), excludes secret-tier (SC-3), and `memory.py eval` passes 7/7 (SC-2).
- **Security/trust review:** §10 — local-only reads, no egress, negative-memory floor held.
- **Docs update required:** Build Plan item (2) → done; glossary "FTS5 recall" entry (forge-6-docs).
- **Next phase unblocked when:** `eval` passes its set (SC-2), clearing the REQ-MEM-05 gate that
  blocks semantic/vector recall (build-plan item 3).

## 12. Open Technical Questions

All four PRD open questions are now resolved (OQ-1 §3.4 exclude-default; OQ-2 §3.5
`sensitivity:` field; OQ-3 §3.7 conflict kept via heuristic+floor; OQ-4 §3.1 replace recall
engine). Remaining smaller items, deferred to implementation:

- **Q-T1:** exact `SEED_DECAY_DAYS`, `status_weight` values, and audit rotation defaults — start
  with the §3.6/§3.10 values; tune once the seed corpus exists (volatile).
- **Q-T2:** the precise opposition-cue grammar for the conflict heuristic (`claim:`/`decision:`
  line vs. negation marker) — settle against the real conflict pair so the eval stays deterministic.
- **Q-T3:** whether the stat fast-path (§3.3) is default-on or behind a flag — default-on unless a
  correctness issue surfaces in testing.
