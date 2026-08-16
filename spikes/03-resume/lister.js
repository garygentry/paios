// Spike 03 — read-only probe: does the web profile auto-resume agents on boot,
// with NO browser interaction? Logs ctx.agents.list() at boot and at intervals.
// Wakes/changes nothing. Load via lister.overlay.yml (--patch).

export const name = 'paios-spike03-lister'
export const inject = ['agents']

export function apply(ctx) {
  const log = (...a) => ctx.logger?.info?.('[paios-lister]', ...a) ?? console.log('[paios-lister]', ...a)
  const snapshot = (label) => {
    const agents = ctx.agents.list()
    if (agents.length === 0) { log(`${label}: 0 live agents`); return }
    for (const a of agents) log(`${label}: agent ${a.id} status=${a.status} events=${a.session?.events?.length ?? '?'}`)
  }
  log('loaded')
  snapshot('boot')
  const t1 = setTimeout(() => snapshot('t+3s'), 3_000)
  const t2 = setTimeout(() => snapshot('t+10s'), 10_000)
  ctx.on('agent/created', ({ agent }) =>
    log(`agent/created: ${agent.id} status=${agent.status} events=${agent.session?.events?.length ?? '?'}`))
  ctx.effect?.(() => () => { clearTimeout(t1); clearTimeout(t2) })
}
