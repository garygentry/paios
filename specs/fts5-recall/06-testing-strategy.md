# 06 — Testing Strategy (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> How to test fts5-recall. Mirrors the bootstrap approach (`specs/bootstrap/06-testing-strategy.md`):
> stdlib `unittest` only, temp-vault isolation via `AI_OS_REPO_ROOT`, assert on **stable structure**
> (exit codes, ordering, markers, JSON keys) not prose. New tests live in `tools/test_recall.py`;
> the eval set (`05-eval-and-seed-corpus.md`) is the acceptance plan beyond unit tests. Binds to
> types/constants in `00-core-definitions.md`.

## Requirement Coverage

| REQ ID / SC | Verified by | Section |
|---|---|---|
| REQ-EVAL-02 | `memory.py eval` is the acceptance harness (run in CI) | 6 |
| SC-6 | perf smoke (refresh+query under a CI ceiling) | 5.6 |
| SC-7 | incremental-refresh test (add/change/delete → next query reflects it) | 5.1 |
| SC-8 | no-third-party-import grep + clean-checkout run | 7 |
| REQ-RECALL-03 | `--tag/--type/--status` parity guards | 5.2 |
| REQ-IDX-05 / SC-3 | negative-memory exclusion test (index + recall) | 5.3 |
| REQ-QUAL-01/02/03 | freshness/conflict/retention behavior tests | 5.2, 5.4 |
| REQ-OBS-01 | audit hashing + rotation tests | 5.5 |
| (all) | per-subsystem unit coverage | 5 |

## 1. Framework, Layout & Commands

- **Framework:** Python stdlib `unittest` only — no pytest, no third-party runner (C-1/SC-8).
- **New file:** `tools/test_recall.py`. `tools/test_memory.py` is unchanged.
- **Run command (updated `forge.config.json` `testCommand`):**
  `python3 -m unittest discover -s tools -p 'test_*.py'` — runs BOTH suites in one command.
- **Type-check (`typeCheckCommand` extended):** `python3 -m py_compile tools/memory.py tools/test_recall.py`.
- **CI (`.github/workflows/ci.yml`):** the `py_compile` step adds `tools/test_recall.py`; the
  unit-test step switches to the `discover` command; a new step runs `python3 tools/memory.py eval`
  as the SC-2 gate (exit 1 on <7/7). The `verify-vault` SC-3 gate is unchanged and now also sweeps
  the seed-corpus notes — they must pass `verify` (spec `05` §4).

## 2. Isolation: temp vault + temp cache

A `RecallTestCase` base class (extends the bootstrap `VaultTestCase` pattern):

```python
class RecallTestCase(unittest.TestCase):
    """Temp-vault + temp-cache isolation for fts5-recall tests.

    setUp creates a TemporaryDirectory, sets AI_OS_REPO_ROOT to it, and makes
    knowledge/{inbox,notes,archive,sources,maps}/ . Because repo_root() (and thus _cache_dir(),
    00 §5) resolves through AI_OS_REPO_ROOT, the index DB + audit log land in <tmp>/.cache/fts5/
    — never the real repo's .cache/. tearDown restores the env and removes the tree.
    """
    def setUp(self) -> None: ...   # mkdtemp, set AI_OS_REPO_ROOT, mk vault dirs
    def tearDown(self) -> None: ... # restore env, rmtree
    def write_note(self, folder: str, filename: str, text: str) -> Path: ...
    def run_cli(self, *argv: str) -> tuple[int, str, str]:
        """Invoke memory.main(argv) capturing (exit_code, stdout, stderr) via StringIO."""
```

Every test that builds an index works on this temp tree, so tests are hermetic and parallel-safe
and never touch `knowledge/` or the real `.cache/` (REQ-SEC-03).

## 3. FTS5 availability probe test

```python
def test_fts5_available(self):
    """The host's sqlite3 has FTS5 (the C-1 stdlib assumption). If absent, _assert_fts5
    raises IndexUnavailableError — assert it is actionable, not a traceback."""
```

This guards the C-1 claim across the 3.10–3.12 CI matrix (spec `02` §2). If a host genuinely
lacks FTS5 the suite reports it clearly rather than failing obscurely.

## 4. What to test vs. mock

- **Do not mock SQLite** — use a real on-disk temp DB (FTS5 behavior IS under test).
- **Do not mock the filesystem** — use real temp `.md` files (the content-hash refresh and the
  vault walk ARE under test).
- **Date-dependent behavior** (seed decay, `created`) — compute expected dates with
  `datetime.date.today()` inside the test body (the bootstrap rule); never hardcode a date. For
  decay tests, write a note with a `created` far in the past so it is unambiguously `> SEED_DECAY_DAYS`.

## 5. Per-subsystem coverage

### 5.1 Index store & refresh (`02`, REQ-IDX-01/02/03, REQ-PERF-02, SC-7)
- Fresh build creates `meta`/`manifest`/`notes_fts`; `schema_version` recorded.
- **Incremental (SC-7):** index → add a note → next `recall` returns it; **change** a note's body
  → next query reflects new content; **delete** a note → it drops from results. No manual reindex.
- Stat fast-path: an unchanged vault re-`recall` re-reads no file bodies (assert via a hash-count
  hook or timing tolerance) — `IndexStats.refreshed == 0`.
- `index --rebuild` drops+recreates; `schema_version` bump forces a full rebuild.
- Scope reconciliation: `--include-sources` adds `sources/`/`maps/`; default excludes them (SC-4).
- README files and unparseable notes are skipped (skip-with-warning), never indexed.

### 5.2 Recall, ranking & filter parity (`03`, REQ-RECALL-*, REQ-QUAL-01/03, SC-1, SC-5a)
- **Citation (SC-1):** a hit prints repo-relative path + H1 title + a matched snippet; `--json`
  carries `{path,title,snippet,type,status,created,score,markers}`.
- **Ranking:** a `status/stable` note outranks a `status/archived` note on the same query
  (status weight); archived hit carries `[stale]` (SC-5a freshness).
- **Retention (REQ-QUAL-03):** an aged `status/seed` note (created > `SEED_DECAY_DAYS` ago) is
  hidden by default and shown with `[aged]` under `--include-aged`.
- **Parity guards (REQ-RECALL-03) — regression-critical:**
  - `--type`/`--status` filter exactly as today (cross-check against `_passes_filters` semantics).
  - `--tag theme/memory` matches a note tagged `theme/memory` but **NOT** one tagged
    `theme/memory-v2` (exact membership via the delimiter-bounded `LIKE`, `00` §6 / `03` §3).
  - `--status seed` and `--status status/seed` behave identically (reused `_normalize_status`).
- **Graceful (REQ-RECALL-05):** empty/whitespace query → filter-only list, exit 0; a query with
  FTS metacharacters (`"`, `*`, `(`, `AND`) never raises — sanitized, returns results or none;
  no-match → `no results`/`[]`, exit 0.

### 5.3 Negative-memory (`02`/`03`, REQ-IDX-05, REQ-SEC-02, SC-3)
- A note with `sensitivity: secret` placed in an indexed folder appears in **neither** `notes_fts`
  (assert no row) **nor** any recall output (human and `--json`), for a query that matches its body.
- The note still appears in `manifest` with `excluded=1` (tracked for staleness) — confirming the
  two-layer design, not a silent omission.
- Defense-in-depth: even if a row is hand-inserted into `notes_fts`, the query-time
  `sensitivity != 'secret'` filter still suppresses it (`03` §6).

### 5.4 Conflict detection (`04`, REQ-QUAL-02, SC-5b)
- **Explicit floor:** two notes linked by `conflicts-with`, both in a result set → both carry
  `⚠ conflict` (and the `conflict` marker in `--json`); order/identity preserved, neither dropped.
- **Heuristic:** two durable-tier notes sharing a `theme/*` tag with **differing** `claim:` values
  → both `⚠ possible conflict`.
- **No false positive:** two durable notes sharing a theme tag with the **same** `claim:` value are
  NOT flagged (precision guard — the near-miss case from spec `05` §4).

### 5.5 Audit log (`02`, REQ-OBS-01)
- A `recall` appends one JSONL record with `op=recall`, `hits`, and `q_sha256` = SHA-256 of the
  normalized query; assert the **plaintext query never appears** in `audit.log`.
- `index`/`eval` ops log with `q_sha256=None`.
- Rotation: after the log exceeds `AUDIT_MAX_BYTES` it is truncated to the most-recent
  `AUDIT_KEEP_LINES` (write many records, assert the bound holds).

### 5.6 Performance smoke (REQ-PERF-01/02, SC-6 — advisory)
- Synthesize a few-thousand-note temp vault; assert a `recall` (including the staleness refresh)
  completes under a **generous** CI ceiling (e.g. < 2 s in CI; the < 500 ms target is the local
  bar, not a hard CI assertion — avoid timing flakiness). Assert no network is attempted (no
  socket import/use in the recall path).

## 6. Acceptance: the eval set (REQ-EVAL-02, SC-2)

The named eval set (`05-eval-and-seed-corpus.md`) is the acceptance plan beyond unit tests:
`python3 tools/memory.py eval` runs all seven criteria against the real seed corpus and exits `0`
only on 7/7. A unit test also drives `_run_eval` on a **deliberately broken** fixture dataset and
asserts a criterion FAILS + exit `1` — proving the gate actually gates (not a rubber stamp). This
is the Phase-2 gate (SC-2); CI runs it on every push.

## 7. Conventions & guards

- **No third-party imports (SC-8):** a test greps `memory.py` + `test_recall.py` for disallowed
  imports (anything outside the stdlib allow-list, `00` §1) and fails if found.
- **Clean-checkout (SC-8):** the suite runs with no install step — `python3 -m unittest discover`
  on a fresh clone, no `pip`, no network.
- **No regression:** `capture` and `verify` behavior is unchanged — a smoke test runs the bootstrap
  `capture → verify` path through the extended `memory.py` and asserts identical output/exit codes.
- Assert on stable `code`/marker strings and integer exit codes, never on human prose
  (`specs/bootstrap/06-testing-strategy.md`).

## 8. Dependencies

- **Implemented first:** `00`–`05` (this doc tests all of them).
- **Tooling:** stdlib `unittest`; the eval harness (`05` §3); the seed corpus (`05` §4) must exist
  for the eval + several behavior tests.

## 9. Verification

- [ ] `python3 -m unittest discover -s tools -p 'test_*.py'` runs both `test_memory` and `test_recall`, all green.
- [ ] `python3 tools/memory.py eval` exits 0 (7/7) on the real seed corpus.
- [ ] The negative-memory test proves the secret note is in neither index nor output.
- [ ] The `--tag` parity guard (`theme/memory` ≠ `theme/memory-v2`) passes.
- [ ] The broken-eval-fixture test produces exit 1 (gate works).
- [ ] No-third-party-import grep is clean; suite runs on a fresh clone with no install.
