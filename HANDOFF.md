# HANDOFF — state of paios

> Update this file whenever meaningful state changes (a spike lands, a decision flips, a phase completes). It is the first thing a new session reads.

**Last updated:** 2026-08-15 (spikes 00–02 complete; dsh bet = GO)

## What this repo is

A **personal AI OS**: a resident agent that lives on this machine — durable, sandboxed, woken by timers/external events, operated through a server-homed web UI — built as **plugins on top of DeepSeek Harness (`dsh`)**, never a fork. Full framing: [`specs/charter/README.md`](./specs/charter/README.md).

## Read order for a fresh session

1. This file
2. [`ROADMAP.md`](./ROADMAP.md) — the phase plan and where we are
3. [`specs/charter/decisions.md`](./specs/charter/decisions.md) — locked setup decisions (D1–D7)
4. The rest of [`specs/charter/`](./specs/charter/) as needed — premise, architecture notes on dsh, references into the dsh docs, the POC wedge
5. The next spike's `README.md` under [`spikes/`](./spikes/)

## Current state

- **Phase 1 in progress (thesis validated).** Spikes 00, 01, 02 done; 03–04 remain.
- **Spike 00 ✅** (2026-08-15): pinned stack boots (`dsh@0.1.0-rc.6`, web profile on `127.0.0.1:3080`, loopback); Codex subscription provider authenticated (device-code), OpenRouter configured as fallback; one interactive turn on `openai-codex/gpt-5.3-codex-spark`; **sandbox/approval gate active**. → [`specs/findings/00-baseline.md`](./specs/findings/00-baseline.md).
- **Spike 01 ✅ — the thesis-critical seam works. GO on the dsh bet** (2026-08-15): a throwaway host plugin resolved an idle agent via `ctx.agents.list()` and called `Agent.followup(...)` from `apply()` (outside any turn); the agent woke, ran a full turn, and wrote `/tmp/paios-spike-01.txt` with the exact wake timestamp — **no human prompt**, **no dsh internals touched**. → [`specs/findings/01-wakeup-ingress.md`](./specs/findings/01-wakeup-ingress.md), plugin in [`spikes/01-wakeup-ingress/`](./spikes/01-wakeup-ingress/).
  - **Wake API (rc.6, verified):** `agent.followup(msg)` (wake + new turn) or `agent.send(msg, 'next-turn', true)` — positional, not object form. `msg` = plain `{ id: randomUUID(), role:'user', content:[{type:'text',text}], source:{kind:'plugin',plugin:name} }`.
  - **Throwaway plugin loading:** ESM `.js` only (installed `dsh` has no TS loader); insert via `--patch <overlay.yml>` with an absolute `file://` name; keep it dependency-free (paios only has `@deepseek-ai/dsh` as a direct dep, so transitive imports like `dsh-llm` don't resolve from the repo path).
  - **Sandbox signal:** the `/tmp` write forced coarse *session-wide* `danger-full-access` escalation, re-prompting per command — an unattended resident must target workspace-relative paths or configured write-roots, never depend on out-of-workspace writes (hard rule 3).
- **Spike 02 ✅ — schedule/ drives turns, jobs/ is plumbing** (2026-08-15): dsh `schedule/` fires due reminders via the **same `followup()` path as spike 01** (verified in installed source: `whenIdle → runMaintenance → followup → durable schedule/change`), idle-gated, session-local, agent-authored via `schedule_create/list/delete` tools (no host API), `every` ≥300 s / `after` >0. **It is NOT composed in the default web profile** — a resident must add `@deepseek-ai/dsh-schedule`. `jobs/` is a long-running-tool background runtime (observe/cancel/wait + model completion notices), composed but not a timer/trigger. → [`specs/findings/02-schedule-jobs.md`](./specs/findings/02-schedule-jobs.md).
  - **`@paios/triggers` schedule design:** two layers — (1) conversational reminders (≥5 min, "remind me…") delegate to dsh `schedule/` by composing the package; (2) host/external-driven cadence (sub-5 min, cron, host-created, cross-session) builds on the raw spike-01 wakeup path (host/cron timer → `ctx.agents` → `send({wakeup})`). D4 seam validated — schedule/ is itself an instance of `TriggerSource → followup`.
- `packages/` still intentionally empty (decision D3 — spikes before plugin design).
- Findings: `00-baseline.md`, `01-wakeup-ingress.md`, `02-schedule-jobs.md` written. 03–04 to do.

### Live config landed by spike 00
- `~/.dsh/` is `$DSH_HOME` (default). Web profile has `dsh-codex-subscription@0.2.6` (== pinned commit `e056db5`) in its bundle list.
- `~/.dsh/.credentials.yaml` (0600): `OPENAI_CODEX_SUBSCRIPTION_OAUTH` + `OPENROUTER_API_KEY`. Default model `openai-codex/gpt-5.3-codex-spark` in `~/.dsh/settings.yaml`.
- **Access from another host:** SSH tunnel from the client — `ssh -N -L 3080:127.0.0.1:3080 gary@grace` — never a LAN bind. Codex plugin **browser** login is broken over a tunnel (loopback callback to `localhost:1455` on the server); use **device-code** login. Plugin swallows real auth errors into `session.hostError` — see finding 00.
- Two pin follow-ups noted in finding 00 (not yet acted on): the tarball `add` baked an *expiring* signed URL into the profile `package.json`; and references.md should note `v0.2.6 == e056db5`.

## Next action

Run **spike 03** ([`spikes/03-resume/README.md`](./spikes/03-resume/README.md)) — residency across restart: kill the dsh process outright, restart, and determine what it takes to get *the same agent* back (identity, memory, active goal, pending schedule). Where identity lives on disk under `$DSH_HOME`, `resume()` behavior, unhappy paths (kill mid-turn; kill with a pending schedule — ties to finding 02). Read `docs/subsystems/session.md`, `core.md`, `subagent.md`, `goal.md`. Decide the POC residency mechanism (profile-declared agent vs. supervisor-resumed vs. continuable subagent). Exit: `specs/findings/03-resume.md`. **This also completes the deferred spike-02 test: does a pending schedule survive restart and fire on resume?**

> A **clean** `dsh --profile web` server is running in the background on `127.0.0.1:3080` (no `--patch`/waker). Session state lives under `$DSH_HOME=~/.dsh`; a resumed session `session-0644b400-…` already carries spike-01 history (good reuse target for spike 03).

## Key facts a new session needs

| Fact | Value |
|---|---|
| dsh pin | `@deepseek-ai/dsh@0.1.0-rc.6` (npm `latest`, verified 2026-08-15) — exact-pinned in root `package.json` |
| dsh source reference | `~/workspace/deepseek-harness` — **read-only reference** (docs/source-diving), at **rc.5**, one rc behind npm; prefer `node_modules` for API truth when they differ |
| Model provider | Codex subscription via [`WSL043/dsh-codex-subscription`](https://github.com/WSL043/dsh-codex-subscription), pinned commit `e056db5`; fallback DeepSeek API / local endpoint (D5 — read the risk notes) |
| Web UI | `http://127.0.0.1:3080`, loopback only, **no auth** — SSH tunnel/tailnet to reach remotely, never bind LAN |
| Runtime | This box, foreground (`pnpm dsh --profile web`) until Phase 4; then systemd user unit |
| Toolchain | pnpm 11.7.0 (corepack), Node ^22.19 ‖ ≥24, ESM, strict TS, vitest |
| Naming | `@paios/*`, private, never published |

## Standing rules (short form — full versions in AGENTS.md and the charter)

1. **Never fork or patch dsh.** Plugins only, against its service seams. Patching internals = stop and reconsider.
2. **Pin everything, record every pin** in `specs/charter/references.md`.
3. **Sandbox stays on.** Unattended action is exactly what Landlock/approval exist for.
4. **Findings discipline:** a spike is done when its `specs/findings/NN-*.md` is written, not when code runs.
5. **Update this file** before ending a work session.
