# PAI-OS — Architecture Overview

This is the master architecture document for PAI-OS — a **P**ersonal **AI** **O**perating
**S**ystem. It is the opinionated, committal definition of what the system is and how it is
organized. It is deliberately thin: the system-level material lives here; each pillar's
decision and rationale live in its own linked deep-dive under `architecture/pillars/`, so a
single pillar can be revised without rewriting the whole set. Cross-pillar coupling is by
`[[wikilink]]`, not duplicated prose.

This is a definition, not a survey — where the research reports disagree or leave a choice
open, this document and the pillar docs make a call and record why.

## What PAI-OS Is / Is Not

PAI-OS is a **personal operating substrate**: a durable, versioned home for one person's
knowledge and the agentic harness that operates over it. It is defined as much by what it
deliberately is *not* as by what it is. Three comparators fix the boundary.

| Comparator | PAI-OS **is** | PAI-OS **is not** |
|------------|---------------|-------------------|
| A **chatbot** | A versioned substrate with durable, cross-session memory: notes persist in a plain-text vault, survive any single conversation, and are recalled by hand or by tool on demand. | A turn-by-turn conversational product. There is no "session" that owns the state — the vault owns the state, and conversations are transient operators over it. |
| An **agent framework** | A *personal operating substrate that uses* agents and coding-agent harnesses to act over one person's data. It integrates existing harnesses (the `~/.claude` ecosystem) rather than re-implementing them. | A framework or library *for building* general-purpose agents. PAI-OS does not ship an agent-authoring API; it is the substrate a harness operates on, not a toolkit others build agents with. |
| A **traditional OS** | OS-*analogous* in its decomposition: memory ≈ brain (RAM + disk), storage/retrieval ≈ filesystem, orchestration/harness ≈ kernel, model routing ≈ CPU / scheduler, the MCP tool surface ≈ the syscall layer. The analogy organizes the five pillars (see [Operating Model](#operating-model)). | A literal operating system. There is no kernel scheduler, no process isolation, no memory protection in the literal sense. The OS framing is an **analogy that structures the design**, not an implementation claim. |

Each row asserts both an "is" and an "is-not"; the operating-model section below strengthens
this boundary by showing concretely what makes the behavior OS-like rather than a helper
script.

## The Five Pillars

PAI-OS is organized into five pillars. The pillar set and the OS-analogy column are fixed;
each pillar's decision is committed in its linked deep-dive. This table is canonical — the
pillar docs bind to the names and roles here.

| Pillar | OS analogy | One-line role | Deep-dive |
|--------|-----------|---------------|-----------|
| Memory / Context | brain (RAM + disk) | Tiered, durable memory and the capture → distill → recall lifecycle over a plain-text vault. | [[1-memory]] |
| Storage & Retrieval | filesystem | The vault is the filesystem; retrieval is the read path — staged, hand-first, then progressively automated. | [[2-storage-retrieval]] |
| Orchestration & Harness | kernel | The coding-agent harness is the kernel; MCP is the syscall layer; integrate-with (not absorb) `~/.claude`. | [[3-orchestration]] |
| Model Routing | CPU / scheduler | Choosing which model runs a given call, along an enumerated set of policy dimensions; cloud-first frontier default. | [[4-model-routing]] |
| Deployment & Interface | I/O + syscall surface | Where PAI-OS runs and how the human operator works with it; single-machine now, multi-machine + phone directional. | [[5-deployment-interface]] |

## Operating Model

The operating model describes how the five pillars compose into a running system: how the
pillars map onto the system's *planes*, how authority and data flow through them, and what
makes that behavior OS-like rather than a glorified helper script.

### Plane ↔ pillar mapping

The two grounding reports frame the system two different ways. They line up onto the **same
five pillars** — this section reconciles them rather than inventing a third taxonomy.

| Pillar | GPT report — "five runtime planes" ([[aois-deep-research-gpt]]) | Claude report — OS analogy ([[aois-deep-research-claude]]) |
|--------|----------------------------------------------------------------|------------------------------------------------------------|
| Memory / Context | Memory plane | Brain (RAM + disk) |
| Storage & Retrieval | Retrieval plane | Filesystem |
| Orchestration & Harness | Orchestration plane | Kernel |
| Model Routing | Routing plane | CPU / scheduler |
| Deployment & Interface | Deployment plane | I/O + syscall surface (MCP = syscall) |

The GPT "five runtime planes" and the Claude OS analogy are two lenses on one decomposition;
PAI-OS adopts both and adds no novel taxonomy on top.

### Authority & data flow

- **Where context is assembled.** Before any model call, the **memory** and **storage &
  retrieval** planes gather and assemble the relevant context — recalling notes from the
  vault (by hand or by tool) and composing them into the prompt. Context assembly is a
  first-class plane, not an incidental step.
- **Where actions are approved (HITL).** Authority does not flow freely. Actions that mutate
  durable state or send sensitive context outward cross a **human-in-the-loop** boundary. The
  approval boundaries are defined canonically in [[integration]] (precedence / approval model)
  and [[security-posture]] (sensitivity tiers); this section references them rather than
  redefining them.
- **Where state changes are logged.** Mutations to durable state are recorded. The logging
  stance is defined canonically in [[observability]] (the planned audit-event set); the
  operating model ties to it as the home of "where state changes are logged."

### Authority / approval lens

Layered on the plane mapping, the value-add is an explicit statement of what auto-runs versus
what needs human approval. (This lens sits *on top of* the reconciled taxonomy; it is not a
restatement of it. The canonical approval rules live in [[integration]] and [[security-posture]].)

| Action class | Auto-runs / requires approval |
|--------------|-------------------------------|
| Read / recall from the vault | Auto-runs. |
| Capture into `knowledge/inbox/` (working tier) | Auto-runs (a working-tier capture is low-stakes and reversible). |
| Promote / distill into durable notes (`knowledge/notes/`) | Surfaced for human approval before it persists. |
| Send `sensitive`-tier context to a hosted model | Requires human approval before egress (per [[security-posture]]). |
| Send `secret`-tier data anywhere off-host, or persist it to the vault | Never — this is the negative-memory floor, not an approval gate. |

### What makes this "OS-like" vs a helper script

A helper script runs, returns, and forgets. PAI-OS is OS-like because it has properties a
helper script lacks — at minimum:

1. **Persistent durable state across sessions.** The vault outlives any conversation; memory
   is not scoped to a process or a chat.
2. **An assembled-context plane.** Context is deliberately gathered and composed before a
   model call, rather than passed ad hoc as arguments.
3. **Explicit authority / approval boundaries.** Some actions auto-run; others cross a
   human-in-the-loop gate before they take effect.
4. **Logged state mutations.** Changes to durable state are recorded, so the system's history
   is auditable.

A helper script has none of these; the presence of all four is what the OS analogy names.

## Sources

This overview's cross-pillar claims (the is/is-not boundary and the operating model) are
grounded in the three deep-research reports, indexed by the [[Sources]] map of content. Each
pillar deep-dive carries its own `## Sources` section citing the specific report(s) that
ground its decision.

- [[aois-deep-research-gpt]] — the "five runtime planes" framing reconciled in the operating
  model.
- [[aois-deep-research-claude]] — the OS analogy (brain / filesystem / kernel / CPU / syscall)
  reconciled in the operating model.
- [[aois-deep-research-gemini]] — corroborating retrieval (RAG / GraphRAG) and architecture
  framing drawn on across the pillar docs.

These are vault-native linked deep-dives with `## Why` / `## Alternatives Considered`, not
formal numbered ADRs.
