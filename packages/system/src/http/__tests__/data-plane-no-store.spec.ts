/**
 * What the framework answers by itself on a data-plane path is never kept by a cache; what the addon answers
 * keeps the cache header the addon wrote.
 */
import { createServer, get, type Server } from 'node:http'
import type { AddonDataPlaneEndpoint, IScopedLogger } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAddonDataPlaneFacility } from '../../kernel/moleculer/addon-data-plane-facility.js'
import { proxyToUpstream } from '../reverse-proxy.js'

const closers: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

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

/** An addon with one plane, and a hub in front of it. */
async function start() {
  const published: AddonDataPlaneEndpoint[] = []
  const facility = createAddonDataPlaneFacility({
    addonId: 'files',
    logger: logger(),
    sink: { set: (_id, endpoints) => published.splice(0, published.length, ...endpoints) },
  })
  closers.push(() => facility.dispose())
  await facility.dataPlane.serve({
    prefix: 'thumb',
    access: 'authenticated',
    handler: async (req, res) => {
      if (req.url === '/throws') {
        res.setHeader('cache-control', 'public, max-age=60')
        throw new Error('broken')
      }
      if (req.url === '/half') {
        res.writeHead(200)
        res.write('half')
        throw new Error('broken')
      }
      res.writeHead(200, { 'cache-control': 'private, max-age=3600' }).end('image')
    },
  })
  const endpoint = published[0]
  if (endpoint === undefined) throw new Error('not published')
  let upstream = { baseUrl: endpoint.baseUrl, secret: endpoint.secret }
  const hub: Server = createServer((clientReq, clientRes) =>
    proxyToUpstream({
      ...upstream,
      upstreamPath: clientReq.url ?? '/',
      clientReq,
      clientRes,
      principalHeaders: {},
    }),
  )
  await new Promise<void>((resolve) => hub.listen(0, '127.0.0.1', resolve))
  closers.push(async () => {
    hub.closeAllConnections()
    await new Promise<void>((resolve) => hub.close(() => resolve()))
  })
  const address = hub.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  const { port } = address
  return {
    use: (patch: Partial<typeof upstream>) => {
      upstream = { ...upstream, ...patch }
    },
    ask: (path: string) =>
      new Promise<{ status?: number; cache?: string; whole: boolean }>((resolve, reject) => {
        get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
          res.resume()
          res.on('error', () => undefined)
          res.on('close', () =>
            resolve({
              status: res.statusCode,
              cache: res.headers['cache-control'],
              whole: res.complete,
            }),
          )
        }).on('error', reject)
      }),
  }
}

describe('the cache header of a data-plane answer', () => {
  it('is the one the addon wrote when the addon answers', async () => {
    const hub = await start()
    expect(await hub.ask('/thumb/1')).toMatchObject({ status: 200, cache: 'private, max-age=3600' })
  })

  it('is no-store on every answer of the listener itself, whatever a broken handler had set', async () => {
    const hub = await start()
    expect(await hub.ask('/nothing/1')).toMatchObject({ status: 404, cache: 'no-store' })
    expect(await hub.ask('/thumb/throws')).toMatchObject({ status: 500, cache: 'no-store' })
    hub.use({ secret: 'wrong' })
    expect(await hub.ask('/thumb/1')).toMatchObject({ status: 403, cache: 'no-store' })
  })

  it('is no-store when the addon cannot be reached', async () => {
    const hub = await start()
    hub.use({ baseUrl: 'http://127.0.0.1:1' })
    expect(await hub.ask('/thumb/1')).toMatchObject({ status: 502, cache: 'no-store' })
  })

  it('a handler that breaks half-way leaves a cut answer, not one that looks whole', async () => {
    const hub = await start()
    expect(await hub.ask('/thumb/half')).toMatchObject({ status: 200, whole: false })
  })
})
