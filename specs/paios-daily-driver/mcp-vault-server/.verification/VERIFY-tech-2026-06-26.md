# Verification Findings — mcp-vault-server (tech)

- **Feature:** mcp-vault-server (epic: paios-daily-driver)
- **Mode:** tech
- **Verified:** 2026-06-26
- **Artifacts:** PRD.md, tech-spec.md
- **Checks executed:** 17 of 17 — 13 pass, 0 fail, 4 not-applicable
- **Findings:** 4 — 2 gaps, 2 improvements, 0 inconsistencies, 0 errors
- **Status:** findings-reported

**CHECK-T05 (code-claim accuracy) — fully clean.** Every concrete claim in the tech-spec
verified against live `tools/memory.py`: `EXEMPT_FOLDERS`@86, `INDEX_SCOPE_DEFAULT`@118,
`RecallResult` 9-key TypedDict@377, `recall`@938, `_recall_with_meta`@1127 (returns
`tuple[list[RecallResult], IndexStats, bool]`), `_audit(op, query, hits, scope)`@1569 —
all accurate. Adding `op="mcp-recall"` needs no signature change (confirmed).
`recall_with_meta` correctly labeled as a NEW wrapper. The `mcp` SDK is confirmed NOT in
any requirements file. The four findings below are design-narrative completeness gaps, not
code drift.

---

## Findings

### V-001 — Negligible-overhead bound (REQ-PERF-01 / SC-6) is asserted as tech-spec-owned but never quantified
- **Severity:** gap
- **Location:** tech-spec.md — absent; PRD.md §4.3 REQ-PERF-01 and §7 SC-6
- **What's wrong:** PRD REQ-PERF-01 and SC-6 both explicitly delegate the quantified
  "negligible" wrapper-overhead bound to the tech-spec ("the wrapper-overhead bound that
  makes 'negligible' verifiable is defined in the tech-spec and asserted by SC-6" /
  "within the negligible bound defined in the tech-spec"). The tech-spec never defines
  this number. §8 testing approach has no latency/overhead assertion, and there is no
  Performance section. SC-6 is therefore unverifiable — the one thing the PRD
  specifically pushed into the tech-spec is missing.
- **Suggested fix:** Add a short "Performance" subsection (e.g. new §3.9 or a
  Non-Functional note) stating a concrete wrapper-overhead bound — e.g. "MCP wrapper
  overhead over a direct `recall_with_meta()` call MUST be ≤ X ms (or ≤ Y% of the
  underlying recall) measured as (MCP-path time − direct-call time), excluding index
  build." Then add a corresponding core-lane test in §8 that measures and asserts the
  bound (SC-6). Pick X with the user since it is a budget decision.
- **References:** PRD.md REQ-PERF-01, SC-6; tech-spec.md §8; semantic-recall REQ-PERF-01
  (inherited absolute budget)
- **Checklist:** CHECK-T03, CHECK-T11, CHECK-T17

### V-002 — REQ-MCP-03 per-call isolation mechanism under FastMCP is asserted but not specified
- **Severity:** gap
- **Location:** tech-spec.md §5 (Transport), §7 (Per-call isolation)
- **What's wrong:** §7's per-call isolation bullet ("any unexpected exception in a tool
  handler is caught … server keeps serving") is scoped to "a tool handler." It does not
  state how this is realized under FastMCP's decorator API (§3.8) — FastMCP wraps
  handlers, so it is not obvious whether the catch is per-handler boilerplate, a shared
  wrapper/decorator, or relies on SDK behavior. REQ-MCP-03 ("a single tool call that
  errors MUST NOT crash the server") is P0, and the spec asserts the outcome without
  specifying the mechanism that guarantees it across both `vault_recall` and
  `vault_status`. With FastMCP being high-level, whether an uncaught exception propagates
  to process exit is exactly the SDK behavior flagged unknown in OQ-T3.
- **Suggested fix:** In §7 (or §3.8), specify the realization: e.g. "each tool handler
  body is wrapped in a try/except that converts any exception to a structured MCP error
  result; this is implemented as a shared helper/decorator applied to both `vault_recall`
  and `vault_status` so neither can propagate to process exit." Note explicitly that this
  must be validated against FastMCP's actual error-propagation semantics (tie to OQ-T3).
  Optionally add a core-lane test asserting a handler that raises yields a structured
  error rather than propagating.
- **References:** PRD.md REQ-MCP-03, REQ-ERR-01; tech-spec.md §3.8, §5, §7, OQ-T3
- **Checklist:** CHECK-T03, CHECK-T10

### V-003 — forge.config.json command extension is asserted but conflates the two commands
- **Severity:** improvement
- **Location:** tech-spec.md §8 (last paragraph)
- **What's wrong:** The spec says `typeCheckCommand` and `testCommand` "are extended to
  include `tools/mcp_vault_server.py` and `tools/test_mcp_vault_server.py`." The current
  `typeCheckCommand` is an explicit file list (`python3 -m py_compile tools/memory.py
  tools/test_memory.py tools/test_recall.py tools/semantic.py tools/test_semantic.py`),
  so the new files must be appended by hand; `testCommand` uses `unittest discover` and
  already auto-discovers `test_*.py`, so it needs NO change. The spec conflates the two —
  implying both need editing when only `typeCheckCommand` does.
- **Suggested fix:** Clarify §8: "`testCommand` already auto-discovers `test_*.py` via
  `unittest discover` — no change needed. `typeCheckCommand` is an explicit `py_compile`
  file list and MUST be extended to append `tools/mcp_vault_server.py
  tools/test_mcp_vault_server.py`." Optionally show the resulting string. Note that
  `py_compile` of `mcp_vault_server.py` compiles (does not import), so the missing `mcp`
  SDK at type-check time does not break it provided import side-effects stay behind the
  `MCP_AVAILABLE` seam.
- **References:** forge.config.json (typeCheckCommand, testCommand); tech-spec.md §2, §8
- **Checklist:** CHECK-T14, CHECK-T11, CHECK-T08

### V-004 — Status tool's index_available/fresh/degraded source seam is under-specified
- **Severity:** improvement
- **Location:** tech-spec.md §4 (status response), §5 (vault_status)
- **What's wrong:** The status object exposes `index_available`, `fresh`, and `degraded`,
  with §4 noting `fresh` comes "from IndexStats." But the spec's only described public
  seam into memory.py is `recall_with_meta()` (which returns IndexStats + semantic_used
  only as a side-effect of running a full recall). There is no described way to obtain
  status WITHOUT executing a recall query — yet REQ-STAT-01 wants a read-only operational
  probe, and REQ-STAT-02 forbids returning recalled material. Running a real recall to
  populate status risks (a) doing query work for a status ping and (b) the auto-build/
  refresh side effect firing on a status call. The mechanism for `index_available`/`fresh`
  independent of a recall is unspecified.
- **Suggested fix:** Specify how `vault_status` obtains its signals without a recall: e.g.
  add to §3/§6 a lightweight seam (open index + read IndexStats via
  `_open_index_or_rebuild()`/`_refresh_index()` directly, or a small public
  `index_status()` helper on memory.py) and state whether `vault_status` triggers an index
  build/refresh or only reports current state. Confirm `degraded`/`semantic_used` can be
  determined without running a query (e.g. via a semantic-availability probe) or document
  that `vault_status` reports last-known degraded state. Tie the freshness-shape choice to
  OQ-T2.
- **References:** PRD.md REQ-STAT-01, REQ-STAT-02, OQ-B; tech-spec.md §2 (public API),
  §3.7, §4, §6, OQ-T2; tools/memory.py IndexStats@443, _refresh_index@1793,
  _open_index_or_rebuild@2456
- **Checklist:** CHECK-T06, CHECK-T12, CHECK-T16

---

## Fix Execution Plan

**User decisions required before applying:** — RESOLVED 2026-06-26
- **V-001** — [RESOLVED] Wrapper-overhead bound = **≤ 50 ms absolute** (MCP-path p50 minus a
  direct `recall_with_meta()` call, excluding index build).

**Execution steps (each independent; no inter-step dependencies):**

1. **Quantify the performance bound (V-001).** Add a "§3.9 Performance / wrapper-overhead
   bound" subsection defining a concrete bound for MCP-path time minus direct
   `recall_with_meta()` time (user-supplied value). Add a matching core-lane measurement
   test to §8 mapped to SC-6. *(Depends on the user supplying the number.)*
2. **Specify per-call isolation mechanism (V-002).** In §7 (cross-ref §3.8), state that
   both tool handlers are wrapped by a shared try/except helper/decorator converting any
   exception into a structured MCP error so neither propagates to process exit; flag
   validation against FastMCP error-propagation semantics under OQ-T3. Optionally add a
   core-lane test.
3. **Clarify config-command extension (V-003).** Rewrite the final §8 paragraph: only
   `typeCheckCommand` (explicit py_compile file list) is appended with the two new files;
   `testCommand` auto-discovers and needs no change.
4. **Specify the status-tool data seam (V-004).** Describe how `vault_status` reads
   `index_available`/`fresh`/`degraded` without executing a recall (direct IndexStats read
   or a small public status helper on memory.py), and state whether status triggers a
   build/refresh. Tie freshness shape to OQ-T2.

## Fix Progress

- Step 1: [APPLIED] 2026-06-26 — Added §3.9 Performance / wrapper-overhead bound (≤ 50 ms p50 absolute, MCP-path minus direct recall_with_meta(), excluding index build) and a matching SC-6 core-lane measurement test in §8 (V-001).
- Step 2: [APPLIED] 2026-06-26 — Specified REQ-MCP-03 per-call isolation as a shared handler wrapper (single try/except helper applied to both tools), flagged validation against FastMCP semantics under OQ-T3, added a core-lane isolation test (V-002).
- Step 3: [APPLIED] 2026-06-26 — Rewrote §8 config paragraph: testCommand auto-discovers (no change); only typeCheckCommand (py_compile list) is appended with the two new files, with the py_compile-vs-import note (V-003).
- Step 4: [APPLIED] 2026-06-26 — Added §3.10 status-tool data seam: new read-only memory.index_status() helper + semantic.is_available() probe, report-only (no build/refresh); threaded through §2, §4, §5, §6 table, §9 deps, plus a side-effect-free status test (V-004).
