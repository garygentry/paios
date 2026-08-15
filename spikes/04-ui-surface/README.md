# Spike 04 — operating surface

**Question (wedge Q4):** does the stock web UI adequately show and steer a resident, event-woken agent — or do we need a small client plugin for a "resident dashboard"? (Strong preference: stock UI for the POC.)

## Method

Mostly observation, piggybacking on spikes 01–03:

1. While spike 01/02 wakeups fire, watch the stock UI: is the unprompted turn visible as it happens? Is it obvious *why* the agent woke (trigger attribution)? Can you steer/interrupt mid-turn?
2. After a spike-03 restart+resume, does the UI reattach to the resident cleanly?
3. List concrete gaps only if they block operating the POC — "nice to have" gaps go in the finding as later-phase notes, not work.
4. If (and only if) a gap blocks the POC, skim `docs/subsystems/client-modules.md` and `docs/api-gateway.md` to size a minimal client plugin. Do not build it in this spike.

## Exit criterion

`specs/findings/04-ui-surface.md`: verdict (stock UI sufficient / insufficient), the gap list with blocking vs. deferrable, and — if insufficient — a sized sketch of the minimal client plugin.
