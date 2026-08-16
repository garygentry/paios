# plans/

Forward-looking work plans and **session-kickoff prompts** for the next chunk of work — one file per phase or focused effort.

How this differs from the neighbours (so nothing gets restated three times):

| Doc | Answers |
|---|---|
| [`ROADMAP.md`](../ROADMAP.md) | The whole phase plan, all phases, terse. |
| [`HANDOFF.md`](../HANDOFF.md) | Where we are **right now** + the immediate next action. |
| `plans/*` | **How to run the next phase**: the detailed approach + a paste-ready kickoff prompt to start a fresh session on it. |
| [`specs/findings/`](../specs/findings/) | The **answers** a phase produced (written when it's done). |

A plan is spent once its phase is complete and its finding is written; leave the file as a record (append a "superseded / done" note rather than deleting), and point `HANDOFF.md` at the next one.

Each plan doubles as a session prompt: open a new session on it with `pnpm dsh` (or paste its body) — it orients, states the task, and lists exit criteria.
