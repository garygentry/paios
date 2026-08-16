# HANDOFF — state of paios

> Update this file whenever meaningful state changes (a spike lands, a decision flips, a phase completes). It is the first thing a new session reads.

**Last updated:** 2026-08-16 (Phase 2 IN PROGRESS — `@paios/triggers` built + all three sources demonstrably wake the resident live; exit criteria met)

## What this repo is

A **personal AI OS**: a resident agent that lives on this machine — durable, sandboxed, woken by timers/external events, operated through a server-homed web UI — built as **plugins on top of DeepSeek Harness (`dsh`)**, never a fork. Full framing: [`specs/charter/README.md`](./specs/charter/README.md).

## Read order for a fresh session

1. This file
2. [`ROADMAP.md`](./ROADMAP.md) — the phase plan and where we are
3. [`specs/charter/decisions.md`](./specs/charter/decisions.md) — locked setup decisions (D1–D7)
4. The rest of [`specs/charter/`](./specs/charter/) as needed — premise, architecture notes on dsh, references into the dsh docs, the POC wedge
5. The next spike's `README.md` under [`spikes/`](./spikes/)

## Current state

- **Phase 2 IN PROGRESS — `@paios/triggers` built, wired, and demonstrated live.** The first real `@paios/*` package exists in [`packages/triggers/`](./packages/triggers/). The unified seam (D4) is `TriggerSource.start(rt) → rt.fire(req) → Waker → resolve target via ctx.agents → agent.followup(msg)`, with **schedule / fswatch / webhook** sources. **Exit criteria met:** all three demonstrably woke the idle resident live (see below); 16 unit tests + `pnpm typecheck`/`build` green from root; package README documents the abstraction. No dsh internals touched; the compiled `lib/` has **zero dsh runtime imports** (every dsh import is `import type`; only `node:` builtins remain at runtime).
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

**Phase 3 — Resident POC assembly.** The kickoff plan (usable as the next session's prompt) is [`plans/phase-3-resident-assembly.md`](./plans/phase-3-resident-assembly.md); start there. In short:

1. **Close Phase 2 → begin Phase 3 (Resident POC assembly)** — recommended. Build [`profiles/resident.yml`](./profiles/): base web + the declarative `agent-loop` resident (stable `sessionId`, `cwd`) + **`@paios/triggers` as a real profile dependency** (so bare-name resolution works without the demo symlink) + a standing goal (via `goal/`; re-arm activation after resume, finding 03) + optionally `@deepseek-ai/dsh-schedule` for conversational reminders. Run foreground; verify the wedge's 5 success criteria end-to-end and write the demo finding.
2. **(Optional Phase 2 polish first)** schemastery-based config validation; multi-instance (array) source demo; a durable/catch-up schedule if reboot-survival is wanted before Phase 4.

Either way, resolve the packaging gotcha in the resident profile (declare `@paios/triggers` as a profile dep; don't hand-symlink).

> A **clean** `dsh --profile web` is running again on `127.0.0.1:3080` (no overlays — restored after the demo). Reusable resident session with history: `session-0644b400-…` (cwd `…/web-site-workspace`). Working references: the built package in `packages/triggers/` and its `demo/` overlay; throwaway spike plugins in `spikes/0{1,3,4}-*/`.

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
