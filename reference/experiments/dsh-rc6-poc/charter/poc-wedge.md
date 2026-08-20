# POC wedge — the first thing to build

**Kept deliberately high-level.** The point is to test one thesis cheaply, not to design the product. Pick this up, resolve the open questions first, then build the smallest thing that answers them.

## Thesis under test

> A general-purpose agent can *live* on one machine — hold a standing goal, be **woken by a timer or an external event** to act on it, persist across restarts — and be operated through a web UI **homed to that server**.

If a resident agent woken by something *other than a human prompt* feels real and useful, the foundation holds and we invest further. If it's awkward or fights the framework, we learn that now.

## Success looks like

1. A single resident `dsh` agent on one box, configured with a standing goal / instructions.
2. It is **woken without a human prompt** — by a schedule (e.g. "every morning") and/or an external event (e.g. a webhook or a watched file/inbox) — and takes a real action (writes a note, runs a command, sends a message).
3. Its memory/goal **survives a restart** (resume from the durable session).
4. All of it is visible/steerable through the **server-homed web UI**.
5. Our code lives in **our own plugin package(s)** depending on `dsh` seams — not a fork.

Explicitly **out of scope** for this wedge: multi-host / one-pane federation, phone/tailnet presence layer, auth hardening, multi-user. Note them, don't build them.

## Resolve these first (spike before committing)

These determine how much is "compose it" vs "build it." Answer them by reading `packages/schedule`, `packages/jobs`, `docs/subsystems/core.md`, and `docs/subsystems/subagent.md`, plus a throwaway spike:

1. **Wakeup reality:** what exactly can wake an idle agent today? Confirm the `Agent.send({ ... wakeup })` / inbox path, and whether `schedule/` and `jobs/` are wired to *drive* an agent turn or are lower-level plumbing we must connect.
2. **External ingress:** is there any built-in external trigger (webhook, file-watch, cron-like) that lands in an agent's inbox, or do we write a small **host plugin** that turns an external event into `send({wakeup})`? (Assume we write it; confirm the seam.)
3. **Residency across restart:** how is a long-lived agent kept alive and resumed — a `continuable` subagent, a config-declared agent in a profile, or a supervisor we run? Confirm the durable-session `resume()` path and where the agent's identity is pinned.
4. **Operating surface:** does the stock web UI adequately show/steer a resident, event-woken agent, or do we need a small **client plugin** for a "resident dashboard"? Prefer stock UI for the POC.
5. **Model choice:** provider for the POC (DeepSeek API is simplest; a local OpenAI-compatible endpoint if self-contained residency matters). Not blocking — pick the easy path first.

## Rough build shape (not a spec)

- **One host, persistent process.** Run `dsh` under a systemd user unit or tmux so the resident survives disconnects/reboots. Web UI on loopback, reached via SSH tunnel (or tailnet) — never a raw LAN bind.
- **A `paios` plugin package** (our seam) that: registers whatever external trigger(s) we choose, and on fire does `send({wakeup})` into the resident agent's inbox with the task; plus any schedule entry. This is the whole "OS layer" for the POC — keep it tiny.
- **A standing goal** via `goal/` (or just seeded instructions if goals are heavier than needed for a first pass).
- **Verification:** trigger it (wait for the timer / hit the webhook / touch the file), watch the agent wake and act in the UI, restart the process, confirm it resumes with memory intact.

## Guardrails for whoever builds this

- **Don't fork `dsh`.** Extend via plugins. If you find yourself patching internals, stop and reconsider the seam.
- **Pin the `dsh` version** you build against; record it. Expect breaking changes on upgrade.
- **Keep the sandbox on.** A resident agent that runs commands unattended is exactly the case Landlock/approval exist for; don't disable them for convenience.
- **Ask upstream** (Discussions/Discord) whether external triggers / resident-agent patterns are already in flight before building much — see `references.md`.
- **Write down what you learn** back into this folder (or the repo's docs) — the answers to the open questions above are the real deliverable of the POC, as much as the running demo.
