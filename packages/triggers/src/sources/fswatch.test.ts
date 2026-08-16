import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fsWatchSource } from './fswatch.js'
import type { FireRequest, TriggerRuntime } from '../types.js'

function fakeRuntime(): TriggerRuntime & { fired: FireRequest[] } {
  const fired: FireRequest[] = []
  return {
    fired,
    fire: (req) => {
      fired.push(req)
      return 1
    },
    log: () => {},
    signal: new AbortController().signal,
  }
}

const waitFor = async (pred: () => boolean, timeoutMs = 2000): Promise<void> => {
  const start = Date.now()
  while (!pred()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition')
    await new Promise((r) => setTimeout(r, 20))
  }
}

describe('fsWatchSource', () => {
  let dir: string
  let dispose: (() => void) | void

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'paios-fswatch-'))
  })
  afterEach(async () => {
    dispose?.()
    await rm(dir, { recursive: true, force: true })
  })

  it('fires (debounced) when a watched directory changes', async () => {
    const rt = fakeRuntime()
    dispose = fsWatchSource({ path: dir, debounceMs: 50 }).start(rt)

    await writeFile(join(dir, 'a.txt'), 'hello')
    await waitFor(() => rt.fired.length >= 1)

    expect(rt.fired.length).toBeGreaterThanOrEqual(1)
    expect(rt.fired[0]?.text).toMatch(/filesystem change/i)
    expect(rt.fired[0]?.note).toBeTruthy()
  })

  it('coalesces a burst of changes into a single fire within the debounce window', async () => {
    const rt = fakeRuntime()
    dispose = fsWatchSource({ path: dir, debounceMs: 120 }).start(rt)

    await writeFile(join(dir, 'b.txt'), '1')
    await writeFile(join(dir, 'b.txt'), '2')
    await writeFile(join(dir, 'b.txt'), '3')
    await waitFor(() => rt.fired.length >= 1)
    // Give any stragglers a chance, then assert the burst collapsed.
    await new Promise((r) => setTimeout(r, 200))
    expect(rt.fired).toHaveLength(1)
  })
})
