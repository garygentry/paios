# spikes/

Throwaway experiments answering the open questions in [`specs/charter/poc-wedge.md`](../specs/charter/poc-wedge.md). Ground rules:

- **Throwaway means throwaway.** Nothing here is ever imported by `packages/`. Ugly code is fine; wrong conclusions are not.
- **The finding is the artifact.** A spike is *done* when its question is answered in `specs/findings/NN-<slug>.md` — not when the code runs.
- Run TypeScript spikes with `pnpm tsx spikes/NN-<slug>/<file>.ts` from the repo root (dsh is a root dependency). Some spikes are just "run dsh, poke it, read source" — no code needed.
- Every finding records the dsh version it was verified against (`0.1.0-rc.6` unless bumped).
- Spikes run in order — 00 is a prerequisite for all others. 01–04 map to poc-wedge questions 1–4; question 5 (model) was resolved by decision D5.

| Spike | Question |
|---|---|
| [`00-baseline/`](./00-baseline/) | Does pinned dsh + the Codex subscription provider run at all on this box? |
| [`01-wakeup-ingress/`](./01-wakeup-ingress/) | Can an external event, via a host plugin, `send({wakeup})` an idle agent? (wedge Q1+Q2) |
| [`02-schedule-jobs/`](./02-schedule-jobs/) | Are `schedule/` and `jobs/` wired to *drive* agent turns, or lower-level plumbing? |
| [`03-resume/`](./03-resume/) | Does a resident agent survive a process restart with memory and identity intact? |
| [`04-ui-surface/`](./04-ui-surface/) | Does the stock web UI adequately show/steer an event-woken resident? |
