// Pure, path-independent worktree identity.
//
// A worktree's identity is a deterministic function of `(workspaceId, taskId)`
// alone. It encodes no filesystem path, so the same task always maps to the same
// worktree across restarts (idempotent create, deterministic recovery) and two
// distinct tasks always map to distinct worktrees (isolation). The node's
// git-executing layer maps these opaque ids to real paths locally and never
// relays them (rule 4); this package never handles a path.

export const WORKTREE_LIFECYCLE_API_VERSION = 1 as const

export const WORKTREE_LIMITS = Object.freeze({
  maxWorktrees: 256,
  maxRecords: 4096,
})

// The shared opaque-id token and UTC RFC-3339 instant used across the M3/M4
// read models (`ID` / `UTC_RFC3339`), so worktree ids compose with the rest of
// the system.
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

// FNV-1a (64-bit) over a length-prefixed encoding. Length-prefixing each part
// makes the input unambiguous, so distinct `(workspaceId, taskId)` pairs cannot
// collide by concatenation (both ids may contain `.`/`:`/`-`). Deterministic and
// dependency-free — no crypto, no `Math.random`.
const FNV_OFFSET = 0xcbf29ce484222325n
const FNV_PRIME = 0x100000001b3n
const MASK = 0xffffffffffffffffn
const encoder = new TextEncoder()

function pushLengthPrefixed(out: number[], text: string): void {
  const bytes = encoder.encode(text)
  out.push((bytes.length >>> 24) & 0xff, (bytes.length >>> 16) & 0xff, (bytes.length >>> 8) & 0xff, bytes.length & 0xff)
  for (const byte of bytes) out.push(byte)
}

function digest(domain: string, workspaceId: string, taskId: string): string {
  const out: number[] = []
  pushLengthPrefixed(out, domain)
  pushLengthPrefixed(out, workspaceId)
  pushLengthPrefixed(out, taskId)
  let hash = FNV_OFFSET
  for (const byte of out) {
    hash ^= BigInt(byte)
    hash = (hash * FNV_PRIME) & MASK
  }
  return hash.toString(16).padStart(16, '0')
}

function assertBinding(workspaceId: string, taskId: string): void {
  if (!isToken(workspaceId) || !isToken(taskId)) {
    throw new TypeError('worktree binding requires opaque workspace and task tokens')
  }
}

/** Stable, path-independent worktree id for `(workspaceId, taskId)`. */
export function deriveWorktreeId(workspaceId: string, taskId: string): string {
  assertBinding(workspaceId, taskId)
  return `wt-${digest('worktree', workspaceId, taskId)}`
}

/** Opaque isolated-branch id for the worktree (domain-separated from the id). */
export function deriveBranchId(workspaceId: string, taskId: string): string {
  assertBinding(workspaceId, taskId)
  return `wtb-${digest('branch', workspaceId, taskId)}`
}

/** Opaque path id the node maps to a real local path; never a real path itself. */
export function derivePathId(workspaceId: string, taskId: string): string {
  assertBinding(workspaceId, taskId)
  return `wtp-${digest('path', workspaceId, taskId)}`
}
