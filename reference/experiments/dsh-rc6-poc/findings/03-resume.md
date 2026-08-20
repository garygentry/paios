# Finding 03 — residency across restart

- **Question (wedge Q3):** How is a long-lived agent kept alive and resumed? Where is identity pinned, and does `resume()` restore memory?
- **Verdict:** **The residency mechanism is the declarative `agent-loop` `config.agents` array** — not the web app (which never resumes at boot) and not a hand-rolled supervisor. Declaring a resident with a stable `sessionId`/`resumeSessionId` makes the agent **live and idle at boot on a headless server with no browser**, with its full event-sourced memory restored. Empirically proven end to end. This is the POC residency mechanism.
- **Verified against:** `@deepseek-ai/dsh@0.1.0-rc.6` (`dsh-agent`, `dsh-agent-loop`, `dsh-host-apiproxy`, `dsh-session-persistence-jsonl`, `dsh-goal` — installed source); empirical kill/restart on this box.
- **Date:** 2026-08-15

## The empirical test (browser closed, no client connected)

Kill `dsh --profile web` outright, restart, observe live agents from a read-only host probe ([`lister.js`](../../spikes/03-resume/lister.js)) — server log only, no browser:

| Config (no client) | boot | t+3s | t+10s |
|---|---|---|---|
| lister only | `0 agents` | `0` | **`0` — never appears** |
| lister + resident `agent-loop` config | `0` | **`session-0644b400… idle events=377`** | **same** |

- **Web app has no boot resident.** With no client, a prior session's agent *never* comes live. (An agent appearing "a few seconds after boot" in earlier runs was the **browser** reconnecting through the tunnel and opening the session.)
- **Declarative resident works.** The [`resident.overlay.yml`](../../spikes/03-resume/resident.overlay.yml) entry brought `session-0644b400` live at boot with **`events=377` — full history restored** — no browser, no `agent-loop/config-start-failed`. The `boot: 0` → `agent/created` gap is just the loop's *async* resume (`prepare` + persistence load) publishing right after the synchronous boot snapshot.

## The residency mechanism (verified in installed source)

`@deepseek-ai/dsh-agent-loop` `Config.agents` (`lib/index.js` ~961) — each entry is `AgentOptions` + `{ id, sessionId?, cwd?, resumeSessionId? }`. The `AgentLoop` constructor (~1004) starts them at boot:

- **`resumeSessionId`** → strict resume of that persisted session (what we tested; fails loudly via `agent-loop/config-start-failed` if absent).
- **`sessionId`** (stable, no `resumeSessionId`) → **resume-or-create**: resumes materialized history if present, else creates fresh. *This is the ideal resident primitive* — "remounts resume its materialized history, while first use creates it fresh."
- neither → fresh session with a random id; both together → rejected at load (mutually exclusive).

Config-created agents are **owned by the loop fiber** — no handle to manage, torn down with the loop. The base bundle ships `agent-loop` with `agents: []` (comment: *"The base stays empty… Web creates sessions on client request"*), so residency is a deliberate overlay we add.

Working overlay (patches the existing `agent-loop` entry):

```yaml
- id: agent-loop
  config:
    agents:
      - id: resident
        sessionId: <stable-id>        # resume-or-create; or resumeSessionId for strict resume
        provider: openai-codex
        model: gpt-5.3-codex-spark
```

Requires `sessionPersistence` present (it is, in base) for the resume branch; otherwise the loop does an in-memory `create`.

## Where identity & memory live on disk

- Session log: `$DSH_HOME/sessions/<cwd-slug>/session-<id>/session.jsonl.zstd` — append-only JSONL as checksummed Zstandard frames (backend `dsh-session-persistence-jsonl`). Our resident: `~/.dsh/sessions/--home-gary-workspace-paios-web-site-workspace--/session-0644b400…/`.
- Session index: `$DSH_HOME/storages/session_projcache.json` (`dsh-session-projection-cache`) — identity (`createdAt`, `cwd`), stats, checkpointed on `turn/end` + disposal.
- **Identity is pinned by the `sessionId` in the `agent-loop` config**, mapped to that on-disk log. Same id in → same agent/memory back.

## What survives vs. what's lost

- **Restored:** the **entire conversation/memory** — the session's constructor seed on resume *is its full stored log*; LLM history is re-derived (`deriveMessages()`), never stored separately. Our test confirmed `events=377` on the resumed resident. A `request/header` with reason `resume` marks the new loop instance.
- **Durable but needs re-arming:** a **goal**'s phase (`active/paused/blocked/complete`) is durable (`goal/change` events, folded on resume), but its *activation* (process-local continuation eligibility) is **never persisted** — `goals.resume(agent, ref)` must re-arm it for the goal-round-driver to auto-continue. Relevant to a resident driven by a standing goal (Phase 3). `dsh-goal` is composed in the web profile by default.
- **Terminated, not continued:** a turn interrupted by a crash. Cold recovery closes the orphaned `turn/start` with a synthetic `turn/end { reason: { kind: 'interrupted' } }` — the torn turn is preserved and balanced, not lost or resumed. (Verified from persistence.md + backend contract; a live mid-turn-kill test is a reasonable Phase 3 hardening check, not a blocker — the recovery path is the default backend's documented behavior.)
- **Process-local, re-armed not restored:** timers/continuation drivers (schedule runtime, goal-round-driver) re-arm on session-start; they aren't in the log.

## Pending schedule across restart (the deferred spike-02 test)

Mechanism-verified, cross-referenced to [finding 02](./02-schedule-jobs.md): schedules are durable `schedule/change` events in the session log, re-folded on resume; overdue one-shots fire, `every` records advance to their latest occurrence. Since (a) resume restores the full log (proven here) and (b) schedule folds from that log (finding 02), a pending schedule **will** survive restart and fire once the resumed agent is idle. A live end-to-end test needs `@deepseek-ai/dsh-schedule` composed into the resident profile (it isn't by default) and a model-authored schedule; that naturally belongs to **Phase 3 assembly**, where the resident profile is built.

## Chosen residency mechanism + rationale

**Declarative `agent-loop` config resident with a stable `sessionId` (resume-or-create).** Rationale:
- **No supervisor code.** The loop fiber owns startup/teardown; we don't manage handles or write a resume loop. (A host-plugin `ctx.agents.resume()` in `apply()` also works but makes *us* own the lifecycle — avoid unless we need it.)
- **Headless, browser-independent** — proven: live at boot with no client, which is exactly what triggers (spike 01/02) require to have something to wake.
- **Stable identity, durable memory** — one fixed `sessionId` = the same resident with full history across reboots.
- **Composes with the wakeup thesis:** spike 01 proved a host plugin wakes an *idle live* agent; this proves a config resident *is* an idle live agent at boot with no human. Together they are the Phase-3 resident: `profiles/` overlay = base web + resident `agent-loop` entry + `@paios/triggers` + (optionally) `@deepseek-ai/dsh-schedule` + a standing goal.

## Implications for the POC / `@paios/triggers`

- **Phase 3 residency is settled:** a `profiles/resident.yml` overlay declaring one `agent-loop` resident (stable `sessionId`, `cwd` = the resident workspace) + `@paios/triggers`. No custom supervisor needed for the POC. (systemd user unit in Phase 4 just keeps the *process* alive across reboots; the resident agent inside is the config entry.)
- **Standing goal:** set via `ctx.goals`/`goal` tool; durable, but the resident's boot sequence must **re-arm** the goal's activation after resume for autonomous continuation — note for Phase 3.
- **Trigger targeting:** `@paios/triggers` resolves the resident by its known stable `sessionId` via `ctx.agents.get(id)` and calls `send({wakeup})`/`followup` — deterministic, no guessing which agent.
- **Crash safety is adequate:** killed mid-turn → interrupted turn balanced on recovery; memory intact. Good enough for an unattended resident; revisit exactly-once concerns (schedule at-least-once, finding 02) in Phase 4.

## Dead ends / notes

- `kill … $(pgrep …); nohup pnpm dsh … &` as a single line is flaky here (empty `pgrep` makes `kill` error; occasional stale/again-truncated logs). Kill and launch as **separate** commands; verify port free between.
- Overriding the `agent-loop` config via `--patch` (`- id: agent-loop` + `config:`) cleanly replaces its config — confirmed with `--dump-config` before booting. Coexists fine with the web app: `ensureSession` returns the already-live resident when a browser later opens the same id.
