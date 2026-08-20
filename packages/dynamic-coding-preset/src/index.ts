import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import ToolResultPruner from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import '@deepseek-ai/dsh-sandbox-policy'
import '@deepseek-ai/dsh-shell'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import { defineTool, type ToolExecution } from '@deepseek-ai/dsh-tools'
import '@paios/node-core'

export const DYNAMIC_CODING_PRESET_API_VERSION = 1 as const
export const DYNAMIC_CODING_PRESET_CAPABILITY = Object.freeze({
  id: 'coding.preset', version: 1,
})
export const CODING_ASSOCIATION_PREFIX = 'paios.session-lifecycle.v1:' as const

const COMMANDS = Object.freeze({
  test: 'pnpm test',
  typecheck: 'pnpm typecheck',
  build: 'pnpm build',
})
const GIT_INSPECTIONS = Object.freeze({
  status: 'git status --short --branch',
  diff: 'git diff --no-ext-diff --',
  staged_diff: 'git diff --cached --no-ext-diff --',
  log: 'git log -n 20 --oneline --decorate',
})

export interface DynamicCodingPresetConfig {
  readonly maxToolCalls?: number
  readonly shellTimeoutMs?: number
  readonly toolResultThresholdChars?: number
}

export class DynamicCodingPresetError extends Error {
  override readonly name = 'DynamicCodingPresetError'
  constructor(readonly code: 'incompatible-session' | 'budget-exhausted') {
    super(code)
  }
}

interface ResolvedConfig {
  readonly maxToolCalls: number
  readonly shellTimeoutMs: number
  readonly toolResultThresholdChars: number
}

function positive(value: number | undefined, fallback: number): number {
  const result = value ?? fallback
  if (!Number.isSafeInteger(result) || result < 1) {
    throw new DynamicCodingPresetError('incompatible-session')
  }
  return result
}

function resolveConfig(config: DynamicCodingPresetConfig): ResolvedConfig {
  const root = config as Record<string, unknown>
  if (!config || typeof config !== 'object' || Array.isArray(config)
    || Object.keys(root).some(key => ![
      'maxToolCalls', 'shellTimeoutMs', 'toolResultThresholdChars',
    ].includes(key))) {
    throw new DynamicCodingPresetError('incompatible-session')
  }
  return Object.freeze({
    maxToolCalls: positive(config.maxToolCalls, 64),
    shellTimeoutMs: positive(config.shellTimeoutMs, 120_000),
    toolResultThresholdChars: positive(config.toolResultThresholdChars, 8_192),
  })
}

const textOutput = {
  schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: { output: { type: 'string' as const, required: true as const } },
  },
  render: (_args: unknown, value: { output: string }) => [{
    type: 'text' as const, text: value.output,
  }],
}

function renderShellResult(result: Awaited<ReturnType<Context['shell']['run']>>): string {
  const stderr = result.stderr.text ? `\n[stderr]\n${result.stderr.text}` : ''
  const status = result.exitCode === 0 ? '' : `\n[exit code: ${String(result.exitCode)}]`
  return `${result.stdout.text}${stderr}${status}` || '(no output)'
}

function containedPath(root: string, requested: unknown): boolean {
  if (typeof requested !== 'string' || requested.length === 0) return false
  try {
    const rootIdentity = realpathSync(root)
    const target = isAbsolute(requested) ? requested : resolve(root, requested)
    let identity: string
    try {
      identity = realpathSync(target)
    } catch {
      identity = resolve(realpathSync(dirname(target)), target.slice(dirname(target).length + 1))
    }
    const offset = relative(rootIdentity, identity)
    return offset === '' || (!offset.startsWith('..') && !isAbsolute(offset))
  } catch {
    return false
  }
}

export class DynamicCodingPreset extends Service {
  static readonly provide = 'dynamicCodingPreset'
  static readonly inject = [
    'nodeCore', 'tools', 'fs', 'shell', 'sandboxPolicy', 'approval', 'tokenMeter',
  ]
  private readonly config: ResolvedConfig
  private readonly counts = new Map<string, number>()
  private readonly pruners = new Map<string, ToolResultPruner>()

  constructor(ctx: Context, config: DynamicCodingPresetConfig = {}) {
    super(ctx, DynamicCodingPreset.provide)
    this.config = resolveConfig(config)
    ctx.nodeCore.contributeCapability(ctx, DYNAMIC_CODING_PRESET_CAPABILITY)
  }

  async compose(agentCtx: Context): Promise<void> {
    const agent = agentCtx.agent
    if (!agent || !agent.session.header.cwd
      || !agent.session.header.agentPreset?.startsWith(CODING_ASSOCIATION_PREFIX)
      || agent.session.header.agentPreset.length === CODING_ASSOCIATION_PREFIX.length) {
      throw new DynamicCodingPresetError('incompatible-session')
    }
    const shell = this.ctx.shell
    const sandboxPolicy = this.ctx.sandboxPolicy
    const workspaceRoot = agent.session.header.cwd

    agentCtx.tools.guard((execution: Readonly<ToolExecution>) => {
      if (execution.agent !== agent) return undefined
      if (['read', 'write', 'edit'].includes(execution.name)) {
        const args = execution.arguments as { file_path?: unknown }
        if (!containedPath(workspaceRoot, args.file_path)) {
          return 'filesystem target outside workspace'
        }
      }
      const used = this.counts.get(agent.id) ?? 0
      if (used >= this.config.maxToolCalls) return 'coding tool budget exhausted'
      this.counts.set(agent.id, used + 1)
      return undefined
    })
    agentCtx.effect(() => () => {
      this.counts.delete(agent.id)
      this.pruners.delete(agent.id)
    })

    await agentCtx.plugin(ToolFs, {
      readLimit: 400, readMaxLineLength: 2_000, readMaxBytes: 64 * 1024,
    })

    const config = this.config
    agentCtx.tools.register(defineTool({
      name: 'workspace_command',
      description: 'Run one bounded repository check: test, typecheck, or build.',
      parameters: {
        command: {
          type: 'string', required: true,
          enum: Object.keys(COMMANDS) as (keyof typeof COMMANDS)[],
        },
      },
      output: textOutput,
      async execute({ command }, exec) {
        const result = await shell.run(shell.resolve({
          command: COMMANDS[command], workdir: agent.session.header.cwd,
          timeoutMs: config.shellTimeoutMs, signal: exec.signal,
          sandboxPolicy: sandboxPolicy.resolve({ session: agent.session }),
        }))
        return { output: renderShellResult(result) }
      },
    }))

    agentCtx.tools.register(defineTool({
      name: 'git_inspect',
      description: 'Inspect this workspace repository without changing Git state.',
      parameters: {
        operation: {
          type: 'string', required: true,
          enum: Object.keys(GIT_INSPECTIONS) as (keyof typeof GIT_INSPECTIONS)[],
        },
      },
      output: textOutput,
      async execute({ operation }, exec) {
        const result = await shell.run(shell.resolve({
          command: GIT_INSPECTIONS[operation], workdir: agent.session.header.cwd,
          timeoutMs: Math.min(config.shellTimeoutMs, 30_000), signal: exec.signal,
          sandboxPolicy: sandboxPolicy.resolve({ session: agent.session }),
        }))
        return { output: renderShellResult(result) }
      },
    }))

    const compactionCtx = agentCtx.isolate('toolResultPruner')
    await compactionCtx.plugin(ToolResultPruner, {
      thresholdChars: config.toolResultThresholdChars,
      headChars: Math.max(1, Math.floor(config.toolResultThresholdChars / 8)),
      tailChars: Math.max(1, Math.floor(config.toolResultThresholdChars / 8)),
    })
    const pruner = compactionCtx.get('toolResultPruner') as ToolResultPruner | undefined
    if (!pruner) throw new DynamicCodingPresetError('incompatible-session')
    this.pruners.set(agent.id, pruner)
  }

  toolCallsUsed(agent: Agent): number {
    return this.counts.get(agent.id) ?? 0
  }

  pruneToolResult(agent: Agent, content: readonly ContentBlock[]): ContentBlock[] | null {
    const pruner = this.pruners.get(agent.id)
    if (!pruner) throw new DynamicCodingPresetError('incompatible-session')
    return pruner.pruneContent(content)
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context { dynamicCodingPreset: DynamicCodingPreset }
}

export default DynamicCodingPreset
import { realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
