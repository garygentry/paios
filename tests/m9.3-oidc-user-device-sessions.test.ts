import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GatewayRelay } from './m9-harness/gateway-relay.js'
import { GatewayAuth } from './m9-harness/gateway-auth.js'
import { OidcError, OidcIssuer } from './m9-harness/oidc-issuer.js'
import { Gateway, Supervisor, probeMaterial } from './m9-harness/supervisor.js'
import { WebClient } from './m9-harness/web-client.js'
import { sha256B64Url } from './m9-harness/ed25519.js'

// M9.3 — real OIDC user + revocable device sessions (real I/O). Replaces the M9.2
// single-user BEARER seam with the ADR-0004 browser-auth flow: a real Authorization-Code
// + PKCE (S256) ceremony against a throwaway issuer establishes a user session bound to a
// device record, and the gateway mints a signed @paios/capability CallerAssertion the
// NODE validates via the shipped CapabilityAuthorizer (M2.6). It is the real-I/O analogue
// of M2.2/M2.6's minting side. See plans/m9.3-oidc-user-device-sessions.md.
//
// Deterministic axis (stubbed model): asserts the node ALLOWS a validly-signed assertion,
// ENFORCES device revocation locally (rule 4), and FAIL-CLOSES a forged/wrong-audience
// assertion — over real sockets + a real dsh runtime. Skips on EPERM/openssl.

const NODE_ID = 'node_alpha'
const WORKSPACE_ID = 'workspace_alpha'
const SESSION_ID = 'session_m93'
const HANDSHAKE_TIMEOUT_MS = 4000
const PHONE = { width: 390 }
const DESKTOP = { width: 1440 }
// The fixed transport window the node anchors assertion/grant validity to (M8.4/M9.1).
const NOW = '2026-08-21T12:00:00.000Z'
const ISSUER = 'https://issuer.paios.test'
const CLIENT_ID = 'paios-gateway'
const REDIRECT_URI = 'https://gateway.paios.test/callback'
const OIDC_SUBJECT = 'oidc-subject-0001'

let baseDir: string
let workspacePath: string
let unavailable: string | undefined
const supervisors: Supervisor[] = []
const relays: GatewayRelay[] = []
const clients: WebClient[] = []

beforeAll(() => {
  baseDir = mkdtempSync(join(tmpdir(), 'paios-m93-'))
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

function newIssuer(): OidcIssuer {
  return new OidcIssuer({ issuer: ISSUER, subject: OIDC_SUBJECT, clientId: CLIENT_ID, redirectUri: REDIRECT_URI, nowMs: () => Date.parse(NOW) })
}

function newAuth(issuer: OidcIssuer): GatewayAuth {
  return new GatewayAuth({
    issuer, clientId: CLIENT_ID, redirectUri: REDIRECT_URI, gatewayServiceId: 'service_gateway',
    now: NOW, assertionTtlMs: 4 * 60_000, deviceTtlMs: 24 * 60 * 60_000,
    // Single-user: the configured issuer subject maps to one paios user.
    mapSub: sub => (sub === OIDC_SUBJECT ? 'user_gary' : 'user_unknown'),
  })
}

async function bootNode(kind: string, auth: GatewayAuth): Promise<Supervisor | undefined> {
  const sup = Supervisor.create({
    nodeId: NODE_ID, label: 'Alpha', workspaceId: WORKSPACE_ID, workspacePath,
    sessionId: SESSION_ID, baseDir: join(baseDir, kind), dbPath: join(baseDir, `${kind}.db`),
    handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS,
    callerAuth: { gatewaySignerKeyId: auth.signerKeyId, gatewayAssertionPublicKeyB64: auth.assertionPublicKeyB64, grantTtlMs: 60 * 60_000 },
  })
  supervisors.push(sup)
  const booted = await sup.boot(false)
  return 'denied' in booted ? undefined : sup
}

async function newRelay(sup: Supervisor, auth: GatewayAuth): Promise<GatewayRelay | undefined> {
  const relay = GatewayRelay.create({ nodeId: NODE_ID, nodePort: sup.port, material: sup.material, handshakeTimeoutMs: HANDSHAKE_TIMEOUT_MS, auth })
  relays.push(relay)
  const started = await relay.start()
  return 'denied' in started ? undefined : relay
}

function newClient(relayPort: number, deviceId: string, viewport: { width: number }): Promise<WebClient> {
  return WebClient.connect({ relayPort, oidc: true, nodeId: NODE_ID, deviceId, viewport, timeoutMs: HANDSHAKE_TIMEOUT_MS })
}

describe('@paios M9.3 real OIDC user + revocable device sessions (real I/O)', () => {
  it('authenticates via OIDC/PKCE, mints a signed assertion the node validates, and runs a bounded turn', async context => {
    if (unavailable) { context.skip(); return }
    const issuer = newIssuer()
    const auth = newAuth(issuer)
    const sup = await bootNode('main', auth)
    if (!sup) { context.skip(); return }
    const relay = await newRelay(sup, auth)
    if (!relay) { context.skip(); return }

    // --- Real OIDC/PKCE browser auth → the gateway binds a device + user session ---
    const phone = await newClient(relay.listenPort, 'device_phone', PHONE)
    clients.push(phone)

    // --- Create the session + a bounded turn: the node VALIDATES the signed assertion ---
    const created = await phone.createSession(SESSION_ID, WORKSPACE_ID)
    expect(created).toMatchObject({ kind: 'session', summary: { sessionId: SESSION_ID, activation: 'live' } })
    const turn = await phone.prompt(SESSION_ID, 'ping')
    expect(turn).toMatchObject({ kind: 'turn-done', status: 'ok' }) // authorized end-to-end
    const c1 = turn.lastSeq as number

    // --- Render under enforcement (narrow-screen unchanged from M9.2) ---
    phone.openSubscription(SESSION_ID)
    const applied = await phone.catchUp(SESSION_ID)
    expect(applied).toBe(c1)
    expect(phone.view(SESSION_ID, PHONE).layout.breakpoint).toBe('compact')
    expect(phone.view(SESSION_ID, DESKTOP).layout.breakpoint).toBe('expanded')

    // --- Mobile device-session matrix: a user-session drop → reconnect + RE-AUTH ---
    phone.disconnect()
    await phone.reconnect() // re-dials → the gateway re-runs the OIDC ceremony
    const turn2 = await phone.prompt(SESSION_ID, 'again') // a fresh assertion, still valid
    expect(turn2).toMatchObject({ kind: 'turn-done', status: 'ok' })
    expect(turn2.lastSeq as number).toBeGreaterThan(c1)

    // --- No leak: no id_token, verifier, assertion signature, key, or address surfaces ---
    const blob = JSON.stringify(turn) + JSON.stringify(turn2) + JSON.stringify(phone.view(SESSION_ID, PHONE))
    for (const sentinel of ['EdDSA', 'sha256:', 'BEGIN', 'code_', ISSUER]) {
      expect(blob).not.toContain(sentinel)
    }
  }, 120_000)

  it('refuses a wrong PKCE code_verifier at the token endpoint (fail-closed PKCE)', () => {
    const issuer = newIssuer()
    const verifier = 'the-real-verifier-0001'
    const { code } = issuer.authorize({
      clientId: CLIENT_ID, redirectUri: REDIRECT_URI, codeChallenge: sha256B64Url(verifier),
      codeChallengeMethod: 'S256', scope: 'openid', state: 's', nonce: 'n',
    })
    // A wrong verifier does not hash to the bound challenge → invalid_grant.
    expect(() => issuer.token({ code, codeVerifier: 'a-different-verifier', clientId: CLIENT_ID, redirectUri: REDIRECT_URI }))
      .toThrow(OidcError)
    // And the code is single-use: even the RIGHT verifier is now spent (invalid_grant).
    expect(() => issuer.token({ code, codeVerifier: verifier, clientId: CLIENT_ID, redirectUri: REDIRECT_URI }))
      .toThrow(OidcError)
  })

  it('enforces device revocation at the node (principal-revoked) and refuses re-auth at the gateway', async context => {
    if (unavailable) { context.skip(); return }
    const issuer = newIssuer()
    const auth = newAuth(issuer)
    const sup = await bootNode('revoke', auth)
    if (!sup) { context.skip(); return }
    const relay = await newRelay(sup, auth)
    if (!relay) { context.skip(); return }

    const phone = await newClient(relay.listenPort, 'device_phone', PHONE)
    clients.push(phone)
    await phone.createSession(SESSION_ID, WORKSPACE_ID)
    expect(await phone.prompt(SESSION_ID, 'before-revoke')).toMatchObject({ kind: 'turn-done', status: 'ok' })

    // Revoke the device (ADR-0004 lost-device recovery): mark it at the gateway AND
    // distribute the revocation to the node (the enforcement point — rule 4).
    await relay.revokeDevice('device_phone')

    // The node now denies an otherwise-valid assertion for the revoked device.
    const denied = await phone.prompt(SESSION_ID, 'after-revoke')
    expect(denied).toMatchObject({ kind: 'error', code: 'principal-revoked' })

    // And a FRESH auth for the revoked device is refused at the gateway (fail-closed).
    await expect(newClient(relay.listenPort, 'device_phone', PHONE)).rejects.toThrow(/unauthenticated/)

    // A DIFFERENT (non-revoked) device for the same user still works — independent scope.
    const desktop = await newClient(relay.listenPort, 'device_desktop', DESKTOP)
    clients.push(desktop)
    expect(await desktop.prompt(SESSION_ID, 'other-device')).toMatchObject({ kind: 'turn-done', status: 'ok' })
  }, 120_000)

  it('the node fail-closes a forged or wrong-audience assertion (it validates, not trusts the gateway)', async context => {
    if (unavailable) { context.skip(); return }
    const issuer = newIssuer()
    const auth = newAuth(issuer) // the node pins THIS gateway's assertion key
    const sup = await bootNode('forge', auth)
    if (!sup) { context.skip(); return }
    // A rogue gateway with its OWN signing key (a compromised/forged peer).
    const rogue = newAuth(issuer)
    const session = { userId: 'user_gary', deviceId: 'device_rogue' }

    // Talk to the node DIRECTLY (bypassing the honest relay) as the gateway peer.
    const direct = await Gateway.connect(sup.port, sup.material, NODE_ID, HANDSHAKE_TIMEOUT_MS)
    try {
      await direct.hello()
      const created = await direct.request({ kind: 'create-session', sessionId: 'session_forge', workspaceId: WORKSPACE_ID, principal: session })
      const grant = created.grant
      expect(grant).toBeDefined()

      // 1) A forged signature (rogue key the node does not pin) → assertion-invalid.
      const forged = rogue.mintAssertion(session, 'req_forge_1', NODE_ID)
      const r1 = await direct.request({ kind: 'prompt', sessionId: 'session_forge', text: 'x', requestId: 'req_forge_1', auth: { assertion: forged, grant } })
      expect(r1).toMatchObject({ kind: 'error', code: 'assertion-invalid' })

      // 2) A validly-signed assertion for the WRONG node audience → assertion-audience.
      const wrongAudience = auth.mintAssertion(session, 'req_aud_1', 'node_somewhere_else')
      const r2 = await direct.request({ kind: 'prompt', sessionId: 'session_forge', text: 'x', requestId: 'req_aud_1', auth: { assertion: wrongAudience, grant } })
      expect(r2).toMatchObject({ kind: 'error', code: 'assertion-audience' })

      // 3) A correctly-signed, correctly-audienced assertion IS accepted (control).
      const good = auth.mintAssertion(session, 'req_ok_1', NODE_ID)
      const r3 = await direct.request({ kind: 'prompt', sessionId: 'session_forge', text: 'x', requestId: 'req_ok_1', auth: { assertion: good, grant } })
      expect(r3).toMatchObject({ kind: 'turn-done', status: 'ok' })
    } finally {
      direct.close()
    }
  }, 120_000)
})
