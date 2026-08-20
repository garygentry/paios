import { describe, expect, it } from 'vitest'
import {
  PROTOCOL_LIMITS,
  ProtocolValidationError,
  parseProtocolCapability,
  parseProtocolCommand,
  parseProtocolError,
  parseProtocolEvent,
  parseProtocolNode,
  parseProtocolSession,
  parseProtocolWorkspace,
} from '../packages/protocol/src/index.js'

const time = '2026-08-20T12:00:00.000Z'

function expectInvalid(operation: () => unknown, code = 'invalid-value') {
  try {
    operation()
    throw new Error('expected protocol validation to fail')
  } catch (error) {
    expect(error).toBeInstanceOf(ProtocolValidationError)
    expect(error).toMatchObject({ code })
    return error as ProtocolValidationError
  }
}

function baseEvent(seq = 0) {
  return {
    protocolVersion: 1,
    nodeId: 'node_alpha',
    sessionId: 'session_alpha',
    seq,
    occurredAt: time,
  }
}

describe('@paios/protocol descriptive discovery values', () => {
  it('parses bounded deterministic node, workspace, session, and capability projections', () => {
    const capability = parseProtocolCapability({ id: 'future.unknown', version: 7 })
    expect(capability).toEqual({ id: 'future.unknown', version: 7 })

    const node = parseProtocolNode({
      protocolVersion: 1,
      nodeId: 'node_alpha',
      label: 'Alpha node',
      lifecycle: 'alive',
      health: 'degraded',
      observedAt: time,
      supportedProtocolVersions: [1],
      capabilities: [
        { id: 'session.lifecycle', version: 1 },
        { id: 'workspace.catalog', version: 1 },
      ],
      healthIssues: [{ id: 'workspace.catalog', code: 'repository-unavailable' }],
    })
    const workspace = parseProtocolWorkspace({
      protocolVersion: 1,
      workspaceId: 'workspace_alpha',
      nodeId: 'node_alpha',
      label: 'Alpha workspace',
      profile: { id: 'coding', version: 1 },
    })
    const session = parseProtocolSession({
      protocolVersion: 1,
      sessionId: 'session_alpha',
      nodeId: 'node_alpha',
      workspaceId: 'workspace_alpha',
      kind: 'coding',
      createdAt: time,
      lastActivityAt: time,
      lifecycle: 'open',
      activation: 'live',
      activity: 'idle',
      lastEventSeq: 12,
    })

    for (const value of [capability, node, workspace, session]) {
      expect(JSON.parse(JSON.stringify(value))).toEqual(value)
      expect(Object.isFrozen(value)).toBe(true)
    }
    expect(Object.isFrozen(node.capabilities)).toBe(true)
    expect(Object.isFrozen(workspace.profile)).toBe(true)
    expect(node.capabilities[0]).toEqual({ id: 'session.lifecycle', version: 1 })
  })

  it('keeps capabilities descriptive and private node/workspace/session values outside schemas', () => {
    expectInvalid(() => parseProtocolCapability({
      id: 'workspace.catalog', version: 1, allowed: true,
    }))
    expectInvalid(() => parseProtocolNode({
      protocolVersion: 1,
      nodeId: 'node_alpha', label: 'Alpha', lifecycle: 'alive', health: 'alive',
      observedAt: time, supportedProtocolVersions: [1], capabilities: [], healthIssues: [],
      instanceId: 'runtime_instance', hostname: 'private-host', dshVersion: '0.1.0-rc.6',
    }))
    expectInvalid(() => parseProtocolWorkspace({
      protocolVersion: 1, workspaceId: 'workspace_alpha', nodeId: 'node_alpha',
      label: 'Alpha', profile: { id: 'coding', version: 1 },
      path: 'PRIVATE_PATH_SENTINEL',
    }))
    expectInvalid(() => parseProtocolSession({
      protocolVersion: 1, sessionId: 'session_alpha', nodeId: 'node_alpha',
      workspaceId: 'workspace_alpha', kind: 'coding', createdAt: time,
      lastActivityAt: time, lifecycle: 'open', activation: 'cold', lastEventSeq: 0,
      agentPreset: 'PRIVATE_PRESET', provider: 'PRIVATE_PROVIDER', revision: 'PRIVATE_REVISION',
    }))
  })

  it('rejects inconsistent states, unsorted collections, and non-canonical bounds', () => {
    expectInvalid(() => parseProtocolNode({
      protocolVersion: 1,
      nodeId: 'node_alpha', label: 'Alpha', lifecycle: 'alive', health: 'alive',
      observedAt: time, supportedProtocolVersions: [1],
      capabilities: [{ id: 'zeta', version: 1 }, { id: 'alpha', version: 1 }],
      healthIssues: [],
    }))
    expectInvalid(() => parseProtocolSession({
      protocolVersion: 1, sessionId: 'session_alpha', nodeId: 'node_alpha',
      kind: 'coding', createdAt: time, lastActivityAt: time,
      lifecycle: 'open', activation: 'cold', activity: 'idle', lastEventSeq: null,
    }))
    expectInvalid(() => parseProtocolWorkspace({
      protocolVersion: 1, workspaceId: 'workspace_alpha', nodeId: 'node_alpha',
      label: ` ${'x'.repeat(PROTOCOL_LIMITS.labelCharacters)}`,
      profile: { id: 'coding', version: 1 },
    }))
  })
})

describe('@paios/protocol commands', () => {
  it('admits only four bounded projected command variants with stable request identity', () => {
    const commands = [
      {
        protocolVersion: 1, requestId: 'request_prompt', nodeId: 'node_alpha',
        sessionId: 'session_alpha', expectedEventSeq: 12,
        type: 'session.prompt', payload: { text: 'Review the bounded change.' },
      },
      {
        protocolVersion: 1, requestId: 'request_steer', nodeId: 'node_alpha',
        sessionId: 'session_alpha', type: 'session.steer', payload: { text: 'Stop after tests.' },
      },
      {
        protocolVersion: 1, requestId: 'request_interrupt', nodeId: 'node_alpha',
        sessionId: 'session_alpha', type: 'session.interrupt', payload: {},
      },
      {
        protocolVersion: 1, requestId: 'request_approval', nodeId: 'node_alpha',
        sessionId: 'session_alpha', type: 'approval.respond',
        payload: { approvalId: 'approval_alpha', decision: 'deny' },
      },
    ]
    expect(commands.map(value => parseProtocolCommand(value).type)).toEqual([
      'session.prompt', 'session.steer', 'session.interrupt', 'approval.respond',
    ])
  })

  it('rejects unknown commands, oversized UTF-8 text, and authority/runtime payloads', () => {
    expectInvalid(() => parseProtocolCommand({
      protocolVersion: 1, requestId: 'request_unknown', nodeId: 'node_alpha',
      sessionId: 'session_alpha', type: 'session.execute', payload: {},
    }))
    expectInvalid(() => parseProtocolCommand({
      protocolVersion: 1, requestId: 'request_large', nodeId: 'node_alpha',
      sessionId: 'session_alpha', type: 'session.prompt',
      payload: { text: '🙂'.repeat(PROTOCOL_LIMITS.commandTextUtf8Bytes / 4 + 1) },
    }))
    const error = expectInvalid(() => parseProtocolCommand({
      protocolVersion: 1, requestId: 'request_private', nodeId: 'node_alpha',
      sessionId: 'session_alpha', type: 'approval.respond',
      payload: {
        approvalId: 'approval_alpha', decision: 'approve',
        grant: 'PRIVATE_GRANT_SENTINEL', toolArguments: { secret: 'PRIVATE_VALUE_SENTINEL' },
      },
    }))
    expect(JSON.stringify(error)).not.toContain('PRIVATE')
  })
})

describe('@paios/protocol authoritative event projections', () => {
  it('preserves node-assigned sequence and accepts only reviewed bounded event facts', () => {
    const events = [
      { ...baseEvent(7), type: 'session.state', data: {
        lifecycle: 'open', activation: 'live', activity: 'running',
      } },
      { ...baseEvent(8), type: 'message.user', data: {
        text: 'bounded user text', truncated: false,
      } },
      { ...baseEvent(9), type: 'message.assistant', data: {
        text: 'bounded assistant text', truncated: true,
      } },
      { ...baseEvent(10), type: 'command.outcome', data: {
        requestId: 'request_alpha', outcome: 'conflict',
        error: { code: 'stale-session', retryable: true, requestId: 'request_alpha' },
      } },
      { ...baseEvent(11), type: 'approval.requested', data: {
        approvalId: 'approval_alpha', operation: 'repository.publish',
        expiresAt: time,
      } },
      { ...baseEvent(12), type: 'approval.outcome', data: {
        approvalId: 'approval_alpha', outcome: 'denied',
      } },
      { ...baseEvent(13), type: 'protocol.error', data: {
        code: 'internal', retryable: false, sessionId: 'session_alpha',
      } },
    ].map(parseProtocolEvent)

    expect(events.map(event => event.seq)).toEqual([7, 8, 9, 10, 11, 12, 13])
    expect(events.map(event => event.type)).toEqual([
      'session.state', 'message.user', 'message.assistant', 'command.outcome',
      'approval.requested', 'approval.outcome', 'protocol.error',
    ])
    expect(events.every(Object.isFrozen)).toBe(true)
  })

  it('rejects unknown/raw dsh events and sensitive tool, path, model, or reasoning data', () => {
    expectInvalid(() => parseProtocolEvent({
      ...baseEvent(), type: 'turn/start', data: { turn: 1 },
    }))
    const error = expectInvalid(() => parseProtocolEvent({
      ...baseEvent(), type: 'message.assistant',
      data: {
        text: 'safe projection', truncated: false,
        reasoning: 'PRIVATE_REASONING_SENTINEL',
        toolResult: 'PRIVATE_TOOL_SENTINEL',
        workspacePath: 'PRIVATE_PATH_SENTINEL',
        model: 'PRIVATE_MODEL_SENTINEL',
      },
    }))
    expect(JSON.stringify(error)).not.toContain('PRIVATE')
  })
})

describe('@paios/protocol errors and compatibility', () => {
  it('keeps wire errors bounded and rejects arbitrary messages, causes, and details', () => {
    expect(parseProtocolError({
      protocolVersion: 1,
      code: 'workspace-unavailable',
      retryable: true,
      requestId: 'request_alpha',
      sessionId: 'session_alpha',
    })).toEqual({
      protocolVersion: 1,
      code: 'workspace-unavailable',
      retryable: true,
      requestId: 'request_alpha',
      sessionId: 'session_alpha',
    })
    const error = expectInvalid(() => parseProtocolError({
      protocolVersion: 1, code: 'internal', retryable: false,
      message: 'PRIVATE_ERROR_SENTINEL', cause: { stack: 'PRIVATE_STACK_SENTINEL' },
    }))
    expect(error.message).toBe('invalid-value')
    expect(JSON.stringify(error)).not.toContain('PRIVATE')
    expectInvalid(() => parseProtocolError({
      protocolVersion: 1, code: 'PRIVATE_RUNTIME_ERROR', retryable: false,
    }))
  })

  it('fails unknown versions and discriminants closed without echoing rejected values', () => {
    const version = expectInvalid(() => parseProtocolCommand({
      protocolVersion: 99,
      requestId: 'request_future', nodeId: 'node_alpha', sessionId: 'session_alpha',
      type: 'session.prompt', payload: { text: 'future value' },
    }), 'unsupported-version')
    expect(version.issues.length).toBeGreaterThan(0)
    expect(version.issues.length).toBeLessThanOrEqual(PROTOCOL_LIMITS.validationIssues)

    const discriminant = expectInvalid(() => parseProtocolEvent({
      ...baseEvent(), type: 'future.private-event', data: { secret: 'PRIVATE_SENTINEL' },
    }))
    expect(discriminant.code).toBe('invalid-value')
    expect(JSON.stringify(discriminant)).not.toContain('PRIVATE')
  })
})
