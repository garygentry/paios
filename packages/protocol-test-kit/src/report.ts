// Conformance report types, version constants, and the redaction guard.

/** Bumped when the kit's runner or seam contract changes. */
export const PROTOCOL_TEST_KIT_VERSION = 1 as const

/** Bumped when the versioned vector set changes in a behavior-visible way. */
export const CONFORMANCE_VECTORS_VERSION = 1 as const

/** The five M2 behaviors the kit certifies. */
export const CONFORMANCE_BEHAVIORS = [
  'schema',
  'transport',
  'replay',
  'idempotency',
  'capability',
] as const
export type ConformanceBehavior = typeof CONFORMANCE_BEHAVIORS[number]

export type ConformanceStatus = 'pass' | 'fail' | 'skipped'

export interface ConformanceResult {
  readonly behavior: ConformanceBehavior
  readonly id: string
  readonly title: string
  readonly status: ConformanceStatus
  /** Redacted, bounded diagnostic. Built only from codes/enums/integers. */
  readonly detail?: string
}

export interface ConformanceSummary {
  readonly total: number
  readonly passed: number
  readonly failed: number
  readonly skipped: number
}

export interface ConformanceReport {
  readonly kitVersion: number
  readonly vectorsVersion: number
  readonly nodeId: string
  readonly results: readonly Readonly<ConformanceResult>[]
  readonly summary: ConformanceSummary
  /** `true` when no result failed (skips are allowed and surfaced). */
  readonly conformant: boolean
}

const DETAIL_MAX_CHARACTERS = 240

// Field names whose values could carry credentials or private payload. A detail
// string is built by the runner from computed facts only, but the guard is a
// defense-in-depth backstop: it refuses to emit anything containing these.
const FORBIDDEN_DETAIL_KEYS = [
  'signature',
  'secret',
  'private',
  'password',
  'token',
  'bearer',
] as const

/**
 * Bound and sanitize a runner-built detail string. Detail is only ever composed
 * from enums, protocol codes, and integers; this guard truncates it and, as a
 * backstop, drops any fragment that names a credential-like field so a leak can
 * never reach the report even if a future check is careless.
 */
export function redactDetail(detail: string): string {
  const collapsed = detail.replace(/\s+/g, ' ').trim()
  const lowered = collapsed.toLowerCase()
  if (FORBIDDEN_DETAIL_KEYS.some(key => lowered.includes(key))) {
    return '[redacted]'
  }
  return collapsed.length > DETAIL_MAX_CHARACTERS
    ? collapsed.slice(0, DETAIL_MAX_CHARACTERS - 1) + '…'
    : collapsed
}

function deepFreeze<T>(value: T): Readonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested)
    Object.freeze(value)
  }
  return value
}

export function buildReport(
  nodeId: string,
  results: readonly ConformanceResult[],
): Readonly<ConformanceReport> {
  const frozenResults = results.map(result => deepFreeze({
    behavior: result.behavior,
    id: result.id,
    title: result.title,
    status: result.status,
    ...(result.detail === undefined ? {} : { detail: redactDetail(result.detail) }),
  }))
  const summary: ConformanceSummary = {
    total: frozenResults.length,
    passed: frozenResults.filter(result => result.status === 'pass').length,
    failed: frozenResults.filter(result => result.status === 'fail').length,
    skipped: frozenResults.filter(result => result.status === 'skipped').length,
  }
  return deepFreeze({
    kitVersion: PROTOCOL_TEST_KIT_VERSION,
    vectorsVersion: CONFORMANCE_VECTORS_VERSION,
    nodeId,
    results: frozenResults,
    summary,
    conformant: summary.failed === 0,
  })
}
