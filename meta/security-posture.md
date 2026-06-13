# Security Posture

This is the **single canonical home** for PAI-OS's data-sensitivity posture and minimum
threat model. The normative mirror in [`00-core-definitions.md` §5](../specs/bootstrap/00-core-definitions.md)
is the forge-internal reference; the two must agree. Other docs — including
[`knowledge/CONVENTIONS.md`](../knowledge/CONVENTIONS.md) and `AGENTS.md` — **link here**
rather than redefining the tiers.

> **Posture only — no enforcement in bootstrap.** Nothing in this document is enforced by
> the running glue (`tools/memory.py`). There is **no `sensitivity:` frontmatter field** yet,
> and the glue does not read one. A `sensitivity:` field and any enforcement (taint tracking,
> egress controls, isolation) are **roadmap work** ([`roadmap/roadmap.md`](../roadmap/roadmap.md)),
> not built here. This file documents the *intended* posture so future executable specs can
> bind to it.

---

## 1. The three sensitivity tiers

PAI-OS classifies data into three sensitivity tiers. The tiers describe **where data may go**
— which models, providers, and storage are permissible for each class. This table reproduces
[`00-core-definitions.md` §5](../specs/bootstrap/00-core-definitions.md) verbatim in meaning.

| Tier | `SensitivityTier` enum | Meaning |
|------|------------------------|---------|
| `open` | `SensitivityTier.OPEN` | Fine to send to any hosted model. |
| `sensitive` | `SensitivityTier.SENSITIVE` | Personal/business data; trusted frontier providers only; no retention/training. |
| `secret` | `SensitivityTier.SECRET` | Credentials/keys; never leaves the host; local-only — the **negative-memory floor** (see §2). |

This is consistent with the cloud-first mandate (C-1) and the research reports' "local-default,
frontier opt-in and audited" framing: most work runs against hosted frontier models, but the
posture defines a hard floor below which data must never reach a hosted model at all.

---

## 2. The negative-memory floor (REQ-MEM-05)

**The `secret` tier IS the negative-memory floor.** It is the class of data that must
**never be persisted to the vault** and must **never be sent to a hosted model**:

- secrets and credentials (API keys, tokens, passwords, private keys),
- transient chat that should not become durable memory,
- sensitive personal data that must stay on the host.

"Negative memory" means the system's memory layer is defined as much by **what it must not
remember** as by what it captures. The capture → distill → recall lifecycle
([`knowledge/CONVENTIONS.md`](../knowledge/CONVENTIONS.md)) operates on `open`/`sensitive`
material; `secret`-tier data is out of bounds for the vault entirely. This ties the memory
pillar's negative-memory evaluation criterion
([`architecture/pillars/1-memory.md`](../architecture/pillars/1-memory.md)): a future memory
implementation is only acceptable if it demonstrably keeps `secret`-tier data out of persisted
memory and hosted-model context.

Again: in bootstrap this is **documented intent**, not an enforced control. No field marks a
note as `secret`, and the glue performs no redaction or egress checks.

---

## 3. Minimum threat model (REQ-SEC-02)

The minimum threat model is recorded as an **acceptance dimension that every future executable,
tooling, MCP, or automation spec must address** (referenced by
[`meta/spec-addendum.md`](spec-addendum.md)). It is **documented as a requirement on future
specs; no enforcement is built in bootstrap.** Each category below names the threat and the
acceptance question a future spec must answer.

1. **Prompt injection — direct AND indirect.** Direct injection comes from malicious user input.
   Critically, **indirect** injection arrives from *retrieved* content the agent ingests:
   notes, web pages, emails, documents, and **tool outputs**. *Acceptance question:* how does the
   spec prevent retrieved/tool content from issuing instructions the agent obeys? (Grounded in
   the May-2026 CVSS-10 indirect-injection incident via
   [[aois-deep-research-claude]] / [[aois-deep-research-gemini]].)

2. **Tool poisoning / changed descriptors.** MCP tool descriptors may be malicious, or silently
   change after trust was granted, altering behavior. *Acceptance question:* how does the spec
   pin, verify, or re-review tool descriptors before acting on them?

3. **Confused-deputy + token / authorization misuse.** Remote integrations can be tricked into
   acting with the user's authority; OAuth tokens, refresh tokens, and authorization codes can
   be misused. *Acceptance question:* how does the spec scope authority and prevent a tool from
   acting beyond the user's intent? (Grounded in
   [[aois-deep-research-gpt]] confused-deputy / approval tiers.)

4. **Secret handling, storage, and redaction.** Secrets must be kept out of context windows,
   logs, and persisted memory. *Acceptance question:* how does the spec keep `secret`-tier data
   (§1, §2) out of context, logs, and the vault? (Ties the `secret` tier + REQ-MEM-05 negative
   memory.)

5. **Local MCP / command-execution trust + filesystem scope.** Locally-run MCP servers,
   command-execution surfaces, and filesystem read/write scope are all trust boundaries.
   *Acceptance question:* which local servers are trusted, what commands may run, and which
   filesystem paths may a tool read or write?

6. **Approval boundaries.** File writes, shell execution, network calls, and external data
   sharing differ in risk. *Acceptance question:* which actions auto-run vs. require human
   approval? (Cross-link the approval-boundaries table in
   [`meta/integration.md` §7.4](integration.md).)

7. **Audit logging** for tool calls and state mutations. *Acceptance question:* what is recorded
   when a tool runs or state changes? The *how* is deferred to
   [`meta/observability.md`](observability.md).

**Enforcement is future work.** The mitigations the research reports describe — a semantic
firewall / taint-aware memory, microVM isolation, human-in-the-loop gates — are **roadmap, not
built here**.

### Provenance and references

- CVSS-10 indirect-injection incident; semantic firewall / microVM isolation —
  [[aois-deep-research-claude]] / [[aois-deep-research-gemini]].
- Confused-deputy / approval tiers — [[aois-deep-research-gpt]].
- **MCP specification** — `modelcontextprotocol.io` (the protocol's "syscall layer" definition).
- **MCP security best practices** — `modelcontextprotocol.io/specification/draft/basic/security_best_practices`.
- **NIST AI Risk Management Framework — Generative AI Profile** — `NIST.AI.600-1`.

---

## 4. Summary

- Three tiers: `open` (any hosted model), `sensitive` (trusted frontier providers, no
  retention/training), `secret` (local-only).
- The `secret` tier is the negative-memory floor — never persisted, never sent to hosted models.
- Seven threat categories every future executable spec must address.
- **All of the above is posture/intent. Bootstrap enforces none of it; there is no
  `sensitivity:` field. Enforcement is roadmap work.**
