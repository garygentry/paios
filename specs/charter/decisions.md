# Decisions — 2026-08-15

Recorded from the repo-setup interview. These turn the charter's open choices into commitments; revisit only with a written reason here.

| # | Decision | Choice | Rationale |
|---|---|---|---|
| D1 | Repo shape | **pnpm monorepo**, `packages/*` for paios plugins, `spikes/` for throwaways, `profiles/` for dsh profile yaml | Mirrors dsh's own grain so our plugins feel native; workspace ceremony is cheap. |
| D2 | dsh dependency | **Exact-pinned npm dep** `@deepseek-ai/dsh@0.1.0-rc.6` (verified on npm `latest` 2026-08-15). Local checkout `~/workspace/deepseek-harness` is **read-only reference** for docs/source-diving, never a build dep | Reproducibility; the charter's "pin the version" rule. Note: the local checkout is at rc.5 — slightly behind npm. |
| D3 | First move | **Spikes first.** `packages/` stays empty until the poc-wedge open questions are answered in `specs/findings/` | The findings are the real deliverable; designing the plugin around unconfirmed seams is the main rework risk. |
| D4 | Trigger design | **Unified trigger seam**: one `TriggerSource → send({wakeup})` abstraction in `@paios/triggers`, with **schedule, webhook, and file-watch** sources behind it | The seam *is* the paios thesis (external ingress turns harness into OS); three sources from day one keeps the abstraction honest. |
| D5 | Model provider | **Codex subscription** via community plugin [`WSL043/dsh-codex-subscription`](https://github.com/WSL043/dsh-codex-subscription), pinned at commit `e056db5` (2026-08-15). Provider kept **config-swappable**; fallback is DeepSeek API or a local OpenAI-compatible endpoint | Cheapest capable brain using an existing subscription. See risks below. |
| D6 | Runtime | **This box, foreground first**: `dsh --profile web` run manually while spiking; graduate to a **systemd user unit** once wake-and-act works. Web UI on loopback only | Fastest iteration loop; restart-survival gets its own spike before we automate residency. |
| D7 | Naming | **`@paios/*`** npm scope, private, never published | Short, matches repo name. |

## D5 risk notes (Codex subscription provider)

- Community plugin, tiny (3 stars), targets exactly our pinned dsh rc.6. It OAuth-logs into ChatGPT, stores credentials locally, exposes Codex models in dsh's model selector with quota/reset display. Configured via Settings → Codex Subscription; installed via `dsh plugin` on Linux.
- Sits on **two moving targets**: the ChatGPT Codex backend and pre-1.0 dsh. Expect breakage on either side's updates.
- Using a ChatGPT subscription through a third-party harness is **gray-area under OpenAI's terms** — accepted knowingly for a personal POC.
- An autonomous resident that wakes on timers **burns subscription quota unattended** — a per-wake budget guard is on the roadmap (Phase 4) before always-on residency.
- Because provider is pure config in dsh, a fallback swap costs nothing in our code.

## Phase 3 deviations (2026-08-16 — recorded per finding 05)

These change commitments the Phase-3 kickoff plan had locked; the reasons are in
[`specs/findings/05-resident-poc.md`](../findings/05-resident-poc.md).

| Was locked | Now | Why |
|---|---|---|
| `@paios/triggers` only | **+ a second package, `@paios/resident`** | A declarative `agent-loop` resident joins no agent preset, so in a preset-roster deployment it boots with **zero tools** and can't act. `@paios/resident` mounts a preset via the public `ctx.agentPresets.mount` seam (no dsh fork). Residency needs two seams: wake (`triggers`) and act (`resident`). |
| Standing goal = persona **+** a real `dsh-goal` goal at bootstrap | Persona carries it; the **`dsh-goal` goal is a one-time web-UI action** | `create_goal` rejects a trigger-driven turn (*"requires a direct human turn on a top-level agent"*). The durable persona is the standing directive; the `dsh-goal` goal is bootstrapped once through the UI. |
| Resident id via `sessionId` (resume-or-create, "self-contained") | **`resumeSessionId` (strict) + create-once + graceful SIGTERM** | Resume-or-create is broken for a config resident: on restart its resume fails and it falls to `create`, colliding with the on-disk log (`adoptLivePrefix` id collision) — the woken turn silently aborts. Strict resume works; it needs the session created once first, and a SIGTERM stop so the log flushes. |
| (new) Resident toolset | A **repo-owned preset** `profiles/presets/paios-resident/` (trimmed `standard`, no persona row), installed to `$DSH_HOME/.agent-presets/` | Gives the resident exactly the tools it needs while keeping the standing-directive persona (a shipped preset's own persona would shadow it). |

## D8 — Per-wake budget guard (2026-08-16, Phase 4 — settled with the user)

The gating Phase-4 item (D5 quota risk; a runaway heartbeat blew context + burned quota once, finding 05 §6). Settled via `AskUserQuestion`, all four the recommended option:

| Question | Choice | Consequence |
|---|---|---|
| **What to bound** | **Both tokens + rate** | A rolling **token budget** (Σ input+output vs a cap) tracks real quota cost; a **rate cap** (max N firings/window) is cheap insurance that holds even when a provider reports no usage. |
| **Window** | **Rolling window** (e.g. per hour) | Self-healing: over-budget now → allowed again as spend/firings age out of the window, matching how the subscription quota itself resets. No manual intervention to resume. |
| **On exceed** | **Skip the wake + log a visible line** | The waker refuses the firing before it drives a turn (`[paios-budget] skipped … wake — <reason>`); the resident stays alive and auto-resumes next window. A manual `reset()` also re-allows. No pause/notify surface for the POC. |
| **Home & scope** | **New `@paios/budget` plugin; accountant covers ALL turns, enforced at the waker** | `@paios/budget` subscribes to the `session/event` firehose and accounts **every** turn (trigger firings *and* autonomous goal rounds) into the ledger, then `provide`s a `paiosBudget` gate the `@paios/triggers` waker consults before firing. **Enforcement is waker-local** — only trigger firings can be *refused*; an in-flight goal round still runs but its tokens *count*, shrinking the unguarded gap to one goal round. Documented caveat, finding 06. |

Mechanics: token usage rides `assistant/message.usage` (`{inputTokens, outputTokens}`) on the per-session event log, surfaced to plugins on the `ctx` `session/event` post-commit firehose (scope-filtered; filter by `session.id`). The gate is a cordis service (`ctx.provide('paiosBudget', …)` / `ctx.get('paiosBudget')`), the same public-seam pattern `@paios/resident` uses for `agentPresets` — no dsh internals. Existing `maxTokens` (per-turn output) and `maxGoalRounds` (per-goal) bound neither aggregate cost across wakes; that gap is what this fills.
