# profiles/

dsh profile yaml for the paios resident agent lives here once there is one — a boot config (ordered plugin/patch stack) composing the stock `web` profile with our `@paios/*` plugins and the standing goal.

Empty until Phase 3 of [`ROADMAP.md`](../ROADMAP.md). During spikes, use stock profiles (`dsh --profile web`) and `$DSH_HOME` config directly.

Deployment reminder: web UI stays on loopback (`127.0.0.1:3080`); reach it via SSH tunnel or tailnet, never a raw LAN bind — the endpoint has no auth.
