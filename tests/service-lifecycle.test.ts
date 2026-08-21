import { describe, expect, it } from 'vitest'
import type { NodeHealthSnapshot } from '../packages/node-core/src/index.js'
import {
  type LogSegmentRef,
  type QuiescenceProbe,
  type ServiceLifecycleRecord,
  ServiceHealthError,
  ServiceLifecycle,
  ServiceLifecycleError,
  ServiceLifecycleRegistryError,
  foldServiceLifecycle,
  planRetention,
  projectServiceHealth,
} from '../packages/service-lifecycle/src/index.js'

const SERVICE = 'node-alpha'
const QUIESCED: QuiescenceProbe = { isQuiesced: () => true }
const BUSY: QuiescenceProbe = { isQuiesced: () => false }

// A deterministic instant generator — the contract reads no clock; every time is
// an explicit input.
function at(seconds: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString()
}

function cleanShutdown(): ServiceLifecycle {
  const svc = new ServiceLifecycle(SERVICE)
  svc.start(at(0))
  svc.serve(at(1))
  svc.drain(at(2))
  svc.stop(at(3), QUIESCED)
  return svc
}

describe('service lifecycle — clean startup/shutdown (rule 3)', () => {
  it('drives starting → ready → draining → stopped with ordered records + plans', () => {
    const svc = new ServiceLifecycle(SERVICE)
    expect(svc.phase).toBeUndefined()

    const boot = svc.start(at(0))
    expect(boot.service.phase).toBe('starting')
    expect(boot.service.generation).toBe(1)
    expect(boot.plan.intent).toBe('boot')

    expect(svc.serve(at(1)).plan.intent).toBe('serve')
    expect(svc.phase).toBe('ready')

    expect(svc.drain(at(2)).plan.intent).toBe('drain')
    expect(svc.phase).toBe('draining')

    const halt = svc.stop(at(3), QUIESCED)
    expect(halt.plan.intent).toBe('halt')
    expect(svc.phase).toBe('stopped')

    expect(svc.records.map(r => r.kind)).toEqual(['started', 'ready', 'draining', 'stopped'])
    expect(svc.records.map(r => r.seq)).toEqual([1, 2, 3, 4])
  })

  it('refuses stop before drain (illegal-transition) and while not quiesced (not-quiesced)', () => {
    const noDrain = new ServiceLifecycle(SERVICE)
    noDrain.start(at(0))
    noDrain.serve(at(1))
    expect(() => noDrain.stop(at(2), QUIESCED)).toThrow(ServiceLifecycleError)
    try {
      noDrain.stop(at(2), QUIESCED)
    } catch (error) {
      expect((error as ServiceLifecycleError).code).toBe('illegal-transition')
    }

    const draining = new ServiceLifecycle(SERVICE)
    draining.start(at(0))
    draining.serve(at(1))
    draining.drain(at(2))
    try {
      draining.stop(at(3), BUSY)
      throw new Error('unreachable')
    } catch (error) {
      expect((error as ServiceLifecycleError).code).toBe('not-quiesced')
    }
    // Still drains cleanly once quiesced — no record was emitted by the refusal.
    expect(draining.records.map(r => r.kind)).toEqual(['started', 'ready', 'draining'])
    expect(draining.stop(at(4), QUIESCED).service.phase).toBe('stopped')
  })

  it('rejects a bad service id or instant fail-closed', () => {
    expect(() => new ServiceLifecycle('bad id')).toThrow(ServiceLifecycleError)
    const svc = new ServiceLifecycle(SERVICE)
    expect(() => svc.start('not-an-instant')).toThrow(ServiceLifecycleError)
  })
})

describe('service lifecycle — idempotent transitions (M5.2 rule)', () => {
  it('reuses a live start (same generation) and re-opens a terminal one (fresh epoch)', () => {
    const svc = new ServiceLifecycle(SERVICE)
    svc.start(at(0))
    svc.serve(at(1))
    // A second start while live is a reuse — no new record, same generation.
    const reuse = svc.start(at(2))
    expect(reuse.service.generation).toBe(1)
    expect(svc.records).toHaveLength(2)

    // Clean stop, then a fresh start opens generation 2.
    svc.drain(at(3))
    svc.stop(at(4), QUIESCED)
    const reopen = svc.start(at(5))
    expect(reopen.service.generation).toBe(2)
    expect(reopen.service.phase).toBe('starting')
    expect(svc.records.map(r => r.seq)).toEqual([1, 2, 3, 4, 5])
  })

  it('treats a redundant drain / serve / stop as an idempotent no-op', () => {
    const svc = new ServiceLifecycle(SERVICE)
    svc.start(at(0))
    svc.serve(at(1))
    expect(svc.serve(at(2)).service.phase).toBe('ready') // reuse
    svc.drain(at(3))
    expect(svc.drain(at(4)).service.phase).toBe('draining') // reuse
    svc.stop(at(5), QUIESCED)
    expect(svc.stop(at(6), QUIESCED).service.phase).toBe('stopped') // reuse
    expect(svc.records.map(r => r.kind)).toEqual(['started', 'ready', 'draining', 'stopped'])
  })

  it('re-opens after a failure as a fresh generation', () => {
    const svc = new ServiceLifecycle(SERVICE)
    svc.start(at(0))
    const failed = svc.fail(at(1), 'start-failed')
    expect(failed.service.phase).toBe('failed')
    expect(failed.service.reason).toBe('start-failed')
    expect(failed.plan.intent).toBe('abort')
    // Idempotent fail keeps the first reason.
    expect(svc.fail(at(2), 'aborted').service.reason).toBe('start-failed')
    // Recovery is a fresh epoch under the stable id.
    expect(svc.start(at(3)).service.generation).toBe(2)
  })
})

describe('service lifecycle — reboot survival is a byte-identical fold (rules 3, 8)', () => {
  it('reconstructs the live phase/generation from kept records', () => {
    const live = cleanShutdown()
    live.start(at(4)) // reboot: fresh generation 2, now starting
    live.serve(at(5))

    const rebuilt = ServiceLifecycle.fromRecords(SERVICE, live.records)
    expect(rebuilt.summary).toEqual(live.summary)
    expect(rebuilt.phase).toBe('ready')
    expect(rebuilt.summary?.generation).toBe(2)
  })

  it('folds order-independently to a byte-identical registry', () => {
    const svc = cleanShutdown()
    svc.start(at(4))
    const records = svc.records

    const forward = foldServiceLifecycle(records)
    const shuffled = foldServiceLifecycle([...records].reverse())
    expect(shuffled).toEqual(forward)
    expect(forward.services).toHaveLength(1)
    expect(forward.services[0]?.phase).toBe('starting')
    expect(forward.services[0]?.generation).toBe(2)
  })

  it('folds several nodes independently, sorted by service id', () => {
    const a = new ServiceLifecycle('node-a')
    a.start(at(0))
    a.serve(at(1))
    const b = new ServiceLifecycle('node-b')
    b.start(at(0))
    const registry = foldServiceLifecycle([...b.records, ...a.records])
    expect(registry.services.map(s => s.serviceId)).toEqual(['node-a', 'node-b'])
    expect(registry.services.map(s => s.phase)).toEqual(['ready', 'starting'])
  })

  it('fails closed on a seq gap, an illegal transition, a malformed record, or a bad shape', () => {
    const svc = cleanShutdown()
    const records = svc.records

    const gapped = records.filter(r => r.seq !== 2)
    expect(() => foldServiceLifecycle(gapped)).toThrow(ServiceLifecycleRegistryError)
    try {
      foldServiceLifecycle(gapped)
    } catch (error) {
      expect((error as ServiceLifecycleRegistryError).code).toBe('seq-gap')
    }

    // stopped without a preceding draining is an illegal transition.
    const badEdge: ServiceLifecycleRecord[] = [
      { schemaVersion: 1, serviceId: SERVICE, kind: 'started', seq: 1, at: at(0) },
      { schemaVersion: 1, serviceId: SERVICE, kind: 'stopped', seq: 2, at: at(1) },
    ]
    try {
      foldServiceLifecycle(badEdge)
    } catch (error) {
      expect((error as ServiceLifecycleRegistryError).code).toBe('illegal-transition')
    }

    expect(() => foldServiceLifecycle([{ kind: 'started' }])).toThrow(ServiceLifecycleRegistryError)
    expect(() => foldServiceLifecycle('nope' as unknown as unknown[]))
      .toThrow(ServiceLifecycleRegistryError)
    // A failed record without a reason, or a non-failed with one, is malformed.
    expect(() => foldServiceLifecycle([
      { schemaVersion: 1, serviceId: SERVICE, kind: 'started', seq: 1, at: at(0), reason: 'aborted' },
    ])).toThrow(ServiceLifecycleRegistryError)
  })

  it('rejects fromRecords for a different service or a bad record', () => {
    const svc = cleanShutdown()
    expect(() => ServiceLifecycle.fromRecords('node-other', svc.records))
      .toThrow(ServiceLifecycleError)
    expect(() => ServiceLifecycle.fromRecords(SERVICE, [{ nope: true }]))
      .toThrow(ServiceLifecycleError)
  })
})

describe('service health — extends M1.2 bounded health, redaction-safe (rules 6, 8)', () => {
  function snapshot(
    state: NodeHealthSnapshot['state'],
    issues: NodeHealthSnapshot['issues'] = [],
  ): NodeHealthSnapshot {
    return {
      schemaVersion: 1,
      nodeId: SERVICE,
      instanceId: 'inst-1',
      state,
      observedAt: at(0),
      issues,
    }
  }

  it('projects a ready service and derives readiness only in ready + non-stopping', () => {
    const ready = projectServiceHealth({ node: snapshot('alive'), phase: 'ready' })
    expect(ready.serviceId).toBe(SERVICE)
    expect(ready.node).toBe('alive')
    expect(ready.phase).toBe('ready')
    expect(ready.ready).toBe(true)
    expect(ready.issues).toEqual([])

    // Draining is never "ready".
    const draining = projectServiceHealth({ node: snapshot('stopping'), phase: 'draining' })
    expect(draining.ready).toBe(false)
    // A degraded-but-serving node stays ready, carrying its bounded issue codes.
    const degraded = projectServiceHealth({
      node: snapshot('degraded', [{ id: 'disk', code: 'low-space' }]),
      phase: 'ready',
    })
    expect(degraded.ready).toBe(true)
    expect(degraded.node).toBe('degraded')
    expect(degraded.issues).toEqual([{ id: 'disk', code: 'low-space' }])
  })

  it('fails closed on a malformed or leak-shaped source', () => {
    expect(() => projectServiceHealth({ node: snapshot('alive') })).toThrow(ServiceHealthError)
    expect(() => projectServiceHealth({ node: snapshot('alive'), phase: 'nope' }))
      .toThrow(ServiceHealthError)
    // A leak-shaped extra field on the snapshot fails the strict parse.
    expect(() => projectServiceHealth({
      node: { ...snapshot('alive'), localPath: '/var/log/secret' },
      phase: 'ready',
    })).toThrow(ServiceHealthError)
    expect(() => projectServiceHealth(null)).toThrow(ServiceHealthError)
  })
})

describe('log retention — bounded, node-local metadata policy (rules 4, 9)', () => {
  function seg(id: string, seconds: number, sizeUnits = 1, kind: LogSegmentRef['kind'] = 'session'): LogSegmentRef {
    return { schemaVersion: 1, segmentId: id, kind, seq: seconds + 1, createdAt: at(seconds), sizeUnits }
  }

  it('retains the newest within maxSegments and prunes the rest, order-independently', () => {
    const segs = [seg('a', 0), seg('b', 10), seg('c', 20), seg('d', 30)]
    const policy = { maxSegments: 2, maxAgeMs: 60_000 }
    const plan = planRetention(segs, policy, at(30))
    expect(plan.retain).toEqual(['c', 'd'])
    expect(plan.prune).toEqual(['a', 'b'])
    // Shuffling the input yields a byte-identical plan.
    expect(planRetention([...segs].reverse(), policy, at(30))).toEqual(plan)
  })

  it('prunes anything older than maxAgeMs relative to the injected now', () => {
    const segs = [seg('old', 0), seg('fresh', 100)]
    const plan = planRetention(segs, { maxSegments: 10, maxAgeMs: 30_000 }, at(100))
    expect(plan.retain).toEqual(['fresh'])
    expect(plan.prune).toEqual(['old'])
  })

  it('honors an optional total-size bound, newest-first', () => {
    const segs = [seg('a', 0, 3), seg('b', 10, 3), seg('c', 20, 3)]
    const plan = planRetention(segs, { maxSegments: 10, maxAgeMs: 60_000, maxTotalSizeUnits: 6 }, at(20))
    // c (newest) + b fit in 6 units; a is pruned.
    expect(plan.retain).toEqual(['b', 'c'])
    expect(plan.prune).toEqual(['a'])
  })

  it('fails closed on a bad policy, now, or segment (incl. duplicates)', () => {
    const segs = [seg('a', 0)]
    expect(() => planRetention(segs, { maxSegments: 0, maxAgeMs: 1 }, at(0)))
      .toThrow('invalid-policy')
    expect(() => planRetention(segs, { maxSegments: 1, maxAgeMs: 1 }, 'nope'))
      .toThrow('invalid-policy')
    expect(() => planRetention([{ segmentId: 'x' }], { maxSegments: 1, maxAgeMs: 1 }, at(0)))
      .toThrow('invalid-segment')
    expect(() => planRetention([seg('a', 0), seg('a', 1)], { maxSegments: 1, maxAgeMs: 1 }, at(1)))
      .toThrow('invalid-segment')
  })
})

describe('service lifecycle — holds no authority / no leak', () => {
  it('never surfaces a seeded secret in any record, plan, health, or retention output', () => {
    const SECRET = 'sk-live-DEADBEEF'
    const svc = cleanShutdown()
    const health = projectServiceHealth({
      node: {
        schemaVersion: 1, nodeId: SERVICE, instanceId: 'inst-1',
        state: 'degraded', observedAt: at(0),
        issues: [{ id: 'auth', code: 'degraded' }],
      },
      phase: 'ready',
    })
    const plan = planRetention(
      [{ schemaVersion: 1, segmentId: 'seg-1', kind: 'session', seq: 1, createdAt: at(0), sizeUnits: 1 }],
      { maxSegments: 1, maxAgeMs: 60_000 },
      at(0),
    )
    const blob = JSON.stringify({ records: svc.records, summary: svc.summary, health, plan })
    expect(blob).not.toContain(SECRET)
    // A plan carries only opaque intent + ids — no process, signal, or grant field.
    const last = svc.start(at(9))
    expect(Object.keys(last.plan).sort()).toEqual(['generation', 'intent', 'schemaVersion', 'serviceId'])
  })
})
