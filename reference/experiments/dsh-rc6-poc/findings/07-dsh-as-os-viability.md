# Finding 07 — dsh as a foundation for a bespoke agentic OS (viability & architecture)

- **Question:** Stepping back from the resident wedge: is **dsh a viable core engine** for a highly customized, bespoke agentic OS — taking advantage of its composability, flexibility, and UI — and if so, **what architecture** should a bespoke system take on top of it?
- **Verdict:** **GO, with eyes open.** dsh is architecturally a *kernel*, not a chatbot: ~186 packages, in which **every capability — including the entire web UI — is a cordis plugin registered on a named `ctx.*` service seam.** All four load-bearing dimensions (multi-agent, UI-as-platform, custom tools/integrations, durable state) are **first-class, seam-based capabilities**, not afterthoughts. The bet is sound. The real cost is not "will we hit a wall and have to fork" (six spikes, zero forks) — it is **seam-archaeology on an under-documented, pre-1.0, single-vendor surface**: the capability exists, but finding and pinning the right seam has been the expensive part every time.
- **Basis:** synthesis of findings 00–06 (what we *proved*) + a read-only survey of the installed `@deepseek-ai/dsh@0.1.0-rc.6` package surface (what the *seams evidence*). No new spikes (per the evaluation scope chosen with the user). Claims are tagged **[proved]** (we ran it), **[seam]** (the service/seam is present and documented in-package but we did not exercise it), or **[inferred]**.
- **Date:** 2026-08-16

---

## 1. The core insight — dsh is a microkernel, and the UI is part of it

The single most important architectural fact, and the one that most upgrades the viability case: **dsh is not a monolith with a plugin API bolted on.** It is ~186 small packages, and the base system itself is assembled by composing them. The taxonomy speaks for itself:

- **~20 `dsh-tool-*`** — every model-facing tool (bash, fs, goal, todo, web, skill, subagent, workflow…) is an independent plugin registering on `ctx.tools`.
- **~40 `dsh-client-ui-*`** — every UI *surface* (conversation, sidebar, settings, goal, jobs, plan, tool, trajectory, workflow-run, theme, slots…) is an independent plugin. **The browser runs its own cordis Loader.**
- **Capability seams as services** — `ctx.agents`, `ctx.subagents`, `ctx.workflowEngine`, `ctx.tools`, `ctx.storage`, `ctx.sessionQuery`, `ctx.tokenMeter`, `ctx.spillStore`, `ctx.approval`, `ctx.agentPresets`, `ctx.sessions`, the `session/event` firehose — each a named, swappable service with a public contract.
- **Policy split from mechanism** — `dsh-*-policy` / `dsh-*-local` pairs everywhere (sandbox, spill, session-checkpoint, fs-observation): the abstract seam ships separately from a concrete backend, so you replace the backend without touching callers.

This is the property a bespoke build actually needs. You are not extending an app; you are **composing a kernel** — adding, replacing, or removing services exactly as dsh's own base profile does. Our three `@paios/*` plugins (`triggers`, `resident`, `budget`) are the same shape as dsh's own packages and touch **zero internals** — the mechanism is proven [proved, F01–F06].

---

## 2. Dimension-by-dimension assessment

### 2.1 Durable agent kernel + event-driven ingress + governance + observability — **PROVED, strong**

The wedge already exercised the load-bearing kernel seams end-to-end:

| Capability | Seam | Evidence |
|---|---|---|
| Host long-lived agents; resume with full memory at boot | `agent-loop` config + `dsh-session-persistence` | [proved] F03, F05 |
| Wake on time + external events → real action | trigger seam → `agent.followup` | [proved] F01, F02, F06 |
| Bound cost/quota (the OS "cgroups") | `session/event` + `ctx.provide` gate | [proved] F06 |
| Trace / replay / inspect everything | durable session log + `session/event` firehose; **`ctx.sessionQuery` (SQLite FTS5)** | [proved] F03/F06; [seam] |

**Read:** this is a genuine kernel. The event-sourced session log + the `session/event` firehose give observability and time-travel most bespoke stacks never get for free. Governance (F06) demonstrated the seam surface is rich enough to insert cross-cutting policy without forking.

### 2.2 Multi-agent / orchestration — **[seam] first-class; the "OS vs. assistant" question resolves YES**

dsh has a real process model beyond one agent:

- **`ctx.subagents`** (`dsh-subagent`) — "named-provider registry for delegating to child agents", with in-process **spawn** and **fork** drivers. Delegation is a service, not a hack.
- **Inter-agent control** (`dsh-tool-subagent-control`) — globally named `send_message`, `interrupt_agent`, `list_agents` over subagent continuations. Agents can *address and steer each other*.
- **`ctx.workflowEngine`** (`dsh-workflow`) — a workflow capability seam with a run vocabulary and `workflow/*` events; `dsh-tool-workflow` runs a JS orchestration script over it. This is **deterministic multi-step orchestration** as a native primitive (the same shape as this harness's own Workflow tool).
- **Remote hosts** (`dsh-api-gateway`, `dsh-api-remotes`) — "Typert Remote Host dispatcher" + "Remote BFF assembly and Host Agent/Session lookup" — the blessed path to **federation across machines** (the charter's ACP note, made concrete).

**Read:** the ingredients for a real OS process model — spawn, address, interrupt, orchestrate, and federate — are all present as seams. **Unproven by us**: coordination patterns at scale, failure/backpressure semantics, and whether `ctx.subagents` composes cleanly with a *declarative resident* (recall F05: the config resident needed `@paios/resident` to get tools — subagents may have an analogous gap). This is the #1 spike to run if/when we commit.

### 2.3 UI as a platform — **[seam] genuinely a platform, not a fixed frontend** (the biggest upgrade to the case)

The stock-UI-sufficient conclusion of F04 undersold what is actually here:

- **`dsh-client-ui-slots`** — "Slot registry pure core: SlotMap declaration merging, single register composition API… renderer install seam." The UI is a **slot system**: surfaces register into named slots.
- **`dsh-client-web-react`** — `createSlotRenderer`, `SessionProvider`, snapshot-selector bridge. React glue over the slot core.
- **`dsh-client-modules`** — a client module system whose browser half is "the lazy-CJS module table the vendored cordis Loader consumes", exposing a **`webPlugins` service**. **The frontend is itself a cordis plugin composition.**
- **`dsh-brand`** (branding), **`dsh-client-ui-theme`** (theming), **`dsh-client-hmr`** (hot-reload), **`dsh-client-ui-primitives`** (zero-cordis React atoms to build on).
- **`dsh-client-ui-cordis`** — a `cordis_define` tool row with a run/stop switch: the model can define/mount plugins from the UI at runtime.

**Read:** you can add bespoke panels, replace stock surfaces, rebrand, and theme **as client plugins registering into slots** — the same composition model as the backend, with HMR. For a "highly customized bespoke system" that named UI as a core reason, this is close to ideal. **Unproven by us**: authoring a custom client plugin end-to-end (the React/slot DX, the build/bundle story via `dsh-client-modules`, and how much is documented vs. source-dived). Given the client is React + a vendored cordis Loader, expect real front-end build complexity.

### 2.4 Custom tools & integrations — **[seam] low-friction tools; MCP is the integration superpower**

- **`ctx.tools`** (`dsh-tools`, "tool registry and execution pipeline") — a custom tool is a plugin registering on it; ~20 shipped examples to mirror. Authoring is clearly a trodden path.
- **`dsh-mcp-client`** — "connects to MCP servers and registers their tools on `ctx.tools`." This is the decisive integration on-ramp: **the entire MCP ecosystem (Telegram, mail, calendar, GitHub, DBs, browsers…) mounts as tools with no bespoke code.** The webhook source (F06) is the *inbound* seam; MCP is the *outbound/bidirectional* one.
- **`ctx.approval`** (`dsh-user-approval`) — "one-shot permission decisions… fail-closed by default" — a real HITL/approval seam for governing tool authority.
- **`dsh-skill`** — an agent-skill provider registry (a skills layer akin to this harness's own skills).
- **`dsh-tool-cordis`** — "inspect the live runtime, mount and dispose model-written plugins": the agent can **write and mount its own plugins at runtime** — self-extension, a genuinely OS-like capability (to be sandboxed deliberately).

**Read:** custom tools are cheap; integrations are largely free via MCP; approval/HITL is a first-class seam. **Unproven by us**: authoring one custom tool with a rich result card + approval flow; MCP client stability under the pinned rc.

### 2.5 Durable knowledge / memory / state — **[seam] a real state layer; RAG is BYO**

- **`ctx.storage`** (`dsh-storage`) — "named backend registry plus mounted data-form facilities"; backends are pluggable (**`dsh-storage-json`** shipped; a DB backend is just another plugin).
- **`ctx.storage.domain`** (`dsh-storage-domain`) — "schema-validated, event-emitting KV domains over storage backends." This is the important one: **typed, evented, persistent state domains** — the "app data" layer of an OS, with change events you can react to.
- **`ctx.sessionQuery`** (`dsh-session-query-sqlite`) — "SQLite FTS5 search" over session history: durable, full-text-queryable conversational memory out of the box.
- **`ctx.tokenMeter`**, **`ctx.spillStore`** — replay-aware token metering and oversized-content offload; supporting memory-management primitives.

**Read:** structured, schema-validated, evented, queryable state is a first-class seam — better than most bespoke stacks start with. **Gap:** no native vector store / semantic memory. The path is a storage-domain backend over a vector DB, or a vector DB via MCP. **Unproven by us**: everything here is seam-evidenced only.

---

## 3. The meta-risks (these, not "will we have to fork," decide the bet)

1. **Seam-archaeology on an under-documented surface — the dominant, recurring cost.** Every spike found a load-bearing seam the docs did not advertise: preset-mount for a config resident's tools (F05), strict-`resumeSessionId` vs. broken resume-or-create (F05), the `session/event` usage firehose (F06) — and, caught in *this* survey, **a native `ctx.tokenMeter` we didn't know existed while hand-rolling its job in F06.** The capability was always there; the expense was locating it. Budget every new capability as *research + build*, not just build. **Mitigation:** treat the installed source as the spec (it is accurate; the checkout lags at rc.5), keep the `specs/findings` + `references.md` seam-index discipline, and prefer reading `*.d.ts` module docs first.
2. **Pre-1.0, single-vendor foundation.** `0.1.0-rc.6`, exact-pinned (D2), moving fast. The seam contracts we depend on can shift between rc bumps, and we have **not yet run the upgrade drill** — so churn cost is unquantified. The whole engine is one vendor's pre-1.0 project. **Mitigation:** pins are law (AGENTS.md); the upgrade drill is now the highest-value remaining Phase-4 task *for the viability question specifically*.
3. **Provider dependency (D5).** The Codex-subscription plugin is a community, 3-star, gray-area-of-ToS bridge on two moving targets. But because the provider is pure config and `dsh-llm` is adapter-based, **swap cost is ~zero in our code** — this is a low-severity risk carried knowingly.
4. **Front-end build complexity.** The UI platform is powerful but is React + a vendored cordis Loader + a bespoke client module system. Custom UI will carry real front-end build/DX weight; it is not "drop in an HTML file."

**Not risks (retired):** "we'll have to fork" (6 spikes, 0 forks); "it can't do X" — for all four dimensions the seam exists; "it's a toy" — 186 packages, event-sourced core, SQLite query, sandbox/approval, federation.

---

## 4. Recommended architecture for a bespoke OS on dsh

The layering that falls out of the above — **dsh as microkernel, `@paios/*` as the OS personality:**

```
┌─ Bespoke UI ─ @paios/ui-* client plugins → dsh slot registry (webPlugins), themed/branded
├─ Personality ─ @paios/* host plugins: triggers (ingress) · resident (residency) · budget (governance)
│                 + future: orchestrator (ctx.subagents/workflowEngine) · memory (ctx.storage.domain)
├─ Integrations ─ MCP servers via dsh-mcp-client (Telegram/mail/calendar/APIs) + webhook/fswatch ingress
├─ ── dsh kernel seams (NEVER forked) ──
│     ctx.agents · ctx.subagents · ctx.workflowEngine · ctx.tools · ctx.storage(.domain)
│     ctx.sessionQuery · ctx.approval · ctx.tokenMeter · session/event · sandbox/approval
└─ Provider ─ dsh-llm adapter (Codex sub · DeepSeek · any OpenAI-compatible) — pure config
```

**Principles (carry forward from AGENTS.md, now validated):** all behavior in `@paios/*` plugins on public seams, never dsh internals; pins are law; sandbox + approval always on; UI loopback only; a capability isn't done until its seam is written up in `specs/findings`. **Add one:** before building any capability, *first search the installed package surface for an existing seam* — the token-meter lesson.

---

## 5. What would change the verdict (the spikes we did NOT run — explicit open questions)

Each is a bounded spike against a *named seam*, should we commit:

| # | Open question | Seam to exercise | Why it matters |
|---|---|---|---|
| A | Do declarative residents + subagents/workflows compose? Coordination, failure, backpressure at scale? | `ctx.subagents`, `ctx.workflowEngine` | Decides the real "OS" ceiling; F05 warns config agents have hidden gaps |
| B | Can we author a bespoke UI panel end-to-end (slot register, build, HMR)? What's the DX? | `dsh-client-ui-slots`, `webPlugins`, `dsh-brand` | The user-named priority; front-end build weight is the unknown |
| C | Author one custom tool (rich result card + approval) + mount one real MCP integration | `ctx.tools`, `ctx.approval`, `dsh-mcp-client` | The app + integration model, hands-on |
| D | Stand up a `ctx.storage.domain` + `ctx.sessionQuery` memory; assess RAG-by-MCP | `ctx.storage.domain`, `ctx.sessionQuery` | The state/knowledge layer, and the one real gap (vector/RAG) |
| E | **Run the upgrade drill** — bump the pin one rc, measure seam churn | — | Quantifies meta-risk #2; highest-value for the *bet*, not any feature |

**Recommended order if we proceed:** E (cheap, de-risks the whole bet) → A (resolves the OS-vs-assistant ceiling) → B/C/D by whichever dimension leads the bespoke product.

---

## 6. Bottom line

**dsh is a viable — and unusually well-matched — foundation for a bespoke agentic OS.** Its composability is not a feature but its architecture: a microkernel of ~186 swappable services, with multi-agent orchestration, a plugin-based extensible UI, an MCP-fed integration surface, and a typed evented state layer all present as first-class seams, and a governance/observability story (event-sourced sessions, sandbox, approval, budget) that most bespoke stacks never achieve. Six spikes moved zero lines of dsh. The residual risk is **not capability but maturity**: an under-documented, pre-1.0, single-vendor surface whose real cost is seam-discovery and upgrade churn — both *manageable with discipline we already practice* (findings-as-seam-index, exact pins, an upgrade drill). Proceed; make the upgrade drill and the multi-agent spike the next gates.
