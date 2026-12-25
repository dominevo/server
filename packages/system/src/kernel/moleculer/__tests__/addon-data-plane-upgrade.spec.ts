/** D1133: the addon side of a data-plane WebSocket upgrade. */
import { request } from 'node:http'
import type { AddonDataPlaneEndpoint, DataPlaneCaller, IScopedLogger } from '@dominevo/types'
import { DATAPLANE_SECRET_HEADER, dataPlaneCallerOf } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAddonDataPlaneFacility } from '../addon-data-plane-facility.js'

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

const disposers: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(disposers.splice(0).map((d) => d()))
})

async function setup(withUpgrade: boolean): Promise<{
  endpoint: AddonDataPlaneEndpoint
  urls: string[]
}> {
  const published: AddonDataPlaneEndpoint[] = []
  const urls: string[] = []
  const facility = createAddonDataPlaneFacility({
    addonId: 'dash',
    logger: logger(),
    sink: { set: (_id, eps) => published.splice(0, published.length, ...eps) },
  })
  disposers.push(() => facility.dispose())
  const base = {
    prefix: 'ui',
    access: 'authenticated' as const,
    handler: () => {},
  }
  await facility.dataPlane.serve(
    withUpgrade
      ? {
          ...base,
          websocket: true,
          upgrade: (req, socket) => {
            urls.push(req.url ?? '')
            socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n')
          },
        }
      : base,
  )
  const endpoint = published[0]
  if (endpoint === undefined) throw new Error('not published')
  return { endpoint, urls }
}

function upgrade(endpoint: AddonDataPlaneEndpoint, path: string, secret: string | null) {
  return new Promise<number>((resolve) => {
    const req = request(`${endpoint.baseUrl}${path}`, {
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        ...(secret !== null ? { [DATAPLANE_SECRET_HEADER]: secret } : {}),
      },
    })
    req.on('response', (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', () => resolve(0))
    req.end()
  })
}

describe('data-plane upgrade on the addon side', () => {
  it('publishes websocket: true and hands the handler a prefix-relative url', async () => {
    const { endpoint, urls } = await setup(true)
    expect(endpoint.websocket).toBe(true)
    expect(await upgrade(endpoint, '/ui/socket?a=1', endpoint.secret)).toBe(200)
    expect(urls).toEqual(['/socket?a=1'])
  })
  it('refuses an upgrade without the listener secret (403) and never calls the handler', async () => {
    const { endpoint, urls } = await setup(true)
    expect(await upgrade(endpoint, '/ui/socket', null)).toBe(403)
    expect(await upgrade(endpoint, '/ui/socket', 'wrong')).toBe(403)
    expect(urls).toEqual([])
  })
  it('an endpoint without an upgrade handler gets no upgrade (404) and is not published as websocket', async () => {
    const { endpoint } = await setup(false)
    expect(endpoint.websocket).toBeUndefined()
    expect(await upgrade(endpoint, '/ui/socket', endpoint.secret)).toBe(404)
  })

  it('a direct request to the listener with forged caller headers never reaches the handler', async () => {
    const published: AddonDataPlaneEndpoint[] = []
    const callers: DataPlaneCaller[] = []
    const facility = createAddonDataPlaneFacility({
      addonId: 'dash',
      logger: logger(),
      sink: { set: (_id, eps) => published.splice(0, published.length, ...eps) },
    })
    disposers.push(() => facility.dispose())
    await facility.dataPlane.serve({
      prefix: 'file',
      access: 'viewer',
      handler: (req, res) => {
        callers.push(dataPlaneCallerOf(req))
        res.writeHead(204).end()
      },
    })
    const url = `${published[0]?.baseUrl ?? ''}/file/1`
    const forged = { 'x-dominevo-user-id': 'admin-1', 'x-dominevo-user-admin': '1' }
    expect((await fetch(url, { headers: forged })).status).toBe(403)
    expect(
      (await fetch(url, { headers: { ...forged, [DATAPLANE_SECRET_HEADER]: 'guess' } })).status,
    ).toBe(403)
    expect(callers).toEqual([])
    const secret = published[0]?.secret ?? ''
    await fetch(url, { headers: { ...forged, [DATAPLANE_SECRET_HEADER]: secret } })
    expect(callers).toMatchObject([{ kind: 'person', userId: 'admin-1' }])
  })
})
