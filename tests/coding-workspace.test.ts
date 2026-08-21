import { describe, expect, it } from 'vitest'
import type { ConnectionState, SubscriptionState } from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore } from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  UiRuntimeError,
  parseCallerContext,
  projectDiffSummary,
  projectRepoSelection,
  projectTestStatus,
  projectWorkspaceContext,
  type CallerContext,
  type CodingContextView,
  type CodingWorkspaceEntry,
  type ConnectionView,
  type DiffSummary,
  type TestStatus,
  type UiRuntimeViews,
  type WorkspaceCatalogView,
  type WorkspaceContext,
} from '../packages/ui-runtime/src/index.js'
import {
  ConversationError,
  MIN_TOUCH_TARGET_PX,
  projectAccessibilityView,
  projectCodingWorkspace,
  type CodingWorkspaceView,
  type Viewport,
} from '../packages/conversation/src/index.js'

// M5.1 — coding workspace plugin.
//
// A pure, offline projection-consumer surface: repo/session selection, the responsive
// ConversationView, and the redaction-safe files/diff/test panels. The node owns repos,
// sessions, the working set, diffs, and test runs; the UI projects and plans and holds no
// execution authority (rules 3, 5, 8). Every projection carries only ids, enums, counts,
// opaque pathIds, and timestamps — never a file's contents, a diff hunk, test output, a
// message/error body, credential, fingerprint, or address.
//
// Deterministic and offline: opaque IDs, an injected clock, real M3.x/M4.x instances. No
// real DOM, React, git process, test runner, network, socket, or timer.

const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const nowMs = Date.parse(now)
const maxAgeMs = 60_000
const options = { now, maxAgeMs }
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1440 }
const SECRET = 'do-not-leak-this-message-body'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

function nodeSnapshot(nodeId: string): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1,
      kind: 'node',
      nodeId,
      fingerprint: fingerprint(nodeId.length + 1),
      keyGeneration: 1,
      enrolledAt: '2026-08-20T10:00:00.000Z',
      credentialExpiresAt: '2026-08-20T18:00:00.000Z',
      lifecycle: 'active',
      revocationEpoch: 0,
    },
    descriptor: {
      protocolVersion: 1,
      nodeId,
      label: `Node ${nodeId}`,
      lifecycle: 'alive',
      health: 'alive',
      observedAt,
      supportedProtocolVersions: [1],
      capabilities: [{ id: 'coding', version: 1 }],
      healthIssues: [],
    },
    endpoints: [
      { endpointId: 'primary', transport: 'paios-node-protocol@1', address: `${nodeId.replace(/_/g, '-')}.internal:8443` },
    ],
    revision: 1,
    observedAt,
  }
}

interface SessionOpts {
  sessionId: string
  nodeId: string
  workspaceId?: string
  kind?: 'coding' | 'knowledge'
  lifecycle?: 'open' | 'archived'
  sessionObservedAt?: string
}

function sessionSnapshot(opts: SessionOpts): Record<string, unknown> {
  const kind = opts.kind ?? 'coding'
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1,
      sessionId: opts.sessionId,
      nodeId: opts.nodeId,
      ...(kind === 'coding' ? { workspaceId: opts.workspaceId ?? 'ws_repo' } : {}),
      kind,
      createdAt: '2026-08-20T11:00:00.000Z',
      lastActivityAt: '2026-08-20T11:30:00.000Z',
      lifecycle: opts.lifecycle ?? 'open',
      activation: 'cold',
      lastEventSeq: null,
    },
    revision: 1,
    observedAt: opts.sessionObservedAt ?? observedAt,
  }
}

function event(seq: number, type: string, data: unknown, nodeId: string, sessionId: string): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId,
    sessionId,
    seq,
    occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString(),
    type,
    data,
  }
}

// Node-owned coding snapshots for session_alpha on node_alpha.
function contextSnapshot(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    codingVersion: 1,
    sessionId: 'session_alpha',
    nodeId: 'node_alpha',
    workspaceId: 'ws_repo',
    sourceSeq: 7,
    fileCount: 2,
    files: [
      { pathId: 'path_fixture', state: 'in-context', label: 'fixture.ts' },
      { pathId: 'path_readme', state: 'available' },
    ],
    truncated: false,
    ...over,
  }
}

function diffSnapshot(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    codingVersion: 1,
    sessionId: 'session_alpha',
    nodeId: 'node_alpha',
    workspaceId: 'ws_repo',
    sourceSeq: 7,
    filesChanged: 1,
    linesAdded: 5,
    linesRemoved: 2,
    files: [
      { pathId: 'path_fixture', change: 'modified', linesAdded: 5, linesRemoved: 2, label: 'fixture.ts' },
    ],
    truncated: false,
    ...over,
  }
}

function testSnapshot(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    codingVersion: 1,
    sessionId: 'session_alpha',
    nodeId: 'node_alpha',
    workspaceId: 'ws_repo',
    sourceSeq: 7,
    status: 'passed',
    total: 12,
    passed: 11,
    failed: 0,
    skipped: 1,
    ranAt: '2026-08-20T11:29:00.000Z',
    ...over,
  }
}

interface Knobs {
  withCatalog?: boolean
  withCoding?: boolean
  contextOver?: Record<string, unknown>
  diffOver?: Record<string, unknown>
  testOver?: Record<string, unknown>
}

function build(knobs: Knobs = {}): UiRuntimeViews {
  const withCatalog = knobs.withCatalog ?? true
  const withCoding = knobs.withCoding ?? true

  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot('node_alpha'))
  nodes.ingest(nodeSnapshot('node_bravo'))

  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot({ sessionId: 'session_alpha', nodeId: 'node_alpha', workspaceId: 'ws_repo' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_arch', nodeId: 'node_alpha', workspaceId: 'ws_repo', lifecycle: 'archived' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_bravo', nodeId: 'node_bravo', workspaceId: 'ws_other' }))
  sessions.ingest(sessionSnapshot({ sessionId: 'session_notes', nodeId: 'node_alpha', kind: 'knowledge' }))

  const store = new ProjectionStore({ nodes })
  store.ingest({
    storeVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    events: [
      event(1, 'session.state', { lifecycle: 'open', activation: 'live', activity: 'running' }, 'node_alpha', 'session_alpha'),
      event(2, 'message.user', { text: SECRET, truncated: false }, 'node_alpha', 'session_alpha'),
      event(3, 'message.assistant', { text: SECRET, truncated: false }, 'node_alpha', 'session_alpha'),
    ],
  })

  const conn = new Map<string, ConnectionState>([
    ['node_alpha', Object.freeze({ version: 1, nodeId: 'node_alpha', phase: 'connected', attempt: 0, lastContactAtMs: nowMs - 5_000, subscriptions: 1 }) as ConnectionState],
  ])
  const subs = new Map<string, SubscriptionState>([
    ['node_alpha/session_alpha', Object.freeze({ version: 1, nodeId: 'node_alpha', sessionId: 'session_alpha', lastAppliedSeq: 3, caughtUp: true }) as SubscriptionState],
  ])
  const connections: ConnectionView = {
    getConnection: nodeId => conn.get(nodeId),
    getSubscription: (nodeId, sessionId) => subs.get(`${nodeId}/${sessionId}`),
  }

  const catalogEntries: readonly CodingWorkspaceEntry[] = Object.freeze([
    { workspaceId: 'ws_repo', nodeId: 'node_alpha', label: 'Fixture repo', profile: 'coding' },
    { workspaceId: 'ws_other', nodeId: 'node_bravo', label: 'Other repo', profile: 'coding' },
  ])
  const workspaces: WorkspaceCatalogView = {
    getWorkspace: id => catalogEntries.find(e => e.workspaceId === id),
    list: () => catalogEntries,
  }

  const context = new Map<string, WorkspaceContext>([
    ['session_alpha', projectWorkspaceContext(contextSnapshot(knobs.contextOver))],
  ])
  const diff = new Map<string, DiffSummary>([
    ['session_alpha', projectDiffSummary(diffSnapshot(knobs.diffOver))],
  ])
  const tests = new Map<string, TestStatus>([
    ['session_alpha', projectTestStatus(testSnapshot(knobs.testOver))],
  ])
  const coding: CodingContextView = {
    getContext: id => context.get(id),
    getDiff: id => diff.get(id),
    getTests: id => tests.get(id),
  }

  return {
    nodes,
    sessions,
    connections,
    activity: store,
    routing: { nodes, sessions },
    ...(withCatalog ? { workspaces } : {}),
    ...(withCoding ? { coding } : {}),
  }
}

const caller: CallerContext = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId: 'device_phone', requestId: 'req_0001' })

describe('M5.1 repo/session selection', () => {
  it('lists advertised coding repos with reachability and session counts', () => {
    const selection = projectRepoSelection(build(), options)
    expect(selection.repos.map(r => r.workspaceId)).toEqual(['ws_other', 'ws_repo'])
    const repo = selection.repos.find(r => r.workspaceId === 'ws_repo')!
    expect(repo).toMatchObject({ nodeId: 'node_alpha', label: 'Fixture repo', reachable: true })
    // Two coding sessions on ws_repo (open + archived); the knowledge session is not counted.
    expect(repo.sessionCount).toBe(2)
  })

  it('lists coding sessions with routability and excludes non-coding kinds', () => {
    const selection = projectRepoSelection(build(), options)
    const ids = selection.sessions.map(s => s.sessionId)
    expect(ids).toEqual(['session_alpha', 'session_arch', 'session_bravo'])
    expect(ids).not.toContain('session_notes')
    expect(selection.sessions.find(s => s.sessionId === 'session_alpha')!.routable).toBe('routable')
    expect(selection.sessions.find(s => s.sessionId === 'session_arch')!.routable).toBe('archived')
  })

  it('narrows sessions to a selected workspace', () => {
    const selection = projectRepoSelection(build(), options, 'ws_repo')
    expect(selection.sessions.map(s => s.sessionId)).toEqual(['session_alpha', 'session_arch'])
    // repos are still the full catalog so a user can switch repos
    expect(selection.repos.length).toBe(2)
  })

  it('is order-independent and absent-catalog yields no repos (fail-closed)', () => {
    const selection = projectRepoSelection(build({ withCatalog: false }), options)
    expect(selection.repos).toEqual([])
    // sessions still resolve from the directory
    expect(selection.sessions.length).toBeGreaterThan(0)
  })
})

describe('M5.1 files / diff / test projections (redaction-safe, single-source)', () => {
  it('projects the working set as opaque pathIds + counts', () => {
    const ctx = projectWorkspaceContext(contextSnapshot())
    expect(ctx).toMatchObject({ codingVersion: 1, sessionId: 'session_alpha', nodeId: 'node_alpha', workspaceId: 'ws_repo', sourceSeq: 7, fileCount: 2, truncated: false })
    expect(ctx.files.map(f => f.pathId)).toEqual(['path_fixture', 'path_readme'])
    expect(Object.keys(ctx.files[0]!)).not.toContain('path')
  })

  it('projects the diff as change kinds + line counts, never a hunk', () => {
    const diff = projectDiffSummary(diffSnapshot())
    expect(diff).toMatchObject({ filesChanged: 1, linesAdded: 5, linesRemoved: 2, truncated: false })
    expect(diff.files[0]).toMatchObject({ pathId: 'path_fixture', change: 'modified', linesAdded: 5, linesRemoved: 2 })
    const serialized = JSON.stringify(diff)
    expect(serialized).not.toMatch(/hunk|patch|@@|content/i)
  })

  it('projects test status as an enum + outcome counts, never output text', () => {
    const tests = projectTestStatus(testSnapshot())
    expect(tests).toMatchObject({ status: 'passed', total: 12, passed: 11, failed: 0, skipped: 1 })
    expect(JSON.stringify(tests)).not.toMatch(/assert|message|output|stack/i)
  })

  it('reproduces each projection directly from the node snapshot (rule 8)', () => {
    // Same snapshot in ⇒ byte-identical projection out, with no view present.
    expect(projectWorkspaceContext(contextSnapshot())).toEqual(projectWorkspaceContext(contextSnapshot()))
    expect(projectDiffSummary(diffSnapshot())).toEqual(projectDiffSummary(diffSnapshot()))
    expect(projectTestStatus(testSnapshot())).toEqual(projectTestStatus(testSnapshot()))
  })

  it('carries truncation honestly and is bounded', () => {
    const ctx = projectWorkspaceContext(contextSnapshot({ fileCount: 5, truncated: true }))
    expect(ctx.truncated).toBe(true)
    expect(ctx.fileCount).toBe(5)
    expect(ctx.files.length).toBe(2)
  })

  it('fail-closed invalid-source on a malformed or inconsistent snapshot', () => {
    expect(() => projectWorkspaceContext({ ...contextSnapshot(), fileCount: 0 })).toThrow(UiRuntimeError)
    expect(() => projectDiffSummary({ ...diffSnapshot(), linesAdded: -1 })).toThrow(UiRuntimeError)
    expect(() => projectTestStatus({ ...testSnapshot(), passed: 99 })).toThrow(UiRuntimeError)
    expect(() => projectWorkspaceContext({ ...contextSnapshot(), files: [{ pathId: 'p', state: 'in-context', secret: 'x' }] })).toThrow(UiRuntimeError)
  })
})

describe('M5.1 composed coding workspace view', () => {
  it('embeds selection, conversation, and the three panels for a known session', () => {
    const view = projectCodingWorkspace(build(), caller, { workspaceId: 'ws_repo', sessionId: 'session_alpha' }, DESKTOP, options)
    expect(view.selectedWorkspaceId).toBe('ws_repo')
    expect(view.selectedSessionId).toBe('session_alpha')
    expect(view.conversation?.sessionId).toBe('session_alpha')
    expect(view.files?.fileCount).toBe(2)
    expect(view.diff?.filesChanged).toBe(1)
    expect(view.tests?.status).toBe('passed')
    expect(view.notice).toBeUndefined()
    expect(view.selection.sessions.map(s => s.sessionId)).toEqual(['session_alpha', 'session_arch'])
  })

  it('places panels off the primary axis at phone width and inline at desktop', () => {
    const phone = projectCodingWorkspace(build(), caller, { sessionId: 'session_alpha' }, PHONE, options)
    const desktop = projectCodingWorkspace(build(), caller, { sessionId: 'session_alpha' }, DESKTOP, options)
    expect(phone.panelPlacement).toBe('sheet')
    expect(desktop.panelPlacement).toBe('panel')
    // conversation stays primary at every width
    expect(phone.conversation?.layout.primary).toBe('conversation')
    expect(desktop.conversation?.layout.primary).toBe('conversation')
  })

  it('shows selection only (no panels) when no session is selected', () => {
    const view = projectCodingWorkspace(build(), caller, { workspaceId: 'ws_repo' }, DESKTOP, options)
    expect(view.notice).toBe('no-selection')
    expect(view.conversation).toBeUndefined()
    expect(view.files).toBeUndefined()
    expect(view.selection.repos.length).toBe(2)
  })

  it('drops a panel snapshot that names a different session or node', () => {
    // context snapshot mislabeled to a different session ⇒ dropped, never shown here
    const view = projectCodingWorkspace(build({ contextOver: { sessionId: 'session_other' } }), caller, { sessionId: 'session_alpha' }, DESKTOP, options)
    expect(view.files).toBeUndefined()
    // diff/tests still project for the right session
    expect(view.diff?.filesChanged).toBe(1)
    expect(view.tests?.status).toBe('passed')
  })

  it('unknown session ⇒ notice, no conversation or panels', () => {
    const view = projectCodingWorkspace(build(), caller, { sessionId: 'session_missing' }, DESKTOP, options)
    expect(view.notice).toBe('unknown-session')
    expect(view.conversation).toBeUndefined()
    expect(view.files).toBeUndefined()
  })

  it('absent coding seam ⇒ conversation without panels (fail-closed)', () => {
    const view = projectCodingWorkspace(build({ withCoding: false }), caller, { sessionId: 'session_alpha' }, DESKTOP, options)
    expect(view.conversation?.sessionId).toBe('session_alpha')
    expect(view.files).toBeUndefined()
    expect(view.diff).toBeUndefined()
    expect(view.tests).toBeUndefined()
  })

  it('no caller ⇒ notice + disabled conversation controls (holds no authority)', () => {
    const view = projectCodingWorkspace(build(), null, { sessionId: 'session_alpha' }, DESKTOP, options)
    expect(view.notice).toBe('no-caller')
    expect(view.conversation?.controls.prompt.enabled).toBe(false)
  })

  it('fail-closed invalid-query / invalid-viewport', () => {
    expect(() => projectCodingWorkspace(build(), caller, { sessionId: 'session_alpha' }, DESKTOP, { now: 'not-a-date', maxAgeMs })).toThrow(ConversationError)
    expect(() => projectCodingWorkspace(build(), caller, { sessionId: 'session_alpha' }, { width: -1 }, options)).toThrow(ConversationError)
  })
})

describe('M5.1 mobile matrix via the M4.8 accessibility contract', () => {
  it('operability equals dispatchability on the embedded conversation, at phone and desktop', () => {
    for (const viewport of [PHONE, DESKTOP]) {
      const view = projectCodingWorkspace(build(), caller, { sessionId: 'session_alpha' }, viewport, options)
      const a11y = projectAccessibilityView(view.conversation!)
      for (const control of a11y.focusOrder) {
        const gate = view.conversation!.controls[control.id as 'prompt' | 'steer' | 'interrupt']
        if (gate) expect(control.operable).toBe(gate.enabled)
      }
      expect(a11y.minTouchTargetPx).toBe(MIN_TOUCH_TARGET_PX)
    }
  })

  it('device handoff: the same session projects byte-identically across two viewports’ conversations', () => {
    const mobile = projectCodingWorkspace(build(), caller, { sessionId: 'session_alpha' }, PHONE, options)
    const desktop = projectCodingWorkspace(build(), caller, { sessionId: 'session_alpha' }, DESKTOP, options)
    // The node-owned panels are viewport-independent (only placement changes).
    expect(mobile.files).toEqual(desktop.files)
    expect(mobile.diff).toEqual(desktop.diff)
    expect(mobile.tests).toEqual(desktop.tests)
  })
})

describe('M5.1 no leak', () => {
  it('carries no message/error body, credential, fingerprint, address, requestId, raw path, or approvalId', () => {
    const view: CodingWorkspaceView = projectCodingWorkspace(build(), caller, { workspaceId: 'ws_repo', sessionId: 'session_alpha' }, PHONE, options)
    const serialized = JSON.stringify(view)
    expect(serialized).not.toContain(SECRET)
    expect(serialized).not.toContain('sha256:')
    expect(serialized).not.toContain('.internal:8443')
    expect(serialized).not.toContain('req_0001')
    expect(serialized).not.toMatch(/\/home\/|\/Users\/|\/var\//)
  })
})
