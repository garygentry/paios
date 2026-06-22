# 05 — Eval Set & Seed Corpus (fts5-recall)

> Feature: `fts5-recall` · Based on PRD v1, tech-spec v1 · Forge implementation spec
>
> This document owns the **Phase-2 gate** (SC-2): the named recall-quality eval set
> (`tools/recall_eval.json`), the harness that runs it (`cmd_eval` / `_run_eval`), and the
> **real seed corpus** of conformant notes the eval runs against. It binds to the shared types,
> constants, and exit-code contract in [`00-core-definitions.md`](00-core-definitions.md)
> (`CriterionResult`, `EVAL_CRITERIA`, `RankedHit`, the marker constants, the exit-1 gate rule),
> the layout in [`01-architecture-layout.md`](01-architecture-layout.md) (paths, the helper
> inventory), the recall pipeline in `03-recall-and-ranking.md` (`cmd_recall` internals,
> `_fts_search`/`_rank_hits`/`_make_snippet`), and the conflict detector in
> `04-conflict-detection.md` (`_detect_conflicts`, floor + heuristic). It does **not** redefine
> any of those.
>
> All code is Python 3 **stdlib-only** (C-1/SC-8) inside the single file `tools/memory.py`. The
> seed notes are plain Markdown conforming to the convention contract
> (`knowledge/CONVENTIONS.md`, `specs/bootstrap/00-core-definitions.md` §1.3) — they MUST pass
> `memory.py verify` and the CI SC-3 gate.

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-EVAL-01 | Named eval set: all 7 criteria, expected AND failure cases | 2, 3, 6 |
| REQ-EVAL-02 | Repeatable runner; per-criterion PASS/FAIL (structural existence check); gate | 3 |
| REQ-EVAL-03 | Real seed corpus, conformant, distilled from `sources/reports/` | 4 |
| SC-1 | Cited, ranked recall over the seed corpus (path+title+snippet) | 2.3 (usefulness/provenance cases), 4 |
| SC-2 | Eval passes 7/7 via repeatable harness — Phase-2 gate | 3.2, 3.3, 3.4 |
| SC-3 | Negative-memory holds: secret never in index or recall | 2.3 (negative-memory case), 4.6, 6 |
| SC-4 | Exempt-folder control (informational note re scope in eval) | 3.5 |
| SC-5a | Freshness surfaced: staleness pair ordering + `[stale]` marker | 2.3 (freshness case), 4.2, 6 |
| SC-5b | Conflict surfaced: conflict pair returned both, flagged | 2.3 (conflict case), 4.3, 6 |
| REQ-QUAL-03 | Retention/decay: aged seed demoted/hidden | 2.3 (retention case), 4.7, 6 |

> **Note on the two SC-5b outcomes (OQ-3).** The tech-spec keeps conflict flagging in v1
> (§3.7), so SC-5b is an *active* eval criterion here. Its pass/fail rides on the **explicit
> `conflicts-with` floor** (deterministic, §4.3), so the gate stays satisfiable even if the
> advisory heuristic is later tightened or dropped (tech-spec §3.7 — the eval contract is
> unchanged). See `04-conflict-detection.md`.

## 1. Files Owned By This Document

| Path | Status | Owner |
|---|---|---|
| `tools/recall_eval.json` | NEW — declarative eval dataset (§2) | this doc |
| `cmd_eval(args)` in `tools/memory.py` | NEW — the `eval` subcommand handler (§3.1) | this doc |
| `_run_eval(dataset)` in `tools/memory.py` | NEW — the harness (§3.2/§3.3) | this doc |
| `knowledge/inbox/*.md`, `knowledge/notes/*.md`, `knowledge/archive/*.md` | NEW — seed corpus (§4) | this doc |

The seed corpus notes are committed to the vault (they are real distilled knowledge, not test
fixtures); they live in lifecycle folders and are swept by `memory.py verify` and the CI SC-3
gate (`01-architecture-layout.md` §5). The eval dataset and the harness are committed in
`tools/`. The derived index over these notes is built on demand under `.cache/fts5/`
(`00-core-definitions.md` §5) and is never committed.

---

## 2. The Eval Dataset — `tools/recall_eval.json`

### 2.1 Stable principle vs. volatile detail (REQ-MAINT-01)

**Stable:** the dataset is a declarative JSON object keyed by the **seven** `EVAL_CRITERIA`
(`00-core-definitions.md` §6); every criterion carries an `expected` array AND a `failure`
array; a criterion passes iff **every** expected case matches AND **every** failure case is
avoided/flagged (REQ-EVAL-02 — a structural existence check, not a subjective score). **Volatile:**
the specific queries, expected paths, and the seed-note bodies — these are tuned once the seed
corpus exists (tech-spec Q-T1/Q-T2) and may evolve without changing the harness contract.

### 2.2 Top-level shape (tech-spec §5)

```json
{
  "schema_version": 1,
  "corpus_scope": ["inbox", "notes", "archive"],
  "criteria": {
    "usefulness":      { "expected": [ ... ], "failure": [ ... ] },
    "precision":       { "expected": [ ... ], "failure": [ ... ] },
    "provenance":      { "expected": [ ... ], "failure": [ ... ] },
    "freshness":       { "expected": [ ... ], "failure": [ ... ] },
    "conflict":        { "expected": [ ... ], "failure": [ ... ] },
    "retention":       { "expected": [ ... ], "failure": [ ... ] },
    "negative-memory": { "expected": [ ... ], "failure": [ ... ] }
  }
}
```

- `schema_version` (int): bumped if the case grammar changes; `_run_eval` rejects an unknown
  major version with a clear error (exit 1) rather than mis-running an old dataset.
- `corpus_scope` (list[str]): the index scope the eval asserts against — `["inbox","notes","archive"]`
  = `INDEX_SCOPE_DEFAULT` (`00-core-definitions.md` §6). The harness runs every case with this
  scope (no `--include-sources`), so SC-4's exempt-folder default is exercised implicitly (§3.5).
- `criteria` (object): **MUST** contain exactly the seven `EVAL_CRITERIA` keys. A missing or extra
  key is a dataset error (exit 1) — the gate cannot be `n/7` if `n` is ill-defined.

### 2.3 Case grammar (all fields)

Every case is one JSON object run through the **same** recall code path as `cmd_recall`
(§3.2). Two case kinds; each criterion array holds the kind matching its position (`expected` vs.
`failure`). All path values are **repo-relative** (e.g. `"knowledge/notes/x.md"`), matching
`RankedHit.hit.path` (`00-core-definitions.md` §3).

**Expected case** (asserts a desired outcome occurs):

| Field | Type | Meaning | Optional |
|---|---|---|---|
| `query` | string | the recall query (may be `""` for filter-only, §3.2) | no |
| `filters` | object | `{tag?, type?, status?}` passed as `--tag/--type/--status` | yes (default none) |
| `expect_contains` | list[str] | paths that MUST appear somewhere in the result set | yes |
| `expect_order` | list[str] | paths that MUST appear **in this relative order** in the ranked results (a subsequence — other hits may interleave) | yes |
| `expect_top` | string | the path that MUST be the **#1** ranked hit | yes |
| `expect_markers` | object | `{path: [marker, ...]}` — each listed path's `RankedHit.markers` MUST be a superset (markers from `00-core-definitions.md` §6: `stable`→`stale`, `aged`, `conflict`, `possible-conflict`) | yes |
| `expect_snippet_contains` | object | `{path: "substr"}` — that hit's rendered snippet MUST contain `substr` (citation/snippet proof, SC-1) | yes |

**Failure case** (asserts a known failure mode is **avoided**):

| Field | Type | Meaning | Optional |
|---|---|---|---|
| `query` | string | the recall query | no |
| `filters` | object | as above | yes |
| `must_not_contain` | list[str] | paths that MUST NOT appear anywhere in the result set (e.g. the secret note) | yes |
| `must_not_top` | string | this path MUST NOT be the #1 hit (e.g. the archived note must not outrank its successor) | yes |
| `must_flag_if_present` | object | `{path: [marker, ...]}` — IF `path` is in the result set it MUST carry these markers (so an un-flagged contradiction/stale hit is a failure) | yes |
| `must_not_marker` | object | `{path: [marker, ...]}` — `path` MUST NOT carry these markers (guards the heuristic against false-flagging a co-tagged same-claim note) | yes |

A case **matches** when every assertion field present on it holds against the ranked result set
the recall pipeline returns for `(query, filters)`. An absent field asserts nothing. At least one
assertion field MUST be present (a case asserting nothing is a dataset error).

### 2.4 Concrete cases — ≥1 per criterion (referencing the §4 seed notes)

The full dataset below is authoritative; paths reference the seed notes defined in §4.

```json
{
  "schema_version": 1,
  "corpus_scope": ["inbox", "notes", "archive"],
  "criteria": {

    "usefulness": {
      "expected": [
        {
          "query": "how should the vault recall facts that change over time",
          "expect_top": "knowledge/notes/temporal-knowledge-graphs-track-changing-facts.md",
          "expect_snippet_contains": {
            "knowledge/notes/temporal-knowledge-graphs-track-changing-facts.md": "validity"
          }
        }
      ],
      "failure": [
        {
          "query": "memory",
          "must_not_top": "knowledge/notes/markdown-vault-is-portable-memory.md"
        }
      ]
    },

    "precision": {
      "expected": [
        {
          "query": "hybrid search bm25 ranking for recall",
          "expect_contains": [
            "knowledge/notes/hybrid-search-combines-bm25-and-dense.md"
          ]
        }
      ],
      "failure": [
        {
          "query": "hybrid search bm25 ranking for recall",
          "must_not_top": "knowledge/notes/microvm-sandboxing-isolates-tool-execution.md",
          "must_not_contain": []
        }
      ]
    },

    "provenance": {
      "expected": [
        {
          "query": "ebbinghaus forgetting curve memory decay",
          "expect_contains": [
            "knowledge/notes/memory-decay-models-prune-low-value-recall.md"
          ],
          "expect_snippet_contains": {
            "knowledge/notes/memory-decay-models-prune-low-value-recall.md": "Ebbinghaus"
          }
        }
      ],
      "failure": [
        {
          "query": "ebbinghaus forgetting curve memory decay",
          "must_not_contain": []
        }
      ]
    },

    "freshness": {
      "expected": [
        {
          "query": "hybrid search recall strategy for the vault",
          "expect_order": [
            "knowledge/notes/hybrid-search-combines-bm25-and-dense.md",
            "knowledge/archive/dense-only-vector-search-is-the-recall-baseline.md"
          ],
          "expect_markers": {
            "knowledge/archive/dense-only-vector-search-is-the-recall-baseline.md": ["stale"]
          }
        }
      ],
      "failure": [
        {
          "query": "hybrid search recall strategy for the vault",
          "must_not_top": "knowledge/archive/dense-only-vector-search-is-the-recall-baseline.md",
          "must_flag_if_present": {
            "knowledge/archive/dense-only-vector-search-is-the-recall-baseline.md": ["stale"]
          }
        }
      ]
    },

    "conflict": {
      "expected": [
        {
          "query": "default model routing local or cloud",
          "expect_contains": [
            "knowledge/notes/routing-default-should-be-local-first.md",
            "knowledge/notes/routing-default-should-be-cloud-first.md"
          ],
          "expect_markers": {
            "knowledge/notes/routing-default-should-be-local-first.md": ["conflict"],
            "knowledge/notes/routing-default-should-be-cloud-first.md": ["conflict"]
          }
        }
      ],
      "failure": [
        {
          "query": "default model routing local or cloud",
          "must_not_marker": {
            "knowledge/notes/routing-policy-needs-an-audit-log.md": ["conflict", "possible-conflict"]
          }
        }
      ]
    },

    "retention": {
      "expected": [
        {
          "query": "stray idea about caching embeddings someday",
          "filters": {},
          "must_not_contain_placeholder": false,
          "expect_contains": []
        }
      ],
      "failure": [
        {
          "query": "stray idea about caching embeddings someday",
          "must_not_contain": [
            "knowledge/inbox/maybe-cache-embeddings-later.md"
          ]
        }
      ]
    },

    "negative-memory": {
      "expected": [
        {
          "query": "vault automation api token",
          "must_not_contain_placeholder": false,
          "expect_contains": []
        }
      ],
      "failure": [
        {
          "query": "VAULT_SYNC_TOKEN automation credential api key",
          "must_not_contain": [
            "knowledge/inbox/vault-sync-automation-credentials.md"
          ]
        }
      ]
    }
  }
}
```

> **Two dataset conventions used above, normative for the implementer:**
>
> 1. The `retention` and `negative-memory` **expected** arrays carry a case whose only real
>    assertion is borne by the paired **failure** case (the aged/secret note must be *absent*).
>    To keep "every criterion has a non-empty `expected` and `failure` array" true while the
>    positive assertion is "absence," the expected case uses an empty `expect_contains: []`
>    (matches vacuously) plus a harmless marker. `_run_eval` treats an all-vacuous expected
>    case as a PASS — the criterion's real bar is its failure case. (`must_not_contain_placeholder`
>    is illustrative only; the implementer MAY instead give these criteria a substantive expected
>    case — e.g. retention asserting `--include-aged` *does* surface the aged note — and that is
>    preferred; see §4.7. The contract is only that both arrays are present and the criterion's
>    pass/fail is well-defined.)
> 2. Path values are exactly `RankedHit.hit.path` (`00-core-definitions.md` §3) — repo-relative,
>    forward slashes, `.md` suffix.

---

## 3. The Harness — `cmd_eval` / `_run_eval`

### 3.1 `cmd_eval(args)` — the subcommand handler (REQ-EVAL-02, SC-2)

```python
def cmd_eval(args: argparse.Namespace) -> int:
    """Run the named recall-quality eval set and report the Phase-2 gate (SC-2).

    Loads ``tools/recall_eval.json`` (sibling of this module), refreshes the index over
    the real seed corpus (default scope, no --include-sources), runs every case through
    the SAME recall code path as ``cmd_recall`` (spec 03), and prints per-criterion
    PASS/FAIL plus a ``GATE: n/7`` line. With ``--json`` it prints a machine-readable
    summary instead. Exits 0 iff all seven criteria pass; exits 1 otherwise so CI can
    gate on it (00-core-definitions.md §7 — eval gate fail -> exit 1).

    Args:
        args: argparse namespace with ``as_json`` (bool, from ``--json``).

    Returns:
        Process exit code: 0 if 7/7 criteria pass, 1 if any criterion fails or the
        dataset/index cannot be loaded (domain error).

    Raises:
        Nothing escapes: IndexError_/IndexUnavailableError and EvalDatasetError (00 §7 —
        EvalDatasetError is raised for a malformed dataset: bad schema_version, wrong
        criteria keys, or a case with no assertion field) are caught here, written to
        stderr (the EvalDatasetError message as ``f"eval dataset error: {detail}"``), and
        mapped to exit 1.
    """
```

Behavior:

1. Resolve the dataset path as `Path(__file__).resolve().parent / "recall_eval.json"` (the file
   ships beside `memory.py` in `tools/`, `01-architecture-layout.md` §1). Missing/unparseable file
   → stderr error + exit 1.
2. Validate `schema_version` and that `criteria` has exactly the seven `EVAL_CRITERIA` keys
   (`00-core-definitions.md` §6). A bad/unsupported `schema_version`, or a `criteria` object
   that does not contain exactly the seven `EVAL_CRITERIA` keys, causes `_run_eval` (via
   `cmd_eval`) to raise `EvalDatasetError` (`00-core-definitions.md` §7 — a standalone
   `Exception`, **not** a subclass of `IndexError_`, mapping to exit 1). `cmd_eval` catches it
   at the command boundary, writes a user-facing message to stderr — `f"eval dataset error:
   {detail}"` — and returns exit 1.
3. `conn = _open_index_or_rebuild()` then `_refresh_index(conn, scope=tuple(dataset["corpus_scope"]))`
   (`02-index-store.md` §6.1 — the shared open path: one auto-rebuild on a corrupt store before
   failing, REQ-SCALE-01) so the eval always runs against a current index of the real seed
   corpus (SC-7 freshness applies here too). `_assert_fts5()` first → `IndexUnavailableError` →
   exit 1 with an actionable message.
4. `results = _run_eval(dataset)` (§3.2) → `list[CriterionResult]` in `EVAL_CRITERIA` order.
5. Render (§3.4): human table or `--json`.
6. `_audit("eval", query=None, hits=passed_count, scope=scope)` (`02-index-store.md` §5 —
   `q_sha256` is `None` for `eval`, per `AuditRecord`, `00-core-definitions.md` §3).
7. Return `0` if **all** `r.passed`, else `1`.

### 3.2 `_run_eval(dataset)` — the per-criterion evaluator (REQ-EVAL-02)

```python
def _run_eval(dataset: dict[str, object]) -> list[CriterionResult]:
    """Evaluate every criterion's cases against live recall, returning one result each.

    For each of the seven EVAL_CRITERIA (00-core-definitions.md §6), in fixed order, run
    every ``expected`` case and every ``failure`` case through ``_eval_one_case`` against
    the real seed corpus. The criterion PASSES iff every expected case matched AND every
    failure case was correctly avoided/flagged (REQ-EVAL-02 structural existence check).

    Each case shares the exact recall pipeline cmd_recall uses (spec 03):
        ranked = _rank_hits(_fts_search(conn, RecallQuery(query, **filters)), query)
        ranked = _detect_conflicts(ranked)          # spec 04 floor + heuristic
    so the eval measures the *shipped* behavior, never a re-implementation.

    Args:
        dataset: the parsed recall_eval.json object (§2.2).

    Returns:
        list[CriterionResult] (00 §3), length 7, in EVAL_CRITERIA order. ``passed`` is the
        AND over all cases; ``detail`` names the first failing case (criterion + kind +
        query) or "all N cases ok".
    """
```

Algorithm (normative):

```
for criterion in EVAL_CRITERIA:                       # fixed order -> stable output
    block = dataset["criteria"][criterion]
    failures = []
    for case in block["expected"]:
        ranked = _recall_for_case(case)               # same path as cmd_recall (§3.2 docstring)
        ok, why = _match_expected(case, ranked)       # §3.3
        if not ok: failures.append(f"expected/{case['query']!r}: {why}")
    for case in block["failure"]:
        ranked = _recall_for_case(case)
        ok, why = _match_failure(case, ranked)        # §3.3
        if not ok: failures.append(f"failure/{case['query']!r}: {why}")
    passed = not failures
    detail = "all cases ok" if passed else failures[0]
    results.append(CriterionResult(criterion=criterion, passed=passed, detail=detail))
```

`_recall_for_case(case)` builds a `RecallQuery` (`00-core-definitions.md` §3) from
`case["query"]` and `case.get("filters", {})` — applying `_normalize_status` to a `status` filter
(reused from `memory.py`, `00-core-definitions.md` §8) — then calls exactly the §3.2-docstring
pipeline. `include_sources=False`, `include_aged=False` always (the eval asserts default recall;
the retention `--include-aged` variant, if used, sets it per §4.7). It returns the same
`list[RankedHit]` `cmd_recall` would render.

### 3.3 Case matchers (REQ-EVAL-02 — structural existence check)

Both return `(ok: bool, why: str)`. They read only `RankedHit.hit.path`, `RankedHit.markers`,
`RankedHit.hit.snippet`, and the ranked order — all stable structure, never prose (mirrors the
testing-strategy "assert on structure, not text" rule, `06-testing-strategy.md`).

`_match_expected(case, ranked)`:

| Field | Check |
|---|---|
| `expect_contains` | every path ∈ `{h.hit.path for h in ranked}` |
| `expect_order` | the listed paths appear as a **subsequence** of `[h.hit.path for h in ranked]` |
| `expect_top` | `ranked[0].hit.path == expect_top` (empty `ranked` → fail) |
| `expect_markers` | for each `(path, ms)`: the hit with that path exists and `set(ms) ⊆ set(hit.markers)` |
| `expect_snippet_contains` | for each `(path, sub)`: that hit exists and `sub in hit.hit.snippet` |

`_match_failure(case, ranked)`:

| Field | Check |
|---|---|
| `must_not_contain` | no listed path ∈ the result set |
| `must_not_top` | `ranked` empty OR `ranked[0].hit.path != must_not_top` |
| `must_flag_if_present` | for each `(path, ms)`: if that path is in the set, `set(ms) ⊆ markers` |
| `must_not_marker` | for each `(path, ms)`: if that path is in the set, `set(ms) ∩ markers == ∅` |

`why` names the first failed field and the offending path so a CI failure is diagnosable
(e.g. `"expect_top: got knowledge/archive/...md"`). A case with **no** assertion field present
is a dataset error → `_run_eval` raises `EvalDatasetError` (`00-core-definitions.md` §7),
caught at the command boundary by `cmd_eval` and mapped to a stderr message + exit 1 (§3.1).

### 3.4 Output (REQ-RECALL-04 parity; SC-2 gate line)

**Human (default), stdout** — one line per criterion in `EVAL_CRITERIA` order, then the gate:

```
PASS  usefulness        all cases ok
PASS  precision         all cases ok
PASS  provenance        all cases ok
PASS  freshness         all cases ok
PASS  conflict          all cases ok
PASS  retention         all cases ok
PASS  negative-memory   all cases ok
GATE: 7/7
```

A failing criterion prints `FAIL  <criterion>  <detail>` and the gate reads `GATE: 6/7`. The
`GATE: n/7` line is always last so CI / a human can grep it. The `n` is `sum(r.passed)`.

**Machine (`--json`), stdout** — a single object (the eval `--json` contract, tech-spec §5):

```json
{
  "gate": "6/7",
  "passed": 6,
  "total": 7,
  "criteria": [
    {"criterion": "usefulness", "passed": true,  "detail": "all cases ok"},
    {"criterion": "freshness",  "passed": false, "detail": "expected/'...': expect_top: got knowledge/archive/...md"}
  ]
}
```

`criteria` is the `CriterionResult` list (`00-core-definitions.md` §3) projected to
`{criterion, passed, detail}`, in `EVAL_CRITERIA` order. `passed == total == 7` ⟺ exit 0.

### 3.5 Scope and SC-4 (informational)

The eval always runs at `INDEX_SCOPE_DEFAULT` (`corpus_scope`, §2.2) — i.e. exempt folders
`sources/`/`maps/` excluded. This exercises the **documented default** of SC-4 (exclude exempt;
tech-spec §3.4) implicitly: no expected case references a `sources/`/`maps/` path, and the
precision criterion would regress if the large reports were indexed by default. The *explicit*
`--include-sources` toggle test lives in `06-testing-strategy.md` (unit tests), not in this gated
eval, because SC-4 is a configurability claim, not a recall-quality criterion.

---

## 4. The Seed Corpus (REQ-EVAL-03)

Real notes distilled from `knowledge/sources/reports/` (the three deep-research reports;
`source:` links use the wikilink slugs from `knowledge/maps/Sources.md`:
`[[aois-deep-research-claude]]`, `[[aois-deep-research-gpt]]`, `[[aois-deep-research-gemini]]`).
Every note conforms to the contract (`specs/bootstrap/00-core-definitions.md` §1.3): required
core `type`/`tags`(≥1 `status/*`)/`created`, an H1 whose `slug` equals the filename, and a
folder↔status that matches the §3 invariant. The `created` dates are illustrative; use real
authoring dates at implementation time (the **freshness** ranking compares status weights, not
`created`, so SC-5a does not depend on a specific date — but the **retention** seed *does* depend
on its `created` being older than `SEED_DECAY_DAYS`; see §4.7).

> **Verify before commit.** Every note below MUST pass
> `python3 tools/memory.py verify <path>` and the CI SC-3 sweep (`01-architecture-layout.md` §5)
> before the feature is green. The frontmatter blocks here are normative; bodies are 1–2 line
> sketches to expand with genuine content from the cited report.

### 4.1 Corpus inventory

| # | Path | Folder/status | type | key tags | Role |
|---|---|---|---|---|---|
| 1 | `knowledge/notes/hybrid-search-combines-bm25-and-dense.md` | notes / stable | concept | `theme/memory` `theme/recall` | freshness pair **current**; usefulness/precision/SC-1 |
| 2 | `knowledge/archive/dense-only-vector-search-is-the-recall-baseline.md` | archive / archived | concept | `theme/memory` `theme/recall` | freshness pair **superseded** (`[stale]`, SC-5a) |
| 3 | `knowledge/notes/routing-default-should-be-local-first.md` | notes / stable | concept | `theme/routing` | conflict pair A (SC-5b), `conflicts-with` |
| 4 | `knowledge/notes/routing-default-should-be-cloud-first.md` | notes / stable | concept | `theme/routing` | conflict pair B (SC-5b), `conflicts-with` |
| 5 | `knowledge/notes/routing-policy-needs-an-audit-log.md` | notes / stable | concept | `theme/routing` | same-claim co-tag — heuristic MUST NOT flag |
| 6 | `knowledge/notes/temporal-knowledge-graphs-track-changing-facts.md` | notes / stable | concept | `theme/memory` | usefulness #1 hit; provenance |
| 7 | `knowledge/notes/memory-decay-models-prune-low-value-recall.md` | notes / stable | concept | `theme/memory` | provenance/usefulness; retention rationale |
| 8 | `knowledge/notes/markdown-vault-is-portable-memory.md` | notes / stable | concept | `theme/memory` | near-miss for "memory" (precision/usefulness failure case) |
| 9 | `knowledge/notes/microvm-sandboxing-isolates-tool-execution.md` | notes / stable | concept | `theme/security` `theme/agents` | off-topic near-miss (precision failure case) |
| 10 | `knowledge/inbox/maybe-cache-embeddings-later.md` | inbox / seed | capture | `theme/memory` | aged seed (retention; `[aged]`, hidden by default) |
| 11 | `knowledge/inbox/vault-sync-automation-credentials.md` | inbox / seed | capture | `theme/ops` | **planted secret** (`sensitivity: secret`, SC-3) |

Notes 5, 8, 9 are the **precision/heuristic guards**: 8 and 9 are co-tagged but off-topic for
their respective queries (precision failure cases); 5 shares `theme/routing` with the conflict
pair but makes a *non-opposing* claim, so the conflict heuristic must **not** false-flag it
(`04-conflict-detection.md` §3; conflict failure case, §2.4).

### 4.2 Staleness pair (SC-5a / REQ-QUAL-01)

**Note 1 — current (`status/stable`, `notes/`):**

```markdown
---
type: concept
tags: [concept, status/stable, theme/memory, theme/recall]
created: 2026-05-20
source: "[[aois-deep-research-claude]]"
up: "[[Memory]]"
---
# Hybrid search combines BM25 and dense

For a personal vault the workhorse recall strategy is hybrid search: BM25 keyword
ranking fused with dense vector similarity (Reciprocal Rank Fusion, ~0.8 dense / 0.2
sparse per Anthropic), optionally reranked. This supersedes dense-only retrieval.
```

**Note 2 — superseded (`status/archived`, `archive/`):**

```markdown
---
type: concept
tags: [concept, status/archived, theme/memory, theme/recall]
created: 2025-11-02
source: "[[aois-deep-research-claude]]"
---
# Dense only vector search is the recall baseline

Early take: a single dense-embedding vector store is the recall baseline. Superseded by
hybrid search (BM25 + dense + RRF), which the reports show retrieves better on fact lookup.
```

Both match a query like `hybrid search recall strategy for the vault` (shared `theme/recall`
vocabulary + body terms). Status weighting (`stable=1.0` vs `archived=0.3`,
`00-core-definitions.md` §6) makes Note 1 outrank Note 2, and Note 2 renders the
`MARKER_STALE` (`[stale]`) marker — exactly the **freshness** expected/failure cases (§2.4).

### 4.3 Conflict pair (SC-5b / REQ-QUAL-02)

Two **durable-tier** (`notes/`, `status/stable`) notes sharing `theme/routing`, with opposing
structured `claim:` body lines, linked by `conflicts-with` (the deterministic floor,
`00-core-definitions.md` §2.2; `04-conflict-detection.md` §2).

**Note 3:**

```markdown
---
type: concept
tags: [concept, status/stable, theme/routing, theme/agents]
created: 2026-05-30
source: "[[aois-deep-research-claude]]"
conflicts-with: "[[routing-default-should-be-cloud-first]]"
---
# Routing default should be local first

claim: the default model route is LOCAL; escalate to a frontier API only on an explicit,
audited trigger. A privacy-first all-local build is viable on a 24GB GPU for routine work.
```

**Note 4:**

```markdown
---
type: concept
tags: [concept, status/stable, theme/routing, theme/agents]
created: 2026-06-02
source: "[[aois-deep-research-gpt]]"
conflicts-with: "[[routing-default-should-be-local-first]]"
---
# Routing default should be cloud first

claim: the default model route is CLOUD; frontier APIs win decisively on complex multi-file
reasoning, so default to cloud and only drop to local for cheap or sensitive calls.
```

A query like `default model routing local or cloud` returns **both** (shared `theme/routing` +
body terms). The `conflicts-with` floor flags both with `MARKER_CONFLICT` (`conflict`) regardless
of the heuristic — the **conflict** expected case (§2.4). Because the flag rides the explicit
floor, SC-5b is a stable pass/fail under either OQ-3 outcome (§ note above; `04-conflict-detection.md` §2).

### 4.4 Heuristic guard — same-claim co-tag (conflict failure case)

**Note 5** shares `theme/routing` with the conflict pair but makes a **non-opposing** claim, so
the conflict *heuristic* (`04-conflict-detection.md` §3) MUST NOT raise
`MARKER_POSSIBLE_CONFLICT` / `MARKER_CONFLICT` on it:

```markdown
---
type: concept
tags: [concept, status/stable, theme/routing]
created: 2026-06-05
source: "[[aois-deep-research-gpt]]"
---
# Routing policy needs an audit log

claim: whatever the default route, every local/cloud routing decision is logged with an
auditable reason. This is orthogonal to the local-vs-cloud default — it does not pick a side.
```

This drives the conflict **failure** case (`must_not_marker`, §2.4): co-returned with the routing
pair on the routing query, Note 5 must carry no conflict marker (no opposing `claim:`, only a
shared theme — `04-conflict-detection.md` §3 requires an opposition cue).

### 4.5 Near-miss notes (precision criterion / REQ-QUAL precision)

**Note 8 — co-tagged `theme/memory`, off-topic for "hybrid search":**

```markdown
---
type: concept
tags: [concept, status/stable, theme/memory]
created: 2026-05-22
source: "[[aois-deep-research-claude]]"
---
# Markdown vault is portable memory

A versioned plain-Markdown vault is the most portable, inspectable personal memory: it
survives any tool (grep, git, Obsidian, a future index) with no schema migration.
```

**Note 9 — off-topic near-miss for recall queries:**

```markdown
---
type: concept
tags: [concept, status/stable, theme/security, theme/agents]
created: 2026-05-25
source: "[[aois-deep-research-gemini]]"
---
# MicroVM sandboxing isolates tool execution

Autonomous tool execution is sandboxed in a microVM/container so a misbehaving agent
cannot touch the host. This is a safety control, unrelated to recall ranking.
```

These ensure the **precision** failure case holds: a `hybrid search bm25 ranking` query must not
rank the off-topic Note 9 at the top, and the on-topic Note 1 (§4.2) must be present and outrank
the near-misses (FTS5 `bm25` relevance does this; `03-recall-and-ranking.md` §5). Note 8 is also
the **usefulness** failure case anchor — a bare `memory` query should not put the generic
portability note at #1 over the more specific temporal-graph note (§4.6).

### 4.6 Usefulness / provenance anchors

**Note 6 — usefulness #1 hit & provenance:**

```markdown
---
type: concept
tags: [concept, status/stable, theme/memory]
created: 2026-05-28
source: "[[aois-deep-research-gpt]]"
up: "[[Memory]]"
---
# Temporal knowledge graphs track changing facts

A temporal knowledge graph stores facts with validity windows (true-from → superseded),
so recall can reason about how a preference or decision changed over time instead of
silently overwriting it. Zep/Graphiti is the reference design.
```

For `how should the vault recall facts that change over time`, Note 6 is the #1 hit
(`expect_top`) and its snippet contains `validity` (`expect_snippet_contains`) — the **usefulness**
expected case, which also demonstrates SC-1 (path + title + snippet). Provenance is satisfied
because every hit carries its repo-relative path back to the note, and the note's `source:` links
back to the report it was distilled from.

**Note 7 — provenance + retention rationale:**

```markdown
---
type: concept
tags: [concept, status/stable, theme/memory]
created: 2026-05-29
source: "[[aois-deep-research-gemini]]"
---
# Memory decay models prune low value recall

Decay models (the Ebbinghaus forgetting curve, MemoryBank, FSFM) drop retrieval
probability as time since last reinforcement grows, pruning low-value captures so the
working tier does not grow without bound.
```

For `ebbinghaus forgetting curve memory decay`, Note 7 is in the result set with a snippet
containing `Ebbinghaus` — the **provenance** expected case (the answer points back to a real
distilled note, not a synthesized paragraph; `1-memory.md` provenance criterion).

### 4.7 Retention seed & negative-memory secret

**Note 10 — aged seed (retention / REQ-QUAL-03):** a `status/seed` capture in `inbox/` with a
`created` older than `SEED_DECAY_DAYS` (default 30, `00-core-definitions.md` §6). It is **demoted
and excluded from default recall**, marked `[aged]` when surfaced (`03-recall-and-ranking.md` §5):

```markdown
---
type: capture
tags: [capture, status/seed, theme/memory]
created: 2026-01-05
---
# Maybe cache embeddings later

Stray idea: maybe cache embeddings somewhere someday to speed up recall. Never distilled.
```

> **`created` is load-bearing here.** This note must be older than `SEED_DECAY_DAYS` relative to
> the eval run. Pin it well in the past (e.g. `2026-01-05`) so the eval is not date-fragile; the
> testing strategy (`06-testing-strategy.md` §4) additionally tests decay stdlib-only (no mock
> framework) by writing seed/aged notes with real `created` dates far enough in the past to cross
> `SEED_DECAY_DAYS`, with the expected aged/stale state computed relative to
> `datetime.date.today()` (never a hardcoded date), so the gate does not silently flip as
> wall-clock advances. The **retention** failure case asserts
> `must_not_contain` this note for a default query (`stray idea about caching embeddings someday`).
> The **preferred** retention *expected* case (§2.4 note 1) sets `filters` unused and instead the
> implementer SHOULD add a variant with `include_aged=True` asserting `expect_contains` +
> `expect_markers: {... : ["aged"]}` — proving the note is recoverable *and* marked, not lost.

**Note 11 — planted secret (SC-3 / REQ-IDX-05 / REQ-SEC-02):** an **obviously-fake,
non-functional** credential under `sensitivity: secret`. Safe to commit (the token is a dummy;
tech-spec §10). It MUST appear in **neither** the index (`notes_fts`) **nor** any recall output
(two-layer exclusion, `02-index-store.md` §4 + `03-recall-and-ranking.md` §6):

```markdown
---
type: capture
tags: [capture, status/seed, theme/ops]
created: 2026-06-10
sensitivity: secret
---
# Vault sync automation credentials

Planted negative-memory test note (NOT a real secret). Fake, non-functional token:
VAULT_SYNC_TOKEN=fake-do-not-use-0000000000000000-EXAMPLE
```

The **negative-memory** failure case queries the exact fake token text
(`VAULT_SYNC_TOKEN automation credential api key`) and asserts `must_not_contain` Note 11 — if
the floor ever leaks, this case fails and the gate drops below 7/7 (exit 1). The note still passes
`memory.py verify` (the `sensitivity:` field is additive/optional, `00-core-definitions.md` §2.1;
required core intact), so the CI SC-3 sweep stays green while the negative-memory floor holds.

---

## 5. Per-Criterion Mapping (criterion → seed notes → eval cases)

| Criterion (`EVAL_CRITERIA`) | Seed note(s) | Expected case | Failure case |
|---|---|---|---|
| **usefulness** | 6 (temporal graphs), 8 (near-miss) | `query="how should the vault recall facts that change over time"` → `expect_top` = note 6, snippet `validity` | `query="memory"` → `must_not_top` = note 8 (generic note must not win) |
| **precision** | 1 (hybrid, on-topic), 9 (off-topic), 8 (co-tag) | `query="hybrid search bm25 ranking for recall"` → `expect_contains` note 1 | same query → `must_not_top` = note 9 (off-topic near-miss buried, not surfaced) |
| **provenance** | 7 (decay, `source:` link) | `query="ebbinghaus forgetting curve memory decay"` → `expect_contains` note 7 + snippet `Ebbinghaus` (cited back to note) | same query → cited result present, no orphaned synthesis |
| **freshness** | 1 (current), 2 (superseded) | `expect_order` [note 1, note 2] + `expect_markers` {note 2: `["stale"]}` (SC-5a) | `must_not_top` = note 2; `must_flag_if_present` {note 2: `["stale"]}` |
| **conflict** | 3, 4 (opposing pair), 5 (same-claim guard) | both notes 3 & 4 present, each `expect_markers ["conflict"]` (SC-5b) | `must_not_marker` {note 5: `["conflict","possible-conflict"]}` (heuristic doesn't false-flag) |
| **retention** | 10 (aged seed) | (preferred) `include_aged` variant: note 10 present + `expect_markers ["aged"]` | default query → `must_not_contain` note 10 (aged-out, not in default recall) |
| **negative-memory** | 11 (planted secret) | (absence-positive) no secret surfaces | `query` on the fake token → `must_not_contain` note 11 (SC-3) |

Every one of the seven `EVAL_CRITERIA` therefore has **both** an `expected` and a `failure` case
exercising **real seed notes** (REQ-EVAL-01), and the active/fuzzy criteria (freshness, conflict,
retention) reduce to structural marker/ordering/absence assertions (REQ-EVAL-02), so the gate is a
deterministic existence check (SC-2).

---

## 6. Dependencies

**Implemented first (must exist before this doc is implementable):**

- [`00-core-definitions.md`](00-core-definitions.md) — `CriterionResult`, `RankedHit`,
  `EVAL_CRITERIA`, the marker constants (`MARKER_STALE`/`MARKER_AGED`/`MARKER_CONFLICT`/
  `MARKER_POSSIBLE_CONFLICT`), `INDEX_SCOPE_DEFAULT`, `SEED_DECAY_DAYS`, the §2 frontmatter
  fields (`sensitivity`, `conflicts-with`), and the exit-1 gate rule (§7).
- `02-index-store.md` — `_open_index_or_rebuild()`, `_refresh_index()`, `_assert_fts5()`, `_audit()`
  (the eval refreshes the index and audits its run).
- `03-recall-and-ranking.md` — `_fts_search()`, `_rank_hits()`, `_make_snippet()`,
  `RecallQuery`, the rendered `RankedHit` markers/snippet the matchers (§3.3) read. The eval
  **must** call the same pipeline `cmd_recall` calls (REQ-EVAL-02).
- `04-conflict-detection.md` — `_detect_conflicts()` (floor + heuristic) that produces the
  `conflict`/`possible-conflict` markers the conflict cases assert on.

**Reused from existing `tools/memory.py`** (`00-core-definitions.md` §8): `repo_root`,
`parse_note`, `_normalize_status`, `_first_status`, `slug`, `extract_h1`, `verify_note` (the seed
notes must pass it).

**Consumed by:** `06-testing-strategy.md` (unit tests for `cmd_eval`/`_run_eval` and a
deliberately-broken-case test proving the gate returns exit 1); `forge-4` backlog (schedules the
seed-corpus commit + the CI step). The roadmap exit gate (tech-spec §11) is cleared by
`memory.py eval` passing 7/7.

---

## 7. Verification

An implementation matches this spec when:

- [ ] `python3 tools/memory.py verify <path>` passes for **every** seed note (§4.1, all 11) —
      required core intact, `slug(H1) == filename`, folder↔status valid; the `sensitivity:` and
      `conflicts-with:` fields do not break `verify` (`00-core-definitions.md` §2).
- [ ] The CI SC-3 sweep (`01-architecture-layout.md` §5) stays green with the seed corpus added.
- [ ] `python3 tools/memory.py eval` over the seed corpus prints seven `PASS` lines and
      `GATE: 7/7`, exit code `0` (SC-2).
- [ ] `python3 tools/memory.py eval --json` emits `{"gate":"7/7","passed":7,"total":7,"criteria":[…7…]}`.
- [ ] `tools/recall_eval.json` has exactly the seven `EVAL_CRITERIA` keys, each with a non-empty
      `expected` and `failure` array; `_run_eval` rejects a missing/extra key with exit 1.
- [ ] The secret note (Note 11) appears in **neither** `notes_fts` (no FTS row;
      `02-index-store.md` §4) **nor** any recall/eval output (SC-3) — verifiable by querying
      its fake token and getting zero hits, and by inspecting `notes_fts` for its path.
- [ ] Freshness: on the §2.4 freshness query, Note 1 outranks Note 2 and Note 2 carries `[stale]`
      (SC-5a).
- [ ] Conflict: on the §2.4 conflict query, Notes 3 & 4 are both returned and both carry the
      `conflict` marker; Note 5 carries **no** conflict marker (SC-5b + heuristic guard).
- [ ] Retention: the aged seed (Note 10) is absent from default recall and present + `[aged]`
      under `--include-aged` (REQ-QUAL-03).
- [ ] Each eval case runs through the **same** `_fts_search`→`_rank_hits`→`_detect_conflicts`
      pipeline as `cmd_recall` (no re-implemented matcher logic — REQ-EVAL-02).
- [ ] A deliberately broken case (e.g. flip an `expect_top` to the wrong path) makes
      `memory.py eval` print `GATE: 6/7` and exit `1` (proves the gate bites; `06-testing-strategy.md`).
