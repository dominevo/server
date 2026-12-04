/** What runs for an exposed camera: the servers, the discovery entry, the macvlan proxy, and its teardown. */
import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { makeInMemoryRecords } from '@dominevo/types'
import type { BrokerProfile, CameraGateway } from '../camera-bridge.js'
import { EndpointBook } from '../endpoint-book.js'
import { EndpointRuntime, nextMacvlanIp } from '../endpoint-runtime.js'
import type { OnvifInstanceRow } from '../device-export-provider.js'
import type { DockerReply, DockerTransport } from '../macvlan/docker-client.js'
import { MacvlanManager } from '../macvlan/macvlan-manager.js'
import type { DiscoveredDevice } from '../onvif/discovery.js'
import { OnvifEndpointsKind } from '../settings-schema.js'
import { idlePtz, RecordingLogger } from './fakes.js'

const PROFILE: BrokerProfile = {
  profile: 'high',
  url: 'rtsp://127.0.0.1:9/11/high',
  width: 1280,
  height: 720,
  videoCodec: 'H264',
}

function gateway(profiles: readonly BrokerProfile[]): CameraGateway {
  return {
    profiles: async () => profiles,
    capNames: async () => new Set(),
    snapshot: async () => null,
    ptzMove: async () => undefined,
    ptzStop: async () => undefined,
    ...idlePtz,
    talkStart: async () => undefined,
    talkPush: async () => true,
    talkEnd: async () => undefined,
    hubHost: async () => '127.0.0.1',
    watchEvents: () => () => undefined,
  }
}

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

async function reachable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => resolve(true))
    probe.listen(port, () => probe.close(() => resolve(false)))
  })
}

function fakeDocker(calls: string[], hubDriver = 'macvlan'): DockerTransport {
  return async (method, path): Promise<DockerReply> => {
    calls.push(`${method} ${path.split('?')[0]}`)
    if (path.startsWith('/containers/self-ref/json')) {
      return {
        status: 200,
        body: { NetworkSettings: { Networks: { br0: { IPAddress: '192.0.2.9' } } } },
      }
    }
    if (path.startsWith('/networks/')) return { status: 200, body: { Driver: hubDriver } }
    if (path.startsWith('/containers/create')) return { status: 201, body: { Id: 'c1' } }
    return { status: 200, body: [] }
  }
}

async function setup(
  profiles: readonly BrokerProfile[],
  instanceBody: OnvifInstanceRow['body'],
  options: { hubDriver?: string; gw?: CameraGateway; discoveryAdd?: () => void } = {},
) {
  const world = makeInMemoryRecords('export-onvif')
  await world.records.declare({ endpoints: OnvifEndpointsKind })
  const book = new EndpointBook(world.records.kind(OnvifEndpointsKind))
  await book.load()
  const discovered = new Map<string, DiscoveredDevice>()
  const logger = new RecordingLogger()
  const calls: string[] = []
  const macvlan = new MacvlanManager(fakeDocker(calls, options.hubDriver), logger, {
    selfRefs: () => ['self-ref'],
    probe: async () => true,
    probeBudgetMs: 300,
  })
  const runtime = new EndpointRuntime({
    gateway: options.gw ?? gateway(profiles),
    logger,
    book,
    discovery: {
      add: (d) => {
        options.discoveryAdd?.()
        discovered.set(d.uuid, d)
      },
      remove: (uuid) => discovered.delete(uuid),
    },
    macvlan,
  })
  const instance: OnvifInstanceRow = { id: 'onvif-a', body: instanceBody }
  const port = await freePort()
  const endpoint = await book.allocate({
    instanceId: 'onvif-a',
    deviceId: 11,
    name: 'Garage',
    basePort: port,
  })
  return { runtime, instance, endpoint, discovered, logger, book, calls }
}

describe('endpoint runtime', () => {
  it('serves a camera, announces it, and tears everything down on stop', async () => {
    const { runtime, instance, endpoint, discovered } = await setup([PROFILE], {
      name: 'NVR',
      username: 'nvr',
      password: 'secret',
      addressing: 'port',
    })
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a')).toEqual({ state: 'ok' })
    expect(runtime.addressOf(endpoint)).toBe(
      `http://127.0.0.1:${endpoint.port}/onvif/device_service`,
    )
    expect(discovered.get(endpoint.uuid)?.xaddr).toBe(runtime.addressOf(endpoint))
    expect(await reachable(endpoint.port)).toBe(true)

    await runtime.stop('onvif-a', 11)
    expect(discovered.size).toBe(0)
    expect(await reachable(endpoint.port)).toBe(false)
    expect(runtime.addressOf(endpoint)).toBeNull()
  })

  it('a camera with no stream profile is an error status, not an exception', async () => {
    const { runtime, instance, endpoint, discovered, logger } = await setup([], {
      name: 'NVR',
      addressing: 'port',
    })
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a').state).toBe('error')
    expect(discovered.size).toBe(0)
    expect(logger.taggedWith(11).length).toBeGreaterThan(0)
  })

  it('a hub that is not on a macvlan network serves nothing and creates no container', async () => {
    const { runtime, instance, endpoint, discovered, calls } = await setup(
      [PROFILE],
      {
        name: 'NVR',
        username: 'nvr',
        password: 'secret',
        addressing: 'macvlan',
        macvlanIpRangeStart: '192.0.2.50',
      },
      { hubDriver: 'bridge' },
    )
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a')).toEqual({ state: 'error', error: 'hub-not-on-macvlan' })
    expect(discovered.size).toBe(0)
    expect(await reachable(endpoint.port)).toBe(false)
    expect(calls.some((c) => c.includes('/containers/create'))).toBe(false)
  })

  it('macvlan forwards to the hub on its own network and stopInstance removes the proxy', async () => {
    const { runtime, instance, endpoint, book, calls } = await setup([PROFILE], {
      name: 'NVR',
      username: 'nvr',
      password: 'secret',
      addressing: 'macvlan',
      macvlanIpRangeStart: '192.0.2.50',
    })
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a')).toEqual({ state: 'ok' })
    expect(book.get('onvif-a', 11)?.ip).toBe('192.0.2.50')
    await runtime.stopInstance('onvif-a')
    expect(calls.some((c) => c.startsWith('DELETE /containers/dominevo-onvif-onvif-a-11'))).toBe(
      true,
    )
    expect(await reachable(endpoint.port)).toBe(false)
  })

  it('a start that fails after the servers opened closes them all', async () => {
    const { runtime, instance, endpoint, discovered } = await setup(
      [PROFILE],
      { name: 'NVR', username: 'nvr', password: 'secret', addressing: 'port' },
      {
        discoveryAdd: () => {
          throw new Error('discovery down')
        },
      },
    )
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a')).toEqual({ state: 'error', error: 'discovery down' })
    expect(discovered.size).toBe(0)
    expect(await reachable(endpoint.port)).toBe(false)
    expect(await reachable(endpoint.port + 1000)).toBe(false)
  })

  it('a failure of one instance never reads as the status of another whose id starts the same way', async () => {
    const { runtime, instance, endpoint } = await setup([PROFILE], {
      name: 'NVR',
      addressing: 'port',
    })
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a').state).toBe('error')
    expect(runtime.status('onvif-a2')).toEqual({ state: 'ok' })
  })

  it('an instance without credentials is refused and serves nothing', async () => {
    const { runtime, instance, endpoint, discovered } = await setup([PROFILE], {
      name: 'NVR',
      addressing: 'port',
    })
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a')).toEqual({ state: 'error', error: 'credentials-missing' })
    expect(runtime.addressOf(endpoint)).toBeNull()
    expect(discovered.size).toBe(0)
    expect(await reachable(endpoint.port)).toBe(false)
  })

  it('hands out the next free address of the range', () => {
    expect(nextMacvlanIp('192.0.2.50', new Set(['192.0.2.50', '192.0.2.51']))).toBe('192.0.2.52')
  })
})
