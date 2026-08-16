# @paios/resident

Joins a declarative `agent-loop` **config resident** to an agent **preset**, so a
timer/event-woken resident actually has tools to act with. The companion to
[`@paios/triggers`](../triggers/README.md): triggers *wake* the resident,
`@paios/resident` makes sure the woken agent can *do* something.

## Why this exists

In a **preset-roster deployment** (the stock dsh `web` profile is one), every
model-facing tool lives *inside* an agent-preset composition — not the host
layer. A browser session joins a preset through the api-proxy, which calls
`agentPresets.mount(agentCtx, id)` in the agent-factory `setup`. A declarative
`agent-loop` resident ([finding 03](../../specs/findings/03-resume.md)) is
created by the loop fiber and **never takes that path**, so it boots with an
**empty tool layer** and can't act on a wake — it will even claim to have written
files it never touched. Full write-up: [finding 05](../../specs/findings/05-resident-poc.md).

## What it does

On `agent/created`, for the target resident that has not already joined a preset,
it calls the public `ctx.agentPresets.mount(agent.ctx, preset)` seam — the same
one the api-proxy uses for browser sessions.

```yaml
- insert:
    - id: paios-resident
      name: '@paios/resident'
      config:
        preset: paios-resident      # a preset id the roster can discover
        sessionId: session-…         # pin to the resident; omit → any preset-less agent
```

The preset must be discoverable by the roster. The CLI hard-overrides
`agent-presets.roots` to the shipped root, so a **user-root** preset is the
reliable path: drop it in `$DSH_HOME/.agent-presets/<id>/` (this repo keeps the
source under `profiles/presets/` and copies it there).

## Design notes

- **Register on the plain ctx, not an `inject` child scope.** `agent/created` is
  dispatched on a scoped *agent carrier*; only a listener whose scope is an
  ancestor receives it. The plugin resolves `agentPresets` lazily with
  `ctx.get(...)` inside the listener instead.
- **Idempotent + contained.** Guarded by `composedPreset` (browser sessions have
  already joined by the time the event fires, so they're skipped); a mount
  failure is logged, never thrown.
- **No dsh runtime import.** Every type is a local minimal interface; the real
  `Context` / `Agent` / `AgentPresets` are structural supersets.

## Build & test

```sh
pnpm --filter @paios/resident build
pnpm typecheck
pnpm test
```
