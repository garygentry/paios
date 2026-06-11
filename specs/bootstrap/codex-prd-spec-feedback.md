# Codex Feedback on Bootstrap PRD and Technical Specification

Date: 2026-06-11  
Reviewed artifacts:
- `specs/bootstrap/PRD.md`
- `specs/bootstrap/tech-spec.md`

Purpose: identify foundation issues, gaps, and improvement opportunities before these drafts are elaborated into detailed implementation specifications. The feedback assumes bootstrap is intentionally high-level and mostly document/scaffold work; it focuses on gaps that could cause ambiguity or rework in later implementation phases.

## Executive Assessment

The PRD and technical specification are unusually strong for a bootstrap stage. They define the problem, actors, constraints, five-pillar architecture, repository substrate, memory-first strategy, agent-legibility bar, and one minimal runnable proof. The documents also avoid a common failure mode for "personal AI OS" projects: prematurely building a full agent framework before defining the operating model.

The main risk is not lack of detail inside bootstrap. The risk is that the documents do not yet fully define the contract for the next layer of detailed implementation specs. Before moving into pillar implementation, the project should make several foundation decisions more explicit: trust boundaries, future spec shape, memory quality criteria, model-routing policy, orchestration ownership, and roadmap gates.

## High-Priority Foundation Gaps

### 1. Add a Standard Contract for Future Implementation Specs

Affected areas: PRD, roadmap, future implementation specs

The drafts say later work will be framed as future forge features, but they do not yet define the minimum shape of those future feature specs. This is the largest foundation gap because the bootstrap docs will become the source material for multiple downstream specs.

Recommended addition: define a standard "future implementation spec" template that every later pillar feature must satisfy:
- Goal, non-goals, and success criteria.
- Public interfaces, commands, files, APIs, and schemas.
- State model and persistence model.
- Data flow and context flow.
- Trust boundaries and approval boundaries.
- Error/failure modes.
- Test and evaluation plan.
- Migration/backout plan where relevant.
- Traceability to PRD requirement IDs and architecture pillar decisions.

Why this matters: without this contract, later specs may vary in rigor. One pillar may specify interfaces and tests clearly while another only describes intent.

### 2. Make the "AI OS" Operating Model More Explicit

Affected areas: PRD, architecture overview, orchestration tech spec

The five-pillar model is useful, but later implementation needs a clearer operating model. The drafts should more explicitly distinguish:
- Control plane: planning, orchestration, approvals, routing, policy, and audit.
- Data plane: files, notes, tools, external APIs, retrieved context, and generated artifacts.
- Memory plane: working context, durable memory, archival knowledge, indexes, and provenance.
- Interface plane: CLI, Obsidian, agent harness, desktop, phone, and future remote access.

The current documents define pillars, but not yet how authority flows through the system. Future implementers need to know where context is assembled, where actions are approved, where state changes are logged, which component owns policy, and what makes something "OS behavior" rather than just a helper script.

Recommended addition: add a short architecture section or diagram that names the control/data/memory/interface planes and maps the five pillars onto them.

### 3. Strengthen Security and Trust Boundaries Before MCP/Tool Expansion

Affected areas: PRD security posture, tech spec integration, future MCP/tool specs

The current security posture is mostly a data-sensitivity statement: `open`, `sensitive`, and `secret`, with enforcement deferred. That is acceptable for bootstrap, but the next-stage specs should include a minimal threat model before MCP servers, remote access, model routing, or automated actions expand.

MCP's own specification states that MCP enables integration with external data and tools, and that tools can represent arbitrary code execution paths requiring explicit user consent and control. MCP security guidance also calls out concrete risks including confused deputy problems, token passthrough, SSRF, session hijacking, and local MCP server compromise.

Recommended addition: add a "minimum threat model" requirement for future implementation specs that covers:
- Prompt injection and indirect prompt injection from retrieved notes, web pages, emails, documents, and tool outputs.
- Tool poisoning and malicious or changed tool descriptors.
- Confused deputy and authorization-code/token misuse in remote integrations.
- Secret handling, credential storage, and redaction.
- Local MCP server trust, command execution, and filesystem scope.
- Approval boundaries for file writes, shell execution, network calls, and external data sharing.
- Audit logging for tool calls and state mutations.

This does not require implementing enforcement in bootstrap. It does require making security a first-class acceptance dimension for every future executable pillar.

Sources:
- MCP specification: https://modelcontextprotocol.io/specification/2025-06-18
- MCP security best practices: https://modelcontextprotocol.io/docs/tutorials/security/security_best_practices
- NIST AI RMF Generative AI Profile: https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf

### 4. Define Memory Quality and Evaluation Criteria

Affected areas: PRD memory requirements, memory pillar tech spec, roadmap

The memory lifecycle is one of the strongest parts of the drafts: capture -> distill -> recall, with manual conventions first and automation later. The missing piece is quality criteria. "Recall works" is not enough once the system begins indexing, summarizing, embedding, routing, or automatically writing memory.

Recommended addition: define memory evaluation criteria before implementing automated recall:
- Recall usefulness: retrieved notes help answer the task, not just match text.
- Precision/noise: retrieval avoids flooding agents with weakly related notes.
- Provenance: generated answers can point back to source notes or reports.
- Freshness/staleness: old memory is identified, archived, or superseded.
- Conflict handling: contradictory notes are surfaced rather than silently merged.
- Retention/decay: define when personal or project memory should not persist.
- Negative memory: define what should not be remembered, especially secrets, credentials, transient chat content, and sensitive personal material.

Recommended roadmap gate: do not build semantic/vector recall until local text recall has a small evaluation set with expected results and failure examples.

### 5. Define Model-Routing Policy Dimensions

Affected areas: model-routing pillar, security posture, roadmap

The PRD correctly mandates a pragmatic hosted frontier/cloud-first posture. The tech spec identifies model routing as the "CPU" pillar, but future specs need a policy model for routing decisions, not just a list of candidate model providers.

Recommended addition: the model-routing pillar should define routing dimensions:
- Task type: coding, summarization, planning, search, personal recall, business writing, classification.
- Sensitivity tier: `open`, `sensitive`, `secret`.
- Tool access required: no tools, read-only tools, write tools, shell, network, external APIs.
- Context size and retrieval needs.
- Cost and latency budget.
- Reliability/eval history.
- Fallback behavior when a model or provider fails.
- Human approval requirements before sending sensitive context to hosted models.

This can remain high-level during bootstrap, but the eventual implementation spec should include a deterministic routing table or routing policy that agents can inspect.

### 6. Clarify Orchestration Ownership Around `~/.claude`

Affected areas: integration boundary, orchestration pillar, agent conventions

The "integrate with, not absorb" boundary is pragmatic. The gap is operational ownership: when behavior differs between repo conventions, `AGENTS.md`, `CLAUDE.md`, global Claude Code configuration, skills, plugins, and future MCP servers, which source wins?

Recommended addition: define a precedence model:
- Repo-local conventions govern this repository's substrate and artifacts.
- `~/.claude` provides reusable agent capabilities and global defaults.
- Future source-of-truth migration must specify sync direction and conflict handling.
- Agent tools may assist the repo but must not silently rewrite repo conventions or memory schemas.

Also define approval boundaries for orchestration:
- Which agents can write to `knowledge/`.
- Which agents can modify `architecture/`, `roadmap/`, and `meta/`.
- Which actions require human approval even for a personal single-user system.

### 7. Add Roadmap Gates Between Pillars

Affected areas: roadmap, future forge features

The roadmap requirement is good: each future pillar becomes its own forge feature. The next improvement is to add entry and exit gates so the roadmap cannot become a list of aspirations.

Recommended addition: every future roadmap phase should include:
- Entry prerequisites.
- Deliverable artifact or runnable capability.
- Acceptance test.
- Security/trust review.
- Documentation update required.
- "Next phase unblocked when..." statement.

Example: automated local recall should not be considered done only because SQLite FTS exists. It should be done when a documented command can index the vault, return cited results for a test set, avoid exempt folders, and pass a small recall-quality evaluation.

## Medium-Priority Improvements

### 8. Avoid Letting Bootstrap Glue Become the Final Memory Engine Contract

Affected areas: tech spec, memory pillar

The Python CLI is a good conventions proof. Its parser, slug logic, and flat frontmatter handling should be explicitly labeled as bootstrap glue rather than the permanent memory-engine contract.

Recommended addition: state that future memory implementations may replace the CLI internals, parser, or index backend as long as they preserve the documented vault conventions or migrate them deliberately.

### 9. Add Observability and Audit as a Cross-Cutting Pillar Concern

Affected areas: PRD NFRs, orchestration, model routing, MCP/tool specs

The specs mention provenance, but future executable capabilities will also need operational observability:
- What model was called?
- What context was sent?
- What tools were exposed?
- What tool calls ran?
- What files changed?
- What memory was read or written?
- Which approvals were requested or bypassed?

NIST's GenAI profile emphasizes security evaluation, provenance, monitoring, and red-teaming for generative systems. For a personal system, this can be lightweight Markdown/JSONL logs rather than enterprise telemetry, but it should be planned before automated agents mutate important state.

Source:
- NIST AI RMF Generative AI Profile: https://nvlpubs.nist.gov/nistpubs/ai/NIST.AI.600-1.pdf

### 10. Specify How External Research Ages

Affected areas: provenance, architecture, roadmap

The PRD correctly notes that named tools/models in the three research reports are volatile. The next step is to define how the system refreshes external assumptions.

Recommended addition:
- Mark each architecture decision with "stable principle" vs "volatile implementation detail."
- Add a periodic review cadence for model/provider/MCP/tool assumptions.
- Require future specs to cite current official docs for provider-specific APIs, not only the original research reports.

This matters because agent tooling and MCP are changing quickly. A decision that is correct in June 2026 may be stale by the time later pillars are implemented.

### 11. Define Human UX Expectations Beyond File Layout

Affected areas: deployment/interface pillar, Obsidian/vault conventions

The repo is intentionally Markdown/Obsidian-first, but future specs should define the day-to-day operator experience:
- How Gary starts a session.
- How he captures a thought.
- How he asks for recall.
- How he reviews proposed memory writes.
- How he distinguishes working notes from durable knowledge.
- How Windows/phone access should feel once those phases arrive.

This does not need a UI design now. It does need workflow-level acceptance criteria so later implementation does not optimize only for agent readability.

## Lower-Priority Editorial Improvements

### 12. Normalize Terminology

Affected areas: PRD, tech spec, future docs

Terms like `AI OS`, `PAI-OS`, `substrate`, `vault`, `knowledge`, `memory`, `glue`, `kernel`, and `forge feature` are mostly understandable, but future contributors will need a short glossary.

Recommended addition: add a `meta/glossary.md` or glossary section in the architecture overview. Keep it short and operational.

### 13. Mark Requirement Traceability More Systematically

Affected areas: tech spec, future implementation specs

The tech spec already references requirement IDs. Future specs should preserve this habit with a compact traceability table:
- Requirement ID.
- Implementing artifact.
- Acceptance check.

This would make later verification cheaper and reduce drift between PRD intent and implementation detail.

## Recommended Changes Before Detailed Elaboration

Before using these drafts as the basis for detailed implementation specs, make these changes or explicitly decide to defer them:

- Add a future implementation spec template and require every later pillar spec to use it.
- Add a control-plane/data-plane/memory-plane/interface-plane operating-model summary.
- Add a minimum threat-model requirement for all future executable/tooling specs.
- Add memory quality/evaluation criteria before automated recall work.
- Add routing-policy dimensions for the model-routing pillar.
- Add orchestration/source-of-truth precedence between repo conventions and `~/.claude`.
- Add roadmap phase gates with entry criteria, exit criteria, and acceptance tests.
- Label `tools/memory.py` as bootstrap glue, not the permanent memory engine contract.
- Add lightweight audit/observability expectations for future agent actions.
- Add a glossary and compact traceability table pattern for later specs.

## Overall Recommendation

Proceed with bootstrap, but add the above foundation constraints before expanding into detailed implementation specs. The current PRD and tech spec are solid as a stage-0 definition/scaffold. They need a stronger bridge into stage-1+ implementation: spec contract, security model, evaluation criteria, routing policy, and phase gates.

