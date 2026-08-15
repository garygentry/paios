# HANDOFF — state of paios

> Update this file whenever meaningful state changes (a spike lands, a decision flips, a phase completes). It is the first thing a new session reads.

**Last updated:** 2026-08-15 (spike 00 complete)

## What this repo is

A **personal AI OS**: a resident agent that lives on this machine — durable, sandboxed, woken by timers/external events, operated through a server-homed web UI — built as **plugins on top of DeepSeek Harness (`dsh`)**, never a fork. Full framing: [`specs/charter/README.md`](./specs/charter/README.md).

## Read order for a fresh session

1. This file
2. [`ROADMAP.md`](./ROADMAP.md) — the phase plan and where we are
3. [`specs/charter/decisions.md`](./specs/charter/decisions.md) — locked setup decisions (D1–D7)
4. The rest of [`specs/charter/`](./specs/charter/) as needed — premise, architecture notes on dsh, references into the dsh docs, the POC wedge
5. The next spike's `README.md` under [`spikes/`](./spikes/)

## Current state

- **Phase 0 complete; Phase 1 next.** Baseline proven end to end — see [`specs/findings/00-baseline.md`](./specs/findings/00-baseline.md).
- **Spike 00 ✅** (2026-08-15): pinned stack boots (`dsh@0.1.0-rc.6`, web profile on `127.0.0.1:3080`, loopback); Codex subscription provider authenticated (device-code), OpenRouter configured as fallback; one interactive turn completed on `openai-codex/gpt-5.3-codex-spark`; **sandbox/approval gate confirmed active** (Landlock in kernel LSM stack + approval prompt fired).
- `packages/` still intentionally empty (decision D3 — spikes before plugin design).
- Findings: `00-baseline.md` written. 01–04 still to do.

### Live config landed by spike 00
- `~/.dsh/` is `$DSH_HOME` (default). Web profile has `dsh-codex-subscription@0.2.6` (== pinned commit `e056db5`) in its bundle list.
- `~/.dsh/.credentials.yaml` (0600): `OPENAI_CODEX_SUBSCRIPTION_OAUTH` + `OPENROUTER_API_KEY`. Default model `openai-codex/gpt-5.3-codex-spark` in `~/.dsh/settings.yaml`.
- **Access from another host:** SSH tunnel from the client — `ssh -N -L 3080:127.0.0.1:3080 gary@grace` — never a LAN bind. Codex plugin **browser** login is broken over a tunnel (loopback callback to `localhost:1455` on the server); use **device-code** login. Plugin swallows real auth errors into `session.hostError` — see finding 00.
- Two pin follow-ups noted in finding 00 (not yet acted on): the tarball `add` baked an *expiring* signed URL into the profile `package.json`; and references.md should note `v0.2.6 == e056db5`.

## Next action

Run **spike 01** ([`spikes/01-wakeup-ingress/README.md`](./spikes/01-wakeup-ingress/README.md)) — the thesis-critical seam: confirm a **host plugin can wake an idle agent from outside any turn** via `ctx.agents` + `send({wakeup})`. Read `docs/subsystems/core.md` and `docs/agent-lifecycle.md` first (verify against installed `node_modules`, not the rc.5 checkout). Exit: `specs/findings/01-wakeup-ingress.md`. Guardrail: if it needs patching dsh internals, stop and check upstream Discussions/Discord.

> A `dsh --profile web` server is currently running in the background on `127.0.0.1:3080` (started this session).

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
