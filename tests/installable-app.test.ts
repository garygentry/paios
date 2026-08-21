import { describe, expect, it } from 'vitest'
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore } from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  appManifest,
  cachePolicyFor,
  cachePolicyForResource,
  parseCallerContext,
  projectAppLifecycle,
  type AppLifecycleInput,
  type CacheDirective,
  type CallerContext,
  type ConnectionView,
  type ResourceRole,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'
import {
  ConversationError,
  deepLinkFor,
  deriveHandoff,
  meetsHandoffFloor,
  parseDeepLink,
  projectConversationView,
  type ConversationOptions,
  type Viewport,
} from '../packages/conversation/src/index.js'

// M4.6 — installable web app.
//
// "Installable" is a set of PURE contracts and view-models: a manifest + icon set,
// a fail-closed caching policy (shell/static only; node-owned read models always
// re-derived), deep links that are the URL form of the M4.4 handoff ticket, and an
// install/suspension/reconnect lifecycle view-model. No service worker, socket,
// timer, wire, or DOM is added — the real shell assembly consumes these contracts.
//
// Deterministic and offline: opaque IDs, an injected clock, real M2.4/M3.x/M4.x
// instances. No network, socket, timer, model, credential, or DOM.

const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const clockMs = Date.parse(now) - 5_000 // last contact 5s ago — fresh within the 60s horizon
const maxAgeMs = 60_000
const options: ConversationOptions = { now, maxAgeMs }
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1440 }
const NODE = 'node_alpha'
const SESSION = 'session_code'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return { protocolVersion: 1, nodeId: NODE, sessionId: SESSION, seq, occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString() }
}
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'cold' } },
  { ...base(1), type: 'message.user', data: { text: 'start-on-phone-body', truncated: false } },
  { ...base(2), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } },
  { ...base(3), type: 'message.assistant', data: { text: 'assistant-working-body', truncated: false } },
  { ...base(4), type: 'approval.requested', data: { approvalId: 'ap_write', operation: 'workspace.write', expiresAt: '2026-08-20T12:10:00.000Z' } },
]
const LATEST = 4

function nodeSnapshot(): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId: NODE, fingerprint: fingerprint(7),
      keyGeneration: 1, enrolledAt: '2026-08-20T10:00:00.000Z', credentialExpiresAt: '2026-08-20T18:00:00.000Z',
      lifecycle: 'active', revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1, nodeId: NODE, label: `Node ${NODE}`, lifecycle: 'alive', health: 'alive',
      observedAt, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'node-alpha.internal:8443' }],
    revision: 1, observedAt,
  }
}
function sessionSnapshot(): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: SESSION, nodeId: NODE, workspaceId: 'ws_repo', kind: 'coding',
      createdAt: '2026-08-20T11:00:00.000Z', lastActivityAt: '2026-08-20T11:30:00.000Z',
      lifecycle: 'open', activation: 'live', activity: 'running', lastEventSeq: LATEST,
    },
    revision: 1, observedAt,
  }
}
function sharedControlPlane(): { nodes: NodeRegistry; sessions: SessionDirectory } {
  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot())
  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot())
  return { nodes, sessions }
}

class FakeClock implements Clock {
  constructor(private ms = clockMs) {}
  now(): number { return this.ms }
}
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}
function batchOf(afterSeq: number | null, throughSeq: number | null, caughtUp = true): Record<string, unknown> {
  return { nodeId: NODE, sessionId: SESSION, afterSeq, throughSeq, caughtUp }
}
function eventsBetween(afterSeq: number | null, throughSeq: number): readonly Ev[] {
  const lo = afterSeq === null ? 0 : afterSeq + 1
  return EVENTS.filter(e => (e.seq as number) >= lo && (e.seq as number) <= throughSeq)
}

class Device {
  readonly manager = new ConnectionManager({ clock: new FakeClock(), transport: new RecordingTransport() })
  readonly store: ProjectionStore
  readonly caller: CallerContext
  constructor(
    private readonly cp: { nodes: NodeRegistry; sessions: SessionDirectory },
    deviceId: string,
    private readonly viewport: Viewport,
  ) {
    this.store = new ProjectionStore({ nodes: cp.nodes })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId, requestId: 'req_0001' })
  }
  open(afterSeq: number | null): void {
    this.manager.openConnection(NODE)
    this.manager.subscribe(NODE, SESSION, afterSeq)
    this.manager.recordConnected(NODE)
  }
  apply(afterSeq: number | null, throughSeq: number, caughtUp = true) {
    const outcome = this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    const ingest = this.store.ingest({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: eventsBetween(afterSeq, throughSeq) })
    return { outcome, ingest }
  }
  private views(): UiRuntimeViews {
    const connections: ConnectionView = {
      getConnection: nodeId => this.manager.connectionOf(nodeId),
      getSubscription: (nodeId, sessionId) => {
        const s = this.manager.subscriptionOf(sessionId)
        return s && s.nodeId === nodeId ? s : undefined
      },
    }
    return { nodes: this.cp.nodes, sessions: this.cp.sessions, connections, activity: this.store, routing: { nodes: this.cp.nodes, sessions: this.cp.sessions } }
  }
  view(sessionId = SESSION) {
    return projectConversationView(this.views(), this.caller, sessionId, this.viewport, options)
  }
}

describe('M4.6 — installability manifest and icon set', () => {
  it('is a static, host-free, frozen contract with a complete icon set', () => {
    const manifest = appManifest()
    expect(manifest.name).toBe('Paios')
    expect(manifest.display).toBe('standalone')
    // start_url/scope/id are relative to the shell's own origin — no host, no node.
    expect(manifest.start_url).toBe('.')
    expect(manifest.scope).toBe('/')
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/)
    // A complete installable icon set: 192 + 512, both `any` and `maskable`.
    expect(manifest.icons).toHaveLength(4)
    expect(manifest.icons.map(i => `${i.sizes}:${i.purpose}`)).toEqual([
      '192x192:any', '512x512:any', '192x192:maskable', '512x512:maskable',
    ])
    for (const icon of manifest.icons) {
      expect(icon.src).toMatch(/^icons\//) // relative path, never an absolute host
      expect(icon.type).toBe('image/png')
    }
    // Deeply frozen and stable across calls.
    expect(Object.isFrozen(manifest)).toBe(true)
    expect(Object.isFrozen(manifest.icons)).toBe(true)
    expect(appManifest()).toEqual(manifest)
    // Only name/short_name are overridable for a re-branded shell.
    expect(appManifest({ name: 'Homelab', shortName: 'HL' }).name).toBe('Homelab')
  })

  it('carries no session id, node id, endpoint, or credential', () => {
    const blob = JSON.stringify(appManifest())
    for (const sentinel of [SESSION, NODE, '.internal:8443', 'sha256:', 'bearer', 'user_gary']) {
      expect(blob).not.toContain(sentinel)
    }
  })
})

describe('M4.6 — safe caching policy (fail-closed)', () => {
  it('caches only the static shell; node-owned resources are re-derived or never stored', () => {
    expect(cachePolicyFor('app-shell')).toBe('cache-shell')
    expect(cachePolicyFor('static-asset')).toBe('cache-shell')
    expect(cachePolicyFor('projection')).toBe('network-only')
    expect(cachePolicyFor('session-log')).toBe('never-store')
    expect(cachePolicyFor('node-authority')).toBe('never-store')
    expect(cachePolicyFor('credential')).toBe('never-store')
  })

  it('never caches a node-owned resource (the security invariant)', () => {
    const nodeOwned: ResourceRole[] = ['projection', 'session-log', 'node-authority', 'credential']
    for (const role of nodeOwned) {
      expect(cachePolicyFor(role)).not.toBe('cache-shell')
    }
    // Only the explicit static allowlist ever yields cache-shell.
    const cacheable = (['app-shell', 'static-asset', 'projection', 'session-log', 'node-authority', 'credential'] as ResourceRole[])
      .filter(r => cachePolicyFor(r) === 'cache-shell')
    expect(cacheable).toEqual(['app-shell', 'static-asset'])
  })

  it('is fail-closed on an unknown or malformed resource — never-store', () => {
    const bad: CacheDirective[] = [
      cachePolicyForResource('mystery-role'),
      cachePolicyForResource(''),
      cachePolicyForResource(undefined),
      cachePolicyForResource(null),
      cachePolicyForResource(42),
      cachePolicyForResource({ role: 'app-shell' }),
    ]
    for (const directive of bad) expect(directive).toBe('never-store')
    // A recognized role still classifies correctly through the untrusted entrypoint.
    expect(cachePolicyForResource('app-shell')).toBe('cache-shell')
    expect(cachePolicyForResource('credential')).toBe('never-store')
  })
})

describe('M4.6 — deep links are the URL form of the handoff ticket', () => {
  it('round-trips a cursor-bearing and a bare-session link', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, LATEST)
    const ticket = deriveHandoff(phone.view())!
    expect(ticket.lastAppliedSeq).toBe(LATEST)

    // A cursor-bearing link ("continue from here").
    const link = deepLinkFor(ticket)
    expect(link).toBe(`paios://session/${SESSION}?node=${NODE}&seq=${LATEST}`)
    expect(parseDeepLink(link)).toEqual(ticket)

    // A bare link ("open this session", cold replay) omits the cursor.
    const bare = deepLinkFor({ handoffVersion: 1, sessionId: SESSION, nodeId: NODE, lastAppliedSeq: null })
    expect(bare).toBe(`paios://session/${SESSION}?node=${NODE}`)
    expect(parseDeepLink(bare)).toEqual({ handoffVersion: 1, sessionId: SESSION, nodeId: NODE, lastAppliedSeq: null })
  })

  it('opens the same session through the same routing + continuity seams, no desktop-only step', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, LATEST)

    // Serialize on the phone, open on a fresh desktop from the URL alone.
    const link = deepLinkFor(deriveHandoff(phone.view())!)
    const carried = parseDeepLink(link)
    const desktop = new Device(cp, 'device_desktop', DESKTOP)
    desktop.open(null); desktop.apply(null, LATEST)

    const b = desktop.view()
    expect(b.sessionId).toBe(SESSION)
    expect(b.nodeId).toBe(NODE)
    expect(b.notice).toBeUndefined()
    // Continuity: the desktop has caught up to the revision the link names — no gap/dup.
    expect(meetsHandoffFloor(carried, desktop.store.getSummary(SESSION)!.sourceSeq)).toBe(true)
    // The same open approval is visible and actionable on the device that opened the link.
    expect(b.approvals.open).toBe(1)
    expect(b.controls.prompt.enabled).toBe(true)
  })

  it('rejects a malformed, wrong-scheme, extra-param, credential-bearing, or bad-seq link', () => {
    const good = `paios://session/${SESSION}?node=${NODE}&seq=${LATEST}`
    expect(() => parseDeepLink(good)).not.toThrow()
    for (const bad of [
      '',
      'not a url',
      'https://session/session_code?node=node_alpha',       // wrong scheme
      'paios://workspace/ws_repo?node=node_alpha',           // wrong host
      `paios://session/${SESSION}`,                          // missing node
      `paios://session/${SESSION}?node=${NODE}&token=bearer-xyz`, // extra credential param
      `paios://session/${SESSION}?node=${NODE}&seq=-1`,      // negative seq
      `paios://session/${SESSION}?node=${NODE}&seq=abc`,     // non-numeric seq
      `paios://session/a/b?node=${NODE}`,                    // path with a slash
      `paios://session/${SESSION}?node=bad node`,            // invalid node id
      `paios://session/${'x'.repeat(600)}?node=${NODE}`,     // oversized
    ]) {
      expect(() => parseDeepLink(bad), bad).toThrowError(ConversationError)
    }
  })

  it('carries no authority: a link to an unknown session resolves fail-closed', () => {
    const cp = sharedControlPlane()
    const desktop = new Device(cp, 'device_desktop', DESKTOP); desktop.open(null); desktop.apply(null, LATEST)
    const carried = parseDeepLink(`paios://session/session_missing?node=${NODE}`)
    expect(carried.sessionId).toBe('session_missing')
    // Resolving through the SAME view seam: an unknown session is a fail-closed notice,
    // not an invented session — the node authorizes nothing the link claims.
    const view = desktop.view('session_missing')
    expect(view.notice).toBe('unknown-session')
    expect(view.nodeId).toBe('')
    expect(view.controls.prompt.enabled).toBe(false)
  })

  it('leaks no message body, credential, fingerprint, or address in a link', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, LATEST)
    const link = deepLinkFor(deriveHandoff(phone.view())!)
    for (const sentinel of ['start-on-phone-body', 'assistant-working-body', 'sha256:', '.internal:8443', 'bearer', 'user_gary', 'ap_write']) {
      expect(link).not.toContain(sentinel)
    }
  })
})

describe('M4.6 — install / suspension / reconnect lifecycle', () => {
  const inputs = (over: Partial<AppLifecycleInput>): AppLifecycleInput => ({
    install: 'installed', visibility: 'visible', connectionFresh: true, caughtUp: true, resumeFromSeq: LATEST, ...over,
  })

  it('derives the phase from visibility, freshness, and catch-up', () => {
    expect(projectAppLifecycle(inputs({ visibility: 'hidden' })).phase).toBe('suspended')
    expect(projectAppLifecycle(inputs({ connectionFresh: false })).phase).toBe('reconnecting')
    expect(projectAppLifecycle(inputs({ caughtUp: false })).phase).toBe('resuming')
    expect(projectAppLifecycle(inputs({})).phase).toBe('active')
    // A hidden app is suspended regardless of connection/catch-up.
    expect(projectAppLifecycle(inputs({ visibility: 'hidden', connectionFresh: false, caughtUp: false })).phase).toBe('suspended')
  })

  it('re-derives node projections from the cursor on every non-active phase (rules 3, 8, 7)', () => {
    for (const over of [{ visibility: 'hidden' as const }, { connectionFresh: false }, { caughtUp: false }]) {
      const life = projectAppLifecycle(inputs(over))
      expect(life.mustRederive).toBe(true)
      expect(life.resumeFromSeq).toBe(LATEST) // resume from the M2.4 cursor, never cached truth
    }
    // An active shell trusts its live projection — nothing to re-derive.
    expect(projectAppLifecycle(inputs({})).mustRederive).toBe(false)
    expect(Object.isFrozen(projectAppLifecycle(inputs({})))).toBe(true)
  })

  it('reflects the conversation view cursor, so a reopened installed shell resumes with no gap', () => {
    const cp = sharedControlPlane()
    const phone = new Device(cp, 'device_phone', PHONE); phone.open(null); phone.apply(null, LATEST)
    const view = phone.view()
    // The lifecycle cursor IS the conversation view's resume cursor — one source (M2.4).
    const life = projectAppLifecycle(inputs({ visibility: 'hidden', resumeFromSeq: view.resume?.lastAppliedSeq ?? null }))
    expect(life.phase).toBe('suspended')
    expect(life.resumeFromSeq).toBe(view.resume!.lastAppliedSeq)
    expect(life.mustRederive).toBe(true)
  })
})
