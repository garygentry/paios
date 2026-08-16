# packages/

The `@paios/*` plugin packages. Unblocked once findings 01–04 landed (D3); build began in Phase 2.

- **[`@paios/triggers`](./triggers/)** ✅ — the unified trigger seam (D4): a `TriggerSource → resolve via ctx.agents → followup()` abstraction with three sources behind it. All three demonstrably wake the idle resident (see [`triggers/demo/`](./triggers/demo/)); 16 unit tests cover the seam. See its [README](./triggers/README.md) for the abstraction.
  - `schedule` — host-owned wall-clock cadence (the host path from finding 02; dsh's own `schedule/` covers conversational reminders and is composed separately)
  - `webhook` — loopback-only HTTP listener; the future seam for Telegram/mail/calendar ingress
  - `fswatch` — watched directory/file; simplest manual trigger and demo

Rules for anything that lands here: `@paios/*` scope, private, ESM, strict TS, depends only on dsh's stable-ish service seams (`ctx.agents`, inbox `send({wakeup})`, `schedule`/`jobs`) — never on dsh internals, never a fork.
