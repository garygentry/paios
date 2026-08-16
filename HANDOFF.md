# HANDOFF — state of paios

> Update this file whenever meaningful state changes (a spike lands, a decision flips, a phase completes). It is the first thing a new session reads.

**Last updated:** 2026-08-16 (Phase 4 — **per-wake budget guard done**: `@paios/budget` built, wired, and demonstrated live on both caps; the resident is now safe to leave running unattended. Finding 06 written.)

## What this repo is

A **personal AI OS**: a resident agent that lives on this machine — durable, sandboxed, woken by timers/external events, operated through a server-homed web UI — built as **plugins on top of DeepSeek Harness (`dsh`)**, never a fork. Full framing: [`specs/charter/README.md`](./specs/charter/README.md).

## Read order for a fresh session

1. This file
2. [`ROADMAP.md`](./ROADMAP.md) — the phase plan and where we are
3. [`specs/charter/decisions.md`](./specs/charter/decisions.md) — locked setup decisions (D1–D7)
4. The rest of [`specs/charter/`](./specs/charter/) as needed — premise, architecture notes on dsh, references into the dsh docs, the POC wedge
5. The next spike's `README.md` under [`spikes/`](./spikes/)

## Current state

- **Phase 4 IN PROGRESS — the gating item (per-wake budget guard) is DONE.** `@paios/budget` (new, third `@paios/*` plugin) bounds the cost a trigger firing may incur so an always-on resident can't burn quota or re-blow context unattended (the hard reason Phase 4 exists — finding 05 §6). It accounts **every** turn's tokens via the public `session/event` firehose (`assistant/message.usage`, counting **billed input + output incl. cache-read** — the replayed history that dominates a resident turn) into a **rolling window**, and `ctx.provide`s a `paiosBudget` gate the `@paios/triggers` waker consults before firing (the same lazy `ctx.get` seam `@paios/resident` uses for `agentPresets`). Two caps: **token budget** + **rate cap** (decision **D8**, all four sub-choices settled with the user). Past either, a wake is **refused before it drives a turn**; the window self-heals. **Demonstrated live on both caps** (rate: refused at 2/2, re-allowed after roll-off; token: refused at 38502/5000, no new turn). `@paios/*` only, no dsh fork; both compiled `lib/`s carry **zero dsh imports**; `pnpm typecheck`/`build`/`test` (**47**) green from root. → [`specs/findings/06-budget-guard.md`](./specs/findings/06-budget-guard.md), [`packages/budget/`](./packages/budget/).
  - **Resident is STOPPED**, provisioned with **production budget config** (`profiles/resident.yml`: `windowMs 3600000 / maxWakes 12 / maxTokens 800000`, `--dump-config`-verified). Boot: `pnpm dsh --profile resident`. **Stop with SIGTERM only** (the demo cycled several clean SIGTERM stops + resumes — resume stayed healthy). The rate cap alone makes the defaults safe for always-on even if a provider stops reporting usage. **Caveat (finding 06):** enforcement is waker-local — autonomous goal rounds are *accounted* but can't be *refused* mid-flight (gap ≤ one goal round).
- **Phase 3 COMPLETE — resident POC assembled and demonstrated live.** The resident is [`profiles/resident.yml`](./profiles/resident.yml): stock `web` + a standing-directive **persona** + one declarative `agent-loop` resident + **`@paios/triggers`** (wake) + **`@paios/resident`** (join a preset so the woken agent has tools). Toolset = the repo-owned preset [`profiles/presets/paios-resident/`](./profiles/presets/). **Criteria 2 (wake→real action, all 3 sources, no escalation, 401 on no-token), 3 (survives restart — `resumeSessionId` + graceful SIGTERM; post-restart trigger wakes+appends), and 5 (all `@paios/*`, no fork, `build`/`typecheck`/`test`(22) green) are met end-to-end headless.** **Criterion 1 is met** — the persona directive (durable, carries to any session) plus a `dsh-goal` goal demonstrated `active` via a one-time UI turn on the prior session (`goal-98f0f5aa`, objective matching the persona, `max_goal_rounds: 2`; the round-driver then ran one bounded round and completed it — dsh goals are completion-oriented, so the persona is the standing home). The `dsh-goal` is per-session; re-create it on the fresh session via the same UI message if you want it there. **Criterion 4 (UI steering):** attribution confirmed (*"Context injection — paios-…"*); re-check stop-of-a-running-turn on the fixed (compaction) resident — the earlier attempt hit context-window failures. The stock UI doesn't handle server/tunnel loss gracefully (finding 05 §4/§6) — a deferrable nit, not paios. Two dsh seams earlier findings missed — a config resident joins no preset (→ no tools) and `sessionId` resume-or-create is broken for it — are solved and written up. → [`specs/findings/05-resident-poc.md`](./specs/findings/05-resident-poc.md); deviations in [`specs/charter/decisions.md`](./specs/charter/decisions.md).
  - **Currently STOPPED** (provisioned, ready to resume). Boot: `pnpm dsh --profile resident` → loopback `127.0.0.1:{3080,3099}`, resident **`session-1922b5c7`** (fresh — the old `1af00a9e` was retired after it blew the context window). The preset now includes **compaction** (essential — an always-on resident's context grows unbounded without it; see finding 05 §6), and the schedule heartbeat is **10 min** (gentler). **Do not leave it running unattended** at a fast cadence until the Phase-4 budget guard exists — every wake burns a turn. **Stop with SIGTERM only.** The web UI is a *tunnel*: cutting the SSH forward does NOT stop the server — kill the dsh process on the box.
  - **Two user actions remain (both need the tunnel `ssh -N -L 3080:127.0.0.1:3080 gary@grace`):** (1) create the `dsh-goal` goal via the UI (criterion 1); (2) confirm UI steering — unprompted turns render as *"Context injection — paios-…"*, stop/interrupt halts a turn (criterion 4, finding 04).
- **Phase 2 COMPLETE — `@paios/triggers` built, wired, and demonstrated live.** The first real `@paios/*` package exists in [`packages/triggers/`](./packages/triggers/). The unified seam (D4) is `TriggerSource.start(rt) → rt.fire(req) → Waker → resolve target via ctx.agents → agent.followup(msg)`, with **schedule / fswatch / webhook** sources. **Exit criteria met:** all three demonstrably woke the idle resident live (see below); 16 unit tests + `pnpm typecheck`/`build` green from root; package README documents the abstraction. No dsh internals touched; the compiled `lib/` has **zero dsh runtime imports** (every dsh import is `import type`; only `node:` builtins remain at runtime).
  - **Live demo (2026-08-16, rc.6, resident `session-0644b400`):** composed the real package via [`packages/triggers/demo/triggers.demo.overlay.yml`](./packages/triggers/demo/triggers.demo.overlay.yml); server log showed `[schedule] fired → woke 1`, `[fswatch] fired (change ping) → woke 1`, `[webhook] fired (POST /trigger) → woke 1`. Ports bound **loopback only** (3080 web, 3099 webhook); webhook token enforced (no token → 401/no wake, correct token → 200). Framing asked for one-sentence replies — cheap turns, no tool use, no sandbox escalation.
  - **Package-resolution gotcha (finding 01 caveat, confirmed):** the plugin loader resolves a bundle/patch `name` from the **profile dir** (`$DSH_HOME/profiles/web/`), not the workspace. For the demo we symlinked `@paios/triggers` into `~/.dsh/profiles/web/node_modules/@paios/` (removed after). Phase 3's `profiles/resident.yml` should declare the package as a real profile dependency so the bare name resolves without hand-linking.
  - **Remaining Phase 2 polish (optional):** none blocking — exit criteria are met. Could add richer config validation (schemastery) or array-of-sources demo; deferred.
- **Phase 1 COMPLETE. Go/no-go = GO** — the dsh bet holds; all wedge questions answered against the real thing, no dsh internals touched. Spikes 00–04 done, findings 00–04 written.
- **Spike 00 ✅** (2026-08-15): pinned stack boots (`dsh@0.1.0-rc.6`, web profile on `127.0.0.1:3080`, loopback); Codex subscription provider authenticated (device-code), OpenRouter configured as fallback; one interactive turn on `openai-codex/gpt-5.3-codex-spark`; **sandbox/approval gate active**. → [`specs/findings/00-baseline.md`](./specs/findings/00-baseline.md).
- **Spike 01 ✅ — the thesis-critical seam works. GO on the dsh bet** (2026-08-15): a throwaway host plugin resolved an idle agent via `ctx.agents.list()` and called `Agent.followup(...)` from `apply()` (outside any turn); the agent woke, ran a full turn, and wrote `/tmp/paios-spike-01.txt` with the exact wake timestamp — **no human prompt**, **no dsh internals touched**. → [`specs/findings/01-wakeup-ingress.md`](./specs/findings/01-wakeup-ingress.md), plugin in [`spikes/01-wakeup-ingress/`](./spikes/01-wakeup-ingress/).
  - **Wake API (rc.6, verified):** `agent.followup(msg)` (wake + new turn) or `agent.send(msg, 'next-turn', true)` — positional, not object form. `msg` = plain `{ id: randomUUID(), role:'user', content:[{type:'text',text}], source:{kind:'plugin',plugin:name} }`.
  - **Throwaway plugin loading:** ESM `.js` only (installed `dsh` has no TS loader); insert via `--patch <overlay.yml>` with an absolute `file://` name; keep it dependency-free (paios only has `@deepseek-ai/dsh` as a direct dep, so transitive imports like `dsh-llm` don't resolve from the repo path).
  - **Sandbox signal:** the `/tmp` write forced coarse *session-wide* `danger-full-access` escalation, re-prompting per command — an unattended resident must target workspace-relative paths or configured write-roots, never depend on out-of-workspace writes (hard rule 3).
- **Spike 02 ✅ — schedule/ drives turns, jobs/ is plumbing** (2026-08-15): dsh `schedule/` fires due reminders via the **same `followup()` path as spike 01** (verified in installed source: `whenIdle → runMaintenance → followup → durable schedule/change`), idle-gated, session-local, agent-authored via `schedule_create/list/delete` tools (no host API), `every` ≥300 s / `after` >0. **It is NOT composed in the default web profile** — a resident must add `@deepseek-ai/dsh-schedule`. `jobs/` is a long-running-tool background runtime (observe/cancel/wait + model completion notices), composed but not a timer/trigger. → [`specs/findings/02-schedule-jobs.md`](./specs/findings/02-schedule-jobs.md).
  - **`@paios/triggers` schedule design:** two layers — (1) conversational reminders (≥5 min, "remind me…") delegate to dsh `schedule/` by composing the package; (2) host/external-driven cadence (sub-5 min, cron, host-created, cross-session) builds on the raw spike-01 wakeup path (host/cron timer → `ctx.agents` → `send({wakeup})`). D4 seam validated — schedule/ is itself an instance of `TriggerSource → followup`.
- **Spike 03 ✅ — residency solved** (2026-08-15): proven empirically (browser closed, no client) that the web app **never resumes an agent at boot** (`ctx.agents.list()` stays 0), but a **declarative `agent-loop` `config.agents` entry** brings a resident live+idle at boot with **full memory restored** (`events=377`). Identity pinned by a stable `sessionId` (resume-or-create) / `resumeSessionId` (strict) in the agent-loop config; owned by the loop fiber (no supervisor needed). Session log at `$DSH_HOME/sessions/<cwd-slug>/session-<id>/session.jsonl.zstd`; index in `storages/session_projcache.json`. Resume replays full event log; **goal phase durable but activation must be re-armed**; crash mid-turn → synthetic `turn/end{interrupted}`. → [`specs/findings/03-resume.md`](./specs/findings/03-resume.md), overlays in [`spikes/03-resume/`](./spikes/03-resume/).
  - **Phase-3 residency recipe:** `profiles/resident.yml` = base web + an `agent-loop` resident entry (stable `sessionId`, `cwd`) + `@paios/triggers` + optionally `@deepseek-ai/dsh-schedule` + a standing goal. Re-arm the goal after resume.
- **Spike 04 ✅ — stock web UI is sufficient** (2026-08-16): observed live — reattaches to the resident after restart; unprompted turns are visible; **the UI attributes the trigger for free** (renders the wake as "Context injection — <plugin name>", distinct from a human message); stop/interrupt halts a running turn cleanly (partial streamed text is discarded — deferrable UX nit). No client plugin needed for the POC. Design takeaway: give each trigger source a descriptive `source.plugin` name so the built-in attribution reads well. → [`specs/findings/04-ui-surface.md`](./specs/findings/04-ui-surface.md).
- `packages/` now unblocked (D3 satisfied — findings 01–04 exist) → build `@paios/triggers` in Phase 2.
- Findings: `00`–`04` all written. ✅

### Phase 1 synthesis (the answers that shape Phase 2+)
- **Wakeup seam:** host plugin → `ctx.agents.get(id)` → `Agent.followup(msg)` / `send(msg,'next-turn',true)`, `msg` = plain `{id:randomUUID(),role:'user',content:[{type:'text',text}],source:{kind:'plugin',plugin:name}}`. Drives a full turn. (finding 01)
- **Residency:** declarative `agent-loop` `config.agents` entry with a stable `sessionId` (resume-or-create); live+idle at boot, no browser, full memory restored; owned by loop fiber. (finding 03)
- **Scheduling:** dsh `schedule/` already does `followup` (conversational reminders, ≥5 min, session-local, agent-authored, **not composed by default**); host/external cadence builds on the raw wakeup path. (finding 02)
- **Operating:** stock UI over SSH tunnel; triggers self-attribute via `source.plugin`. (finding 04)
- **Sandbox rule for triggers:** keep triggered actions **workspace-relative** to avoid coarse `danger-full-access` escalation. (findings 00/01/04)

### Live config landed by spike 00
- `~/.dsh/` is `$DSH_HOME` (default). Web profile has `dsh-codex-subscription@0.2.6` (== pinned commit `e056db5`) in its bundle list.
- `~/.dsh/.credentials.yaml` (0600): `OPENAI_CODEX_SUBSCRIPTION_OAUTH` + `OPENROUTER_API_KEY`. Default model `openai-codex/gpt-5.3-codex-spark` in `~/.dsh/settings.yaml`.
- **Access from another host:** SSH tunnel from the client — `ssh -N -L 3080:127.0.0.1:3080 gary@grace` — never a LAN bind. Codex plugin **browser** login is broken over a tunnel (loopback callback to `localhost:1455` on the server); use **device-code** login. Plugin swallows real auth errors into `session.hostError` — see finding 00.
- Two pin follow-ups noted in finding 00 (not yet acted on): the tarball `add` baked an *expiring* signed URL into the profile `package.json`; and references.md should note `v0.2.6 == e056db5`.

## Next action

**Continue Phase 4 (hardening).** The gating item — the per-wake **budget guard** — is **DONE** (finding 06). Remaining Phase-4 items, now unblocked (kickoff context in [`plans/phase-4-hardening.md`](./plans/phase-4-hardening.md), "The rest of Phase 4"):

1. **systemd user unit** (lingering) so the resident survives reboots — `ExecStop` must SIGTERM (clean flush required for resume, finding 05). Safe now that the budget guard exists.
2. **Goal re-arm** — `update_goal action resume` (or a `goals.resume()` `@paios/*` plugin) so an active goal auto-continues after restart (manual today, finding 03/05).
3. **Sandbox/approval posture review** — pin explicit workspace write-roots so an unattended/mis-scoped turn can't escalate to `danger-full-access` (finding 05 §3).
4. **Cleaner resume story** — automate the create-once → `resumeSessionId` swap so the config is self-contained.
5. **Upgrade drill** — bump the dsh pin one rc, record what breaks (its own deliberate task; pins are law).

Also still open from Phase 3: **criterion 4 (UI steering)** — a one-time UI observation over the tunnel (`ssh -N -L 3080:127.0.0.1:3080 gary@grace` → `http://127.0.0.1:3080`): confirm unprompted turns render as *"Context injection — paios-…"* and stop/interrupt halts a running turn (finding 04). Not blocking.

> The resident runs on `127.0.0.1:{3080,3099}` (loopback), `session-1922b5c7`, with the **budget guard active** (production caps). **Stop with SIGTERM only.** To boot from cold: `pnpm dsh --profile resident` (provisioning already done under `~/.dsh/profiles/resident/` + `~/.dsh/.agent-presets/paios-resident/`; `@paios/budget` symlinked + patch restored to production). Working references: `packages/{triggers,resident,budget}/`, `profiles/{resident.yml,presets/}`.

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
