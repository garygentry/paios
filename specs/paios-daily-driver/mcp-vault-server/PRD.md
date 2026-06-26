# mcp-vault-server — Product Requirements Document

- **Epic:** paios-daily-driver
- **Depends on:** semantic-recall (consumes the `recall` function + `RecallResult` contract)
- **Status:** requirements (forge-1-prd)
- **Version:** 1

## 1. Problem Statement

The vault's recall capability (semantic + lexical hybrid, cited results) exists today only
as a CLI (`tools/memory.py recall`). AI harnesses — Claude Code and others — cannot call it
directly; an operator must shell out and paste results back. This feature exposes recall as a
**local, harness-callable MCP tool** (roadmap Phase 3 / memory-pillar build-plan item 4) so a
harness can retrieve cited memory inline during a task.

The server is **recall-only in v1** (no write/capture), runs **on-host**, and must uphold the
substrate's security floor: it **never serves secret-tier data** over the protocol, honors the
**exempt-folder** rule, and its **tool descriptors are pinned and review-gated** so a poisoned
or silently-changed descriptor cannot alter behavior after trust is granted
(`meta/security-posture.md` §3 items 2 and 5).

## 2. User Stories

- **As an operator using Claude Code**, I want the harness to recall cited notes from my vault
  mid-task, so I don't have to leave the session and paste CLI output.
- **As an operator**, I want the MCP server to return the *same* cited hits the CLI returns, so
  there is one recall behavior to trust and evaluate.
- **As a security-conscious operator**, I want a guarantee that no secret-tier note can ever
  leave the vault over MCP, and that the tool's advertised contract cannot silently change.
- **As a harness author**, I want a small read-only status signal (is the index fresh? is recall
  degraded to lexical-only?) so I can reason about result quality.
- **As a downstream paios component** (model-routing / deployment-interface) that calls the recall
  tool **programmatically** in an automated pipeline, I need a **stable pinned descriptor**, a
  **machine-readable degraded-mode flag**, and **structured errors**, so I can route or surface
  memory results without human-in-the-loop parsing. (These consumers are why `recall-tool` is an
  epic-exposed endpoint — see epic-manifest.json `model-routing.consumes` /
  `deployment-interface.consumes`.)

## 3. Functional Requirements

### 3.1 MCP Server & Transport

- **REQ-MCP-01 (P0):** The system MUST provide a **local MCP server** that exposes vault recall
  as a callable tool to MCP-speaking harnesses (Claude Code and others).
- **REQ-MCP-02 (P0) (transport):** The server MUST communicate over **local stdio** (run as a
  subprocess by the harness) in v1. It MUST NOT open a network listener (no HTTP/SSE/socket
  surface). [Constraint-driven — see §5.]
- **REQ-MCP-03 (P0) (process robustness):** A single tool call that errors MUST NOT crash the
  server process; the server MUST remain available for subsequent calls.

### 3.2 Recall Tool (charter `recall-tool` contract)

- **REQ-TOOL-01 (P0):** The server MUST expose exactly **one recall tool** that wraps the
  semantic-recall `recall` function and serves its results over the protocol.
- **REQ-TOOL-02 (P0) (inputs):** The recall tool MUST accept a **query string** plus optional
  **structured filters** (`tag`, `type`, `status`), an optional **scope** restricting to vault
  folders (mirroring `INDEX_SCOPE_DEFAULT`: `inbox`/`notes`/`archive`), and an optional
  **result limit**. Filter/scope/limit semantics MUST match the CLI's.
- **REQ-TOOL-03 (P0) (output parity):** The tool MUST return the established **cited `RecallResult`
  shape** — the same 9-key projection the CLI emits (`path`, `title`, `snippet`, `type`,
  `status`, `created`, `score`, `markers`, `origin`) — as a structured list. Every hit MUST be
  **cited** (point back to its source note).
- **REQ-TOOL-04 (P1) (degraded-mode metadata):** The tool's response MUST carry a small envelope
  flag indicating whether **semantic recall was used or the system degraded to lexical-only**,
  so a harness can judge result quality. [See §3.4.]
- **REQ-TOOL-05 (P0) (no behavioral divergence):** The tool MUST produce results equivalent to the
  CLI for the same query+filters — it wraps recall, it does not re-implement ranking, fusion,
  citation, or filtering.

### 3.3 Status Tool

- **REQ-STAT-01 (P1):** The server MUST expose one **read-only status tool** that reports
  operational signals only: **index freshness/availability** and the current **degraded-mode**
  state (semantic available vs. lexical-only).
- **REQ-STAT-02 (P1):** The status tool MUST NOT return vault contents, note bodies, paths, or
  any recalled material — operational metadata only.

### 3.4 Graceful Degradation

- **REQ-DEGRADE-01 (P0):** When the embedding runtime or vector index is **unavailable**, the server
  MUST **degrade to lexical-only recall** (mirroring the recall layer's degradation) and still
  return results — it MUST NOT hard-fail the call. The degraded-mode flag (REQ-TOOL-04) MUST be
  set in that case.
- **REQ-DEGRADE-02 (P1) (auto-build):** If the index has **not been built**, the server MUST
  **build/refresh it before serving** (mirroring the CLI's auto-refresh), rather than returning
  an error, when a build is possible.

### 3.5 Error Handling

- **REQ-ERR-01 (P0):** An **empty or malformed** tool input MUST yield a **structured MCP error**
  (not a crash, not a stack trace leak).
- **REQ-ERR-02 (P1):** Conditions the recall layer cannot satisfy (e.g. an index that cannot be
  built) MUST surface as **structured MCP errors** with an actionable message.

## 4. Non-Functional Requirements

### 4.1 Security

- **REQ-SEC-01 (P0) (secret-tier floor, defense-in-depth):** The server MUST **never serve
  secret-tier material** over MCP. It MUST **independently re-assert** the secret/exempt-folder
  floor at its own boundary — it MUST NOT rely solely on the recall layer's filtering, even
  where redundant. (`meta/security-posture.md` §3 item 4 + §2 negative-memory floor.)
- **REQ-SEC-02 (P0) (exempt folders):** The server MUST honor the same **exempt-folder** rule as
  the index (`knowledge/sources/`, `knowledge/maps/` are exempt) — consistent with how recall
  scopes the vault.
- **REQ-SEC-03 (P0) (pinned descriptors — tool-poisoning mitigation):** The tool **descriptors**
  (name, description, input schema) MUST be **checked into version control and content-hashed**.
  A **startup/test assertion MUST fail loudly** if the descriptor the server would advertise
  **drifts from the pinned hash** — there is no silent descriptor change after trust is granted.
  (`meta/security-posture.md` §3 item 2.)
- **REQ-SEC-04 (P0) (local trust boundary):** The server MUST run **on-host only**, read only the
  paths recall already reads, and perform **no writes** to the vault. (`meta/security-posture.md`
  §3 item 5.)

### 4.2 Observability

- **REQ-OBS-01 (P1):** Each recall tool call MUST be recorded in the **existing local audit log**
  (reusing the recall layer's audit: hashed query + timestamp + result count) with a marker
  identifying the call as **MCP-sourced**. The audit MUST NOT log raw query text or recalled
  content beyond what the existing audit already records.

### 4.3 Performance

- **REQ-PERF-01 (P1):** An MCP recall call MUST add **negligible overhead** over the underlying
  recall — the operator-perceived latency MUST track the CLI's interactive recall target
  (the absolute budget is inherited from semantic-recall REQ-PERF-01). No separate absolute
  latency budget is defined here; the wrapper-overhead bound that makes "negligible" verifiable
  is defined in the tech-spec and asserted by SC-6.

### 4.4 Maintainability

- **REQ-MAINT-01 (P0) (dependency isolation):** The MCP protocol dependency MUST be confined to a
  **new, isolated server module** — `tools/memory.py` MUST remain Python-stdlib-only (the same
  isolation pattern `tools/semantic.py` uses for its embedding dependency). The server module
  imports and wraps `memory.recall`. [Constraint-driven — see §5.]
- **REQ-MAINT-02 (P1):** The recall behavior, ranking, citation, and security floor are owned by the
  semantic-recall layer; this feature MUST NOT fork or duplicate that logic.

## 5. Constraints

- **C-1 (MCP protocol):** The server MUST speak the Model Context Protocol so Claude Code and
  other MCP harnesses can call it. Implementation MUST use the **official MCP Python SDK**,
  confined to the isolated server module (REQ-MAINT-01). *(Organizational/infra constraint: the
  harness ecosystem is MCP-based.)*
- **C-2 (stdlib purity of memory.py):** `tools/memory.py` is and remains stdlib-only; the MCP
  SDK and any protocol code live outside it. *(Existing-infrastructure constraint.)*
- **C-3 (consumes semantic-recall):** The server depends on the completed semantic-recall
  `recall` function and `RecallResult` shape; it does not define its own recall contract.
- **C-4 (security posture):** The feature is bound by `meta/security-posture.md` §3 (items 2,
  4, 5) and the convention/security floors in `AGENTS.md` / `knowledge/CONVENTIONS.md`.

## 6. Out of Scope (v1)

- **Write/capture tools** — no tool that mutates the vault (capture, edit, delete). Recall-only.
- **Remote / network exposure** — no remote access, no HTTP/SSE listener, no auth/OAuth, no
  multi-user. Local single-operator only.
- **Serving secret-tier data** — never, under any tool or parameter (a permanent floor, not a
  v1 deferral).
- **Non-recall query types** — no graph traversal, full-text browse, or arbitrary SQL; only the
  recall contract is exposed.
- **Indirect-prompt-injection sanitization of recalled content** — deferred to the roadmap
  (semantic-firewall / taint work, `meta/security-posture.md` §3 item 1 and its closing
  "Enforcement is future work" note). v1 returns recalled snippets **verbatim** as the CLI does;
  the server adds no instruction-like content of its own and does not interpret recalled content
  as instructions (it is returned as inert data over the protocol). Active sanitization/tainting
  of retrieved content is out of scope for v1.

## 7. Success Criteria

- **SC-1:** A harness (e.g. Claude Code) can invoke the recall tool over local stdio and receive
  the same cited `RecallResult` hits the CLI returns for the same query+filters.
- **SC-2:** A query that would match a secret-tier note returns **zero** secret-tier content
  over MCP, verified by the server's independent floor (not just the recall layer's).
- **SC-3:** With the embedding runtime removed, a recall call still returns lexical-only results
  with the degraded-mode flag set — never a hard failure.
- **SC-4:** Tampering with a tool descriptor (so the advertised descriptor ≠ the pinned hash)
  causes a loud startup/test failure.
- **SC-5:** Recall tool calls appear in the existing audit log with an MCP-source marker.
- **SC-6:** An MCP recall call's measured wrapper overhead over a direct `recall()` call is within
  the negligible bound defined in the tech-spec (REQ-PERF-01) — a pass/fail latency assertion the
  tech-spec quantifies.

## 8. Open Questions

- **OQ-A:** Exact name and parameter naming of the recall tool descriptor (resolved at tech-spec
  time; must be pinned once chosen).
- **OQ-B:** Whether the status tool also surfaces last-build timestamp vs. a simple
  fresh/stale + degraded boolean (tech-spec to decide; REQ-STAT-02 floor holds either way).
