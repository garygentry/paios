import { Context, Service } from '@deepseek-ai/cordis'

export const NODE_CORE_API_VERSION = 1 as const
export const PAIOS_PRODUCT_VERSION = '0.0.0' as const
export const DSH_VERSION = '0.1.1-rc.2' as const

const MAX_NODE_ID_LENGTH = 128
const MAX_LABEL_LENGTH = 80
const MAX_CAPABILITIES = 64
const MAX_HEALTH_CONTRIBUTIONS = 32
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]*[A-Za-z0-9])?$/

export type NodeLifecycleState = 'alive' | 'stopping'
export type NodeHealthState = 'alive' | 'degraded' | 'stopping'

export interface NodeCoreConfig {
  readonly nodeId: string
  readonly label: string
}

export interface NodeCapability {
  readonly id: string
  readonly version: number
}

export interface NodeMetadata {
  readonly schemaVersion: typeof NODE_CORE_API_VERSION
  readonly nodeId: string
  readonly label: string
  readonly instanceId: string
  readonly lifecycle: NodeLifecycleState
  readonly startedAt: string
  readonly product: Readonly<{
    name: 'paios'
    version: typeof PAIOS_PRODUCT_VERSION
  }>
  readonly runtime: Readonly<{
    dshVersion: typeof DSH_VERSION
  }>
  readonly compatibility: Readonly<{
    nodeCoreApiVersion: typeof NODE_CORE_API_VERSION
    nodeProtocolVersion: null
  }>
  readonly capabilities: readonly Readonly<NodeCapability>[]
}

export interface NodeHealthContribution {
  readonly id: string
  readonly state: 'healthy' | 'degraded'
  readonly code?: string
}

export interface NodeHealthIssue {
  readonly id: string
  readonly code: string
}

export interface NodeHealthSnapshot {
  readonly schemaVersion: typeof NODE_CORE_API_VERSION
  readonly nodeId: string
  readonly instanceId: string
  readonly state: NodeHealthState
  readonly observedAt: string
  readonly issues: readonly Readonly<NodeHealthIssue>[]
}

export interface EffectContribution {
  dispose(): void | Promise<void>
}

export interface HealthContribution extends EffectContribution {
  update(value: NodeHealthContribution): void
}

export class NodeCoreConfigError extends TypeError {
  override readonly name = 'NodeCoreConfigError'
}

export class DuplicateCapabilityError extends Error {
  override readonly name = 'DuplicateCapabilityError'
}

export class CapabilityVersionConflictError extends Error {
  override readonly name = 'CapabilityVersionConflictError'
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    nodeCore: NodeCore
  }
}

function freeze<T extends object>(value: T): Readonly<T> {
  return Object.freeze(value)
}

function assertToken(value: unknown, field: string, maxLength: number): asserts value is string {
  if (typeof value !== 'string' || value.length < 1 || value.length > maxLength || !TOKEN.test(value)) {
    throw new NodeCoreConfigError(
      `${field} must be an opaque ${String(maxLength)}-character-or-shorter token`,
    )
  }
}

function validateConfig(config: unknown): NodeCoreConfig {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw new NodeCoreConfigError('node-core configuration must be an object')
  }
  const candidate = config as Record<string, unknown>
  if (!Object.hasOwn(candidate, 'nodeId') || !Object.hasOwn(candidate, 'label')) {
    throw new NodeCoreConfigError('nodeId and label are required')
  }
  if (Object.keys(candidate).some(key => key !== 'nodeId' && key !== 'label')) {
    throw new NodeCoreConfigError('node-core configuration contains an unknown field')
  }
  assertToken(candidate.nodeId, 'nodeId', MAX_NODE_ID_LENGTH)
  if (
    typeof candidate.label !== 'string'
    || candidate.label.length < 1
    || candidate.label.length > MAX_LABEL_LENGTH
    || candidate.label.trim() !== candidate.label
    || /[\u0000-\u001f\u007f]/.test(candidate.label)
  ) {
    throw new NodeCoreConfigError(
      `label must be a trimmed, non-control string no longer than ${String(MAX_LABEL_LENGTH)} characters`,
    )
  }
  return freeze({ nodeId: candidate.nodeId, label: candidate.label })
}

function validateCapability(value: NodeCapability): Readonly<NodeCapability> {
  assertToken(value.id, 'capability id', 80)
  if (!Number.isSafeInteger(value.version) || value.version < 1) {
    throw new TypeError('capability version must be a positive safe integer')
  }
  return freeze({ id: value.id, version: value.version })
}

function validateHealth(value: NodeHealthContribution): Readonly<NodeHealthContribution> {
  assertToken(value.id, 'health contribution id', 80)
  if (value.state !== 'healthy' && value.state !== 'degraded') {
    throw new TypeError('health contribution state must be healthy or degraded')
  }
  if (value.state === 'degraded') {
    assertToken(value.code, 'health issue code', 80)
    return freeze({ id: value.id, state: value.state, code: value.code })
  }
  if (value.code !== undefined) {
    throw new TypeError('a healthy contribution must not include an issue code')
  }
  return freeze({ id: value.id, state: value.state })
}

export class NodeCore extends Service {
  static readonly provide = 'nodeCore'

  readonly nodeId: string
  readonly label: string
  readonly instanceId: string
  readonly startedAt: string

  private lifecycleState = { value: 'alive' as NodeLifecycleState }
  private capabilityEntries = new Map<string, Readonly<NodeCapability>>()
  private healthEntries = new Map<string, Readonly<NodeHealthContribution>>()

  constructor(ctx: Context, config: NodeCoreConfig) {
    const validated = validateConfig(config)
    super(ctx, NodeCore.provide)
    this.nodeId = validated.nodeId
    this.label = validated.label
    this.instanceId = crypto.randomUUID()
    this.startedAt = new Date().toISOString()
  }

  get metadata(): Readonly<NodeMetadata> {
    const capabilities = [...this.capabilityEntries.values()]
      .sort((left, right) => left.id.localeCompare(right.id))
    return freeze({
      schemaVersion: NODE_CORE_API_VERSION,
      nodeId: this.nodeId,
      label: this.label,
      instanceId: this.instanceId,
      lifecycle: this.lifecycleState.value,
      startedAt: this.startedAt,
      product: freeze({ name: 'paios', version: PAIOS_PRODUCT_VERSION }),
      runtime: freeze({ dshVersion: DSH_VERSION }),
      compatibility: freeze({
        nodeCoreApiVersion: NODE_CORE_API_VERSION,
        nodeProtocolVersion: null,
      }),
      capabilities: freeze(capabilities),
    })
  }

  get health(): Readonly<NodeHealthSnapshot> {
    const issues = [...this.healthEntries.values()]
      .filter((item): item is Readonly<NodeHealthContribution> & { code: string } => (
        item.state === 'degraded' && item.code !== undefined
      ))
      .map(item => freeze({ id: item.id, code: item.code }))
      .sort((left, right) => left.id.localeCompare(right.id))
    const state = this.lifecycleState.value === 'stopping'
      ? 'stopping'
      : issues.length > 0 ? 'degraded' : 'alive'
    return freeze({
      schemaVersion: NODE_CORE_API_VERSION,
      nodeId: this.nodeId,
      instanceId: this.instanceId,
      state,
      observedAt: new Date().toISOString(),
      issues: freeze(issues),
    })
  }

  contributeCapability(owner: Context, input: NodeCapability): EffectContribution {
    const capability = validateCapability(input)
    const existing = this.capabilityEntries.get(capability.id)
    if (existing) {
      if (existing.version !== capability.version) {
        throw new CapabilityVersionConflictError(
          `capability ${capability.id} already uses version ${String(existing.version)}`,
        )
      }
      throw new DuplicateCapabilityError(`capability ${capability.id} is already registered`)
    }
    if (this.capabilityEntries.size >= MAX_CAPABILITIES) {
      throw new RangeError(`node-core accepts at most ${String(MAX_CAPABILITIES)} capabilities`)
    }
    const dispose = owner.effect(() => {
      this.capabilityEntries.set(capability.id, capability)
      return () => { this.capabilityEntries.delete(capability.id) }
    }, `node-core capability ${capability.id}`)
    return freeze({ dispose })
  }

  contributeHealth(owner: Context, input: NodeHealthContribution): HealthContribution {
    let value = validateHealth(input)
    if (this.healthEntries.has(value.id)) {
      throw new Error(`health contribution ${value.id} is already registered`)
    }
    if (this.healthEntries.size >= MAX_HEALTH_CONTRIBUTIONS) {
      throw new RangeError(
        `node-core accepts at most ${String(MAX_HEALTH_CONTRIBUTIONS)} health contributions`,
      )
    }
    let active = true
    const dispose = owner.effect(() => {
      this.healthEntries.set(value.id, value)
      return () => {
        active = false
        this.healthEntries.delete(value.id)
      }
    }, `node-core health ${value.id}`)
    return freeze({
      dispose,
      update: (next: NodeHealthContribution) => {
        if (!active) throw new Error(`health contribution ${value.id} is disposed`)
        const validated = validateHealth(next)
        if (validated.id !== value.id) throw new TypeError('health contribution id cannot change')
        value = validated
        this.healthEntries.set(value.id, value)
      },
    })
  }

  stop(): void {
    this.lifecycleState.value = 'stopping'
    this.capabilityEntries.clear()
    this.healthEntries.clear()
  }
}

const nodeCore = (ctx: Context, config: NodeCoreConfig): (() => void) => {
  const validated = validateConfig(config)
  const service = new NodeCore(ctx, validated)
  return () => service.stop()
}

export default nodeCore
