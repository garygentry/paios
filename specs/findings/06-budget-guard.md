# Finding 06 — per-wake budget guard

- **Question (wedge Phase 4, the gating item):** Can an always-on resident be bounded so a trigger firing can't burn subscription quota — or re-blow the context window — unattended, as `@paios/*` plugins + config, no dsh fork? A runaway 2-min heartbeat already blew the 128K window at ~122 wakes and burned quota (finding 05 §6); `maxTokens` (per-turn output) and `maxGoalRounds` (per-goal) bound neither aggregate cost across wakes.
- **Verdict:** **Yes.** A new `@paios/budget` plugin accounts **every** turn's tokens through the public `session/event` firehose into a rolling-window ledger, and provides a `paiosBudget` gate the `@paios/triggers` waker consults before firing. Past either a **token** or a **rate** cap, a firing is **refused before it drives a turn**; the window self-heals as spend/firings age out. **Demonstrated live on both caps** (rate: refused at 2/2, re-allowed after roll-off; token: refused at 38502/5000). No dsh internals touched — the gate rides `ctx.provide`/`ctx.get`, the same public seam `@paios/resident` uses for `agentPresets`.
- **Verified against:** `@deepseek-ai/dsh@0.1.0-rc.6` (`dsh-session` `session/event` + `assistant/message.usage`, `dsh-llm` `TokenUsage`, cordis `Context.provide/get`), codex-subscription provider; live on this box, resident `session-1922b5c7`.
- **Date:** 2026-08-16
- **Decision:** [D8](../charter/decisions.md#d8--per-wake-budget-guard-2026-08-16-phase-4--settled-with-the-user) (settled with the user; all four the recommended option).

## What was built (all `@paios/*` + config, no dsh fork)

- **`@paios/budget`** (new package) — a dsh function-plugin with a pure, framework-decoupled heart:
  - **`BudgetLedger`** (`src/ledger.ts`) — a rolling-window accountant with an injectable clock. Two caps: a **token budget** (`maxTokens`) and a **rate cap** (`maxWakes`), each optional. `record(tokens)` folds a turn's spend in; `tryConsume()` gates a firing on *already-accumulated* spend (a firing's own cost can't be known before it runs) and records the firing against the rate cap when allowed; `reset()` clears the window; the clock is the only source of time, so the unit tests drive roll-off deterministically.
  - **`apply`** (`src/index.ts`) — subscribes to `ctx.on('session/event', …)` (filtered to the resident's `sessionId`), sums each `assistant/message.usage`, and `ctx.provide('paiosBudget', gate)`. The gate both decides and logs the visible skip line.
- **`@paios/triggers`** — `createWaker(agents, target, gate?)` gained an optional gate, consulted **only after there is an idle agent to actually wake** (a no-op firing spends no budget); a refusal skips the `followup` entirely. `apply` builds the gate from a **lazy** `ctx.get('paiosBudget')` (the service may be provided after triggers' apply, or not at all — absent ⇒ every firing allowed, original behavior).
- **`profiles/resident.yml`** — a `paios-budget` insert alongside `paios-triggers`, production defaults `windowMs: 3600000 / maxWakes: 12 / maxTokens: 800000`.

## What it bounds, and why two caps

| Bound | Caps | Rationale |
|---|---|---|
| **Token budget** (`maxTokens`) | Σ **billed input + output** per window | Tracks the real quota cost. |
| **Rate cap** (`maxWakes`) | firings per window | Cheap insurance that holds even if a provider reports *no* token usage. It alone makes the defaults safe for always-on (≤12 turns/hour regardless of token reporting). |

The window is **rolling** (decision D8): over-budget now → allowed again as spend/firings age out, matching how the subscription quota itself resets — no manual intervention to resume.

### Counting **billed input + output**, not just input+output (surfaced by the live demo)

dsh's `TokenUsage` counts are **disjoint**: `inputTokens` is *uncached* input only; cached input is `cacheReadTokens`/`cacheWriteTokens` (billed input = the sum). Live, a resident step reported `{"inputTokens":337,"outputTokens":23,"cacheReadTokens":8704}` — **cache-read is ~25× the uncached input**, and it *is* the replayed history: the exact quantity that blew the context window at ~122 wakes. Summing only `inputTokens + outputTokens` would undercount real throughput ~25× and the token cap would never bite. So the accountant sums `inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens`. (One demo turn totalled **38502** tokens across its steps — trivially under any input+output-only number, decisively over a realistic cap.)

## Exit criteria — observed

| # | Criterion | Result |
|---|---|---|
| 1 | A firing is bounded: past the budget, a wake is refused before it drives a turn (log line + no new turn), and re-allowed after reset | **Met, live, on both caps.** See the demo below. |
| 2 | Configurable in `profiles/resident.yml`; defaults safe for always-on | **Met.** `windowMs/maxWakes/maxTokens/sessionId/serviceName`; `--dump-config` confirms production `3600000 / 12 / 800000`. Rate cap alone bounds ≤12 turns/hour even with no token reporting. |
| 3 | `@paios/*` only, no fork; `build`/`typecheck`/`test` green from root | **Met.** New `@paios/budget` + a two-line seam in `@paios/triggers`; compiled `lib/` of both has **zero dsh imports** (verified). `pnpm typecheck`/`build`/`test` (**47**) green. |
| 4 | Finding written (design, bound, live demo, goal-round caveat) | **This file.** |

## The live demo (reproducible)

Provision: symlink `@paios/budget` into `~/.dsh/profiles/resident/node_modules/@paios/`, copy `profiles/resident.yml` → the profile's `cordis.patch.yml` (never `pnpm install` — the codex tarball URL is expired, finding 05). Boot `pnpm dsh --profile resident`; drive firings by webhook (deterministic, no dependence on token-usage reporting for the rate proof). Ports loopback only.

**Rate cap** (`maxWakes: 2`, `windowMs: 120000`):

```
[paios-triggers] [webhook] fired → woke 1 agent(s)     # fire 1 (allowed)  → resident-log 73→74
[paios-triggers] [webhook] fired → woke 1 agent(s)     # fire 2 (allowed)  → 74→75
[paios-budget] skipped webhook wake — over rate cap (2/2 wakes in 120s window)   # fire 3, agent IDLE
[paios-triggers] [webhook] fired → woke 0 agent(s)     #   → NO new turn (stays 75)
[paios-triggers] [webhook] fired → woke 1 agent(s)     # fire 4, AFTER window roll-off (re-allowed) → 75→76
```

**Token cap** (`maxTokens: 5000`, `maxWakes: 100`):

```
[paios-triggers] [webhook] fired → woke 1 agent(s)     # fire 1 (allowed), turn spends 38502 tokens → 76→77
[paios-budget] skipped webhook wake — over token budget (38502/5000 tokens in 3600s window)   # fire 2, agent IDLE
[paios-triggers] [webhook] fired → woke 0 agent(s)     #   → NO new turn (stays 77)
```

**Gotcha the demo taught (important for anyone re-running):** the gate is consulted **only when the target is idle** — by design, so a firing against a busy agent (already has an open turn) spends no budget. A too-fast fire lands while the previous turn is still running, returns `woke 0` for the *no-idle* reason with **no** `[paios-budget]` line, and looks like a budget refusal but isn't. Confirm the agent is idle (e.g. the previous turn's `resident-log.md` line has landed) before firing the over-budget wake, or you'll prove nothing. Also: the demo `windowMs` must exceed the wall-clock gap between the test firings, or an early firing ages out before the cap is reached.

## Mechanics worth recording

- **The token-usage seam.** Token accounting rides `assistant/message.usage` on the per-session event log — **not** any `ctx` agent event (`turn/end` carries only `{turn, reason}`; the agent runtime events `agent/status`, `agent/request`, … carry no usage). The plugin-facing surface is the **`session/event`** firehose (`(session, event)`, post-commit, fire-and-forget, scope-filtered). Register on the **plain composition ctx** (an ancestor of the session's scoped carrier) and filter by `session.id` — the same scoping lesson as `@paios/resident`'s `agent/created`.
- **The gate seam.** cordis `ctx.provide(name, value)` / `ctx.get(name)`. `get` is non-strict (returns `undefined` when unprovided), so the waker's lazy lookup is safe whether or not `@paios/budget` is composed and regardless of load order.
- **Enforcement point.** The waker (`createWaker`) is the single chokepoint every trigger firing passes through — `agent.followup(msg)` drives exactly one turn, so refusing before `followup` refuses before any `turn/start`.

## The goal-round-driver caveat (honest scope)

Enforcement is **waker-local**: only **trigger firings** can be *refused*. The goal-round-driver also drives autonomous turns (bounded only by `maxGoalRounds`), and the waker does not see them. But the **accountant does** — every turn's tokens flow through `session/event`, goal rounds included — so an in-flight goal round still **counts** against the next firing's budget; it just can't itself be halted mid-flight. The unguarded gap is therefore **at most one goal round**, not unbounded. A stricter design could veto goal-round steps via the `agent/pre-step` waterfall (it can reject a proposed step), gating goal rounds too; D8 deliberately chose the waker chokepoint for the POC, since the resident's standing behavior lives in the persona and goal rounds are already `maxGoalRounds`-bounded.

## Deferred / future refinements

- **Veto goal rounds too** — an `agent/pre-step` guard would close the one-goal-round gap if autonomous goal drives ever dominate cost.
- **Durable window** — the ledger is in-process; a restart clears it (a restart is itself a natural reset). A reboot-surviving quota ledger (persisted counters) pairs with the Phase-4 systemd unit.
- **Provider usage reporting** — the token cap depends on the adapter populating `usage` (codex does, confirmed live). If a swapped provider reports none, only the rate cap guards — which is exactly why both exist.
- **Native `ctx.tokenMeter` exists** — dsh ships `dsh-token-meter` ("replay-aware token measurement service", surfaced during the finding-07 survey *after* this guard was built). It likely does the accounting this plugin hand-rolls from the `session/event` firehose; worth evaluating as a native replacement for the accountant half (the gate + rolling-window policy would remain ours). A clean example of the "seam-archaeology" meta-risk (finding 07).
- **`reasoningTokens`** — excluded from the sum to avoid double-counting (ambiguous whether it overlaps `outputTokens`); revisit if a reasoning model's accounting proves it disjoint.

## Implications for `@paios/*`

- Residency now needs **three** paios plugins: `@paios/triggers` (wake), `@paios/resident` (act — join a preset), and `@paios/budget` (bound — don't burn quota unattended). All three depend only on public service seams (`ctx.agents`, `ctx.agentPresets`, `session/event` + `ctx.provide`) — no dsh internals; all typecheck against local minimal interfaces with zero dsh runtime imports.
- The budget guard being a *separate* plugin consulted through an optional service keeps `@paios/triggers` unaware of budget policy: no budget plugin ⇒ the waker behaves exactly as before.
