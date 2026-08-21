import { describe, expect, it } from 'vitest'
import type { ConnectionState, SubscriptionState } from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import { ProjectionStore } from '../packages/projection-store/src/index.js'
import { SessionDirectory } from '../packages/session-directory/src/index.js'
import {
  UiRuntimeError,
  parseCallerContext,
  projectToolActivity,
  type CallerContext,
  type CodingContextView,
  type ConnectionView,
  type ToolActivityView,
  type UiRuntimeViews,
} from '../packages/ui-runtime/src/index.js'
import {
  projectAccessibilityView,
  projectCodingWorkspace,
  type Viewport,
} from '../packages/conversation/src/index.js'

// M5.4 — structured activity. A pure, offline projection of the node-owned
// tool-activity log into a bounded, redaction-safe feed that composes with the
// M4.3 conversation and the M5.1 panels. No real tool/git/test-runner/socket/timer.
// The feed carries only ids, enums, opaque pathIds, and timestamps — never a tool
// argument, output, file content, hunk, or raw path.

const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const nowMs = Date.parse(now)
const maxAgeMs = 60_000
const options = { now, maxAgeMs }
const PHONE: Viewport = { width: 390 }
const DESKTOP: Viewport = { width: 1440 }
const SECRET = 'do-not-leak-this-tool-output'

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

function sessionSnapshot(sessionId: string, nodeId: string, workspaceId: string): Record<string, unknown> {
  return {
    directoryVersion: 1,
    descriptor: {
      protocolVersion: 1,
      sessionId,
      nodeId,
      workspaceId,
      kind: 'coding',
      createdAt: '2026-08-20T11:00:00.000Z',
      lastActivityAt: '2026-08-20T11:30:00.000Z',
      lifecycle: 'open',
      activation: 'cold',
      lastEventSeq: null,
    },
    revision: 1,
    observedAt,
  }
}

function event(seq: number, type: string, data: unknown): Record<string, unknown> {
  return {
    protocolVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    seq,
    occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString(),
    type,
    data,
  }
}

// A node-owned tool-activity snapshot for session_alpha on node_alpha.
function activitySnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    codingVersion: 1,
    sessionId: 'session_alpha',
    nodeId: 'node_alpha',
    workspaceId: 'ws_repo',
    sourceSeq: 4,
    activityCount: 4,
    activities: [
      { activityId: 'act_2', kind: 'edit', phase: 'succeeded', seq: 2, startedAt: '2026-08-20T12:00:10.000Z', pathId: 'path_main', label: 'main.ts' },
      { activityId: 'act_1', kind: 'read', phase: 'succeeded', seq: 1, startedAt: '2026-08-20T12:00:05.000Z', pathId: 'path_main' },
      { activityId: 'act_3', kind: 'test', phase: 'running', seq: 3, startedAt: '2026-08-20T12:00:20.000Z' },
      { activityId: 'act_4', kind: 'commit', phase: 'awaiting-approval', seq: 4, startedAt: '2026-08-20T12:00:25.000Z' },
    ],
    truncated: false,
    ...overrides,
  }
}

interface BuildKnobs {
  withActivity?: boolean
  activity?: Record<string, unknown>
}

function build(knobs: BuildKnobs = {}): UiRuntimeViews {
  const withActivity = knobs.withActivity ?? true

  const nodes = new NodeRegistry()
  nodes.ingest(nodeSnapshot('node_alpha'))

  const sessions = new SessionDirectory({ nodes })
  sessions.ingest(sessionSnapshot('session_alpha', 'node_alpha', 'ws_repo'))

  const store = new ProjectionStore({ nodes })
  store.ingest({
    storeVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    events: [
      event(1, 'session.state', { lifecycle: 'open', activation: 'live', activity: 'running' }),
      event(2, 'message.assistant', { text: SECRET, truncated: false }),
    ],
  })

  const conn = new Map<string, ConnectionState>([
    ['node_alpha', Object.freeze({ version: 1, nodeId: 'node_alpha', phase: 'connected', attempt: 0, lastContactAtMs: nowMs - 5_000, subscriptions: 1 }) as ConnectionState],
  ])
  const subs = new Map<string, SubscriptionState>([
    ['node_alpha/session_alpha', Object.freeze({ version: 1, nodeId: 'node_alpha', sessionId: 'session_alpha', lastAppliedSeq: 2, caughtUp: true }) as SubscriptionState],
  ])
  const connections: ConnectionView = {
    getConnection: nodeId => conn.get(nodeId),
    getSubscription: (nodeId, sessionId) => subs.get(`${nodeId}/${sessionId}`),
  }

  const feed = new Map<string, ToolActivityView>([
    ['session_alpha', projectToolActivity(knobs.activity ?? activitySnapshot())],
  ])
  const coding: CodingContextView = {
    getContext: () => undefined,
    getDiff: () => undefined,
    getTests: () => undefined,
    getActivity: id => feed.get(id),
  }

  return {
    nodes,
    sessions,
    connections,
    activity: store,
    routing: { nodes, sessions },
    ...(withActivity ? { coding } : {}),
  }
}

const caller: CallerContext = parseCallerContext({ uiRuntimeVersion: 1, userId: 'user_gary', deviceId: 'device_phone', requestId: 'req_0001' })

describe('M5.4 tool-activity projection', () => {
  it('projects a bounded, seq-ordered feed with only opaque ids/enums/timestamps', () => {
    const view = projectToolActivity(activitySnapshot())
    expect(view.activities.map(a => a.seq)).toEqual([1, 2, 3, 4])
    expect(view.activityCount).toBe(4)
    expect(view.truncated).toBe(false)
    expect(view.sessionId).toBe('session_alpha')
    expect(view.nodeId).toBe('node_alpha')
    expect(view.sourceSeq).toBe(4)
    for (const node of view.activities) {
      if (node.pathId !== undefined) expect(node.pathId).not.toContain('/')
    }
  })

  it('surfaces every phase, including M5.3 gate state as awaiting-approval', () => {
    const view = projectToolActivity(activitySnapshot())
    expect(view.activities.find(a => a.kind === 'commit')!.phase).toBe('awaiting-approval')
    expect(view.activities.find(a => a.kind === 'test')!.phase).toBe('running')
  })

  it('is order-independent: a shuffled snapshot yields a byte-identical view', () => {
    const base = activitySnapshot()
    const shuffled = activitySnapshot({
      activities: [...(base.activities as unknown[])].reverse(),
    })
    expect(projectToolActivity(shuffled)).toEqual(projectToolActivity(base))
  })

  it('is a single source of truth (rebuildable with no runtime)', () => {
    expect(projectToolActivity(activitySnapshot())).toEqual(projectToolActivity(activitySnapshot()))
  })

  it('honours the truncation invariant', () => {
    const view = projectToolActivity(activitySnapshot({ activityCount: 9, truncated: true }))
    expect(view.truncated).toBe(true)
    expect(view.activityCount).toBe(9)
    expect(view.activities).toHaveLength(4)
  })

  it('fail-closes a malformed snapshot', () => {
    expect(() => projectToolActivity(activitySnapshot({ activityCount: 1 })))
      .toThrow(UiRuntimeError)
    expect(() => projectToolActivity(activitySnapshot({
      activities: [{ activityId: 'x', kind: 'nope', phase: 'running', seq: 1, startedAt: observedAt }],
      activityCount: 1,
    }))).toThrow(UiRuntimeError)
    // No output/argument field is admitted.
    expect(() => projectToolActivity(activitySnapshot({
      activities: [{ activityId: 'x', kind: 'test', phase: 'failed', seq: 1, startedAt: observedAt, output: SECRET }],
      activityCount: 1,
    }))).toThrow(UiRuntimeError)
  })
})

describe('M5.4 composition', () => {
  it('embeds the activity feed in the details region for a selected session', () => {
    const phone = projectCodingWorkspace(build(), caller, { workspaceId: 'ws_repo', sessionId: 'session_alpha' }, PHONE, options)
    expect(phone.activity?.activities).toHaveLength(4)
    expect(phone.panelPlacement).toBe('sheet')
    expect(phone.conversation).toBeDefined()

    const desktop = projectCodingWorkspace(build(), caller, { workspaceId: 'ws_repo', sessionId: 'session_alpha' }, DESKTOP, options)
    expect(desktop.panelPlacement).toBe('panel')
    // The feed is viewport-independent (device handoff).
    expect(desktop.activity).toEqual(phone.activity)
  })

  it('omits the feed when the coding seam is absent', () => {
    const view = projectCodingWorkspace(build({ withActivity: false }), caller, { sessionId: 'session_alpha' }, DESKTOP, options)
    expect(view.activity).toBeUndefined()
  })

  it('drops a snapshot naming a different session/node', () => {
    const mismatched = build({ activity: activitySnapshot({ sessionId: 'session_other' }) })
    const view = projectCodingWorkspace(mismatched, caller, { sessionId: 'session_alpha' }, DESKTOP, options)
    expect(view.activity).toBeUndefined()
  })

  it('leaves the accessibility matrix unchanged (mobile matrix via M4.8)', () => {
    const view = projectCodingWorkspace(build(), caller, { workspaceId: 'ws_repo', sessionId: 'session_alpha' }, PHONE, options)
    const a11y = projectAccessibilityView(view.conversation!)
    expect(a11y.landmarks.length).toBeGreaterThan(0)
    expect(a11y.focusOrder.length).toBeGreaterThan(0)
  })
})

describe('M5.4 no leak', () => {
  it('carries no tool argument, output, path, or secret', () => {
    const view = projectCodingWorkspace(build(), caller, { workspaceId: 'ws_repo', sessionId: 'session_alpha' }, DESKTOP, options)
    const blob = JSON.stringify(view.activity)
    expect(blob).not.toContain(SECRET)
    expect(blob).not.toContain('/')
    for (const node of view.activity!.activities) {
      expect(Object.keys(node).every(key =>
        ['activityId', 'kind', 'phase', 'seq', 'startedAt', 'updatedAt', 'pathId', 'label'].includes(key),
      )).toBe(true)
    }
  })
})
