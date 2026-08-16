# AGENTS.md — working in paios

Instructions for any agent (or human) working in this repo. `CLAUDE.md` imports this file — this is the single source of truth.

## Orient first

Read [`HANDOFF.md`](./HANDOFF.md) before doing anything — it holds current state, next action, and the key facts. Then [`ROADMAP.md`](./ROADMAP.md) for the phase plan. The charter ([`specs/charter/`](./specs/charter/)) is the why; don't re-litigate it — deviations get recorded in `specs/charter/decisions.md` with a reason.

## Hard rules

1. **Never fork, patch, or vendor dsh internals.** All paios behavior lives in our own `@paios/*` plugins depending on dsh's service seams (`ctx.agents`, inbox `send({wakeup})`, `schedule`/`jobs`). If a task seems to require touching dsh internals, stop and reconsider the seam; check upstream Discussions/Discord first.
2. **Pins are law.** dsh is exact-pinned (`0.1.0-rc.6`); the Codex plugin is commit-pinned. Never bump a pin as a side effect — bumping is its own deliberate task (see ROADMAP Phase 4), recorded in `specs/charter/references.md`.
3. **Sandbox and approvals stay on.** Never disable Landlock or approval flow for convenience — an unattended resident agent is exactly their use case.
4. **Web UI stays loopback.** Never bind dsh to `0.0.0.0` or a LAN address; the endpoint has no auth.
5. **Findings discipline.** A spike is done when its finding is written to `specs/findings/` (see the convention in [`specs/findings/README.md`](./specs/findings/README.md)) — not when the code runs. Dead ends go in the finding too.
6. **Keep `HANDOFF.md` current.** Update it whenever state meaningfully changes and before ending a work session.

## Layout

| Path | What / rules |
|---|---|
| `specs/charter/` | Premise, dsh architecture notes, references, POC wedge, decisions. Append, don't rewrite history. |
| `specs/findings/` | Spike answers — the real POC deliverable. |
| `spikes/NN-*/` | Throwaway experiments. **Never imported by `packages/`.** Run via `pnpm tsx spikes/...` from root. |
| `packages/` | `@paios/*` plugin packages. Empty until findings 01–04 exist (decision D3). |
| `profiles/` | dsh profile yaml for the resident (Phase 3+). |
| `plans/` | Forward work plans / session-kickoff prompts (one per phase). See [`plans/README.md`](./plans/README.md). |
| `ROADMAP.md` / `HANDOFF.md` | Phase plan / current state. |

## Environment & conventions

- **Toolchain:** pnpm 11.7.0 (corepack), Node ^22.19 ‖ ≥24, ESM (`"type": "module"`), strict TypeScript, vitest. `pnpm typecheck` / `pnpm test` from root.
- **dsh source reference:** `~/workspace/deepseek-harness` — read-only, for docs (`docs/`) and source-diving. It sits at **rc.5** while we pin rc.6: when the checkout and `node_modules/@deepseek-ai/dsh*` disagree, **`node_modules` is the truth**.
- **Key dsh docs** are indexed in [`specs/charter/references.md`](./specs/charter/references.md) — start there rather than grepping the checkout cold.
- **Running dsh:** `pnpm dsh --profile web` (UI at `http://127.0.0.1:3080`), `--profile headless "<task>"` for one-shots, `--profile tui` in a terminal. Config/state under `$DSH_HOME`.
- **Model provider:** Codex subscription plugin (decision D5 — read its risk notes before touching provider config). Fallback: DeepSeek API or any OpenAI-compatible endpoint via Settings → Models.
- **Naming:** `@paios/*`, private. Package code mirrors dsh's plugin conventions (see `docs/cordis-tutorial/` and `docs/cookbook/adding-a-package.md` in the checkout).
- **Commits:** conventional prefix by area (`charter:`, `spike:`, `triggers:`, `roadmap:`, `plans:`, `profiles:`); don't commit `$DSH_HOME` contents, credentials, or spike scratch output.
