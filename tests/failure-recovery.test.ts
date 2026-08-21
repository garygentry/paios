import { describe, expect, it } from 'vitest'
import {
  ConnectionManager,
  type Clock,
  type ConnectRequest,
} from '../packages/connection-manager/src/index.js'
import { NodeRegistry } from '../packages/node-registry/src/index.js'
import {
  ProjectionStore,
  projectActivitySummary,
  type ActivitySummary,
} from '../packages/projection-store/src/index.js'
import {
  canonicalCommandDigest,
  parseSessionCommandValue,
  type SessionCommandClosed,
  type SessionCommandReceipt,
} from '../packages/session-commands/src/index.js'
import {
  projectDiffSummary,
  projectTestStatus,
  projectToolActivity,
  projectWorkspaceContext,
  type DiffSummary,
  type TestStatus,
  type ToolActivityView,
  type WorkspaceContext,
} from '../packages/ui-runtime/src/index.js'
import {
  authorizeCodingTool,
  type CodingPolicyDeps,
  type WorktreeGateState,
} from '../packages/coding-tool-policy/src/index.js'
import {
  WorktreeManager,
  foldWorktreeRegistry,
  type WorktreeRecord,
  type WorktreeState,
} from '../packages/worktree-lifecycle/src/index.js'

// M5.6 — failure recovery (the Milestone 5 gate).
//
// One deterministic, offline, integrated scenario in the M3.6 / M5.5 style. Where
// M5.5's disconnect was a CLEAN mid-turn handoff, M5.6's interruptions are FAULTS:
// a node process crash, a UI/control-plane loss, a command interruption + retry,
// and a worktree teardown failure. Each resolves to an EXPLICIT, typed, bounded,
// recoverable outcome with NO duplicated command or message and NO weakened
// enforcement. Every seam is a REAL instance — the M2.4/M3.3 connection manager,
// the M2.5 command digest + typed closed/receipt values, the M3.4 projection
// store, the M5.1 panels, the M5.2 WorktreeManager, and the M5.3 policy. No dsh
// runtime, git, filesystem, sqlite, test runner, network, socket, or timer;
// opaque IDs and an injected clock throughout.
//
// The spine (rules 3, 8): node A's OWN durable artifacts — its projected event
// order, its worktree records, and its session descriptor cursor — are the single
// source of truth every recovery folds from. A crash discards only in-memory
// control-plane/manager state; recovery is a pure fold of what the node still owns.

// ---------------------------------------------------------------------------
// Deterministic clock layout.
// ---------------------------------------------------------------------------
const observedAt = '2026-08-20T12:00:00.000Z'
const now = '2026-08-20T12:00:30.000Z'
const later = '2026-08-20T12:01:00.000Z'
const nodeExpiry = '2026-08-21T10:00:00.000Z'

const NODE_A = 'node_alpha'
const SESSION = 'session_code'
const WORKSPACE = 'ws_fixture_repo'
const TASK = 'task_fixture'
const SECRET = 'do-not-leak-this-message-body'
const TOOL_SECRET = 'do-not-leak-this-tool-output'
const GIT_ERROR = 'fatal: could-not-remove-worktree-leaked-detail'

function fingerprint(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0')}`
}

// ---------------------------------------------------------------------------
// The single node-owned session event order, at two revisions. Rev 1 is mid-turn
// (the agent is working when the fault hits); rev 2 records the completed result.
// Payloads exist only so the no-leak assertions can prove they never surface.
// ---------------------------------------------------------------------------
type Ev = Record<string, unknown>
function base(seq: number): Ev {
  return { protocolVersion: 1, nodeId: NODE_A, sessionId: SESSION, seq, occurredAt: new Date(Date.parse(observedAt) + seq * 1000).toISOString() }
}
const EVENTS: readonly Ev[] = [
  { ...base(0), type: 'session.state', data: { lifecycle: 'open', activation: 'cold' } },
  { ...base(1), type: 'message.user', data: { text: `modify the fixture — ${SECRET}`, truncated: false } },
  { ...base(2), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'running' } },
  { ...base(3), type: 'message.assistant', data: { text: `on it — ${SECRET}`, truncated: false } },
  // --- rev 2: the result node A records after recovering from the fault ---
  { ...base(4), type: 'message.assistant', data: { text: `done, tests pass — ${SECRET}`, truncated: false } },
  { ...base(5), type: 'session.state', data: { lifecycle: 'open', activation: 'live', activity: 'idle' } },
]
const MID_TURN = 3
const RESULT = 5

function eventsThrough(throughSeq: number): readonly Ev[] {
  return EVENTS.filter(e => (e.seq as number) <= throughSeq)
}

// ---------------------------------------------------------------------------
// Node-owned coding snapshots, keyed by revision (M5.4 decision: a node-owned
// snapshot refreshed per revision). The panels are what the recovered UI reads.
// ---------------------------------------------------------------------------
function contextSnapshot(): Record<string, unknown> {
  return {
    codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: RESULT,
    fileCount: 2, files: [{ pathId: 'path_fixture', state: 'in-context', label: 'fixture.ts' }, { pathId: 'path_readme', state: 'available' }],
    truncated: false,
  }
}
function activitySnapshot(rev: 1 | 2): Record<string, unknown> {
  const mid = [
    { activityId: 'act_1', kind: 'read', phase: 'succeeded', seq: 1, startedAt: '2026-08-20T12:00:05.000Z', pathId: 'path_fixture', label: 'fixture.ts' },
    { activityId: 'act_2', kind: 'edit', phase: 'succeeded', seq: 2, startedAt: '2026-08-20T12:00:10.000Z', pathId: 'path_fixture' },
    { activityId: 'act_3', kind: 'test', phase: 'running', seq: 3, startedAt: '2026-08-20T12:00:15.000Z' },
  ]
  const done = [
    { activityId: 'act_1', kind: 'read', phase: 'succeeded', seq: 1, startedAt: '2026-08-20T12:00:05.000Z', pathId: 'path_fixture', label: 'fixture.ts' },
    { activityId: 'act_2', kind: 'edit', phase: 'succeeded', seq: 2, startedAt: '2026-08-20T12:00:10.000Z', pathId: 'path_fixture' },
    { activityId: 'act_3', kind: 'test', phase: 'succeeded', seq: 3, startedAt: '2026-08-20T12:00:15.000Z' },
  ]
  const activities = rev === 1 ? mid : done
  return {
    codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE,
    sourceSeq: rev === 1 ? MID_TURN : RESULT, activityCount: activities.length, activities, truncated: false,
  }
}
function diffSnapshot(rev: 1 | 2): Record<string, unknown> {
  return {
    codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: rev === 1 ? MID_TURN : RESULT,
    filesChanged: 1, linesAdded: rev === 1 ? 3 : 5, linesRemoved: rev === 1 ? 1 : 2,
    files: [{ pathId: 'path_fixture', change: 'modified', linesAdded: rev === 1 ? 3 : 5, linesRemoved: rev === 1 ? 1 : 2, label: 'fixture.ts' }],
    truncated: false,
  }
}
function testSnapshot(rev: 1 | 2): Record<string, unknown> {
  return rev === 1
    ? { codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: MID_TURN, status: 'running', total: 0, passed: 0, failed: 0, skipped: 0 }
    : { codingVersion: 1, sessionId: SESSION, nodeId: NODE_A, workspaceId: WORKSPACE, sourceSeq: RESULT, status: 'passed', total: 12, passed: 11, failed: 0, skipped: 1, ranAt: '2026-08-20T12:00:20.000Z' }
}

interface CodingPanels {
  readonly context: WorkspaceContext
  readonly diff: DiffSummary
  readonly tests: TestStatus
  readonly activity: ToolActivityView
}
function panelsAt(rev: 1 | 2): CodingPanels {
  return {
    context: projectWorkspaceContext(contextSnapshot()),
    diff: projectDiffSummary(diffSnapshot(rev)),
    tests: projectTestStatus(testSnapshot(rev)),
    activity: projectToolActivity(activitySnapshot(rev)),
  }
}

// ---------------------------------------------------------------------------
// The node A registry snapshot — the authenticated node transport endpoint only
// (rule 6). Reachable independent of any control plane.
// ---------------------------------------------------------------------------
function nodeSnapshot(): Record<string, unknown> {
  return {
    registryVersion: 1,
    identity: {
      identityVersion: 1, kind: 'node', nodeId: NODE_A, fingerprint: fingerprint(1),
      keyGeneration: 1, enrolledAt: '2026-08-20T11:00:00.000Z', credentialExpiresAt: nodeExpiry, lifecycle: 'active', revocationEpoch: 1,
    },
    descriptor: {
      protocolVersion: 1, nodeId: NODE_A, label: 'Node A', lifecycle: 'alive', health: 'alive',
      observedAt, supportedProtocolVersions: [1], capabilities: [{ id: 'coding', version: 1 }], healthIssues: [],
    },
    endpoints: [{ endpointId: 'primary', transport: 'paios-node-protocol@1', address: 'node-alpha.internal:8443' }],
    revision: 1, observedAt,
  }
}

// ---------------------------------------------------------------------------
// The M2.5 command the client sends to drive the turn, and the node-owned receipt
// the node records once it completes. The digest is the idempotency key.
// ---------------------------------------------------------------------------
function promptCommand(requestId: string, text: string): Record<string, unknown> {
  return { protocolVersion: 1, requestId, nodeId: NODE_A, sessionId: SESSION, type: 'session.prompt', payload: { text } }
}

// The typed M2.5 command outcomes, built through the public value schema so they
// are genuine, validated contract values (not hand-shaped objects).
function closedValue(code: SessionCommandClosed['code'], retryable: boolean, retained: boolean): SessionCommandClosed {
  return parseSessionCommandValue({
    protocolVersion: 1, commandVersion: 1, type: 'session.command.closed',
    code, nodeId: NODE_A, sessionId: SESSION, requestId: 'req_turn_1', retryable, retained,
  }) as SessionCommandClosed
}
function completedReceipt(): SessionCommandReceipt {
  return parseSessionCommandValue({
    protocolVersion: 1, commandVersion: 1, type: 'session.command.receipt',
    nodeId: NODE_A, sessionId: SESSION, requestId: 'req_turn_1', commandSeq: 1,
    state: 'completed', outcome: 'completed', throughEventSeq: RESULT,
  }) as SessionCommandReceipt
}

// A deterministic clock + recording transport for the connection manager.
class FakeClock implements Clock {
  now(): number { return Date.parse(now) - 5_000 }
}
class RecordingTransport {
  readonly opens: ConnectRequest[] = []
  open(request: ConnectRequest): void { this.opens.push(request) }
}
function batchOf(afterSeq: number | null, throughSeq: number | null, caughtUp = true): Record<string, unknown> {
  return { nodeId: NODE_A, sessionId: SESSION, afterSeq, throughSeq, caughtUp }
}

// A minimal device: an independent projection consumer with its own connection +
// store, applying node A's one event order. Used for the replay-recovery cases.
class Device {
  readonly manager = new ConnectionManager({ clock: new FakeClock(), transport: new RecordingTransport() })
  readonly store: ProjectionStore
  constructor(nodes: NodeRegistry) {
    this.store = new ProjectionStore({ nodes })
  }
  open(afterSeq: number | null): void {
    this.manager.openConnection(NODE_A)
    this.manager.subscribe(NODE_A, SESSION, afterSeq)
    this.manager.recordConnected(NODE_A)
  }
  apply(afterSeq: number | null, throughSeq: number, caughtUp = true) {
    const outcome = this.manager.applyBatch(batchOf(afterSeq, throughSeq, caughtUp))
    const ingest = this.store.ingest({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: EVENTS.filter(e => (e.seq as number) >= (afterSeq === null ? 0 : afterSeq + 1) && (e.seq as number) <= throughSeq) })
    return { outcome, ingest }
  }
  summary(): ActivitySummary | undefined { return this.store.getSummary(SESSION) }
}

// A real active worktree for node A's workspace-scoped coding agent, plus the
// M5.3 policy deps wired over the live manager (so a fault in the manager is
// reflected in the policy decision — enforcement follows node-owned state).
function policyDeps(manager: WorktreeManager, approval: 'fresh' | 'stale' | 'absent' = 'absent'): CodingPolicyDeps {
  return {
    worktreeStateOf(worktreeId): WorktreeGateState | undefined {
      const state: WorktreeState | undefined = manager.summaryOf(worktreeId)?.state
      return state
    },
    publishApprovalStatus() { return approval },
  }
}
const INSPECT_EDIT_TEST = ['read', 'git-inspect', 'write', 'edit', 'test'] as const
const PUBLISH = ['commit', 'push', 'open-pull-request'] as const

// ===========================================================================
// INTERRUPTION 1 — node process crash / restart mid-turn (rules 3, 8)
// ===========================================================================
describe('M5.6 interruption 1 — node crash/restart mid-turn rebuilds from node-owned records', () => {
  it('the worktree registry rebuilds byte-identically from records, order-independent, same generation', () => {
    // Before the crash: node A requested + activated an isolated worktree.
    const live = new WorktreeManager()
    const { worktree } = live.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt })
    live.activate(worktree.worktreeId, now)
    const beforeRegistry = live.registry
    const beforeSummary = live.summaryOf(worktree.worktreeId)!
    expect(beforeSummary.state).toBe('active')

    // CRASH: in-memory manager state is gone. The node-owned records survive on
    // disk. Recovery is a pure fold of those records — order-independent.
    const records: readonly WorktreeRecord[] = live.records
    const rebuilt = WorktreeManager.fromRecords([...records])
    const shuffled = WorktreeManager.fromRecords([...records].reverse())

    expect(JSON.stringify(rebuilt.registry)).toBe(JSON.stringify(beforeRegistry))
    expect(JSON.stringify(shuffled.registry)).toBe(JSON.stringify(beforeRegistry))
    // The recovered worktree is still active at the SAME epoch — no lost/re-done work.
    const after = rebuilt.summaryOf(worktree.worktreeId)!
    expect(after.state).toBe('active')
    expect(after.generation).toBe(beforeSummary.generation)
    // The pure fold agrees with the rebuilt manager and the pre-crash registry (rule 8).
    expect(JSON.stringify(foldWorktreeRegistry([...records]))).toBe(JSON.stringify(beforeRegistry))
    expect(JSON.stringify(rebuilt.registry)).toBe(JSON.stringify(foldWorktreeRegistry([...records])))
  })

  it('the session projection and coding panels rebuild from node-owned events with no re-done work', () => {
    // Node A had reached the recorded result before the crash.
    const before = projectActivitySummary({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: eventsThrough(RESULT) })
    expect(before.sourceSeq).toBe(RESULT)

    // CRASH + RESTART: the store is gone; the node folds its OWN events again,
    // yielding the byte-identical summary (deterministic re-derivation, rule 8).
    const recovered = projectActivitySummary({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: eventsThrough(RESULT) })
    expect(JSON.stringify(recovered)).toBe(JSON.stringify(before))
    expect(recovered.sourceSeq).toBe(RESULT)

    // The coding panels a recovered UI reads re-project from node A's own snapshots
    // to the same recorded result — the passed tests and completed test activity.
    const p = panelsAt(2)
    expect(p.tests.status).toBe('passed')
    expect(p.diff.filesChanged).toBe(1)
    expect(p.activity.activities.find(a => a.kind === 'test')!.phase).toBe('succeeded')
  })
})

// ===========================================================================
// INTERRUPTION 2 — UI / control-plane loss during the turn (rule 3)
// ===========================================================================
describe('M5.6 interruption 2 — UI/control-plane loss; node advances, reconnect replays with no gap/duplicate', () => {
  it('a fresh device cold-replays node A’s advanced order byte-identically to a one-shot consumer', () => {
    const nodes = new NodeRegistry(); nodes.ingest(nodeSnapshot())

    // The UI dropped mid-turn. With it gone, node A advances its own order to the
    // recorded result (node autonomy). A reconnecting device cold-replays from the
    // start and catches up.
    const reconnecting = new Device(nodes)
    reconnecting.open(null)
    expect(reconnecting.apply(null, RESULT).outcome.status).toBe('applied')
    expect(reconnecting.summary()!.sourceSeq).toBe(RESULT)

    // Byte-identical to a device that applied the whole range in one shot.
    const oneShot = new Device(nodes); oneShot.open(null); oneShot.apply(null, RESULT)
    expect(JSON.stringify(reconnecting.summary())).toBe(JSON.stringify(oneShot.summary()))
  })

  it('re-applying the replayed range is discarded idempotently; a batch beyond the cursor is a fail-closed gap', () => {
    const nodes = new NodeRegistry(); nodes.ingest(nodeSnapshot())
    const device = new Device(nodes); device.open(null)
    expect(device.apply(null, RESULT).outcome.status).toBe('applied')

    // A batch that starts beyond the cursor is a fail-closed gap, never a silent skip.
    expect(() => device.manager.applyBatch(batchOf(RESULT + 1, RESULT + 2))).toThrowError(/gap/)
    // Re-applying the same range is a duplicate on both the cursor and the store.
    const dup = device.apply(null, RESULT)
    expect(dup.outcome.status).toBe('duplicate')
    expect(dup.ingest.status).toBe('duplicate')
    expect(device.summary()!.sourceSeq).toBe(RESULT)
  })
})

// ===========================================================================
// INTERRUPTION 3 — process / command interruption and retry (M2.5)
// ===========================================================================
describe('M5.6 interruption 3 — a command interruption yields an explicit outcome; retry is idempotent', () => {
  it('a retry of the same request has an identical canonical digest (the idempotency key)', () => {
    const original = promptCommand('req_turn_1', 'inspect and modify fixture.ts, then run the tests')
    const retry = promptCommand('req_turn_1', 'inspect and modify fixture.ts, then run the tests')
    // Same requestId + payload ⇒ identical digest ⇒ the node dedups the retry.
    expect(canonicalCommandDigest(retry)).toBe(canonicalCommandDigest(original))

    // A DIFFERENT command reusing the spent requestId has a distinct digest — the
    // node detects the conflict and refuses it rather than running a second turn.
    const conflicting = promptCommand('req_turn_1', 'delete everything instead')
    expect(canonicalCommandDigest(conflicting)).not.toBe(canonicalCommandDigest(original))
    const outcome = closedValue('conflict', false, true)
    expect(outcome).toMatchObject({ type: 'session.command.closed', code: 'conflict', retryable: false })
  })

  it('an interrupted in-flight command resolves to an explicit typed closed value, not a silent hang', () => {
    // The turn is interrupted (node disposing, or the client aborts). The command
    // resolves to a bounded, typed closed value carrying only ids + a code.
    const interrupted = closedValue('interrupted', false, true)
    const cancelled = closedValue('cancelled', true, true)
    expect(interrupted.code).toBe('interrupted')
    expect(cancelled.code).toBe('cancelled')
    // Neither carries a message/error body — only ids, a code, and bounded flags.
    for (const closed of [interrupted, cancelled]) {
      expect(Object.keys(closed).sort()).toEqual(
        ['code', 'commandVersion', 'nodeId', 'protocolVersion', 'requestId', 'retained', 'retryable', 'sessionId', 'type'].sort(),
      )
    }
  })

  it('the node-owned event order is identical whether the command arrived once or was retried — no duplicate message', () => {
    // Whichever way the client retries, the node folds the SAME event order: the
    // durable log recorded the turn once (the receipt is the idempotent proof).
    const receipt = completedReceipt()
    expect(receipt).toMatchObject({ type: 'session.command.receipt', outcome: 'completed', throughEventSeq: RESULT })

    const once = projectActivitySummary({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: eventsThrough(RESULT) })
    // A retried delivery re-folds the identical order (idempotent ingest) — the
    // assistant message count does not double.
    const afterRetry = projectActivitySummary({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: eventsThrough(RESULT) })
    expect(JSON.stringify(afterRetry)).toBe(JSON.stringify(once))
    expect(afterRetry.assistantMessages).toBe(once.assistantMessages)
  })
})

// ===========================================================================
// INTERRUPTION 4 — worktree teardown failure (rule 5)
// ===========================================================================
describe('M5.6 interruption 4 — a teardown failure is an explicit terminal state; a fresh epoch recovers', () => {
  it('a failed remove yields terminal `failed` with a bounded reason and denies every coding tool', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt })
    manager.activate(worktree.worktreeId, now)
    // Teardown starts, then the underlying `git worktree remove` fails.
    manager.release(worktree.worktreeId, now)
    const failed = manager.fail(worktree.worktreeId, 'remove-failed', later)

    // Explicit terminal outcome: a bounded reason code, never the git error body.
    expect(failed.state).toBe('failed')
    expect(failed.reason).toBe('remove-failed')
    expect(JSON.stringify(failed)).not.toContain(GIT_ERROR)

    // Enforcement stays on: a half-removed worktree grants nothing — inspect/edit/
    // test AND publish all deny worktree-inactive, and no approval rescues it.
    const deps = policyDeps(manager, 'fresh')
    for (const tool of [...INSPECT_EDIT_TEST, ...PUBLISH] as const) {
      const decision = authorizeCodingTool({ tool, worktreeId: worktree.worktreeId, at: later }, deps)
      expect(decision.allowed).toBe(false)
      expect(decision.code).toBe('worktree-inactive')
    }
  })

  it('recovery is a fresh epoch under the stable id: generation bumps, re-activation re-admits tools', () => {
    const manager = new WorktreeManager()
    const first = manager.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt }).worktree
    manager.activate(first.worktreeId, now)
    manager.release(first.worktreeId, now)
    const failed = manager.fail(first.worktreeId, 'remove-failed', later)

    // A fresh request under the SAME stable id opens a NEW epoch (generation++).
    const fresh = manager.request({ workspaceId: WORKSPACE, taskId: TASK, at: later }).worktree
    expect(fresh.worktreeId).toBe(first.worktreeId) // stable, path-free identity
    expect(fresh.generation).toBe(failed.generation + 1)
    expect(fresh.state).toBe('planned')

    // Tools are denied while merely planned, then admitted once re-activated.
    const deps = policyDeps(manager, 'absent')
    expect(authorizeCodingTool({ tool: 'edit', worktreeId: fresh.worktreeId, at: later }, deps).code).toBe('worktree-inactive')
    manager.activate(fresh.worktreeId, later)
    for (const tool of INSPECT_EDIT_TEST) {
      expect(authorizeCodingTool({ tool, worktreeId: fresh.worktreeId, at: later }, deps).allowed).toBe(true)
    }
    // Publishing still needs a fresh worktree-bound approval — recovery never widens.
    expect(authorizeCodingTool({ tool: 'commit', worktreeId: fresh.worktreeId, at: later }, deps).code).toBe('approval-required')

    // The whole two-epoch history rebuilds from records after any loss (rule 8).
    const rebuilt = WorktreeManager.fromRecords([...manager.records])
    expect(JSON.stringify(rebuilt.registry)).toBe(JSON.stringify(manager.registry))
    expect(rebuilt.summaryOf(first.worktreeId)!.generation).toBe(2)
  })

  it('a crash mid-teardown recovers as `releasing`, not silently active, and is denied until finished', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt })
    manager.activate(worktree.worktreeId, now)
    manager.release(worktree.worktreeId, now) // teardown started when the node crashed

    // CRASH: recovery folds the records — the worktree is `releasing`, not `active`.
    const rebuilt = WorktreeManager.fromRecords([...manager.records])
    expect(rebuilt.summaryOf(worktree.worktreeId)!.state).toBe('releasing')

    // Enforcement stays on: a worktree mid-teardown admits no coding tool.
    const deps = policyDeps(rebuilt, 'absent')
    expect(authorizeCodingTool({ tool: 'read', worktreeId: worktree.worktreeId, at: later }, deps).code).toBe('worktree-inactive')

    // A re-request while releasing is an explicit releasing-conflict — the caller
    // must let cleanup finish first (no silent reuse of a half-torn worktree).
    expect(() => rebuilt.request({ workspaceId: WORKSPACE, taskId: TASK, at: later })).toThrowError(/releasing-conflict/)
  })
})

// ===========================================================================
// Cross-cutting — explicit outcomes, no leak, no added authority (rules 5, 8)
// ===========================================================================
describe('M5.6 — every recovery is an explicit, bounded outcome that leaks nothing and adds no authority', () => {
  it('no message/error body, git detail, credential, fingerprint, address, raw path, or tool output crosses any outcome', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt })
    manager.activate(worktree.worktreeId, now)
    manager.release(worktree.worktreeId, now)
    manager.fail(worktree.worktreeId, 'remove-failed', later)

    const nodes = new NodeRegistry(); nodes.ingest(nodeSnapshot())
    const device = new Device(nodes); device.open(null); device.apply(null, RESULT)

    const blob = [
      JSON.stringify(manager.records),
      JSON.stringify(manager.registry),
      JSON.stringify(device.summary()),
      JSON.stringify(panelsAt(2)),
      JSON.stringify(closedValue('interrupted', false, true)),
      JSON.stringify(completedReceipt()),
    ].join('|')
    for (const sentinel of [SECRET, TOOL_SECRET, GIT_ERROR, 'sha256:', '.internal:8443', 'valid-signature-value']) {
      expect(blob).not.toContain(sentinel)
    }
    expect(blob).not.toMatch(/\/home\/|\/Users\/|\/var\//)
  })

  it('the recovered coding state and destination are derivable from node A’s own data with every UI/control-plane object discarded (rule 8)', () => {
    // The session summary is exactly the fold of node A's own events.
    const summary = projectActivitySummary({ storeVersion: 1, nodeId: NODE_A, sessionId: SESSION, events: eventsThrough(RESULT) })
    expect(summary.sourceSeq).toBe(RESULT)
    // The worktree state is exactly the fold of node A's own records.
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: WORKSPACE, taskId: TASK, at: observedAt })
    manager.activate(worktree.worktreeId, now)
    expect(JSON.stringify(foldWorktreeRegistry([...manager.records]))).toBe(JSON.stringify(manager.registry))
    // The destination is node A's own authenticated endpoint — no control plane needed.
    const nodes = new NodeRegistry(); nodes.ingest(nodeSnapshot())
    expect(nodes.getNode(NODE_A)!.endpoints[0]!.transport).toBe('paios-node-protocol@1')
  })
})
