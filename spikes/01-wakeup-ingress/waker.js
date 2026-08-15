// Spike 01 — throwaway host plugin: wake an idle agent from OUTSIDE any turn.
//
// Thesis under test: an external event (here, a plain setTimeout standing in for
// a real trigger) can be turned into an agent wakeup from a host plugin, with no
// human prompt. Uses only public dsh service seams (ctx.agents + Agent.followup);
// NEVER touches dsh internals (AGENTS.md hard rule 1).
//
// Authored as ESM .js on purpose: the installed `dsh` bin runs plain Node with no
// TypeScript loader, so a .ts plugin would fail to import (finding 01).
//
// Load via a --patch overlay that inserts this module by absolute file:// name;
// see waker.overlay.yml in this dir. Kept DEPENDENCY-FREE on purpose: paios only
// depends on @deepseek-ai/dsh directly, so transitive packages like dsh-llm are
// not resolvable as bare imports from this repo path (finding 01). A UserMessage
// is plain data, so we build the literal by hand — a randomUUID() MessageId (the
// IDs are branded strings) plus role/content/source.

import { randomUUID } from 'node:crypto'

export const name = 'paios-spike01-waker'
// Stay pending until the agent registry exists, then apply() runs at boot,
// outside any agent turn — exactly the ingress point paios needs.
export const inject = ['agents']

const WAKE_DELAY_MS = 30_000
const OUTFILE = '/tmp/paios-spike-01.txt'

export function apply(ctx) {
  const log = (...a) => ctx.logger?.info?.('[paios-waker]', ...a) ?? console.log('[paios-waker]', ...a)
  log(`loaded; will wake each idle agent ~${WAKE_DELAY_MS / 1000}s after it appears`)

  const scheduled = new Set() // agent ids we've already armed a wake for

  const armWake = (agent) => {
    if (scheduled.has(agent.id)) return
    scheduled.add(agent.id)
    log(`armed wake for agent ${agent.id} (status=${agent.status})`)
    const timer = setTimeout(() => wake(agent), WAKE_DELAY_MS)
    // Clean up if the plugin unloads before the timer fires.
    ctx.effect?.(() => () => clearTimeout(timer))
  }

  const wake = (agent) => {
    // Re-resolve the live handle; the one from the event may be stale.
    const live = ctx.agents.get(agent.id) ?? agent
    const ts = new Date().toISOString()
    if (live.status !== 'idle') {
      log(`agent ${live.id} is ${live.status}, not idle — skipping wake at ${ts}`)
      return
    }
    log(`WAKING idle agent ${live.id} at ${ts} via followup()`)
    try {
      live.followup({
        id: randomUUID(),
        role: 'user',
        content: [{
          type: 'text',
          text:
            `You were woken by the paios spike-01 host plugin at ${ts} — no human sent this. ` +
            `Append exactly one line to the file ${OUTFILE} (create it if missing): ` +
            `"woken at ${ts}". Then reply with one short sentence confirming you did it.`,
        }],
        source: { kind: 'plugin', plugin: name },
      })
      log(`followup() accepted for agent ${live.id}`)
    } catch (err) {
      log(`followup() THREW for agent ${live.id}:`, err?.message ?? String(err))
    }
  }

  // Existing idle agents at boot.
  for (const a of ctx.agents.list()) armWake(a)
  // Agents that appear later (host-context listener => receives all agents).
  ctx.on('agent/created', ({ agent }) => armWake(agent))
}
