# @paios/triggers

The **unified trigger seam** (paios [decision D4](../../specs/charter/decisions.md)): one abstraction that turns an external event into an agent wakeup, with **schedule**, **fswatch**, and **webhook** sources behind it. This is the paios thesis in code — external ingress turns the harness into an OS.

It is a dsh **function-plugin** (`name` / `inject` / `apply`) that depends only on dsh's public service seams (`ctx.agents`), never on dsh internals ([hard rule 1](../../AGENTS.md)). Every dsh import is `import type`, so the compiled `lib/` has **zero dsh runtime dependencies** — the only runtime imports are Node built-ins.

## The abstraction

```
TriggerSource.start(rt) ──rt.fire(req)──▶ Waker ──▶ resolve target ──▶ agent.followup(msg)
   schedule │ fswatch │ webhook              via ctx.agents               (drives a full turn)
```

Every source reduces to the same move, proven live in [finding 01](../../specs/findings/01-wakeup-ingress.md): *produce a `UserMessage` and wake the target agent*. A source never touches `ctx.agents` itself — it only calls `rt.fire(...)`; the **waker** owns resolving the target and the wake mechanics. That keeps sources trivial to write and unit-test, and keeps the wake policy in one place.

### Core types (`src/types.ts`)

| Type | Role |
|---|---|
| `TriggerSource` | `{ kind, start(rt) }` — one ingress; `start` returns an optional disposer for its resource (timer/watcher/server). |
| `TriggerRuntime` | Handed to `start`: `fire(req)`, `log(...)`, `signal` (aborted on unload). |
| `FireRequest` | `{ text, note? }` — the wake framing plus an optional provenance note for logs. |
| `Waker` | `(sourceKind, req) => number` — resolves the target, wakes idle ones, returns the count. |
| `WakeTarget` | `{ sessionId? }` — pin a resident by id, or (omitted) wake all idle roots. |
| `AgentsView` | The minimal `ctx.agents` subset the waker needs (real `AgentRegistry` is a superset). |

### Wake mechanics (`src/wake.ts`, `src/message.ts`)

- **Target resolution** — a configured `sessionId` pins the declarative resident deterministically ([finding 03](../../specs/findings/03-resume.md)); otherwise every root agent is a candidate.
- **Idle-gated** — only agents with `status === 'idle'` are woken, matching dsh's own `schedule/` ([finding 02](../../specs/findings/02-schedule-jobs.md)). A running agent already has an open turn.
- **Attribution for free** — the message `source.plugin` is `paios-${kind}`, which the stock web UI renders as *"Context injection — paios-schedule"* ([finding 04](../../specs/findings/04-ui-surface.md)). No custom UI needed.
- **Plain-data message** — a hand-built `UserMessage` literal with a `randomUUID()` id (finding 01); no dsh factory import.

## Usage

Install into a profile by composing the plugin with a `config` block (bundle entry or `--patch` overlay). Cordis passes `config` as `apply`'s second argument.

```yaml
# Wake the declarative resident on three kinds of event.
- insert:
    - id: paios-triggers
      name: '@paios/triggers'
      config:
        target:
          sessionId: session-0644b400-0b8f-4417-b403-7a67c5783f17  # omit → all idle roots
        schedule:
          everyMs: 60000                 # host wall-clock cadence
        fswatch:
          path: ./web-site-workspace/trigger-inbox
        webhook:
          port: 3099
          token: <shared-secret>         # optional; required as x-paios-token or ?token=
```

Each source key accepts a single object **or an array** for multiple instances of that kind.

### Sources

- **`schedule`** (`{ everyMs, text? }`) — a host-owned fixed-rate timer. This is the *host* scheduling path from finding 02 (sub-5-min, host-created, wakes a specific resident regardless of conversation) — deliberately **not** dsh's `schedule/`, which serves conversational, agent-authored, ≥5-min reminders and which a resident composes directly.
- **`fswatch`** (`{ path, text?, debounceMs? }`) — `fs.watch` on a file or directory; fires (debounced) on any change. The simplest external ingress and the easiest to demo.
- **`webhook`** (`{ port, host?, path?, token?, text? }`) — a **loopback-only** HTTP listener; a POST to `path` fires the trigger. The future seam for Telegram / mail / calendar ingress. Binds `127.0.0.1` by default and **rejects any non-loopback host at construction** ([hard rule 4](../../AGENTS.md)). When no `text` is configured, the POST body becomes the wake framing (capped at 64 KiB). Defenses:
  - **Token is header-only** (`x-paios-token`) — never a query param, so the secret can't leak into URLs or logs.
  - **CSRF guard** — a cross-site request (`Sec-Fetch-Site: cross-site`, which a browser sets and a page can't forge) is refused `403`. This blocks a malicious web page from POSTing to `127.0.0.1` even when no token is set; non-browser callers (curl, scripts, services) send no such header and are unaffected.

## Design notes

- **Triggered payloads are untrusted input.** A webhook body and an fswatch filename are attacker-influenceable. The fswatch source keeps the changed filename in the log note only — never in the agent-facing text — so it can't inject instructions; the webhook body *is* the delivered message by design, gated by loopback + the CSRF guard + the optional token. Treat any wake framing derived from external input as data the resident must not blindly obey; keep the standing goal and system prompt the source of authority.
- **Keep triggered actions workspace-relative.** A wake that drives an out-of-workspace write forces coarse `danger-full-access` escalation (findings 00/01). Frame triggered work to stay inside the resident's cwd, or configure explicit sandbox write-roots.
- **`followup` vs `send`.** The waker uses `followup` (one wake = one new turn), the clean default. Interrupting an already-running turn (`send(msg, 'next-step', true)`) is intentionally out of scope — triggers wait for idle.
- **Optional budget gate.** When [`@paios/budget`](../budget/README.md) is composed, the waker consults its `paiosBudget` gate (resolved lazily by name, like `@paios/resident`'s `agentPresets` lookup) **only after there is an idle agent to actually wake** — so a no-op firing never spends budget — and a refusal skips the `followup` entirely (no turn). When the service is absent, every firing is allowed (unchanged behavior). Configure the service name with `budgetService` (default `paiosBudget`).
- **Testability.** The waker and all three sources are defined against the minimal interfaces in `types.ts`, so the unit tests drive them with plain fakes (fake `AgentsView`, fake `TriggerRuntime`) and a real loopback server / tmp dir — no live dsh required.

## Build & test

```sh
pnpm --filter @paios/triggers build       # tsc → lib/
pnpm typecheck                            # root + this package
pnpm test                                 # vitest (seam + all three sources)
```

## Known limitations / deferred

- **At-least-once, not exactly-once.** The `schedule` timer is in-process; a process restart re-arms it fresh (no durable catch-up like dsh's `schedule/`). A reboot-surviving cadence (systemd timer / cron feeding the webhook) is Phase 4.
- **Budget guard is a separate plugin.** Bounding aggregate turns/tokens across firings lives in [`@paios/budget`](../budget/README.md) (decision D8), consulted through the optional gate above. Without it composed, the waker fires unconditionally when idle.
- **Generic attribution only.** The UI shows the source plugin name, not which schedule/rule fired. Rich trigger provenance is a later-phase nice-to-have (finding 04).
