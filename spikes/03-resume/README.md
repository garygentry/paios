# Spike 03 — residency across restart

**Question (wedge Q3):** how is a long-lived agent kept alive and resumed — a `continuable` subagent, a config-declared agent in a profile, or a supervisor we run? Where is the agent's identity pinned, and does `resume()` restore memory?

## Method

1. Read `docs/subsystems/session.md` (event-sourced log), `docs/subsystems/core.md` (creation & `resume`), `docs/subsystems/subagent.md` (resident/continuable children), `docs/subsystems/goal.md` (durable goals).
2. With a session that has real history (reuse spike 01's agent): kill the dsh process outright. Restart `dsh --profile web`. Determine what it takes to get *the same agent* back — same identity, memory intact, goal (if set) still active.
3. Test the unhappy paths: kill mid-turn; kill with a pending schedule entry (ties into spike 02).
4. Decide the residency mechanism for the POC: profile-declared agent vs. supervisor-resumed vs. continuable subagent.

## Exit criterion

`specs/findings/03-resume.md`: the working resume path step-by-step, where identity lives on disk (`$DSH_HOME` layout), what survives vs. what's lost, and the chosen residency mechanism with rationale.
