# Spike 02 — schedule/ and jobs/ reality

**Question:** are dsh's `schedule/` and `jobs/` packages wired to *drive an agent turn* (agent wakes on a timer and acts), or are they lower-level plumbing we must connect ourselves via the spike-01 wakeup path?

## Method

1. Read `packages/schedule/schedule/` and `packages/jobs/{jobs,jobs-local,tool-jobs}/` in the checkout — READMEs and source; docs may be thin. `@deepseek-ai/dsh-schedule` describes itself as "agent-scoped durable after/at/fixed-rate reminders over the session event log" — verify what fires when the timer lands: a full agent turn, or just an event?
2. Set a short-interval reminder/schedule entry (via tool call in a session, or config — whatever the package supports) and observe: does the agent wake and act when it fires? Does it fire at all while the agent is idle? After a process restart?
3. Map the division of labor: what `@paios/triggers`' schedule source can delegate to `schedule/` vs. must build on the raw wakeup path.

## Exit criterion

`specs/findings/02-schedule-jobs.md`: verdict per package (drives turns / plumbing only / broken), restart behavior of pending schedules, and the recommended design for the schedule `TriggerSource`.
