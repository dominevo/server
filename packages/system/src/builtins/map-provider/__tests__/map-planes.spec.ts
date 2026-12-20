/**
 * The map provider's two data-plane routes and the cap on top of them (planning#1383).
 *
 * Disarm: drop the `parseTileAddress` refusal in the tile handler and the bad-address rows reach
 * the upstream; drop the `ticket.userId !== caller` check and the other-user row gets the picture;
 * make `take` keep the ticket and the spent row gets it twice.
 */
import { createServer } from 'node:http'
import { CALLER_DEVICE_BINDING_HEADER, CALLER_USER_ID_HEADER, type DataPlaneHandler } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { StaticMapRequest } from '@dominevo/types'
import { createMapProvider, pictureKeyOf } from '../map-provider-service.js'
import { createStaticPlaneHandler, createTilePlaneHandler } from '../map-planes.js'
import { StaticTickets, STATIC_TICKET_TTL_MS } from '../static-tickets.js'
import { makeTileWorld, recordingLogger, TEMPLATE, type LoggedLine } from './support.js'

interface Reply {
  status: number
  headers: Headers
  body: Buffer
}

/** The handler behind a real loopback server, so the spec exercises real request/response objects. */
async function call(
  handler: DataPlaneHandler,
  url: string,
  headers: Record<string, string> = {},
  method = 'GET',
): Promise<Reply> {
  const server = createServer((req, res) => {
    void handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    const response = await fetch(`http://127.0.0.1:${String(address.port)}${url}`, { method, headers })
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    }
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('tile route', () => {
  it('serves a tile, then the stored copy, to the browser with a day of caching', async () => {
    const w = await makeTileWorld({})
    const handler = createTilePlaneHandler({ tiles: w.client, maxZoom: 19, logger: recordingLogger([]) })
    const first = await call(handler, '/4/8/5')
    const second = await call(handler, '/4/8/5')
    expect(first.status).toBe(200)
    expect(first.headers.get('content-type')).toBe('image/png')
    expect(first.headers.get('cache-control')).toBe('private, max-age=86400')
    expect(first.body.equals(w.body)).toBe(true)
    expect(second.headers.get('x-map-cache')).toBe('hit')
    expect(w.requests).toHaveLength(1)
  })

  it.each([
    '/4/16/0',
    '/4/0/16',
    '/20/0/0',
    '/-1/0/0',
    '/4/1.5/0',
    '/4/%2e%2e/0',
    '/4/1',
    '/4/1/1/1',
    '/04/1/1',
    '/4/1/1.png',
  ])('refuses %s with 404 and never asks the upstream', async (url) => {
    const w = await makeTileWorld({})
    const handler = createTilePlaneHandler({ tiles: w.client, maxZoom: 19, logger: recordingLogger([]) })
    expect((await call(handler, url)).status).toBe(404)
    expect(w.requests).toHaveLength(0)
  })

  it('answers 502 when the upstream failed', async () => {
    const w = await makeTileWorld({ reply: () => ({ status: 500 }) })
    const handler = createTilePlaneHandler({ tiles: w.client, maxZoom: 19, logger: recordingLogger([]) })
    expect((await call(handler, '/4/1/1')).status).toBe(502)
  })

  it('refuses a write method', async () => {
    const w = await makeTileWorld({})
    const handler = createTilePlaneHandler({ tiles: w.client, maxZoom: 19, logger: recordingLogger([]) })
    expect((await call(handler, '/4/1/1', {}, 'POST')).status).toBe(405)
  })
})

describe('picture route and the cap', () => {
  async function rig() {
    const w = await makeTileWorld({})
    const lines: LoggedLine[] = []
    const logger = recordingLogger(lines)
    const tickets = new StaticTickets(() => w.clock.now)
    const provider = createMapProvider({
      tiles: w.client,
      pictures: w.pictures,
      tickets,
      readAttribution: () => Promise.resolve('© Maps'),
      readTemplate: () => Promise.resolve(TEMPLATE),
      now: () => w.clock.now,
      logger,
    })
    const handler = createStaticPlaneHandler({ tickets, pictures: w.pictures, logger })
    return { w, lines, provider, handler, tickets }
  }
  const REQUEST: StaticMapRequest = {
    view: { kind: 'center' as const, center: { latitude: 41.9, longitude: 12.5 }, zoom: 10 },
    widthPx: 200,
    heightPx: 120,
    scale: 1 as const,
    theme: 'light' as const,
    markers: [],
  }
  const SYSTEM = { userId: 'system', isAdmin: true }
  const asUser = (id: string): Record<string, string> => ({ [CALLER_USER_ID_HEADER]: id })

  it('hands the person who asked a one-shot path to their picture', async () => {
    const r = await rig()
    const out = await r.provider.renderStaticMap({ ...REQUEST, caller: { userId: 'u1', isAdmin: false } })
    if (out.state !== 'ok') throw new Error('expected ok')
    expect(out.path.startsWith('/addon/map-provider/static/')).toBe(true)
    const ticket = out.path.split('/').pop() ?? ''
    const got = await call(r.handler, `/${ticket}`, asUser('u1'))
    expect(got.status).toBe(200)
    expect(got.headers.get('content-type')).toBe('image/png')
    expect(got.headers.get('cache-control')).toBe('private, no-store')
    const again = await call(r.handler, `/${ticket}`, asUser('u1'))
    expect(again.status).toBe(404)
  })

  it('refuses another person, an anonymous read and an expired ticket the same way', async () => {
    const r = await rig()
    const mint = async (): Promise<string> => {
      const out = await r.provider.renderStaticMap({ ...REQUEST, caller: { userId: 'u1', isAdmin: false } })
      if (out.state !== 'ok') throw new Error('expected ok')
      return out.path.split('/').pop() ?? ''
    }
    const stolen = await mint()
    const other = await call(r.handler, `/${stolen}`, { ...asUser('u2'), [CALLER_DEVICE_BINDING_HEADER]: '42' })
    expect(other).toMatchObject({ status: 404 })
    expect(r.lines.some((l) => l.tags?.['deviceId'] === 42)).toBe(true)
    const anon = await call(r.handler, `/${await mint()}`)
    const late = await mint()
    r.w.clock.now += STATIC_TICKET_TTL_MS + 1
    const expired = await call(r.handler, `/${late}`, asUser('u1'))
    expect([anon.status, expired.status]).toEqual([404, 404])
    expect(other.body.toString()).toBe(anon.body.toString())
  })

  it('a wrong-person request does not burn the ticket: its owner still reads the picture', async () => {
    const r = await rig()
    const out = await r.provider.renderStaticMap({ ...REQUEST, caller: { userId: 'u1', isAdmin: false } })
    if (out.state !== 'ok') throw new Error('expected ok')
    const ticket = out.path.split('/').pop() ?? ''
    expect((await call(r.handler, `/${ticket}`, asUser('u2'))).status).toBe(404)
    expect((await call(r.handler, `/${ticket}`, asUser('u1'))).status).toBe(200)
  })

  it('renders a picture once for equal requests', async () => {
    const r = await rig()
    await r.provider.renderStaticMap({ ...REQUEST, caller: SYSTEM })
    const calls = r.w.requests.length
    await r.provider.renderStaticMap({ ...REQUEST, caller: SYSTEM })
    expect(r.w.requests).toHaveLength(calls)
  })

  it('names a failed render, not an empty picture', async () => {
    const w = await makeTileWorld({ reply: () => ({ status: 500 }) })
    const tickets = new StaticTickets(() => w.clock.now)
    const provider = createMapProvider({
      tiles: w.client,
      pictures: w.pictures,
      tickets,
      readAttribution: () => Promise.resolve(''),
      readTemplate: () => Promise.resolve(TEMPLATE),
      now: () => w.clock.now,
      logger: recordingLogger([]),
    })
    expect((await provider.renderStaticMap({ ...REQUEST, caller: SYSTEM })).state).toBe('failed')
  })

  it('serves the tile address under its own path in the config', async () => {
    const r = await rig()
    expect(await r.provider.getMapConfig({})).toMatchObject({
      tileUrlTemplate: '/addon/map-provider/tiles/{z}/{x}/{y}',
      attribution: '© Maps',
    })
  })

  it('keys a picture by everything that changes its pixels', () => {
    const a = pictureKeyOf(REQUEST, 'a', TEMPLATE)
    expect(pictureKeyOf(REQUEST, 'b', TEMPLATE)).not.toBe(a)
    expect(pictureKeyOf({ ...REQUEST, theme: 'dark' }, 'a', TEMPLATE)).not.toBe(a)
  })
})
