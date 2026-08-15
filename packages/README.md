# packages/

**Deliberately empty until the spikes are done.** Per [`specs/charter/decisions.md`](../specs/charter/decisions.md) (D3), no plugin package gets designed here until the poc-wedge open questions are answered in [`specs/findings/`](../specs/findings/).

Planned first package, once findings confirm the seams:

- **`@paios/triggers`** — the unified trigger seam (D4): a `TriggerSource → send({wakeup})` abstraction with three sources behind it:
  - `schedule` — cron-ish, leaning on dsh's `schedule/` seam where it's actually wired
  - `webhook` — loopback HTTP listener; the future seam for Telegram/mail/calendar ingress
  - `fswatch` — watched directory/file; simplest manual trigger and demo

Rules for anything that lands here: `@paios/*` scope, private, ESM, strict TS, depends only on dsh's stable-ish service seams (`ctx.agents`, inbox `send({wakeup})`, `schedule`/`jobs`) — never on dsh internals, never a fork.
