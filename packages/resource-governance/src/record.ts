import { z } from 'zod'

// @paios/resource-governance — durable, node-owned budget accounting.
//
// A node bounds its own consumption (model tokens, tool calls, request rate,
// cross-node delegation depth/fan-out) and pushes back explicitly when a budget
// is spent. The budget ledger is a rebuildable projection of node-owned
// consumption records (rule 8), the decision is returned as data (the M6.5
// pattern) for the capability authorizer / preset / coordinator to enforce
// (rule 5). It reads no clock, timer, `Math.random`, filesystem, socket, or dsh
// runtime.

export const RESOURCE_GOVERNANCE_API_VERSION = 1 as const

export const RG_LIMITS = Object.freeze({
  // A generous bound guards a corrupt/runaway record set without constraining
  // normal pilot operation.
  maxRecords: 8192,
  // The rate window retains a bounded list of recent request instants per scope;
  // the count past this is reported, never silently dropped.
  maxWindowEvents: 4096,
})

// The four budget dimensions (security.md: "Model, token, tool, and wake budgets"
// and "Cross-node delegation depth and fan-out").
export const BUDGET_DIMENSIONS = ['rate', 'token', 'tool', 'delegation'] as const
export type BudgetDimension = typeof BUDGET_DIMENSIONS[number]

export type ResourceGovernanceFailureCode =
  | 'invalid-input'
  | 'too-many-records'

export class ResourceGovernanceError extends Error {
  override readonly name = 'ResourceGovernanceError'

  constructor(readonly code: ResourceGovernanceFailureCode) {
    super(code)
  }
}

const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function isToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value)
}

// A strict UTC instant, validated by shape and round-trip only. `Date.parse` here
// is a pure parse, not a wall-clock read (the M3/M4/M7 validator).
export function isInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_RFC3339.test(value)) return false
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
}

const tokenSchema = z.string().refine(isToken)
const instantSchema = z.string().refine(isInstant)
const seqSchema = z.number().int().safe().positive()
// A consumed amount: a non-negative safe integer of units (requests, tokens, or
// calls). Zero is allowed (a no-op consumption still records the event).
const amountSchema = z.number().int().safe().nonnegative()

/**
 * One durable, node-owned, redaction-safe consumption event. `scopeId` is the
 * grant/session/node the budget applies to; `amount` is units consumed in that
 * `dimension`. It carries NO payload: no prompt, tool argument/output, path,
 * address, credential, or log body — only the scope, dimension, amount, seq, and
 * an instant.
 */
export const budgetRecordSchema = z
  .object({
    budgetVersion: z.literal(RESOURCE_GOVERNANCE_API_VERSION),
    recordId: tokenSchema,
    scopeId: tokenSchema,
    dimension: z.enum(BUDGET_DIMENSIONS),
    amount: amountSchema,
    seq: seqSchema,
    at: instantSchema,
  })
  .strict()

export type BudgetRecord = z.infer<typeof budgetRecordSchema>

export function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

/** Parse a bounded array of consumption records, fail-closed on a bad shape or overflow. */
export function parseRecords(records: readonly unknown[]): Readonly<BudgetRecord>[] {
  if (!Array.isArray(records)) throw new ResourceGovernanceError('invalid-input')
  if (records.length > RG_LIMITS.maxRecords) throw new ResourceGovernanceError('too-many-records')
  return records.map(candidate => {
    const parsed = budgetRecordSchema.safeParse(candidate)
    if (!parsed.success) throw new ResourceGovernanceError('invalid-input')
    return freeze(parsed.data)
  })
}
