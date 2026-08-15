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
