import { z } from 'zod'
import { SERVICE_LIMITS, SERVICE_LIFECYCLE_API_VERSION, isInstant, isToken } from './identity.js'

// The bounded kind of a node-owned log segment. The node retains and prunes its
// OWN logs; retention never copies a session log off the node (rule 4).
export type LogSegmentKind = 'session' | 'audit' | 'system'

export type RetentionFailureCode =
  | 'invalid-policy'
  | 'invalid-segment'
  | 'too-many-segments'

export class RetentionError extends Error {
  override readonly name = 'RetentionError'

  constructor(readonly code: RetentionFailureCode) {
    super(code)
  }
}

const tokenSchema = z.string().refine(isToken)
const instantSchema = z.string().refine(isInstant)
const positiveIntSchema = z.number().int().safe().positive()

/**
 * A redaction-safe reference to one node-owned log segment. It carries only an
 * opaque `segmentId`, a bounded `kind`, a per-node monotonic `seq`, one instant,
 * and a coarse `sizeUnits` bucket (the node rounds its own byte size into units
 * before it ever leaves local code) — never a path, filename, or log body.
 */
export const logSegmentRefSchema = z
  .object({
    schemaVersion: z.literal(SERVICE_LIFECYCLE_API_VERSION),
    segmentId: tokenSchema,
    kind: z.enum(['session', 'audit', 'system']),
    seq: positiveIntSchema,
    createdAt: instantSchema,
    sizeUnits: positiveIntSchema,
  })
  .strict()

export type LogSegmentRef = z.infer<typeof logSegmentRefSchema>

/**
 * A bounded, node-local retention policy. `maxSegments` caps how many segments
 * are kept, `maxAgeMs` prunes anything older than that relative to the injected
 * `now`, and the optional `maxTotalSizeUnits` caps the retained total. There is
 * no centralized log platform (rule 9): this is one node deciding what of its own
 * logs to keep.
 */
export const retentionPolicySchema = z
  .object({
    maxSegments: positiveIntSchema,
    maxAgeMs: positiveIntSchema,
    maxTotalSizeUnits: positiveIntSchema.optional(),
  })
  .strict()

export type RetentionPolicy = z.infer<typeof retentionPolicySchema>

/**
 * The retention decision — a partition of the input segment ids into `retain`
 * and `prune`. It is a *decision, not a deletion*: the node's log layer performs
 * the pruning; this contract executes nothing and reads no filesystem.
 */
export interface RetentionPlan {
  readonly schemaVersion: typeof SERVICE_LIFECYCLE_API_VERSION
  readonly retain: readonly string[]
  readonly prune: readonly string[]
}

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * Decide which node-owned log segments to retain and which to prune, given a
 * policy and the current instant. Pure, deterministic, and order-independent:
 * segments are ordered newest-first by `(createdAt, seq, segmentId)`, so a
 * shuffled input yields a byte-identical plan. Fail-closed `invalid-policy`/
 * `invalid-segment`, and `too-many-segments` past the node's bound (no silent
 * truncation). `now` is an injected instant — the contract reads no clock.
 */
export function planRetention(
  segments: readonly unknown[],
  policy: unknown,
  now: unknown,
): Readonly<RetentionPlan> {
  const parsedPolicy = retentionPolicySchema.safeParse(policy)
  if (!parsedPolicy.success) throw new RetentionError('invalid-policy')
  if (!isInstant(now)) throw new RetentionError('invalid-policy')
  if (!Array.isArray(segments)) throw new RetentionError('invalid-segment')
  if (segments.length > SERVICE_LIMITS.maxSegments) {
    throw new RetentionError('too-many-segments')
  }

  const refs: LogSegmentRef[] = []
  const seen = new Set<string>()
  for (const candidate of segments) {
    const parsed = logSegmentRefSchema.safeParse(candidate)
    if (!parsed.success) throw new RetentionError('invalid-segment')
    if (seen.has(parsed.data.segmentId)) throw new RetentionError('invalid-segment')
    seen.add(parsed.data.segmentId)
    refs.push(parsed.data)
  }

  // Newest-first, with deterministic tie-breaks so the plan is independent of
  // input order.
  const ordered = [...refs].sort((left, right) => {
    if (left.createdAt !== right.createdAt) {
      return left.createdAt < right.createdAt ? 1 : -1
    }
    if (left.seq !== right.seq) return right.seq - left.seq
    return left.segmentId.localeCompare(right.segmentId)
  })

  const cutoff = Date.parse(now) - parsedPolicy.data.maxAgeMs
  const { maxSegments, maxTotalSizeUnits } = parsedPolicy.data

  const retain: string[] = []
  const prune: string[] = []
  let kept = 0
  let sizeUnits = 0
  for (const ref of ordered) {
    const withinAge = Date.parse(ref.createdAt) >= cutoff
    const withinCount = kept < maxSegments
    const nextSize = sizeUnits + ref.sizeUnits
    const withinSize = maxTotalSizeUnits === undefined || nextSize <= maxTotalSizeUnits
    if (withinAge && withinCount && withinSize) {
      retain.push(ref.segmentId)
      kept += 1
      sizeUnits = nextSize
    } else {
      prune.push(ref.segmentId)
    }
  }

  return freeze({
    schemaVersion: SERVICE_LIFECYCLE_API_VERSION,
    retain: retain.sort((left, right) => left.localeCompare(right)),
    prune: prune.sort((left, right) => left.localeCompare(right)),
  })
}
