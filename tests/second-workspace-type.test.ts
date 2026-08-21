import { describe, expect, it } from 'vitest'
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore } from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import { resolveRoute } from '../packages/routing/src/index.js'
import {
  SharedEntityCatalog,
  searchSharedEntities,
} from '../packages/shared-entities/src/index.js'
import { publishCollection } from '../packages/knowledge-publication/src/index.js'
import {
  parseCallerContext,
  projectUiSnapshot,
  type CallerContext,
  type ConnectionView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'
import {
  projectAccessibilityView,
  projectApprovalSurface,
  projectCodingWorkspace,
  projectConversationView,
  projectNotificationFeed,
  type AccessibilityView,
  type ConversationView,
  type Viewport,
} from '../packages/conversation/src/index.js'

// M7.7 — second workspace type (THE M7 GATE). "Knowledge UI validates shared
// platform contracts beyond coding" — the M7-gate clause "no architecture change
// required for a … second UI workspace" (M7.6 proved the "third node" clause). A
// deterministic, offline, integrated scenario in the M4.8 / M5.5 / M6.7 / M7.6
// composition-proof style (rule 9: NO new package/module/surface).
//
// DECISION (evidence-only): the shared UI platform is ALREADY workspace-type-agnostic.
// ConversationView.kind (M4.3) and SessionNavEntry.kind (M4.2) already enumerate
// 'coding' | 'knowledge' | 'operations' | 'general'; the conversation/approval/
// notification/accessibility/routing/snapshot projections read `kind` as DATA and
// carry NO coding-only assumption. The coding-only panels hang off the OPTIONAL
// views.coding/views.workspaces seams (M5.1/M5.4), so a knowledge node — providing
// neither — gets those panels cleanly OMITTED, never forced. The knowledge
// workspace's context is the already-shipped M6 shared-knowledge plane (publish/
// search/provenance). Zero new code is required — the strongest proof of "no
// architecture change required for a second UI workspace."
//
// Thesis (rules 8, 9): the workspace type is a `kind` field, not a fork. A knowledge
// session drives the identical code path a coding session does — its ConversationView
// is BYTE-IDENTICAL to the coding one except the `kind` field. No dsh runtime,
// network, socket, timer, or wall clock; opaque IDs and injected timestamps.

// ---------------------------------------------------------------------------
// Deterministic clock layout (the M4.8 horizon: fresh at `now`).
// ---------------------------------------------------------------------------
const observedAt = '2026-08-21T12:00:00.000Z'
const now = '2026-08-21T12:00:30.000Z'
const clockMs = Date.parse(now) - 5_000 // last contact 5s ago — fresh within the 60s horizon
const maxAgeMs = 60_000
const options = { now, maxAgeMs }
const NODE = 'node_notes'
const SESSION = 'session_notes'
const WORKSPACE = 'ws_homelab_notes'
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1280 }
// A suspended app's live link: last contact 90 min ago (past the 60s connection horizon),
// while the node registry observation (12:00) stays fresh vs `now` (12:00:30).
const suspendedClockMs = Date.parse('2026-08-21T11:00:00.000Z')

// The two workspace types under test. The ONLY difference a fixture makes between them
// is this directory `kind` — everything downstream is one agnostic projection.
type WorkspaceKind = 'coding' | 'knowledge'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return {
    protocolVersion: 1, nodeId: NODE, sessionId: SESSION, seq,
    occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString(),
  }
}
// A running turn with a completed + failed command in the tray and one open approval.
// The approval operation is `external.effect` — a KNOWLEDGE publish crosses into the
// shared plane, a NON-coding privilege tier (docs/security.md). The identical event
// order feeds both the coding and knowledge fixtures — only the directory kind differs.
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } },
  { ...base(1), type: 'message.user', data: { text: 'note-secret-body', truncated: false } },
  { ...base(2), type: 'command.outcome', data: { requestId: 'req_done', outcome: 'completed' } },              // completion
  { ...base(3), type: 'command.outcome', data: { requestId: 'req_bad', outcome: 'rejected', error: { code: 'forbidden', retryable: false } } }, // failure
  { ...base(4), type: 'approval.requested', data: { approvalId: 'ap_share', operation: 'external.effect', expiresAt: '2026-08-21T12:10:00.000Z' } }, // open approval
]
const LATEST = 4

class FakeClock implements Clock {
  constructor(private ms = clockMs) {}
  now(): number { return this.ms }
}
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}

function nodeSnapshot(): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId: NODE, fingerprint: fingerprint(9),
      keyGeneration: 1, enrolledAt: '2026-08-21T10:00:00.000Z', credentialExpiresAt: '2026-08-21T18:00:00.000Z',
      lifecycle: 'active', revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1, nodeId: NODE, label: `Node ${NODE}`, lifecycle: 'alive', health: 'alive',
      observedAt, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'node-notes.internal:8443' }],
    revision: 1, observedAt,
  }
}
// The ONE fixture knob that distinguishes the two workspace types: the directory
// record's `kind`. Everything the UI projects flows from this single data field.
function sessionSnapshot(kind: WorkspaceKind, activity: 'idle' | 'running' = 'running', lastEventSeq = LATEST): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1, sessionId: SESSION, nodeId: NODE, workspaceId: WORKSPACE, kind,
      createdAt: '2026-08-21T11:00:00.000Z', lastActivityAt: '2026-08-21T11:30:00.000Z',
      lifecycle: 'open', activation: 'live', activity, lastEventSeq,
    },
    revision: 1, observedAt,
  }
}
function controlPlane(kind: WorkspaceKind): { nodes: NodeRegistry; sessions: SessionDirectory } {
  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot())
  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot(kind))
  return { nodes, sessions }
}

function eventsBetween(afterSeq: number | null, throughSeq: number): readonly Ev[] {
  const lo = afterSeq === null ? 0 : afterSeq + 1
  return EVENTS.filter(e => (e.seq as number) >= lo && (e.seq as number) <= throughSeq)
}
function batchOf(afterSeq: number | null, throughSeq: number | null, caughtUp = true): Record<string, unknown> {
  return { nodeId: NODE, sessionId: SESSION, afterSeq, throughSeq, caughtUp }
}

// The M4.8 Device harness, reused verbatim — a ConnectionManager + ProjectionStore over
// a shared registry/directory, driven by one node-owned event order. Parameterized only
// by the control plane (whose session `kind` is the sole workspace-type knob).
class Device {
  readonly manager: ConnectionManager
  readonly store: ProjectionStore
  readonly caller: CallerContext
  constructor(
    private readonly cp: { nodes: NodeRegistry; sessions: SessionDirectory },
    deviceId: string,
    connectionClockMs = clockMs,
  ) {
    this.manager = new ConnectionManager({ clock: new FakeClock(connectionClockMs), transport: new RecordingTransport() })
    this.store = new ProjectionStore({ nodes: cp.nodes })
    this.caller = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId, requestId: 'req_0001' })
  }
  open(afterSeq: number | null): this {
    this.manager.openConnection(NODE)
    this.manager.subscribe(NODE, SESSION, afterSeq)
    this.manager.recordConnected(NODE)
    return this
  }
  apply(afterSeq: number | null, throughSeq: number, caughtUp = true): this {
    this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    this.store.ingest({ storeVersion: 1, nodeId: NODE, sessionId: SESSION, events: eventsBetween(afterSeq, throughSeq) })
    return this
  }
  views(): UiRuntimeViews {
    const connections: ConnectionView = {
      getConnection: nodeId => this.manager.connectionOf(nodeId),
      getSubscription: (nodeId, sessionId) => {
        const s = this.manager.subscriptionOf(sessionId)
        return s && s.nodeId === nodeId ? s : undefined
      },
    }
    return { nodes: this.cp.nodes, sessions: this.cp.sessions, connections, activity: this.store, routing: { nodes: this.cp.nodes, sessions: this.cp.sessions } }
  }
  view(viewport: Viewport, opts = options): ConversationView {
    return projectConversationView(this.views(), this.caller, SESSION, viewport, opts)
  }
  a11y(viewport: Viewport, opts = options): AccessibilityView {
    return projectAccessibilityView(this.view(viewport, opts))
  }
}

function loaded(kind: WorkspaceKind, deviceId = 'device_phone', connectionClockMs = clockMs): Device {
  return new Device(controlPlane(kind), deviceId, connectionClockMs).open(null).apply(null, LATEST)
}

// The M4.2 UI snapshot read surface for a control plane (no live connections needed for
// the nav/structure proof — that derives purely from the registry + directory lists).
function uiViews(cp: { nodes: NodeRegistry; sessions: SessionDirectory }): UiRuntimeViews {
  const connections: ConnectionView = { getConnection: () => undefined, getSubscription: () => undefined }
  return {
    nodes: cp.nodes, sessions: cp.sessions, connections,
    activity: { getSummary: () => undefined, getOpenApprovals: () => undefined, getNotifications: () => undefined },
    routing: { nodes: cp.nodes, sessions: cp.sessions },
  }
}
const caller: CallerContext = parseCallerContext({
  uiRuntimeVersion: 1, userId: 'user_gary', deviceId: 'device_phone', requestId: 'req_0001',
})

// ---------------------------------------------------------------------------
// The M6 shared-knowledge plane — the knowledge workspace's CONTEXT (the analogue
// of coding's diff/test panels), built from shipped M6 seams. Redaction-safe:
// only the shell + a coarse sizeClass + provenance cross; the local path/byte size
// stay on the node.
// ---------------------------------------------------------------------------
const RUNBOOK_DOC = 'doc_notes_runbook'
const LOCAL_PATH = 'path_notes_donotleak'
const LOCAL_BYTES = 606_060
function knowledgeCatalog(): SharedEntityCatalog {
  const inventory = [{
    documentId: RUNBOOK_DOC, collectionId: 'collection_notes', nodeId: NODE, workspaceId: WORKSPACE,
    title: 'Homelab NAS backup runbook', contentDigest: (0xabc).toString(16).padStart(40, '0'),
    byteSize: LOCAL_BYTES, localPathId: LOCAL_PATH,
  }]
  const { snapshots } = publishCollection(inventory, {
    collectionId: 'collection_notes',
    publish: [RUNBOOK_DOC],
    classification: 'shared',
    provenance: { sourceNodeId: NODE, sourceRevision: 3, observedAt },
  })
  const catalog = new SharedEntityCatalog()
  for (const snap of snapshots) catalog.ingest(snap)
  return catalog
}

// ===========================================================================
// THE SHARED CONVERSATION SURFACE RENDERS A KNOWLEDGE SESSION UNCHANGED
// ===========================================================================
describe('M7.7 — the shared conversation surface serves a knowledge session unchanged', () => {
  it('projects kind="knowledge" and is byte-identical to the coding view except the kind field', () => {
    const knowledge = loaded('knowledge').view(DESKTOP)
    const coding = loaded('coding').view(DESKTOP)

    expect(knowledge.kind).toBe('knowledge')
    expect(coding.kind).toBe('coding')

    // The workspace type is a DATA field, not a code branch: the two views differ in
    // EXACTLY `kind`. Same controls, approvals, progress, connection, stream, layout.
    expect({ ...knowledge, kind: 'coding' }).toEqual(coding)
  })

  it('gates prompt/steer/interrupt for a knowledge session by the same planner as coding', () => {
    const view = loaded('knowledge').view(DESKTOP)
    // A live, running, reachable knowledge turn: send is dispatchable; steer/interrupt operate it.
    expect(view.controls.prompt.enabled).toBe(true)
    expect(view.controls.steer.enabled).toBe(true)
    expect(view.controls.interrupt.enabled).toBe(true)
    expect(view.progress).toBe('running')
  })
})

// ===========================================================================
// THE SHARED APPROVAL SURFACE RENDERS A NON-CODING OPERATION TIER
// ===========================================================================
describe('M7.7 — the shared approval surface serves a knowledge (non-coding) operation tier', () => {
  it('renders an external.effect knowledge-publish approval with the same presentation + gated respond', () => {
    const device = loaded('knowledge')

    // Desktop: an inline panel; the approval carries the non-coding tier and is operable.
    const desktop = projectApprovalSurface(device.views(), device.caller, SESSION, DESKTOP, options)
    expect(desktop.presentation).toBe('inline-panel')
    expect(desktop.open).toBe(1)
    const card = desktop.pending[0]!
    expect(card.operation).toBe('external.effect')
    expect(card.respond.approve.enabled).toBe(true)
    expect(card.respond.deny.enabled).toBe(true)

    // Phone: the SAME surface takes over the composer for a touch-first decision (rule 7).
    const phone = projectApprovalSurface(device.views(), device.caller, SESSION, PHONE, options)
    expect(phone.presentation).toBe('composer-takeover')
    expect(phone.pending[0]!.operation).toBe('external.effect')
  })
})

// ===========================================================================
// NOTIFICATION + ACCESSIBILITY SURFACES SERVE THE KNOWLEDGE SESSION (MOBILE MATRIX, rule 7)
// ===========================================================================
describe('M7.7 — the notification + accessibility surfaces serve the knowledge session (mobile matrix)', () => {
  it('produces completion/approval/failure notifications for the knowledge session', () => {
    const device = loaded('knowledge')
    const feed = projectNotificationFeed(device.views(), SESSION, options, null)
    expect(feed.nodeId).toBe(NODE)
    expect(feed.byKind.completion).toBe(1)
    expect(feed.byKind.failure).toBe(1)
    expect(feed.byKind.approval).toBe(1)
  })

  it('yields the full accessibility focus order + landmarks at phone and desktop', () => {
    const device = loaded('knowledge')

    // Desktop: an inline approval panel — the composer stays, the approval trails.
    const desktop = device.a11y(DESKTOP)
    expect(desktop.breakpoint).toBe('expanded')
    expect(desktop.focusOrder.map(c => c.id)).toEqual(['prompt', 'steer', 'interrupt', 'approve', 'deny'])
    expect(desktop.landmarks.map(l => l.id)).toEqual(['conversation', 'composer', 'sidebar', 'details'])
    // The approval's accessible name carries the knowledge (non-coding) tier, nothing more.
    expect(desktop.focusOrder.find(c => c.id === 'approve')!.accessibleName).toBe('Approve external.effect')

    // Phone: the approval commandeers the docked composer — approve/deny lead, prompt drops out.
    const phone = device.a11y(PHONE)
    expect(phone.breakpoint).toBe('compact')
    expect(phone.managedFocus).toBe('approve')
    expect(phone.focusOrder.map(c => c.id)).toEqual(['approve', 'deny', 'steer', 'interrupt'])
    expect(phone.announcement).toEqual({ politeness: 'assertive', kind: 'approval', message: 'Approval needed: external.effect' })
  })

  it('suspends: a stale live link makes the knowledge approval inoperable with the connection reason', () => {
    const suspended = loaded('knowledge', 'device_suspended', suspendedClockMs)
    const view = suspended.a11y(PHONE)
    const approve = view.focusOrder.find(c => c.id === 'approve')!
    expect(approve.operable).toBe(false)
    expect(approve.disabledReason).toBe('connection-stale')
    // Still the salient announcement, so the user knows to reconnect to act (rule 7).
    expect(view.announcement).toEqual({ politeness: 'assertive', kind: 'approval', message: 'Approval needed: external.effect' })
  })

  it('device-handoff: the continuing device gets a byte-identical accessibility view (rule 7)', () => {
    const cp = controlPlane('knowledge')
    // Start on mobile, continue on desktop — both fold the same node-owned order (M4.4).
    const phone = new Device(cp, 'device_phone').open(null).apply(null, LATEST)
    const desktop = new Device(cp, 'device_desktop').open(null).apply(null, LATEST)
    expect(desktop.a11y(PHONE)).toEqual(phone.a11y(PHONE))
    expect(desktop.a11y(DESKTOP)).toEqual(phone.a11y(DESKTOP))
  })
})

// ===========================================================================
// ROUTING + UI SNAPSHOT ARE WORKSPACE-TYPE-AGNOSTIC
// ===========================================================================
describe('M7.7 — routing and the UI snapshot are workspace-type-agnostic', () => {
  it('routes the knowledge session and workspace to their node with the same-shaped decision as coding', () => {
    const knowledge = controlPlane('knowledge')
    const coding = controlPlane('coding')
    const kViews = { nodes: knowledge.nodes, sessions: knowledge.sessions }
    const cViews = { nodes: coding.nodes, sessions: coding.sessions }
    const routing = { now, maxAgeMs }

    const kSession = resolveRoute(kViews, { routingVersion: 1, target: 'session', sessionId: SESSION }, routing)
    const cSession = resolveRoute(cViews, { routingVersion: 1, target: 'session', sessionId: SESSION }, routing)
    expect(kSession).toMatchObject({ outcome: 'routable', nodeId: NODE })
    // The routing decision is independent of the workspace type — identical for both.
    expect(kSession).toEqual(cSession)

    const kWorkspace = resolveRoute(kViews, { routingVersion: 1, target: 'workspace', workspaceId: WORKSPACE }, routing)
    expect(kWorkspace).toMatchObject({ outcome: 'routable', nodeId: NODE })
  })

  it('lists the knowledge session with the same nav-entry shape as coding, differing only in kind', () => {
    const kSnap = projectUiSnapshot(uiViews(controlPlane('knowledge')), caller, options)
    const cSnap = projectUiSnapshot(uiViews(controlPlane('coding')), caller, options)

    // Identical top-level structure and node nav (the node is the same; only the session kind differs).
    expect(Object.keys(kSnap).sort()).toEqual(Object.keys(cSnap).sort())
    expect(JSON.stringify(kSnap.nodes)).toBe(JSON.stringify(cSnap.nodes))

    const kNav = kSnap.sessions[0]!
    const cNav = cSnap.sessions[0]!
    expect(kNav.kind).toBe('knowledge')
    expect(cNav.kind).toBe('coding')
    // Same keys, and byte-identical once the one data field (kind) is aligned.
    expect(Object.keys(kNav).sort()).toEqual(Object.keys(cNav).sort())
    expect({ ...kNav, kind: 'coding' }).toEqual(cNav)
  })
})

// ===========================================================================
// THE KNOWLEDGE WORKSPACE FORCES NO CODING PANELS; ITS CONTEXT IS THE M6 PLANE
// ===========================================================================
describe('M7.7 — the knowledge workspace forces no coding panels; its context is the shared-knowledge plane', () => {
  it('omits the coding diff/test/context/activity panels entirely for a knowledge session', () => {
    const device = loaded('knowledge')
    // A knowledge node provides no views.coding / views.workspaces seams, so the coding
    // workspace surface OMITS every coding-only panel — it is never forced onto knowledge.
    const workspace = projectCodingWorkspace(device.views(), device.caller, { workspaceId: WORKSPACE, sessionId: SESSION }, DESKTOP, options)
    expect(workspace.files).toBeUndefined()
    expect(workspace.diff).toBeUndefined()
    expect(workspace.tests).toBeUndefined()
    expect(workspace.activity).toBeUndefined()
    // The conversation stays primary and fully operable — the workspace is usable without
    // any coding panel (the conversation is the workspace-type-agnostic core).
    expect(workspace.conversation!.kind).toBe('knowledge')
    expect(workspace.conversation!.controls.prompt.enabled).toBe(true)
  })

  it('surfaces the shared-knowledge plane (publish/search/provenance) as the knowledge context', () => {
    // The knowledge session publishes its collection; search finds it provenance-stamped
    // + fresh — the M6 plane is the knowledge analogue of coding's diff/test panels,
    // composed with the SAME conversation surface.
    const catalog = knowledgeCatalog()
    const { hits } = searchSharedEntities(catalog, { scope: { classifications: ['shared'] }, now, maxAgeMs, text: 'runbook' })
    const hit = hits.find(h => h.entity.entityId === RUNBOOK_DOC)!
    expect(hit.freshness).toBe('fresh')
    expect(hit.entity.provenance).toMatchObject({ sourceNodeId: NODE, sourceRevision: 3 })
    // The context reaches back to the same session's node — one workspace, one conversation.
    expect(hit.entity.provenance.sourceNodeId).toBe(loaded('knowledge').view(DESKTOP).nodeId)
  })
})

// ===========================================================================
// NO LEAK / NO ADDED AUTHORITY (rules 4, 8)
// ===========================================================================
describe('M7.7 — the knowledge workspace leaks nothing node-owned and adds no authority', () => {
  it('the knowledge UI snapshot, conversation, accessibility, and shared context carry no local source, credential, or address', () => {
    const device = loaded('knowledge')
    const feed = projectNotificationFeed(device.views(), SESSION, options, null)

    // (a) EVERY in-app UI surface carries ids/enums/tiers/counts only — never a
    // message body, error body/code, credential, fingerprint, node address, or a
    // command requestId (folded to counts).
    const uiBlob = [
      JSON.stringify(device.view(PHONE)),
      JSON.stringify(projectAccessibilityView(device.view(PHONE), feed)),
      JSON.stringify(feed),
    ].join('|')
    for (const sentinel of ['note-secret-body', 'forbidden', 'retryable', 'sha256:', '.internal:8443',
      'req_done', 'req_bad', 'user_gary']) {
      expect(uiBlob).not.toContain(sentinel)
    }
    // The accessibility view additionally DROPS the opaque approvalId (the M4.8
    // guarantee), even though the ConversationView legitimately carries it as the
    // dispatch handle for approval.respond.
    expect(JSON.stringify(projectAccessibilityView(device.view(PHONE), feed))).not.toContain('ap_share')
    // What the surfaces DO carry: the knowledge session kind and the non-coding operation tier.
    expect(uiBlob).toContain('"kind":"knowledge"')
    expect(uiBlob).toContain('external.effect')

    // (b) The shared-knowledge context (the workspace's M6 panel) crosses only the shell +
    // sizeClass + provenance — never the local path, exact byte size, or a credential.
    const contextBlob = JSON.stringify(knowledgeCatalog().list())
    for (const sentinel of ['donotleak', String(LOCAL_BYTES), 'path_notes', 'sha256:']) {
      expect(contextBlob).not.toContain(sentinel)
    }
    expect(contextBlob).not.toMatch(/\/home\/|\/Users\/|\/var\//)
  })
})
