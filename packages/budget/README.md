# @paios/budget

The **per-wake budget guard** (paios [decision D8](../../specs/charter/decisions.md)): a rolling-window token + rate accountant that lets the waker refuse a trigger firing before it drives a turn, so an always-on resident can't burn subscription quota — or re-blow the context window — unattended.

It exists because of a hard lesson from Phase 3 ([finding 05](../../specs/findings/05-resident-poc.md) §6): an idle resident woken on a timer costs a full LLM turn *every firing*, and a runaway 2-minute heartbeat blew the 128K context window at ~122 wakes. `maxTokens` (per-turn output) and `maxGoalRounds` (per-goal) bound neither aggregate cost across wakes. This plugin fills that gap.

It is a dsh **function-plugin** (`name` / `apply`) that depends only on dsh's public service seams — the `session/event` firehose and `ctx.provide` — never on dsh internals ([hard rule 1](../../AGENTS.md)). Like `@paios/resident`, every type it reads is a local minimal interface, so the compiled `lib/` has **zero dsh imports** (runtime *or* type).

## The design

```
                 session/event firehose                 ctx.provide('paiosBudget', gate)
  every turn ───(assistant/message.usage)──▶ BudgetLedger ◀──tryConsume()── @paios/triggers waker
  (trigger-driven AND autonomous goal rounds)   (rolling window)              (before followup)
```

Two independent streams feed one rolling-window ledger:

- **Accounting — every turn.** The post-commit `session/event` feed delivers each appended session event; `assistant/message` carries the step's `usage`. We count **billed input + output** (`inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`) — dsh's counts are disjoint, and `cacheReadTokens` (the replayed history) dominates a resident turn and is the exact quantity that blew the context window at ~122 wakes. Counting only uncached input+output would undercount ~25× (observed live: 337 uncached vs 8704 cache-read) and the token cap would never bite. Summing across steps and turns — trigger firings **and** autonomous goal rounds — makes the ledger reflect *real* spend. Filtered to the resident's `sessionId` so browser sessions don't count.
- **Enforcement — at the waker.** The plugin `provide`s a `paiosBudget` gate (the same public-seam pattern `@paios/resident` uses for `agentPresets`). The `@paios/triggers` waker looks it up lazily and calls `tryConsume(kind)` **only when a firing is about to wake an idle agent**. Past either cap the gate refuses, the waker skips the `followup`, and no turn starts.

**Two bounds, on purpose** ([decision D8](../../specs/charter/decisions.md)):

| Bound | What it caps | Why |
|---|---|---|
| **Token budget** (`maxTokens`) | billed-input+output tokens per window | Tracks the real quota cost (incl. cache-read, the replayed history). |
| **Rate cap** (`maxWakes`) | firings per window | Cheap insurance that holds even when a provider reports *no* token usage. |

The window is **rolling** and self-healing: over-budget now → allowed again as spend/firings age out, matching how the subscription quota itself resets. A firing gates on *already-accumulated* spend — a firing's own cost can't be known before it runs — so once a cap is crossed the *next* firing is refused. `reset()` re-allows immediately, independent of the clock.

### The goal-round caveat

Enforcement is **waker-local**: only trigger firings can be *refused*. An in-flight autonomous goal round still runs — but its tokens **are** accounted, so it counts against the next firing's budget. The unguarded gap is thus at most one goal round, not unbounded. (A stricter `agent/pre-step` veto could gate goal rounds too; D8 chose the waker chokepoint for the POC.)

## Usage

Compose the plugin with a `config` block (bundle entry or `--patch` overlay); cordis passes `config` as `apply`'s second argument. Place it alongside `@paios/triggers` — the waker finds the `paiosBudget` service by name.

```yaml
- insert:
    - id: paios-budget
      name: '@paios/budget'
      config:
        sessionId: session-1922b5c7-…   # account only this resident's turns (omit → all sessions)
        windowMs: 3600000               # 1-hour rolling window
        maxWakes: 12                    # ≤12 firings/hour (safe on its own)
        maxTokens: 800000               # quota-cost backstop (omit → no token cap)
    - id: paios-triggers
      name: '@paios/triggers'
      config: { target: { sessionId: session-1922b5c7-… }, schedule: { everyMs: 600000 } }
```

| Key | Meaning | Default |
|---|---|---|
| `windowMs` | Rolling window length (ms). | `3600000` (1 h) |
| `maxWakes` | Max firings per window. Omit → no rate cap. | `12` |
| `maxTokens` | Max billed-input+output tokens per window. Omit → no token cap. | *(unset)* |
| `sessionId` | Account only this session's turns. Omit → all sessions. | *(unset)* |
| `serviceName` | Cordis service name the gate is provided under. | `paiosBudget` |

Defaults are **safe for always-on** even with no token cap: `maxWakes: 12`/hour bounds cost to ≤12 turns/hour regardless of token reporting.

## The gate contract

`@paios/triggers` consults the gate through the minimal shape it defines itself (`WakeGate`); this package's provided service satisfies it structurally:

```ts
interface BudgetGate {
  /** Consume one firing of `sourceKind`: decide, log a refusal, record when allowed. */
  tryConsume(sourceKind: string): { allowed: boolean; reason?: string }
}
```

When the service is **absent**, the waker allows every firing (original behavior) — the guard is purely additive.

## On exceed

The firing is **skipped** and a visible line is logged (decision D8) — no pause, no notify surface for the POC:

```
[paios-budget] skipped schedule wake — over rate cap (12/12 wakes in 3600s window)
[paios-budget] skipped webhook wake — over token budget (812934/800000 tokens in 3600s window)
```

The resident stays alive and resumes firing on its own as the window rolls off.

## Build & test

```sh
pnpm --filter @paios/budget build   # tsc → lib/
pnpm typecheck                      # root + this package
pnpm test                           # vitest (pure ledger + plugin wiring)
```

The `BudgetLedger` is a pure class with an injectable clock, so the unit tests drive window roll-off, both caps, and reset deterministically; the plugin tests drive `apply` with a fake ctx (feed `session/event`s, then exercise the provided gate).

## Known limitations / deferred

- **Waker-local enforcement.** Autonomous goal rounds are *accounted* but cannot be *refused* mid-flight (see the caveat above).
- **Provider usage reporting.** The token cap depends on the adapter populating `assistant/message.usage`; if it reports none, only the rate cap guards (which is why both exist).
- **In-process window.** The rolling window lives in memory; a process restart clears it (a restart is itself a natural reset). A durable, reboot-surviving quota ledger is a later-phase concern.
