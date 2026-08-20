# References — `dsh` docs, install, and verified facts

## Repo & install

- Upstream: <https://github.com/deepseek-ai/deepseek-harness> (MIT). Default branch `master`.
- npm package: `@deepseek-ai/dsh` (bin: `dsh`). Latest verified: `0.1.0-rc.6`.
- Local checkout on this machine: `~/workspace/deepseek-harness` (built; `pnpm dsh` works). Node `^22.19 || >=24`, pnpm via corepack (pinned `pnpm@11.7.0`).

### Pin decision log (bumps are deliberate — AGENTS.md rule 2)

- **`@deepseek-ai/dsh@0.1.0-rc.6` — HOLD** (decided 2026-08-16, upgrade drill / finding 08). rc.6 is the newest published release: npm `0.1.0` line is `rc.2 / rc.3 / rc.6`, and **both `latest` and `next` dist-tags point to `rc.6`** (published 2026-08-13, verified 2026-08-16). No `rc.7` exists, so the forward bump is a **no-op**. Retrospective seam diff rc.5→rc.6 (checkout `47f943859` vs. installed store) found **every depended-on contract byte-identical** (`Agent.followup/send`, `SessionId`, `UserMessage`, `TokenUsage`, `agentPresets.mount`, `agent-loop` `sessionId`/`resumeSessionId`, `assistant/message.usage`); cordis `4.0.1` is separately pinned and outside the rc line. Workspace green on rc.6 (`typecheck`/`build`/`test` 47). **Re-run the drill at the next real rc** (rc.7 / `0.2.0`) — and note the forward install must first re-acquire the expired codex-subscription tarball (findings 00/05), a hazard this no-op drill did not exercise. → [`specs/findings/08-upgrade-drill.md`](../findings/08-upgrade-drill.md).

### Verified CLI facts (rc.6) — the README's `dsh run` is superseded

```sh
dsh --profile web                        # web UI; flags: --host --port --trusted-host
dsh --profile headless "<task>"          # one-shot: final answer to stdout, exit, no port
dsh --profile tui                        # interactive terminal UI over SSH (no browser/port)
npx @deepseek-ai/dsh@latest --profile web # zero-install; first run ~2-3 min (builds native landlock sandbox)
```

- Web UI default: `http://127.0.0.1:3080` (loopback). Reach remotely via SSH tunnel or authenticated proxy — the endpoint has **no auth**; `--trusted-host` is a browser-origin fence, not access control.
- Config/state per machine: `$DSH_HOME/settings.yaml`; secrets in `$DSH_HOME/.credentials.yaml` (Settings → Models in the UI). Providers: DeepSeek, OpenAI/Anthropic catalog, or any custom OpenAI-compatible endpoint (→ local models).
- Landlock sandbox confirmed active in the host LSM stack on the target kernel (5.15).

## Key docs to read first (paths under `~/workspace/deepseek-harness/`)

Start here to orient:

- `README.md`, `docs/architecture.md`, `docs/cordis-primer.md` — the big picture and the kernel model.
- `docs/glossary.md`, `docs/module-graph.md`, `docs/graph-atlas.md` — vocabulary and how packages relate.

Core agent model & persistence:

- `docs/subsystems/core.md` — the agent/loop spine, the `Agent` handle, **inbox**, `send`/wakeup, creation & `resume`.
- `docs/subsystems/session.md` — the event-sourced session log (durable memory).
- `docs/agent-lifecycle.md` — turn/step lifecycle sequence (how work flows and wakes the driver).
- `docs/subsystems/goal.md` — durable goals and phases.
- `docs/subsystems/compaction.md` — between-turn maintenance (a worked example of "agent acts on its own between turns").

Autonomy / process / capability seams (the "OS" surface):

- `packages/schedule/`, `packages/jobs/` — **scheduling & background jobs** (read the package READMEs; docs may be thin — verify what's wired).
- `docs/subsystems/subagent.md` — multi-agent, resident/continuable children, report/interrupt.
- `docs/subsystems/tools.md`, `docs/subsystems/code-runtime.md`, `docs/subsystems/filesystem.md`, `docs/subsystems/shell.md` (and `subprocess`, `terminal`, `lsp`) — the syscall surface.
- `docs/subsystems/sandbox.md`, `docs/subsystems/approval.md`, `docs/subsystems/credentials.md`, `docs/subsystems/guard*` — security/identity.
- `docs/subsystems/mcp.md` — external tool integration.
- `docs/subsystems/extensions.md` + the dynamic Cordis runner — runtime self-extension.

Web / transport (for anything UI-homed):

- `docs/api-gateway.md` — the typed `@Remote` RPC gateway (`ctx.apiProxy`), `agentId` resolution.
- `docs/subsystems/web-server.md`, `docs/subsystems/client-modules.md` — the carrier and the browser plugin/boot-graph system.
- Architecture note: `.agents/notes/implemented/architecture/2026-07-24-web-config-tree-boot-and-transport-layering.md` — how `dsh web` composes and how the transport splits (gateway / carrier / connection / modules / hmr).

Extending `dsh` (how we add "paios" as plugins):

- `docs/cordis-tutorial/` (01–07) and `docs/cordis-api/` — writing Cordis plugins/services.
- `docs/cookbook/adding-a-tool.md`, `docs/cookbook/adding-a-package.md`, `docs/cookbook/adding-an-llm-adapter.md`, `docs/cookbook/extension-cookbook.md`.
- `docs/user/develop/` — the plugin/tool authoring guide from the user side.
- `docs/user/guide/providers.md` — configuring models/providers (incl. custom/local endpoints).
- `AGENTS.md`, `docs/AGENTS.md` — conventions for agents working in the repo.
- `packages/acp/`, `packages/subagent/subagent-acp`, `packages/examples/acp-demo` — ACP, if/when federation matters.

## Codex subscription provider (decision 2026-08-15)

- Plugin: <https://github.com/WSL043/dsh-codex-subscription> — community dsh plugin exposing ChatGPT/Codex subscription models in dsh's model selector (OAuth login, local credential storage, quota display in sidebar).
- **Pinned commit:** `e056db575c7de4c80c29c615717ad4908b160bf0` (2026-08-15). Targets dsh `0.1.0-rc.6` — same as our pin.
- Install: `dsh plugin` command on Linux (see the repo README); configure via Settings → Codex Subscription in the web UI.
- Risks and fallback recorded in [`decisions.md`](./decisions.md) (D5).

## Community

- GitHub Discussions and the Discord (linked from the repo README). **Before building deep against a seam, check whether upstream is already shipping it** (e.g. external triggers, multi-host/connection UI) — cheap to ask, avoids duplicated churn.
