import { describe, expect, it } from 'vitest'
import {
  WORKTREE_LIMITS,
  WorktreeLifecycleError,
  WorktreeManager,
  WorktreeRegistryError,
  deriveBranchId,
  derivePathId,
  deriveWorktreeId,
  foldWorktreeRegistry,
  type WorktreeRecord,
} from '../packages/worktree-lifecycle/src/index.js'

// Deterministic, offline: no git process, filesystem, socket, timer, or clock.
// Every instant is an explicit input.
const REPO = 'repo.homelab'
const OTHER_REPO = 'repo.notes'
const TASK_A = 'task-alpha'
const TASK_B = 'task-beta'
const T0 = '2026-08-21T12:00:00.000Z'
const T1 = '2026-08-21T12:00:01.000Z'
const T2 = '2026-08-21T12:00:02.000Z'
const T3 = '2026-08-21T12:00:03.000Z'

// A deterministic reordering (no `Math.random`): stable-sort by a fixed key so
// every element appears exactly once in a different order than emitted.
function shuffle<T>(items: readonly T[]): T[] {
  return items
    .map((item, index) => ({ item, key: (index * 7 + 3) % (items.length + 1) }))
    .sort((left, right) => left.key - right.key)
    .map(entry => entry.item)
}

describe('worktree identity', () => {
  it('is stable and path-independent for a task', () => {
    expect(deriveWorktreeId(REPO, TASK_A)).toBe(deriveWorktreeId(REPO, TASK_A))
    expect(deriveWorktreeId(REPO, TASK_A)).toMatch(/^wt-[0-9a-f]{16}$/)
  })

  it('gives distinct tasks distinct ids (isolation)', () => {
    expect(deriveWorktreeId(REPO, TASK_A)).not.toBe(deriveWorktreeId(REPO, TASK_B))
    expect(deriveWorktreeId(REPO, TASK_A)).not.toBe(deriveWorktreeId(OTHER_REPO, TASK_A))
  })

  it('domain-separates worktree, branch, and path ids', () => {
    const id = deriveWorktreeId(REPO, TASK_A)
    const branch = deriveBranchId(REPO, TASK_A)
    const path = derivePathId(REPO, TASK_A)
    expect(new Set([id, branch, path]).size).toBe(3)
    expect(branch).toMatch(/^wtb-[0-9a-f]{16}$/)
    expect(path).toMatch(/^wtp-[0-9a-f]{16}$/)
  })

  it('cannot collide two distinct bindings by concatenation', () => {
    // Length-prefixing makes `a`+`b.c` distinct from `a.b`+`c`.
    expect(deriveWorktreeId('a', 'b.c')).not.toBe(deriveWorktreeId('a.b', 'c'))
  })

  it('rejects a non-token binding', () => {
    expect(() => deriveWorktreeId('bad id', TASK_A)).toThrow(TypeError)
  })
})

describe('creation', () => {
  it('plans a create and lands a planned worktree, then activates', () => {
    const manager = new WorktreeManager()
    const { worktree, plan } = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    expect(worktree.state).toBe('planned')
    expect(worktree.generation).toBe(1)
    expect(plan.intent).toBe('create')
    expect(plan.worktreeId).toBe(deriveWorktreeId(REPO, TASK_A))
    expect(plan.branchId).toBe(deriveBranchId(REPO, TASK_A))
    expect(plan.pathId).toBe(derivePathId(REPO, TASK_A))

    const active = manager.activate(worktree.worktreeId, T1)
    expect(active.state).toBe('active')
    expect(active.worktreeId).toBe(worktree.worktreeId)
  })

  it('carries only opaque ids in a plan — no path, branch name, or command', () => {
    const manager = new WorktreeManager()
    const { plan } = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    expect(Object.keys(plan).sort()).toEqual(
      ['branchId', 'intent', 'pathId', 'schemaVersion', 'taskId', 'workspaceId', 'worktreeId'],
    )
  })
})

describe('idempotent recovery', () => {
  it('re-issues the same create plan while planned', () => {
    const manager = new WorktreeManager()
    const first = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    const again = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T1 })
    expect(again.plan).toEqual(first.plan)
    expect(again.worktree.worktreeId).toBe(first.worktree.worktreeId)
    expect(again.worktree.state).toBe('planned')
    expect(again.worktree.generation).toBe(1)
    // No new record was emitted for the idempotent re-request.
    expect(manager.records).toHaveLength(1)
  })

  it('reuses an active worktree with no git', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    manager.activate(worktree.worktreeId, T1)
    const reuse = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T2 })
    expect(reuse.plan.intent).toBe('reuse')
    expect(reuse.worktree.state).toBe('active')
    expect(manager.records).toHaveLength(2)
  })
})

describe('collision and isolation', () => {
  it('gives two tasks on one repo distinct, coexisting worktrees', () => {
    const manager = new WorktreeManager()
    const a = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    const b = manager.request({ workspaceId: REPO, taskId: TASK_B, at: T1 })
    manager.activate(a.worktree.worktreeId, T2)
    manager.activate(b.worktree.worktreeId, T3)

    expect(a.worktree.worktreeId).not.toBe(b.worktree.worktreeId)
    expect(a.plan.branchId).not.toBe(b.plan.branchId)
    expect(a.plan.pathId).not.toBe(b.plan.pathId)
    const states = manager.registry.worktrees.map(w => w.state)
    expect(states).toEqual(['active', 'active'])
  })

  it('fail-closes a record whose id disagrees with its binding', () => {
    const forged: WorktreeRecord = {
      schemaVersion: 1,
      worktreeId: deriveWorktreeId(REPO, TASK_A),
      workspaceId: REPO,
      taskId: TASK_B, // id was derived for TASK_A
      kind: 'requested',
      seq: 1,
      at: T0,
    }
    expect(() => foldWorktreeRegistry([forged])).toThrow(WorktreeRegistryError)
    try {
      foldWorktreeRegistry([forged])
    } catch (error) {
      expect((error as WorktreeRegistryError).code).toBe('identity-mismatch')
    }
  })

  it('will not silently reuse a worktree mid-teardown', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    manager.activate(worktree.worktreeId, T1)
    manager.release(worktree.worktreeId, T2)
    expect(() => manager.request({ workspaceId: REPO, taskId: TASK_A, at: T3 }))
      .toThrow(new WorktreeLifecycleError('releasing-conflict'))
  })
})

describe('cleanup', () => {
  it('releases then removes an active worktree', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    manager.activate(worktree.worktreeId, T1)
    const release = manager.release(worktree.worktreeId, T2)
    expect(release.worktree.state).toBe('releasing')
    expect(release.plan.intent).toBe('remove')
    const removed = manager.remove(worktree.worktreeId, T3)
    expect(removed.state).toBe('removed')
  })

  it('cleans up a failed worktree', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    const failed = manager.fail(worktree.worktreeId, 'create-failed', T1)
    expect(failed.state).toBe('failed')
    expect(failed.reason).toBe('create-failed')
    const release = manager.release(worktree.worktreeId, T2)
    expect(release.plan.intent).toBe('remove')
    expect(manager.remove(worktree.worktreeId, T3).state).toBe('removed')
  })

  it('re-requests a terminal task as a fresh epoch under the same id', () => {
    const manager = new WorktreeManager()
    const first = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    manager.release(first.worktree.worktreeId, T1)
    manager.remove(first.worktree.worktreeId, T2)
    const fresh = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T3 })
    expect(fresh.worktree.worktreeId).toBe(first.worktree.worktreeId)
    expect(fresh.worktree.state).toBe('planned')
    expect(fresh.worktree.generation).toBe(2)
  })
})

describe('rebuildable and node-autonomous', () => {
  it('folds records into the registry regardless of order', () => {
    const manager = new WorktreeManager()
    const a = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    manager.activate(a.worktree.worktreeId, T1)
    manager.request({ workspaceId: REPO, taskId: TASK_B, at: T2 })
    manager.release(a.worktree.worktreeId, T3)

    const records = manager.records
    const inOrder = foldWorktreeRegistry(records)
    const shuffled = foldWorktreeRegistry(shuffle(records))
    expect(shuffled).toEqual(inOrder)
    expect(inOrder).toEqual(manager.registry)
  })

  it('rebuilds a manager from its records (survives loss)', () => {
    const manager = new WorktreeManager()
    const a = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    manager.activate(a.worktree.worktreeId, T1)
    const b = manager.request({ workspaceId: REPO, taskId: TASK_B, at: T2 })

    const rebuilt = WorktreeManager.fromRecords(manager.records)
    expect(rebuilt.registry).toEqual(manager.registry)

    // A rebuilt manager continues the lifecycle with correct seq/state.
    const released = rebuilt.release(b.worktree.worktreeId, T3)
    expect(released.worktree.state).toBe('releasing')
    expect(foldWorktreeRegistry(rebuilt.records)).toEqual(rebuilt.registry)
  })
})

describe('fail-closed', () => {
  const manager = () => {
    const m = new WorktreeManager()
    const { worktree } = m.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    return { m, id: worktree.worktreeId }
  }

  it('rejects malformed request input', () => {
    const m = new WorktreeManager()
    expect(() => m.request({ workspaceId: 'bad id', taskId: TASK_A, at: T0 }))
      .toThrow(new WorktreeLifecycleError('invalid-input'))
    expect(() => m.request({ workspaceId: REPO, taskId: TASK_A, at: 'not-a-time' }))
      .toThrow(new WorktreeLifecycleError('invalid-input'))
    expect(() => m.request({ workspaceId: REPO, taskId: TASK_A, at: T0, extra: 1 } as never))
      .toThrow(new WorktreeLifecycleError('invalid-input'))
  })

  it('rejects an unknown worktree on activate/release/remove', () => {
    const m = new WorktreeManager()
    const missing = deriveWorktreeId(REPO, TASK_A)
    expect(() => m.activate(missing, T0)).toThrow(new WorktreeLifecycleError('unknown-worktree'))
    expect(() => m.release(missing, T0)).toThrow(new WorktreeLifecycleError('unknown-worktree'))
    expect(() => m.remove(missing, T0)).toThrow(new WorktreeLifecycleError('unknown-worktree'))
  })

  it('rejects illegal transitions', () => {
    const { m, id } = manager()
    // remove without releasing
    expect(() => m.remove(id, T1)).toThrow(new WorktreeLifecycleError('illegal-transition'))
    m.activate(id, T1)
    // activate an already-active worktree
    expect(() => m.activate(id, T2)).toThrow(new WorktreeLifecycleError('illegal-transition'))
  })

  it('requires a reason to fail and rejects a bad one', () => {
    const { m, id } = manager()
    expect(() => m.fail(id, 'nope' as never, T1))
      .toThrow(new WorktreeLifecycleError('invalid-input'))
  })

  it('fail-closes a folded record with a seq gap', () => {
    const base = deriveWorktreeId(REPO, TASK_A)
    const records: WorktreeRecord[] = [
      { schemaVersion: 1, worktreeId: base, workspaceId: REPO, taskId: TASK_A, kind: 'requested', seq: 1, at: T0 },
      { schemaVersion: 1, worktreeId: base, workspaceId: REPO, taskId: TASK_A, kind: 'activated', seq: 3, at: T1 },
    ]
    expect(() => foldWorktreeRegistry(records)).toThrow(new WorktreeRegistryError('seq-gap'))
  })

  it('fail-closes a folded record with an illegal transition', () => {
    const base = deriveWorktreeId(REPO, TASK_A)
    const records: WorktreeRecord[] = [
      { schemaVersion: 1, worktreeId: base, workspaceId: REPO, taskId: TASK_A, kind: 'requested', seq: 1, at: T0 },
      { schemaVersion: 1, worktreeId: base, workspaceId: REPO, taskId: TASK_A, kind: 'removed', seq: 2, at: T1 },
    ]
    expect(() => foldWorktreeRegistry(records)).toThrow(new WorktreeRegistryError('illegal-transition'))
  })

  it('rejects an over-large record set', () => {
    const oversize = new Array(WORKTREE_LIMITS.maxRecords + 1).fill(null)
    expect(() => foldWorktreeRegistry(oversize)).toThrow(new WorktreeRegistryError('too-many-records'))
  })
})

describe('no leak', () => {
  it('exposes only opaque ids, enums, seqs, instants, and reason codes', () => {
    const SECRET = 'sk-live-DEADBEEF'
    const manager = new WorktreeManager()
    // The secret is never an input; assert nothing resembling a path/secret leaks.
    const { worktree, plan } = manager.request({ workspaceId: REPO, taskId: TASK_A, at: T0 })
    manager.activate(worktree.worktreeId, T1)
    const failed = manager.fail(worktree.worktreeId, 'collision', T2)

    const blob = JSON.stringify({ worktree, plan, failed, registry: manager.registry, records: manager.records })
    expect(blob).not.toContain(SECRET)
    expect(blob).not.toContain('/') // no filesystem path
    expect(blob).not.toContain('git ') // no git command string
    // Record/summary keys are a closed, redaction-safe set.
    for (const record of manager.records) {
      expect(Object.keys(record).every(key =>
        ['schemaVersion', 'worktreeId', 'workspaceId', 'taskId', 'kind', 'seq', 'at', 'reason'].includes(key),
      )).toBe(true)
    }
    for (const summary of manager.registry.worktrees) {
      expect(Object.keys(summary).every(key =>
        ['schemaVersion', 'worktreeId', 'workspaceId', 'taskId', 'state', 'generation', 'seq', 'createdAt', 'updatedAt', 'reason'].includes(key),
      )).toBe(true)
    }
  })
})
