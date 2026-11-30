import { readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { fileURLToPath } from 'node:url'
import Fastify, { type FastifyInstance } from 'fastify'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { canonicalPathOf, registerAddonPathGuard } from '../addon-path-guard.js'
import { canonicalizeDataPlanePath, encodePathSegment } from '../canonical-path.js'

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

let app: FastifyInstance | null = null
afterEach(async () => {
  await app?.close()
  app = null
})

/** A hub-shaped route: the guard in front, the route echoing what it would match and forward. */
async function start(): Promise<number> {
  app = Fastify()
  registerAddonPathGuard(app, { hasDataPlane: (id) => id === 'dp', logger: logger() })
  app.all('/addon/:addonId/*', async (request) => {
    const c = canonicalPathOf(request)
    return { reached: true, url: request.url, canonical: c }
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const addr = app.server.address()
  if (addr === null || typeof addr === 'string') throw new Error('no port')
  return addr.port
}

/** `inject` normalises dot-segments; a raw socket sends the request line exactly as written. */
function raw(port: number, requestLine: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1')
    let data = ''
    socket.on('data', (d) => (data += d.toString()))
    socket.on('error', reject)
    socket.on('close', () => {
      const status = Number(/^HTTP\/1\.1 (\d+)/.exec(data)?.[1] ?? 0)
      resolve({ status, body: data.slice(data.indexOf('\r\n\r\n') + 4) })
    })
    socket.write(`${requestLine}\r\nHost: h\r\nConnection: close\r\n\r\n`)
  })
}

describe('registerAddonPathGuard over a raw socket', () => {
  const vectors = [
    '/addon/dp/pub/../admin/x',
    '/addon/dp/pub/%2e%2e/admin',
    '/addon/dp/pub/%252e%252e/admin',
    '/addon/dp/pub/a%2fb',
    '/addon/dp/pub/a%5cb',
    '/addon/dp/pub/a%00b',
    '/addon/dp/pub/./x',
  ]
  it.each(vectors)('refuses %s with 400 before the route runs', async (path) => {
    const port = await start()
    const r = await raw(port, `GET ${path}?token=secret HTTP/1.1`)
    expect(r.status).toBe(400)
    expect(JSON.parse(r.body)).toMatchObject({ error: 'invalid-path' })
    expect(r.body).not.toContain('reached')
    expect(r.body).not.toContain('secret')
  })

  it('lets a legit path through with the canonical path the route reads back', async () => {
    const port = await start()
    const r = await raw(port, 'GET /addon/dp/pub/my%20file.m3u8?x=1 HTTP/1.1')
    expect(r.status).toBe(200)
    expect(JSON.parse(r.body).canonical).toEqual({
      subPath: 'pub/my file.m3u8',
      forwardPath: 'pub/my%20file.m3u8',
    })
  })

  it('does not gate an addon without a data-plane', async () => {
    const port = await start()
    const r = await raw(port, 'GET /addon/other/pub/%2e%2e/x HTTP/1.1')
    expect(JSON.parse(r.body).canonical).toBeNull()
  })

  it('an absolute-form request line is judged on its path, not routed around the guard', async () => {
    const port = await start()
    const r = await raw(port, 'GET http://h/addon/dp/pub/../admin HTTP/1.1')
    // Either refused by the guard or not routed at all; never served.
    expect(r.body).not.toContain('reached')
  })
})

describe('forward re-encoding keeps RFC 3986 pchars', () => {
  it('does not re-encode : @ $ & + , ; = in a segment', () => {
    expect(encodePathSegment("a:b@c$d&e+f,g;h=i!'()*")).toBe("a:b@c$d&e+f,g;h=i!'()*")
  })
  it('still encodes what must be', () => {
    expect(encodePathSegment('a b?c#d%e/é')).toBe('a%20b%3Fc%23d%25e%2F%C3%A9')
  })
  it('forwards a name with pchars byte for byte', () => {
    expect(canonicalizeDataPlanePath('pub/ep:1,s=2+x.m3u8')).toMatchObject({
      ok: true,
      forwardPath: 'pub/ep:1,s=2+x.m3u8',
    })
  })
})

describe('main.ts wiring', () => {
  it('registers the guard and reads the canonical path in the addon route', () => {
    const main = readFileSync(fileURLToPath(new URL('../../../main.ts', import.meta.url)), 'utf8')
    expect(main).toContain('registerAddonPathGuard(fastify')
    expect(main).toContain('canonicalPathOf(request)')
    expect(main).toContain('forwardSubPath')
  })
})
