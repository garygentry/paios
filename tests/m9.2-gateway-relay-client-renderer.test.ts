import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ConnectionManagerError } from '../packages/connection-manager/src/index.js'
import { parseHandoffTicket } from '../packages/conversation/src/index.js'
import { GatewayRelay } from './m9-harness/gateway-relay.js'
import { Supervisor, probeMaterial } from './m9-harness/supervisor.js'
import { WebClient } from './m9-harness/web-client.js'

// M9.2 — real gateway relay + client renderer (the client half, real I/O). Stands up
// the standing ADR-0003 gateway relay between a REAL M8/M9 node process and the SHIPPED
// client-half packages (connection-manager, projection-store, routing, ui-runtime,
// conversation), driven over real loopback sockets. It is the real-I/O analogue of
// M3.3+M3.5+M4.2+M4.3 (as M8.2 was of M5.5, M9.1 of M7.1): the client-half seams —
// reconnect, routing, runtime, the responsive conversation — driven against a real node
// through a real relay for the first time. See plans/m9.2-gateway-relay-client-renderer.md.
//
// The deterministic axis uses the STUBBED model (no egress) and asserts INVARIANTS: the
// M2.4 no-gap/duplicate cursor over a REAL socket drop, node autonomy across a real
// suspension (rule 3), the M4.4 device-handoff byte-identity, and the responsive layout
// concession — now folded from REAL node events. Real-provider cost/latency is the
// M8.4/M9.1 axis (the client half adds no provider evidence). Skips on EPERM/openssl.

const NODE_ID = 'node_alpha'
const WORKSPACE_ID = 'workspace_alpha'
const SESSION_ID = 'session_m92'
const HANDSHAKE_TIMEOUT_MS = 4000
const PHONE = { width: 390 }
const DESKTOP = { width: 1440 }

let baseDir: string
let workspacePath: string
let unavailable: string | undefined
const supervisors: Supervisor[] = []
const relays: GatewayRelay[] = []
const clients: WebClient[] = []

beforeAll(() => {
  baseDir = mkdtempSync(join(tmpdir(), 'paios-m92-'))
  workspacePath = join(baseDir, 'workspace')
  mkdirSync(join(workspacePath, '.git'), { recursive: true })
  unavailable = probeMaterial(baseDir)
})

afterAll(async () => {
  for (const client of clients) await client.close()
  for (const relay of relays) await relay.dispose()
  for (const supervisor of supervisors) await supervisor.dispose()
  if (baseDir) rmSync(baseDir, { recursive: true, force: true })
})

function newSupervisor(kind: string): Supervisor {
  const supervisor = Supervisor.create({
    nodeId: NODE_ID, label: 'Alpha', workspaceId: WORKSPACE_ID, workspacePath,
    sessionId: SESSION_ID, baseDir: join(baseDir, kind), dbPath: join(baseDir, `${kind}.db`),
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
  })
  supervisors.push(supervisor)
  return supervisor
}

async function newRelay(sup: Supervisor, bearer: string): Promise<GatewayRelay | undefined> {
  const relay = GatewayRelay.create({
    nodeId: NODE_ID, nodePort: sup.port, material: sup.material, bearer, handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
  })
  relays.push(relay)
  const started = await relay.start()
  return 'denied' in started ? undefined : relay
}

function newClient(relayPort: number, bearer: string, deviceId: string, viewport: { width: number }): Promise<WebClient> {
  return WebClient.connect({ relayPort, bearer, nodeId: NODE_ID, deviceId, viewport, timeoutMs: HANDSHAKE_TIMEOUT_MS })
}

const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

// Poll a catch-up until the durable cursor advances past a floor (a real detached turn
// becoming durable while the client is away — bounded retries, stubbed model is fast).
async function catchUpBeyond(client: WebClient, floor: number, attempts = 60): Promise<number> {
  for (let i = 0; i < attempts; i += 1) {
    const cursor = await client.catchUp(SESSION_ID)
    if (cursor !== null && cursor > floor) return cursor
    await delay(25)
  }
  throw new Error(`durable turn did not appear beyond ${floor}`)
}

describe('@paios M9.2 gateway relay + client renderer (real I/O)', () => {
  it('relays a real node to the shipped client half: auth, turn, render, real reconnect, suspension, handoff', async context => {
    if (unavailable) { context.skip(); return }
    const bearer = randomBytes(24).toString('base64url')
    const sup = newSupervisor('main')
    const booted = await sup.boot(false)
    if ('denied' in booted) { context.skip(); return }
    const relay = await newRelay(sup, bearer)
    if (!relay) { context.skip(); return }

    // --- Authenticated web session: a valid bearer connects through the relay ---
    const phone = await newClient(relay.listenPort, bearer, 'device_phone', PHONE)
    clients.push(phone)

    // --- End-to-end: create a durable session + drive one bounded turn through the relay ---
    const created = await phone.createSession(SESSION_ID, WORKSPACE_ID)
    expect(created).toMatchObject({ kind: 'session', summary: { sessionId: SESSION_ID, activation: 'live' } })
    const turn = await phone.prompt(SESSION_ID, 'ping')
    expect(turn).toMatchObject({ kind: 'turn-done', status: 'ok' })
    const c1 = turn.lastSeq as number

    // --- Catch up the client from the real node over the relay (no gap/duplicate) ---
    phone.openSubscription(SESSION_ID)
    const applied1 = await phone.catchUp(SESSION_ID)
    expect(applied1).toBe(c1)
    // The activity projection folded from REAL node events (the first real fold — M3.4).
    const summary1 = phone.summary(SESSION_ID)!
    expect(summary1.sourceSeq).toBe(c1)

    // --- Render: the responsive conversation view produced from REAL node state ---
    const phoneView = phone.view(SESSION_ID, PHONE)
    expect(phoneView.sessionId).toBe(SESSION_ID)
    expect(phoneView.resume).toEqual({ lastAppliedSeq: c1, caughtUp: true })
    expect(phoneView.layout.breakpoint).toBe('compact')
    // narrow-screen vs desktop is a pure width concession over the SAME node state.
    const desktopView = phone.view(SESSION_ID, DESKTOP)
    expect(desktopView.layout.breakpoint).toBe('expanded')
    expect(desktopView.stream).toEqual(phoneView.stream)
    // Fail-closed control invariant (M4.3): an enabled control is dispatchable.
    if (phoneView.controls.prompt.enabled) {
      expect(phone.plan({ protocolVersion: 1, requestId: 'req_0001', nodeId: NODE_ID, sessionId: SESSION_ID, type: 'session.interrupt', payload: {} }).outcome).toBe('dispatchable')
    }

    // --- Real reconnect: a genuine socket drop, then resume from the retained cursor ---
    phone.disconnect()
    const resume = await phone.reconnect()
    // The manager drove the reconnect from the retained cursor (the transport contract).
    expect(resume[0]).toMatchObject({ nodeId: NODE_ID, sessionId: SESSION_ID, afterSeq: c1 })
    // A batch that starts BEYOND the retained cursor is a fail-closed gap (M2.4).
    expect(() => phone.manager.applyBatch({ nodeId: NODE_ID, sessionId: SESSION_ID, afterSeq: c1 + 5, throughSeq: c1 + 6, caughtUp: true }))
      .toThrow(ConnectionManagerError)
    const applied1b = await phone.catchUp(SESSION_ID)
    expect(applied1b).toBe(c1) // caught up, nothing new, no duplicate

    // --- Suspension (rule 3): the node completes a DETACHED turn while the client is gone ---
    const accepted = await phone.prompt(SESSION_ID, 'work-while-i-am-away', true)
    expect(accepted).toMatchObject({ kind: 'accepted' })
    phone.disconnect() // real socket drop; the node keeps working
    await phone.reconnect()
    const c2 = await catchUpBeyond(phone, c1)
    expect(c2).toBeGreaterThan(c1) // the detached turn became durable with no client attached
    expect(phone.summary(SESSION_ID)!.sourceSeq).toBe(c2)

    // --- Device handoff (M4.4 over real I/O): a second device continues the session ---
    const ticket = phone.handoffTicket(SESSION_ID)!
    expect(ticket).toMatchObject({ handoffVersion: 1, sessionId: SESSION_ID, nodeId: NODE_ID })
    const carried = parseHandoffTicket(JSON.parse(JSON.stringify(ticket)))
    expect(carried.sessionId).toBe(SESSION_ID)
    const desktop = await newClient(relay.listenPort, bearer, 'device_desktop', DESKTOP)
    clients.push(desktop)
    desktop.openSubscription(SESSION_ID) // a fresh device replays from the start
    const desktopCursor = await desktop.catchUp(SESSION_ID)
    expect(desktopCursor).toBe(c2)
    // One node-owned event order → byte-identical activity projection on both devices.
    expect(JSON.stringify(desktop.summary(SESSION_ID))).toBe(JSON.stringify(phone.summary(SESSION_ID)))

    // --- No leak: no key, bearer, body, path, or address crosses a view/ticket/summary ---
    const blob = JSON.stringify(ticket) + JSON.stringify(phoneView) + JSON.stringify(desktop.view(SESSION_ID))
      + JSON.stringify(phone.summary(SESSION_ID)) + bearer.slice(0, 0)
    for (const sentinel of [bearer, 'work-while-i-am-away', 'sha256:', '.internal:8443', 'BEGIN']) {
      expect(blob).not.toContain(sentinel)
    }

    console.error(JSON.stringify({ axis: 'deterministic', c1, c2, desktopCursor, handoffSeq: ticket.lastAppliedSeq }))
  }, 180_000)

  it('refuses a client with a wrong bearer (fail-closed authenticated web session)', async context => {
    if (unavailable) { context.skip(); return }
    const bearer = randomBytes(24).toString('base64url')
    const sup = newSupervisor('auth')
    const booted = await sup.boot(false)
    if ('denied' in booted) { context.skip(); return }
    const relay = await newRelay(sup, bearer)
    if (!relay) { context.skip(); return }
    await expect(newClient(relay.listenPort, 'wrong-bearer', 'device_x', PHONE)).rejects.toThrow(/unauthenticated/)
  }, 120_000)

  it('refuses a subscription to a session the relay cannot route (fail-closed routing)', async context => {
    if (unavailable) { context.skip(); return }
    const bearer = randomBytes(24).toString('base64url')
    const sup = newSupervisor('route')
    const booted = await sup.boot(false)
    if ('denied' in booted) { context.skip(); return }
    const relay = await newRelay(sup, bearer)
    if (!relay) { context.skip(); return }
    const client = await newClient(relay.listenPort, bearer, 'device_r', PHONE)
    clients.push(client)
    const code = await client.subscribeExpectingRouteError('session_never_created')
    expect(code).toBe('unknown-session')
  }, 120_000)
})
