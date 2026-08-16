# Plan — Viability gates (session kickoff)

**Status:** ready to execute · **Purpose: close the two gates that decide the dsh-as-agentic-OS bet
and inform the bespoke architecture** — nothing here builds product; the output is two findings that
feed the if/how decision and the recommended architecture in finding 07 §4.

This doubles as the **kickoff prompt for the executing session** — start a session on it and follow
it top to bottom. Verify any "how" against installed `node_modules` (dsh `0.1.0-rc.6`) — the source
is the spec (the reference checkout lags at rc.5).

---

You're in `~/workspace/paios` (branch `reset-dsh`) — a personal AI OS built as `@paios/*` plugins on
DeepSeek Harness (dsh), **never a fork**. The resident wedge is done (findings 01–06). Finding 07
concluded dsh is a **viable microkernel** for a bespoke agentic OS (all four load-bearing dimensions
are first-class `ctx.*` seams), and that the only serious risk is **maturity, not capability**:
seam-archaeology on an under-documented, pre-1.0, single-vendor surface. It named two gates as the
next things to run *for the bet itself* (§5, ordered E→A). This session runs both.

**These are evaluation spikes, not features.** Keep them throwaway under `spikes/` (never imported by
`packages/`; run via `pnpm tsx spikes/...`). Success = a written finding that informs architecture —
not code that ships. Resist scope creep into building the OS.

## Orient first, in this order
1. [`specs/findings/07-dsh-as-os-viability.md`](../specs/findings/07-dsh-as-os-viability.md) — the
   verdict, the **§5 open-questions table** (this session answers rows **E** and **A**), and the
   **§4 recommended architecture** the findings must inform.
2. [`AGENTS.md`](../AGENTS.md) — hard rules: never fork/patch dsh; **pins are law** (the upgrade
   drill is the *sanctioned* pin-bump task); sandbox + approvals stay on; findings discipline.
3. [`HANDOFF.md`](../HANDOFF.md) — current state (resident STOPPED, provisioned, budget guard live).
4. [`specs/findings/05-resident-poc.md`](../specs/findings/05-resident-poc.md) §"two seams" — the
   **config-agent composition gap** pattern (a declarative resident joins no preset → no tools);
   Gate A must check whether subagents/workflows have an analogous gap.

---

## Gate E — Upgrade drill *(do this first; it's cheap and de-risks the whole bet)*

**Question:** how much does the seam surface we depend on churn across one rc bump? This quantifies
the dominant risk (finding 07 meta-risk #2) before we invest further.

**Do:** bump the exact pin `@deepseek-ai/dsh` one rc (rc.6 → rc.7 if published, else the current npm
`latest`; if none newer, record that and pin-bump is a no-op — skip to Gate A). It is a **deliberate
pin task** (AGENTS.md rule 2): bump in root `package.json`, reinstall, and measure what breaks against
(a) our three `@paios/*` plugins (`triggers`, `resident`, `budget`) — `pnpm typecheck`/`build`/`test`
— and (b) the specific seams finding 07 leans on: `session/event` + `assistant/message.usage`,
`ctx.provide`/`get`, `agent-loop` config resident + `resumeSessionId`, `agentPresets.mount`,
`ctx.agents.followup`.

**Logistics gotcha (read before reinstalling):** a real `pnpm install` will try to refetch the
**codex-subscription tarball whose signed URL is expired** (finding 00/05). Plan for it: either
re-acquire the tarball, or run the drill against the **`web`/`headless` profile without the codex
provider** (the seam-churn signal doesn't need codex — any OpenAI-compatible endpoint or a
typecheck/build/test pass suffices). Do **not** let the expired tarball block the measurement.

**Deliverable → `specs/findings/08-upgrade-drill.md`:** what broke and what didn't, per seam; a
**seam-stability verdict** (are our depended-on contracts stable across rc bumps, or churny?); the
churn cost estimate; and whether to advance or hold the pin (record the decision in
`specs/charter/references.md` either way). If nothing broke, say so plainly — that's the strongest
possible signal for the bet.

## Gate A — Multi-agent spike *(resolves the "OS vs. single assistant" ceiling)*

**Question:** does dsh's process model actually compose for *our* deployment — can a resident spawn,
address, and orchestrate other agents on public seams — or does it have a config-agent gap like F05?

**Do:** a throwaway spike under `spikes/0N-multi-agent/` exercising, minimally:
- **`ctx.subagents`** (`dsh-subagent`) — spawn/fork a child agent and get a result back;
  `dsh-tool-subagent-control` (`send_message`/`interrupt_agent`/`list_agents`) for addressing.
- **`ctx.workflowEngine`** (`dsh-workflow`) — run one small JS orchestration script (fan-out →
  join) and observe `workflow/*` events.
- **Compose from a declarative `agent-loop` resident**, not just a browser session — this is where
  F05's hidden gap lived (a config resident joined no preset). **Watch for:** does a config resident
  get subagent/workflow capability, or does it need a `@paios/*` mount step like `@paios/resident`?

Keep it minimal: the goal is to learn the **composition seams, failure/backpressure behavior, and any
config-agent gap** — not to build an orchestrator. One or two agents and one workflow is enough signal.

**Deliverable → `specs/findings/09-multi-agent.md`:** whether the OS process model composes on public
seams from a resident; any config-agent gap (and the `@paios/*` seam that would close it); the
coordination/failure semantics observed; and the **implication for finding 07 §4 architecture** (does
"@paios/orchestrator over ctx.subagents/workflowEngine" hold, and how would it be shaped?).

## Hard rules (compressed — full in AGENTS.md)
Never fork/patch dsh (plugins on public seams only). Pins are law — the Gate E bump is the *one*
sanctioned pin task, recorded in `references.md`. Sandbox + approvals stay on. Web UI loopback only.
Spikes are throwaway, never imported by `packages/`. A gate is done when its finding is written.

## Exit criteria
1. **Finding 08** (upgrade drill) written: per-seam churn + a stability verdict + advance/hold-the-pin
   decision recorded in `references.md`.
2. **Finding 09** (multi-agent) written: does the process model compose from a resident on public
   seams, any config-agent gap, and the architecture implication for finding 07 §4.
3. No dsh fork; if the pin advanced, the workspace is green (`typecheck`/`build`/`test`) on the new
   pin or the bump is reverted with the reason recorded.

## Before ending
- Write findings 08 and 09; fold their conclusions back into finding 07 §5 (mark rows E/A answered)
  and, if they change it, §4 architecture.
- Update [`HANDOFF.md`](../HANDOFF.md) and add a "superseded / done" note here.
- Commit with area prefixes (`spike:` / `charter:` / `roadmap:`).
