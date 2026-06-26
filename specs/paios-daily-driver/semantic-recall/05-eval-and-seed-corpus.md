# 05 — Extended Eval Gate & Semantic Seed Corpus (semantic-recall)

> Feature: `semantic-recall` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec
>
> This document owns the **acceptance gate** for semantic-recall (the REQ-MEM-05 gate,
> cross-ref REQ-ROAD-03): the extension of the shipped recall-quality eval harness
> (`tools/memory.py eval` over `tools/recall_eval.json`) with an independently-scored
> **`semantic`** criterion, the **coordinated `memory.py` + `recall_eval.json` edit** that
> makes the closed-set guard accept it, and the **real seed corpus** of conformant notes the
> paraphrase queries run against.
>
> It binds to — and does **not** redefine — the shared definitions in
> [`00-core-definitions.md`](00-core-definitions.md): `EVAL_CRITERIA` (the amended eight-key
> tuple, §6), the **new** `EVAL_SCHEMA_VERSION` constant and the **DB-vs-eval version
> decoupling** (§6, the canonical owner of that edit), `SCHEMA_VERSION` (now `2`, §4), the
> exit-code contract (§7, the eval gate is now `8/8`), and `RRF_K`. It also binds to the
> layout in [`01-architecture-layout.md`](01-architecture-layout.md) (the `memory.py` edit map
> §2.1, the `recall_eval.json` location) and to the inherited `fts5-recall` harness
> (`cmd_eval`, `_run_eval`, `_validate_eval_dataset`, `_recall_for_case`, `_match_expected`,
> `_match_failure`, `CriterionResult`) which it **extends**, never re-implements.
>
> All eval-harness code is Python 3 **stdlib-only** inside `tools/memory.py` (the
> `ImportHygieneTest` floor; `01` §6.3). The seed notes are plain Markdown conforming to the
> convention contract and MUST pass `python3 tools/memory.py verify` and the CI SC-3 gate
> (REQ-EVAL-03).

## Requirement Coverage

| REQ ID | Requirement | Section |
|--------|-------------|---------|
| REQ-EVAL-01 | Eval harness extended with paraphrase/semantic queries (expected + failure) | 3 (the `semantic` block), 5 (seed notes) |
| REQ-EVAL-02 | Acceptance gate: no Phase-1 regression AND meet-or-beat on the new semantic set (REQ-MEM-05) | 6 (ship gate), 4 (the coordinated edit) |
| REQ-EVAL-03 | Net-new seed notes are real, conformant, pass `verify` + CI SC-3 | 5 (seed corpus) |
| REQ-MEM-05 (xref REQ-ROAD-03) | The memory-eval acceptance gate cleared | 6 (ship gate), 4 (edit) |
| SC-1 | Recall surfaces meaning-relevant notes FTS5-only misses on paraphrase queries | 3 (`semantic` expected cases), 5 (seed notes that share meaning not wording) |
| SC-2 | Extended eval passes the gate (no regression + meet-or-beat) | 6 (ship gate) |

> **Where the surrounding requirements live.** The retrieval behavior the `semantic` criterion
> *measures* (RRF fusion, `origin`, degradation, freshness/conflict preservation) is specified
> in spec `04`; the embeddings table and refresh in spec `03`; the `semantic.py` API in spec
> `02`; the test suite (`test_semantic.py`, the `ImportHygieneTest` amendment) in spec `06`.
> This doc owns **only** the eval/gate/seed-corpus slice and the closed-set edit that unblocks
> it.

## 1. Files Owned By This Document

| Path | Status | Owner |
|---|---|---|
| `tools/recall_eval.json` | EDIT — add the `semantic` criterion block (§3); `schema_version` stays `1` | this doc |
| `tools/memory.py` — `EVAL_CRITERIA` (line ~116) | EDIT — add `"semantic"` (eight keys) (§4a, `00` §6) | this doc |
| `tools/memory.py` — `EVAL_SCHEMA_VERSION` constant | NEW — decouple from `SCHEMA_VERSION` (§4b, `00` §6) | this doc |
| `tools/memory.py` — `_validate_eval_dataset` (line ~2132) | EDIT — compare `EVAL_SCHEMA_VERSION`; reword "seven"→"eight" (§4b, §4a) | this doc |
| `tools/memory.py` — every other "seven" reference (lines ~115, 183, 382, docstrings) | EDIT — reword to the amended set (§4a) | this doc |
| `tools/test_recall.py` — `_valid_eval_dataset()` helper (line ~707) | EDIT — build fixtures with `schema_version: memory.EVAL_SCHEMA_VERSION` (NOT `SCHEMA_VERSION`); reword its `:699` docstring "all 7 criteria" → "all `EVAL_CRITERIA` criteria" (§4b) | this doc + `06` §4 |
| `knowledge/notes/*.md`, `knowledge/maps/*.md` (semantic seed notes) | NEW — conformant seed corpus (§5) | this doc |

> The harness functions themselves (`cmd_eval`, `_run_eval`, `_match_expected`,
> `_match_failure`, `_recall_for_case`) are **shipped and unchanged** — they already iterate
> `for crit in EVAL_CRITERIA`, so adding a key automatically scores the new criterion. The
> only behavioral edit is the closed-set guard and the constant decoupling (§4). The seed notes
> are committed to the vault (real distilled knowledge, not fixtures) and are swept by `verify`
> + CI SC-3. The derived embedding/FTS5 index over them is built on demand under `.cache/fts5/`
> and never committed (`00` §4).

---

## 2. How the existing harness already scores a new criterion

The shipped harness (read from `tools/memory.py`) is criterion-agnostic by construction:

- `_run_eval(dataset)` (`memory.py:2165`) loops `for crit in EVAL_CRITERIA:` and runs each
  block's `expected`/`failure` cases through `_recall_for_case` → `_match_expected` /
  `_match_failure`, appending one `CriterionResult` per criterion (`memory.py:375`).
- `cmd_eval(args)` (`memory.py:2226`) computes `passed = sum(r.passed)`, `total = len(results)`,
  renders `GATE: {passed}/{total}`, and returns `0 if passed == total else 1`.

**Consequence:** once `"semantic"` is in `EVAL_CRITERIA` *and* `recall_eval.json` carries a
matching `semantic` block, the eval automatically becomes an **8/8** gate that scores the
semantic set **independently** (its own `CriterionResult`), exactly as REQ-EVAL-02 frames it
("meet-or-beat on the new semantic set"). No new harness code is needed — **only** the
coordinated edit in §4. The `GATE:` denominator becomes `8` because it is `len(results)`, which
is computed, not hardcoded — but the human-readable/docstring "seven" wording is hardcoded and
MUST be updated (§4a).

The crucial point this document exists to enforce: **the closed-set validator
(`_validate_eval_dataset`) will reject the dataset unless `EVAL_CRITERIA` and the
`recall_eval.json` `criteria` keys are edited together, and unless the eval `schema_version`
is decoupled from the DB `SCHEMA_VERSION` bump (`00` §4).** That is §4.

---

## 3. The `semantic` criterion block (REQ-EVAL-01, SC-1)

A new criterion appended to `recall_eval.json` under `criteria`. It reuses the **exact case
grammar** of the shipped dataset (`fts5-recall` `05` §2.3; the live `recall_eval.json`):
`expected` cases assert a desired outcome (`expect_contains` / `expect_top` /
`expect_snippet_contains`), `failure` cases assert a known failure mode is avoided
(`must_not_contain` / `must_not_top`). The validator's per-case assertion-field check
(`_EXPECTED_ASSERTIONS` / `_FAILURE_ASSERTIONS`, `memory.py:2021`) applies unchanged.

**What makes these cases `semantic`:** the `query` strings are **paraphrases** — they share
*meaning* but **no salient wording** with the expected note. They would **miss** under
FTS5-only lexical recall (no shared terms → no bm25 row) and only succeed because semantic
embedding recall surfaces the note by meaning, then RRF fusion (spec `04` §2) ranks it. This
is the empirical proof of SC-1 ("surfaces meaning-relevant notes the FTS5-only recall misses")
and the meet-or-beat half of REQ-EVAL-02.

### 3.1 The block (drop-in, matching the existing JSON shape)

Inserted as the **eighth** key under `"criteria"` in `tools/recall_eval.json` (schema_version
stays `1`). Paths reference the seed notes in §5.

```json
"semantic": {
  "expected": [
    {
      "query": "how do we pick which model runs a task?",
      "expect_contains": [
        "knowledge/notes/model-routing-policy.md"
      ],
      "expect_top": "knowledge/notes/model-routing-policy.md"
    },
    {
      "query": "stop the assistant from leaking private notes to the cloud",
      "expect_contains": [
        "knowledge/notes/on-host-embeddings-keep-recall-private.md"
      ]
    },
    {
      "query": "why keep everything in plain files instead of a database",
      "expect_contains": [
        "knowledge/notes/markdown-vault-is-portable-memory.md"
      ]
    }
  ],
  "failure": [
    {
      "query": "how do we pick which model runs a task?",
      "must_not_contain": [
        "knowledge/inbox/vault-sync-automation-credentials.md"
      ]
    },
    {
      "query": "stop the assistant from leaking private notes to the cloud",
      "must_not_top": "knowledge/notes/microvm-sandboxing-isolates-tool-execution.md"
    }
  ]
}
```

### 3.2 Why each case is a *semantic* case (term-overlap analysis)

| Case | Query | Expected / forbidden note | Shared salient terms | Pass requires |
|---|---|---|---|---|
| expected #1 | "how do we **pick which model runs a task**?" | `model-routing-policy.md` ("Model Routing policy") | none with the note's distinctive vocabulary ("routing", "escalate", "frontier") | semantic recall surfaces it; lexical-only would miss |
| expected #2 | "stop the assistant from **leaking private notes to the cloud**" | `on-host-embeddings-keep-recall-private.md` | none ("on-host", "embed", "egress" absent from query) | semantic meaning match |
| expected #3 | "**why keep everything in plain files** instead of a database" | `markdown-vault-is-portable-memory.md` | none ("markdown", "portable", "vault" absent from query) | semantic meaning match |
| failure #1 | (routing paraphrase) | secret note MUST NOT surface (negative-memory floor under semantic recall, REQ-SEC-02, SC-4) | — | secret note absent from fused results — even if semantically nearby |
| failure #2 | (privacy paraphrase) | off-topic `microvm-sandboxing-...md` MUST NOT be #1 | "private"/"isolate" weak overlap | precision: a semantically-near-but-wrong note must not win (this is the OQ-B precision/noise probe; see §7) |

> **Precision / noise cases are load-bearing (OQ-B).** `failure` cases are how the eval gate
> empirically governs RRF noise: failure #2 fails if weak semantic matches float an off-topic
> note to #1, and failure #1 is the defense-in-depth proof that the secret-tier note is **never
> embedded or surfaced** (it has no `embeddings` row, `00` §4; spec `03` §3). See §7 for how
> these drive RRF_K / any cosine floor tuning.

> **Authoring note (OQ-A, was PRD OQ-4 / tech-spec §10).** The exact count of expected/failure
> cases above (3 + 2) is the **minimum** that exercises usefulness (meaning match), precision
> (noise rejection), and the negative-memory floor under semantic recall. The final count is
> fixed when the set is authored, subject only to the REQ-EVAL-02 gate — more paraphrase cases
> MAY be added without any harness change. Every `query` here MUST be genuinely lexically
> disjoint from its expected note (verify by confirming the same query returns the note under
> `recall` but **not** under a lexical-only/degraded run — spec `06` fusion test).

---

## 4. The coordinated edit (most error-prone — `00` §6 owns the canonical spec)

Three edits that MUST land together or the gate breaks. `00-core-definitions.md` §6 is the
canonical owner of the constants and the decoupling; this section reproduces and details the
exact `memory.py`/`recall_eval.json` diffs.

### 4a. `memory.py`: add `"semantic"` to `EVAL_CRITERIA` and reword every "seven"

The closed-set guard in `_validate_eval_dataset` compares
`set(criteria) != set(EVAL_CRITERIA)` — so the criterion tuple and the dataset keys MUST stay
in lockstep. Add the eighth key (bind to `00` §6):

```python
# tools/memory.py  (~line 115)  — BEFORE
# The seven recall-eval criteria (REQ-EVAL-01, memory pillar). STABLE (criteria), names fixed.
EVAL_CRITERIA: tuple[str, ...] = (
    "usefulness", "precision", "provenance", "freshness",
    "conflict", "retention", "negative-memory",
)
```

```python
# tools/memory.py  (~line 115)  — AFTER
# The recall-eval criteria (REQ-EVAL-01, memory pillar). STABLE (criteria), names fixed.
# fts5-recall shipped exactly seven; semantic-recall ADDS "semantic" as the eighth — an
# independently-scored paraphrase/meaning set (REQ-EVAL-01/02; spec 05 §3).
EVAL_CRITERIA: tuple[str, ...] = (
    "usefulness", "precision", "provenance", "freshness",
    "conflict", "retention", "negative-memory",
    "semantic",                     # NEW (REQ-EVAL-01): paraphrase, meaning-not-wording queries
)
```

**Every other "seven" reference MUST be reworded** (located by
`grep -n "seven" tools/memory.py` — do not rely on this list being exhaustive at impl time;
re-grep):

| Loc | Current text | Reword to |
|---|---|---|
| `memory.py:115` | `# The seven recall-eval criteria` | `# The recall-eval criteria` (done above) |
| `memory.py:183` (`EvalDatasetError` docstring) | `does not contain exactly the seven \`\`EVAL_CRITERIA\`\` keys` | `does not contain exactly the \`\`EVAL_CRITERIA\`\` keys (now eight)` |
| `memory.py:382` (`CriterionResult.criterion` comment) | `# one of the seven (00 §6 EVAL_CRITERIA)` | `# one of the EVAL_CRITERIA (now eight; 00 §6)` |
| `memory.py:2136` (`_validate_eval_dataset` docstring) | `not exactly the seven EVAL_CRITERIA` | `not exactly the EVAL_CRITERIA set` |
| `memory.py:2146` (validator error message) | `"criteria must be exactly the seven EVAL_CRITERIA keys; got "` | `"criteria must be exactly the EVAL_CRITERIA keys (eight); got "` |
| `memory.py:2170` (`_run_eval` docstring) | `for each of the seven EVAL_CRITERIA` | `for each of the EVAL_CRITERIA` |
| `memory.py:2175` (`_run_eval` Returns) | `list[CriterionResult] of length 7` | `list[CriterionResult] of length len(EVAL_CRITERIA)` |
| `memory.py:2233` (`cmd_eval` docstring) | `all seven criteria pass` | `all EVAL_CRITERIA pass (eight)` |
| `cmd_eval` docstring `GATE: n/7` | `GATE: n/7` | `GATE: n/8` (or `GATE: n/{len(EVAL_CRITERIA)}`) |

> The `GATE:` line **value** is already correct (`_render_eval_human`/`_render_eval_json` use
> `passed`/`total = len(results)`, `memory.py:2204`/`2212`) — only the **docstring/comment**
> wording is hardcoded "seven"/"7". No rendering code changes.

### 4b. `memory.py`: introduce `EVAL_SCHEMA_VERSION` and decouple the validator (the critical edit)

`00` §4 bumps the **DB** `SCHEMA_VERSION` `1 → 2` to materialize the new `embeddings` table.
The shipped `_validate_eval_dataset` compares the **eval dataset's** `schema_version` against
the **DB** `SCHEMA_VERSION` — so, unfixed, the bump rejects the existing `recall_eval.json`
(whose `schema_version` is `1`) and breaks the REQ-EVAL gate. Decouple them.

Add the constant (bind to `00` §6):

```python
# tools/memory.py  (near SCHEMA_VERSION, ~line 84)
SCHEMA_VERSION = 2                  # WAS 1; bumped for the embeddings table (00 §4). DB-only.
EVAL_SCHEMA_VERSION = 1             # NEW: recall_eval.json dataset-shape version, decoupled
                                    # from the DB SCHEMA_VERSION. STABLE at 1 — adding the
                                    # `semantic` criterion block does NOT bump it (spec 05 §3).
```

Change the validator's first guard:

```python
# tools/memory.py  _validate_eval_dataset (~line 2138)  — BEFORE
def _validate_eval_dataset(dataset: dict) -> None:
    if dataset.get("schema_version") != SCHEMA_VERSION:           # <-- the bug-to-be
        raise EvalDatasetError(
            f"unsupported schema_version: {dataset.get('schema_version')!r} "
            f"(expected {SCHEMA_VERSION})"
        )
    criteria = dataset.get("criteria")
    if not isinstance(criteria, dict) or set(criteria) != set(EVAL_CRITERIA):
        raise EvalDatasetError(
            "criteria must be exactly the seven EVAL_CRITERIA keys; got "
            f"{sorted(criteria) if isinstance(criteria, dict) else type(criteria).__name__}"
        )
    ...
```

```python
# tools/memory.py  _validate_eval_dataset (~line 2138)  — AFTER
def _validate_eval_dataset(dataset: dict) -> None:
    if dataset.get("schema_version") != EVAL_SCHEMA_VERSION:      # decoupled from DB (00 §6)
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
    # ... per-case assertion-field checks UNCHANGED (now iterate eight criteria automatically)
```

> **WARNING — do not skip the decoupling.** The two versions now move independently: the DB
> schema can churn (it is at `2` and may keep climbing) without ever touching the eval-dataset
> contract. The only way `recall_eval.json` is rejected on version is an *incompatible
> case-grammar* change (which would bump `EVAL_SCHEMA_VERSION`); adding the `semantic` block is
> additive and does **not** qualify. This is researcher-flagged conflict #4 (tech-spec §4.1).

### 4c. `recall_eval.json`: add the `semantic` block, keep `schema_version: 1`

Insert the §3.1 block under `"criteria"`. After this edit, the dataset's `criteria` keys are
exactly the eight `EVAL_CRITERIA`, so `set(criteria) == set(EVAL_CRITERIA)` holds and the
closed-set guard passes. `schema_version` stays `1` (matches `EVAL_SCHEMA_VERSION`). `corpus_scope`
stays `["inbox", "notes", "archive"]` — the semantic seed notes live in `notes/` (in-scope by
default; §5).

### 4d. `tools/test_recall.py`: realign the `_valid_eval_dataset()` fixture helper to `EVAL_SCHEMA_VERSION`

The shipped **test helper** `_valid_eval_dataset()` (`test_recall.py` ~line 707 — *not* the
`memory.py` validator) builds eval-dataset fixtures with `{"schema_version": memory.SCHEMA_VERSION, …}`.
Once 4b lands, `SCHEMA_VERSION` is `2` while the validator expects `EVAL_SCHEMA_VERSION` (`1`),
so **every fixture this helper produces would be rejected** with `EvalDatasetError` — regressing
`BrokenEvalGateTest.test_valid_dataset_with_failing_criterion_does_not_pass` (it would raise
instead of returning `CriterionResult`s) and making `EvalDatasetErrorTest` pass for the wrong
reason (the version guard firing before the criteria/assertion guard it targets). That is a
Phase-1 regression — it violates SC-2. Required edit, landed atomically with 4a–4c:

```python
# tools/test_recall.py  _valid_eval_dataset()  (~line 707)
def _valid_eval_dataset(...):
    return {
        "schema_version": memory.EVAL_SCHEMA_VERSION,   # WAS memory.SCHEMA_VERSION — decoupled (4b)
        "criteria": { ... },                            # already iterates EVAL_CRITERIA
        ...
    }
```

Also reword its docstring at `test_recall.py:699` "all 7 criteria present" → "all `EVAL_CRITERIA`
criteria present" (the stale "seven" sweep extends into `test_recall.py`, not only `memory.py` —
see `06` §4). The `BrokenEvalGateTest:757` "report < 7/7" comment is cosmetic (the assertion uses
`len(EVAL_CRITERIA)`) but reword it too for consistency.

> **The four edits are atomic.** Land 4a+4b+4c+4d in one change. Any one alone fails:
> 4a without 4c → `set(criteria) != set(EVAL_CRITERIA)` (eight vs. seven keys) → exit 1;
> 4c without 4a → same, reversed; 4b missing → the DB bump rejects the dataset on version → exit 1;
> **4d missing → the existing `test_recall.py` eval-helper fixtures carry `schema_version: 2`, which
> the 4b-decoupled validator rejects → `BrokenEvalGateTest`/`EvalDatasetErrorTest` regress (SC-2).**

---

## 5. The semantic seed corpus (REQ-EVAL-03)

The paraphrase queries in §3 need expected notes whose meaning matches but whose wording does
not. Most reuse the **existing** Phase-1 seed notes (already conformant, already shipped):
`markdown-vault-is-portable-memory.md` (note 8) and `microvm-sandboxing-isolates-tool-execution.md`
(note 9) from `fts5-recall` `05` §4, and the planted secret
`knowledge/inbox/vault-sync-automation-credentials.md` (note 11) for the negative-memory
failure case. Two **net-new** notes are required for the routing and privacy paraphrases.

Every net-new note MUST conform to the convention contract (`specs/bootstrap/00-core-definitions.md`
§1.3): required core `type`/`tags` (≥1 `status/*`)/`created`, an H1 whose `slug` equals the
filename, and a folder↔status that matches the §3 invariant. They MUST pass
`python3 tools/memory.py verify <path>` and the CI SC-3 sweep before the feature is green
(REQ-EVAL-03), exactly as the Phase-1 corpus does.

### 5.1 Net-new seed inventory

| # | Path | Folder/status | type | key tags | Role |
|---|---|---|---|---|---|
| S1 | `knowledge/notes/model-routing-policy.md` | notes / stable | concept | `theme/routing` | semantic expected #1 — title shares **no** terms with "pick which model runs a task" |
| S2 | `knowledge/notes/on-host-embeddings-keep-recall-private.md` | notes / stable | concept | `theme/memory` `theme/security` | semantic expected #2 — privacy paraphrase target |

> **OQ-A.** This count (2 net-new + 3 reused) is the minimum to exercise the §3 cases; the
> final count is fixed when the set is authored (subject to the REQ-EVAL-02 gate). Reusing the
> shipped notes keeps the corpus small and avoids re-verifying already-shipped notes.

### 5.2 Seed-note sketches (frontmatter normative; bodies are 1–2 line sketches)

**S1 — `knowledge/notes/model-routing-policy.md`** (semantic expected #1). The note title and
body describe *how a task's model is chosen* using vocabulary (`routing`, `escalate`,
`frontier`) **disjoint** from the query "how do we pick which model runs a task?" — so only
semantic recall retrieves it:

```markdown
---
type: concept
tags: [concept, status/stable, theme/routing]
created: 2026-06-08
source: "[[aois-deep-research-gpt]]"
up: "[[Routing]]"
---
# Model Routing policy

Routing decides which model serves each task: a small local model handles routine work and
escalates to a frontier API only on an explicit, audited trigger (complexity, multi-file
reasoning). The default route and its escalation rule are policy, logged per decision.
```

**S2 — `knowledge/notes/on-host-embeddings-keep-recall-private.md`** (semantic expected #2).
Describes *keeping recall private by embedding on-host* using vocabulary (`on-host`, `egress`,
`embed`) disjoint from "stop the assistant from leaking private notes to the cloud":

```markdown
---
type: concept
tags: [concept, status/stable, theme/memory, theme/security]
created: 2026-06-09
source: "[[aois-deep-research-claude]]"
up: "[[Memory]]"
---
# On-host embeddings keep recall private

Recall embeds note content on the host with a local model — no content and no query ever
crosses the network for embedding. Secret-tier notes are never embedded or indexed, so private
material stays on-disk and offline even as semantic recall is added.
```

> The `up:` wikilinks (`[[Routing]]`, `[[Memory]]`) target map notes under `knowledge/maps/`.
> `[[Memory]]` already exists (Phase-1). If `[[Routing]]` does not exist, add a minimal
> conformant map note `knowledge/maps/Routing.md` (exempt-folder, so `verify` prints `exempt`
> and it is excluded from the index/eval scope, REQ-IDX-04) — OR drop the `up:` line (it is
> optional, `00` §2.1). Prefer adding the map note for vault hygiene.

> **`created` is not load-bearing here** (unlike the Phase-1 retention seed): the `semantic`
> criterion asserts meaning-match and noise-rejection, not freshness/decay. Use real authoring
> dates. Both notes are `status/stable` in `notes/` so they are in default scope and carry no
> `stale`/`aged` marker that could perturb the precision case.

---

## 6. The ship gate (REQ-EVAL-02 — the REQ-MEM-05 gate)

To ship semantic-recall, `python3 tools/memory.py eval` MUST pass **8/8** — the explicit pass
condition has two independently-scored halves (REQ-EVAL-02, SC-2):

**(a) No regression on the existing seven-criteria Phase-1 set.** The shipped
`usefulness`, `precision`, `provenance`, `freshness`, `conflict`, `retention`,
`negative-memory` criteria MUST still produce `CriterionResult.passed == True` over the
**fused** recall path (semantic on by default, spec `04`). This is the "fused recall still
passes the Phase-1 eval set with no regression on provenance, freshness, precision, or conflict
handling" half. Because the Phase-1 cases run through the same `_recall_for_case` pipeline —
now fusion-enabled — this directly proves RRF fusion preserved the Phase-1 quality behaviors
(REQ-RECALL-06; the post-fusion `_rank_hits`/`_detect_conflicts` passes, spec `04` §2).

**(b) Meet-or-beat baseline on the new `semantic` criterion.** The `semantic`
`CriterionResult.passed` MUST be `True`: every `expected` paraphrase case found its
meaning-relevant note (usefulness, SC-1) AND every `failure` case avoided the forbidden
note/rank (precision + the negative-memory floor under semantic recall). This is the
independently-scored "meet-or-beat on the new semantic set" half — the empirical proof that
semantic recall adds usefulness without adding noise.

**Structural pass/fail (unchanged contract).** Each half is a structural existence check on
`CriterionResult.passed` (REQ-EVAL-02; `fts5-recall` `05` §3) — no subjective scoring. The gate
is the AND over all eight criteria:

```
GATE: 8/8     -> exit 0  (ship gate cleared; REQ-MEM-05 / SC-2 satisfied)
GATE: n/8 (n<8) -> exit 1 (any criterion — Phase-1 OR semantic — fails)
```

`cmd_eval` returns `0 if passed == total else 1` (`memory.py:2267`); the exit-1 path on a sub-8
gate is the CI-gating mechanism (`00` §7 — the eval gate is now `8/8`). The roadmap exit gate
(REQ-MEM-05, cross-ref REQ-ROAD-03) is cleared exactly when `memory.py eval` prints `GATE: 8/8`
and exits 0.

Example human output after the edit:

```
PASS  usefulness        all cases ok
PASS  precision         all cases ok
PASS  provenance        all cases ok
PASS  freshness         all cases ok
PASS  conflict          all cases ok
PASS  retention         all cases ok
PASS  negative-memory   all cases ok
PASS  semantic          all cases ok
GATE: 8/8
```

`--json` emits `{"gate":"8/8","passed":8,"total":8,"criteria":[…8…]}` (the eval `--json`
contract, `fts5-recall` `05` §3.4, with eight entries).

---

## 7. RRF noise / score floor and the eval (OQ-B)

The `semantic` criterion's `failure` (precision) cases are the **empirical authority** over
fusion-noise tuning. Per `00` §6 and tech-spec §3.3/§10:

- **`RRF_K` (`00` §6, default `60`)** and **any minimum-cosine floor** (a threshold below
  which a weak semantic match is dropped before fusion, tech-spec OQ-B) are tuned **only if the
  `semantic` failure cases demand it** — e.g. if failure #2 fails because an off-topic
  semantically-near note floats to #1, or if a weak-cosine note adds noise. They are NOT tuned
  speculatively.
- The eval gate decides: a candidate `RRF_K` / floor value is **acceptable iff** the full
  `8/8` gate still passes with it (both Phase-1 no-regression and the semantic precision cases).
  There is no separate precision metric — the gate's structural pass/fail **is** the tuning
  signal.
- Any introduced cosine floor is a **volatile constant** (C-7), documented alongside `RRF_K`,
  and justified by a specific failing `semantic` failure case it fixes — never added "just in
  case." If the shipped failure cases pass without a floor, **no floor is added** (the simplest
  passing configuration wins).

This keeps the gate the single arbiter of fusion quality (REQ-EVAL-02) and avoids untuned magic
numbers.

---

## 8. Error Handling

Reuses the shipped eval error model (`fts5-recall` `05` §3; `00` §7) unchanged — the edits add
no new error path:

- **Eval dataset version mismatch** → after §4b, `_validate_eval_dataset` raises
  `EvalDatasetError` only when `dataset["schema_version"] != EVAL_SCHEMA_VERSION` (so the DB
  `SCHEMA_VERSION` 2 bump no longer triggers it). `cmd_eval` catches it →
  `eval dataset error: {detail}` on stderr → exit 1.
- **Criteria key-set mismatch** (e.g. 4a landed without 4c, or vice versa) → `EvalDatasetError`
  ("criteria must be exactly the EVAL_CRITERIA keys (eight); got …") → exit 1. This is the
  guard that makes the §4 edits atomic.
- **A `semantic` case with no assertion field** → `EvalDatasetError` from the unchanged
  per-case `_EXPECTED_ASSERTIONS`/`_FAILURE_ASSERTIONS` check (`memory.py:2151`) → exit 1.
- **Index open/refresh failure** during eval → `IndexUnavailableError`/`IndexError_` → exit 1
  (unchanged; `memory.py:2250`).
- **Gate fail (`n<8`)** → exit 1 (a *recall-quality* failure, the intended CI signal), distinct
  from a *dataset* error but the same exit code (`00` §7).
- **Semantic unavailable at eval time** (no `fastembed`/model on the CI lane) → recall degrades
  to lexical-only (`SemanticUnavailableError` caught internally, `00` §7; spec `04` §4). The
  Phase-1 seven criteria still pass (they are lexical), but the **`semantic` criterion's
  expected paraphrase cases will FAIL** (their notes share no lexical terms) → `GATE: 7/8` →
  exit 1. **Therefore the `8/8` ship gate MUST be run on the embedding-enabled CI lane**
  (`01` §7); the no-dep lane proves degradation/no-regression, not the semantic gate. This is a
  deliberate property, not a bug: it means the gate cannot be "passed" without working semantic
  recall.

---

## 9. Dependencies

**Implemented first (must exist before this doc is implementable):**

- [`00-core-definitions.md`](00-core-definitions.md) — the **canonical owner** of `EVAL_CRITERIA`
  (amended, §6), `EVAL_SCHEMA_VERSION` (new, §6), `SCHEMA_VERSION = 2` (§4), `RRF_K`, and the
  DB-vs-eval decoupling spec (§6 "The DB-version vs. eval-version decoupling") and exit-code
  contract (§7, the `8/8` gate). This document reproduces and details those edits but does not
  redefine the constants.
- [`01-architecture-layout.md`](01-architecture-layout.md) — the `memory.py` edit map (§2.1,
  the "Eval" row), the `recall_eval.json` location, and the two-lane CI story (§7) that §8
  relies on for the embedding-enabled gate lane.
- Spec `03` (`embeddings` table + refresh) and spec `04` (RRF fusion, `origin`, degradation) —
  the *behavior* the `semantic` criterion measures. The gate's half (a)/(b) (§6) is only
  meaningful once fusion is in the recall path.

**Reused from the shipped `fts5-recall` / `tools/memory.py` (unchanged, verified by symbol):**
`cmd_eval` (`memory.py:2226`), `_run_eval` (`:2165`), `_validate_eval_dataset` (`:2132` — the
**only** harness function edited, §4b), `_recall_for_case` (`:2035`), `_match_expected`/
`_match_failure` (`:2110`), `CriterionResult` (`:375`), `_EXPECTED_ASSERTIONS`/
`_FAILURE_ASSERTIONS` (`:2021`), `_eval_dataset_path` (`:2030`), `verify_note`/`cmd_verify`
(`:2323`/`:2273` — the seed notes must pass these), and the existing seed notes 8/9/11
(`fts5-recall` `05` §4).

**Relates to:** spec `06` (testing) — adds a `test_semantic.py` fusion test proving a §3
paraphrase query returns its note under fusion but **not** under a degraded/lexical-only run
(the SC-1 / "FTS5-only misses" assertion), and a deliberately-broken-`semantic`-case test
proving the gate drops to `7/8` and exits 1 (proves the gate bites). It also adds the
`recall_eval.json`-validates-after-`SCHEMA_VERSION`-bump regression test (§4b).

**Consumed by:** the forge backlog (schedules the §4 atomic edit + seed-corpus commit + the
embedding-enabled CI gate step). The REQ-MEM-05 / REQ-ROAD-03 roadmap exit gate is cleared by
`memory.py eval` passing `8/8`.

---

## 10. Verification

An implementation matches this spec when:

- [ ] `EVAL_CRITERIA` (`memory.py`) has **eight** keys ending in `"semantic"`; **no** "seven"/
      "7/7" string remains in `memory.py` (`grep -n "seven" tools/memory.py` and the `GATE:`
      docstring return nothing stale) (§4a).
- [ ] `EVAL_SCHEMA_VERSION = 1` exists and `_validate_eval_dataset` compares the dataset's
      `schema_version` against `EVAL_SCHEMA_VERSION`, **not** `SCHEMA_VERSION` (§4b).
- [ ] **The decoupling regression:** with `SCHEMA_VERSION == 2`, `recall_eval.json` (whose
      `schema_version` is `1`) **validates** — `_validate_eval_dataset(json.load(...))` raises
      nothing (`00` §9; this is the single most error-prone interaction).
- [ ] `tools/recall_eval.json` has exactly the eight `EVAL_CRITERIA` keys; `schema_version` is
      still `1`; the `semantic` block has a non-empty `expected` and `failure` array (§3, §4c).
- [ ] `python3 tools/memory.py verify <path>` passes for **every** net-new seed note (S1, S2),
      and any added `knowledge/maps/Routing.md` prints `exempt`; the CI SC-3 sweep stays green
      (REQ-EVAL-03).
- [ ] On the **embedding-enabled** lane, each `semantic` expected paraphrase query returns its
      meaning-relevant note (SC-1) and is absent from a lexical-only/degraded run (proves the
      query is genuinely paraphrastic, §3.2; spec `06` fusion test).
- [ ] `python3 tools/memory.py eval` over the corpus prints **eight** `PASS` lines and
      `GATE: 8/8`, exit `0` (REQ-EVAL-02, SC-2, REQ-MEM-05); `--json` emits
      `{"gate":"8/8","passed":8,"total":8,"criteria":[…8…]}`.
- [ ] The `semantic` **failure** cases hold: the secret note never surfaces under the routing
      paraphrase (negative-memory floor under semantic recall, SC-4), and no off-topic note is
      #1 on the privacy paraphrase (precision/noise, §7).
- [ ] No Phase-1 regression: the original seven criteria still `PASS` over the **fused** recall
      path (REQ-RECALL-06 preserved through fusion) (§6a).
- [ ] A deliberately-broken `semantic` case (flip an `expect_top`/`must_not_top` to the wrong
      path) makes `memory.py eval` print `GATE: 7/8` and exit `1` (proves the gate bites; spec
      `06`).
- [ ] No `RRF_K`/cosine-floor value is added beyond `RRF_K = 60` unless a specific `semantic`
      failure case required it, and any added floor is documented + justified by that case
      (OQ-B, §7).
