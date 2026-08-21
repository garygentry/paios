import { nodeIdentitySchema } from '@paios/identity'
import { protocolNodeSchema } from '@paios/protocol'
import { z } from 'zod'

export const NODE_REGISTRY_VERSION = 1 as const

export const NODE_REGISTRY_LIMITS = Object.freeze({
  nodes: 256,
  endpointsPerNode: 8,
  endpointIdCharacters: 80,
  addressCharacters: 255,
  maxPort: 65_535,
})

const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,79})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
// A network authority only: DNS host, or bracketed IPv6, each with an optional
// port. It carries no scheme and no `userinfo` — an embedded credential such as
// `user:secret@host` cannot match, so the address is redaction-safe.
const AUTHORITY =
  /^(?:(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})?)(?:\.(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,62})?))*|\[[0-9A-Fa-f:]{2,45}\])(?::\d{1,5})?$/

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export type RegistryFailureCode =
  | 'invalid-source'
  | 'source-conflict'
  | 'capacity-exceeded'
  | 'invalid-query'

export class RegistryError extends Error {
  override readonly name = 'RegistryError'

  constructor(readonly code: RegistryFailureCode) {
    super(code)
  }
}

const tokenSchema = z.string().regex(TOKEN)
const timestampSchema = z.string().regex(UTC_RFC3339).refine(value => {
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
})
const revisionSchema = z.number().int().safe().nonnegative()

const addressSchema = z.string()
  .min(1)
  .max(NODE_REGISTRY_LIMITS.addressCharacters)
  .regex(AUTHORITY)
  .refine(value => {
    const portMatch = /:(\d{1,5})$/.exec(value)
    if (!portMatch) return true
    // The regex only anchors a trailing `:digits` on an IPv6 form when it is
    // bracketed, so a match here is always a real port field.
    const port = Number(portMatch[1])
    return port >= 1 && port <= NODE_REGISTRY_LIMITS.maxPort
  })

const endpointSchema = z.strictObject({
  endpointId: tokenSchema.refine(
    value => value.length <= NODE_REGISTRY_LIMITS.endpointIdCharacters,
  ),
  transport: z.literal('paios-node-protocol@1'),
  address: addressSchema,
})

const endpointsSchema = z.array(endpointSchema)
  .max(NODE_REGISTRY_LIMITS.endpointsPerNode)
  .refine(values => values.every((value, index) => (
    index === 0 || values[index - 1]!.endpointId.localeCompare(value.endpointId) < 0
  )))

export const nodeSourceSnapshotSchema = z.strictObject({
  registryVersion: z.literal(NODE_REGISTRY_VERSION),
  identity: nodeIdentitySchema,
  descriptor: protocolNodeSchema,
  endpoints: endpointsSchema,
  revision: revisionSchema,
  observedAt: timestampSchema,
}).superRefine((value, context) => {
  if (value.identity.nodeId !== value.descriptor.nodeId) {
    context.addIssue({ code: 'custom', path: ['descriptor', 'nodeId'], message: 'node mismatch' })
  }
  if (Date.parse(value.observedAt) < Date.parse(value.descriptor.observedAt)) {
    context.addIssue({ code: 'custom', path: ['observedAt'], message: 'stale snapshot' })
  }
}).transform(value => deepFreeze(value))

export type NodeSourceSnapshot = z.output<typeof nodeSourceSnapshotSchema>

export interface NodeEndpoint {
  readonly endpointId: string
  readonly transport: 'paios-node-protocol@1'
  readonly address: string
}

export interface NodeCapability {
  readonly id: string
  readonly version: number
}

export interface NodeHealthIssue {
  readonly id: string
  readonly code: string
}

export interface NodeRegistryRecord {
  readonly registryVersion: 1
  readonly nodeId: string
  readonly fingerprint: string
  readonly keyGeneration: number
  readonly enrolledAt: string
  readonly credentialExpiresAt: string
  readonly identityLifecycle: 'active' | 'revoked'
  readonly revocationEpoch: number
  readonly label: string
  readonly lifecycle: 'alive' | 'stopping'
  readonly health: 'alive' | 'degraded' | 'stopping'
  readonly supportedProtocolVersions: readonly number[]
  readonly capabilities: readonly NodeCapability[]
  readonly healthIssues: readonly NodeHealthIssue[]
  readonly endpoints: readonly NodeEndpoint[]
  readonly source: {
    readonly revision: number
    readonly observedAt: string
  }
}

/**
 * Pure, deterministic projection of a node-owned snapshot into a directory
 * record. This is the single source of truth for a record: the registry stores
 * exactly this output, so anything the registry can report is derivable
 * directly from the node's own snapshot without the registry.
 */
export function projectRegistryRecord(input: unknown): NodeRegistryRecord {
  const result = nodeSourceSnapshotSchema.safeParse(input)
  if (!result.success) throw new RegistryError('invalid-source')
  const { identity, descriptor, endpoints, revision, observedAt } = result.data
  return deepFreeze({
    registryVersion: NODE_REGISTRY_VERSION,
    nodeId: identity.nodeId,
    fingerprint: identity.fingerprint,
    keyGeneration: identity.keyGeneration,
    enrolledAt: identity.enrolledAt,
    credentialExpiresAt: identity.credentialExpiresAt,
    identityLifecycle: identity.lifecycle,
    revocationEpoch: identity.revocationEpoch,
    label: descriptor.label,
    lifecycle: descriptor.lifecycle,
    health: descriptor.health,
    supportedProtocolVersions: descriptor.supportedProtocolVersions.map(value => value),
    capabilities: descriptor.capabilities.map(value => ({ id: value.id, version: value.version })),
    healthIssues: descriptor.healthIssues.map(value => ({ id: value.id, code: value.code })),
    endpoints: endpoints.map(value => ({
      endpointId: value.endpointId,
      transport: value.transport,
      address: value.address,
    })),
    source: { revision, observedAt },
  })
}

export type NodeReachability = 'reachable' | 'stale' | 'expired' | 'revoked'

export interface ReachabilityOptions {
  readonly now: string
  readonly maxAgeMs: number
}

/**
 * Classify a record's routability at `now`, fail-closed. Freshness/validity
 * (revoked/expired/stale) is kept separate from node health (degraded/stopping),
 * which callers filter on independently. A future-dated observation is treated
 * as stale rather than trusted.
 */
export function reachabilityOf(
  record: NodeRegistryRecord,
  options: ReachabilityOptions,
): NodeReachability {
  if (!timestampSchema.safeParse(options.now).success) throw new RegistryError('invalid-query')
  if (!Number.isSafeInteger(options.maxAgeMs) || options.maxAgeMs < 0) {
    throw new RegistryError('invalid-query')
  }
  if (record.identityLifecycle === 'revoked') return 'revoked'
  const now = Date.parse(options.now)
  if (Date.parse(record.credentialExpiresAt) <= now) return 'expired'
  const age = now - Date.parse(record.source.observedAt)
  if (age < 0 || age > options.maxAgeMs) return 'stale'
  return 'reachable'
}
