# paios — Charter

> **Status:** charter decided, repo scaffolded, pre-spike. Setup decisions are in [`decisions.md`](./decisions.md); the live plan is in the repo-root [`ROADMAP.md`](../../ROADMAP.md) and current state in [`HANDOFF.md`](../../HANDOFF.md). High-level intent for another agent (or human) to pick up and build an experimental proof of concept. This folder deliberately does **not** specify implementation detail — it frames the premise, records what we learned about the chosen foundation, and points at the primary sources.

## The premise

Build a **personal AI OS**: a general-purpose agent that *lives on a particular machine* — durable, sandboxed, able to act on its own and extend itself — reached through a web UI that is **homed to that server**. Not a chatbot you open and prompt, but a resident that persists across restarts, holds goals, and can be woken by a timer or an external event to do work.

The long-term shape is a fleet: one resident agent OS per machine, with a separate presence/federation layer (tailnet + a phone-reachable surface) tying them together. This charter is about the **per-machine kernel + resident agent** — the hard, interesting core.

## The bet: build on DeepSeek Harness (`dsh`)

Rather than roll our own agent kernel, we build on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh`) — an open-source (MIT), plugin-based agent harness whose architecture is, almost literally, an "agent OS." The reasoning and the caveats are in [`architecture-notes.md`](./architecture-notes.md). The one-line version:

- `dsh` is a **microkernel** (Cordis) where *everything is a plugin*, the agent **runs host-local** with the browser as a thin client, sessions are **durable and event-sourced**, and it already ships the resident-process primitives an "OS" needs — a durable per-agent **inbox with wakeup routing**, **`schedule/`** and **`jobs/`** seams, durable **goals**, a capability-secured **syscall surface** (shell / fs / subprocess / terminal / lsp / mcp) under a **sandbox** (Landlock), **multi-agent/subagents**, and **runtime self-extension** (an agent can define and run its own plugins).
- We are early adopters of a **pre-1.0 dev preview** with explicit breaking changes. That is the primary risk, and it shapes the build strategy below.

## What we are NOT doing here

- Not forking or modifying `dsh` internals. We compose it and extend it through its plugin seams.
- Not building the cross-host federation layer yet (that's the tailnet/presence layer, out of scope for the POC).
- Not over-specifying. This charter should survive contact with a moving upstream.

## Build strategy (the one durable rule)

**Keep our OS layer as our own plugins behind a thin seam we control.** Upstream churn should re-plumb *under* us, not rewrite our product. Anything that is "paios" — external triggers, orchestration policy, the personal/opinionated behavior — lives in our packages that depend on `dsh`'s stable-ish service seams (`ctx.agents`, the inbox `send({wakeup})` path, `schedule`/`jobs`), never on its concrete internals.

## POC north star

A single resident agent on one box that a **timer or an external event wakes to act on a standing goal**, viewed through the server-homed web UI. If that feels real, the thesis holds. The concrete first wedge and its open questions are in [`poc-wedge.md`](./poc-wedge.md).

## This folder

| File | What it holds |
|---|---|
| [`README.md`](./README.md) | This charter — premise, the bet, strategy, north star. |
| [`architecture-notes.md`](./architecture-notes.md) | What we learned about `dsh`'s architecture and why it fits (and where it doesn't). |
| [`references.md`](./references.md) | Pointers into the `dsh` repo/docs, install notes, and the verified CLI facts. |
| [`poc-wedge.md`](./poc-wedge.md) | The first experimental POC to build, kept high-level, with the open questions to resolve first. |
| [`decisions.md`](./decisions.md) | Setup decisions recorded 2026-08-15 — repo shape, pinned versions, trigger seam, model provider, runtime. |
