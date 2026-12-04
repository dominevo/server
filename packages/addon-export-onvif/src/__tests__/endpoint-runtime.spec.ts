/** What runs for an exposed camera: the servers, the discovery entry, the macvlan proxy, and its teardown. */
import { createServer } from 'node:net'
import { describe, expect, it } from 'vitest'
import { makeInMemoryRecords } from '@dominevo/types'
import type { BrokerProfile, CameraGateway } from '../camera-bridge.js'
import { EndpointBook } from '../endpoint-book.js'
import { EndpointRuntime, nextMacvlanIp } from '../endpoint-runtime.js'
import type { OnvifInstanceRow } from '../device-export-provider.js'
import { DockerSocketMissingError } from '../macvlan/docker-client.js'
import { MacvlanManager } from '../macvlan/macvlan-manager.js'
import type { DiscoveredDevice } from '../onvif/discovery.js'
import { OnvifEndpointsKind } from '../settings-schema.js'
import { RecordingLogger } from './fakes.js'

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

async function setup(
  profiles: readonly BrokerProfile[],
  instanceBody: OnvifInstanceRow['body'],
  macvlanDocker?: () => Promise<never>,
) {
  const world = makeInMemoryRecords('export-onvif')
  await world.records.declare({ endpoints: OnvifEndpointsKind })
  const book = new EndpointBook(world.records.kind(OnvifEndpointsKind))
  await book.load()
  const discovered = new Map<string, DiscoveredDevice>()
  const logger = new RecordingLogger()
  const runtime = new EndpointRuntime({
    gateway: gateway(profiles),
    logger,
    book,
    discovery: { add: (d) => discovered.set(d.uuid, d), remove: (uuid) => discovered.delete(uuid) },
    macvlanFor: (network) =>
      new MacvlanManager(
        macvlanDocker ??
          (async () => {
            throw new DockerSocketMissingError('/var/run/docker.sock')
          }),
        network,
        logger,
      ),
  })
  const instance: OnvifInstanceRow = { id: 'onvif-a', body: instanceBody }
  const port = await freePort()
  const endpoint = await book.allocate({
    instanceId: 'onvif-a',
    deviceId: 11,
    name: 'Garage',
    basePort: port,
  })
  return { runtime, instance, endpoint, discovered, logger, book }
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

  it('macvlan without a Docker socket names the problem and keeps serving on the hub port', async () => {
    const { runtime, instance, endpoint, book } = await setup([PROFILE], {
      name: 'NVR',
      username: 'nvr',
      password: 'secret',
      addressing: 'macvlan',
      macvlanParent: 'eth0',
      macvlanSubnet: '192.0.2.0/24',
      macvlanGateway: '192.0.2.1',
      macvlanIpRangeStart: '192.0.2.50',
    })
    await runtime.start(instance, endpoint)
    expect(runtime.status('onvif-a')).toEqual({ state: 'error', error: 'docker-socket-missing' })
    expect(book.get('onvif-a', 11)?.ip).toBe('192.0.2.50')
    await runtime.stopAll()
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
