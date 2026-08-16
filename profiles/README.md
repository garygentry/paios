# profiles/

dsh profile config for the paios **resident** (Phase 3+). The resident is a
composition overlay, not a fork: it stacks the stock `web` profile with our
`@paios/*` plugins, a standing-directive persona, and a preset that gives the
resident its tools.

## Contents

- [`resident.yml`](./resident.yml) — the **source of truth** for the resident's
  boot config. It is a top-level loader-patch array (same grammar as a `--patch`
  overlay). It is not loaded from here; it is **copied** into the provisioned
  profile as its `cordis.patch.yml`.
- [`presets/paios-resident/`](./presets/) — the resident's agent preset (a
  trimmed `standard` with no persona row, so the standing directive survives).
  Also **copied** — into the dsh user preset root, since the CLI hard-overrides
  the configured preset roots (finding 05).

## Provisioning the `resident` profile (once)

The stock `web` profile depends on the codex plugin as an **expired signed
tarball** that can't be re-fetched — so never `pnpm install` from scratch. Copy
the installed profile and hand-wire our packages instead:

```sh
pnpm -r build                                                   # build @paios/* lib/
cp -r ~/.dsh/profiles/web ~/.dsh/profiles/resident             # inherits node_modules incl. codex
mkdir -p ~/.dsh/profiles/resident/node_modules/@paios
ln -sfn "$PWD/packages/triggers" ~/.dsh/profiles/resident/node_modules/@paios/triggers
ln -sfn "$PWD/packages/resident" ~/.dsh/profiles/resident/node_modules/@paios/resident
cp -r profiles/presets/paios-resident ~/.dsh/.agent-presets/    # the always-scanned user preset root
cp profiles/resident.yml ~/.dsh/profiles/resident/cordis.patch.yml
pnpm dsh --profile resident --dump-config                       # verify before booting
```

Re-run the last two lines whenever `resident.yml` or the preset changes.
(The `link:` `@paios/*` deps in the profile's `package.json` are documentary;
the symlinks above are what the loader actually resolves by bare name.)

## Running

`pnpm dsh --profile resident` — web UI on `http://127.0.0.1:3080`, webhook on
`3099`, **loopback only** (hard rule 4; reach it via SSH tunnel or tailnet,
never a LAN bind — the endpoint has no auth). **Stop with SIGTERM**
(`kill -TERM <dsh pid>`) so the session log flushes; an abrupt kill tears it and
the next resume can't cleanly adopt it (finding 05).

**Session identity:** `resident.yml` uses `resumeSessionId` (strict resume — the
reliable path). The very first boot must instead use `sessionId` (same value) to
*create* the session, then swap back to `resumeSessionId`. Why: resume-or-create
is broken for a config resident (it collides on restart). Full rationale +
provisioning notes in [`specs/findings/05-resident-poc.md`](../specs/findings/05-resident-poc.md).
