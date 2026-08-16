# Finding 05 — resident POC assembly

- **Question (wedge Phase 3):** Can the pieces (declarative `agent-loop` resident + a standing goal + `@paios/triggers`) be composed into one resident that a timer or external event wakes to act on a standing goal, survives restart, and is operable through the web UI — all as `@paios/*` plugins + config, no dsh fork?
- **Verdict:** **Yes, with two seams the earlier findings did not surface.** A config resident joins **no agent preset**, so it boots with **zero tools** and cannot act — closed by a new `@paios/resident` plugin that mounts a repo-owned preset via `agentPresets.mount`. And `sessionId` **resume-or-create is broken** for a config resident (collides on restart) — resume must be strict `resumeSessionId` + graceful **SIGTERM**. With those, **3 of 5 criteria are met end-to-end headless**; the remaining two (`dsh-goal` goal, UI steering) require a human web-UI turn by design.
- **Verified against:** `@deepseek-ai/dsh@0.1.0-rc.6` (`dsh-agent-loop`, `dsh-agent-presets`, `dsh-tools`, `dsh-session-persistence`, `dsh-tool-goal` — installed source + empirical), codex-subscription provider; live on this box, resident `session-1af00a9e`.
- **Date:** 2026-08-16

## What was built (all `@paios/*` + config, no dsh fork)

- **`profiles/resident.yml`** — the composition overlay (copied to `~/.dsh/profiles/resident/cordis.patch.yml`). Composes onto stock `web`: (0) `tools` `mode: native` + the preset join, (1) the standing-directive **persona** (`system-prompt`), (2) one declarative `agent-loop` resident, (3) `@paios/triggers` with all three sources.
- **`@paios/resident`** (new package) — on `agent/created` for the resident, calls `ctx.agentPresets.mount(agent.ctx, 'paios-resident')`. The same public seam the api-proxy uses for browser sessions; closes the no-tools gap below.
- **`profiles/presets/paios-resident/`** — a repo-owned agent preset: a trimmed `standard` (`tool-fs`, `tool-fs-search`, `tool-bash`, `tool-goal`, `tool-todo`) with **no persona row** (so the deployment standing directive survives) and no plan-mode/subagents/web. Installed into the user preset root `~/.dsh/.agent-presets/` (see gotcha 2).
- Provisioning: `resident` profile = **copy of installed `web`** (preserves the expired-tarball codex install — never re-`pnpm install`); `@paios/triggers` and `@paios/resident` **symlinked** into its `node_modules/@paios/` (the `link:` deps in the profile `package.json` are documentary — the expired codex tarball blocks a real profile install, so the hand-symlink is the fallback the loader resolves by bare name).

## Exit criteria — observed

| # | Criterion | Result |
|---|---|---|
| 1 | Standing goal configured | **Persona directive: met** (durable config, present in the system prompt, resident demonstrably acts on it). **`dsh-goal` goal: requires a human UI turn** — `create_goal` rejects a trigger-driven turn with *"requires a direct human turn on a top-level agent."* Bootstrap it once via the web UI. |
| 2 | Woken w/o human prompt → real action | **Met, end-to-end.** On a fresh boot the `schedule` timer self-fires (`[schedule] fired → woke 1`); `date +%s > …/trigger-inbox/ping` fires `[fswatch]`; `curl -XPOST -H 'x-paios-token: …'` fires `[webhook]` (no token → **401**, no wake). Each drove a real turn: the resident used `read`/`bash`/`write` tools (28 tool calls in the first wake) and appended dated lines to `web-site-workspace/resident-log.md`. **No sandbox escalation.** |
| 3 | Survives restart | **Met, with `resumeSessionId` + graceful SIGTERM.** After a graceful stop, the resident resumes live+idle at boot with full history + the log intact, and a **post-restart trigger wakes+appends** (verified across two restarts). Goal *activation* is `disarmed` after resume by design (manual re-arm — `update_goal action resume`). |
| 4 | Visible/steerable via web UI | **Not verified headless** — needs a browser over the SSH tunnel. Finding 04 already established the stock UI reattaches, renders unprompted turns as *"Context injection — paios-…"*, and stop/interrupt works. |
| 5 | All `@paios/*`, no fork, green | **Met.** Two `@paios/*` packages + config; no dsh internals touched. `pnpm build` / `typecheck` / `test` (17) green from root. |

## The demo script (reproducible)

```sh
# provision once: cp -r ~/.dsh/profiles/web ~/.dsh/profiles/resident ; symlink @paios/* ;
#   cp -r profiles/presets/paios-resident ~/.dsh/.agent-presets/ ; cp profiles/resident.yml <profile>/cordis.patch.yml
pnpm dsh --profile resident --dump-config   # sanity
pnpm dsh --profile resident                 # boot; watch for "[paios-resident] mounted preset …"
# with the resident idle:
date +%s > web-site-workspace/trigger-inbox/ping                                   # fswatch
curl -XPOST -H 'x-paios-token: <secret>' --data 'hi' http://127.0.0.1:3099/trigger  # webhook (200); omit token → 401
# schedule self-fires every 120s. Confirm dated lines in web-site-workspace/resident-log.md.
# restart: SIGTERM the dsh process (NOT an abrupt kill), wait for exit, re-boot — history+log survive, triggers still wake.
```

Operate over the tunnel: `ssh -N -L 3080:127.0.0.1:3080 gary@grace`, then `http://127.0.0.1:3080`.

## The two seams earlier findings missed (the expensive part)

### 1. A config resident joins no agent preset → zero tools

In a **preset-roster deployment** (which stock `web` is), every model-facing tool lives *inside* an agent-preset composition (`…/dsh/config/agent-presets/standard/agent.cordis.yml`), not the host layer — `dsh-base` composes the host tool rows but `dsh-web-app` patches them all `disabled: true`. A browser session joins a preset through the api-proxy, whose agent-factory `setup` calls `presets.mount(agentCtx, id)` (`dsh-host-apiproxy` ~L1823). A declarative `agent-loop` resident is created by the loop fiber and **never takes that path**, so it inherits only the empty global tool layer: `assembly.tools = []`, the request header carries no `tools`, and the model hallucinates file writes it cannot do. Finding 03 never hit this — its resume test used no tools.

**Fix:** `@paios/resident` joins the resident to a preset on `agent/created` via the same `agentPresets.mount` seam. Result: **11 tools** in the assembly, real `read`/`bash`/`write` calls.

Dead ends ruled out along the way:
- **`tools` `mode: native` alone** — sets the context-global *presentation* but there are no in-scope tools to present. Necessary, not sufficient.
- **Re-enabling the host tool rows (`disabled: false`) globally** — still gave the resident no tools *and* silently broke turn processing (those rows expect a preset scope). Abandoned.
- Sub-gotchas that cost time: `agent/created` must be listened on the **plain composition ctx**, never an `inject(['agentPresets'])` child scope (the event is dispatched on a scoped *agent carrier*; only an ancestor scope receives it). The CLI **hard-overrides** `agent-presets.roots` to the shipped preset root, so a configured root is ignored — the custom preset must live in the always-scanned **user root `$DSH_HOME/.agent-presets/`**. Joining a shipped preset (`standard`) also works but its `dsh-persona` row **shadows** the deployment standing directive — hence the custom no-persona preset.

### 2. `sessionId` resume-or-create is broken for a config resident

`agent-loop` `sessionId` (resume-or-create) via `restoreOrCreateConfigured` tries strict resume, and **on restart its internal resume fails, falls through to `create`**, whose fresh live session collides with the on-disk log: `PersistenceCoordinator.adoptLivePrefix` → *"already has a persisted log on disk that does not match this live session (id collision)."* The error is swallowed by `kick()`'s `catch(_error){}`, so the symptom is silent: the trigger fires, the agent goes `idle → running`, then **no `turn/start`, no action** — a "woke 1 agent" with nothing happening. It reproduces even after a clean shutdown, so it is not log corruption.

**Fix:** strict **`resumeSessionId`** resumes reliably across restarts (matches finding 03, which — now noticed — proved the *strict* path on a *browser-created* session). Trade-off: strict resume fails loud if the session is absent, so the session is **created once** first (first boot with `sessionId`, then swap to `resumeSessionId`). Also: **stop with SIGTERM** — dsh's `SIGTERM`/`SIGINT` handlers flush the log; an abrupt kill tears it. (My early abrupt task-stops tore several test sessions and sent me chasing a corruption red herring — the real bug is the resume-or-create fallback, independent of shutdown cleanliness.)

### 3. `create_goal` requires a genuine human turn

`dsh-tool-goal`'s `create_goal` rejects a trigger/plugin-sourced turn: *"requires a direct human turn on a top-level agent."* So the `dsh-goal` half of the hybrid standing goal **cannot** be seeded from a trigger — it is a one-time **web-UI** action (which also exercises criterion 4). The persona half needs nothing: it is durable config, present every turn.

### 4. The persona correctly refuses untrusted trigger payloads

When the webhook body carried an instruction ("create a goal…"), the resident treated it as **untrusted data** per its standing directive and did not blindly obey — the intended security posture (webhook/fswatch payloads are attacker-influenceable). Confirms the design: keep authority in the persona/goal, never in the trigger payload.

## Deferred to Phase 4 (unchanged by this finding)

- **Per-wake budget guard** — bounded turns/tokens per firing (D5 quota; the resident currently fires unconditionally when idle). Mandatory before always-on.
- **Goal re-arm** — `update_goal action resume` (or a `goals.resume()` `@paios/*` plugin) so an active goal auto-continues after restart. Manual for the POC.
- **A cleaner resume story** — either an upstream fix for config-agent resume-or-create, or a create-once/resume-always provisioning helper, so the config is self-contained without the manual `sessionId`→`resumeSessionId` swap.
- **systemd user unit** (SIGTERM on stop — now known to be required for a clean log).
- Transient provider errors observed (`Codex … servers are currently overloaded`) — a retry/backoff posture is worth a look.

## Implications for `@paios/*`

- Residency needs **two** paios plugins, not one: `@paios/triggers` (wake) **and** `@paios/resident` (join a preset so the woken agent can act). Both depend only on public service seams (`ctx.agents`, `ctx.agentPresets`) — no dsh internals, both typecheck against local minimal interfaces.
- The resident's toolset is now a first-class, repo-owned choice (`profiles/presets/paios-resident/`), independent of the stock `standard` preset and its persona.
