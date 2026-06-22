# Deployment & Interface

> The "I/O + syscall surface" pillar. Where [[3-orchestration]] is the kernel and
> [[4-model-routing]] is the CPU, this pillar fixes *where paios runs* and *how its human
> operator interacts with it*. The governing bet is **single-machine now, multi-machine +
> phone directional**: the substrate lives and runs on one Linux host today, the interface is
> the repository itself (Obsidian over the vault, the agent harness over `AGENTS.md`, the
> `tools/memory.py` CLI), and richer surfaces — Windows desktop, phone — are a *directional*
> commitment with no implementation in bootstrap. This pillar fixes the *decision and the
> human-operator acceptance criteria*; the concrete transports for later surfaces are deferred.

## Decision

**paios deploys as a single-machine, repository-native substrate: the Linux host is the home
deployment, the git repository (vault + tools + conventions) *is* the interface, and
multi-machine / Windows-desktop / phone surfaces are a stated direction reached in later
phases — not built now.**

- **Single-machine now (C-2).** The substrate runs on one Linux host. There is no
  multi-machine orchestration, no remote daemon, no sync fabric in bootstrap. The whole system
  is a checked-out repository on that host; running it means opening the repo with the agent
  harness and/or Obsidian. This keeps the deployment surface small enough to reason about and
  defers every distributed-systems problem (sync, conflict, auth across machines) to a phase
  that explicitly owns it.
- **The repository is the interface — no bespoke UI.** paios deliberately ships *no custom
  application*. The human-operator surfaces are the ones that already exist over a repo:
  **Obsidian** for reading/writing/searching the vault by hand (the SC-2 hand-usable path),
  the **coding-agent harness** reading `AGENTS.md` for agent-driven operation, and
  **`tools/memory.py`** for capture/recall/verify from the shell. The interface is documents
  and a CLI, not a screen we designed.
- **The deployment split is Linux-server / Windows-desktop / phone (C-2).** The host is a Linux
  server (where the substrate and agents run); the **Windows desktop** is the directional
  daily-driver surface (Obsidian + agent access against the same vault); the **phone** is the
  directional capture-and-recall-on-the-go surface. Today only the Linux host is real; the
  other two are *stated acceptance directions*, not features.
- **Operator workflows are specified as acceptance criteria, not a UI.** The human-operator
  experience is pinned by **Given/When/Then** acceptance criteria (below, REQ-UX-01) — what
  must be true when the operator starts a session, captures a thought, asks for recall, reviews a
  proposed memory write, or distinguishes a working from a durable note. These constrain
  *behavior*, not pixels; there is no UI design in bootstrap.
- **Later surfaces inherit the same substrate, not a new stack.** When the Windows-desktop and
  phone phases arrive they target the *same* vault and the *same* conventions over a transport
  to be chosen then. The substrate does not fork per surface; the surface is a new client onto
  the one repository.

## Operator workflow acceptance criteria (REQ-UX-01)

Each human-operator workflow is a **Given / When / Then** acceptance criterion — a statement of
what must be true, not a narrative and not a UI design. These are the substance floor for this
pillar.

| Workflow | Acceptance criterion (Given / When / Then) |
|----------|--------------------------------------------|
| **Start a session** | **Given** the checked-out repository, **When** the operator (or an agent) opens it, **Then** the agent-facing entry point (`AGENTS.md`) and the memory conventions ([[CONVENTIONS]]) are reachable from the repo root without any external prompting or out-of-band instruction. |
| **Capture a thought** | **Given** a raw thought or source, **When** the operator captures it (by hand or via `python3 tools/memory.py capture …`), **Then** it lands in `knowledge/inbox/` as a single conformant note (correct frontmatter core, H1, `status/seed`) that passes `tools/memory.py verify` with zero violations. |
| **Ask for recall** | **Given** a question, **When** the operator asks for recall (Obsidian tag/text search by hand, or `python3 tools/memory.py recall <query>`), **Then** the matching notes are returned and each result points back to its source note/report (provenance is preserved, not flattened). |
| **Review proposed memory writes** | **Given** an agent-proposed memory write, **When** the proposal is surfaced, **Then** the operator can approve or reject it before it is persisted to the vault — no agent silently writes durable memory (the HITL boundary owned by [[integration]] and [[security-posture]]). |
| **Distinguish working vs durable** | **Given** any note, **When** the operator inspects it, **Then** its tier (working vs durable) is unambiguous from its **folder + status tag** alone (`inbox/` ⇒ `status/seed` working; `notes/` ⇒ `developing`/`stable`/`open` durable; `archive/` ⇒ `archived`) — no separate lookup is needed. |

**Windows / phone are directional acceptance.** The Windows-desktop and phone experiences are
stated as *directional* criteria — "once those phases arrive, the same capture / recall /
review workflows hold against the same vault over a chosen transport." No implementation,
transport, or UI is built in bootstrap (C-2 directional).

## Why

Recorded so the decision is revisitable **without re-running the original research**:

- **Single-machine first removes the hardest problems from the critical path.** Multi-machine
  sync, cross-device auth, and conflict resolution are genuinely hard and entirely orthogonal
  to the project's actual leverage — the memory model and the substrate. Deploying to one Linux
  host means the system can be correct and useful *now*, and the distributed problems are taken
  on later, deliberately, by a phase that owns them — not smeared across the foundation.
- **The repository-as-interface is what makes the system hand-usable and durable (SC-2).** By
  refusing a bespoke UI, every operator workflow reduces to operations on plain files and a
  small CLI. That is what lets a human run the whole system by hand in Obsidian (the SC-2
  guarantee) and what keeps the interface from rotting independently of the substrate — there
  is no second system to maintain. A custom app would couple the interface to a UI stack and
  break the "any tool over a folder of Markdown" property.
- **Acceptance-criteria-not-UI keeps the contract stable while the surfaces change.** Pinning
  the operator experience as Given/When/Then statements fixes *what must be true* (capture
  lands a conformant note; recall preserves provenance; memory writes are reviewable) without
  committing to *how it looks*. The Windows and phone clients can be built later against the
  exact same criteria, so the contract survives the surface churn that a UI design would not.
- **Stating Windows/phone as direction, not deferral-into-the-void, keeps them honest.** The
  multi-surface ambition is real (it is why C-2 names the split), so it is recorded as
  directional acceptance rather than dropped. That prevents the foundation from baking in
  single-machine assumptions that would be expensive to unwind, while still building nothing
  speculative now.

## Alternatives Considered

- **Build a bespoke paios application / GUI now (rejected).** Ship a custom desktop or web app
  as the operator interface from the start. Rejected because it couples the interface to a UI
  stack that must be maintained independently of the substrate, breaks the SC-2 hand-usable
  property (you can no longer run the system with just Obsidian and a shell), and spends
  bootstrap effort on a screen instead of on the memory model that is the actual leverage. The
  repository — Obsidian + harness + CLI — already provides every surface the operator workflows
  require.
- **Multi-machine / cloud-hosted deployment from day one (rejected).** Stand the substrate up as
  a synced, multi-device or server-hosted service immediately. Rejected because it front-loads
  the hardest problems (sync, conflict resolution, cross-device auth, egress surface) onto the
  foundation before the single-machine system is even proven useful, and it inflates the trust
  surface (the secret tier / negative-memory floor in [[security-posture]] is far easier to hold
  on one host than across a sync fabric). Multi-machine is honored as a *direction* (C-2), taken
  on by a later phase that owns those problems.
- **Phone-first / mobile-native capture as the primary surface (rejected).** Make the phone the
  main interface, treating the Linux host as a backend. Rejected because the substrate, the agent
  harness, and `tools/memory.py` all run naturally on the Linux host today, and a mobile-native
  client would require a transport and an app before the system does anything — inverting the
  cost. Phone capture is real and directional, but as a later client onto the established
  substrate, not the foundation.

## Constraints Honored

- **C-2 — single-machine now; multi-machine + phone directional.** The governing constraint for
  this pillar. The substrate deploys to **one Linux host** today; the **Windows desktop** (daily
  driver) and **phone** (capture/recall on the go) are stated as *directional* acceptance reached
  in later phases, with no implementation, transport, or UI built in bootstrap. The
  Linux-server / Windows-desktop / phone split is the binding shape every deployment decision is
  measured against.
- **C-3 — integrate-with (not absorb) the `~/.claude` ecosystem.** The interface reuses the
  *existing* coding-agent harness and `~/.claude` tooling as the agent-facing surface rather than
  building a new operator runtime; `AGENTS.md` is the seam. The precedence/approval boundaries are
  owned by [[integration]], referenced here, not redefined.
- **C-1 — pragmatic cloud-first frontier default (model-posture touchpoint).** Named because the
  deployment surface is where context leaves the host: the operator "review proposed memory
  writes" and recall workflows are the human-facing side of the sensitivity-gated egress the
  [[4-model-routing]] pillar enforces. The HITL approval boundary on memory writes is the
  deployment-level expression of the negative-memory floor ([[security-posture]]).

## Stability

- **Stable principles** (durable bets, unlikely to change on a tool/model cycle):
  - **Single-machine-now / multi-machine-and-phone-directional** — the staged deployment posture
    itself (foundation on one host; richer surfaces as later phases) is a durable bet.
  - **The repository *is* the interface** — operator workflows are operations on plain files plus
    a small CLI; no bespoke UI. This is what guarantees SC-2 hand-usability.
  - **Operator workflows as Given/When/Then acceptance criteria** — the *behavioral* contract
    (capture lands a conformant note; recall preserves provenance; memory writes are reviewable;
    tier is legible from folder+status) is stable independent of any surface.
  - **HITL review of memory writes** — the approval boundary before durable persistence is a
    durable principle, shared with [[integration]] and [[security-posture]].
- **Volatile details** (snapshots / deferred, expected to change — C-7):
  - The **specific transports** for the Windows-desktop and phone surfaces (a future phone
    bridge, a remote-access mechanism, a sync approach) are unresolved and a **snapshot at most**;
    **review cadence: re-evaluate when the corresponding deployment phase is opened** in
    [[roadmap]]. Future deployment specs must cite **current official docs** for whatever
    transport/sync tooling is chosen, not only the original reports.
  - The specific tools fronting the vault today (Obsidian version, harness/CLI specifics) are
    mid-2026 implementation details, not the durable contract.

## Sources

- [[aois-deep-research-gpt]] — the **deployment plane** among the five runtime planes (deployment
  as its own concern alongside memory/retrieval/orchestration/routing), grounding deployment +
  interface as a distinct pillar and the single-host-first / phased-surface framing.
- [[aois-deep-research-claude]] — the OS analogy that casts the interface as the **I/O + syscall
  surface** (how the operator and agents issue calls into the substrate), grounding the
  repository-as-interface and the MCP-as-syscall seam the deployment surface exposes.

Indexed by the [[Sources]] map of content. These are vault-native deep-dives, not formal ADRs.

## Open Questions

- **Windows-desktop transport (deferred — C-2 directional).** How the Windows daily-driver
  surface reaches the Linux-hosted vault (direct mount, sync, remote session) is unresolved and
  owned by the corresponding deployment phase ([[roadmap]]); only the directional acceptance is
  stated here.
- **Phone capture/recall bridge (deferred — C-2 directional).** The mechanism for capture and
  recall on the phone (a bridge app, a sync target, a thin remote client) is deferred; the phone
  is a directional surface, not a bootstrap feature.
- **Multi-machine sync and conflict model (deferred).** If/when the substrate spans more than one
  machine, the sync fabric, conflict resolution, and cross-device auth are open — explicitly out
  of scope until a phase owns them.
- **Remote / headless agent operation.** Whether and how the agent harness runs against the
  substrate remotely (vs. only on the host) is directional, tied to the integration seam in
  [[integration]].
