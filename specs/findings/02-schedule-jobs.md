# Finding 02 — schedule/ and jobs/ reality

- **Question:** Are dsh's `schedule/` and `jobs/` packages wired to *drive an agent turn* (agent wakes on a timer and acts), or are they lower-level plumbing we must connect ourselves via the spike-01 wakeup path?
- **Verdict:**
  - **`schedule/` drives turns** — via the **exact spike-01 `followup()` wakeup path**, durably (session log) and idle-gated. But it is **session-local, agent-authored (model tools only, no host service), ≥5-min for recurring, and NOT composed in the default web profile** — a resident must explicitly add the package.
  - **`jobs/` is plumbing, not a scheduler** — a background-job runtime for long-running *tools* (observe/cancel/wait + model completion notices). It is composed in the web profile, but it is not a timer/trigger source.
- **Verified against:** `@deepseek-ai/dsh-schedule@0.1.0-rc.6`, `@deepseek-ai/dsh-jobs@0.1.0-rc.6` / `dsh-jobs-local` / `dsh-tool-jobs` — by tracing installed source, plus `--dump-config` on our web profile; delivery mechanism grounded in the empirical `followup` proof from [finding 01](./01-wakeup-ingress.md).
- **Date:** 2026-08-15

## `schedule/` — how it actually fires (verified in installed source)

`packages/schedule` ships a per-agent `ScheduleRuntime` timer owner. The delivery loop (`driveOnce`, `lib/index.js` ~795–870) is, verbatim in mechanism:

1. `waitForIdle()` races `agent.whenIdle()` — it only dispatches when the agent is **fully idle**.
2. `agent.runMaintenance(() => …)` — claims the between-turns maintenance phase (throws `_busy` if a turn/another maintenance owns the agent → it re-arms via `waitForIdle`).
3. Inside maintenance: `createUserMessage({ content:[{type:'text',text: <reminder framing>}], source:{ kind:'plugin', plugin:'schedule' } })` → **`agent.followup(message)`** → append a durable `schedule/change` `dispatch` event → flush the persistence barrier.

So `schedule/` **is an instance of the paios thesis pattern**: a plugin turning a timer into `followup()`. It even uses the **same `source:{kind:'plugin'}` message shape** our spike-01 waker used — confirming that approach is idiomatic. It never `steer()`s or interrupts a running turn.

**Shape & limits (from source):**
- Rules: `after` (positive-int seconds, **no floor beyond > 0**), `at` (absolute RFC-3339/local+tz), `every` (fixed-rate, **≥300 s floor**, anchor-aligned).
- Created/managed **only by the model** through `schedule_create` / `schedule_list` / `schedule_delete` tools. The package "deliberately exposes no public Schedule service or mutable database" — there is **no host-side API to create a schedule from a plugin**.
- **Session-local delivery** (`deliveryMode: 'session-local'`): fires only while the original session has a live root agent. No external notification channel, no cold-session scheduler.
- Delivery is **best-effort at-least-once**: a crash between `followup` admission and the durable dispatch append can repeat a reminder.

**Restart behavior:** schedules are durable as `schedule/change` events in the session log; `ScheduleRuntime` folds them from `session.events` (from `seedLength`) on load. On restart **+ session resume**: cold sessions do nothing until reopened; reopening reconstructs timers and makes past targets **overdue** — overdue one-shots fire first (one turn at a time), each overdue `every` contributes only its *latest* due occurrence (missed intervals are skipped, not replayed). Actual cross-process survival therefore reduces to **session persistence**, which spike 03 verifies end to end.

**Not on by default (important):** `--dump-config` on our web profile shows **no `dsh-schedule`**; it is not a dependency of `dsh-base` or `dsh-web-app`. The resident profile must add it explicitly (same mechanism as the Codex plugin: `dsh plugin --profile <p> add @deepseek-ai/dsh-schedule`, or a bundle/patch entry).

## `jobs/` — background-job runtime (composed, but not a trigger)

`jobs/` (`ctx.jobs`, impl `jobs-local`) is "one owner-isolated background-job protocol for observation, cancellation, waiting, and completion notices" for **long-running tools**; `tool-jobs` surfaces job control + completion notices to the model. Composed in the web profile (`id: jobs`, `tool-jobs`, `ui-jobs` present in the dump; `jobs-local` uses a `scheduledDelayMillis: 10000` completion-poll). It is turn/tool-scoped: a tool spawns a job, and its completion notice can wake the model — a *secondary* wake source, but not a wall-clock timer or external-ingress seam. Not the basis for the schedule TriggerSource.

## Recommended design for the `schedule` TriggerSource

Two layers, because the two needs are genuinely different:

1. **Conversational reminders ("remind me in 20 min / every hour")** — *delegate to dsh `schedule/`*. Compose `@deepseek-ai/dsh-schedule` into the resident profile and let the agent author reminders via its tools. These already drive turns via `followup`, persist in the session log, and survive resume — **zero paios code**. This is the honest home for user-facing, agent-authored, ≥5-min, session-local reminders.
2. **Host/external-driven schedule triggers** — *build on the raw spike-01 wakeup path*. dsh `schedule/` cannot serve: sub-5-min cadence, cron/calendar expressions, schedules created **without a model tool call**, cross-session or always-on wall-clock cadence, or "wake this specific resident regardless of conversation." The paios `schedule` TriggerSource is: a host timer (in-process interval, or better a real cron/systemd timer for reboot-survival) → resolve the resident agent via `ctx.agents` → `agent.send(msg,'next-turn',true)` / `followup`. Optionally borrow `schedule/`'s durable-fold pattern for persistence, but the trigger seam is ours.

**D4 validation:** the unified `TriggerSource → send({wakeup})` abstraction is confirmed sound — dsh's own `schedule/` is literally that pattern (a plugin doing `followup`). `@paios/triggers` owns host-driven scheduling on the wakeup path and exposes dsh `schedule/` to the resident for conversational reminders by composing the package. `webhook` and `fswatch` sources have no dsh equivalent and are pure spike-01-path plugins.

## Dead ends / notes

- No live schedule-fire test was run here: the delivery path is verified by reading installed rc.6 source (not just the README), and the `followup` half is already empirically proven in finding 01. The live "schedule survives a process restart and fires on resume" test belongs to — and is folded into — **spike 03 (resume)**, where session persistence is the actual subject.
- `dsh-schedule` is present in `node_modules` (transitive) but absent from the composed profile — installed ≠ composed. Always check `--dump-config`, not just `node_modules`, when reasoning about what a profile can do.
