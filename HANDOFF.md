# HANDOFF — state of paios

> Update this file whenever meaningful state changes (a spike lands, a decision flips, a phase completes). It is the first thing a new session reads.

**Last updated:** 2026-08-15

## What this repo is

A **personal AI OS**: a resident agent that lives on this machine — durable, sandboxed, woken by timers/external events, operated through a server-homed web UI — built as **plugins on top of DeepSeek Harness (`dsh`)**, never a fork. Full framing: [`specs/charter/README.md`](./specs/charter/README.md).

## Read order for a fresh session

1. This file
2. [`ROADMAP.md`](./ROADMAP.md) — the phase plan and where we are
3. [`specs/charter/decisions.md`](./specs/charter/decisions.md) — locked setup decisions (D1–D7)
4. The rest of [`specs/charter/`](./specs/charter/) as needed — premise, architecture notes on dsh, references into the dsh docs, the POC wedge
5. The next spike's `README.md` under [`spikes/`](./spikes/)

## Current state

- **Phase 0, not started.** Charter written and decided; repo scaffolded (pnpm workspace, spike briefs, findings convention). **No spike has run yet; `pnpm install` has not been verified.**
- `packages/` is intentionally empty (decision D3 — spikes before plugin design).
- No findings exist yet in `specs/findings/`.

## Next action

Run **spike 00** ([`spikes/00-baseline/README.md`](./spikes/00-baseline/README.md)): `pnpm install`, boot `pnpm dsh --profile web`, install the Codex subscription plugin, complete one turn, write `specs/findings/00-baseline.md`.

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
