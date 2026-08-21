import { z } from 'zod'

// The node-local budget limits for a scope. Every dimension is optional: an
// absent dimension is ungoverned (no budget applied), a present one is enforced
// fail-closed when spent (rule 5). All limits are positive safe integers; a rate
// window is a positive millisecond span.

const positiveIntSchema = z.number().int().safe().positive()

export const budgetPolicySchema = z
  .object({
    // Request rate: at most `maxRequests` in any `windowMs` sliding window.
    rate: z
      .object({ maxRequests: positiveIntSchema, windowMs: positiveIntSchema })
      .strict()
      .optional(),
    // Cumulative model-token budget.
    token: z.object({ maxTokens: positiveIntSchema }).strict().optional(),
    // Cumulative tool-call budget.
    tool: z.object({ maxCalls: positiveIntSchema }).strict().optional(),
    // Cross-node delegation: max chain `maxDepth` and max `maxFanOut` delegations.
    delegation: z
      .object({ maxDepth: positiveIntSchema, maxFanOut: positiveIntSchema })
      .strict()
      .optional(),
  })
  .strict()

export type BudgetPolicy = z.infer<typeof budgetPolicySchema>
