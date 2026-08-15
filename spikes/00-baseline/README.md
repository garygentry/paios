# Spike 00 — baseline

**Question:** does our pinned stack actually run on this box — `@deepseek-ai/dsh@0.1.0-rc.6` from npm, web profile, Codex subscription provider — well enough to complete an interactive turn?

## Method

1. `pnpm install` at repo root (first run builds the native Landlock sandbox, ~2–3 min).
2. `pnpm dsh --profile web` → open `http://127.0.0.1:3080`.
3. Install the Codex subscription plugin per its README (pinned commit `e056db5`, see `specs/charter/references.md`), OAuth-login via Settings → Codex Subscription, select a Codex model.
4. Complete one interactive turn (any prompt). Confirm the Landlock sandbox is active (approval prompts fire on privileged actions).
5. Note where `$DSH_HOME` landed, what the settings/credentials files look like, and anything that fought us.

## Exit criterion

`specs/findings/00-baseline.md` recording: working config, exact install steps that worked (the plugin README may drift), sandbox status, and any deviation from `specs/charter/references.md`.

## Fallback

If the Codex plugin fails, don't burn time — switch to DeepSeek API or Anthropic keys (Settings → Models), record the failure in the finding, and move on. Provider is swappable by design (D5).
