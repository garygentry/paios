# Finding 01 — wakeup + external ingress

- **Question (wedge Q1+Q2):** What can wake an idle agent today? Can a **host plugin, from outside any turn**, turn an external event into an agent wakeup via `ctx.agents` + `send({wakeup})` / the inbox?
- **Verdict:** **Yes — cleanly, through public service seams only, no dsh internals touched.** A throwaway host plugin resolved an idle agent from `ctx.agents`, called `Agent.followup(...)` from `apply()` (outside any turn), and the agent woke, ran a full turn, and took a real action (wrote a file) — with no human prompt. This is the paios thesis working. **GO on the dsh bet.**
- **Verified against:** `@deepseek-ai/dsh@0.1.0-rc.6`; agent API from `@deepseek-ai/dsh-agent@0.1.0-rc.6`; loaded via `cordis-plugin-loader@1.0.2` / `cordis-plugin-include@1.0.6`.
- **Date:** 2026-08-15

## What was tried

A dependency-free ESM host plugin ([`spikes/01-wakeup-ingress/waker.js`](../../spikes/01-wakeup-ingress/waker.js)), inserted into the web profile via a `--patch` overlay ([`waker.overlay.yml`](../../spikes/01-wakeup-ingress/waker.overlay.yml)):

```
pnpm dsh --profile web --patch spikes/01-wakeup-ingress/waker.overlay.yml
```

The plugin declares `inject = ['agents']`, and in `apply(ctx)` it sweeps `ctx.agents.list()` (plus subscribes to `agent/created`), then ~30s later — a plain `setTimeout` standing in for a real external trigger — calls `followup()` on any still-idle agent with a task to append a timestamped line to a file.

## What actually happened (it worked)

Server log, verbatim:

```
[paios-waker] loaded; will wake each idle agent ~30s after it appears
[paios-waker] armed wake for agent session-0644b400-… (status=idle)
[paios-waker] WAKING idle agent session-0644b400-… at 2026-08-15T22:47:09.236Z via followup()
[paios-waker] followup() accepted for agent session-0644b400-…
```

The idle agent (a resumed prior session) transitioned **idle → running**, ran a turn, and attempted the file write. `/tmp/paios-spike-01.txt` now contains `woken at 2026-08-15T22:47:09.236Z` — the **exact** timestamp the plugin put in the wake message, proving the turn was driven by our wakeup and not anything else.

**Wakeup drives a full turn**, not just an inbox insert: no extra plumbing was needed. `followup()` = "queue an ordinary follow-up turn **and wake the driver**"; per the core docs, *"a wake submitted while already idle always opens its turn boundary."* Confirmed in practice.

## The exact API that works

- **Resolve an agent from a host plugin:** `ctx.agents.list(): Agent[]` (and `get(id)`, `roots()`). Subscribe to new ones with `ctx.on('agent/created', ({ agent }) => …)`. Scope caveat (verified): `agent/*` events are scope-filtered by the agent's own carrier, so a **host-context** listener (our `apply(ctx)`) receives events for **all** agents, while an agent-scoped listener sees only its own. `agent/created` fires only for agents created after subscribing — combine with a `list()` sweep for pre-existing ones.
- **Wake it:** `Agent.followup(message: UserMessage)` — simplest; wakes + new turn. Or the general `Agent.send(message: UserMessage, target: InboxTarget, wakeup: boolean)` with `target: 'next-turn'`, `wakeup: true` for explicit routing. (`inject()` does **not** wake; `steer()` targets the nearest step.) All are positional args — **not** an object form; the wedge's shorthand "`send({wakeup})`" is `send(msg, 'next-turn', true)` in rc.6.
- **The message is plain data:** `{ id, role: 'user', content: [{ type: 'text', text }], source }`. `@deepseek-ai/dsh-llm` exports a `createUserMessage({content, source})` factory (mints the `MessageId`, sets role, deep-freezes), but it's a transitive dep (see dead end) — a hand-built literal with a `crypto.randomUUID()` id works fine, since `MessageId` is a branded string and the loop only reads the shape. A plugin-originated message uses `source: { kind: 'plugin', plugin: '<name>' }`.
- Check idleness before waking: `Agent.status === 'idle'` (`'idle' | 'running'`).

## Loading a throwaway host plugin (mechanism that worked)

- Patch overlay = a top-level YAML array; an `insert:` entry adds a plugin row: `{ id, name, inject }`. Verified the insert lands with `dsh --profile web --patch … --dump-config`.
- **The installed `dsh` bin runs plain Node with no TypeScript loader** — a `.ts` plugin fails to import. Author the throwaway as **ESM `.js`**.
- We used an absolute `file://` `name` pointing straight at the repo file (source of record = run artifact; no copy to keep in sync).
- The profile's `cordis.patch.yml` (currently `[]`) is an equivalent, more permanent injection point; `--patch` keeps the spike removable and out of the profile.

## Dead ends (expensive to rediscover)

- **Transitive deps aren't resolvable from the repo path.** First version imported `createUserMessage` from `@deepseek-ai/dsh-llm`; boot failed with `ERR_MODULE_NOT_FOUND` because paios depends only on `@deepseek-ai/dsh` *directly* — pnpm doesn't symlink transitive packages into the top-level `node_modules`. Fixes: (a) go **dependency-free** (build the message literal by hand — what we did); or (b) load the plugin from a location whose `node_modules` chain has the dep (e.g. inside the profile dir, whose hoisted `node_modules` does resolve `dsh-llm`). For real `@paios/*` packages this is a non-issue — they'll declare their dsh deps.
- **Stale-log / reboot race.** A `pkill … ; sleep ; nohup pnpm dsh … &` one-liner raced (pattern also matched the just-launched process) and left a stale truncated log, which looked like the fix hadn't applied. Kill and launch as **separate** steps, use a fresh log path, and verify the file independently (`node -e "import(...)"`) before trusting a boot log.

## Sandbox interaction (a real paios design signal)

The wake task aimed at `/tmp/paios-spike-01.txt`, **outside** the workspace-write policy. The woken agent hit the approval gate and requested **`escalate sandbox to danger-full-access`** — and did so **per command** (two prompts, for two write attempts), i.e. a coarse *session-wide* full-access escalation rather than a scoped one-file grant. Sandbox + approval are demonstrably live even for a plugin-initiated, human-absent turn.

## Implications for `@paios/triggers` / the POC

- **The seam is real and matches decision D4.** `@paios/triggers` is: `TriggerSource → resolve target agent(s) via ctx.agents → agent.send(msg, 'next-turn', true)` (or `followup`). `schedule`, `webhook`, and `fswatch` sources all reduce to "produce a `UserMessage` and call the wake." No framework fighting; no internals. Proceed to Phase 2 with confidence.
- **Agent resolution is a design choice we now own:** wake all idle agents, a specific resident by `SessionId`, or the one the trigger names. The host-context `agent/created` + `list()` pattern gives triggers full visibility.
- **Unattended action hits the approval wall (the central resident tension, now concrete).** Two mitigations for Phase 3/4, both without weakening the gate: (1) target **workspace-relative** action paths so triggered work stays inside workspace-write; (2) configure explicit sandbox **write-roots** for the resident's known outputs. A blanket `danger-full-access` for an always-on resident is exactly what hard rule 3 warns against — design the resident's action surface to not need it.
- **`followup` vs `send`:** `followup` is the clean default (one wake = one new turn). Reserve `send(..., target, wakeup)` for when a trigger must land on `next-step` of an already-running turn, or deliver-without-waking (`wakeup:false`) for context-only ingress.
- Spike 02 (schedule/jobs) can now ask the sharper question: does dsh's own `schedule`/`jobs` fire this same wake path from *its* callbacks, so the `schedule` TriggerSource is a thin adapter rather than our own timer?
