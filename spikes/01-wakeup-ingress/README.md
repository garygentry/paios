# Spike 01 — wakeup + external ingress

**Question (wedge Q1+Q2):** what exactly can wake an idle agent today? Confirm the `Agent.send({ ... wakeup })` / inbox path works *from a host plugin, outside any turn* — i.e. that an external event can be turned into a wakeup.

## Method

1. Read first (paths under `~/workspace/deepseek-harness/`, note: checkout is rc.5, npm is rc.6 — verify against installed `node_modules` where they differ):
   - `docs/subsystems/core.md` — `Agent` handle, inbox, `send`/wakeup, the `followup`/`steer`/`inject` aliases
   - `docs/agent-lifecycle.md` — how work flows and wakes the driver
   - `docs/cordis-tutorial/` + `docs/cookbook/adding-a-package.md` — minimal host plugin shape
2. Write a throwaway host plugin that, ~30s after boot (plain `setTimeout` — no schedule/ yet), resolves an idle agent via `ctx.agents` and calls `send({wakeup})` with a small task ("append the current time to /tmp/paios-spike.txt" or similar).
3. Watch in the web UI: does the idle agent wake, run a turn, and act — with no human prompt?

## Exit criterion

`specs/findings/01-wakeup-ingress.md`: the exact send/wakeup API signature that works, how an agent is resolved/addressed from a host plugin, whether wakeup drives a full turn or needs more plumbing, and the implications for the `@paios/triggers` seam design.

## Guardrail

If this requires patching dsh internals rather than a plugin, stop — that's a charter-level red flag. Check GitHub Discussions/Discord for an existing external-trigger pattern before working around it.
