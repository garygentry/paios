// Pure identity and shared primitives for the service lifecycle.
//
// A service is one long-lived node kernel deployment (one dsh profile composed
// with `@paios/node` plugins). Its `serviceId` is the node's own opaque token —
// the lifecycle wraps the kernel, it does not mint a new authority. This module
// holds only the shared, dependency-free validators (the M5.2 primitives): no
// clock, no timer, no `Math.random`, no filesystem.

export const SERVICE_LIFECYCLE_API_VERSION = 1 as const

export const SERVICE_LIMITS = Object.freeze({
  // A single service accrues one lifecycle record per transition across its whole
  // life (all reboots). A generous bound guards a corrupt/runaway record set
  // without constraining normal operation.
  maxRecords: 4096,
  // A control-plane registry may fold the lifecycle records of several nodes; the
  // fold stays bounded (M3.1 style). One node's own service is a single entry.
  maxServices: 256,
  // Log retention operates over the node's own bounded set of log-segment refs.
  maxSegments: 4096,
})

// The shared opaque-id token and UTC RFC-3339 instant used across the M3/M4 read
// models (`ID` / `UTC_RFC3339`), so service ids and instants compose with the
// rest of the system.
const TOKEN = /^[A-Za-z0-9](?:[A-Za-z0-9._:-]{0,127})$/
const UTC_RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export function isToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value)
}

// A strict UTC instant. Validated by shape and round-trip only (the package
// reads no clock and starts no timer); `Date.parse` here is a pure parse, not a
// wall-clock read, matching the M3/M4 timestamp validators.
export function isInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !UTC_RFC3339.test(value)) return false
  const milliseconds = Date.parse(value)
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value
}
