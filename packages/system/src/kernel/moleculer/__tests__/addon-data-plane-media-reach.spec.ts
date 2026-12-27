/**
 * planning#1368: a plane that serves many cameras declares `mediaReach`. The declaration reaches the
 * hub, cannot be combined with a caller who is not one person, and gives the hub a way to end one
 * open connection that no client request can take.
 */
import { request } from 'node:http'
import type { AddonDataPlaneEndpoint, AddonDataPlaneServeOptions } from '@dominevo/types'
import {
  CONNECTION_END_HEADER,
  CONNECTION_ID_HEADER,
  DATAPLANE_SECRET_HEADER,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DataPlaneRegistry } from '../../../http/data-plane-registry.js'
import { endUpstreamConnection } from '../../../http/end-upstream-connection.js'
import { createAddonDataPlaneFacility } from '../addon-data-plane-facility.js'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const logger = { ...log, child: () => logger, withTags: () => logger }

const disposers: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(disposers.splice(0).map((d) => d()))
})

function facility() {
  const published: AddonDataPlaneEndpoint[] = []
  const f = createAddonDataPlaneFacility({
    addonId: 'a',
    logger,
    sink: { set: (_id, eps) => published.splice(0, published.length, ...eps) },
  })
  disposers.push(() => f.dispose())
  return { published, dataPlane: f.dataPlane }
}

const end = vi.fn((id: string) => id === 'open')
const handler = vi.fn((_req: unknown, res: { writeHead(n: number): { end(): void } }) => {
  res.writeHead(200).end()
})
const plane: AddonDataPlaneServeOptions = {
  prefix: 'many',
  access: 'viewer',
  handler,
  websocket: true,
  upgrade: () => {},
  mediaReach: { end },
}

async function served(): Promise<AddonDataPlaneEndpoint> {
  const { published, dataPlane } = facility()
  await dataPlane.serve(plane)
  const endpoint = published[0]
  if (endpoint === undefined) throw new Error('nothing published')
  return endpoint
}

describe('mediaReach on a data plane', () => {
  it('is published with the endpoint', async () => {
    expect((await served()).mediaReach).toBe(true)
  })

  it.each([
    { access: 'public' as const },
    { share: ['grid-view'] as const },
    { deviceGate: 'live-media' as const },
    { deviceExtension: true },
  ])('is refused together with %o, by the facility and by the registry', async (extra) => {
    const { published, dataPlane } = facility()
    await expect(dataPlane.serve({ ...plane, ...extra })).rejects.toThrow(/mediaReach together/)
    expect(published).toEqual([])
    const endpoint = { prefix: 'many', access: 'viewer' as const, baseUrl: 'x', secret: 's' }
    expect(() =>
      new DataPlaneRegistry().registerAddon('a', [{ ...endpoint, mediaReach: true, ...extra }]),
    ).toThrow(/mediaReach together/)
  })

  it('ends the connection the hub names, and says when there is none', async () => {
    const endpoint = await served()
    expect(await endUpstreamConnection(endpoint, 'open', 'access-changed')).toBe(true)
    expect(end).toHaveBeenCalledWith('open', 'access-changed')
    expect(await endUpstreamConnection(endpoint, 'gone', 'access-changed')).toBe(false)
    expect(handler).not.toHaveBeenCalled()
  })

  it('is not asked without the listener secret, nor for a reason the hub does not have', async () => {
    const endpoint = await served()
    end.mockClear()
    expect(await endUpstreamConnection({ ...endpoint, secret: 'x' }, 'open', 'signed-out')).toBe(
      false,
    )
    const status = await new Promise<number>((resolve) => {
      request(
        `${endpoint.baseUrl}/many`,
        {
          headers: {
            [DATAPLANE_SECRET_HEADER]: endpoint.secret,
            [CONNECTION_ID_HEADER]: 'open',
            [CONNECTION_END_HEADER]: 'because',
          },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      ).end()
    })
    expect(status).toBe(404)
    expect(end).not.toHaveBeenCalled()
  })

  it('answers false for a listener that is gone', async () => {
    const endpoint = { baseUrl: 'http://127.0.0.1:1', secret: 's', prefix: 'many' }
    expect(await endUpstreamConnection(endpoint, 'open', 'access-changed')).toBe(false)
  })
})
