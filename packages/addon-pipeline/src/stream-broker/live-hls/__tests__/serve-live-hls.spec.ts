import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import {
  type AddonDataPlane,
  type AddonDataPlaneHandle,
  type AddonDataPlaneServeOptions,
  CALLER_DEVICE_BINDING_HEADER,
  CALLER_USER_ID_HEADER,
  LiveHlsSessionSchema,
} from '@dominevo/types'
import { Fmp4FragmentPlane } from '@dominevo/types/node'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JpegAdmission } from '../../stream-broker/egress-transcode-manager.js'
import type { LiveHlsEgressPort } from '../egress-live-hls-source.js'
import { type LiveHlsManagerPort, serveLiveHls } from '../serve-live-hls.js'
import { FakeLogger } from './fake-logger.js'

interface Rig {
  readonly served: AddonDataPlaneServeOptions[]
  readonly dataPlane: Pick<AddonDataPlane, 'serve'>
  readonly manager: LiveHlsManagerPort
  readonly requests: Parameters<LiveHlsEgressPort['acquireFragments']>[0][]
  readonly released: string[]
  readonly admissions: { deviceId: number; intent: string }[]
  readonly relayAsks: { nodeId: string; input: unknown }[]
}

function rig(over: { failServe?: boolean; remoteOwner?: string } = {}): Rig {
  const served: AddonDataPlaneServeOptions[] = []
  const requests: Rig['requests'] = []
  const released: string[] = []
  const admissions: Rig['admissions'] = []
  const relayAsks: Rig['relayAsks'] = []
  const handle = (prefix: string): AddonDataPlaneHandle => ({
    baseUrl: 'http://127.0.0.1:0',
    prefix,
    dispose: async () => undefined,
  })
  return {
    served,
    requests,
    released,
    admissions,
    relayAsks,
    dataPlane: {
      serve: async (options) => {
        if (over.failServe === true) throw new Error('no listener')
        served.push(options)
        return handle(options.prefix)
      },
    },
    manager: {
      liveHlsEgress: () => ({
        previewCopy: () => ({ copy: true, unsatisfied: [], factsKnown: true }),
        acquireFragments: async (request) => {
          requests.push(request)
          return {
            pipelineKey: 'egress:hls-1',
            plane: new Fmp4FragmentPlane(),
            decodeHwAccel: null,
            fragmentLengthEnforced: false,
          }
        },
        release: async ({ pipelineKey }) => {
          released.push(pipelineKey)
        },
      }),
      admitLiveHls: async ({ deviceId, intent }): Promise<JpegAdmission> => {
        admissions.push({ deviceId, intent })
        return { admit: true }
      },
      remoteLiveHlsOwner: async () => over.remoteOwner ?? null,
      offerHlsRelayAt: async (nodeId, input) => {
        relayAsks.push({ nodeId, input })
        return {
          status: 'refused',
          reason: 'source-unavailable',
          detail: 'no relay in this rig',
        }
      },
      liveHlsNodeStreams: () =>
        over.remoteOwner === undefined
          ? undefined
          : {
              offer: () => ({ kind: 'refused', code: 'offer-exhausted', detail: '' }),
              open: async () => ({ kind: 'refused', code: 'offer-exhausted', detail: '' }),
            },
    },
  }
}

let server: Server | null = null
afterEach(async () => {
  const closing = server
  server = null
  if (closing === null) return
  closing.closeAllConnections()
  await new Promise<void>((resolve) => closing.close(() => resolve()))
})

describe('serveLiveHls', () => {
  it('serves the session plane gated by the live-media check and the media plane public', async () => {
    const r = rig()
    const served = await serveLiveHls({
      logger: new FakeLogger(),
      dataPlane: r.dataPlane,
      addonId: 'stream-broker',
      manager: r.manager,
    })
    expect(served).not.toBeNull()
    const byPrefix = new Map(r.served.map((o) => [o.prefix, o]))
    expect(byPrefix.get('live-hls')).toMatchObject({
      access: 'viewer',
      deviceExtension: true,
      deviceGate: 'live-media',
      // The notification live-view token is a grid-view share grant: refused 403 without this.
      share: ['grid-view'],
    })
    expect(byPrefix.get('live-hls-media')).toMatchObject({ access: 'public' })
    expect(byPrefix.get('live-hls-media')?.deviceGate).toBeUndefined()
    await served?.dispose()
  })

  it('without a data plane, or when serving fails, it logs and serves nothing', async () => {
    const log = new FakeLogger()
    const r = rig()
    expect(
      await serveLiveHls({ logger: log, dataPlane: undefined, addonId: 'b', manager: r.manager }),
    ).toBeNull()
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('no data plane'))

    const failing = rig({ failServe: true })
    expect(
      await serveLiveHls({
        logger: log,
        dataPlane: failing.dataPlane,
        addonId: 'b',
        manager: failing.manager,
      }),
    ).toBeNull()
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('failed to serve'),
      expect.anything(),
    )
  })

  it('a session through the served handler starts ONE remux in the egress manager as a part cut, and the last release gives the child back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
    try {
      const r = rig()
      const served = await serveLiveHls({
        logger: new FakeLogger(),
        dataPlane: r.dataPlane,
        addonId: 'stream-broker',
        manager: r.manager,
        idleStopMs: 5_000,
      })
      const gated = r.served.find((o) => o.prefix === 'live-hls')
      if (gated === undefined) throw new Error('gated plane was not served')
      server = createServer((req: IncomingMessage, res: ServerResponse) => {
        req.url = (req.url ?? '').replace(/^\/s/, '')
        void gated.handler(req, res)
      })
      await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('no port')
      const post = async (client: string): Promise<{ sid: string }> => {
        const response = await fetch(`http://127.0.0.1:${String(address.port)}/s/7/session`, {
          method: 'POST',
          headers: {
            [CALLER_USER_ID_HEADER]: 'u1',
            [CALLER_DEVICE_BINDING_HEADER]: '',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ client, intent: 'play' }),
        })
        expect(response.status).toBe(200)
        return LiveHlsSessionSchema.parse(await response.json())
      }
      const a = await post('nce')
      await post('phone')

      // One remux for two viewers, asked of the egress manager as a copy part cut.
      expect(r.requests).toHaveLength(1)
      expect(r.requests[0]).toMatchObject({ cut: 'part', fragmentMs: 250 })
      expect(r.admissions).toEqual([
        { deviceId: 7, intent: 'play' },
        { deviceId: 7, intent: 'play' },
      ])
      expect(a.sid).not.toBe('')

      await served?.dispose()
      expect(r.released).toEqual(['egress:hls-1'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('a camera held by another node is NOT remuxed here: the session asks that node for its relay, named, and its refusal comes back', async () => {
    const r = rig({ remoteOwner: 'agent-1' })
    const served = await serveLiveHls({
      logger: new FakeLogger(),
      dataPlane: r.dataPlane,
      addonId: 'stream-broker',
      manager: r.manager,
    })
    const gated = r.served.find((o) => o.prefix === 'live-hls')
    if (gated === undefined) throw new Error('gated plane was not served')
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      req.url = (req.url ?? '').replace(/^\/s/, '')
      void gated.handler(req, res)
    })
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('no port')
    const response = await fetch(`http://127.0.0.1:${String(address.port)}/s/7/session`, {
      method: 'POST',
      headers: {
        [CALLER_USER_ID_HEADER]: 'u1',
        [CALLER_DEVICE_BINDING_HEADER]: '',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ client: 'nce', intent: 'play' }),
    })
    expect(r.relayAsks).toEqual([
      { nodeId: 'agent-1', input: { deviceId: 7, profile: 'low', liveIntent: true } },
    ])
    expect(r.requests).toEqual([])
    expect(response.status).not.toBe(200)
    await served?.dispose()
  })
})
