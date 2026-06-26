# Traceability Matrix — mcp-vault-server

> Feature: `mcp-vault-server` · Epic member of **paios-daily-driver** · Based on PRD v1,
> tech-spec v1 · Forge implementation spec suite.
>
> Maps every PRD requirement (REQ-XXX-NN) and success criterion (SC-N) to the implementation
> spec document(s) and section(s) that implement it. **Primary** marks the owning document;
> other listed docs reference or test it. All 22 functional/non-functional requirements and
> all 6 success criteria are covered.

## Functional & Non-Functional Requirements

| REQ ID | Requirement | Primary doc · §  | Also in |
|--------|-------------|------------------|---------|
| REQ-MCP-01  | Local MCP server exposing recall | `01-architecture-layout.md` §5 (`serve()`) | — |
| REQ-MCP-02  | Local stdio transport, no network listener | `01-architecture-layout.md` §5 | `04-security-boundary.md` §6 |
| REQ-MCP-03  | A tool-call error never crashes the process | `04-security-boundary.md` §7 (`isolated_handler`) | `00` §7, `02` §9, `03` §5, `05` §3.1 |
| REQ-TOOL-01 | Exactly one recall tool wrapping `recall` | `02-recall-tool.md` §2–3 | `00` §3, `01` §3.1 |
| REQ-TOOL-02 | Recall inputs: query + filters + scope + limit | `02-recall-tool.md` §2, §4 | `00` §3/§6, `05` §3.1 |
| REQ-TOOL-03 | Output is the cited 9-key `RecallResult` shape | `02-recall-tool.md` §3, §7 | `00` §2/§5, `05` §3.2 |
| REQ-TOOL-04 | Degraded-mode flag in the response envelope | `02-recall-tool.md` §5 | `00` §5, `01` §3.1, `05` §3.1 |
| REQ-TOOL-05 | No behavioral divergence — wraps recall | `02-recall-tool.md` §3/§7 | `00` §2, `01` §3.1, `04`, `05` §4 |
| REQ-STAT-01 | Read-only status tool: freshness + degraded | `03-status-tool.md` §2–3 | `00` §4, `01` §3.2 |
| REQ-STAT-02 | Status returns operational metadata only | `03-status-tool.md` §1/§3/§6 | `00` §5, `01` §3.2, `05` §3.1 |
| REQ-DEGRADE-01 | Degrade to lexical-only, never hard-fail | `02-recall-tool.md` §5 | `00` §7, `01` §3.1, `04`, `05` §3.1 |
| REQ-DEGRADE-02 | Auto-build/refresh before serving | `02-recall-tool.md` §5 | `01` §3.1, `03` |
| REQ-ERR-01  | Empty/malformed input → structured error | `02-recall-tool.md` §2 | `00` §7, `04`, `05` §3.1 |
| REQ-ERR-02  | Unsatisfiable recall → structured error | `02-recall-tool.md` §9 | `00` §7, `04` §7, `05` §3.1 |
| REQ-SEC-01  | Secret-tier floor re-asserted at the boundary | `04-security-boundary.md` §3–5 | `00` §7, `02` §6, `05` §3.1 |
| REQ-SEC-02  | Exempt-folder rule honored | `04-security-boundary.md` §3 | `00` §6, `05` §3.1 |
| REQ-SEC-03  | Pinned, content-hashed descriptors | `04-security-boundary.md` §2 | `00` §8, `01` §2, `05` §3.1 |
| REQ-SEC-04  | On-host only, read-only, no writes | `04-security-boundary.md` §6 | `01` §1/§3 |
| REQ-OBS-01  | MCP-sourced audit marker | `02-recall-tool.md` §8 | `05` §3.1 |
| REQ-PERF-01 | Negligible wrapper overhead | `05-testing-strategy.md` §3.1 (overhead test) | `00` §6, `02` §10 |
| REQ-MAINT-01 | MCP dep confined to isolated module | `01-architecture-layout.md` §1–2 | `00` §1 |
| REQ-MAINT-02 | No fork/duplicate of recall logic | `01-architecture-layout.md` §3 | `00` §2, `02` §3 |

## Success Criteria

| SC | Criterion | Primary doc · § | Also in |
|----|-----------|-----------------|---------|
| SC-1 | Harness recall over stdio == CLI hits | `05-testing-strategy.md` §3.2 (`ProtocolRecallParityTest`) | `01` §5, `02`, `04` |
| SC-2 | Secret-tier query returns zero secret content | `05-testing-strategy.md` §3.2 (`ProtocolSecretFloorTest`) | `04` §4–5 |
| SC-3 | Embedding removed → lexical-only, degraded flag | `05-testing-strategy.md` §3.2 (`ProtocolDegradedTest`) | `02` §5 |
| SC-4 | Descriptor tamper → loud failure | `04-security-boundary.md` §2 | `00` §8, `01` §2, `05` §3.1 (`DescriptorPinTest`) |
| SC-5 | Recall calls appear in audit with MCP marker | `05-testing-strategy.md` §3.1 (`AuditMarkerTest`) | `02` §8 |
| SC-6 | Wrapper overhead within the ≤50 ms bound | `05-testing-strategy.md` §3.1 (`WrapperOverheadTest`) | `00` §6, `02` §10, tech-spec §3.9 |

## Notes & open questions carried into implementation

- **OQ-T3 (MCP SDK API surface):** the `FastMCP` import path, constructor, and stdio-runner
  call are unconfirmed until `tools/requirements-mcp.txt` is resolved. All SDK touch-points are
  isolated to `00` §1 (import seam) and `01` §5 (`serve()`). Flagged in `00`, `01`, `04` §7, `05`.
- **OQ-T2 (status freshness shape):** `fresh` is modeled as a boolean derived from
  `IndexStats.built_at` (`03` §3.2); the REQ-STAT-02 floor holds for either the boolean or a
  timestamp representation.
- **OQ-T4 (audit count semantics):** the audit records the **post-slice served** count
  (`02` §8, tech-spec §3.6).
- **`IndexError_` export (resolved):** confirmed exported at `memory.py:214`, the base class
  of `IndexUnavailableError` (`memory.py:221`); `04` §7 imports both directly. Catching the
  base `IndexError_` alone already covers `IndexUnavailableError`.
