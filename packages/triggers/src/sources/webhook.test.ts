import { createServer } from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { webhookSource } from './webhook.js'
import type { FireRequest, TriggerRuntime } from '../types.js'

function fakeRuntime(): TriggerRuntime & { fired: FireRequest[] } {
  const fired: FireRequest[] = []
  return {
    fired,
    fire: (req) => {
      fired.push(req)
      return 2
    },
    log: () => {},
    signal: new AbortController().signal,
  }
}

/** Find an ephemeral free port on loopback. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => resolve(port))
    })
  })
}

describe('webhookSource', () => {
  let dispose: (() => void) | void
  afterEach(() => dispose?.())

  it('rejects a non-loopback host (hard rule 4)', () => {
    expect(() => webhookSource({ port: 8080, host: '0.0.0.0' })).toThrow(/loopback/)
    expect(() => webhookSource({ port: 8080, host: '10.0.0.5' })).toThrow(/loopback/)
  })

  it('fires when the trigger path is POSTed, using the body as text', async () => {
    const rt = fakeRuntime()
    const port = await freePort()
    dispose = webhookSource({ port, path: '/trigger' }).start(rt)

    const res = await fetch(`http://127.0.0.1:${port}/trigger`, { method: 'POST', body: 'ship it' })
    expect(res.status).toBe(200)
    expect(rt.fired).toHaveLength(1)
    expect(rt.fired[0]?.text).toBe('ship it')
  })

  it('404s an unknown path and 405s a non-POST, without firing', async () => {
    const rt = fakeRuntime()
    const port = await freePort()
    dispose = webhookSource({ port, path: '/trigger' }).start(rt)

    expect((await fetch(`http://127.0.0.1:${port}/nope`, { method: 'POST' })).status).toBe(404)
    expect((await fetch(`http://127.0.0.1:${port}/trigger`)).status).toBe(405)
    expect(rt.fired).toHaveLength(0)
  })

  it('enforces a token when configured', async () => {
    const rt = fakeRuntime()
    const port = await freePort()
    dispose = webhookSource({ port, path: '/trigger', token: 's3cret' }).start(rt)

    expect((await fetch(`http://127.0.0.1:${port}/trigger`, { method: 'POST' })).status).toBe(401)
    expect(rt.fired).toHaveLength(0)

    const ok = await fetch(`http://127.0.0.1:${port}/trigger`, {
      method: 'POST',
      headers: { 'x-paios-token': 's3cret' },
      body: 'go',
    })
    expect(ok.status).toBe(200)
    expect(rt.fired).toHaveLength(1)

    // A query-string token must NOT authenticate — header-only, so the secret
    // never lands in a URL (secret-in-url).
    const viaQuery = await fetch(`http://127.0.0.1:${port}/trigger?token=s3cret`, { method: 'POST', body: 'go2' })
    expect(viaQuery.status).toBe(401)
    expect(rt.fired).toHaveLength(1)
  })

  it('refuses a cross-site browser request (CSRF guard) but allows non-browser callers', async () => {
    const rt = fakeRuntime()
    const port = await freePort()
    dispose = webhookSource({ port, path: '/trigger' }).start(rt)

    // A browser cross-site POST (Sec-Fetch-Site the browser sets and a page can't forge).
    const csrf = await fetch(`http://127.0.0.1:${port}/trigger`, {
      method: 'POST',
      headers: { 'sec-fetch-site': 'cross-site' },
      body: 'forged',
    })
    expect(csrf.status).toBe(403)
    expect(rt.fired).toHaveLength(0)

    // A curl-style caller sends no Sec-Fetch-Site → allowed.
    const direct = await fetch(`http://127.0.0.1:${port}/trigger`, { method: 'POST', body: 'legit' })
    expect(direct.status).toBe(200)
    expect(rt.fired).toHaveLength(1)
  })
})
