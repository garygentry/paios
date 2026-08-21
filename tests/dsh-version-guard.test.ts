import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DSH_VERSION } from '../packages/node-core/src/index.js'

/**
 * M7.5 upgrade-drill guard.
 *
 * The dsh pin is deliberate (AGENTS.md rule 2: "Pins are deliberate ... Upgrades
 * are roadmap tasks with compatibility and vertical integration evidence"). This
 * guard makes an *accidental* future drift fail loudly at the exact three places
 * the pin is stated: the root product dependency, every `@paios/*` package that
 * consumes a dsh seam, and the `@paios/node-core` `DSH_VERSION` constant that the
 * node reports as its runtime version.
 *
 * A DELIBERATE future upgrade (the next M7.x/M8 drill) updates `PINNED_DSH_VERSION`
 * here together with the pins, re-runs `tests/dsh-seams.contract.test.ts` (the M1.1
 * upgrade contract set) and the full vertical suite, and records the evidence — the
 * repeatable procedure in reference/findings/M7.5-upgrade-drill.md.
 */
const PINNED_DSH_VERSION = '0.1.1-rc.2'

function readJson(relativeToRepoRoot: string): Record<string, unknown> {
  const url = new URL(`../${relativeToRepoRoot}`, import.meta.url)
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8')) as Record<string, unknown>
}

function dshSpecifiers(pkg: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const field of ['dependencies', 'devDependencies'] as const) {
    const block = pkg[field] as Record<string, string> | undefined
    if (!block) continue
    for (const [name, spec] of Object.entries(block)) {
      // dsh packages only — cordis and non-dsh deps carry their own deliberate pins.
      if (name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')) {
        out[name] = spec
      }
    }
  }
  return out
}

// Every workspace package.json that pins a dsh seam directly. Kept explicit (not
// globbed) so adding a dsh-consuming package is a deliberate edit that lands here.
const DSH_CONSUMING_MANIFESTS = [
  'package.json',
  'packages/node-core/package.json',
  'packages/dynamic-coding-preset/package.json',
  'packages/resident-lifecycle/package.json',
  'packages/session-stream/package.json',
  'packages/session-lifecycle/package.json',
  'packages/session-commands/package.json',
]

describe('dsh version pin guard (M7.5 upgrade drill)', () => {
  it('reports the pinned dsh version as the node runtime version', () => {
    expect(DSH_VERSION).toBe(PINNED_DSH_VERSION)
  })

  it('installs exactly the pinned dsh version', () => {
    const installed = readJson('node_modules/@deepseek-ai/dsh/package.json')
    expect(installed.version).toBe(PINNED_DSH_VERSION)
  })

  it('keeps the installed dsh bytes and the reported DSH_VERSION in agreement', () => {
    const installed = readJson('node_modules/@deepseek-ai/dsh/package.json')
    expect(installed.version).toBe(DSH_VERSION)
  })

  it('pins every dsh seam across every consuming manifest to the exact version', () => {
    const drift: Array<{ manifest: string; name: string; spec: string }> = []
    for (const manifest of DSH_CONSUMING_MANIFESTS) {
      const specifiers = dshSpecifiers(readJson(manifest))
      for (const [name, spec] of Object.entries(specifiers)) {
        if (spec !== PINNED_DSH_VERSION) drift.push({ manifest, name, spec })
      }
    }
    // A single exact pin everywhere: no ranges, no partial bump, no leftover rc.6.
    expect(drift).toEqual([])
  })

  it('covers node-core, which must declare the dsh product dependency', () => {
    // Guards against the guard silently passing because a manifest stopped
    // declaring dsh (which would hide a real drift).
    const nodeCore = dshSpecifiers(readJson('packages/node-core/package.json'))
    expect(nodeCore['@deepseek-ai/dsh']).toBe(PINNED_DSH_VERSION)
  })
})
