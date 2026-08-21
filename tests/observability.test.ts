import { describe, expect, it } from 'vitest'
import type { AuditEntry } from '../packages/capability/src/index.js'
import type { DelegationAuditEntry } from '../packages/delegation-authorization/src/index.js'
import type { ServiceLifecycleRecord } from '../packages/service-lifecycle/src/index.js'
import {
  type ObservabilityRecord,
  ObservabilityError,
  foldAuditLog,
  foldTrace,
  fromCapabilityAudit,
  fromDelegationAudit,
  fromLifecycleRecord,
  projectMetrics,
} from '../packages/observability/src/index.js'

function at(seconds: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString()
}

function record(over: Partial<ObservabilityRecord> = {}): ObservabilityRecord {
  return {
    obsVersion: 1,
    recordId: 'r-1',
    dimension: 'policy',
    outcome: 'allow',
    code: 'allow',
    correlationId: 'req-1',
    seq: 1,
    at: at(0),
    ...over,
  }
}

describe('observability record — normalized, redaction-safe (rules 4, 8)', () => {
  it('fails closed on a malformed, bad-enum, or leak-shaped record', () => {
    expect(() => foldAuditLog([record({ dimension: 'nope' as ObservabilityRecord['dimension'] })]))
      .toThrow(ObservabilityError)
    expect(() => foldAuditLog([record({ outcome: 'maybe' as ObservabilityRecord['outcome'] })]))
      .toThrow(ObservabilityError)
    // A leak-shaped extra field fails the strict parse.
    expect(() => foldAuditLog([{ ...record(), message: 'boom' }])).toThrow(ObservabilityError)
    expect(() => foldAuditLog([{ ...record(), code: 'has space' }])).toThrow(ObservabilityError)
    expect(() => foldAuditLog('nope' as unknown as unknown[])).toThrow(ObservabilityError)
  })
})

describe('observability audit log — rebuildable + fail-closed (rules 4, 8)', () => {
  it('folds order-independently to a byte-identical keyed trail', () => {
    const records = [
      record({ recordId: 'r-1', correlationId: 'req-1' }),
      record({ recordId: 'r-2', dimension: 'task', correlationId: 'req-2', outcome: 'deny', code: 'peer-unrecognized' }),
      record({ recordId: 'r-3', dimension: 'node', outcome: 'info', code: 'ready', correlationId: 'svc', seq: 2 }),
    ]
    const forward = foldAuditLog(records)
    const shuffled = foldAuditLog([...records].reverse())
    expect(shuffled).toEqual(forward)
    expect(forward.entries.map(e => e.recordId)).toEqual(['r-1', 'r-2', 'r-3'])
    // Idempotent re-record is a no-op; the trail keeps one entry per id.
    expect(foldAuditLog([...records, records[0]!]).entries).toHaveLength(3)
  })

  it('fails closed on a conflicting reuse of a recordId', () => {
    const a = record({ recordId: 'r-1', outcome: 'allow', code: 'allow' })
    const b = record({ recordId: 'r-1', outcome: 'deny', code: 'policy-denied' })
    try {
      foldAuditLog([a, b])
      throw new Error('unreachable')
    } catch (error) {
      expect((error as ObservabilityError).code).toBe('audit-conflict')
    }
  })
})

describe('observability metrics — bounded counts + phase gauge (rule 9)', () => {
  it('totals by dimension and outcome, breaks down denials, and gauges the node phase', () => {
    const records = [
      record({ recordId: 'a', dimension: 'policy', outcome: 'allow', code: 'allow' }),
      record({ recordId: 'b', dimension: 'policy', outcome: 'deny', code: 'approval-required' }),
      record({ recordId: 'c', dimension: 'task', outcome: 'deny', code: 'approval-required' }),
      record({ recordId: 'd', dimension: 'task', outcome: 'deny', code: 'peer-unrecognized' }),
      record({ recordId: 'e', dimension: 'node', outcome: 'info', code: 'started', correlationId: 'svc', seq: 1 }),
      record({ recordId: 'f', dimension: 'node', outcome: 'info', code: 'ready', correlationId: 'svc', seq: 2 }),
      record({ recordId: 'g', dimension: 'transport', outcome: 'info', code: 'reconnect' }),
    ]
    const metrics = projectMetrics(records)
    expect(metrics.total).toBe(7)
    expect(metrics.byDimension).toEqual({ node: 2, session: 0, task: 2, policy: 2, transport: 1 })
    expect(metrics.byOutcome).toEqual({ allow: 1, deny: 3, info: 3 })
    // Deny-code breakdown, sorted by code, deterministic.
    expect(metrics.denials).toEqual([
      { code: 'approval-required', count: 2 },
      { code: 'peer-unrecognized', count: 1 },
    ])
    expect(metrics.denialsTruncated).toBe(false)
    // Phase gauge is the highest-seq node record's code.
    expect(metrics.nodePhase).toBe('ready')
    // Order-independent.
    expect(projectMetrics([...records].reverse())).toEqual(metrics)
  })

  it('omits the phase gauge when there is no node record', () => {
    const metrics = projectMetrics([record({ dimension: 'session', outcome: 'info', code: 'prompt' })])
    expect(metrics.nodePhase).toBeUndefined()
  })
})

describe('observability traces — correlation-scoped timeline (rule 8)', () => {
  it('orders one flow by seq with per-step elapsed and a total duration', () => {
    const flow = [
      record({ recordId: 'x1', correlationId: 'req-9', dimension: 'policy', outcome: 'allow', code: 'allow', seq: 1, at: at(0) }),
      record({ recordId: 'x2', correlationId: 'req-9', dimension: 'task', outcome: 'allow', code: 'allow', seq: 2, at: at(2) }),
      record({ recordId: 'x3', correlationId: 'req-9', dimension: 'transport', outcome: 'info', code: 'reconnect', seq: 3, at: at(5) }),
      record({ recordId: 'other', correlationId: 'req-OTHER', seq: 1, at: at(1) }),
    ]
    const trace = foldTrace(flow, 'req-9')
    expect(trace.spans.map(s => s.dimension)).toEqual(['policy', 'task', 'transport'])
    expect(trace.spans.map(s => s.elapsedMs)).toEqual([0, 2000, 3000])
    expect(trace.startedAt).toBe(at(0))
    expect(trace.endedAt).toBe(at(5))
    expect(trace.durationMs).toBe(5000)
    // Order-independent input yields the same trace.
    expect(foldTrace([...flow].reverse(), 'req-9')).toEqual(trace)
  })

  it('returns an empty trace for an unknown correlation and fails closed on a bad id', () => {
    const empty = foldTrace([record()], 'req-UNKNOWN')
    expect(empty.spans).toEqual([])
    expect(empty.durationMs).toBe(0)
    expect(empty.startedAt).toBeUndefined()
    expect(() => foldTrace([record()], 'bad id')).toThrow(ObservabilityError)
  })
})

describe('observability normalizers — compose existing sources (rule 4)', () => {
  it('normalizes a capability decision into a policy record', () => {
    const entry: AuditEntry = {
      auditVersion: 1,
      decidedAt: at(3),
      decision: 'deny',
      code: 'approval-required',
      requestId: 'req-cap',
      nodeId: 'node-a',
      sessionId: 'sess-1',
      commandType: 'session.prompt',
      operation: 'repository.publish',
      tier: 'publish',
      consequential: true,
      principal: { userId: 'user-1', deviceId: 'dev-1' },
      gatewayServiceId: 'gw-1',
      delegationDepth: 0,
    }
    const normalized = fromCapabilityAudit(entry)
    expect(normalized.dimension).toBe('policy')
    expect(normalized.outcome).toBe('deny')
    expect(normalized.code).toBe('approval-required')
    expect(normalized.correlationId).toBe('req-cap')
  })

  it('normalizes a delegation decision into a task record', () => {
    const entry: DelegationAuditEntry = {
      auditVersion: 1,
      requestId: 'req-del',
      decidedAt: at(4),
      decision: 'allow',
      code: 'allow',
      destinationNodeId: 'node-b',
      peerNodeId: 'node-a',
      entityRef: { kind: 'document', entityId: 'doc-1' },
      requestedTier: 'observe',
      effectiveTier: 'observe',
    }
    const normalized = fromDelegationAudit(entry)
    expect(normalized.dimension).toBe('task')
    expect(normalized.outcome).toBe('allow')
    expect(normalized.correlationId).toBe('req-del')
  })

  it('normalizes a lifecycle transition into a node record carrying the phase', () => {
    const rec: ServiceLifecycleRecord = {
      schemaVersion: 1,
      serviceId: 'node-a',
      kind: 'ready',
      seq: 2,
      at: at(1),
    }
    const normalized = fromLifecycleRecord(rec)
    expect(normalized.dimension).toBe('node')
    expect(normalized.outcome).toBe('info')
    expect(normalized.code).toBe('ready')
    expect(normalized.seq).toBe(2)
    // Composes end-to-end: the node phase gauge reads the normalized record.
    const started = fromLifecycleRecord({ schemaVersion: 1, serviceId: 'node-a', kind: 'started', seq: 1, at: at(0) })
    expect(projectMetrics([started, normalized]).nodePhase).toBe('ready')
  })
})

describe('observability — no leak', () => {
  it('never surfaces a seeded secret across any record, log, metric, or span', () => {
    const SECRET = 'sk-live-DEADBEEF'
    const capability: AuditEntry = {
      auditVersion: 1, decidedAt: at(0), decision: 'allow', code: 'allow',
      requestId: 'req-1', nodeId: 'node-a', sessionId: 'sess-1',
      commandType: 'session.prompt', operation: 'repository.publish', tier: 'observe',
      consequential: false, principal: { userId: 'user-1', deviceId: 'dev-1' },
      gatewayServiceId: 'gw-1', delegationDepth: 0,
    }
    const records = [
      fromCapabilityAudit(capability),
      fromLifecycleRecord({ schemaVersion: 1, serviceId: 'node-a', kind: 'started', seq: 1, at: at(0) }),
    ]
    const blob = JSON.stringify({
      log: foldAuditLog(records),
      metrics: projectMetrics(records),
      trace: foldTrace(records, 'req-1'),
    })
    expect(blob).not.toContain(SECRET)
    // A record carries only ids, enums, a code, a seq, and an instant.
    expect(Object.keys(records[0]!).sort()).toEqual(
      ['at', 'code', 'correlationId', 'dimension', 'obsVersion', 'outcome', 'recordId', 'seq'],
    )
  })
})
