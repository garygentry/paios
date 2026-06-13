# Orchestration & Harness

> The "kernel" pillar. If [[1-memory]] decides *what* memory is and [[2-storage-retrieval]]
> decides the substrate it sits on, this pillar decides *what runs over it* — the agentic
> harness that reads the vault, calls models, invokes tools, and acts on Gary's behalf. The
> governing bet is that PAI-OS does not build its own kernel: it **adopts the existing
> coding-agent harness as the kernel and MCP as the syscall layer**, and integrates with the
> `~/.claude` ecosystem rather than absorbing it. The precedence/ownership and approval rules
> referenced here are owned canonically by [[integration]]; this pillar is the *decision and
> rationale* layer over them.

## Decision

**The coding-agent harness is the kernel; MCP is the syscall layer; PAI-OS integrates with
the `~/.claude` ecosystem rather than re-implementing or absorbing it.**

- **The harness is the kernel — adopted, not built.** The orchestration plane is an existing
  coding-agent harness (Claude Code and the `~/.claude` ecosystem), not a bespoke agent
  runtime authored in this repo. It is what schedules work, assembles context from the vault,
  decides when to call a model, and dispatches tool calls. PAI-OS supplies the *substrate it
  operates on* (the vault, the conventions, the `tools/` glue) — it does not supply the
  scheduler.
- **MCP is the syscall layer.** Tools reach the outside world — the vault, the filesystem,
  future indexes, external services — through the Model Context Protocol surface. MCP is the
  stable, narrow boundary between "the agent reasoning" and "effects on the world," the same
  role syscalls play between a process and the kernel. New capabilities are added as MCP tools
  behind that boundary, not as ad-hoc reach-arounds.
- **Integrate, not absorb (C-3).** PAI-OS treats `~/.claude` as a peer ecosystem it composes
  with by reference. No `~/.claude` config is moved into the repo; existing tools (e.g.
  `graphify`) are *referenced* as future capabilities, not vendored. Data flows **into** the
  repo's conventions (the harness operates on the vault and `specs/`), not out of them; the
  global config is left where it is and continues to own its own concerns. The full seam —
  precedence, ownership, and approval boundaries — is defined canonically in [[integration]].
- **Conventions are authoritative over the harness.** Agent tools may *assist* with vault
  operations but must not silently rewrite the repo's conventions: the written contract in
  [[CONVENTIONS]] and the repo's `AGENTS.md` take precedence, and convention-changing edits are
  surfaced for approval rather than applied autonomously. Per-area write/approval boundaries
  are referenced from [[integration]] (REQ-INT-03), not redefined here.
- **Authority flows through the operating-model planes.** The harness is the *orchestration
  plane* of the operating model in [[overview]] (§ Operating Model): it gathers context from
  the memory + retrieval planes, routes the call through the routing plane, and acts through
  the deployment/MCP plane — with human-in-the-loop approval gating sensitive actions.

## Why

Orchestration is where most "build your own AI OS" efforts over-invest: a bespoke agent
runtime is the most expensive thing to build, the fastest thing to go stale (C-7), and the
least differentiated — the leverage is in the *substrate*, not in re-implementing a scheduler.

- **The kernel already exists and is better than one we'd write.** A mature coding-agent
  harness already does context assembly, tool dispatch, retries, and approval prompting. Re-
  implementing that would spend the entire complexity budget on undifferentiated plumbing and
  produce something worse. Adopting it as the kernel lets PAI-OS spend its effort on what is
  actually personal and durable: the memory model, the conventions, the retrieval staging.
- **MCP-as-syscall keeps the effect boundary narrow and auditable.** Funnelling all world-
  effects through a single typed tool surface means there is one place to reason about what an
  agent can do, one place to gate sensitive actions, and one place to log state changes (ties
  the observability stance in [[observability]]). A stable syscall-like boundary is what lets
  the reasoning layer (models, harness versions) churn while the substrate stays still.
- **Integrate-not-absorb avoids a one-way migration we can't undo.** Pulling `~/.claude` into
  the repo would couple the substrate to one harness's config format, fork it from upstream
  updates, and make the repo the owner of concerns it shouldn't own. Referencing the ecosystem
  instead keeps both sides independently upgradeable and keeps the repo's source-of-truth claim
  scoped to *its own* conventions and vault — the same derived-vs-authoritative discipline the
  storage pillar applies to indexes.
- **Convention-precedence protects the memory contract from silent drift.** If agent tooling
  could rewrite `CONVENTIONS.md` or re-slug notes without approval, the hand-usable contract
  (SC-2) and the verifier (`tools/memory.py verify`) would be undermined by the very automation
  meant to serve them. Making the written conventions authoritative — and convention edits
  human-approved — keeps the contract stable under automation.

Recorded so the decision is revisitable **without re-running the research**: if a future
maintainer wants PAI-OS to ship its own orchestration runtime, the reasoning against it
(undifferentiated cost, volatility, the value being in the substrate, the MCP boundary as the
real durable asset) is written here, not merely implied.

## Alternatives Considered

- **Build a bespoke agent runtime / orchestration engine (rejected).** Author an in-repo
  scheduler, tool-dispatch loop, and context-assembly engine owned entirely by PAI-OS.
  Rejected because it is the most expensive and least differentiated thing to build, it
  duplicates a mature harness that already does the job better, and it bakes today's agent-
  framework choices into the substrate as a volatile dependency (C-7). The orchestration layer
  is precisely where adopting beats building.
- **Absorb `~/.claude` into the repo (rejected — violates C-3).** Move the global config,
  agents, and tools under version control inside this repo and make the repo the single owner
  of the harness configuration. Rejected because it forks the ecosystem from upstream, couples
  the substrate to one harness's internals, and inverts the integration boundary the project
  deliberately draws (integrate-with, not absorb). The seam is kept explicit in [[integration]].
- **Wire up `graphify` (and similar `~/.claude` tools) now as core dependencies (rejected for
  bootstrap).** Make the existing graph/MCP tooling a hard dependency of the orchestration
  layer immediately. Rejected for bootstrap: it is referenced as a *future* capability the
  storage/retrieval phase can leverage (C-3), not a bootstrap dependency — adopting it now
  would couple the substrate to a tool before its place is earned on a real eval, the same
  staging discipline [[2-storage-retrieval]] applies.

## Constraints Honored

- **C-3 — integrate-with (not absorb) the `~/.claude` ecosystem.** The governing constraint
  for this pillar. The harness and ecosystem tools are composed **by reference**: no config is
  moved into the repo, data flows into the repo's conventions (the harness operates on the
  vault and `specs/`) rather than out, and existing tools like `graphify` are cited as future
  capabilities, not wired up. The canonical home for this seam — precedence, ownership, and
  approval boundaries — is [[integration]] (REQ-INT-01/03); this pillar names the constraint
  and references it, it does not redefine it.
- **C-1 — pragmatic cloud-first frontier default.** Named because orchestration decides *what
  context is sent to which model*: the harness assembles vault context before a model call, so
  the human-approval gate before sensitive egress (HITL) lives at this boundary. Per the §5
  binding, any pillar whose decision touches what data reaches which model cites C-1; the
  negative-memory floor and sensitivity tiers in [[security-posture]] govern what may be sent
  off-host at all.
- **Posture: conventions-authoritative-over-tooling.** The written conventions ([[CONVENTIONS]],
  `AGENTS.md`) take precedence over agent tooling; convention-changing edits are surfaced for
  approval, not applied silently — consistent with the per-area approval boundaries owned by
  [[integration]].

## Stability

- **Stable principles** (durable bets, unlikely to change on a tool cycle):
  - **Harness-as-kernel** — PAI-OS adopts an existing coding-agent harness as the orchestration
    plane rather than building its own runtime.
  - **MCP-as-syscall** — world-effects funnel through a narrow, typed tool surface that is the
    durable boundary between reasoning and effects.
  - **Integrate-not-absorb** — the `~/.claude` ecosystem is composed by reference; the repo owns
    its conventions and vault, not the global config.
  - **Conventions authoritative over tooling** — written conventions take precedence; convention
    edits are human-approved.
- **Volatile details** (snapshots of the mid-2026 landscape — C-7):
  - The specific harness (Claude Code / the current `~/.claude` ecosystem), specific tool names
    (`graphify`), and the specific MCP server/tool inventory. These are a **snapshot**; **review
    cadence: re-check each time the orchestration layer is touched by a roadmap phase** (and at
    minimum once per major harness/MCP-spec shift). Future harness- or tool-specific specs must
    cite **current official docs**, not only the original reports.
  - The exact MCP protocol surface (tool schemas, transport) is an evolving standard; the
    *syscall-boundary principle* it embodies is stable, the concrete schema is not.

## Sources

- [[aois-deep-research-claude]] — the OS analogy that names orchestration the **kernel** and the
  MCP tool surface the **syscall layer**, grounding the harness-as-kernel / MCP-as-syscall
  decision.
- [[aois-deep-research-gpt]] — the **orchestration runtime plane** among the five runtime planes,
  and the harness/integration framing that motivates adopting an existing harness over building
  one.

Indexed by the [[Sources]] map of content. These are vault-native deep-dives, not formal ADRs.

## Open Questions

- **Concrete MCP tool inventory.** Which specific MCP servers/tools the harness is given over
  the vault (capture, recall, verify, future index access) is deferred to the phases that build
  them ([[roadmap]]); only the syscall-boundary principle is fixed here.
- **Per-area write/approval boundary detail.** The exact map of which actions auto-run vs.
  require approval is owned by [[integration]] (REQ-INT-03); any sharpening of it happens there,
  not in this pillar.
- **When `graphify` (or another ecosystem tool) earns a wired-up dependency.** The bar at which a
  referenced `~/.claude` tool becomes a real orchestration dependency is unresolved; until then it
  is referenced, not wired up (C-3).
- **Multi-harness / harness-portability.** Whether the substrate should stay portable across more
  than one coding-agent harness (and what the minimal harness contract would be) is directional,
  deferred to a later phase.
