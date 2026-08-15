# Finding 00 — baseline

- **Question:** Does our pinned stack actually run on this box — `@deepseek-ai/dsh@0.1.0-rc.6` from npm, web profile, Codex subscription provider — well enough to complete an interactive turn?
- **Verdict:** **Yes.** The pinned stack boots, the Codex subscription provider authenticates and drives a turn, the sandbox/approval gate is live, and an OpenRouter API key is configured as a working fallback. One caveat that cost real time: the Codex plugin's **browser** login is structurally incompatible with a headless-server + SSH-tunnel setup; **device-code** login is the correct path.
- **Verified against:** `@deepseek-ai/dsh@0.1.0-rc.6`; `dsh-codex-subscription@0.2.6` (release tag `v0.2.6` == pinned commit `e056db575c7de4c80c29c615717ad4908b160bf0`); `@earendil-works/pi-ai@0.82.1`.
- **Date:** 2026-08-15

## Working config

| Item | Value |
|---|---|
| Host | `grace` — Linux 5.15.0-185, Node v24.14.0, pnpm 11.7.0 |
| `$DSH_HOME` | `~/.dsh` (default; `DSH_HOME` unset) |
| Profiles | `~/.dsh/profiles/{web,headless}` — scaffolded on first boot |
| Web UI | `http://127.0.0.1:3080`, **loopback bind confirmed** (`ss`: `127.0.0.1:3080`, never `0.0.0.0`) |
| Credentials | `~/.dsh/.credentials.yaml`, mode `0600`, holds `OPENROUTER_API_KEY` + `OPENAI_CODEX_SUBSCRIPTION_OAUTH` |
| Default model | `openai-codex` / `gpt-5.3-codex-spark` (in `~/.dsh/settings.yaml`) |
| Fallback provider | OpenRouter — `llm-pi-ai.providers.openrouter.apiKeyEnv: OPENROUTER_API_KEY` |
| Sandbox | Landlock present in kernel LSM stack (`lockdown,capability,landlock,yama,apparmor`); **approval prompt fired** on a privileged action during the turn |

## Exact steps that worked

1. `pnpm install` already satisfied — `node_modules/@deepseek-ai/dsh` at `0.1.0-rc.6`.
2. Install the Codex plugin (matches the plugin README verbatim):
   ```sh
   pnpm exec dsh plugin --profile web add \
     https://github.com/WSL043/dsh-codex-subscription/releases/download/v0.2.6/dsh-codex-subscription.tgz
   ```
   Verified wired: `dsh --profile web --dump-config` shows `id: codex-subscription`; bundle appended to `~/.dsh/profiles/web/package.json`.
3. Boot: `pnpm dsh --profile web` → `dsh web: http://127.0.0.1:3080` (HTTP 200 on loopback).
4. Reach it from another machine (`yoda`) **without a LAN bind** — SSH tunnel from the client:
   ```sh
   # on yoda:
   ssh -N -L 3080:127.0.0.1:3080 gary@192.168.1.35     # or gary@grace over tailscale
   ```
   Then open `http://127.0.0.1:3080` on yoda. Origin stays `127.0.0.1:3080`, so dsh's `--trusted-host` fence is satisfied unchanged.
5. Settings → Codex Subscription → **Device-code sign-in** (NOT browser — see dead end below). Enter the shown user code at `auth.openai.com/codex/device`, sign in to ChatGPT. Token persisted to `.credentials.yaml`.
6. Also added an **OpenRouter** API key via Settings → Models as the config-swappable fallback (D5).
7. Completed one interactive turn on the Codex default model; a privileged action triggered the **approval prompt** → sandbox/approval flow confirmed active.

## Dead ends (the expensive part to rediscover)

- **Browser sign-in is a trap on a headless box reached over a tunnel.** pi-ai's Codex OAuth *browser* flow (`@earendil-works/pi-ai/dist/auth/oauth/openai-codex.js`) uses `REDIRECT_URI = http://localhost:1455/auth/callback` — a loopback callback server that runs **on grace**. After ChatGPT auth, the browser on yoda is redirected to *yoda's* `localhost:1455`, which has nothing → dead end. It also tries to `xdg-open` a browser on the display-less server. **Use device-code**, which polls server-side and needs no callback port — one `-L 3080` tunnel is sufficient for the whole flow.
- **"Sign-in failed. Try again." with no detail.** Both methods failed at one point with only a generic message. The plugin **swallows the real error**: `CodexLoginCoordinator` stores it in `session.hostError` and exposes only `error: "Codex login failed"` to the client; the RPC catch returns `"Codex request failed"`. Nothing is logged to the server console (confirmed: server stdout/stderr captured, only the boot line present). This is a real observability gap in the plugin — budget for it if Codex auth misbehaves again.
- **Isolating it:** a throwaway harness (in-memory credential store) driving `createModels().login("openai-codex","oauth",…)` reproduced the device-code flow end-to-end and returned a valid `user_code` — proving network, the OpenAI device-auth endpoint (`POST /api/accounts/deviceauth/usercode` → 200 from grace), pi-ai, and the credential-file path all work. The generic failures were **not** a stack problem; the working retry followed a **page reload + Cancel of the stuck browser-attempt session**, so a stale/aborted login session was the most likely trigger. Clearing state and using device-code resolved it.
- Credential-poisoning ruled out: neither `OPENAI_CODEX_SUBSCRIPTION_OAUTH` nor legacy `WSL043_OPENAI_CODEX_OAUTH` present in env or any `.env`; no pre-existing `.credentials.yaml`.

## Deviations from `specs/charter/references.md`

- **Pin form.** references.md names the Codex plugin by **commit** `e056db5`, but the plugin README only offers install by **release tarball** (`v0.2.6`). Confirmed via `git ls-remote`: **`refs/tags/v0.2.6` == `e056db575c7de4c80c29c615717ad4908b160bf0`** — same commit, no real divergence. references.md could note the tag equivalence.
- **Reproducibility hazard in the pin.** `dsh plugin add <tarball-url>` wrote a **signed, time-limited GitHub release-asset URL** (embedded expiring token, `se=2026-08-15T20:32:35Z`) into `~/.dsh/profiles/web/package.json` as the dependency spec. That URL will expire; a future `pnpm install` in that profile could fail to re-fetch. Mitigation to consider: vendor the `.tgz` locally and depend on the file path, or re-pin to the stable `.../releases/download/v0.2.6/…` URL (without the query token) if pnpm will accept it. Recorded here rather than acted on (pins are a deliberate task, not a side effect).
- **Provider.** Charter fallback was "DeepSeek API or Anthropic keys"; we used **OpenRouter** instead — same category (OpenAI-compatible catalog), config-only, no code impact (D5). Both Codex sub and OpenRouter are configured and working.

## Implications for `@paios/triggers` / the POC

- The pinned stack is a viable base — proceed to spike 01.
- **Residency + auth model:** the resident will run headless on grace, operated over a tunnel/tailnet. The Codex device-code token lives in `~/.dsh/.credentials.yaml` (0600) and auto-refreshes via pi-ai; no interactive re-auth per boot. Good for an unattended resident — but token expiry/refresh failure is a silent-death risk to watch in Phase 3+.
- **Quota exposure is real (D5):** default brain is the Codex subscription. The Phase 4 per-wake budget guard is non-negotiable before always-on, since triggers will fire turns unattended.
- **Approval gate is on by default and does prompt** — for an unattended resident this becomes a design question (spike 04 / Phase 4): who approves privileged actions when no human is watching? Note it now; don't weaken the gate for convenience (hard rule 3).
- **Plugin error opacity** (`session.hostError` swallowed) is worth remembering: when a `@paios/*` plugin sits on a dsh service seam and something upstream throws, surface errors ourselves rather than relying on generic host messages.
