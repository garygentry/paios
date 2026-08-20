import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { ProtocolCommand } from '@paios/protocol'
import {
  SESSION_COMMAND_LIMITS,
  commandClosed,
  commandReceipt,
  parseSessionCommandValue,
  utf8JsonBytes,
  type SessionCommandClosed,
  type SessionCommandValue,
} from './values.js'

const APPLICATION_ID = 1_347_175_243
const SCHEMA_VERSION = 1

export interface SessionCommandStoreOptions {
  readonly path: string
  readonly nodeId: string
  readonly maxRecords?: number
  readonly maxRecordUtf8Bytes?: number
  readonly resultRetentionMilliseconds?: number
  readonly now?: () => number
}

export interface SessionCommandStoreStats {
  readonly records: number
  readonly logicalUtf8Bytes: number
  readonly inFlight: number
  readonly completed: number
  readonly expired: number
}

export type SessionCommandLookup =
  | { readonly kind: 'missing' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'expired'; readonly value: SessionCommandClosed }
  | { readonly kind: 'found'; readonly value: SessionCommandValue }

export type SessionCommandClaim =
  | { readonly kind: 'capacity' }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'existing'; readonly value: SessionCommandValue }
  | { readonly kind: 'expired'; readonly value: SessionCommandClosed }
  | { readonly kind: 'claimed'; readonly value: SessionCommandValue }

interface RequestRow {
  readonly command_seq: number
  readonly request_id: string
  readonly node_id: string
  readonly session_id: string
  readonly command_type: ProtocolCommand['type']
  readonly digest: string
  readonly state: 'in-flight' | 'completed' | 'expired'
  readonly started_at: number
  readonly completed_at: number | null
  readonly retain_until: number | null
  readonly value_json: string | null
  readonly byte_size: number
}

function strictPositive(value: number, maximum: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error('invalid store limit')
  }
  return value
}

function createPrivateFile(path: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  try {
    const fd = openSync(path, 'wx', 0o600)
    closeSync(fd)
  } catch (error) {
    if ((error as { code?: unknown }).code !== 'EEXIST') throw error
  }
}

function safeInteger(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error('invalid store row')
  return value as number
}

export class SqliteSessionCommandStore {
  private readonly db: DatabaseSync
  private readonly nodeId: string
  private readonly maxRecords: number
  private readonly maxBytes: number
  private readonly retentionMs: number
  private readonly clock: () => number
  private closed = false

  constructor(options: SessionCommandStoreOptions) {
    if (!options || typeof options !== 'object'
      || typeof options.path !== 'string' || options.path.length === 0
      || typeof options.nodeId !== 'string') throw new Error('invalid store options')
    this.nodeId = options.nodeId
    this.maxRecords = strictPositive(
      options.maxRecords ?? SESSION_COMMAND_LIMITS.records,
      SESSION_COMMAND_LIMITS.records,
    )
    this.maxBytes = strictPositive(
      options.maxRecordUtf8Bytes ?? SESSION_COMMAND_LIMITS.recordUtf8Bytes,
      SESSION_COMMAND_LIMITS.recordUtf8Bytes,
    )
    this.retentionMs = strictPositive(
      options.resultRetentionMilliseconds ?? SESSION_COMMAND_LIMITS.resultRetentionMilliseconds,
      SESSION_COMMAND_LIMITS.resultRetentionMilliseconds,
    )
    this.clock = options.now ?? Date.now
    const path = options.path === ':memory:' ? options.path : resolve(options.path)
    if (path !== ':memory:') createPrivateFile(path)
    this.db = new DatabaseSync(path)
    try {
      this.initialize()
      this.recoverInFlight()
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  lookup(requestId: string, digest: string): SessionCommandLookup {
    return this.transaction<SessionCommandLookup>(() => {
      this.compactExpired(this.now())
      const row = this.row(requestId)
      return row ? this.lookupRow(row, digest) : { kind: 'missing' }
    })
  }

  claim(input: {
    readonly command: ProtocolCommand
    readonly digest: string
    readonly throughEventSeq: number | null
  }): SessionCommandClaim {
    return this.transaction<SessionCommandClaim>(() => {
      const now = this.now()
      this.compactExpired(now)
      const existing = this.row(input.command.requestId)
      if (existing) {
        const lookup = this.lookupRow(existing, input.digest)
        return lookup.kind === 'found'
          ? { kind: 'existing', value: lookup.value }
          : lookup
      }
      this.db.prepare(`
        INSERT INTO requests (
          request_id, node_id, session_id, command_type, digest, state,
          started_at, completed_at, retain_until, value_json, byte_size
        ) VALUES (?, ?, ?, ?, ?, 'in-flight', ?, NULL, NULL, NULL, 0)
      `).run(
        input.command.requestId,
        input.command.nodeId,
        input.command.sessionId,
        input.command.type,
        input.digest,
        now,
      )
      const row = this.row(input.command.requestId)
      if (!row) throw new Error('claim missing')
      const accepted = commandReceipt({
        nodeId: row.node_id,
        sessionId: row.session_id,
        requestId: row.request_id,
        commandSeq: row.command_seq,
        state: 'in-flight',
        outcome: 'accepted',
        throughEventSeq: input.throughEventSeq,
      })
      const byteSize = this.recordBytes(row, accepted, 'in-flight')
      const totals = this.totals()
      if (totals.records > this.maxRecords
        || totals.logicalUtf8Bytes + byteSize > this.maxBytes) {
        throw new CapacityRollback()
      }
      this.db.prepare('UPDATE requests SET value_json = ?, byte_size = ? WHERE request_id = ?')
        .run(JSON.stringify(accepted), byteSize, row.request_id)
      return { kind: 'claimed', value: accepted }
    }, error => error instanceof CapacityRollback ? { kind: 'capacity' } : undefined)
  }

  complete(requestId: string, digest: string, input: unknown): SessionCommandValue {
    const value = parseSessionCommandValue(input)
    if (value.type === 'session.command.receipt' && value.state !== 'completed') {
      throw new Error('final receipt must be completed')
    }
    return this.transaction(() => {
      const now = this.now()
      const row = this.row(requestId)
      if (!row || row.digest !== digest || row.state !== 'in-flight') {
        throw new Error('request is not in flight')
      }
      if (value.nodeId !== row.node_id || value.sessionId !== row.session_id
        || value.requestId !== row.request_id
        || (value.type === 'session.command.receipt' && value.commandSeq !== row.command_seq)) {
        throw new Error('wrong final binding')
      }
      const byteSize = this.recordBytes(row, value, 'completed')
      const totals = this.totals()
      if (totals.logicalUtf8Bytes - row.byte_size + byteSize > this.maxBytes) {
        throw new Error('reserved capacity exceeded')
      }
      this.db.prepare(`
        UPDATE requests
        SET state = 'completed', completed_at = ?, retain_until = ?,
            value_json = ?, byte_size = ?
        WHERE request_id = ?
      `).run(now, now + this.retentionMs, JSON.stringify(value), byteSize, requestId)
      return value
    })
  }

  stats(): SessionCommandStoreStats {
    this.assertOpen()
    const row = this.db.prepare(`
      SELECT COUNT(*) AS records, COALESCE(SUM(byte_size), 0) AS bytes,
        COALESCE(SUM(state = 'in-flight'), 0) AS in_flight,
        COALESCE(SUM(state = 'completed'), 0) AS completed,
        COALESCE(SUM(state = 'expired'), 0) AS expired
      FROM requests
    `).get() as Record<string, unknown>
    return Object.freeze({
      records: safeInteger(row.records),
      logicalUtf8Bytes: safeInteger(row.bytes),
      inFlight: safeInteger(row.in_flight),
      completed: safeInteger(row.completed),
      expired: safeInteger(row.expired),
    })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.db.close()
  }

  private initialize(): void {
    this.db.exec('PRAGMA foreign_keys = ON')
    this.transaction(() => {
      const version = safeInteger((this.db.prepare('PRAGMA user_version').get() as {
        user_version: unknown
      }).user_version)
      const applicationId = safeInteger((this.db.prepare('PRAGMA application_id').get() as {
        application_id: unknown
      }).application_id)
      const count = safeInteger((this.db.prepare(`
        SELECT COUNT(*) AS count FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'
      `).get() as { count: unknown }).count)
      if (version === 0 && (applicationId !== 0 || count > 0)) throw new Error('unversioned store')
      if (version !== 0 && version !== SCHEMA_VERSION) throw new Error('unsupported store version')
      if (version === SCHEMA_VERSION && applicationId !== APPLICATION_ID) {
        throw new Error('wrong store application')
      }
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS command_store (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          node_id TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS requests (
          command_seq INTEGER PRIMARY KEY AUTOINCREMENT,
          request_id TEXT NOT NULL UNIQUE,
          node_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          command_type TEXT NOT NULL,
          digest TEXT NOT NULL,
          state TEXT NOT NULL CHECK (state IN ('in-flight', 'completed', 'expired')),
          started_at INTEGER NOT NULL,
          completed_at INTEGER,
          retain_until INTEGER,
          value_json TEXT,
          byte_size INTEGER NOT NULL
        ) STRICT;
      `)
      this.db.prepare('INSERT OR IGNORE INTO command_store (singleton, node_id) VALUES (1, ?)')
        .run(this.nodeId)
      const stored = this.db.prepare('SELECT node_id FROM command_store WHERE singleton = 1')
        .get() as { node_id?: unknown }
      if (stored.node_id !== this.nodeId) throw new Error('wrong node store')
      if (version === 0) {
        this.db.exec(`PRAGMA application_id = ${APPLICATION_ID}`)
        this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
      }
    })
    this.db.exec('PRAGMA journal_mode = WAL')
  }

  private recoverInFlight(): void {
    this.transaction(() => {
      const now = this.now()
      const rows = this.db.prepare("SELECT * FROM requests WHERE state = 'in-flight' ORDER BY command_seq")
        .all() as unknown as RequestRow[]
      for (const row of rows) {
        const value = commandClosed('interrupted', {
          nodeId: row.node_id,
          sessionId: row.session_id,
          requestId: row.request_id,
          retryable: false,
          retained: true,
        })
        const byteSize = this.recordBytes(row, value, 'completed')
        this.db.prepare(`
          UPDATE requests
          SET state = 'completed', completed_at = ?, retain_until = ?,
              value_json = ?, byte_size = ?
          WHERE request_id = ?
        `).run(now, now + this.retentionMs, JSON.stringify(value), byteSize, row.request_id)
      }
      this.compactExpired(now)
    })
  }

  private compactExpired(now: number): void {
    const rows = this.db.prepare(`
      SELECT * FROM requests
      WHERE state = 'completed' AND retain_until IS NOT NULL AND retain_until <= ?
      ORDER BY command_seq
    `).all(now) as unknown as RequestRow[]
    for (const row of rows) {
      const byteSize = this.recordBytes(row, undefined, 'expired')
      this.db.prepare(`
        UPDATE requests
        SET state = 'expired', value_json = NULL, byte_size = ?
        WHERE request_id = ?
      `).run(byteSize, row.request_id)
    }
  }

  private lookupRow(row: RequestRow, digest: string): Exclude<SessionCommandLookup, { kind: 'missing' }> {
    if (row.digest !== digest) return { kind: 'conflict' }
    if (row.state === 'expired') {
      return { kind: 'expired', value: commandClosed('stale-request', {
        nodeId: row.node_id,
        sessionId: row.session_id,
        requestId: row.request_id,
        retryable: false,
        retained: true,
      }) }
    }
    if (row.value_json === null) throw new Error('missing command value')
    return { kind: 'found', value: parseSessionCommandValue(JSON.parse(row.value_json)) }
  }

  private row(requestId: string): RequestRow | undefined {
    return this.db.prepare('SELECT * FROM requests WHERE request_id = ?').get(requestId) as (
      RequestRow | undefined
    )
  }

  private totals(): { records: number; logicalUtf8Bytes: number } {
    const row = this.db.prepare(`
      SELECT COUNT(*) AS records, COALESCE(SUM(byte_size), 0) AS bytes FROM requests
    `).get() as Record<string, unknown>
    return {
      records: safeInteger(row.records),
      logicalUtf8Bytes: safeInteger(row.bytes),
    }
  }

  private recordBytes(
    row: Pick<RequestRow, 'command_seq' | 'request_id' | 'node_id' | 'session_id'
      | 'command_type' | 'digest' | 'started_at' | 'completed_at' | 'retain_until'>,
    value: SessionCommandValue | undefined,
    state: RequestRow['state'],
  ): number {
    const base = utf8JsonBytes({
      commandSeq: row.command_seq,
      requestId: row.request_id,
      nodeId: row.node_id,
      sessionId: row.session_id,
      commandType: row.command_type,
      digest: row.digest,
      state,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      retainUntil: row.retain_until,
    })
    return base + (state === 'in-flight'
      ? SESSION_COMMAND_LIMITS.valueUtf8Bytes
      : value === undefined ? 0 : utf8JsonBytes(value))
  }

  private now(): number {
    const value = this.clock()
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('invalid clock')
    return value
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('store closed')
  }

  private transaction<T>(
    operation: () => T,
    recover?: (error: unknown) => T | undefined,
  ): T {
    this.assertOpen()
    let began = false
    try {
      this.db.exec('BEGIN IMMEDIATE')
      began = true
      const result = operation()
      this.db.exec('COMMIT')
      began = false
      return result
    } catch (error) {
      if (began) {
        try { this.db.exec('ROLLBACK') } catch { /* preserve original failure */ }
      }
      const replacement = recover?.(error)
      if (replacement !== undefined) return replacement
      throw error
    }
  }
}

class CapacityRollback extends Error {}
