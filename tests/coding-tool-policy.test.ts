import { describe, expect, it } from 'vitest'
import {
  WorktreeManager,
  type WorktreeState,
} from '../packages/worktree-lifecycle/src/index.js'
import {
  CODING_TOOL_KINDS,
  CodingToolPolicyError,
  authorizeCodingTool,
  classifyCodingTool,
  type CodingPolicyDeps,
  type WorktreeGateState,
} from '../packages/coding-tool-policy/src/index.js'

// Deterministic, offline: no git process, filesystem, tool execution, socket,
// timer, or clock. The worktree seam is a REAL WorktreeManager; the approval seam
// is an explicit fixture.
const REPO = 'repo.homelab'
const TASK = 'task-alpha'
const T0 = '2026-08-21T12:00:00.000Z'
const T1 = '2026-08-21T12:00:01.000Z'
const T2 = '2026-08-21T12:00:02.000Z'

// An active worktree wired from a real manager, plus a configurable publish
// approval status.
function deps(options: {
  manager: WorktreeManager
  approval?: 'fresh' | 'stale' | 'absent'
  onApprovalCall?: () => void
}): CodingPolicyDeps {
  return {
    worktreeStateOf(worktreeId: string): WorktreeGateState | undefined {
      // WorktreeState and WorktreeGateState are the same closed union; the seam
      // proves they align structurally.
      const state: WorktreeState | undefined = options.manager.summaryOf(worktreeId)?.state
      return state
    },
    publishApprovalStatus(_worktreeId, _at) {
      options.onApprovalCall?.()
      return options.approval ?? 'absent'
    },
  }
}

function activeWorktree(): { manager: WorktreeManager; id: string } {
  const manager = new WorktreeManager()
  const { worktree } = manager.request({ workspaceId: REPO, taskId: TASK, at: T0 })
  manager.activate(worktree.worktreeId, T1)
  return { manager, id: worktree.worktreeId }
}

describe('taxonomy', () => {
  it('classifies inspect/edit/test as node-authorized and non-consequential', () => {
    for (const kind of ['read', 'git-inspect', 'write', 'edit', 'test'] as const) {
      const policy = classifyCodingTool(kind)!
      expect(policy.gate).toBe('node-authorized')
      expect(policy.consequential).toBe(false)
      expect(policy.worktreeBound).toBe(true)
    }
  })

  it('classifies commit/push/PR as approval-required repository.publish at publish tier', () => {
    for (const kind of ['commit', 'push', 'open-pull-request'] as const) {
      const policy = classifyCodingTool(kind)!
      expect(policy.gate).toBe('approval-required')
      expect(policy.tier).toBe('publish')
      expect(policy.operation).toBe('repository.publish')
      expect(policy.consequential).toBe(true)
      expect(policy.worktreeBound).toBe(true)
    }
  })

  it('binds every coding tool to a worktree', () => {
    for (const kind of CODING_TOOL_KINDS) {
      expect(classifyCodingTool(kind)!.worktreeBound).toBe(true)
    }
  })

  it('fail-closes an unknown tool', () => {
    expect(classifyCodingTool('rm-rf')).toBeUndefined()
  })
})

describe('inspect/edit/test allowed', () => {
  it('allows reads, edits, and tests inside an active worktree with no approval consulted', () => {
    const { manager, id } = activeWorktree()
    let approvalCalls = 0
    const d = deps({ manager, onApprovalCall: () => { approvalCalls += 1 } })
    for (const tool of ['read', 'git-inspect', 'write', 'edit', 'test'] as const) {
      const decision = authorizeCodingTool({ tool, worktreeId: id, at: T2 }, d)
      expect(decision.allowed).toBe(true)
      expect(decision.code).toBe('allowed')
    }
    expect(approvalCalls).toBe(0)
  })
})

describe('commit/push/PR gated', () => {
  it('denies commit/push/PR with no fresh approval', () => {
    const { manager, id } = activeWorktree()
    const d = deps({ manager, approval: 'absent' })
    for (const tool of ['commit', 'push', 'open-pull-request'] as const) {
      const decision = authorizeCodingTool({ tool, worktreeId: id, at: T2 }, d)
      expect(decision.allowed).toBe(false)
      expect(decision.code).toBe('approval-required')
    }
  })

  it('denies with a stale approval', () => {
    const { manager, id } = activeWorktree()
    const decision = authorizeCodingTool(
      { tool: 'commit', worktreeId: id, at: T2 },
      deps({ manager, approval: 'stale' }),
    )
    expect(decision.allowed).toBe(false)
    expect(decision.code).toBe('approval-stale')
  })

  it('allows with a fresh worktree-bound approval', () => {
    const { manager, id } = activeWorktree()
    const decision = authorizeCodingTool(
      { tool: 'push', worktreeId: id, at: T2 },
      deps({ manager, approval: 'fresh' }),
    )
    expect(decision.allowed).toBe(true)
    expect(decision.code).toBe('allowed')
    expect(decision.operation).toBe('repository.publish')
  })
})

describe('worktree binding (isolation)', () => {
  it('denies every tool against a non-active worktree', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: REPO, taskId: TASK, at: T0 })
    // planned (not yet active)
    const planned = authorizeCodingTool(
      { tool: 'read', worktreeId: worktree.worktreeId, at: T1 },
      deps({ manager, approval: 'fresh' }),
    )
    expect(planned.allowed).toBe(false)
    expect(planned.code).toBe('worktree-inactive')

    // releasing / removed
    manager.activate(worktree.worktreeId, T1)
    manager.release(worktree.worktreeId, T2)
    const releasing = authorizeCodingTool(
      { tool: 'edit', worktreeId: worktree.worktreeId, at: T2 },
      deps({ manager }),
    )
    expect(releasing.code).toBe('worktree-inactive')
  })

  it('denies an unknown worktree even for an allowed tool', () => {
    const { manager } = activeWorktree()
    const decision = authorizeCodingTool(
      { tool: 'read', worktreeId: 'wt-0000000000000000', at: T2 },
      deps({ manager }),
    )
    expect(decision.allowed).toBe(false)
    expect(decision.code).toBe('worktree-inactive')
  })

  it('a publish approval does not rescue an inactive worktree', () => {
    const manager = new WorktreeManager()
    const { worktree } = manager.request({ workspaceId: REPO, taskId: TASK, at: T0 })
    const decision = authorizeCodingTool(
      { tool: 'commit', worktreeId: worktree.worktreeId, at: T1 },
      deps({ manager, approval: 'fresh' }),
    )
    expect(decision.allowed).toBe(false)
    expect(decision.code).toBe('worktree-inactive')
  })
})

describe('fail-closed and no authority', () => {
  it('denies an unknown tool closed', () => {
    const { manager, id } = activeWorktree()
    const decision = authorizeCodingTool(
      { tool: 'exec-anything', worktreeId: id, at: T2 },
      deps({ manager }),
    )
    expect(decision.allowed).toBe(false)
    expect(decision.code).toBe('unknown-tool')
  })

  it('throws on malformed input', () => {
    const { manager, id } = activeWorktree()
    const d = deps({ manager })
    expect(() => authorizeCodingTool({ tool: 'read', worktreeId: id, at: 'nope' }, d))
      .toThrow(CodingToolPolicyError)
    expect(() => authorizeCodingTool({ tool: 'read', worktreeId: 'bad id', at: T2 }, d))
      .toThrow(CodingToolPolicyError)
    expect(() => authorizeCodingTool(
      { tool: 'read', worktreeId: id, at: T2, extra: 1 } as never,
      d,
    )).toThrow(CodingToolPolicyError)
  })

  it('consults the approval seam only for approval-required tools', () => {
    const { manager, id } = activeWorktree()
    let calls = 0
    const d = deps({ manager, approval: 'fresh', onApprovalCall: () => { calls += 1 } })
    authorizeCodingTool({ tool: 'test', worktreeId: id, at: T2 }, d)
    expect(calls).toBe(0)
    authorizeCodingTool({ tool: 'commit', worktreeId: id, at: T2 }, d)
    expect(calls).toBe(1)
  })
})

describe('no leak', () => {
  it('carries only kind/tier/operation/gate/flags/worktreeId/code', () => {
    const SECRET = 'sk-live-DEADBEEF'
    const { manager, id } = activeWorktree()
    const decision = authorizeCodingTool(
      { tool: 'commit', worktreeId: id, at: T2 },
      deps({ manager, approval: 'fresh' }),
    )
    const blob = JSON.stringify(decision)
    expect(blob).not.toContain(SECRET)
    expect(blob).not.toContain('/')
    expect(blob).not.toContain('git ')
    expect(Object.keys(decision).every(key =>
      ['schemaVersion', 'allowed', 'tool', 'tier', 'operation', 'gate', 'consequential', 'worktreeBound', 'worktreeId', 'code'].includes(key),
    )).toBe(true)
  })
})
