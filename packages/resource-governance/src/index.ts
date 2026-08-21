// @paios/resource-governance — a pure, deterministic, offline, node-owned contract
// for durable rate/token/tool/delegation budgets and an explicit backpressure
// decision. The budget ledger is rebuildable from node-owned consumption records
// (rule 8); the decision is returned as data for the capability authorizer / preset
// / coordinator to enforce (rule 5). It reads no clock/timer/rate-limiter/scheduler/
// filesystem/socket/dsh runtime and executes nothing.

export {
  RESOURCE_GOVERNANCE_API_VERSION,
  RG_LIMITS,
  BUDGET_DIMENSIONS,
  type BudgetDimension,
  type BudgetRecord,
  type ResourceGovernanceFailureCode,
  ResourceGovernanceError,
  budgetRecordSchema,
  isInstant,
  isToken,
  parseRecords,
} from './record.js'

export { type BudgetPolicy, budgetPolicySchema } from './policy.js'

export {
  type BudgetLedger,
  type RateEvent,
  type ScopeLedger,
  foldBudgetLedger,
  scopeLedger,
} from './ledger.js'

export {
  type BudgetDecision,
  type BudgetRequest,
  type ExhaustedReason,
  evaluateBudget,
} from './decision.js'
