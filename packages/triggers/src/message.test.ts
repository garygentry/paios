import { describe, expect, it } from 'vitest'
import { buildWakeMessage } from './message.js'

describe('buildWakeMessage', () => {
  it('builds a plugin-sourced user message with the finding-01 shape', () => {
    const msg = buildWakeMessage('paios-schedule', 'do the thing')

    expect(msg.role).toBe('user')
    expect(msg.content).toEqual([{ type: 'text', text: 'do the thing' }])
    expect(msg.source).toEqual({ kind: 'plugin', plugin: 'paios-schedule' })
    expect(typeof msg.id).toBe('string')
    expect((msg.id as string).length).toBeGreaterThan(0)
  })

  it('mints a fresh id per message', () => {
    const a = buildWakeMessage('paios-webhook', 'x')
    const b = buildWakeMessage('paios-webhook', 'x')
    expect(a.id).not.toBe(b.id)
  })
})
