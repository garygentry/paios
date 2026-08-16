// webhook source — wake on a loopback HTTP request.
//
// The future seam for Telegram / mail / calendar ingress (ROADMAP): an external
// process (or a curl) POSTs, the resident wakes. HARD RULE 4: this binds to
// loopback ONLY — the endpoint has no auth beyond an optional shared token, so a
// LAN bind would expose an unauthenticated wake trigger. A non-loopback host is
// rejected at construction, not silently accepted.

import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TriggerSource } from '../types.js'

export interface WebhookOptions {
  /** Port to listen on (loopback). */
  port: number
  /** Loopback host. Default '127.0.0.1'. A non-loopback value is rejected. */
  host?: string
  /** Path that fires the trigger. Default '/trigger'. */
  path?: string
  /**
   * Optional shared secret. When set, a request must present it as either the
   * `x-paios-token` header or a `?token=` query param, or it is refused (401).
   */
  token?: string
  /** Wake framing. If omitted, the POST body (when present) becomes the text. */
  text?: string
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])

/** A loopback HTTP listener that fires when its path is POSTed. */
export function webhookSource(opts: WebhookOptions): TriggerSource {
  const host = opts.host ?? '127.0.0.1'
  if (!LOOPBACK_HOSTS.has(host)) {
    // Hard rule 4: never expose the wake endpoint beyond loopback.
    throw new Error(
      `@paios/triggers webhook: host must be loopback (127.0.0.1, ::1, localhost), got "${host}"`,
    )
  }
  const path = opts.path ?? '/trigger'

  return {
    kind: 'webhook',
    start(rt) {
      const server = createServer((req, res) => handle(req, res, { path, token: opts.token, text: opts.text }, rt))
      server.on('error', (err) => rt.log('server error', err))
      server.listen(opts.port, host, () => rt.log(`listening on http://${host}:${opts.port}${path}`))
      return () => server.close()
    },
  }
}

interface HandlerOpts {
  path: string
  token?: string
  text?: string
}

function handle(
  req: IncomingMessage,
  res: ServerResponse,
  opts: HandlerOpts,
  rt: TriggerRuntimeLike,
): void {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname !== opts.path) return end(res, 404, 'not found')
  if (req.method !== 'POST') return end(res, 405, 'method not allowed')
  // CSRF guard: a browser sends Sec-Fetch-Site automatically and a page can't
  // forge it. A cross-site POST (e.g. a malicious site hitting 127.0.0.1) is
  // refused. Non-browser callers (curl, scripts, services) omit the header and
  // are unaffected. Combined with the token, this closes the browser-CSRF vector
  // even when no token is configured.
  if (fetchSite(req) === 'cross-site') return end(res, 403, 'cross-site requests are refused')
  // Token is header-only on purpose: a `?token=` query would leak the secret into
  // URLs, proxy logs, and history (secret-in-url).
  if (opts.token !== undefined && !tokenOk(req, opts.token)) return end(res, 401, 'unauthorized')

  readBody(req, (body) => {
    const text =
      opts.text ??
      (body.trim().length > 0
        ? body
        : 'Webhook wake (paios): no human sent this. An external event fired the trigger; ' +
          'take the next useful step or reply briefly if nothing is needed.')
    const woken = rt.fire({ text, note: `POST ${opts.path}` })
    end(res, 200, `woke ${woken} agent(s)\n`)
  })
}

/** Minimal shape of the runtime the handler uses (keeps handle() testable). */
interface TriggerRuntimeLike {
  fire(req: { text: string; note?: string }): number
  log(message: string, ...args: unknown[]): void
}

function tokenOk(req: IncomingMessage, expected: string): boolean {
  const header = req.headers['x-paios-token']
  const headerVal = Array.isArray(header) ? header[0] : header
  return headerVal === expected
}

/** The request's `Sec-Fetch-Site`, if the caller (a browser) sent one. */
function fetchSite(req: IncomingMessage): string | undefined {
  const header = req.headers['sec-fetch-site']
  return Array.isArray(header) ? header[0] : header
}

function readBody(req: IncomingMessage, done: (body: string) => void): void {
  const chunks: Buffer[] = []
  let bytes = 0
  const MAX = 64 * 1024 // cap the wake framing; a trigger is a nudge, not an upload
  req.on('data', (chunk: Buffer) => {
    bytes += chunk.length
    if (bytes <= MAX) chunks.push(chunk)
  })
  req.on('end', () => done(Buffer.concat(chunks).toString('utf8')))
  req.on('error', () => done(''))
}

function end(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
  res.end(body)
}
