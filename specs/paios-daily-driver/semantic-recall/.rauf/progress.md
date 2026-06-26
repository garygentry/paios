
## Item 001 (foundation seam) — learnings

- Adding `import semantic` to memory.py breaks the **static** ImportHygieneTest
  immediately (it AST-scans regardless of whether semantic.py exists yet). Item 001
  therefore had to add `"semantic"` to that test's `allowed` set NOW to keep the suite
  green — item 004 later reworks it into the full per-file dict. `semantic` is a local
  sibling module, not a third-party import, so this does not violate the stdlib-pure rule.
- The seam uses `import semantic` (no `tools.`); tests run with `tools/` effectively on
  the path. At item-001 time semantic.py does not exist, so the seam resolves to
  `semantic = None` via the `except Exception` branch — verified.
- Carrier types placed right after `RankedHit` so `FusionResult.hits: list["RankedHit"]`
  resolves (string annotation; `from __future__ import annotations` is already active).

## Item 003 (semantic.py runtime) — learnings

- fastembed 0.8.0 is installed on this host (`pip freeze` had it from item 002), but the
  bge model is NOT pre-fetched, so `is_available()` returns False — that is the correct
  degraded state and exercises the no-network `local_files_only=True` path. fastembed emits
  a loguru ERROR line to stderr on the failed local load; this is NOT a network call, just
  its logging. The model load failing is caught and converted to False as specified.
- Spec 02 provides near-complete function bodies; semantic.py was assembled almost verbatim.
  Definition order matters: constants → `SemanticUnavailableError` → `SemanticHit` → BLOB
  round-trip → model singleton → embed → cosine_topk, so forward references resolve.
- `numpy` IS imported at module top (allowed root); only `fastembed` is lazy (inside
  `_model()`). `import memory` is also lazy (inside `_models_dir()`) to avoid the cycle with
  the 001 seam.

## Item 004 (ImportHygieneTest per-file allowed sets) — learnings

- The spec dict (01 §6.3 / 06 §4.2) lists `memory.py` allowed as
  `stdlib | {memory, test_memory}` — but the committed item-001 seam adds a
  top-level `try: import semantic` to memory.py, so a literal transcription FAILS
  the suite (`offenders == ['semantic']`). Reconciled by adding `semantic` to
  memory.py's allowed set: it is a LOCAL sibling module, not a third-party import,
  so memory.py's stdlib-only no-egress floor is fully preserved (item 001's own
  progress note anticipated keeping `semantic` allowed for memory.py). The spec's
  omission is a defect; code is source of truth and the suite must stay green.
- The AST scan is purely static (no `import semantic.py`), so it runs identically
  in both lanes. semantic.py is now positively pinned to {fastembed, numpy, memory}.

## Item 005 (embeddings storage/refresh in memory.py) — learnings

- memory.py cannot reference `semantic.EMBED_MAX_TOKENS` at module-load (the seam may be
  None), so a memory-local `EMBED_MAX_TOKENS = 512` constant mirrors 00 §6 purely for the
  COARSE `_EMBED_CHAR_BUDGET = ×8` outer guard. The single BINDING char cap stays in
  semantic._truncate (×6); ×8 ≥ ×6 so the two layers never disagree on the text reaching
  the model. `_load_embedding_matrix` is annotated `-> tuple["object | None", ...]` (not
  `np.ndarray`) to keep numpy out of memory.py entirely.
- `_embeddings_pin_ok`/`_load_embedding_matrix`/etc. are referenced by `_open_index` and
  `_refresh_index` which appear EARLIER in the file — fine, Python resolves names at call
  time. Placed the new helpers just above `_refresh_index`.
- The §4.1 back-fill lives in the sha256 fast-path branch, NOT the stat fast-path. So a
  truly-warm run (mtime+size match) does ZERO embedding work and never even queries
  `_missing_embedding`. Back-fill only fires when content is unchanged but stat drifted
  (or the embeddings row is gone) — verified: wipe embeddings + bump mtime → exactly 1
  re-embed, no lexical re-index.
- `test_recall.PerfAndNetworkTest.test_recall_under_ci_ceiling` is an env-FLAKY tripwire
  (2 s ceiling over a `run_cli` subprocess on a 2000-note vault). It fails under machine
  load on the BASELINE too (stash-tested: 1/3 fail unchanged). In-process warm recall is
  0.24 s both with and without this item's changes — zero real regression. Don't chase it.

## Item 006 (recall refactor + lexical parity) — learnings

- The Phase-1 `RankingTest.test_json_projection_keys` hard-asserted the exact 8-key set,
  so adding `origin` (the new 9th contract key) FAILS it. Updated that test to the 9-key
  set + an `origin == 'lexical'` assertion — this is the intended contract change (00 §2),
  not a regression. No other Phase-1 test referenced the projection key set.
- `_recall_with_meta` sets `as_json=False` on the RecallQuery unconditionally (projection
  is contract-shaped, not CLI-mode-driven); `_fts_search`/`_rank_hits` never read `as_json`,
  so this is safe. cmd_recall now branches on `args.json` at the render step only.
- Verified `recall("…") == json.loads(recall --json …)` — one projection point
  (`_to_recall_results`) guarantees SC-7. Stub `_semantic_search` returns ([], False) so
  the footer prints the degraded notice and item 007 can drop in real fusion by replacing
  the stub + passing `relevance_by_path` to `_rank_hits`.

## Item 008 (semantic seed corpus notes) — learnings

- Authored S1 `model-routing-policy.md` and S2 `on-host-embeddings-keep-recall-private.md`
  verbatim from the 05 §5.2 normative sketches; both pass `verify` (9/9 checks).
- `verify` does NOT enforce `up:` wikilink resolution, but for vault hygiene the spec wants
  the targets to exist. `[[Memory]]` was NOT actually present in `knowledge/maps/` (spec
  assumed it from Phase-1 — only `Sources.md` shipped), so I added BOTH `knowledge/maps/Routing.md`
  and `knowledge/maps/Memory.md` as minimal maps. Maps are exempt (no frontmatter required) —
  `verify` prints `exempt` and they're excluded from index/eval scope.
- Body terms (routing/escalate/frontier; on-host/embed/egress) are disjoint from the paraphrase
  queries' salient wording — only the unavoidable topic anchors (model/task, private/notes) overlap,
  matching the 05 §3.2 term-overlap analysis.

## Item 009 (atomic eval edit) — learnings

- Landed all four sub-edits together: SCHEMA_VERSION 1→2, new EVAL_SCHEMA_VERSION=1,
  EVAL_CRITERIA gains "semantic" (eight keys), validator now compares
  EVAL_SCHEMA_VERSION (not SCHEMA_VERSION), recall_eval.json gets the semantic block
  (schema_version stays 1), and test_recall._valid_eval_dataset builds with
  memory.EVAL_SCHEMA_VERSION. Suite stays green at 86 tests in lexical-only lane.
- The "seven" sweep: one intentional "seven" survives at memory.py:145 — the spec's
  own AFTER comment ("fts5-recall shipped exactly seven; semantic-recall ADDS ..."),
  accurate history, not stale. Also reworded cmd_verify's unrelated "seven §1.3 checks"
  → "§1.3 convention checks" to keep grep clean.
- EvalVersionDecouplingTest is the regression guard: asserts SCHEMA_VERSION==2,
  EVAL_SCHEMA_VERSION==1, and that a v1 eight-criteria dataset runs through _run_eval
  returning len(EVAL_CRITERIA) results without raising. The full 8/8 gate still needs
  the embedding lane (item 011) — semantic paraphrase cases fail lexical-only by design.

## Item 010 (test_semantic.py suite + typeCheckCommand) — learnings

- The deterministic fake embedder CANNOT key on path the way spec 06 §3.2 literally
  writes it: production `_refresh_embeddings` feeds `semantic.embed_texts` the whole-note
  embed TEXT (`_embed_text(extract_h1(body), body)`), never the path. So `_install_fake_embedder`
  reads each ranked note's file, computes the exact embed-text via `memory._embed_text`, and maps
  text→rank-vector (plus a body-substring fallback). Unranked notes get an orthogonal vector
  (cosine 0) so they sink — NOT qvec (qvec would float them to #1).
- Fake-embedder classes are gated `@skipUnless(SEMANTIC_IMPORTABLE := semantic is not None)`, not
  SEMANTIC_AVAILABLE: they need numpy + the module present but NOT a live model (they patch
  is_available/embed_*). On THIS host (fastembed installed, model NOT pre-fetched) is_available()
  is False → SEMANTIC_AVAILABLE False (9 embedding-path tests skip) but SEMANTIC_IMPORTABLE True
  (fusion/rebuild/pin/audit run dep-free). StalenessTest patches is_available=True itself so the
  warm build actually stores vectors.
- SC-6 rebuild: `index --rebuild` (drop+recreate+reindex, `_rebuild_index`), NOT a bare `index`.
  A bare `index` over unchanged files hits the stat fast-path and the embeddings back-fill only
  fires in the sha256 branch (item-005 note) — so DELETE-table + `index` does NOT re-embed warm
  files. The canonical derived-cache rebuild is `--rebuild`.
- Final: 119 tests, 9 skipped (EmbeddingPathTest×7 + NoEgress-embedding×1 + PerfTest×1) in the
  lexical-only lane; py_compile clean over all five files. No test_recall/test_memory class touched.
