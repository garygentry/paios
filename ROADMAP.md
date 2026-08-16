# paios — Roadmap

The plan from here to the POC north star: **a single resident agent on this box that a timer or an external event wakes to act on a standing goal, viewed through the server-homed web UI.** Framing lives in [`specs/charter/`](./specs/charter/); locked decisions in [`specs/charter/decisions.md`](./specs/charter/decisions.md); current position in [`HANDOFF.md`](./HANDOFF.md).

## Phase 0 — Baseline ⬅ next

Prove the pinned stack runs: `@deepseek-ai/dsh@0.1.0-rc.6`, web profile, Codex subscription provider, one interactive turn, sandbox on.

- Work: [`spikes/00-baseline/`](./spikes/00-baseline/)
- **Exit:** `specs/findings/00-baseline.md` written; a turn completed against the Codex provider (or a recorded fallback).

## Phase 1 — Spikes & findings

Answer the poc-wedge open questions against the real thing. Spikes 01–03 in order; 04 rides along as observation.

- Work: [`spikes/01-wakeup-ingress/`](./spikes/01-wakeup-ingress/), [`02-schedule-jobs/`](./spikes/02-schedule-jobs/), [`03-resume/`](./spikes/03-resume/), [`04-ui-surface/`](./spikes/04-ui-surface/)
- **Exit:** findings 01–04 written. Go/no-go on the dsh bet: if wakeup-from-a-plugin (spike 01) fights the framework, stop and reassess before Phase 2 — that's the thesis-critical seam.

## Phase 2 — `@paios/triggers`

Design and build the unified trigger seam (decision D4) in `packages/`, shaped by the findings: `TriggerSource → send({wakeup})`, with `schedule`, `webhook`, and `fswatch` sources. Depends only on dsh's service seams, never internals.

- **Exit:** all three sources demonstrably wake an idle agent; unit tests for the seam; package README documents the abstraction.

## Phase 3 — Resident POC assembly

Compose the actual resident: a `profiles/` yaml stacking the web profile + `@paios/triggers`, a standing goal (via `goal/`, or seeded instructions if goals are heavier than needed), run foreground on this box.

- **Exit — the wedge's success criteria, verified end to end:**
  1. Resident agent configured with a standing goal
  2. Woken without a human prompt (timer *and* at least one external source) and takes a real action
  3. Memory/goal survives a process restart
  4. Visible/steerable through the server-homed web UI
  5. All paios code in `@paios/*` packages — no dsh fork
- Write the demo script + results as a finding.

## Phase 4 — Hardening (only after the POC feels real)

- **Per-wake budget guard ✅ DONE** (2026-08-16, finding 06 / decision D8) — `@paios/budget`: rolling-window token + rate caps, accounts every turn via `session/event`, gates firings at the waker. Demonstrated live on both caps. The gating item; the resident is now safe to leave running unattended.
- systemd user unit (with lingering) so the resident survives reboots/disconnects — `ExecStop` must SIGTERM (clean flush for resume)
- Goal re-arm — auto-continue an active goal after restart (`update_goal action resume` / a `goals.resume()` plugin)
- Sandbox/approval posture review for unattended action (pin workspace write-roots)
- Cleaner resume story (automate create-once → `resumeSessionId`)
- Upgrade drill: bump the dsh pin one rc, record what breaks

## Explicitly later / out of scope (noted, not built)

- Multi-host federation, one-pane fleet view (host-side aggregator over ACP is the blessed path)
- Phone/tailnet presence layer
- Auth hardening, multi-user
- Real trigger integrations beyond the POC three (Telegram, mail, calendar — the webhook source is their future seam)
