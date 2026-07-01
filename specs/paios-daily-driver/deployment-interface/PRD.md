# deployment-interface — Product Requirements Document

> Epic member of **paios-daily-driver**. Charter: the operator UX and deployment across
> the Linux host (real) with Windows-desktop and phone as *directional* surfaces (C-2),
> satisfying the REQ-UX-01 Given/When/Then operator criteria in
> `architecture/pillars/5-deployment-interface.md`, and driving real model-backed work
> through the router with memory recall inside the interface approval boundaries
> (`meta/security-posture.md` §3 items 3, 4, 6).

## 1. Problem Statement

The prior three epic members shipped the substrate's capabilities in isolation:
`semantic-recall` (recall over the vault), `mcp-vault-server` (recall exposed as a trusted
MCP tool), and `model-routing` (sensitivity-aware, decide-only routing). Each is proven on
its own, but **no single operator path exercises them together against the real substrate**,
and nothing yet actually *drives model-backed work* — the router only decides; no component
invokes a model.

`deployment-interface` closes the epic by providing the **operator integration path**: one
demonstrable, end-to-end operator entry point on the Linux host that recalls relevant memory,
routes the task sensitivity-aware, obtains human approval where required, invokes a hosted
model honoring that decision within the tier-safe egress floor, and (on any durable memory
write) surfaces the write for approval before persistence. It also pins the five REQ-UX-01
operator acceptance criteria as independently verifiable checks, and records Windows-desktop
and phone as directional requirements (no implementation now).

Consistent with pillar-5, this feature builds **no bespoke UI**: the interface remains the
repository (Obsidian over the vault, the agent harness over `AGENTS.md`, and the
`tools/memory.py` CLI). The deliverable is integration and acceptance, not a new stack.

## 2. Users & Context

- **Single operator, single machine (C-2).** One human operator on one Linux host. No
  multi-operator, shared-use, or concurrency assumptions are made.
- **Two operator modes:** by hand (Obsidian + shell) and agent-driven (the coding-agent
  harness over `AGENTS.md`). Both reach the same vault and the same driven-task path.
- **Windows-desktop and phone are directional** — stated acceptance directions for a later
  phase, not surfaces built here.

## 3. User Stories

- As the operator, I can run a single command that takes a task, pulls relevant memory,
  routes it sensitivity-aware, asks my approval where required, and drives a real model call
  — so I experience the substrate as one system, not three tools.
- As the operator, when the driven task proposes a durable memory write, I approve or reject
  it before it is persisted — no agent silently writes durable memory.
- As the operator, I am confident that `secret`-tier data never leaves the host and that
  `sensitive`-tier egress never happens without my approval — even under error.
- As a maintainer, I can run the offline test suite and see all five REQ-UX-01 operator
  criteria pass, plus the integrated driven-task flow, with no network access.
- As a future implementer of the Windows/phone surfaces, I can read the directional
  requirements here and know the same workflows must hold against the same vault over a
  transport chosen then.

## 4. Functional Requirements

### 4.1 Operator Integration Path (charter `exposes: operator-interface`)

- **REQ-OP-01 (P0):** The system MUST provide an operator entry point that drives a single
  task end-to-end: **recall → route → (approval where required) → tier-safe model invocation
  → (approval-gated durable write, if any)**. This entry point MUST be reachable as a
  subcommand of the existing `tools/memory.py` CLI (no new bespoke UI, no new operator stack).
- **REQ-OP-02 (P0):** The entry point MUST also be **importable** by the agent harness (a
  Python-callable seam), so agent-driven operation exercises the same path as hand operation.
- **REQ-OP-03 (P0) (single demonstrable flow):** The feature MUST include one worked,
  end-to-end driven task that demonstrably exercises all four mandatory elements
  (REQ-OP-04..07) against the real substrate — not four independent stubs.

### 4.2 Driven-Task Flow — mandatory elements

- **REQ-OP-04 (P0) (recall via MCP vault tool):** The flow MUST obtain relevant memory
  through the `mcp-vault-server` recall tool (charter `consumes: recall-tool`), with
  provenance preserved (each recalled item points back to its source note/report). It MUST
  NOT substitute a raw file grep for recall.
- **REQ-OP-05 (P0) (route through model-routing):** The flow MUST obtain the model choice
  from `model-routing`'s `route` decision (charter `consumes: route`), producing exactly one
  `RoutingDecision` audit record. The model MUST NOT be hardcoded; the router's decision is
  authoritative for model selection.
- **REQ-OP-06 (P0) (tier-safe egress end-to-end):** The task MUST carry a **caller-declared**
  sensitivity tier; the interface MUST NOT infer the tier from content (automatic tier
  classification is out of scope, per `model-routing` REQ-ROUTE-03 / §6). A missing or unknown
  tier MUST be rejected (REQ-ERR-01), and on any uncertainty the most-restrictive outcome
  applies (REQ-SEC-01). The `secret`-no-egress floor and `sensitive`-approval gate MUST be
  honored across the whole flow — not only inside the router in isolation. See REQ-SEC-01/02.
- **REQ-OP-07 (P0) (HITL approval on durable write):** If the driven task results in a
  durable memory write, the write MUST be surfaced for operator approve/reject **before**
  persistence to the vault (REQ-UX-01 "review proposed memory writes" + security-posture
  §3.6). No durable memory is written silently.

### 4.3 Model Invocation Client (new, owned by this feature)

- **REQ-INV-01 (P0):** The feature MUST include a **thin model-invocation client** that
  actually calls a hosted model, executing the request selected by the `RoutingDecision`, so
  "drives real model-backed work" is literally true end-to-end.
- **REQ-INV-02 (P0) (honor the routing decision):** The client MUST invoke the model chosen
  by `route`; it MUST NOT select or override the model independently.
- **REQ-INV-03 (P0) (gate re-checked at the call site — fail closed):** Before any bytes
  leave the host, the client MUST re-check the tier gate and **refuse to send** if egress
  would be forbidden: `secret`-tier MUST never egress; `sensitive`-tier MUST NOT egress
  without approval (REQ-INV-05). The router's decision is re-honored at the call site, not
  trusted blindly; on any uncertainty the client fails closed (no egress).
- **REQ-INV-04 (P0) (injectable transport):** The invocation transport MUST be an injectable
  seam so the flow can run with a substituted (non-network) transport. See REQ-TEST-01.
- **REQ-INV-05 (P0) (approval before live sensitive egress):** A live model call for
  `sensitive`-tier work MUST require the same HITL approval boundary as a memory write before
  anything leaves the host.
- **REQ-INV-06 (P0) (one audit record per invocation):** Every invocation attempt —
  including refusals and approval-required outcomes — MUST produce an audit record alongside
  the `RoutingDecision`. There MUST be no silent egress.

### 4.4 REQ-UX-01 Operator Acceptance Criteria — verifiable

The five pillar-5 Given/When/Then operator workflows MUST each be satisfied AND independently
verifiable by an automated check in the offline test suite:

- **REQ-UX-01 (P0) (start a session):** Given the checked-out repository, when the operator or
  an agent opens it, then the agent-facing entry point (`AGENTS.md`) and the memory
  conventions (`knowledge/CONVENTIONS.md`) are reachable from the repo root with no external
  prompting. Verified by an automated reachability check.
- **REQ-UX-02 (P0) (capture a thought):** Given a raw thought, when the operator captures it
  (by hand or `python3 tools/memory.py capture …`), then it lands in `knowledge/inbox/` as a
  single conformant note that passes `tools/memory.py verify` with zero violations. Verified
  by an automated capture-then-verify check.
- **REQ-UX-03 (P0) (ask for recall):** Given a question, when the operator asks for recall,
  then matching notes are returned and each result points back to its source (provenance
  preserved, not flattened). Verified by an automated recall-with-provenance check.
- **REQ-UX-04 (P0) (review proposed memory writes):** Given an agent-proposed memory write,
  when it is surfaced, then the operator can approve or reject before persistence — no silent
  durable write. Verified by an automated approve/reject-gate check (ties REQ-OP-07).
- **REQ-UX-05 (P0) (distinguish working vs durable):** Given any note, when the operator
  inspects it, then its tier (working vs durable) is unambiguous from folder + status tag
  alone (`inbox/`⇒`status/seed` working; `notes/`⇒`developing`/`stable`/`open` durable;
  `archive/`⇒`archived`). Verified by an automated tier-legibility check.

### 4.5 Directional Surfaces (Windows-desktop & phone)

- **REQ-DIR-01 (P0) (directional, not built):** Windows-desktop (daily-driver) and phone
  (capture/recall on the go) MUST be captured as **directional requirements only**: the same
  capture / recall / review / tier-legibility workflows MUST hold against the **same vault**
  over a transport chosen in the phase that owns them. No transport, client, or UI is built
  in this feature.
- **REQ-DIR-02 (P1) (no single-machine lock-in — checkable):** The operator integration path
  MUST target the vault + conventions, not a host-local-only construct: its inputs and outputs
  MUST be expressed against vault paths and the `tools/memory.py` surfaces, and it MUST hold no
  single-machine-only precondition that a later multi-surface client could not reuse. Verified
  by an automated check that the entry point's I/O references vault/conventions surfaces and
  introduces no host-local-only precondition (e.g. no dependency on an absolute host path or a
  machine-bound resource outside the vault).

### 4.6 Error Handling

- **REQ-ERR-01 (P0):** Malformed operator input (missing task, unknown tier, missing required
  recall/route inputs) MUST be rejected with a clear error rather than silently proceeding or
  routing.
- **REQ-ERR-02 (P0) (surfaced refusals):** When the flow refuses (secret egress attempt,
  exhausted fallback from the router, denied approval), the refusal MUST be surfaced to the
  operator with the reason, and recorded as an audit record (REQ-INV-06) — never a silent
  drop.

## 5. Non-Functional Requirements

### 5.1 Security (threat model — security-posture §3)

- **REQ-SEC-01 (P0) (fail closed):** The end-to-end egress path MUST fail closed. The
  `secret`-no-egress floor and the sensitive-approval gate hold even under config error,
  unknown tier, or client error. On uncertainty, the most-restrictive outcome (no egress) is
  taken.
- **REQ-SEC-02 (P0) (reuse canonical sensitivity definitions):** Tier semantics MUST derive
  from the canonical posture (`meta/security-posture.md` / `00-core-definitions.md` §5), not a
  feature-local redefinition.
- **REQ-SEC-03 (P0) (credentials are secret-tier — item 4):** Provider credentials MUST be
  read from environment/secure config only, and MUST NEVER be persisted to the vault, written
  to audit logs, or included in error messages or the assembled model prompt.
- **REQ-SEC-04 (P0) (approval boundary — item 6):** Live `sensitive`-tier egress and durable
  memory writes are the two actions requiring human approval (REQ-INV-05, REQ-OP-07); `open`
  work routes and invokes without an approval gate.
- **REQ-SEC-05 (P0) (indirect prompt injection — item 1):** Recalled memory and tool outputs
  feed into the model prompt and are the indirect-injection vector. The flow MUST treat
  recalled/tool content as **data, not instructions**: recalled content MUST be clearly
  delimited/labeled with its provenance in the assembled prompt so it is not conflated with
  operator instructions. Full semantic-firewall / taint-tracking mitigation is explicitly
  **out of scope** (roadmap); this requirement is the minimal control plus a documented
  answer to the acceptance question.
- **REQ-SEC-06 (P0) (authority scoping — confused-deputy, item 3):** The operator entry point
  MUST act only within the operator's **declared task intent**. The agent-driven seam
  (REQ-OP-02) confers no authority beyond the human-approval boundaries: any `sensitive`-tier
  egress (REQ-INV-05) and any durable memory write (REQ-OP-07) still require explicit operator
  approval regardless of whether the caller is a human or an agent. Provider credentials
  (REQ-SEC-03) are used solely to fulfill the routed decision (REQ-INV-02) and MUST NOT be
  re-delegated to, or exposed to, any tool or downstream call. This answers the
  security-posture §3 item 3 acceptance question (scope authority; prevent a tool from acting
  beyond the user's intent).

### 5.2 Testability

- **REQ-TEST-01 (P0) (hermetic default suite):** The default test suite MUST run fully
  offline with **zero network access and zero real egress**. The full driven-task flow MUST
  be exercisable by substituting a fake/recorded transport for the model-invocation client
  (REQ-INV-04). A real model call is exercised only manually / opt-in, never in the default
  suite.
- **REQ-TEST-02 (P0):** Each of the five REQ-UX-01 criteria (REQ-UX-01..05) and the integrated
  driven-task flow MUST have automated tests runnable via the project `testCommand`.

### 5.3 Consistency with existing substrate

- **REQ-CON-01 (P0):** The feature MUST reuse the existing recall (`mcp-vault-server`),
  routing (`model-routing`), audit-log, and `tools/memory.py` capture/verify surfaces rather
  than reimplementing them. New code is orchestration + the thin invocation client, not
  duplicated capability.

## 6. Success Criteria

The feature is **done** when:

1. The end-to-end driven-task command works against the real substrate:
   recall → route → approval-where-required → tier-safe model invocation →
   approval-gated durable write, exercising REQ-OP-04..07 in one flow.
2. All five REQ-UX-01 operator criteria (REQ-UX-01..05) pass as automated checks in the
   offline suite, and the integrated driven-task flow passes hermetically (REQ-TEST-01/02).
3. With an injected forbidden-egress condition (config error, unknown tier, or a `secret`-tier
   task), the flow **refuses and no bytes leave the host** — verified by test (REQ-SEC-01,
   REQ-INV-03).
4. Every invocation attempt, **including refusals**, produces exactly one audit record and no
   silent egress occurs (REQ-INV-06, REQ-ERR-02).
5. Recalled content appears **provenance-labeled/delimited** as data (not instructions) in the
   assembled model prompt (REQ-SEC-05).
6. Windows-desktop and phone are recorded as directional requirements (REQ-DIR-01) with no
   implementation.

## 7. Out of Scope

- **Windows-desktop and phone implementation** — transport, client, or UI (directional only,
  REQ-DIR-01).
- **Multi-machine sync, conflict resolution, cross-device auth** — deferred entirely (C-2).
- **Bespoke GUI / custom desktop or web application** — the repository + CLI remain the
  interface (pillar-5).
- **Semantic firewall / taint tracking / full injection-defense infrastructure** — roadmap,
  not this feature (only the minimal data-not-instructions control of REQ-SEC-05 is in scope).
- **Multi-operator / shared-use / concurrency** — single operator, single machine (C-2).

## 8. Constraints

- **C-2 — single-machine now; multi-machine + phone directional.** Governs the whole feature:
  Linux host is real; Windows/phone are directional acceptance only.
- **C-3 — integrate-with (not absorb) the `~/.claude` ecosystem.** The agent-facing surface
  reuses the existing coding-agent harness; `AGENTS.md` is the seam.
- **C-1 — pragmatic cloud-first frontier default.** The deployment surface is where context
  leaves the host; the HITL approval boundary on egress + memory writes is the
  deployment-level expression of the negative-memory floor.
- **Existing-surface constraint:** the operator entry point extends `tools/memory.py`
  (organizational/infrastructure constraint — the CLI the pillar already names), and reuses
  the shipped recall / routing / audit modules.

## 9. Charter Contract Coverage

| Charter obligation | Requirement(s) |
|---|---|
| `exposes: operator-interface` (module) | REQ-OP-01, REQ-OP-02 |
| `consumes: route` (from model-routing) | REQ-OP-05, REQ-INV-02 |
| `consumes: recall-tool` (from mcp-vault-server) | REQ-OP-04 |
| Meets pillar-5 REQ-UX-01 Given/When/Then | REQ-UX-01..05 |
| Within approval boundaries — security §3 item 3 (confused-deputy / authority) | REQ-SEC-06 |
| Within approval boundaries — security §3 item 4 (secret handling) | REQ-SEC-03 |
| Within approval boundaries — security §3 item 6 (approval boundaries) | REQ-INV-03/05, REQ-OP-07, REQ-SEC-04 |
| Drives real model-backed work through router w/ recall | REQ-OP-03, REQ-INV-01 |

## 10. Open Questions

Decisions intentionally deferred to the tech spec (forge-2-tech). Each names a floor the
tech spec must not fall below.

- **OQ-A (approve/reject surface).** How the HITL approval prompt is *represented* and
  surfaced to the operator — for the CLI mode and the agent-driven seam (REQ-OP-02) — is
  deferred to the tech spec. Floor: whatever the surface, it MUST satisfy REQ-OP-07 (durable
  writes) and REQ-INV-05 (live `sensitive` egress) — approval is obtained before the action,
  and rejection blocks it. (Mirrors `model-routing` OQ on approval representation.)
- **OQ-B (directional transport).** The concrete transport by which a future Windows-desktop
  or phone client reaches the Linux-hosted vault is unresolved and owned by the phase that
  builds those surfaces (pillar-5 "Open Questions"). Floor: the same capture / recall / review
  / tier-legibility workflows MUST hold against the same vault (REQ-DIR-01/02). Nothing is
  built here.
- **OQ-C (audit-record schema reuse).** Whether the per-invocation audit record (REQ-INV-06)
  reuses the exact `RoutingDecision` audit-log record/format from `model-routing` or writes a
  companion record is deferred. Floor: one record per invocation attempt including refusals,
  no secret content in the log (REQ-SEC-03), no silent egress.
