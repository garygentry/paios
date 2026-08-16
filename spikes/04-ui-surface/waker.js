// Spike 04 — trigger for UI observation. Wakes the resident ~60s after it goes
// live, targeting a WORKSPACE-RELATIVE file (inside the resident's own cwd) so the
// woken turn stays within workspace-write and does NOT trigger a sandbox escalation
// prompt — a clean, normal unprompted turn to watch in the stock UI.
// Load together with the resident config via observe.overlay.yml.

import { randomUUID } from 'node:crypto'

export const name = 'paios-spike04-waker'
export const inject = ['agents']

const WAKE_DELAY_MS = 30_000 // fire soon after reconnect so the operator can interrupt it live

export function apply(ctx) {
  const log = (...a) => ctx.logger?.info?.('[paios-spike04]', ...a) ?? console.log('[paios-spike04]', ...a)
  const armed = new Set()
  const arm = (agent) => {
    if (armed.has(agent.id)) return
    armed.add(agent.id)
    log(`armed wake for ${agent.id} in ${WAKE_DELAY_MS / 1000}s`)
    const t = setTimeout(() => {
      const live = ctx.agents.get(agent.id) ?? agent
      if (live.status !== 'idle') { log(`${live.id} not idle, skipping`); return }
      const ts = new Date().toISOString()
      log(`WAKING ${live.id} at ${ts}`)
      live.followup({
        id: randomUUID(),
        role: 'user',
        content: [{
          type: 'text',
          text:
            `[paios trigger: scheduled wake — INTERRUPT TEST] You were woken automatically at ${ts} ` +
            `by the paios spike-04 trigger — no human sent this. Think step by step and write a slow, ` +
            `detailed ~10-sentence explanation of how an event-driven resident AI agent differs from a ` +
            `request-driven chatbot. Take your time and be thorough — the operator may interrupt you ` +
            `mid-response on purpose to test steering. Do not use any tools; just write prose.`,
        }],
        source: { kind: 'plugin', plugin: name },
      })
      log(`followup() accepted for ${live.id}`)
    }, WAKE_DELAY_MS)
    ctx.effect?.(() => () => clearTimeout(t))
  }
  for (const a of ctx.agents.list()) arm(a)
  ctx.on('agent/created', ({ agent }) => arm(agent))
}
