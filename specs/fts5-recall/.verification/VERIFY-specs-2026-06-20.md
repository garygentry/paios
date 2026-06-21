# Verification Findings — fts5-recall — specs

- **Feature:** fts5-recall
- **Mode:** specs
- **Date:** 2026-06-20
- **Pipeline stage:** forge-3-specs complete (forge-verify-specs)
- **Method:** 5 parallel `forge-verifier` instances (dimensioned fan-out), findings merged + renumbered + deduped by parent session
- **Artifacts reviewed:** PRD.md, tech-spec.md, 00-core-definitions.md, 01-architecture-layout.md, 02-index-store.md, 03-recall-and-ranking.md, 04-conflict-detection.md, 05-eval-and-seed-corpus.md, 06-testing-strategy.md, TRACEABILITY.md; integration target tools/memory.py, tools/test_memory.py
- **Checks executed:** 38 of 38 (CHECK-S01..S38). Results: **20 pass, 18 fail, 0 n/a.**
- **Deterministic traceability validator:** `validate-traceability.py` — 27 requirements, 0 uncovered, 0 orphaned, `valid: true` (REQ-MEM-05 and REQ-ROAD-01 are intentionally carried only in TRACEABILITY.md / tech-spec §11 by design).

## Summary

The spec suite is in strong shape: full REQ→spec traceability is sound, the inter-document
dependency graph is acyclic, every markdown link and external file path resolves, all
`tools/memory.py` symbol/line references are accurate, and every P0/P1 requirement carries
real algorithm/code-level guidance. **18 findings**: 1 error, 8 gaps, 3 inconsistencies, 5
improvements. The substantive theme is a cluster of **cross-document dangling decisions**
left for the implementer (V-003 recall auto-rebuild, V-005 conflict body access, V-016 `up:`
arm), an **error-model gap** for the eval path (V-001), and **test-fixture drift** from the
established `VaultTestCase` base (V-013). None block the backlog stage; several should be
resolved before forge-4 so no unspecced work is scheduled.

---

## Findings

### V-001 — eval path has no defined exception type
- **Severity:** gap
- **Location:** `00-core-definitions.md` §7 (Error Model); `05-eval-and-seed-corpus.md` §3.1 (step 2), §3.3
- **What's wrong:** The `eval` command has two distinct domain-error conditions (bad `schema_version` / `criteria` not exactly the seven `EVAL_CRITERIA` keys → "stderr error + exit 1"; a case with no assertion field → "`_run_eval` raises a caught error mapped to exit 1") but no exception class exists for them. §7 defines only `IndexError_` and `IndexUnavailableError`, both index-store failures; `IndexError_` is semantically wrong for a malformed eval dataset (no index involved). The §7 exit-code table's exit-1 "Sources" column does not list eval-dataset errors.
- **Suggested fix:** In `00-core-definitions.md` §7 add a sibling exception `class EvalDatasetError(Exception)` (NOT a subclass of `IndexError_`) with a docstring naming the three failure modes and "Maps to exit 1." Update the §7 exit-code table's exit-1 Sources to include "eval dataset error." In `05-eval-and-seed-corpus.md` §3.1 (step 2) and §3.3, name `EvalDatasetError` as the raised/caught type instead of "a caught error," and specify the user-facing message text.
- **References:** 00 §7; 05 §3.1, §3.2, §3.3
- **Checklist:** CHECK-S11, CHECK-S18

### V-002 — undocumented dataclass fields violate the suite's "field docs are normative" rule
- **Severity:** gap
- **Location:** `00-core-definitions.md` §3 — `Hit`, `RankedHit`, `RecallQuery`, `AuditRecord`
- **What's wrong:** §3 states "Field docs are normative," and `IndexRow`/`IndexStats`/`CriterionResult` document every field. But four dataclasses leave fields undocumented: `Hit` (`path`, `title`, `snippet`, `note_type`, `status`, `created`, `theme`, `conflicts_with`, `bm25` — only `tags` carries a comment); `RankedHit` (`hit`); `RecallQuery` (`tag`, `note_type`, `as_json`, `include_sources`, `include_aged`); `AuditRecord` (`ts`, `hits`, `scope`). Inconsistent with the fully-documented sibling dataclasses.
- **Suggested fix:** Add a one-line trailing comment (matching the `IndexRow` style) to every undocumented field. E.g. `Hit`: `title: str | None  # H1 via extract_h1, None if no H1`, `status: str | None  # first status/* tag`, `theme: str  # delimiter-bounded theme/* tags`, `conflicts_with: str | None  # resolved conflicts-with target (00 §2.2)`; `RecallQuery`: annotate the filter/flag fields; `AuditRecord`: `ts` (ISO-8601 UTC), `hits` (count), `scope` (active scope tuple); `RankedHit`: `hit` (the underlying Hit).
- **References:** 00 §3 (header "Field docs are normative")
- **Checklist:** CHECK-S13

### V-003 — `cmd_recall` auto-rebuild-once recovery is decided in tech-spec/spec 02 but not wired into the spec 03 pipeline
- **Severity:** gap
- **Location:** `03-recall-and-ranking.md` §2 (reference body) and the cmd_recall docstring; contradicts `02-index-store.md` §6 and `tech-spec.md` §7
- **What's wrong:** Tech-spec §7 decides: unreadable index/corruption → log + auto `--rebuild` once, then fail exit 1 if still broken (REQ-SCALE-01). Spec 02 §6 states this one-retry recovery is "applied by both `cmd_index` and `cmd_recall` (spec 03 §3)." But spec 03 §2 shows a bare `conn = _open_index()` with only a `try/finally` to close — no try/except, no auto-rebuild retry — and the docstring says corruption "escapes … and is mapped to exit 1 at the command boundary," directly contradicting 02 §6. A fresh implementer following spec 03 would ship recall that fails on first corruption with no retry.
- **Suggested fix:** In `03-recall-and-ranking.md` §2 wrap `_open_index()`/`_refresh_index()` in the documented recovery (catch `IndexError_` corruption, delete the DB, `_rebuild_index` once, fail exit 1 if still raising), OR factor a shared `_open_index_or_rebuild()` in spec 02 §6 that both `cmd_index` and `cmd_recall` call. Update the cmd_recall docstring to state the single auto-rebuild attempt precedes exit 1.
- **References:** tech-spec §7; 02 §6, §7 (error table); 00 §7
- **Checklist:** CHECK-S05, CHECK-S08

### V-004 — `01 §3` helper inventory omits helpers that specs 02 depends on
- **Severity:** gap
- **Location:** `01-architecture-layout.md` §3 (helper inventory); vs `02-index-store.md` §0, §2, §4, §6
- **What's wrong:** 01 §3 (and 02 §0) present the helper inventory as the normative roster, but it omits `_read_stats` and `_print_index_status` (02 §6, the `index --status` stats builder + printer), `_count_exempt_on_disk` (02 §4), and the micro-helpers `_meta_get`/`_meta_set`/`_create_schema`/`_drop_schema` (02 §2). The package/helper structure in 01 therefore does not match what the `index --status`/freshness story (tech-spec §3.8, REQ-OBS-02) and spec 02 require.
- **Suggested fix:** Add the missing owned helpers (owner: spec 02) to the `01-architecture-layout.md` §3 table and mirror them in the `02-index-store.md` §0 owned-helper table so the two rosters agree. (Also add `_body_of`, owner: spec 04 — see V-005.)
- **References:** 02 §0, §2, §4, §6; tech-spec §2 (internal-helpers list also omits these)
- **Checklist:** CHECK-S06

### V-005 — conflict-heuristic body access (`_body_of`) is left unresolved across specs 03 and 04
- **Severity:** gap
- **Location:** `04-conflict-detection.md` §3.3 (body-availability note, options i/ii) and §3.4 (`_body_of(ra.hit)`); `03-recall-and-ranking.md` §1/§5; `01-architecture-layout.md` §3; `00-core-definitions.md` §3 (`Hit` has no body field)
- **What's wrong:** The opposition-cue scan needs the note **body**, which is not a field on `Hit`. Spec 04 §3.3 presents two options — (i) carry body forward on a transient field via search/rank, or (ii) re-read via `parse_note(path)` inside `_detect_conflicts` — and says "Record whichever is chosen in 02/03," but neither 02 nor 03 records a choice and `_body_of` has no defined implementation or helper-inventory entry. The 03 (producer) ↔ 04 (consumer) integration contract is unspecified.
- **Suggested fix:** Pick option (ii) (already marked "preferred"; keeps `Hit` unchanged, read-only per REQ-SEC-03) and state it definitively in 04 §3.3: `_body_of(hit)` re-reads via `parse_note(repo_root()/hit.path).body` for the bounded durable-tier shared-topic pair set. Add a one-line cross-note in 03 §5 that the ranker does NOT carry body forward. Add `_body_of` (owner: spec 04) to the 01 §3 helper inventory. Remove the "Record whichever is chosen in 02/03" deferral.
- **References:** tech-spec §3.7; 04 §3.2 WARNING, §3.3, §3.4; 03 §1/§5; 00 §3 (`Hit`); 01 §3; REQ-SEC-03
- **Checklist:** CHECK-S05, CHECK-S06, CHECK-S22, CHECK-S24
- **Note:** Merged from two verifiers (architecture-layout + integration), which independently flagged the same unresolved contract.

### V-006 — `_print_index_status` parenthetical is misleading on the read-only `--status` path
- **Severity:** inconsistency
- **Location:** `02-index-store.md` §6 (`_read_stats`, `_print_index_status` example) and §8 example; vs 00 §3 `IndexStats`; 03 §6.1 footer
- **What's wrong:** `_read_stats` hardcodes `refreshed=0, deleted=0` on the `--status` path, but the shared `_print_index_status` docstring always prints "(refreshed N, removed M this run)" — so `--status` would print "(refreshed 0, removed 0 this run)", implying a refresh ran and removed nothing when no refresh ran at all. The §8 `index --status` example correctly omits the parenthetical — an internal contradiction.
- **Suggested fix:** Specify in `02-index-store.md` §6 that `_print_index_status` omits the "(refreshed N, removed M this run)" parenthetical when `refreshed == 0 and deleted == 0` (matching the §8 example), OR give it an explicit `show_run_counts: bool` set False by `cmd_index --status`.
- **References:** 00 §3 (`IndexStats`); 02 §6, §8; 03 §6.1
- **Checklist:** CHECK-S06, CHECK-S08

### V-007 — no per-spec "public API / exported-vs-internal" section
- **Severity:** improvement
- **Location:** all of 00–06; partial coverage in `01-architecture-layout.md` §2 and tech-spec §2
- **What's wrong:** CHECK-S32 wants each implementation spec to define exported vs internal. The CLI level is handled well (01 §2, tech-spec §2), and the single-file `_`-prefix convention covers most of it implicitly, but per-document specs (esp. 00, which exports the dataclasses/constants/exceptions downstream docs bind to) carry no explicit public-vs-internal statement, and the one genuinely public non-CLI contract — the `--json` `RankedHit` projection and the `eval --json` object — is not labeled "the machine API surface" in a single place.
- **Suggested fix:** Add a one-line "Public surface" note to 00 (CLI subcommands per 01 §2 + the two `--json` shapes are the only consumer-facing contract; every `_`-prefixed helper and every dataclass is internal/single-file and may change) and a one-line pointer at the top of 02/03/04/05 to 01 §2 as the sole public contract. Documentation-completeness only.
- **References:** 01 §2; tech-spec §2, §6; 00 §3; 03 §6.2; 05 §3.4
- **Checklist:** CHECK-S32

### V-008 — `00 §1.1` cross-references point to a non-existent local section
- **Severity:** error
- **Location:** `02-index-store.md` (README-skip references, ~L232/L247/L273); `tech-spec.md` (~L156)
- **What's wrong:** Four places cite "folder docs, `00` §1.1" as the basis for skipping `README.md`. In this suite the bare `00 §X` form denotes the **local** `fts5-recall/00-core-definitions.md` (whose §1 is "Imports" with no §1.1), while bootstrap is always fully qualified. The lifecycle-folders/README concept actually lives in `specs/bootstrap/00-core-definitions.md §1.1` ("Lifecycle folders vs. exempt folders"). The four references resolve to a section that does not exist in the cited document.
- **Suggested fix:** Change all four occurrences of `00 §1.1` (and `` `00` §1.1 ``) to `specs/bootstrap/00-core-definitions.md §1.1`.
- **References:** `specs/bootstrap/00-core-definitions.md` §1.1; citation convention in 00 L12/L336/L370, 05 L18/L478
- **Checklist:** CHECK-S15

### V-009 — `bootstrap 00 §4.1` should be `§4.2` for the slug-uniqueness invariant
- **Severity:** improvement
- **Location:** `04-conflict-detection.md` (~L131, `_resolve_conflict_target` docstring)
- **What's wrong:** The note states "slug uniqueness is a vault invariant (bootstrap 00 §4.1)," but in `specs/bootstrap/00-core-definitions.md` §4.1 is the slug *algorithm*; the **no-overwrite / uniqueness** invariant the note relies on is **§4.2**.
- **Suggested fix:** Change `(bootstrap 00 §4.1)` → `(bootstrap 00 §4.2)`, or broaden to `(bootstrap 00 §4)`.
- **References:** `specs/bootstrap/00-core-definitions.md` §4.1 (slug algorithm), §4.2 (no-overwrite rule)
- **Checklist:** CHECK-S15

### V-010 — coverage targets are stated only qualitatively
- **Severity:** improvement
- **Location:** `06-testing-strategy.md` §5; tech-spec §8 ("Coverage:")
- **What's wrong:** Both docs enumerate *what* is tested per subsystem but state no coverage *target* — no "every public `cmd_*`/handler has ≥1 direct test" floor, no per-`EVAL_CRITERIA`/per-`MARKER_*` rule, no line-coverage number. CHECK-S36 wants targets *stated*; here they are implicit in the enumeration.
- **Suggested fix:** Add a "Coverage target" subsection to 06 §1 stating the structural bar (no line-% enforced; stdlib-only): every new public/handler symbol in 00–05 has ≥1 direct unit test, every `MARKER_*` is asserted at least once, every exit-code row in 00 §7 is exercised, with the eval 7/7 gate as the acceptance bar on top.
- **References:** 00 §6, §7; tech-spec §8; `test_memory.py` (one-test-per-code precedent)
- **Checklist:** CHECK-S36

### V-011 — e2e/clean-checkout claim is a CI procedure, not pinned to an in-suite assertion; eval path not asserted network-free
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §7 ("Clean-checkout (SC-8)"), §1, §5.6
- **What's wrong:** §7 describes "`unittest discover` on a fresh clone, no pip, no network" as a CI/operator procedure with no in-suite guard that `discover` actually picks up `test_recall.py` (a misnamed file would silently drop from the run). The no-socket assertion (§5.6) covers only the recall perf smoke; there is no test asserting the `eval` path (which refreshes the index and runs every case) attempts no network.
- **Suggested fix:** (a) Explicitly scope the clean-checkout claim as a "CI/operator gate, not an in-suite test" in §7, and/or (b) add a one-line in-suite guard asserting the `test_recall.py` discover-name pattern, and extend the no-socket assertion in §5.6 to cover the `eval` path.
- **References:** 06 §1, §5.6, §7; tech-spec §7 (CI YAML)
- **Checklist:** CHECK-S34

### V-012 — fixture strategy for the broken-eval test and the decay clock is under-specified
- **Severity:** gap
- **Location:** `06-testing-strategy.md` §4, §6; `05-eval-and-seed-corpus.md` §3.1, §4.7
- **What's wrong:** Two relied-upon fixture mechanisms are named but not defined: (1) §6's "deliberately broken fixture dataset" for `_run_eval` — but 05 §3.1 hardcodes the dataset path as `Path(__file__).parent / "recall_eval.json"`, so a unit test must pass a dict directly to `_run_eval(dataset)` rather than overwrite the shipped JSON; the strategy isn't stated. (2) Decay testing: 05 §4.7 says "synthetic clock" while 06 §4 says "write a note with a `created` far in the past" / "compute expected dates with `datetime.date.today()`" — in a stdlib-only suite with no mock library these two mechanisms aren't reconciled (a "synthetic clock" needs a defined injection seam).
- **Suggested fix:** Add a "Fixtures" paragraph to 06 §4: (a) the broken-eval test builds a minimal in-memory `dataset` dict (one criterion pointed at the wrong path) and calls `_run_eval(dataset)` directly — never touching `tools/recall_eval.json`; (b) reconcile the decay clock — either test via real far-past `created` values (the §4 rule) and drop the "synthetic clock" phrasing in 05 §4.7, OR define an injection seam (e.g. `_is_aged(note, *, today=None)`).
- **References:** 06 §4, §6; 05 §3.1, §4.7; 00 §6 (`SEED_DECAY_DAYS`)
- **Checklist:** CHECK-S35

### V-013 — `RecallTestCase` test-helper fixtures diverge from the established `VaultTestCase` base
- **Severity:** inconsistency
- **Location:** `06-testing-strategy.md` §2; vs `tools/test_memory.py` (`VaultTestCase`, ~L100-137)
- **What's wrong:** 06 §2 says `RecallTestCase` "extends the bootstrap `VaultTestCase` pattern" but declares `class RecallTestCase(unittest.TestCase)` and re-specifies `setUp`/`tearDown`/`write_note`/`run_cli` from scratch. Worse, it specifies `def run_cli(self, *argv: str)` (varargs) while the working base is `def run_cli(self, argv)` (a list) → `memory.main(argv)`. This both duplicates the temp-vault fixture and creates an interface-shape mismatch with the base it claims to extend (CHECK-S37): call sites would split between `run_cli("recall","tiers")` and the bootstrap `run_cli(["recall","tiers"])`.
- **Suggested fix:** Declare `class RecallTestCase(test_memory.VaultTestCase)` (or move `VaultTestCase` to a shared `tools/_testutil.py` imported by both), inherit `setUp`/`tearDown`/`write_note`/`run_cli(argv: list[str])` unchanged, and override `setUp` only to also clean the temp `.cache/fts5/` (which already resolves under `AI_OS_REPO_ROOT`). This removes the varargs-vs-list divergence and guarantees fixture/interface alignment.
- **References:** 06 §2; `test_memory.py` L100-137; 00 §5 (`_cache_dir()` honors `AI_OS_REPO_ROOT`)
- **Checklist:** CHECK-S37, CHECK-S35
- **Note:** Merged from two testing-verifier findings (the `run_cli` signature mismatch and the subclass-vs-reimplement observation) — they share one fix.

### V-014 — `_count_exempt_on_disk` walks `sources/maps` on every recall, in tension with the stat-only sub-500ms budget
- **Severity:** inconsistency
- **Location:** `02-index-store.md` §4 (`_refresh_index`, `_count_exempt_on_disk`), §6 (`_read_stats`, `cmd_index --status` docstring); vs 03 §2, tech-spec §3.3/§3.4
- **What's wrong:** `_refresh_index` (run at the top of every `recall`/`eval`) calls `_count_exempt_on_disk(scope)`, which `rglob("*.md")`s over `sources/` and `maps/` — exactly the large folders excluded for precision — on every query, for the OBS-02 footer count. This reads against the "stat()-only on an unchanged vault" / sub-500ms claim (02 §4, 03 §2). The same call runs in `index --status` read-only mode, where the §6 docstring claims "No vault walk beyond the exempt count" — but that count *is* a recursive walk.
- **Suggested fix:** Either cache `skipped_exempt` in `meta` keyed on exempt-folder mtime, or explicitly document the per-recall `rglob` in 02 §4 and bound it as acceptable at personal scale; correct the §6 `cmd_index --status` docstring to acknowledge the count is a recursive walk.
- **References:** 02 §4, §6; 03 §2; tech-spec §3.3/§3.4
- **Checklist:** CHECK-S29

### V-015 — audit-log append+rotate race is not explicitly covered by the single-writer scope-out
- **Severity:** gap
- **Location:** `02-index-store.md` §5 (`_audit`/`_rotate_audit`); tech-spec §3.2 / 01 §4 (C-5 covers the index DB only)
- **What's wrong:** The single-writer assumption (C-5) is invoked to scope out inter-process locking, but only for `index.db`. The audit log has a non-atomic read-modify-write in `_rotate_audit` (read all lines → truncate → `os.replace`) interleaved with append writes; `os.replace` protects against a crash mid-rotation but not against a second concurrent invocation appending between the rotate's read and replace (that line is silently dropped). Low-risk for a personal vault, but the spec never states the audit log inherits the C-5 scope-out — a reader can't tell whether the dropped-line window was considered.
- **Suggested fix:** Add one sentence to 02 §5 extending the C-5 single-writer assumption to the audit log: concurrent invocations are out of scope; audit is best-effort observability and a lost line under concurrent invocation is non-fatal.
- **References:** C-5; tech-spec §3.2; 01 §4; 02 §5
- **Checklist:** CHECK-S27

### V-016 — `up:` topic-gate arm is dead code; the v1 theme-only decision is never recorded
- **Severity:** gap
- **Location:** `04-conflict-detection.md` §3.2 (WARNING + `_shared_topic` using `getattr(a, "up", None)`); vs 02 §3.3 (`_build_index_row` has no `up` column), 00 §3/§4 (no `up` field/column), 05 §4.2/§4.6 (seed notes carry `up:`)
- **What's wrong:** Spec 04 §3.2 specifies a shared-topic gate with an `up:` MOC arm, but `Hit`/`IndexRow`/`manifest` carry no `up` field and `_build_index_row` does not populate one. `_shared_topic` uses `getattr(a, "up", None)`, which always returns `None` for the frozen `Hit` — so the `up:` arm is silently dead code. The "EITHER add a column OR ship theme-only" decision is left dangling across two docs and no spec makes it; the seed notes declaring `up: "[[Memory]]"` may mislead an implementer into thinking the arm is live.
- **Suggested fix:** Make the v1 decision explicit and singular in 04 §3.2 (or a shared line in 00/02): "v1 ships the theme/\*-only topic gate; the `up:` arm is deferred — no `up` column added to `manifest`/`IndexRow`/`Hit` in v1." Then either remove the `getattr(a,"up",...)` arm from `_shared_topic` for v1 or annotate it as deliberately inert. Confirm forge-4 schedules no `up` column.
- **References:** 04 §3.2, §5.1; 00 §3/§4; 02 §3.3; 05 §4.2/§4.6; Q-T2
- **Checklist:** CHECK-S23, CHECK-S25

### V-017 — null/empty/ill-typed `tags:` end-to-end path is only implicitly handled
- **Severity:** improvement
- **Location:** `02-index-store.md` §3.3 (`_build_index_row`); 00 §3 (`IndexRow`); relies on `ParsedNote.tags` (memory.py)
- **What's wrong:** The new fields' empty/null handling is correctly specified (`_note_sensitivity`/`_note_conflicts_with`/`_created_str` all guard types). The under-specified corner: `_build_index_row` reads `note.tags`/`_first_status(note)`; the existing `ParsedNote.tags` property coerces ill-typed/`None`/scalar `tags:` to `[]` (so `theme=""`, `status=None`) — safe, but no spec states this, so an implementer reading only the specs might not realize a note with no/`null` `tags:` is handled gracefully.
- **Suggested fix:** Add a one-line note to 02 §3.3 (or 00 §3 `IndexRow`): a note with absent/empty/ill-typed `tags:` yields `tags=""`, `theme=""`, `status=None` (via existing `ParsedNote.tags`/`_first_status`); it is indexed, ranked at `DEFAULT_STATUS_WEIGHT`, and never matches a `--tag` filter — no crash, no special-casing.
- **References:** 00 §2.1/§2.2; 02 §3.3/§3.3.1; memory.py `ParsedNote.tags`; 03 §5 (`_status_weight(None)`)
- **Checklist:** CHECK-S28

### V-018 — index DB size growth is unbounded with no stated REQ-SCALE-01 posture
- **Severity:** improvement
- **Location:** tech-spec §10 (threat 5 "unbounded growth"); 02 §4; REQ-SCALE-01
- **What's wrong:** The growth-mitigation triad (index disposable / audit rotates / seed decay) bounds the audit log and active recall, but the **index DB itself** grows monotonically with the vault and with `--include-sources` (the large reports' full body enters `notes_fts`). REQ-SCALE-01 is addressed for query latency but the spec never states the index *size* posture at scale. Minor NFR completeness gap — the artifact is derived/deletable, which is fine, but it should be said.
- **Suggested fix:** Add a sentence to 02 §4 or tech-spec §10/REQ-SCALE-01: the index DB scales linearly with indexed content and is intentionally unbounded — a derived, gitignored artifact reconstructable via `--rebuild` and deletable at any time; large-vault index-size optimization (e.g. external-content FTS5) is explicitly deferred.
- **References:** tech-spec §10 (threat 5), §3.4; REQ-SCALE-01; 02 §4
- **Checklist:** CHECK-S29

---

## Checks executed (per-CHECK roll-up)

- **Pass (20):** S01, S02, S03, S04, S07, S09, S10, S12, S14, S16, S17, S19, S20, S21, S26, S30, S31, S33 — plus S28 and S38 substantially pass (S28 carries only the improvement V-017; S38/traceability validated deterministically).
- **Fail (18 check-hits, 18 findings):** S05 (V-003, V-005), S06 (V-004, V-005, V-006), S08 (V-003, V-006), S11 (V-001), S13 (V-002), S15 (V-008, V-009), S18 (V-001), S22 (V-005), S23 (V-016), S24 (V-005), S25 (V-016), S27 (V-015), S28 (V-017), S29 (V-014, V-018), S32 (V-007), S34 (V-011), S35 (V-012, V-013), S36 (V-010), S37 (V-013).

---

## Fix Execution Plan

A fresh agent can apply every step below from this document alone.

### User decisions required (confirm before/at fix time)
- **V-005 & V-016:** Both ask to *record* a decision the specs already prefer — body access via `parse_note` re-read (option ii), and a theme/\*-only topic gate (no `up` column in v1). These are confirmations, not open design questions, but they must land before forge-4 so no `up`-column or body-carry work is scheduled. Recommend: accept both as stated.
  - **[RESOLVED 2026-06-20]** V-005 → **Re-read via `parse_note`** (option ii): `_body_of(hit)` re-reads `parse_note(repo_root()/hit.path).body` for the bounded durable-tier pair set; `Hit`/SQL unchanged, read-only.
  - **[RESOLVED 2026-06-20]** V-016 → **Theme-only, defer `up:`**: v1 ships the theme/\*-only topic gate; no `up` column added; the dead `getattr(a,"up",...)` arm is removed/inerted.

### Step 1 — Resolve the cross-document dangling decisions
- **Findings:** V-003, V-005, V-016
- **Files:** `03-recall-and-ranking.md` (§2, §5, cmd_recall docstring), `04-conflict-detection.md` (§3.2, §3.3, §3.4, §5.1), `02-index-store.md` (§6), `01-architecture-layout.md` (§3)
- **Action:** (a) Wire the auto-rebuild-once recovery into the recall path or via a shared `_open_index_or_rebuild()` (V-003). (b) Fix conflict body access to option (ii) `parse_note(...).body` for durable-tier pairs, add the 03 §5 cross-note, add `_body_of` to the 01 §3 inventory (V-005). (c) Record the v1 theme-only topic-gate decision and inert/remove the `up:` arm (V-016).
- **Do first** because V-005's `_body_of` inventory row overlaps Step 2.

### Step 2 — Reconcile the helper inventory and `--status` display
- **Findings:** V-004, V-006, V-014
- **Files:** `01-architecture-layout.md` (§3), `02-index-store.md` (§0, §4, §6)
- **Action:** Add `_read_stats`, `_print_index_status`, `_count_exempt_on_disk`, `_meta_get`/`_meta_set`/`_create_schema`/`_drop_schema` (and `_body_of` from Step 1) to the 01 §3 and 02 §0 rosters (V-004). Gate the `_print_index_status` run-counts parenthetical on `refreshed||deleted` (V-006). Cache or document the `_count_exempt_on_disk` per-recall walk and correct the §6 "no vault walk" docstring (V-014).

### Step 3 — Close the error-model and type-doc gaps
- **Findings:** V-001, V-002
- **Files:** `00-core-definitions.md` (§3, §7), `05-eval-and-seed-corpus.md` (§3.1, §3.3)
- **Action:** Add `EvalDatasetError` + exit-code-table row, name it in 05 (V-001). Document every undocumented dataclass field (V-002).

### Step 4 — Fix the cross-references
- **Findings:** V-008, V-009
- **Files:** `02-index-store.md`, `tech-spec.md`, `04-conflict-detection.md`
- **Action:** Re-qualify the four `00 §1.1` references to `specs/bootstrap/00-core-definitions.md §1.1` (V-008); change `bootstrap 00 §4.1` → `§4.2` (V-009). Pure reference corrections, no decisions.

### Step 5 — Tighten the testing strategy
- **Findings:** V-010, V-011, V-012, V-013
- **Files:** `06-testing-strategy.md` (§1, §2, §4, §5.6, §7), `05-eval-and-seed-corpus.md` (§4.7)
- **Action:** State coverage targets (V-010). Scope the clean-checkout claim + add the eval no-socket assertion / discover-name guard (V-011). Define the broken-eval dict fixture and reconcile the decay clock (V-012). Make `RecallTestCase` subclass `VaultTestCase` and adopt `run_cli(argv: list[str])` (V-013).

### Step 6 — Record the deliberate scope-outs (low priority)
- **Findings:** V-007, V-015, V-017, V-018
- **Files:** `00-core-definitions.md`, `02-index-store.md` (§3.3, §4, §5), `tech-spec.md` (§10), `02`/`03`/`04`/`05` headers
- **Action:** Add the public-surface notes (V-007), audit-log single-writer scope-out sentence (V-015), null-tags end-to-end note (V-017), and index-size-unbounded posture (V-018). All one-to-two-line documentation additions.

## Fix Progress

- Step 1: [APPLIED] 2026-06-20 — V-003 (cmd_recall now opens via `_open_index_or_rebuild()`; docstring/§1/§3/§8/§10 reconciled), V-005 (conflict body access fixed to option ii `_body_of` re-read via `parse_note`; 03 §5 producer/consumer cross-note added; `_body_of` added to 01 §3 inventory), V-016 (theme-only topic gate recorded; dead `getattr(a,"up",...)` arm removed from `_shared_topic`; §5.1 "no additive schema touch in v1").
- Step 2: [APPLIED] 2026-06-20 — V-004 (7 helpers added to 01 §3 + 02 §0 rosters), V-006 (`_print_index_status` omits run-counts parenthetical when refreshed==0 and deleted==0), V-014 (`_count_exempt_on_disk` per-recall rglob documented + §6 `--status` "no vault walk" claim corrected).
- Step 3: [APPLIED] 2026-06-20 — V-001 (`EvalDatasetError` standalone exception added to 00 §7 + exit-code table; named in 05 §3.1/§3.3 with `f"eval dataset error: {detail}"` message), V-002 (all undocumented fields on Hit/RankedHit/RecallQuery/AuditRecord now carry trailing comments).
- Step 4: [APPLIED] 2026-06-20 — V-008 (four `00 §1.1` refs re-qualified to `specs/bootstrap/00-core-definitions.md §1.1` across 02 ×3 + tech-spec ×1), V-009 (`bootstrap 00 §4.1` → `§4.2` in 04).
- Step 5: [APPLIED] 2026-06-20 — V-010 (Coverage target subsection in 06 §1), V-011 (clean-checkout scoped as CI gate + in-suite discover-name guard + eval no-socket assertion), V-012 (06 §4 Fixtures paragraph: in-memory broken-eval dict + real far-past `created` decay mechanism; 05 §4.7 "synthetic clock" wording aligned), V-013 (`RecallTestCase` now subclasses `test_memory.VaultTestCase` with inherited `run_cli(argv: list[str])`).
- Step 6: [APPLIED] 2026-06-20 — V-007 (Public surface note in 00 §3), V-015 (audit-log C-5 single-writer scope-out sentence in 02 §5), V-017 (null/empty/ill-typed `tags:` note in 02 §3.3), V-018 (index-size-unbounded posture in 02 §4 + tech-spec §10).
- Reconciliation: [APPLIED] 2026-06-20 — the spec-03 fix introduced a named `_open_index_or_rebuild()`; defined it in 02 §6.1 (with `cmd_index` routed through it and §7 error table updated), added it to the 01 §3 + 02 §0 helper rosters, and routed 05 `cmd_eval` through it — so the shared open path is realized in one place and has no dangling reference.
- Post-fix checks: cross-file contracts consistent (`EvalDatasetError`, `_open_index_or_rebuild`, `_body_of`); no stray `00 §1.1`; no `getattr(a,"up",...)` dead arm; traceability validator `valid: true` (27 reqs, 0 uncovered, 0 orphaned).
