# 06 — Testing Strategy (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> How to test fts5-recall. Mirrors the bootstrap approach (`specs/bootstrap/06-testing-strategy.md`):
> stdlib `unittest` only, temp-vault isolation via `PAIOS_REPO_ROOT`, assert on **stable structure**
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

### Coverage target

No line-% is enforced — this is a stdlib-only suite with **no coverage tooling** (`coverage.py` is
third-party, disallowed by C-1/SC-8). The bar is **structural**, asserted by inspection:

- **(a) Every new public/handler symbol in `00`–`05` has ≥1 direct unit test.** Concretely:
  `cmd_index`, `cmd_recall`, `cmd_eval`, `_run_eval`, the seven `EVAL_CRITERIA` matchers,
  `_detect_conflicts`, `_refresh_index`, `_build_index_row`, `_audit`/`_rotate_audit`,
  `_read_stats`/`_print_index_status`, `_open_index`/`_rebuild_index`, the sensitivity/conflict
  helpers — each is exercised by name in at least one test.
- **(b) Every `MARKER_*` constant is asserted at least once** (e.g. `[stale]`, `[aged]`,
  `⚠ conflict`, `⚠ possible conflict`) — markers are part of the stable contract, so a test
  asserts each appears under its triggering condition (§5.2, §5.4).
- **(c) Every exit-code row in `00` §7 is exercised** — exit 0 (hit / no-match), exit 1 (domain
  errors incl. `EvalDatasetError`, corruption-after-rebuild, capture/verify failure), exit 2
  (argparse usage) each has a covering test (cf. `test_memory.ExitCodeTests`).

On top of this structural floor, the **eval 7/7 gate (§6) is the acceptance bar** — the suite is
"covered enough" only when (a)–(c) hold AND `python3 tools/memory.py eval` exits 0.

## 2. Isolation: temp vault + temp cache

`RecallTestCase` **subclasses the established base** `test_memory.VaultTestCase` (the working
bootstrap fixture, `tools/test_memory.py` ~L100–137) — it does NOT re-declare `unittest.TestCase`
or re-implement the fixture from scratch. (Alternatively `VaultTestCase` could be hoisted into a
shared `tools/_testutil.py` imported by both suites; the simplest correct form is to subclass it.)
It **inherits `setUp`/`tearDown`/`write_note`/`run_cli` unchanged** and overrides `setUp` only to
additionally create/clean the temp `.cache/fts5/` (which already resolves under `PAIOS_REPO_ROOT`
via `repo_root()` → `_cache_dir()`, `00` §5):

```python
import test_memory  # reuse the bootstrap base (or move VaultTestCase → tools/_testutil.py)

class RecallTestCase(test_memory.VaultTestCase):
    """Temp-vault + temp-cache isolation for fts5-recall tests.

    Inherits VaultTestCase: setUp makes a TemporaryDirectory, sets PAIOS_REPO_ROOT to it, and
    creates knowledge/{inbox,notes,archive,sources,maps}/; tearDown restores the env and removes
    the tree. Because repo_root() (and thus _cache_dir(), 00 §5) resolves through PAIOS_REPO_ROOT,
    the index DB + audit log land in <tmp>/.cache/fts5/ — never the real repo's .cache/.

    The ONLY override: extend setUp to also create/clean <tmp>/.cache/fts5/ so each test starts
    from a known-empty cache.
    """
    def setUp(self) -> None:
        super().setUp()                       # temp vault + PAIOS_REPO_ROOT (inherited)
        cache = self.root / ".cache" / "fts5"
        if cache.exists():
            shutil.rmtree(cache)
        cache.mkdir(parents=True, exist_ok=True)

    # write_note(self, folder, filename, text) -> Path  — inherited, unchanged.
    # run_cli(self, argv: list[str]) -> tuple[int, str, str]  — inherited, unchanged:
    #   dispatches memory.main(argv), capturing (exit_code, stdout, stderr) via StringIO.
    #   NOTE the base signature takes a LIST (argv), not varargs — call sites pass a list.
```

Every test that builds an index works on this temp tree, so tests are hermetic and parallel-safe
and never touch `knowledge/` or the real `.cache/` (REQ-SEC-03). Because `run_cli` takes a **list**,
call sites use `self.run_cli(["recall", "tiers"])` — never the varargs `run_cli("recall", "tiers")`
form (interface parity with `VaultTestCase`, CHECK-S37).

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

### Fixtures

- **Broken-eval fixture (§6) — pass a dict, never overwrite the shipped JSON.** `_run_eval` is
  driven directly: the test builds a minimal in-memory `dataset` dict (the `schema_version` +
  `criteria` shape of `05` §3.1, with one criterion pointed at the **wrong** path / a value that
  cannot match) and calls `_run_eval(dataset)` itself. It does **NOT** rewrite
  `tools/recall_eval.json` — that path is hardcoded as `Path(__file__).parent / "recall_eval.json"`
  in `05` §3.1 and is the shipped acceptance corpus; mutating it on disk would corrupt the real
  gate and is unnecessary because `_run_eval` accepts the dataset as an argument.
- **Decay clock — REAL far-past `created`, not a mocked/synthetic clock.** This is a stdlib-only
  suite with no mock framework, so decay is tested by writing a note whose `created` is a genuine
  far-past date (per the §4 date rule above) and computing the expected aged/non-aged boundary with
  `datetime.date.today()`. There is no injected/synthetic clock and no `freeze`-style seam: "today"
  is the real today, and the fixture supplies a `created` old enough to be unambiguously
  `> SEED_DECAY_DAYS` (or, for the negative case, recent enough to be unambiguously inside the
  window). (`05` §4.7's wording is aligned to this same real-far-past mechanism.)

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
- **No-socket also on the `eval` path:** the same no-network assertion covers `eval`, not just the
  recall perf smoke. `eval` refreshes the index and runs every case, so it touches strictly more
  code than a single `recall`; assert that running `cmd_eval`/`_run_eval` (with `_refresh_index`)
  opens no socket — the offline guarantee must hold for the acceptance gate, not only the query
  path. (Mechanism: the same socket-blocking hook used for the recall smoke wraps the eval run.)

## 6. Acceptance: the eval set (REQ-EVAL-02, SC-2)

The named eval set (`05-eval-and-seed-corpus.md`) is the acceptance plan beyond unit tests:
`python3 tools/memory.py eval` runs all seven criteria against the real seed corpus and exits `0`
only on 7/7. A unit test also drives `_run_eval` on a **deliberately broken** fixture dataset and
asserts a criterion FAILS + exit `1` — proving the gate actually gates (not a rubber stamp). This
is the Phase-2 gate (SC-2); CI runs it on every push.

**Dataset-error path (`EvalDatasetError`, distinct from the gate-fail above).** The gate-fail
test exercises a *valid* dataset whose criterion does not pass (→ `<7/7` → exit 1). Separately,
a unit test drives the three **malformed-dataset** modes that raise `EvalDatasetError` (`00` §7),
each via an in-memory dict passed straight to `_run_eval`/`cmd_eval` (never the shipped JSON):
(i) an unsupported `schema_version`; (ii) a `criteria` key set that is not exactly the seven
`EVAL_CRITERIA`; (iii) a case with no assertion field. Assert each raises `EvalDatasetError`
(or, at the `cmd_eval` boundary, emits the `f"eval dataset error: {detail}"` stderr message and
returns exit 1). This is the covering test the §1 coverage floor (c) promises for the
`EvalDatasetError` exit-1 source — separate from the gate-arithmetic failure.

## 7. Conventions & guards

- **No third-party imports (SC-8):** a test greps `memory.py` + `test_recall.py` for disallowed
  imports (anything outside the stdlib allow-list, `00` §1) and fails if found.
- **Clean-checkout (SC-8) — a CI/operator gate, not an in-suite `def test_…`:** the claim that the
  suite runs with no install step — `python3 -m unittest discover` on a fresh clone, no `pip`, no
  network — is enforced by the **CI workflow / operator procedure** (the `discover` step runs in a
  clean checkout with no install). It is intentionally not an in-suite test (a test process cannot
  meaningfully re-clone and re-run itself).
- **Discover-name guard (in-suite):** because `discover -p 'test_*.py'` silently skips any file that
  doesn't match the pattern, one cheap in-suite assertion guards against a misnamed file dropping
  out of the run: assert `Path("tools/test_recall.py").name` matches the `test_*.py` glob (e.g.
  `fnmatch.fnmatch("test_recall.py", "test_*.py")`), so a rename that breaks discovery fails a test
  rather than silently shrinking the suite.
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
- [ ] The broken-eval-fixture test produces exit 1 (gate works) — driven via `_run_eval(dataset)`
      on an in-memory dict, never overwriting `tools/recall_eval.json`.
- [ ] The `EvalDatasetError` test covers all three malformed-dataset modes (bad `schema_version`,
      wrong `criteria` keys, no-assertion case) → raises / exit 1 with the `eval dataset error:` message.
- [ ] The discover-name guard asserts `test_recall.py` matches the `test_*.py` pattern.
- [ ] The no-socket assertion covers both the `recall` smoke and the `eval` path.
- [ ] `RecallTestCase` subclasses `test_memory.VaultTestCase`; call sites use `run_cli([...])`.
- [ ] No-third-party-import grep is clean; suite runs on a fresh clone with no install.
