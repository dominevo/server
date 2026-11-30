import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type Server,
} from 'node:http'
import type { IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createUpstreamProxyHandler } from '../upstream-proxy.js'
import { classifyAddress, judgeTarget } from '../upstream-target-policy.js'

interface SpyLogger extends IScopedLogger {
  readonly warn: ReturnType<typeof vi.fn>
}

function logger(): SpyLogger {
  const l: SpyLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: () => l,
    withTags: () => l,
  }
  return l
}

const servers: Server[] = []
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise<void>((r) => {
          s.closeAllConnections()
          s.close(() => r())
        }),
    ),
  )
})

async function listen(handler: Parameters<typeof createServer>[1]): Promise<number> {
  const s = createServer(handler)
  servers.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))
  const addr = s.address()
  if (addr === null || typeof addr === 'string') throw new Error('no port')
  return addr.port
}

interface Reply {
  readonly status: number
  readonly headers: IncomingHttpHeaders
  readonly body: string
}

function call(
  port: number,
  path: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: opts.method ?? 'GET', headers: opts.headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString(),
          }),
        )
      },
    )
    req.on('error', reject)
    req.end(opts.body)
  })
}

describe('classifyAddress', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['127.9.9.9', 'loopback'],
    ['::1', 'loopback'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['169.254.169.254', 'metadata'],
    ['fd00:ec2::254', 'metadata'],
    ['169.254.10.1', 'link-local'],
    ['fe80::1', 'link-local'],
    ['0.0.0.0', 'unspecified'],
    ['::', 'unspecified'],
    ['224.0.0.1', 'multicast'],
    ['ff02::1', 'multicast'],
    ['64:ff9b::7f00:1', 'loopback'],
    ['64:ff9b::169.254.169.254', 'metadata'],
    ['64:ff9b::c0a8:114', 'allowed'],
    ['::127.0.0.1', 'loopback'],
    ['::a9fe:a9fe', 'metadata'],
    ['::c0a8:114', 'allowed'],
    ['192.168.1.20', 'allowed'],
    ['10.0.0.5', 'allowed'],
    ['172.16.4.4', 'allowed'],
    ['fd12:3456::1', 'allowed'],
    ['93.184.216.34', 'allowed'],
  ])('%s is %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected)
  })
})

describe('judgeTarget', () => {
  it('refuses loopback without the opt-in and admits it with', async () => {
    expect(await judgeTarget('http://127.0.0.1:80', { allowLoopback: false })).toMatchObject({
      ok: false,
      reason: 'loopback',
    })
    expect((await judgeTarget('http://127.0.0.1:80', { allowLoopback: true })).ok).toBe(true)
  })
  it('never admits link-local, metadata, unspecified or multicast, even with allowLoopback', async () => {
    for (const host of [
      '169.254.1.1',
      '169.254.169.254',
      '0.0.0.0',
      '224.0.0.5',
      '[fe80::1]',
      '[fd00:ec2::254]',
    ]) {
      const v = await judgeTarget(`http://${host}/`, { allowLoopback: true })
      expect(v.ok, host).toBe(false)
    }
  })
  it('allows a private LAN address', async () => {
    expect((await judgeTarget('http://192.168.1.50:8080/x', { allowLoopback: false })).ok).toBe(
      true,
    )
  })
  it('judges EVERY address a hostname resolves to', async () => {
    const resolve = async (): Promise<readonly string[]> => ['93.184.216.34', '169.254.169.254']
    expect(
      await judgeTarget('http://rebind.example/', { allowLoopback: false, resolve }),
    ).toMatchObject({
      ok: false,
      reason: 'metadata',
    })
  })
  it('pins the resolved address', async () => {
    const v = await judgeTarget('https://app.example/', {
      allowLoopback: false,
      resolve: async () => ['10.1.2.3'],
    })
    expect(v).toMatchObject({ ok: true, pinnedAddress: '10.1.2.3' })
  })
  it('refuses a non-http protocol and an invalid url', async () => {
    expect(await judgeTarget('file:///etc/passwd', { allowLoopback: true })).toMatchObject({
      reason: 'unsupported-protocol',
    })
    expect(await judgeTarget('not a url', { allowLoopback: true })).toMatchObject({
      reason: 'invalid-url',
    })
  })
})

describe('createUpstreamProxyHandler', () => {
  const base = { addonId: 'series', allowLoopback: true } as const

  it('answers backend-not-configured when the target is null', async () => {
    const port = await listen(
      createUpstreamProxyHandler({ ...base, logger: logger(), target: () => null }),
    )
    const r = await call(port, '/x')
    expect(r.status).toBe(503)
    expect(JSON.parse(r.body)).toMatchObject({ error: 'backend-not-configured' })
  })

  it('refuses a loopback target by default, with a tagged log and a typed body', async () => {
    const up = await listen((_q, s) => s.end('secret'))
    const log = logger()
    const port = await listen(
      createUpstreamProxyHandler({
        addonId: 'series',
        logger: log,
        target: () => `http://127.0.0.1:${up}`,
      }),
    )
    const r = await call(port, '/x')
    expect(r.status).toBe(403)
    expect(JSON.parse(r.body)).toMatchObject({
      error: 'backend-refused-target',
      reason: 'loopback',
    })
    expect(r.body).not.toContain('secret')
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('refused'),
      expect.objectContaining({ tags: { addonId: 'series' } }),
    )
  })

  it('refuses a hostname that resolves to a forbidden address', async () => {
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => 'http://rebind.example/',
        resolve: async () => ['169.254.169.254'],
      }),
    )
    const r = await call(port, '/x')
    expect(r.status).toBe(403)
    expect(JSON.parse(r.body)).toMatchObject({
      error: 'backend-refused-target',
      reason: 'metadata',
    })
  })

  it('connects to the pinned address and keeps the original Host', async () => {
    let seenHost = ''
    const up = await listen((q, s) => {
      seenHost = q.headers.host ?? ''
      s.end('ok')
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://backend.invalid:${up}`,
        resolve: async () => ['127.0.0.1'],
      }),
    )
    const r = await call(port, '/x')
    expect(r.body).toBe('ok')
    expect(seenHost).toBe(`backend.invalid:${up}`)
  })

  it('forwards method, path, query and body; joins the target base path', async () => {
    let seen = { method: '', url: '', body: '' }
    const up = await listen((q, s) => {
      const c: Buffer[] = []
      q.on('data', (d: Buffer) => c.push(d))
      q.on('end', () => {
        seen = { method: q.method ?? '', url: q.url ?? '', body: Buffer.concat(c).toString() }
        s.end('done')
      })
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${up}/api/`,
      }),
    )
    await call(port, '/v1/items?a=1&b=two%20words', { method: 'POST', body: '{"x":1}' })
    expect(seen).toEqual({
      method: 'POST',
      url: '/api/v1/items?a=1&b=two%20words',
      body: '{"x":1}',
    })
  })

  it('strips hub credentials and hop-by-hop headers, keeps the rest', async () => {
    let seen: IncomingHttpHeaders = {}
    const up = await listen((q, s) => {
      seen = q.headers
      s.end('ok')
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${up}`,
      }),
    )
    await call(port, '/x', {
      headers: {
        authorization: 'Bearer hub-token',
        cookie: 'dominevo_session=abc',
        'proxy-authorization': 'Basic zzz',
        'x-dominevo-dataplane-secret': 's3',
        'x-dominevo-user': 'alice',
        'x-dominevo-share-kind': 'grid-view',
        'x-dominevo-share-devices': '1,2',
        te: 'trailers',
        upgrade: 'websocket',
        connection: 'keep-alive, x-secret-hop',
        'x-secret-hop': 'drop-me',
        accept: 'text/event-stream',
        range: 'bytes=0-9',
        'x-app': 'keep',
      },
    })
    for (const name of [
      'authorization',
      'cookie',
      'proxy-authorization',
      'x-dominevo-dataplane-secret',
      'x-dominevo-user',
      'x-dominevo-share-kind',
      'x-dominevo-share-devices',
      'te',
      'upgrade',
      'x-secret-hop',
    ]) {
      expect(seen[name], name).toBeUndefined()
    }
    expect(seen.accept).toBe('text/event-stream')
    expect(seen.range).toBe('bytes=0-9')
    expect(seen['x-app']).toBe('keep')
  })

  it('does not follow an upstream redirect and strips hop-by-hop response headers', async () => {
    const up = await listen((_q, s) => {
      s.writeHead(302, { location: 'http://169.254.169.254/', 'proxy-authenticate': 'Basic' })
      s.end()
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${up}`,
      }),
    )
    const r = await call(port, '/x')
    expect(r.status).toBe(302)
    expect(r.headers.location).toBe('http://169.254.169.254/')
    expect(r.headers['proxy-authenticate']).toBeUndefined()
  })

  it('streams an SSE body without buffering it', async () => {
    let finishUpstream: () => void = () => undefined
    const up = await listen((_q, s) => {
      s.writeHead(200, { 'content-type': 'text/event-stream' })
      s.write('data: one\n\n')
      finishUpstream = () => s.end('data: two\n\n')
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${up}`,
      }),
    )
    const first = await new Promise<string>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, path: '/events' }, (res) => {
        res.once('data', (c: Buffer) => resolve(c.toString()))
      })
      req.on('error', reject)
      req.end()
    })
    expect(first).toBe('data: one\n\n')
    finishUpstream()
  })

  it('ends the client response when the upstream drops mid-stream', async () => {
    const up = await listen((_q, s) => {
      s.writeHead(200, { 'content-type': 'text/event-stream' })
      s.write('data: one\n\n')
      setTimeout(() => s.destroy(), 30)
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${up}`,
      }),
    )
    const outcome = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve('hung'), 2000)
      const req = httpRequest({ host: '127.0.0.1', port, path: '/events' }, (res) => {
        res.on('data', () => undefined)
        res.on('aborted', () => {
          clearTimeout(timer)
          resolve('aborted')
        })
        res.on('error', () => {
          clearTimeout(timer)
          resolve('aborted')
        })
        res.on('end', () => {
          clearTimeout(timer)
          resolve(res.complete ? 'complete' : 'aborted')
        })
      })
      req.on('error', () => {
        clearTimeout(timer)
        resolve('aborted')
      })
      req.end()
    })
    expect(outcome).toBe('aborted')
  })

  it('does not let the upstream set cookies on the hub origin and replaces x-forwarded-*', async () => {
    let seen: IncomingHttpHeaders = {}
    const up = await listen((q, s) => {
      seen = q.headers
      s.writeHead(200, {
        'set-cookie': 'dominevo_session=evil',
        'set-cookie2': 'a=b',
        'clear-site-data': '"cookies"',
        'x-ok': '1',
      })
      s.end()
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${up}`,
      }),
    )
    const r = await call(port, '/x', {
      headers: {
        'x-forwarded-for': '6.6.6.6',
        'x-forwarded-host': 'evil',
        'x-forwarded-proto': 'gopher',
      },
    })
    expect(r.headers['set-cookie']).toBeUndefined()
    expect(r.headers['set-cookie2']).toBeUndefined()
    expect(r.headers['clear-site-data']).toBeUndefined()
    expect(r.headers['x-ok']).toBe('1')
    expect(seen['x-forwarded-for']).toBe('127.0.0.1')
    expect(seen['x-forwarded-host']).toBeUndefined()
    expect(seen['x-forwarded-proto']).toBeUndefined()
  })

  it('answers backend-unreachable when nothing listens', async () => {
    const dead = await listen((_q, s) => s.end())
    await new Promise<void>((r) => {
      const s = servers.pop()
      s?.close(() => r())
    })
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${dead}`,
      }),
    )
    const r = await call(port, '/x')
    expect(r.status).toBe(502)
    expect(JSON.parse(r.body)).toMatchObject({ error: 'backend-unreachable' })
  })

  it('answers backend-timeout when the upstream goes idle before responding', async () => {
    const up = await listen(() => undefined)
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        idleTimeoutMs: 80,
        target: () => `http://127.0.0.1:${up}`,
      }),
    )
    const r = await call(port, '/x')
    expect(r.status).toBe(504)
    expect(JSON.parse(r.body)).toMatchObject({ error: 'backend-timeout' })
  })

  it('refuses a dot-segment in the forwarded path', async () => {
    const up = await listen((_q, s) => s.end('reached'))
    const port = await listen(
      createUpstreamProxyHandler({
        ...base,
        logger: logger(),
        target: () => `http://127.0.0.1:${up}/api`,
      }),
    )
    const r = await call(port, '/a/../../admin')
    expect(r.status).toBe(403)
    expect(r.body).not.toContain('reached')
  })
})
