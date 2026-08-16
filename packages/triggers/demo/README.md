# @paios/triggers — live demo

Proves the Phase 2 exit criterion: **all three sources demonstrably wake an idle agent** — the real built `@paios/triggers` package (not a `file://` throwaway) composed into the web profile, waking the declarative resident.

## Run it

The plugin loader resolves a bundle/patch `name` from the **profile dir**
(`$DSH_HOME/profiles/web/`), not the workspace (finding 01's resolution caveat).
Link the package into the profile's `node_modules` once so the bare name resolves
(the compiled `lib/` imports only Node built-ins, so nothing else needs linking):

```sh
mkdir -p ~/.dsh/profiles/web/node_modules/@paios
ln -sfn "$PWD/packages/triggers" ~/.dsh/profiles/web/node_modules/@paios/triggers
pnpm --filter @paios/triggers build      # ensure lib/ is current

pnpm dsh --profile web --patch packages/triggers/demo/triggers.demo.overlay.yml
```

Then, with the resident idle:

```sh
# schedule — fires on its own every 45s (no action needed)

# fswatch — touch a file in the watched dir
date +%s > web-site-workspace/trigger-inbox/ping

# webhook — loopback POST with the shared token
curl -XPOST -H 'x-paios-token: demo-token' \
  --data 'demo webhook wake' http://127.0.0.1:3099/trigger
#   without the token → HTTP 401, no wake
```

> Phase 3 replaces the manual symlink: the resident `profiles/resident.yml` will
> declare `@paios/triggers` as a proper profile dependency so the bare name
> resolves without hand-linking.

## Observed (2026-08-16, dsh 0.1.0-rc.6, resident `session-0644b400`)

```
[paios-triggers] started source: schedule
[paios-triggers] started source: fswatch
[paios-triggers] started source: webhook
[paios-triggers] ready — 3 source(s), target: session session-0644b400-…
[paios-triggers] [webhook] listening on http://127.0.0.1:3099/trigger
[paios-triggers] [schedule] fired (interval 45000ms) → woke 1 agent(s)
[paios-triggers] [fswatch] fired (change ping)        → woke 1 agent(s)
[paios-triggers] [webhook]  fired (POST /trigger)      → woke 1 agent(s)
```

- Each fire resolved the resident by its stable `sessionId` and drove a full turn (finding 01 path).
- Ports bound **loopback only** (`127.0.0.1:3080`, `127.0.0.1:3099`) — hard rule 4.
- Webhook token enforced: no token → **401** (no wake); correct token → **200**.
- Framing asked for a one-sentence reply — cheap turns, no tool use, no sandbox escalation (findings 00/01/04).
