# Observability Stance

**Status: PLANNED — nothing is built in bootstrap.**

This document records the lightweight audit/observability plan for future executable capabilities of PAI-OS. It is the single canonical home for this posture (REQ-OBS-02). No logging is implemented in bootstrap; this is the plan that future executable specs must satisfy.

---

## Intent

At personal scale, the goal is a lightweight audit trail — not enterprise telemetry. A Markdown log or JSONL append-file suffices. The aim is enough context to answer: *what did the agent do, on whose behalf, and with what effect?*

---

## Audit-Event Checklist

For any future executable capability, each invocation should record:

1. **Model called** — which model ID handled the request (e.g. `claude-sonnet-4-6`).
2. **Context sent** — the prompt / messages passed to the model (or a content-addressed hash if size is prohibitive).
3. **Tools exposed** — the tool schemas made available to the model for that call.
4. **Tool calls executed** — which tools actually ran, with their inputs and outputs.
5. **Files changed** — any files created, modified, or deleted as a side effect.
6. **Memory read / written** — which vault notes were read or written during the session.
7. **Approvals requested or bypassed** — human-in-the-loop checkpoints that fired or were skipped, per the approval boundaries in `meta/integration.md`.

---

## Log Format

Markdown or JSONL. At personal scale, a per-session append file is proportionate — no streaming pipeline, no telemetry backend. JSONL is preferred when records need to be queried; Markdown is acceptable for human-readable journals.

---

## Not Enforced in Bootstrap

Bootstrap builds no logging. This checklist is the stated plan referenced by:

- `meta/spec-addendum.md` — the audit-logging dimension future specs must address.
- `meta/security-posture.md` — the threat model's audit category (threat 7: inadequate logging).

Future phases that add executable capabilities must implement a record for each of the seven events above.

---

## Provenance

Grounded in trace / eval tooling patterns from [[aois-deep-research-claude]], [[aois-deep-research-gpt]], and the NIST AI Risk Management Framework Generative AI Profile (NIST.AI.600-1).
