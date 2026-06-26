# Verification Findings — mcp-vault-server (backlog)

- **Feature:** `mcp-vault-server` (epic member of `paios-daily-driver`)
- **Mode:** backlog
- **Date:** 2026-06-26
- **Artifact under test:** `specs/paios-daily-driver/mcp-vault-server/backlog.json` (7 items)
- **Method:** 4 parallel `forge-verifier` instances over disjoint dimensions — (1) item scoping & acceptance criteria, (2) dependency/ordering sanity, (3) spec coverage & traceability, (4) schema/enum correctness.
- **Loop-runner validation:** `rauf backlog validate . --backlog specs/paios-daily-driver/mcp-vault-server --specs-dir specs --json` → exit **0**, `{ valid: true, findings: [] }`.

## Summary

| Severity | Count |
|----------|-------|
| gap | 1 |
| inconsistency | 1 |
| improvement | 3 |
| error | 0 |
| **Total** | **5** |

Dimensions (3) spec-coverage/traceability and (4) schema/enum returned **zero findings** — every REQ-*/SC-*, named test class, and spec file is covered by ≥1 item; the backlog is schema- and enum-clean. All findings are concentrated in acceptance-criteria sharpness and note-wording. None require a user design decision; all fixes are mechanical edits to `backlog.json`.

---

## Findings

### V-001 — Items 002–005 modify `mcp_vault_server.py` but carry no py_compile acceptance criterion
- **Severity:** gap
- **Location:** `backlog.json` items `002`, `003`, `004`, `005` — `acceptanceCriteria` (verification entries)
- **What's wrong:** The project `typeCheckCommand` lists only `tools/memory.py tools/test_memory.py tools/test_recall.py tools/semantic.py tools/test_semantic.py`; it does not include `tools/mcp_vault_server.py` / `tools/test_mcp_vault_server.py` until item **006** extends it. Item 001 correctly carries the (old) py_compile command because it edits `memory.py`, already in the list. But items 002–005 create and heavily extend `mcp_vault_server.py` and `test_mcp_vault_server.py`, and their only runnable verification AC is `python3 -m unittest discover -s tools -p 'test_*.py'`. `unittest discover` imports the test module (so a syntax error there surfaces), but it does not compile-check the production module in isolation — a syntax error inside a branch not imported in the core lane (e.g. the SDK-only `serve()` path, or an `if MCP_AVAILABLE:` block) could slip through every item until 006 finally adds the files to the type-check list.
- **Suggested fix:** Add an explicit py_compile AC to items 002, 003, 004, and 005 naming the new files directly: `python3 -m py_compile tools/mcp_vault_server.py tools/test_mcp_vault_server.py passes (mcp SDK absent)`. This makes each item independently type-check-verifiable before item 006 globally extends `typeCheckCommand`. Item 006's existing full-list py_compile AC stays as-is.
- **References:** `forge.config.json` `typeCheckCommand`; backlog item 001 AC (the pattern to mirror); `01-architecture-layout.md` §6; `05-testing-strategy.md` §7
- **Checklist:** CHECK-B13, CHECK-B14

### V-002 — Item 002 bundles four files and ~8 subsystems; heaviest single-iteration item
- **Severity:** improvement
- **Location:** `backlog.json` item `002` — `description` / `estimatedIterations`
- **What's wrong:** Item 002 creates four files (`mcp_vault_server.py`, `requirements-mcp.txt`, `mcp_descriptors.lock`, `test_mcp_vault_server.py`) and within the module implements ~8 numbered subsystems plus the full test scaffold (shared fixtures `_inject_fake_recall`/`_fake_hit`/`_fake_index_stats`/`_Spy`/`_spy_audit`/`_spy`/`MCPVaultTestCase` and four foundation test classes). By volume it is materially larger than items 003–007. `estimatedIterations: 1` is plausible because spec 00/05 give verbatim bodies (mechanical transcription, not design), but it is the item most at risk of overrunning one rauf iteration.
- **Suggested fix:** Optional. Either (a) split into 002a (production module: error model, envelopes, input model, descriptor builders, pinning, lock file, requirements) and 002b (test scaffold: `sys.path` shim, shared fixtures, four foundation test classes) with 002b `dependsOn` 002a; or (b) keep as one item (defensible) and add a note flagging it as the heaviest item and the natural split point if an iteration stalls.
- **References:** `00-core-definitions.md` §1/§3–§8; `05-testing-strategy.md` §5; sibling items 003–005 for the lighter per-handler granularity
- **Checklist:** CHECK-B11, CHECK-B25

### V-003 — Item 007 lacks an AC that proves its protocol classes are collected/skipped (vs. suite merely staying green)
- **Severity:** improvement
- **Location:** `backlog.json` item `007` — `acceptanceCriteria`
- **What's wrong:** Item 007 adds three `@skipUnless(MCP_AVAILABLE)` protocol classes plus `_in_process_server()`. Its "stays green and reports the Protocol* classes as skipped, not failed" AC is the right intent, but default `unittest discover` output does not by itself prove the three classes were *collected* — a class that accidentally doesn't subclass `MCPVaultTestCase`, or a typo in the decorator, can silently produce zero collected tests while the suite still reports "OK".
- **Suggested fix:** Tighten the AC to a verifiable command, e.g. `python3 -m unittest discover -s tools -p 'test_*.py' -v` and assert the three Protocol* test methods each appear as `... skipped 'MCP SDK not installed ...'` (non-zero skip count, zero failures/errors).
- **References:** `05-testing-strategy.md` §3.2, §2.1, §6.2
- **Checklist:** CHECK-B13

### V-004 — Item 001's deferred behavioral verification is documented but not surfaced in its AC
- **Severity:** improvement
- **Location:** `backlog.json` item `001` — `acceptanceCriteria` / `notes`
- **What's wrong:** The behavioral-parity and no-build tests for item 001's seams (`RecallWithMetaParityTest`, `IndexStatusNoBuildTest`) live in item 002's test file (they must `import mcp_vault_server`, created in 002). The dependency direction (002 dependsOn 001) is correct and item 001's notes honestly state the deferral, but item 001's AC verifies the seams only structurally (py_compile + import hygiene + existing suite). A fresh agent completing 001 could mistake the structural-only check for full coverage.
- **Suggested fix:** Add one AC/notes line to item 001 making the deferral explicit, e.g. "behavioral parity of these seams is verified in item 002 via RecallWithMetaParityTest / IndexStatusNoBuildTest." No dependency-graph change.
- **References:** item 001 notes/AC; item 002 notes/AC
- **Checklist:** CHECK-B12, CHECK-B13

### V-005 — Item 005's "no shared code" parallelism rationale is inaccurate (004 and 005 co-edit two files)
- **Severity:** inconsistency
- **Location:** `backlog.json` item `005` — `notes`: *"independent of item 004 (different handler, no shared code) so it can run in parallel with 004."*
- **What's wrong:** "No shared code" is not literally true. Both 004 and 005 add functions to the same production file `tools/mcp_vault_server.py` (004: `_validate_recall_input`/`handle_recall`; 005: `_derive_fresh`/`handle_status`) and add test classes to the same test file `tools/test_mcp_vault_server.py`. They touch disjoint *symbols* with no call dependency, so correctly carry no `dependsOn` edge between them (adding one would over-constrain) — but they co-edit two files, so true filesystem-parallel execution would conflict. The decision is right; the rationale overstates independence.
- **Suggested fix:** Reword item 005's note to: "independent of item 004 at the symbol level (different handler, no call dependency; only shared dep is 003) — they touch disjoint functions but co-edit `tools/mcp_vault_server.py` and `tools/test_mcp_vault_server.py`, so apply them sequentially (004 then 005) to avoid concurrent edits to the shared files." Do **not** add a `dependsOn` edge between 004 and 005.
- **References:** item 004 description; item 005 description; item 006 `dependsOn ["004","005"]` (correctly re-joins them)
- **Checklist:** CHECK-B12, CHECK-B14

---

## Fix Execution Plan

All fixes edit a single file: `specs/paios-daily-driver/mcp-vault-server/backlog.json`. None require a user decision. After applying, re-run `rauf backlog validate . --backlog specs/paios-daily-driver/mcp-vault-server --specs-dir specs --json` and confirm exit 0.

### Step 1 — Add per-file py_compile acceptance criteria to items 002–005 (V-001)
Append to the `acceptanceCriteria` of items `002`, `003`, `004`, `005`:
`"python3 -m py_compile tools/mcp_vault_server.py tools/test_mcp_vault_server.py passes (mcp SDK absent)"`
Leave item 001 and item 006 ACs unchanged.

### Step 2 — Sharpen item 007's collection/skip acceptance criterion (V-003)
Replace item 007's "stays green … skipped, not failed" AC with a `-v` invocation that asserts a non-zero skip count for the three Protocol* methods and zero failures/errors.

### Step 3 — Correct note wording (V-004, V-005)
- Item 001: add the deferred-verification pointer to its notes (and optionally as an AC line).
- Item 005: replace the "no shared code" clause with the symbol-level-independence + co-edited-files wording. Do **not** alter `dependsOn` on either item.

### Step 4 (optional, user choice) — Item 002 granularity (V-002)
Either split item 002 into 002a/002b, or add a "heaviest item / natural split point" note. Default: keep as one item with the note — the verbatim spec bodies make a single iteration realistic. (Splitting would renumber 003–007 and their `dependsOn` references, so only do it if the loop actually stalls on 002.)

> **Note on V-002:** Step 4 is the only finding that, if actioned via a split, cascades ID renumbering. Recommend deferring it (note-only) unless the user wants the split now.

---

## Fix Progress

- Step 1: [APPLIED] 2026-06-26 — V-001: added `python3 -m py_compile tools/mcp_vault_server.py tools/test_mcp_vault_server.py` AC to items 002, 003, 004, 005.
- Step 2: [APPLIED] 2026-06-26 — V-003: item 007 skip AC tightened to `-v` with explicit non-zero skip-count / zero-failure assertion for the three Protocol* methods.
- Step 3: [APPLIED] 2026-06-26 — V-004: item 001 notes flag deferred behavioral verification (002 tests) and structural-only acceptance; V-005: item 005 notes reworded to symbol-level independence + co-edited-files (no dependsOn edge added).
- Step 4: [APPLIED] 2026-06-26 — V-002: item 002 notes flag it as the heaviest item with the 002a/002b split point; kept as one item (no renumbering).
- Re-validation: `rauf backlog validate` exit 0 (valid:true); backlog.json parses as valid JSON.
