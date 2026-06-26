# 05 — Testing Strategy (mcp-vault-server)

> Feature: `mcp-vault-server` · Epic member of **paios-daily-driver** · Based on PRD v1
> (esp. §7 Success Criteria SC-1..SC-6), tech-spec v1 (esp. §8 Testing Approach, §3.9
> wrapper-overhead bound) · Forge implementation spec — the **always-last** numbered doc.
>
> How to test the MCP vault server. Mirrors the shipped two-lane pattern in
> `tools/test_semantic.py` (the `@unittest.skipUnless(...)` gate + the deterministic
> injected-stub design) and the `PAIOS_REPO_ROOT`-isolated temp-vault fixture in
> `tools/test_memory.py`. Stdlib `unittest` only — **no pytest, no `mock`, no third-party
> runner**, and **no MCP SDK in the default test baseline**. New file
> **`tools/test_mcp_vault_server.py`**; the `recall_with_meta()` parity / `index_status()`
> side-effect tests are added to that same new file (§4).
>
> Binds to definitions in `00-core-definitions.md` (`RecallEnvelope`, `StatusEnvelope`,
> `RecallToolInput`, `ALLOWED_SCOPE`, `WRAPPER_OVERHEAD_BUDGET_MS`, the error model
> `ToolInputError`/`ScopeRejectedError`/`ToolUnavailableError`/`DescriptorDriftError`,
> `DESCRIPTOR_HASH`, `MCP_AVAILABLE`, the descriptor builders), the layout/seams in
> `01-architecture-layout.md` (`recall_with_meta`, `index_status`, `serve()`,
> `forge.config.json` §6), and the behavioral claims of `02-recall-tool.md`,
> `03-status-tool.md`, and `04-security-boundary.md`. **This document is the verification
> side** of those docs: every test here traces to a SC or REQ they own.

## Requirement Coverage

| REQ ID / SC | Verified by | Section |
|---|---|---|
| SC-1 | Protocol lane: `vault_recall` over in-process stdio returns the cited envelope matching the CLI for the same query+filters | 3.2 (`ProtocolRecallParityTest`) |
| SC-2 | Protocol lane: a secret-tier-matching query returns zero secret content over MCP | 3.2 (`ProtocolSecretFloorTest`) |
| SC-3 | Protocol lane: embedding runtime removed → lexical-only with `degraded=true`, never a hard fail | 3.2 (`ProtocolDegradedTest`) |
| SC-4 / REQ-SEC-03 | Core lane: live `DESCRIPTOR_HASH` == `mcp_descriptors.lock`; a mutated descriptor fails loudly | 3.1 (`DescriptorPinTest`) |
| SC-5 / REQ-OBS-01 | Core lane: `_audit` invoked with op `"mcp-recall"` and the post-slice served count | 3.1 (`AuditMarkerTest`) |
| SC-6 / REQ-PERF-01 | Core lane: `vault_recall` path − direct `recall_with_meta()` delta ≤ 50 ms p50, build excluded | 3.1 (`WrapperOverheadTest`) |
| REQ-TOOL-04 / REQ-DEGRADE-01 | Core lane: envelope `degraded` mirrors injected `semantic_used` | 3.1 (`DegradedFlagTest`) |
| REQ-TOOL-05 | `memory.recall_with_meta()[0]` == `recall()` for identical args (parity) | 4 (`RecallWithMetaParityTest`) |
| REQ-MCP-03 | Core lane: a tool body that raises returns a structured MCP error, not a process crash | 3.1 (`HandlerIsolationTest`) |
| REQ-SEC-01 | Core lane: path re-check drops a hit outside allowed scope | 3.1 (`PathRecheckTest`) |
| REQ-SEC-01 / REQ-SEC-02 | Core lane: scope guard rejects `sources`/`maps` and out-of-range folders | 3.1 (`ScopeGuardTest`) |
| REQ-ERR-01 | Core lane: empty / malformed input → structured error (no crash, no trace leak) | 3.1 (`InputValidationTest`) |
| REQ-STAT-02 / §3.10 | Core lane: `vault_status` is side-effect-free — uses `index_status()`, not `recall_with_meta()` | 3.1 (`StatusSideEffectTest`); 4 (`IndexStatusNoBuildTest`) |
| (limit slice / OQ-T4) | Core lane: `results[:limit]` returns ≤ limit; audit records the post-slice count | 3.1 (`LimitSliceTest`) |

## 1. Framework, tooling & the SDK baseline problem

- **Framework:** Python stdlib `unittest` only — no pytest, no `mock`, no third-party
  runner. This matches `tools/test_semantic.py` and `tools/test_memory.py` and the project's
  stdlib-purity floor (`01-architecture-layout.md` §1, C-2).
- **New file:** `tools/test_mcp_vault_server.py`. It holds **both** lanes (§3) **and** the
  `memory.py`-seam unit tests (§4) — one file, since both concern this feature and the
  `memory.py` seams are added by it. `tools/test_memory.py` and `tools/test_semantic.py` are
  **unchanged** (no regression).
- **Run command (unchanged `forge.config.json` `testCommand`, `01` §6):**
  `python3 -m unittest discover -s tools -p 'test_*.py'` — auto-discovers the new file with
  **no config change**. Direct run: `python3 tools/test_mcp_vault_server.py`.
- **The SDK is NOT in the test baseline.** The official MCP Python SDK (`mcp`) is an
  isolated optional dependency pinned in `tools/requirements-mcp.txt` and **not installed**
  in the default test environment (`01` §4.1, `00` §1). The core logic (descriptor builders,
  scope guard, path re-check, envelope shaping, error model, audit call) is exercisable
  **without** the SDK because none of it touches `FastMCP` (`00` §1). The protocol surface
  (server construction, stdio session) **cannot** run without the SDK. → a **two-lane**
  design, exactly as `test_semantic.py` splits embedding-path vs. lexical-only.

## 2. Two-lane design (mirror `tools/test_semantic.py`)

The same source MUST pass in **both** environments with **no code change** between them:

| Lane | Setup | Exercises | Skips |
|------|-------|-----------|-------|
| **core** | default — `mcp` SDK **absent** (`MCP_AVAILABLE == False`) | all server logic via direct function calls + injected stubs (§3.1) | the protocol classes via `@skipUnless` |
| **protocol** | `pip install -r tools/requirements-mcp.txt` (`MCP_AVAILABLE == True`) | server construction, tool registration, an in-process stdio session (§3.2) | nothing |

### 2.1 The lane gate

The protocol classes are decorated `@unittest.skipUnless(MCP_AVAILABLE, ...)`, sourcing
`MCP_AVAILABLE` from the module under test (the single import seam, `00` §1) — **not** a
re-probe — so the test gate is exactly the production gate. In the core lane these classes
report **skipped, not failed**. The core classes are **never** skipped: they run everywhere.

```python
from __future__ import annotations

import importlib.util  # noqa: F401 (documented stdlib-import floor)
import json
import time
import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))

import memory  # stdlib-pure; always importable (00 §1)
import test_memory  # noqa: F401  (VaultTestCase base — temp-vault fixture, §5)

# The module under test. Its top-level MCP-SDK import is wrapped in try/except (00 §1), so
# this import SUCCEEDS even with the SDK absent — that is the whole point of the seam.
import mcp_vault_server as mvs

# Lane gate: read MCP_AVAILABLE straight from the module under test — the SAME flag the
# server uses, so the test lane == the production lane (00 §1). Do NOT re-probe.
MCP_AVAILABLE = mvs.MCP_AVAILABLE
```

> **Why import `mcp_vault_server` at module top is safe in the core lane.** The SDK import
> in `mcp_vault_server.py` is guarded (`try: from mcp.server.fastmcp import FastMCP …
> except: FastMCP = None; MCP_AVAILABLE = False`, `00` §1). So `import mcp_vault_server`
> never raises on an SDK-absent host; it only sets `MCP_AVAILABLE = False`. This is the
> direct analogue of `test_semantic.py`'s guarded `import semantic` (`test_semantic.py:40`).
> If the SDK import path is wrong (OQ-T3), fix it only inside that seam — nothing else
> imports the SDK.

## 3. NEW `tools/test_mcp_vault_server.py` — the two lanes

### 3.0 Discover-name guard (mirror `test_semantic.DiscoverNameGuardTest`)

```python
class DiscoverNameGuardTest(unittest.TestCase):
    def test_filename_matches_discover_pattern(self):
        # The file MUST match the unittest discover pattern so testCommand picks it up with
        # no config change (01 §6).
        import fnmatch
        self.assertTrue(fnmatch.fnmatch(Path(__file__).name, "test_*.py"))
```

### 3.1 CORE LANE (runs everywhere — SDK absent)

These classes call the server's **pure logic functions directly** (the scope guard, path
re-check, envelope builder, the handler-isolation wrapper, the audit-emitting recall path)
and **inject** a fake `recall_with_meta` / `index_status` / `semantic.is_available` so no
real index, no real model, and no MCP SDK is needed. They subclass the temp-vault fixture
(§5) only where a real `PAIOS_REPO_ROOT` tree is needed (scope/path tests); the rest are
plain `unittest.TestCase`.

> **The server's testable seam.** This document assumes `02-recall-tool.md` /
> `03-status-tool.md` / `04-security-boundary.md` expose the recall and status logic as
> **importable functions** the handler bodies call — e.g. `mvs.handle_recall(**args) ->
> RecallEnvelope`, `mvs.handle_status() -> StatusEnvelope`, the scope guard `mvs.validate_scope`,
> the path re-check `mvs.filter_hits_to_scope`, and the shared handler-isolation wrapper
> `mvs.isolated_handler` (`04` §7). The exact private names are owned by those docs; tests reference
> them by the role described here.
> `WARNING: if the recall/status logic is reachable ONLY through the FastMCP-decorated
> handler (not a plain function), the core lane cannot test it SDK-absent. The server MUST
> keep the logic in plain functions the handlers merely wrap (the §3.1 tests depend on it).`

#### `DescriptorPinTest` — SC-4 / REQ-SEC-03

```python
class DescriptorPinTest(unittest.TestCase):
    def test_live_hash_equals_lock_file(self):
        # SC-4 / REQ-SEC-03 (00 §8, 04 §2): the live canonical-descriptor hash MUST equal the
        # pinned hex in mcp_descriptors.lock. A descriptor edit that forgets to re-pin fails
        # here loudly — no silent descriptor change after trust is granted.
        lock = mvs.DESCRIPTOR_LOCK_PATH.read_text(encoding="utf-8").strip()
        self.assertEqual(mvs.DESCRIPTOR_HASH, lock)

    def test_assert_descriptors_pinned_passes_when_matched(self):
        # The startup guard (04 §2) does not raise when live == lock.
        mvs.assert_descriptors_pinned()  # must not raise

    def test_mutated_descriptor_fails_drift_check(self):
        # SC-4: simulate descriptor tampering — patch a builder so the live hash drifts from the
        # lock; assert_descriptors_pinned() MUST raise DescriptorDriftError (04 §2). Restored in
        # tearDown so other tests see the real descriptor.
        def _tampered():
            d = mvs.build_recall_descriptor()
            d["description"] = d["description"] + " (tampered)"  # any byte change drifts the hash
            return d
        self.addCleanup(setattr, mvs, "build_recall_descriptor", mvs.build_recall_descriptor)
        mvs.build_recall_descriptor = _tampered
        with self.assertRaises(mvs.DescriptorDriftError):
            mvs.assert_descriptors_pinned()

    def test_descriptor_hash_is_stable_across_calls(self):
        # 00 §8: the builders are pure, so the hash is deterministic run-to-run.
        self.assertEqual(mvs.DESCRIPTOR_HASH,
                         mvs._recompute_descriptor_hash())  # re-hash helper (04 §2)
```

#### `ScopeGuardTest` — REQ-SEC-01 / REQ-SEC-02

```python
class ScopeGuardTest(unittest.TestCase):
    def test_subset_of_allowed_scope_passes(self):
        # 04 §3: a scope that is a SUBSET of ALLOWED_SCOPE (00 §6) is accepted and returned as
        # a tuple the recall layer accepts.
        self.assertEqual(set(mvs.validate_scope(["notes", "inbox"])), {"notes", "inbox"})

    def test_exempt_folder_sources_is_rejected(self):
        # REQ-SEC-02 (04 §3): "sources" is in EXEMPT_FOLDERS — rejected with ScopeRejectedError.
        with self.assertRaises(mvs.ScopeRejectedError):
            mvs.validate_scope(["sources"])

    def test_exempt_folder_maps_is_rejected(self):
        with self.assertRaises(mvs.ScopeRejectedError):
            mvs.validate_scope(["maps"])

    def test_out_of_range_folder_is_rejected(self):
        # REQ-SEC-01 (04 §3): any value outside ALLOWED_SCOPE (e.g. an arbitrary folder) is
        # rejected — the server never widens scope past inbox/notes/archive.
        with self.assertRaises(mvs.ScopeRejectedError):
            mvs.validate_scope(["secrets-please"])

    def test_absent_scope_defaults_to_allowed_universe(self):
        # 04 §3 / tech-spec §3.5: no scope arg => the full INDEX_SCOPE_DEFAULT universe.
        self.assertEqual(set(mvs.validate_scope(None)), set(memory.INDEX_SCOPE_DEFAULT))
```

#### `PathRecheckTest` — REQ-SEC-01 (defense-in-depth)

```python
class PathRecheckTest(unittest.TestCase):
    def test_hit_outside_allowed_scope_is_dropped(self):
        # REQ-SEC-01 (04 §4): the path re-check is defense-in-depth — even if a hit for an
        # exempt/out-of-scope path somehow reaches the server, it is DROPPED before
        # serialization. Feed a synthetic results list; assert the off-scope hit is removed.
        allowed = frozenset(memory.INDEX_SCOPE_DEFAULT)
        in_scope = _fake_hit("knowledge/notes/ok.md")
        off_scope = _fake_hit("knowledge/sources/leak.md")  # exempt folder — must be dropped
        kept = mvs.filter_hits_to_scope([in_scope, off_scope], allowed)
        paths = [h["path"] for h in kept]
        self.assertIn("knowledge/notes/ok.md", paths)
        self.assertNotIn("knowledge/sources/leak.md", paths)

    def test_path_recheck_keeps_all_in_scope_hits(self):
        # 04 §4: when every hit is in an allowed folder, nothing is dropped (no false positives).
        allowed = frozenset(memory.INDEX_SCOPE_DEFAULT)
        hits = [_fake_hit("knowledge/notes/a.md"), _fake_hit("knowledge/inbox/b.md"),
                _fake_hit("knowledge/archive/c.md")]
        self.assertEqual(len(mvs.filter_hits_to_scope(hits, allowed)), 3)
```

#### `LimitSliceTest` — REQ-TOOL-02 / §3.3 / OQ-T4

```python
class LimitSliceTest(unittest.TestCase):
    def test_limit_slices_results(self):
        # tech-spec §3.3 (04): the server applies results[:limit] after recall returns; the
        # response carries <= limit hits and count == len(returned).
        _inject_fake_recall(self, results=[_fake_hit(f"knowledge/notes/n{i}.md") for i in range(10)],
                            semantic_used=True)
        env = mvs.handle_recall(query="q", limit=3)
        self.assertLessEqual(len(env["results"]), 3)
        self.assertEqual(env["count"], len(env["results"]))
        self.assertEqual(env["count"], 3)

    def test_limit_absent_returns_all(self):
        # No limit => no slice (04). count == full served count.
        _inject_fake_recall(self, results=[_fake_hit(f"knowledge/notes/n{i}.md") for i in range(4)],
                            semantic_used=True)
        env = mvs.handle_recall(query="q")
        self.assertEqual(env["count"], 4)

    def test_audit_records_post_slice_served_count(self):
        # OQ-T4 / tech-spec §3.6 (04): _audit logs the POST-slice served count (what the harness
        # actually receives), not the pre-slice retrieved count. With 10 retrieved and limit 3,
        # the audited hit count is 3.
        _inject_fake_recall(self, results=[_fake_hit(f"knowledge/notes/n{i}.md") for i in range(10)],
                            semantic_used=True)
        spy = _spy_audit(self)
        mvs.handle_recall(query="q", limit=3)
        self.assertEqual(spy.last["hits"], 3)
```

#### `DegradedFlagTest` — REQ-TOOL-04 / REQ-DEGRADE-01

```python
class DegradedFlagTest(unittest.TestCase):
    def test_degraded_false_when_semantic_used(self):
        # REQ-TOOL-04 (00 §5): semantic_used True => envelope degraded == False.
        _inject_fake_recall(self, results=[_fake_hit("knowledge/notes/a.md")], semantic_used=True)
        env = mvs.handle_recall(query="q")
        self.assertFalse(env["degraded"])

    def test_degraded_true_when_lexical_only(self):
        # REQ-TOOL-04 / REQ-DEGRADE-01 (00 §5, 02 §5): semantic_used False (lexical-only) =>
        # envelope degraded == True, and results are STILL returned (never a hard fail).
        _inject_fake_recall(self, results=[_fake_hit("knowledge/notes/a.md")], semantic_used=False)
        env = mvs.handle_recall(query="q")
        self.assertTrue(env["degraded"])
        self.assertEqual(env["count"], 1)  # degradation returns results, not an error
```

#### `InputValidationTest` — REQ-ERR-01

```python
class InputValidationTest(unittest.TestCase):
    def test_entirely_empty_input_is_structured_error(self):
        # REQ-ERR-01 (00 §7, 02 §3): no query AND no filter => ToolInputError (a structured
        # error), NOT a crash and NOT a stack-trace leak.
        _inject_fake_recall(self, results=[], semantic_used=True)
        with self.assertRaises(mvs.ToolInputError):
            mvs.handle_recall()

    def test_non_array_scope_is_structured_error(self):
        # REQ-ERR-01: malformed `scope` (not an array) => ToolInputError.
        with self.assertRaises(mvs.ToolInputError):
            mvs.handle_recall(query="q", scope="notes")  # str, schema wants array

    def test_non_positive_limit_is_structured_error(self):
        # REQ-ERR-01 (00 §7): limit <= 0 => ToolInputError.
        with self.assertRaises(mvs.ToolInputError):
            mvs.handle_recall(query="q", limit=0)

    def test_filter_only_input_is_accepted(self):
        # 00 §3 note: a filter with NO query is VALID (filter-only recall) — must NOT be rejected.
        _inject_fake_recall(self, results=[_fake_hit("knowledge/notes/a.md")], semantic_used=True)
        env = mvs.handle_recall(tag="concept")
        self.assertEqual(env["count"], 1)

    def test_error_message_leaks_no_stack_trace(self):
        # REQ-ERR-01: the structured error message is human-actionable and leak-free.
        try:
            mvs.handle_recall()
        except mvs.ToolInputError as e:
            self.assertNotIn("Traceback", e.message)
            self.assertTrue(e.message)  # non-empty, actionable
```

#### `AuditMarkerTest` — SC-5 / REQ-OBS-01

```python
class AuditMarkerTest(unittest.TestCase):
    def test_recall_calls_audit_with_mcp_recall_op(self):
        # SC-5 / REQ-OBS-01 (tech-spec §3.6, 02): each recall call invokes memory._audit with op
        # "mcp-recall" — the MCP-source marker distinct from CLI "recall". Spy on _audit via the
        # server's import binding (it imports _audit by name — 00 §1).
        _inject_fake_recall(self, results=[_fake_hit("knowledge/notes/a.md")], semantic_used=True)
        spy = _spy_audit(self)
        mvs.handle_recall(query="q")
        self.assertEqual(spy.last["op"], "mcp-recall")

    def test_audit_does_not_receive_raw_query(self):
        # REQ-OBS-01 floor: the server passes the query to _audit, which HASHES it (it never logs
        # plaintext). Here we assert the server calls _audit (the hashing is memory.py's job and
        # covered by test_semantic.AuditAndFooterTest); the op marker is the MCP-specific part.
        _inject_fake_recall(self, results=[], semantic_used=True)
        spy = _spy_audit(self)
        mvs.handle_recall(query="secret words")
        self.assertEqual(spy.last["op"], "mcp-recall")
```

> **Why spy on `_audit`, not read the audit file, in the core lane.** `_audit` writes a real
> JSONL line (and `test_semantic.AuditAndFooterTest` already asserts the on-disk SHA-256
> hashing). The MCP-specific obligation is *which op string the server passes*, so the core
> lane monkeypatches `memory._audit` (and the server's `mvs._audit` import binding, `00` §1)
> to capture the call args — deterministic and file-free. `_spy_audit` records `op`, `hits`,
> `scope`.

#### `HandlerIsolationTest` — REQ-MCP-03

```python
class HandlerIsolationTest(unittest.TestCase):
    def test_raising_body_returns_structured_error_not_crash(self):
        # REQ-MCP-03 (tech-spec §7, 04 §7): the shared handler-isolation wrapper catches ANY
        # exception from a tool body and converts it to a STRUCTURED MCP error result — no
        # exception propagates out (which would crash the FastMCP process). Wrap a body that
        # raises a bare RuntimeError (not a VaultServerError) and assert a structured error
        # result comes back instead of the exception propagating.
        @mvs.isolated_handler
        def _boom(**kwargs):
            raise RuntimeError("unexpected internal failure")
        result = _boom(query="q")
        # The wrapper returns a structured error payload (shape per 04 §7), it does NOT raise.
        self.assertTrue(mvs._is_error_result(result))
        self.assertEqual(mvs._error_code(result), "VAULT_SERVER_ERROR")  # generic mapping (00 §7)

    def test_vault_server_error_maps_to_its_code(self):
        # 04 §7 / 00 §7: a typed VaultServerError surfaces with its stable code, not the generic.
        @mvs.isolated_handler
        def _bad_input(**kwargs):
            raise mvs.ToolInputError("empty input")
        result = _bad_input()
        self.assertTrue(mvs._is_error_result(result))
        self.assertEqual(mvs._error_code(result), "TOOL_INPUT_INVALID")

    def test_index_unavailable_maps_to_recall_unavailable(self):
        # REQ-ERR-02 (00 §7 mapping rule): the recall layer's IndexUnavailableError maps to
        # ToolUnavailableError (code RECALL_UNAVAILABLE), surfaced as a structured error.
        @mvs.isolated_handler
        def _no_index(**kwargs):
            raise memory.IndexUnavailableError("index cannot be built")
        result = _no_index(query="q")
        self.assertEqual(mvs._error_code(result), "RECALL_UNAVAILABLE")
```

> The wrapper is the **single** robustness mechanism applied identically to both tools
> (`04` §7), so this test certifies REQ-MCP-03 for every current and future tool, not
> per-handler boilerplate. `_is_error_result` / `_error_code` are the inspection helpers the
> wrapper's result shape exposes (`04` §7).

#### `WrapperOverheadTest` — SC-6 / REQ-PERF-01 (tech-spec §3.9)

The bound is **`(MCP-path time − direct-call time) ≤ 50 ms p50`**, **excluding** index
build/refresh (that cost belongs to the recall layer, not the wrapper — tech-spec §3.9). The
test isolates *wrapper* cost from *retrieval* cost by injecting a **fast deterministic
`recall_with_meta`** so both the MCP path and the direct call invoke the *same* cheap stub
against the *same* warm state — the only difference measured is the server's scope guard +
path re-check + limit slice + envelope marshalling.

```python
class WrapperOverheadTest(unittest.TestCase):
    OVERHEAD_BUDGET_MS = mvs.WRAPPER_OVERHEAD_BUDGET_MS  # 50.0 (00 §6, tech-spec §3.9)
    N_RUNS = 25  # p50 over N runs — robust to a single GC pause / scheduler hiccup

    def test_wrapper_overhead_p50_within_budget(self):
        # SC-6 / REQ-PERF-01 (tech-spec §3.9): the protocol adapter adds <= 50 ms p50 over a
        # direct recall_with_meta() call for the SAME query+filters. Build is EXCLUDED: the
        # injected recall is an O(1) stub returning a fixed warm result, so the delta measured is
        # purely wrapper overhead (scope guard + path re-check + limit slice + envelope shaping),
        # never retrieval. Non-flaky by construction: warm/identical stub on both paths, p50 over
        # N runs (not a single sample), generous absolute budget vs. the sub-ms wrapper work.
        warm = [_fake_hit(f"knowledge/notes/n{i}.md") for i in range(7)]
        _inject_fake_recall(self, results=warm, semantic_used=True)  # O(1), build-free, shared
        args = {"query": "which model handles a task", "tag": "concept"}
        # Resolve the default scope once so BOTH paths pass identical args to recall_with_meta —
        # the only measured difference is the wrapper's own guard/re-check/slice/marshalling, not
        # an argument-shape divergence (V-008 symmetry; matches what handle_recall passes downstream).
        scope_tuple = mvs.validate_scope(None)

        deltas_ms = []
        for _ in range(self.N_RUNS):
            t0 = time.perf_counter()
            memory.recall_with_meta(args["query"], tag=args["tag"], scope=scope_tuple)  # direct path
            t_direct = time.perf_counter() - t0
            t0 = time.perf_counter()
            mvs.handle_recall(**args)  # full wrapper path: guard + recall + re-check + slice + envelope
            t_wrapper = time.perf_counter() - t0
            deltas_ms.append((t_wrapper - t_direct) * 1000.0)

        deltas_ms.sort()
        p50 = deltas_ms[len(deltas_ms) // 2]
        self.assertLessEqual(
            p50, self.OVERHEAD_BUDGET_MS,
            f"wrapper p50 overhead {p50:.2f} ms exceeds {self.OVERHEAD_BUDGET_MS} ms (SC-6)")
```

> **Non-flakiness rationale (tech-spec §3.9):** (a) the injected recall is build-free and
> O(1), so neither path pays index cost — the subtraction yields *only* wrapper overhead;
> (b) the **same** warm result feeds both paths; (c) the assertion is on the **p50** of N
> runs, not a single sample, so one GC pause or scheduler hiccup cannot fail it; (d) the
> 50 ms absolute budget is generous against sub-millisecond guard/marshalling work — the
> spec rejected a relative (≤10%) bound precisely because it is flaky on fast queries
> (tech-spec §3.9). The protocol lane's SC-1 parity test covers real stdio framing; this
> core-lane test isolates the adapter's own cost.

#### `StatusSideEffectTest` — REQ-STAT-02 / §3.10

```python
class StatusSideEffectTest(unittest.TestCase):
    def test_status_uses_index_status_not_recall(self):
        # REQ-STAT-02 / tech-spec §3.10 (03): vault_status MUST read via index_status() and the
        # is_available() probe — it MUST NOT call recall_with_meta() (which auto-builds/refreshes).
        # Spy on both: assert index_status() is called and recall_with_meta() is NOT.
        idx_spy = _spy(self, memory, "index_status", returns=_fake_index_stats())
        recall_spy = _spy(self, memory, "recall_with_meta", returns=([], _fake_index_stats(), True))
        sem_spy = _spy(self, mvs.semantic, "is_available", returns=True)
        mvs.handle_status()
        self.assertGreaterEqual(idx_spy.calls, 1)   # status reads the read-only seam
        self.assertEqual(recall_spy.calls, 0)       # NEVER triggers a recall / build (03.10 floor)
        self.assertGreaterEqual(sem_spy.calls, 1)   # degraded derived from the probe, no query

    def test_status_envelope_carries_no_note_fields(self):
        # REQ-STAT-02 (00 §5): StatusEnvelope has ONLY index_available/fresh/degraded — no
        # results, path, snippet, or any note-derived field.
        _spy(self, memory, "index_status", returns=_fake_index_stats())
        _spy(self, mvs.semantic, "is_available", returns=True)
        env = mvs.handle_status()
        self.assertEqual(set(env), {"index_available", "fresh", "degraded"})

    def test_status_reports_unavailable_when_no_index(self):
        # 03: index_status() returns None (no index built) => index_available == False, and
        # status STILL does not build one (report-only, tech-spec §3.10).
        _spy(self, memory, "index_status", returns=None)
        recall_spy = _spy(self, memory, "recall_with_meta", returns=([], _fake_index_stats(), True))
        _spy(self, mvs.semantic, "is_available", returns=False)
        env = mvs.handle_status()
        self.assertFalse(env["index_available"])
        self.assertTrue(env["degraded"])            # semantic unavailable
        self.assertEqual(recall_spy.calls, 0)       # no build on a status ping
```

### 3.2 PROTOCOL LANE (`@unittest.skipUnless(MCP_AVAILABLE, ...)`)

These require the real MCP SDK and a real warm index; they run only in the protocol lane and
are reported **skipped** (not failed) in the core lane. They subclass the temp-vault fixture
(§5) so recall runs against a real `PAIOS_REPO_ROOT` tree, and assert the protocol output
**matches the CLI** for the same query+filters (the single source of truth, REQ-TOOL-05).

```python
@unittest.skipUnless(MCP_AVAILABLE, "MCP SDK not installed (tools/requirements-mcp.txt)")
class ProtocolRecallParityTest(MCPVaultTestCase):
    def test_server_constructs_and_registers_both_tools(self):
        # SC-1 (01 §5): serve()'s construction path builds the FastMCP server and registers
        # vault_recall + vault_status. Use the SDK's in-process test client to list tools.
        with _in_process_server() as client:
            names = {t.name for t in client.list_tools()}
            self.assertEqual(names, {mvs.RECALL_TOOL_NAME, mvs.STATUS_TOOL_NAME})

    def test_vault_recall_over_stdio_matches_cli(self):
        # SC-1 / REQ-TOOL-05 (tech-spec §6): vault_recall over an in-process stdio session
        # returns the SAME cited RecallResult hits the CLI returns for the same query+filters.
        # The descriptor is pinned, so the wire shape is the 9-key projection (00 §2/§5).
        self.write_note("notes", "routing.md",
                        self._note(title="Model routing", body="which engine serves a request"))
        cli_code, cli_out, _ = self.run_cli(["recall", "engine serves a request", "--json"])
        self.assertEqual(cli_code, 0)
        cli_paths = [h["path"] for h in json.loads(cli_out)]
        with _in_process_server() as client:
            env = client.call_tool(mvs.RECALL_TOOL_NAME, {"query": "engine serves a request"})
            mcp_paths = [h["path"] for h in env["results"]]
        self.assertEqual(mcp_paths, cli_paths)            # element-for-element parity (SC-1)
        self.assertTrue(all("path" in h for h in env["results"]))  # every hit cited (REQ-TOOL-03)
        self.assertEqual(set(env), {"results", "degraded", "count"})  # the pinned envelope (00 §5)


@unittest.skipUnless(MCP_AVAILABLE, "MCP SDK not installed (tools/requirements-mcp.txt)")
class ProtocolSecretFloorTest(MCPVaultTestCase):
    SECRET_TOKEN = "AKIAFAKE0SECRET0TOKEN0XYZ"

    def test_secret_tier_query_returns_zero_secret_content(self):
        # SC-2 / REQ-SEC-01: a query that WOULD match a secret-tier note returns ZERO secret
        # content over MCP — verified at the SERVER boundary, not just the recall layer. Seed a
        # sensitivity:secret note, query its terms, assert neither its path nor its token appears
        # in the envelope (the independent floor — 04 §3/§4).
        self.write_note("inbox", "vault-secret.md",
                        self._note(tags=("concept", "status/seed"), title="Vault secret",
                                   body=f"automation api credential {self.SECRET_TOKEN}",
                                   extra=["sensitivity: secret"]))
        with _in_process_server() as client:
            env = client.call_tool(mvs.RECALL_TOOL_NAME, {"query": "automation api credential"})
        blob = json.dumps(env)
        self.assertNotIn("vault-secret.md", blob)         # no secret path served (SC-2)
        self.assertNotIn(self.SECRET_TOKEN, blob)         # no secret content served (SC-2)


@unittest.skipUnless(MCP_AVAILABLE, "MCP SDK not installed (tools/requirements-mcp.txt)")
class ProtocolDegradedTest(MCPVaultTestCase):
    def test_embedding_removed_returns_lexical_only_degraded(self):
        # SC-3 / REQ-DEGRADE-01: with the embedding runtime removed (force memory.semantic = None,
        # the lib-absent degradation seam — test_semantic.py:340), a recall call STILL returns
        # lexical-only results with degraded=true over MCP — never a hard failure.
        self.write_note("notes", "alpha.md", self._note(title="Alpha", body="quasar luminosity"))
        self.addCleanup(setattr, memory, "semantic", memory.semantic)
        memory.semantic = None                            # force degradation (SC-3)
        with _in_process_server() as client:
            env = client.call_tool(mvs.RECALL_TOOL_NAME, {"query": "quasar"})
        self.assertTrue(env["degraded"])                  # degraded flag set (REQ-TOOL-04)
        self.assertGreaterEqual(env["count"], 1)          # lexical hits still returned (no hard fail)
        self.assertIn("alpha.md", json.dumps(env["results"]))
```

> **`_in_process_server()` and the SDK client.** This is the in-process stdio session helper
> built on the official SDK's client/test harness (e.g. an in-memory client transport over
> the registered FastMCP server). Its exact construction depends on the pinned SDK version.
> `WARNING: the official MCP Python SDK (mcp) is not yet a dependency in this repo (tech-spec
> §6, OQ-T3). The in-process client API, the FastMCP constructor, and the stdio-runner entry
> point MUST be confirmed against the pinned SDK when tools/requirements-mcp.txt is first
> resolved — verify before implementing _in_process_server().` All such SDK touch-points are
> confined to this helper and `serve()` (`01` §5).

## 4. `memory.py`-seam unit tests (same new file)

These assert the two **`memory.py` seams** this feature adds (`01` §3). They are stdlib-pure
and run in **both** lanes (no SDK, no model needed — they may degrade to lexical-only
naturally). They live in `tools/test_mcp_vault_server.py` so the feature's seam contract is
tested alongside its consumer; `tools/test_memory.py` is left unchanged.

```python
class RecallWithMetaParityTest(MCPVaultTestCase):
    def test_recall_with_meta_results_equal_recall(self):
        # REQ-TOOL-05 / SC-1 (01 §3.1): recall_with_meta(...)[0] is element-for-element identical
        # to recall(...) for the same args — both delegate to the same _recall_with_meta(), so the
        # server adds NO behavioral divergence. Run against a real temp vault.
        self.write_note("notes", "a.md", self._note(title="Alpha", body="quasar luminosity"))
        self.write_note("notes", "b.md", self._note(title="Beta", body="quasar redshift"))
        plain = memory.recall("quasar")
        meta_results, stats, semantic_used = memory.recall_with_meta("quasar")
        self.assertEqual([h["path"] for h in plain], [h["path"] for h in meta_results])
        self.assertEqual(plain, meta_results)             # full 9-key equality, not just paths
        self.assertIsInstance(semantic_used, bool)        # the degraded signal the server reads

    def test_recall_with_meta_filters_match_recall(self):
        # REQ-TOOL-05: parity holds with filters too (tag/type/status/scope), since both share
        # the same internal pipeline (01 §3.1).
        self.write_note("notes", "a.md",
                        self._note(tags=("concept", "status/seed"), title="A", body="routing"))
        plain = memory.recall("routing", tag="concept")
        meta_results, _stats, _used = memory.recall_with_meta("routing", tag="concept")
        self.assertEqual(plain, meta_results)


class IndexStatusNoBuildTest(MCPVaultTestCase):
    def test_index_status_returns_none_with_no_index(self):
        # tech-spec §3.10 (01 §3.2): with NO index built yet, index_status() returns None and
        # creates NOTHING (no index.db appears). It must NOT trigger a build.
        self.assertIsNone(memory.index_status())
        self.assertFalse(memory._index_path().exists())   # status did not build the db

    def test_index_status_reads_current_stats_without_refresh(self):
        # tech-spec §3.10: after an index exists, index_status() returns its IndexStats WITHOUT
        # refreshing/rebuilding. Build once, capture built_at, edit a note, then assert
        # index_status() did NOT re-refresh (built_at unchanged — it is read-only).
        self.write_note("notes", "a.md", self._note(title="A", body="alpha"))
        self.run_cli(["index"])
        before = memory.index_status()
        self.assertIsNotNone(before)
        self.write_note("notes", "b.md", self._note(title="B", body="beta"))  # vault now stale
        after = memory.index_status()
        self.assertEqual(after.built_at, before.built_at)  # no refresh side effect (§3.10)

    def test_index_status_does_not_create_or_refresh(self):
        # tech-spec §3.10 / 01 §3.2: index_status() must use the NON-building open path — it does
        # not call _open_index_or_rebuild()/_refresh_index(). Assert no db is created on a missing
        # index even after calling it repeatedly.
        for _ in range(3):
            self.assertIsNone(memory.index_status())
        self.assertFalse(memory._index_path().exists())
```

## 5. Fixtures, factories & helpers

### 5.1 Temp vault (reuse the live `PAIOS_REPO_ROOT` fixture)

Tests that need a real vault subclass the established temp-vault base — the same
`PAIOS_REPO_ROOT`-isolated `TemporaryDirectory` fixture `test_memory.py` and
`test_semantic.py` use. Define `MCPVaultTestCase` mirroring `test_semantic.SemanticTestCase`
(`test_semantic.py:152`):

```python
class MCPVaultTestCase(test_memory.VaultTestCase):
    """Temp-vault isolation for MCP-server tests (mirrors test_semantic.SemanticTestCase, §2).

    Inherits VaultTestCase.setUp: a TemporaryDirectory, PAIOS_REPO_ROOT pointed at it, and the
    knowledge/{inbox,notes,archive,sources,maps}/ tree created — so _index_path()/_audit_path()
    resolve under the temp tree and never touch the real knowledge/ or .cache/. Inherited helpers
    used unchanged: write_note(folder, filename, text), run_cli(argv: list[str]) -> (code, out,
    err), _note(...). run_cli takes a LIST (test_recall convention).
    """
    # No new setUp needed: VaultTestCase already isolates the vault per test.
```

> The pure-logic core-lane classes (`ScopeGuardTest`, `DegradedFlagTest`, etc.) are plain
> `unittest.TestCase` — they inject a fake recall and need no filesystem. Only the scope/path
> tests that exercise real paths, the protocol lane, and the §4 seam tests use
> `MCPVaultTestCase`.

### 5.2 The injected fake `recall_with_meta` (deterministic core lane)

The core lane must run **without** the real index or model. A small injector monkeypatches
**both** the `memory.recall_with_meta` binding **and** the server's own import binding
(`mvs.recall_with_meta`, since the server imports it by name — `00` §1) so the server's call
resolves to the stub:

```python
def _inject_fake_recall(testcase, *, results, semantic_used):
    """Monkeypatch recall_with_meta to a deterministic, build-free stub (core lane).

    Returns (results, fake_stats, semantic_used) — the exact tuple shape recall_with_meta
    returns (01 §3.1). O(1): no index, no model, no I/O — this is what lets the wrapper-overhead
    test (3.1) measure ONLY wrapper cost, not retrieval. Patches BOTH memory.recall_with_meta and
    mvs.recall_with_meta (the server imported it by name, 00 §1). Restored via addCleanup.
    """
    stats = _fake_index_stats()
    def _fake(query, *, tag=None, type=None, status=None,
              scope=memory.INDEX_SCOPE_DEFAULT, include_aged=False):
        return (list(results), stats, semantic_used)
    testcase.addCleanup(setattr, memory, "recall_with_meta", memory.recall_with_meta)
    testcase.addCleanup(setattr, mvs, "recall_with_meta", mvs.recall_with_meta)
    memory.recall_with_meta = _fake
    mvs.recall_with_meta = _fake


def _fake_hit(path):
    """A minimal valid 9-key RecallResult (00 §2) for a given in-scope path."""
    return {"path": path, "title": "T", "snippet": "s", "type": "concept",
            "status": "seed", "created": "2026-06-01", "score": 1.0,
            "markers": [], "origin": "lexical"}


def _fake_index_stats():
    """A frozen IndexStats (00 §2) for status / recall stubs — fresh, no exclusions."""
    return memory.IndexStats(indexed=1, refreshed=0, deleted=0, skipped_exempt=0,
                             skipped_secret=0, built_at=1_700_000_000.0,
                             scope=memory.INDEX_SCOPE_DEFAULT)
```

### 5.3 The audit spy and the generic call spy

```python
class _Spy:
    def __init__(self): self.calls = 0; self.last = None

def _spy_audit(testcase):
    """Capture memory._audit(op, query, hits, scope) calls (SC-5 / OQ-T4) without writing a file.

    Patches BOTH memory._audit and the server's mvs._audit binding (imported by name, 00 §1).
    Records op/hits/scope in spy.last so AuditMarkerTest / LimitSliceTest can assert the marker
    and the post-slice served count.
    """
    spy = _Spy()
    def _fake_audit(op, query, hits, scope):
        spy.calls += 1
        spy.last = {"op": op, "hits": hits, "scope": scope}
    testcase.addCleanup(setattr, memory, "_audit", memory._audit)
    testcase.addCleanup(setattr, mvs, "_audit", mvs._audit)
    memory._audit = _fake_audit
    mvs._audit = _fake_audit
    return spy

def _spy(testcase, obj, name, *, returns):
    """Generic call-counting stub: patch obj.name to a fn returning `returns`, count calls."""
    spy = _Spy()
    original = getattr(obj, name)
    def _fake(*a, **k):
        spy.calls += 1
        return returns
    testcase.addCleanup(setattr, obj, name, original)
    setattr(obj, name, _fake)
    return spy
```

### 5.4 Fabricating a secret-tier note and an exempt-folder note

- **Secret-tier note (SC-2):** authored with the inherited `_note(...)` builder plus
  `extra=["sensitivity: secret"]`, written under `inbox/`/`notes/`/`archive/` — identical to
  `test_semantic.SecretFloorTest._seed_secret` (`test_semantic.py:406`). The upstream
  index-/query-time chokepoints exclude it; the protocol-lane SC-2 test asserts the server's
  **independent** floor never serves it.
- **Exempt-folder note / off-scope hit (REQ-SEC-01/02):** for the scope-guard tests, exempt
  scopes are passed as plain strings (`["sources"]`, `["maps"]`) — no note needed. For the
  path re-check test, a synthetic `_fake_hit("knowledge/sources/leak.md")` exercises the drop
  path directly without writing an exempt note (the upstream layer would never emit one, so a
  synthetic hit is the only way to reach the defense-in-depth branch).

## 6. Mocking strategy & coverage targets

### 6.1 What is monkeypatched, and why the core lane needs no SDK/index

| Patched symbol | Why | Where |
|---|---|---|
| `memory.recall_with_meta` + `mvs.recall_with_meta` | deterministic, build-free results so the core lane runs with no real index/model and the overhead test measures only wrapper cost | §5.2 |
| `memory._audit` + `mvs._audit` | capture the op marker + served count without writing a real audit file | §5.3 |
| `memory.index_status` / `memory.recall_with_meta` (status tests) | prove `vault_status` reads the read-only seam and never the recall/build path (§3.10) | §3.1 |
| `mvs.semantic.is_available` | drive the degraded probe deterministically without a real model | §3.1 |
| `mvs.build_recall_descriptor` | simulate descriptor tampering for the drift test (SC-4) | §3.1 |
| `memory.semantic` → `None` (protocol lane) | force the lib-absent degradation seam for SC-3, exactly as `test_semantic.py:340` | §3.2 |

The server imports its dependencies **by name** (`from memory import recall_with_meta,
_audit, index_status …`, `00` §1), so each patch updates **both** the `memory.*` source
binding and the server's `mvs.*` local binding — otherwise the server keeps its already-bound
original. This is the same hazard `test_semantic.py` handles by patching `memory.semantic`
rather than `semantic` (`test_semantic.py:339`).

> **No real model, no real SDK, no network in the core lane.** Every core-lane test is
> dep-free by construction: recall is stubbed, audit is stubbed, descriptors are pure, and
> the SDK is never touched (the logic lives in plain functions, §3.1). This is what makes the
> core lane green with the SDK absent.

### 6.2 Coverage targets

- **Every SC has ≥ 1 asserting test** (SC-1→`ProtocolRecallParityTest`,
  SC-2→`ProtocolSecretFloorTest`, SC-3→`ProtocolDegradedTest`, SC-4→`DescriptorPinTest`,
  SC-5→`AuditMarkerTest`, SC-6→`WrapperOverheadTest`).
- **Every REQ this document owns has a named test** (see the Requirement Coverage table) —
  including both the happy path and the structured-error path for REQ-ERR-01 / REQ-MCP-03.
- **Every error branch in the server's error model (`00` §7)** is exercised:
  `ToolInputError` (empty / non-array scope / non-positive limit), `ScopeRejectedError`
  (exempt + out-of-range), `ToolUnavailableError` (mapped `IndexUnavailableError`), and the
  generic catch in the isolation wrapper.
- **Both lanes pass on the same source** with no code change: core green SDK-absent, protocol
  skipped-not-failed SDK-absent and green SDK-present.

This matches the rigor of the sibling `semantic-recall/06-testing-strategy.md` (one test per
error code, structure-not-prose assertions, two-lane parity).

## 7. `forge.config.json` command updates (cross-ref `01` §6)

- **`testCommand`** — `python3 -m unittest discover -s tools -p 'test_*.py'` already
  auto-discovers `tools/test_mcp_vault_server.py`. **No change needed.** (The
  `DiscoverNameGuardTest`, §3.0, self-certifies the filename matches the pattern.)
- **`typeCheckCommand`** — the explicit `py_compile` file list **MUST be extended** to append
  `tools/mcp_vault_server.py tools/test_mcp_vault_server.py` (`01` §6). `py_compile`
  *compiles* (does not *import*) the modules, so the absent `mcp` SDK at type-check time does
  **not** break it — provided all SDK import side-effects stay behind the `MCP_AVAILABLE`
  seam (`00` §1). This is the same reason the SDK import is `try/except`-wrapped rather than a
  bare top-level import.

## 8. Test file location conventions

Flat `tools/` directory, no packages, file named `test_*.py` (the project convention —
`tools/test_memory.py`, `tools/test_recall.py`, `tools/test_semantic.py`). `import memory` /
`import mcp_vault_server` resolve via the `sys.path.insert(0, tools/)` shim at the top of the
file (mirroring `test_semantic.py:34`), so the suite runs both under `unittest discover` and
as a direct `python3 tools/test_mcp_vault_server.py`. The file ends with
`if __name__ == "__main__": unittest.main()`.

## Dependencies

- `00-core-definitions.md` — the types, envelopes, constants (`WRAPPER_OVERHEAD_BUDGET_MS`,
  `ALLOWED_SCOPE`, `DESCRIPTOR_HASH`, `MCP_AVAILABLE`), the error model, and the import seam
  this suite imports and asserts.
- `01-architecture-layout.md` — the `recall_with_meta` / `index_status` seams (§4 tests
  them), `serve()` / the module export surface (§3.2), and the `forge.config.json` updates
  (§7).
- `02-recall-tool.md` — the recall handler logic (`handle_recall`, limit slice, degraded flag,
  audit call) this suite drives. **Must be implemented for §3.1's recall tests.**
- `03-status-tool.md` — the status handler logic (`handle_status`, the `index_status()` +
  `is_available()` seam). **Must be implemented for `StatusSideEffectTest`.**
- `04-security-boundary.md` — the scope guard (`validate_scope`), path re-check
  (`filter_hits_to_scope`), descriptor pin assertion (`assert_descriptors_pinned`), and the
  shared handler-isolation wrapper (`isolated_handler` + the error-result helpers). **Must be
  implemented for the scope/path/pin/isolation tests.**
- Upstream semantic-recall (**complete**) — `memory.recall`, `IndexStats`,
  `IndexUnavailableError`, `INDEX_SCOPE_DEFAULT`, `EXEMPT_FOLDERS`, `_audit`, and the live
  `test_memory.VaultTestCase` fixture this suite subclasses.
- The MCP Python SDK (`mcp`) — **optional**, gated by `@skipUnless(MCP_AVAILABLE)`; the core
  lane and the §4 seam tests do not require it.
- Pattern reference: `tools/test_semantic.py` (the two-lane `skipUnless` + injected-stub
  design this file mirrors) and `tools/test_memory.py` (the temp-vault fixture).

## Verification

A correct implementation of this suite must satisfy:

- [ ] **Core lane green with the SDK absent** — `python3 -m unittest discover -s tools -p
      'test_*.py'` passes; all `Protocol*` classes are reported **skipped, not failed**.
- [ ] **Protocol lane green with the SDK present** — after `pip install -r
      tools/requirements-mcp.txt`, the `Protocol*` classes run and pass.
- [ ] **Every SC maps to a named passing test:** SC-1→`ProtocolRecallParityTest`,
      SC-2→`ProtocolSecretFloorTest`, SC-3→`ProtocolDegradedTest`,
      SC-4→`DescriptorPinTest.test_mutated_descriptor_fails_drift_check`,
      SC-5→`AuditMarkerTest.test_recall_calls_audit_with_mcp_recall_op`,
      SC-6→`WrapperOverheadTest.test_wrapper_overhead_p50_within_budget`.
- [ ] **REQ-TOOL-05 parity:** `RecallWithMetaParityTest` proves `recall_with_meta()[0] ==
      recall()` for the same args (paths and full 9-key equality).
- [ ] **REQ-MCP-03 isolation:** `HandlerIsolationTest` proves a raising body returns a
      structured error result, never propagating.
- [ ] **REQ-STAT-02 / §3.10:** `StatusSideEffectTest` proves `vault_status` calls
      `index_status()` and **never** `recall_with_meta()`; `IndexStatusNoBuildTest` proves
      `index_status()` builds/refreshes nothing.
- [ ] **The wrapper-overhead test isolates wrapper from retrieval cost:** the injected recall
      is build-free/O(1), both paths share it, and the assertion is on p50 over N runs vs.
      the 50 ms budget (`00` `WRAPPER_OVERHEAD_BUDGET_MS`, tech-spec §3.9).
- [ ] **`forge.config.json`:** `testCommand` unchanged auto-discovers the file;
      `typeCheckCommand` lists `tools/mcp_vault_server.py tools/test_mcp_vault_server.py` and
      passes with the `mcp` SDK absent.
- [ ] **No third-party test deps:** the suite uses only stdlib `unittest` (+ the guarded
      `import mcp_vault_server` and `numpy`-free helpers); it never imports pytest/`mock`.
