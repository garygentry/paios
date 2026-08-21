import { z } from 'zod'
import type {
  ApprovalFreshnessState,
  ApprovalOperation,
  PrivilegeTier,
} from '@paios/capability'

// M5.3 coding tool policy. A pure, node-local contract that classifies each
// coding tool onto the M2.6 privilege tier / approval-operation model and decides
// allow-vs-gate against M5.2 worktree state and M2.6 approval freshness. It
// executes nothing, grants nothing, and weakens no enforcement (rule 5): the M1.5
// preset guard/sandbox and the M2.6 approval flow remain the enforcers; this
// contract selects the policy they consult.

export const CODING_TOOL_POLICY_API_VERSION = 1 as const

// The closed set of coding tools a node exposes. Inspect/edit/test act inside an
// isolated worktree under node authority; commit/push/PR are the separately
// gated Git-publishing tier.
export const CODING_TOOL_KINDS = [
  'read',
  'git-inspect',
  'write',
  'edit',
  'test',
  'commit',
  'push',
  'open-pull-request',
] as const
export type CodingToolKind = typeof CODING_TOOL_KINDS[number]

export type CodingGate = 'node-authorized' | 'approval-required'

/**
 * The policy row for one coding tool: its M2.6 tier, the approval operation it
 * maps to (absent for a pure read or a bounded node-authorized check), whether it
 * is node-authorized or approval-gated, whether it is consequential, and whether
 * it requires an active worktree. Every coding tool is `worktreeBound`: none may
 * run outside an active isolated worktree (the M5.2 isolation guarantee made
 * enforceable, rule 4).
 */
export interface CodingToolPolicy {
  readonly schemaVersion: typeof CODING_TOOL_POLICY_API_VERSION
  readonly kind: CodingToolKind
  readonly tier: PrivilegeTier
  readonly operation?: ApprovalOperation
  readonly gate: CodingGate
  readonly consequential: boolean
  readonly worktreeBound: boolean
}

// The frozen taxonomy. `test` is a bounded, sandboxed repository check (the M1.5
// `workspace_command`), node-authorized rather than a general `process.execute`,
// so it carries no approval operation. commit/push/PR are all `repository.publish`
// at the `publish` tier — the one consequential, approval-gated coding tier.
const POLICY: Readonly<Record<CodingToolKind, Readonly<CodingToolPolicy>>> = Object.freeze({
  read: row('read', 'observe', undefined, 'node-authorized', false),
  'git-inspect': row('git-inspect', 'observe', undefined, 'node-authorized', false),
  write: row('write', 'workspace', 'workspace.write', 'node-authorized', false),
  edit: row('edit', 'workspace', 'workspace.write', 'node-authorized', false),
  test: row('test', 'workspace', undefined, 'node-authorized', false),
  commit: row('commit', 'publish', 'repository.publish', 'approval-required', true),
  push: row('push', 'publish', 'repository.publish', 'approval-required', true),
  'open-pull-request': row('open-pull-request', 'publish', 'repository.publish', 'approval-required', true),
})

function row(
  kind: CodingToolKind,
  tier: PrivilegeTier,
  operation: ApprovalOperation | undefined,
  gate: CodingGate,
  consequential: boolean,
): Readonly<CodingToolPolicy> {
  return Object.freeze({
    schemaVersion: CODING_TOOL_POLICY_API_VERSION,
    kind,
    tier,
    ...(operation === undefined ? {} : { operation }),
    gate,
    consequential,
    worktreeBound: true,
  })
}

export type CodingPolicyDenyCode =
  | 'unknown-tool'
  | 'worktree-inactive'
  | 'approval-required'
  | 'approval-stale'

export const CODING_DECISION_CODES = [
  'allowed',
  'unknown-tool',
  'worktree-inactive',
  'approval-required',
  'approval-stale',
] as const
export type CodingDecisionCode = typeof CODING_DECISION_CODES[number]

export class CodingToolPolicyError extends Error {
  override readonly name = 'CodingToolPolicyError'

  constructor(readonly code: 'invalid-input') {
    super(code)
  }
}

/** A worktree's M5.2 lifecycle state, as a structural seam (no code dependency
 * on `@paios/worktree-lifecycle`). Only `active` admits a coding tool. */
export type WorktreeGateState = 'planned' | 'active' | 'releasing' | 'removed' | 'failed'

export interface CodingPolicyDeps {
  /** The current M5.2 state of a worktree, or `undefined` if unknown. */
  worktreeStateOf(worktreeId: string): WorktreeGateState | undefined
  /** Freshness of a `repository.publish` approval bound to the worktree (M2.6).
   * Consulted only for approval-required tools. */
  publishApprovalStatus(worktreeId: string, at: string): ApprovalFreshnessState
}

export interface CodingToolRequest {
  readonly tool: string
  readonly worktreeId: string
  readonly at: string
}

/**
 * The frozen, redaction-safe decision. `allowed` is the enforcement value; `code`
 * is the fine-grained reason for audit. Carries only the tool kind, tier,
 * operation enum, gate, flags, worktree id, and code — never a path, git command,
 * file content, secret, or approval payload.
 */
export interface CodingAuthorization {
  readonly schemaVersion: typeof CODING_TOOL_POLICY_API_VERSION
  readonly allowed: boolean
  readonly tool: string
  readonly tier?: PrivilegeTier
  readonly operation?: ApprovalOperation
  readonly gate?: CodingGate
  readonly consequential?: boolean
  readonly worktreeBound?: boolean
  readonly worktreeId: string
  readonly code: CodingDecisionCode
}

const ID = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

const requestSchema = z
  .object({
    tool: z.string().min(1).max(64),
    worktreeId: z.string().regex(ID),
    at: z.string().regex(UTC_RFC3339).refine(value => {
      const milliseconds = Date.parse(value)
      return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
    }),
  })
  .strict()

function isCodingToolKind(tool: string): tool is CodingToolKind {
  return (CODING_TOOL_KINDS as readonly string[]).includes(tool)
}

function freeze<T>(value: T): Readonly<T> {
  return Object.freeze(value)
}

/** Classify a coding tool onto its policy row. Fail-closed: an unknown tool has
 * no policy and must be denied by the caller. */
export function classifyCodingTool(tool: string): Readonly<CodingToolPolicy> | undefined {
  return isCodingToolKind(tool) ? POLICY[tool] : undefined
}

/**
 * Decide whether a coding tool may run. Order: an active worktree is required
 * first (isolation); a node-authorized tool is then allowed with no approval
 * consulted; an approval-required tool (commit/push/PR) additionally needs a
 * fresh, worktree-bound `repository.publish` approval. Pure and fail-closed — a
 * malformed request throws; anything else denies closed.
 */
export function authorizeCodingTool(
  request: CodingToolRequest,
  deps: CodingPolicyDeps,
): Readonly<CodingAuthorization> {
  const parsed = requestSchema.safeParse(request)
  if (!parsed.success) throw new CodingToolPolicyError('invalid-input')
  const { tool, worktreeId, at } = parsed.data

  const policy = classifyCodingTool(tool)
  if (!policy) {
    return freeze({
      schemaVersion: CODING_TOOL_POLICY_API_VERSION,
      allowed: false,
      tool,
      worktreeId,
      code: 'unknown-tool',
    })
  }

  const base = {
    schemaVersion: CODING_TOOL_POLICY_API_VERSION,
    tool,
    tier: policy.tier,
    ...(policy.operation === undefined ? {} : { operation: policy.operation }),
    gate: policy.gate,
    consequential: policy.consequential,
    worktreeBound: policy.worktreeBound,
    worktreeId,
  } as const

  // Isolation: every coding tool requires an active worktree (rule 4).
  if (deps.worktreeStateOf(worktreeId) !== 'active') {
    return freeze({ ...base, allowed: false, code: 'worktree-inactive' })
  }

  if (policy.gate === 'node-authorized') {
    return freeze({ ...base, allowed: true, code: 'allowed' })
  }

  // Approval-required (commit/push/PR): a fresh worktree-bound approval (M2.6).
  const status = deps.publishApprovalStatus(worktreeId, at)
  if (status === 'fresh') return freeze({ ...base, allowed: true, code: 'allowed' })
  return freeze({
    ...base,
    allowed: false,
    code: status === 'stale' ? 'approval-stale' : 'approval-required',
  })
}
