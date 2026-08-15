# Architecture notes — why `dsh` fits a personal AI OS

These are learnings from reading the `dsh` source and docs (repo checked out locally at `~/workspace/deepseek-harness`, npm `@deepseek-ai/dsh`, version `0.1.0-rc.6` as of 2026-08). Treat every specific as "true at rc.6, verify against the version you build on" — this is a fast-moving preview.

## The core mental model

**`dsh` is a host-local agent kernel with a thin browser client.** The agent runs on the machine where the code/files live; the web UI is a *view*, not the agent. There is no "point one agent at a remote repo" — to act on a machine, a `dsh` runs on that machine.

- `dsh --profile web` composes **one flat tree in one process**: host runtime + an API gateway + client bundles. The browser parses a boot manifest from *that* server and binds its RPC **Connection** to *that* server's `/api`. One page → one Connection → one core.
- Profiles (`web`, `headless`, `tui`, or custom) are **boot configs** — ordered plugin/patch stacks under `$DSH_HOME/profiles`. Recomposing a deployment is a yaml/patch edit.

## Why this reads as an "OS," not a chatbot

The package surface (`packages/*`) looks like a kernel + userland:

- **Microkernel:** built on [Cordis](https://github.com/cordiverse/cordis) — a service/DI kernel with lifecycle, hot-reload (HMR), and capability seams. *Everything is a plugin.*
- **Persistence / memory:** `session/` is an **append-only, event-sourced log** — the single source of truth; agents can be `resume()`d. `goal/` adds **durable, revisioned objectives** with phases (`active | paused | blocked | complete`). `storage/`, `spill/` back it.
- **Resident-process primitives (the part that makes "living agent" credible):**
  - Every agent owns a durable **`inbox`** — "the only queue," FIFO. `Agent.send()` exposes **target + wakeup routing**: work can arrive and *wake an idle agent*. `followup`/`steer`/`inject` are preset aliases.
  - **`schedule/`** and **`jobs/`** package groups — the seams for timed/background activation.
  - Between-turn **maintenance tasks** (e.g. compaction runs as agent maintenance while public status stays idle).
- **Syscall surface (the agent's userland):** `shell/`, `subprocess/`, `terminal/`, `fs/`, `lsp/`, `code-runtime/`, `mcp/`. External tools via **MCP**.
- **Security model:** `sandbox/` (Linux **Landlock** — confirmed active on the target kernel), `guard/`, `identity/`, `credentials/` (secrets kept as *references* to env-var names, resolved per operation — hot credential rotation), plus an **approval** subsystem.
- **Process model / multi-agent:** `subagent/` — subagents including **resident/continuable** children and an **ACP** variant; parent/child ownership, `reportFrom` (a child can wake its parent), authorized `interrupt`. Spawning, IPC, and signals.
- **Self-extension:** `extensions/` + a **dynamic Cordis runner** — an agent can **define and run its own plugins at runtime**. An OS whose resident process can extend the OS.
- **Remote-agent protocol:** `acp/` (Agent Client Protocol) + `subagent-acp` — the natural wire if we ever federate cores.

## The transport / gateway seam (how UI talks to the agent)

The web transport is split cleanly across packages: a transport-agnostic **API gateway** (`ctx.apiProxy`, `dsh-host-apiproxy`), a dumb **webserver** carrier (`ctx.webServer`), a **connection** binding that owns `/api`, and a **client-modules** registry that composes browser plugin bundles into a boot graph served at `/plugins/<id>/client.js`. The gateway is a **typed RPC** (`@Remote` methods, "Typert"): an `Agent` parameter becomes an `agentId` wire field resolved against the host's agent registry.

Why this matters for us: the seams are **swappable and plugin-shaped**. `agent-loop` is explicitly swappable; agents come from a **factory provider** (`ctx.agents.setFactory`); the gateway is transport-agnostic. This is what lets us add "paios" behavior as plugins rather than patches.

## Single-host by design (a known boundary)

One web pane = one host. There is no host-picker / connection-list / federation concept. Multi-agent is *within* a host. If we ever want "many machines, one pane," the blessed path is a **host-side aggregator** that presents remote cores' agents through the local `ctx.agents` seam (likely over ACP) — not a client-side hack (the `--trusted-host` browser fence exists specifically to block cross-origin `/api` calls). **Out of scope for the POC**; noted so we don't design against it.

## Where the "OS" story is a stretch (honest caveats)

1. **Pre-1.0, breaking changes promised.** Biggest practical risk. Pin versions; isolate our code behind a thin seam.
2. **Autonomy bones ≠ autonomy product.** `schedule`/`jobs`/inbox-wakeup are *internal* plumbing. **External event ingress** — webhooks, file watches, mail, calendars → wake agent → act — is the thing that turns "harness" into "OS," and it's the part we build. How much is real today vs. must-build is the #1 open question (see `poc-wedge.md`).
3. **Product grain is interactive/coding-ish.** Defaults and UI center on interactive sessions, not a swarm of background daemons. We build with the architectural grain, slightly against the product grain.
4. **The brain is remote.** It's an API client; a "resident" agent's cognition lives at a provider unless pointed at a local OpenAI-compatible endpoint (llama.cpp / vLLM / Ollama), which it supports. Escape hatch for a self-contained OS, at a capability cost.
5. **Single-operator.** No real auth/multi-tenant. Fine for *personal*; the browser endpoint is unauthenticated (reach it over SSH tunnel or an authenticated proxy, never bind `0.0.0.0` raw).

## Net judgment

The architecture fit is strong — arguably one of the better open foundations for a personal AI OS, because the kernel, persistence, sandbox, scheduling, multi-agent, and self-extension already exist and are composable. The risk is **maturity, not design**. Build to learn and prototype now; keep our layer thin and swappable so upstream churn doesn't rewrite us.
