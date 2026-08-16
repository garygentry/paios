# Finding 04 — operating surface (stock web UI)

- **Question (wedge Q4):** Does the stock web UI adequately show and steer a resident, event-woken agent — or do we need a client plugin for a "resident dashboard"?
- **Verdict:** **Stock UI is sufficient for the POC.** It reattaches to the resident after restart, shows unprompted (trigger-driven) turns live, **attributes the trigger for free** (labels the injected message with its plugin source), and lets the operator interrupt mid-turn. All observed gaps are deferrable nice-to-haves; none block operating the POC. No client plugin needed for Phase 3.
- **Verified against:** `@deepseek-ai/dsh@0.1.0-rc.6` web profile; observed live against the spike-03 resident (`session-0644b400`) woken by the spike-04 trigger.
- **Date:** 2026-08-16

## What was observed (live, operator at the browser over the SSH tunnel)

Setup: the spike-03 declarative resident live at boot + a workspace-relative trigger ([`waker.js`](../../spikes/04-ui-surface/waker.js), [`observe.overlay.yml`](../../spikes/04-ui-surface/observe.overlay.yml)) firing an unprompted turn.

1. **Reattach after restart — ✓ clean.** After a full process kill + restart, reconnecting the browser to the resident session loaded the complete prior history. The operator picks up exactly where things were.
2. **Unprompted turn is visible live — ✓.** The trigger-woken turn appeared and streamed in the UI with no human action.
3. **Trigger attribution — ✓✓ (better than expected, out of the box).** The stock UI rendered the wake as **"Context injection — `paios-spike04-waker`"**, i.e. it shows a plugin/host-sourced message *distinctly from a human message* and names the source plugin. Combined with the message text, it is obvious the agent was **triggered, not asked**. The woken turn's own reply confirmed it ("I was triggered automatically (not asked by a human)…"). This means paios triggers get legible attribution in the stock UI simply by using a descriptive `source.plugin` name — no custom UI required.
4. **Steer/interrupt mid-turn — ✓ works.** Hitting stop during a long streaming response **halted the turn promptly**. The in-progress streamed text then disappeared (an aborted turn does not commit its partial assistant message — expected). Interrupt is effective and clean from the operator's seat.

Bonus confirmation of finding 01/00: the workspace-relative action (`printf … >> ./paios-spike-04.txt` in the resident's own cwd) ran `exit_code 0` with **no sandbox-escalation prompt** — validating the finding-01 guidance to keep triggered actions inside the workspace.

## Gaps (all deferrable — none block the POC)

- **Partial output discarded on interrupt.** A cancelled turn's streamed text vanishes rather than being kept as a truncated bubble. Minor operator-experience nit; not a correctness issue. (Not deeply verified whether it's durably dropped vs. only un-rendered — the durable `turn/end` carries an `aborted` outcome either way.)
- **Attribution is generic.** "Context injection + plugin name" is enough to know *a* trigger fired and which plugin, but not a rich, at-a-glance "why" (which schedule/webhook/rule, with metadata). Fine for the POC's few triggers; a richer trigger-provenance surface is a later-phase nice-to-have.
- **No fleet/at-a-glance resident status.** To see the resident's state (idle/running, last wake time) you open its session; there's no dashboard listing residents and their trigger activity. Not needed for a single-resident POC; relevant only if/when multiple residents or a fleet view matter (explicitly out of scope per ROADMAP).
- **Session discovery on reconnect.** The operator navigates to the resident session manually; there's no "this is the resident, jump here" affordance. Trivial with one known session.

## Implications for the POC / `@paios/triggers`

- **Phase 3 uses the stock web UI as-is** — no `client/*` plugin in scope. This keeps the POC lean and honors the charter's loopback-only, stock-surface preference.
- **Design triggers for legibility:** every `@paios/triggers` source should set a **descriptive `source.plugin`** (and clear message framing) so the stock UI's built-in attribution reads well — e.g. `plugin: 'paios-schedule'`, `'paios-webhook'`, `'paios-fswatch'`. That is the cheapest possible "why did it wake" surface and it already works.
- **Operating model confirmed:** watch + steer + interrupt a resident entirely through the stock UI over an SSH tunnel. The operator can always take the wheel mid-turn (interrupt) — important for an unattended resident that occasionally needs a human to stop it.
- **If a client plugin is ever justified** (later phase, not now): the smallest useful one would be a "resident dashboard" — list residents with status + last-wake + trigger provenance, and a jump-to-session link. Sizing it would start from `docs/subsystems/client-modules.md` + `docs/api-gateway.md`. Deferred; not built.

## Note

Observation-only spike (per its brief); no code beyond the throwaway trigger used to produce a watchable turn. The interrupt behavior (partial-output-vanishes) was observed, not traced to source — good enough for a UI-adequacy verdict.
