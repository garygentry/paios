import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ServiceLifecycle, ServiceLifecycleError } from '../packages/service-lifecycle/src/index.js'
import { Gateway, Supervisor, probeMaterial } from './m9-harness/supervisor.js'

// M9.1 — continuous standing pilot (real I/O). Turns the ephemeral M8 harness into
// a STANDING, supervised node and drives the shipped M7.1 `@paios/service-lifecycle`
// contract for real — the real-I/O analogue of M7.1 (as M8.3 was of M3.6/M5.6). A
// real supervisor keeps a long-lived node process up across reconnect churn, a
// repeated crash→respawn loop, a compressed cert rotation, and a graceful drain→stop,
// projecting M7.1 health per phase and a retention decision over a real log accrual.
// See plans/m9.1-continuous-standing-pilot.md.
//
// The deterministic axis uses the STUBBED model (no egress) and asserts INVARIANTS
// (the M2.4 no-gap/duplicate cursor; the M7.1 phase/generation/health/retention
// shapes). Two skip-gated axes keep CI fast/portable (the M8.4 precedent): a
// duration-gated soak and a key-gated real-cost run, both recorded in the finding.

const NODE_ID = 'node_alpha'
const WORKSPACE_ID = 'workspace_alpha'
const SESSION_ID = 'session_m91'
const HANDSHAKE_TIMEOUT_MS = 4000

// Cost axis — the M8.4 real DeepSeek provider over an env-supplied key (rule 4).
const KEY_ENV = 'PAIOS_M91_PROVIDER_KEY'
const PROVIDER_BASE_URL = process.env.PAIOS_M91_BASE_URL ?? 'https://api.deepseek.com'
const MODEL = process.env.PAIOS_M91_MODEL ?? process.env.DEEPSEEK_MODEL ?? 'deepseek-chat'
const REAL_KEY = process.env.PAIOS_M91_API_KEY ?? process.env.DEEPSEEK_API_KEY
const SOAK_MS = Number.parseInt(process.env.PAIOS_M91_SOAK_MS ?? '0', 10)

let baseDir: string
let workspacePath: string
let unavailable: string | undefined
const supervisors: Supervisor[] = []

beforeAll(() => {
  baseDir = mkdtempSync(join(tmpdir(), 'paios-m91-'))
  workspacePath = join(baseDir, 'workspace')
  mkdirSync(join(workspacePath, '.git'), { recursive: true })
  unavailable = probeMaterial(baseDir)
})

afterAll(async () => {
  for (const supervisor of supervisors) await supervisor.dispose()
  if (baseDir) rmSync(baseDir, { recursive: true, force: true })
})

function newSupervisor(kind: string, real?: { key: string }): Supervisor {
  const supervisor = Supervisor.create({
    nodeId: NODE_ID,
    label: 'Alpha',
    workspaceId: WORKSPACE_ID,
    workspacePath,
    sessionId: SESSION_ID,
    baseDir: join(baseDir, kind),
    dbPath: join(baseDir, `${kind}.db`),
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    ...(real
      ? {
          realProvider: { model: MODEL, maxTokens: 16, apiKeyEnv: KEY_ENV, baseURL: PROVIDER_BASE_URL },
          providerKeyEnv: { name: KEY_ENV, value: real.key },
        }
      : {}),
  })
  supervisors.push(supervisor)
  return supervisor
}

// One connect → prompt (bounded turn) → replay(no-gap/dup) → disconnect cycle against
// the standing node. Returns the new durable cursor. `create` opens the session on the
// first cycle; later cycles (incl. after a respawn/rotation) reuse the resumed session.
async function churn(sup: Supervisor, prevCursor: number | null, create: boolean): Promise<number> {
  const gw = await Gateway.connect(sup.port, sup.material, NODE_ID, HANDSHAKE_TIMEOUT_MS)
  try {
    const welcome = await gw.hello()
    expect(welcome).toMatchObject({ kind: 'welcome', node: { nodeId: NODE_ID, protocolVersion: 1 } })
    await sup.awaitGatewayAuth()
    if (create) {
      const session = await gw.request({ kind: 'create-session', sessionId: SESSION_ID, workspaceId: WORKSPACE_ID })
      expect(session).toMatchObject({ kind: 'session', summary: { sessionId: SESSION_ID, activation: 'live' } })
    }
    const turn = await gw.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'ping' })
    expect(turn.kind).toBe('turn-done')
    expect(turn.status).toBe('ok')
    const cursor = turn.lastSeq as number
    expect(cursor).toBeGreaterThan(prevCursor ?? 0)
    // Reconnect-from-cursor with no gap/duplicate (M2.4 — the coverage cursor chains
    // from the last applied point to the new durable end).
    await gw.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: prevCursor })
    const replay = await gw.readReplay(prevCursor)
    expect(replay.throughSeq).toBe(cursor)
    expect(replay.eventSeqs).toEqual([...replay.eventSeqs].sort((a, b) => a - b))
    await gw.request({ kind: 'stream-dispose' })
    return cursor
  } finally {
    gw.close()
  }
}

describe('@paios M9.1 continuous standing pilot (real I/O)', () => {
  it('drives the M7.1 lifecycle over a real supervised standing node: boot→ready, churn, repeated crash→respawn, cert rotation, graceful stop', async context => {
    if (unavailable) { context.skip(); return }
    const sup = newSupervisor('main')

    // --- Supervised boot → ready (M7.1 start + serve; health.ready) ---
    const booted = await sup.boot(false)
    if ('denied' in booted) { context.skip(); return }
    expect(sup.phase).toBe('ready')
    const readyHealth = sup.health('ready')
    expect(readyHealth).toMatchObject({ serviceId: NODE_ID, phase: 'ready', node: 'alive', ready: true })
    const gen1 = sup.foldedRegistry().services[0]!
    expect(gen1).toMatchObject({ serviceId: NODE_ID, phase: 'ready', generation: 1 })

    // --- Standing operation across reconnect churn (same pid, monotonic cursor) ---
    const pid1 = sup.pid
    let cursor: number | null = null
    cursor = await churn(sup, cursor, true)
    cursor = await churn(sup, cursor, false)
    expect(sup.pid).toBe(pid1) // the same long-lived process served every cycle

    // --- Repeated supervised crash → respawn → continuity (a loop, not a one-shot) ---
    for (let round = 0; round < 2; round += 1) {
      await sup.crash()
      expect(sup.phase).toBe('failed')
      const respawned = await sup.boot(true) // fresh generation, resume on same DB
      if ('denied' in respawned) { context.skip(); return }
      expect(sup.phase).toBe('ready')
      expect(sup.pid).not.toBe(pid1) // a genuinely new process
      // Continuity across the restart: the client resumes from its last cursor with
      // no gap/duplicate against persistence a now-dead process wrote (M8.3 loop).
      cursor = await churn(sup, cursor, false)
    }
    const afterCrashes = sup.foldedRegistry().services[0]!
    expect(afterCrashes.generation).toBe(3) // boot + 2 respawns

    // --- Compressed cert rotation → re-establish → continuity ---
    const rotated = await sup.rotate() // graceful stop + fresh material + reboot (same DB)
    if ('denied' in rotated) { context.skip(); return }
    expect(sup.phase).toBe('ready')
    expect(sup.foldedRegistry().services[0]!.generation).toBe(4)
    cursor = await churn(sup, cursor, false) // new CA/leaf, durable session intact

    // --- Health across phases (derived ready gate) ---
    expect(sup.health('ready').ready).toBe(true)
    expect(sup.health('draining').ready).toBe(false)
    expect(sup.health('stopped').ready).toBe(false)

    // --- Retention over the REAL accrual of standing-run log segments ---
    expect(sup.segments.length).toBeGreaterThan(2)
    const plan = sup.retentionPlan({ maxSegments: 2, maxAgeMs: 3_600_000 }, new Date().toISOString())
    expect(plan.retain.length).toBe(2)
    expect(plan.prune.length).toBe(sup.segments.length - 2)
    expect(new Set([...plan.retain, ...plan.prune]).size).toBe(sup.segments.length)

    // --- Graceful drain → stop (exit 0), distinct from the SIGKILL crash edge ---
    const exitCode = await sup.drainAndStop()
    expect(exitCode).toBe(0)
    const finalRegistry = sup.foldedRegistry()
    expect(finalRegistry.services[0]).toMatchObject({ phase: 'stopped', generation: 4 })

    // --- Reboot survival: the registry rebuilds byte-identically from node-owned
    // records via `fromRecords` (rules 3, 8) ---
    expect(sup.rebuiltRegistry()).toEqual(finalRegistry)

    console.error(JSON.stringify({
      axis: 'deterministic',
      generations: finalRegistry.services[0]!.generation,
      records: sup.records.length,
      finalCursor: cursor,
      segments: sup.segments.length,
      retained: plan.retain.length,
    }))
  }, 180_000)

  it('refuses an abrupt stop without a prior drain (M7.1 no-kill edge — always runs, pure)', () => {
    const lifecycle = new ServiceLifecycle(NODE_ID)
    const at = new Date().toISOString()
    lifecycle.start(at)
    lifecycle.serve(at)
    // `stop` requires a prior `drain` (the M1.2 quiescent-disposal contract runs first).
    expect(() => lifecycle.stop(at, { isQuiesced: () => true })).toThrow(ServiceLifecycleError)
    try {
      lifecycle.stop(at, { isQuiesced: () => true })
    } catch (error) {
      expect((error as ServiceLifecycleError).code).toBe('illegal-transition')
    }
    // And a clean drain → stop refused while work has NOT quiesced (fail-toward-safe).
    lifecycle.drain(at)
    expect(() => lifecycle.stop(at, { isQuiesced: () => false })).toThrow(ServiceLifecycleError)
  })

  it('accrues stability over a duration-gated SOAK (operator-run; skips in CI)', async context => {
    if (unavailable || SOAK_MS <= 0) { context.skip(); return }
    const sup = newSupervisor('soak')
    const booted = await sup.boot(false)
    if ('denied' in booted) { context.skip(); return }
    let cursor: number | null = null
    cursor = await churn(sup, cursor, true)
    const deadline = Date.now() + SOAK_MS
    let cycles = 1
    let crashes = 0
    while (Date.now() < deadline) {
      // Interleave a crash→respawn every few cycles to exercise long-run recovery.
      if (cycles % 5 === 0) {
        await sup.crash()
        const respawned = await sup.boot(true)
        if ('denied' in respawned) break
        crashes += 1
      }
      cursor = await churn(sup, cursor, false)
      cycles += 1
    }
    const exitCode = await sup.drainAndStop()
    expect(exitCode).toBe(0)
    console.error(JSON.stringify({ axis: 'soak', soakMs: SOAK_MS, cycles, crashes, generations: sup.foldedRegistry().services[0]!.generation, finalCursor: cursor }))
    expect(cycles).toBeGreaterThan(1)
  }, 3_600_000)

  it('accrues REAL model cost/latency over a standing run (key-gated; skips without a key)', async context => {
    if (unavailable || !REAL_KEY) { context.skip(); return }
    const sup = newSupervisor('cost', { key: REAL_KEY })
    const booted = await sup.boot(false)
    if ('denied' in booted) { context.skip(); return }
    // A few real bounded turns over the standing node; assert invariants (cursor
    // advances, no gap/duplicate) — content is non-deterministic.
    let cursor: number | null = null
    const latencies: number[] = []
    cursor = await realChurn(sup, cursor, true, latencies)
    cursor = await realChurn(sup, cursor, false, latencies)
    const exitCode = await sup.drainAndStop()
    expect(exitCode).toBe(0)
    console.error(JSON.stringify({ axis: 'cost', model: MODEL, turns: latencies.length, latencies, finalCursor: cursor }))
    expect(latencies.every(ms => ms >= 0)).toBe(true)
  }, 300_000)
})

// A real-provider churn cycle: same shape as `churn` but records the model latency.
async function realChurn(sup: Supervisor, prevCursor: number | null, create: boolean, latencies: number[]): Promise<number> {
  const gw = await Gateway.connect(sup.port, sup.material, NODE_ID, HANDSHAKE_TIMEOUT_MS)
  try {
    await gw.hello()
    await sup.awaitGatewayAuth()
    if (create) {
      await gw.request({ kind: 'create-session', sessionId: SESSION_ID, workspaceId: WORKSPACE_ID })
    }
    const turn = await gw.request({ kind: 'prompt', sessionId: SESSION_ID, text: 'Reply with the single word: ok.' })
    expect(turn.kind).toBe('turn-done')
    expect(turn.status).toBe('ok')
    if (typeof turn.latencyMs === 'number') latencies.push(turn.latencyMs)
    const cursor = turn.lastSeq as number
    expect(cursor).toBeGreaterThan(prevCursor ?? 0)
    await gw.request({ kind: 'stream-open', sessionId: SESSION_ID, afterSeq: prevCursor })
    const replay = await gw.readReplay(prevCursor)
    expect(replay.throughSeq).toBe(cursor)
    await gw.request({ kind: 'stream-dispose' })
    return cursor
  } finally {
    gw.close()
  }
}
