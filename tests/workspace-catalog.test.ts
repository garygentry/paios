import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import nodeCore from '../packages/node-core/src/index.js'
import workspaceCatalog, {
  REPOSITORY_UNAVAILABLE,
  UnknownWorkspaceError,
  WorkspaceCatalogConfigError,
  WorkspaceUnavailableError,
  type WorkspaceCatalogConfig,
} from '../packages/workspace-catalog/src/index.js'

const temporaryRoots: string[] = []

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'paios-catalog-test-'))
  temporaryRoots.push(root)
  return root
}

function repository(root: string, name: string): string {
  const path = join(root, name)
  mkdirSync(join(path, '.git'), { recursive: true })
  return path
}

function entry(path: string, id = 'workspace_alpha') {
  return {
    id,
    label: 'Alpha workspace',
    path,
    profile: { id: 'coding' as const, version: 1 as const },
  }
}

async function mount(config: WorkspaceCatalogConfig) {
  const ctx = new Context()
  const nodeFiber = ctx.plugin(nodeCore, { nodeId: 'node_alpha', label: 'Alpha node' })
  await nodeFiber
  const catalogFiber = ctx.plugin(workspaceCatalog, config)
  await catalogFiber
  return { ctx, nodeFiber, catalogFiber, service: ctx.workspaceCatalog }
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0).reverse()) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('@paios/workspace-catalog portable identity and summaries', () => {
  it('keeps stable workspace identity independent of the local repository path', async () => {
    const root = temporaryRoot()
    const first = await mount({ workspaces: [entry(repository(root, 'first'))] })
    const second = await mount({ workspaces: [entry(repository(root, 'second'))] })

    expect(first.service.get('workspace_alpha')).toEqual(
      second.service.get('workspace_alpha'),
    )
    expect(first.service.resolveLocal('workspace_alpha').path).not.toBe(
      second.service.resolveLocal('workspace_alpha').path,
    )

    await first.ctx.fiber.dispose()
    await second.ctx.fiber.dispose()
  })

  it('returns deterministic, immutable, serializable summaries associated with the node', async () => {
    const root = temporaryRoot()
    const betaPath = repository(root, 'beta-local')
    const alphaPath = repository(root, 'alpha-local')
    const { ctx, service } = await mount({
      workspaces: [entry(betaPath, 'workspace_beta'), entry(alphaPath, 'workspace_alpha')],
    })

    const snapshot = service.snapshot
    expect(snapshot).toEqual({
      schemaVersion: 1,
      nodeId: 'node_alpha',
      lifecycle: 'ready',
      workspaces: [
        {
          schemaVersion: 1,
          id: 'workspace_alpha',
          label: 'Alpha workspace',
          nodeId: 'node_alpha',
          profile: { id: 'coding', version: 1 },
        },
        {
          schemaVersion: 1,
          id: 'workspace_beta',
          label: 'Alpha workspace',
          nodeId: 'node_alpha',
          profile: { id: 'coding', version: 1 },
        },
      ],
    })
    expect(service.list()).toEqual(snapshot.workspaces)
    expect(service.get('workspace_alpha')).toBe(snapshot.workspaces[0])
    expect(service.get('workspace_missing')).toBeUndefined()
    expect(() => service.resolveLocal('workspace_missing')).toThrow(UnknownWorkspaceError)
    expect(Object.isFrozen(snapshot)).toBe(true)
    expect(Object.isFrozen(snapshot.workspaces)).toBe(true)
    expect(Object.isFrozen(snapshot.workspaces[0]?.profile)).toBe(true)
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot)
    expect(JSON.stringify(snapshot)).not.toContain(root)
    expect(JSON.stringify(ctx.nodeCore.metadata)).not.toContain(root)

    await ctx.fiber.dispose()
  })
})

describe('@paios/workspace-catalog strict startup validation', () => {
  async function rejects(config: unknown, code: string) {
    const ctx = new Context()
    await ctx.plugin(nodeCore, { nodeId: 'node_alpha', label: 'Alpha node' })
    const fiber = ctx.plugin(workspaceCatalog, config as never)
    await expect(fiber).rejects.toMatchObject({ code })
    expect(ctx.get('workspaceCatalog')).toBeUndefined()
    expect(ctx.nodeCore.metadata.capabilities).toEqual([])
    expect(ctx.nodeCore.health.issues).toEqual([])
    await ctx.fiber.dispose()
  }

  it('rejects missing, non-directory, and non-repository paths', async () => {
    const root = temporaryRoot()
    const plainDirectory = join(root, 'plain')
    const regularFile = join(root, 'file')
    mkdirSync(plainDirectory)
    writeFileSync(regularFile, 'not a repository')

    await rejects({ workspaces: [entry(join(root, 'missing'))] }, 'repository-unavailable')
    await rejects({ workspaces: [entry(plainDirectory)] }, 'repository-unavailable')
    await rejects({ workspaces: [entry(regularFile)] }, 'repository-unavailable')
  })

  it('rejects path aliases, duplicate IDs, and duplicate canonical paths', async () => {
    const root = temporaryRoot()
    const repo = repository(root, 'repository')
    const second = repository(root, 'second')
    const alias = join(root, 'repository-alias')
    symlinkSync(repo, alias, 'dir')

    await rejects({ workspaces: [entry(alias)] }, 'repository-unavailable')
    await rejects({
      workspaces: [entry(repo, 'workspace_same'), entry(second, 'workspace_same')],
    }, 'duplicate-id')
    await rejects({
      workspaces: [entry(repo, 'workspace_one'), entry(repo, 'workspace_two')],
    }, 'duplicate-path')
  })

  it('rejects unsupported profiles, malformed identities, and unknown fields', async () => {
    const root = temporaryRoot()
    const repo = repository(root, 'repository')

    await rejects({
      workspaces: [{ ...entry(repo), profile: { id: 'operations', version: 1 } }],
    }, 'invalid-config')
    await rejects({ workspaces: [{ ...entry(repo), id: '/path-shaped' }] }, 'invalid-config')
    await rejects({ workspaces: [{ ...entry(repo), extra: true }] }, 'invalid-config')
    await rejects({ workspaces: [] }, 'invalid-config')
    await rejects({ workspaces: new Array(1) }, 'invalid-config')
  })

  it('uses typed configuration failures without leaking repository paths', async () => {
    const root = temporaryRoot()
    const unavailable = join(root, 'private-repository-location')
    const ctx = new Context()
    await ctx.plugin(nodeCore, { nodeId: 'node_alpha', label: 'Alpha node' })
    const fiber = ctx.plugin(workspaceCatalog, { workspaces: [entry(unavailable)] })
    const error = await fiber.then(
      () => undefined,
      reason => reason as WorkspaceCatalogConfigError,
    )
    expect(error).toBeInstanceOf(WorkspaceCatalogConfigError)
    expect(error?.message).not.toContain(unavailable)
    await ctx.fiber.dispose()
  })
})

describe('@paios/workspace-catalog health and lifecycle', () => {
  it('advertises descriptively, degrades on path loss, and recovers on refresh', async () => {
    const root = temporaryRoot()
    const repo = repository(root, 'repository')
    const marker = join(repo, '.git')
    const unavailableMarker = join(repo, '.git-unavailable')
    const { ctx, service } = await mount({ workspaces: [entry(repo)] })

    expect(ctx.nodeCore.metadata.capabilities).toEqual([
      { id: 'workspace.catalog', version: 1 },
    ])
    expect(ctx.nodeCore.health).toMatchObject({ state: 'alive', issues: [] })

    renameSync(marker, unavailableMarker)
    expect(service.refresh()).toMatchObject({ lifecycle: 'degraded' })
    expect(ctx.nodeCore.health).toMatchObject({
      state: 'degraded',
      issues: [{ id: 'workspace.catalog', code: REPOSITORY_UNAVAILABLE }],
    })
    expect(JSON.stringify(ctx.nodeCore.health)).not.toContain(repo)
    expect(() => service.resolveLocal('workspace_alpha')).toThrow(WorkspaceUnavailableError)

    renameSync(unavailableMarker, marker)
    expect(service.refresh()).toMatchObject({ lifecycle: 'ready' })
    expect(ctx.nodeCore.health).toMatchObject({ state: 'alive', issues: [] })
    await ctx.fiber.dispose()
  })

  it('stops, removes contributions, unregisters, and tears down quiescently', async () => {
    const root = temporaryRoot()
    const repo = repository(root, 'repository')
    const { ctx, catalogFiber, service } = await mount({ workspaces: [entry(repo)] })

    await catalogFiber.dispose()
    expect(service.snapshot).toMatchObject({ lifecycle: 'stopping', workspaces: [] })
    expect(ctx.get('workspaceCatalog')).toBeUndefined()
    expect(ctx.nodeCore.metadata.capabilities).toEqual([])
    expect(ctx.nodeCore.health.issues).toEqual([])
    expect(catalogFiber.getEffects()).toEqual([])
    await ctx.fiber.dispose()
  })
})
