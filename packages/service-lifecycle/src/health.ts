import { z } from 'zod'
import type { NodeHealthSnapshot, NodeHealthState } from '@paios/node-core'
import { SERVICE_LIFECYCLE_API_VERSION, isInstant, isToken } from './identity.js'
import type { ServicePhase } from './registry.js'

// The bounded liveness/degradation state the node kernel reports. This IS the
// M1.2 `NodeHealthState` vocabulary — service health extends it, it does not fork
// it (proven by the type-only compat assertion below).
export type ServiceHealthState = 'alive' | 'degraded' | 'stopping'

export class ServiceHealthError extends Error {
  override readonly name = 'ServiceHealthError'

  constructor(readonly code: 'invalid-source') {
    super(code)
  }
}

/** A bounded, redaction-safe health issue: an id and a coarse code, nothing else. */
export interface ServiceHealthIssue {
  readonly id: string
  readonly code: string
}

/**
 * The service health check — a redaction-safe projection extending M1.2 bounded
 * health with the operational `phase`. It is a *read model*, not a wire endpoint
 * (the M5.4 node-owned-snapshot precedent): consumed locally by the service
 * manager and, if surfaced remotely, only over the existing authenticated
 * transport (rule 6). It carries only opaque ids, enums, coarse codes, and
 * timestamps — never a message, path, address, credential, or log body.
 */
export interface ServiceHealth {
  readonly schemaVersion: typeof SERVICE_LIFECYCLE_API_VERSION
  readonly serviceId: string
  readonly phase: ServicePhase
  readonly node: ServiceHealthState
  readonly issues: readonly Readonly<ServiceHealthIssue>[]
  readonly observedAt: string
  // Derived, fail-toward-not-ready: the service accepts admitted work only in the
  // `ready` phase with a kernel that is not stopping.
  readonly ready: boolean
}

/**
 * The node-owned snapshot the health check projects: the kernel's M1.2
 * `NodeHealthSnapshot` (from node-core bounded health) plus the current
 * lifecycle `phase` from the folded registry.
 */
export interface ServiceHealthSource {
  readonly node: NodeHealthSnapshot
  readonly phase: ServicePhase
}

const tokenSchema = z.string().refine(isToken)
const instantSchema = z.string().refine(isInstant)
const phaseSchema = z.enum(['starting', 'ready', 'draining', 'stopped', 'failed'])

// A structural parse of the consumed subset of the kernel snapshot. It mirrors
// M1.2's shape (node-core is a type-only import — the pure package pulls in no
// cordis runtime), so a malformed or leak-shaped source fails closed.
const nodeSnapshotSchema = z
  .object({
    schemaVersion: z.literal(SERVICE_LIFECYCLE_API_VERSION),
    nodeId: tokenSchema,
    instanceId: tokenSchema,
    state: z.enum(['alive', 'degraded', 'stopping']),
    observedAt: instantSchema,
    issues: z
      .array(z.object({ id: tokenSchema, code: tokenSchema }).strict())
      .max(32),
  })
  .strict()

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) freeze(nested)
    Object.freeze(value)
  }
  return value
}

/**
 * Project a node-owned kernel snapshot + lifecycle phase into a frozen,
 * redaction-safe `ServiceHealth`. Fail-closed `invalid-source` on a malformed or
 * leak-shaped snapshot; the kernel `state` and `issues` are carried through
 * verbatim (id+code only) so the check extends — never re-derives — M1.2 bounded
 * health (rule 8).
 */
export function projectServiceHealth(source: unknown): Readonly<ServiceHealth> {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) {
    throw new ServiceHealthError('invalid-source')
  }
  const candidate = source as Record<string, unknown>
  const phase = phaseSchema.safeParse(candidate.phase)
  const node = nodeSnapshotSchema.safeParse(candidate.node)
  if (!phase.success || !node.success) throw new ServiceHealthError('invalid-source')

  const issues = [...node.data.issues]
    .map(issue => freeze({ id: issue.id, code: issue.code }))
    .sort((left, right) => left.id.localeCompare(right.id))

  return freeze({
    schemaVersion: SERVICE_LIFECYCLE_API_VERSION,
    serviceId: node.data.nodeId,
    phase: phase.data,
    node: node.data.state,
    issues,
    observedAt: node.data.observedAt,
    ready: phase.data === 'ready' && node.data.state !== 'stopping',
  })
}

// Type-only compat: `ServiceHealth` extends M1.2 bounded health rather than
// forking it — the kernel `state` and `issue` shapes ARE node-core's. This block
// is erased at build (`dist/index.js` imports only zod); a drift in either
// vocabulary breaks the build here, the way M6.5 pins the M6.4 request shape.
type Equals<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const _nodeStateCompat: Equals<ServiceHealthState, NodeHealthState> = true
const _issueCompat: NodeHealthSnapshot['issues'][number] extends ServiceHealthIssue
  ? true
  : never = true
void _nodeStateCompat
void _issueCompat
