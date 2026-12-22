/**
 * The `device-export` provider of the ONVIF exporter, over REAL in-memory records: a camera is
 * the only supported kind, two exposed cameras get distinct ports that survive a reload, and an
 * instance the addon does not serve is refused by name.
 */
import { ExportInstanceUnknownError, makeInMemoryRecords } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { createOnvifExportProvider, type InstanceRuntimeStatus } from '../device-export-provider.js'
import { EndpointBook } from '../endpoint-book.js'
import {
  OnvifEndpointsKind,
  type OnvifInstanceBody,
  OnvifInstancesKind,
} from '../settings-schema.js'
import { RecordingLogger } from './fakes.js'

const PORT_INSTANCE: OnvifInstanceBody = {
  name: 'Frigate',
  username: 'nvr',
  password: 'secret-pass',
  addressing: 'port',
  basePort: 8100,
}

async function boot() {
  const world = makeInMemoryRecords('export-onvif')
  await world.records.declare({ instances: OnvifInstancesKind, endpoints: OnvifEndpointsKind })
  const instances = world.records.kind(OnvifInstancesKind)
  await instances.put({ id: 'onvif_001', data: PORT_INSTANCE }, { ifRev: 0 })
  const endpoints = world.records.kind(OnvifEndpointsKind)
  const book = new EndpointBook(endpoints)
  await book.load()
  const served: string[] = []
  const names = new Map<string, string>()
  const logger = new RecordingLogger()
  const provider = createOnvifExportProvider({
    addonId: 'export-onvif',
    logger,
    listInstances: async () => {
      const page = await instances.query({ limit: 100 })
      return page.records.map((row) => ({ id: row.id, body: row.data }))
    },
    book,
    deviceKnown: async () => true,
    serve: async (_instance, endpoint) => {
      served.push(`${endpoint.instanceId}/${endpoint.deviceId}:${endpoint.port}`)
    },
    stop: async () => undefined,
    runtimeStatus: (): InstanceRuntimeStatus => ({ state: 'ok' }),
    addressOf: (endpoint) => `http://192.0.2.9:${endpoint.port}/onvif/device_service`,
    exposedNameOf: async (instanceId, deviceId) => names.get(`${instanceId}/${deviceId}`) ?? null,
    setExposedName: async () => undefined,
  })
  return { world, endpoints, book, provider, served, logger, instances, names }
}

describe('export-onvif device-export provider', () => {
  it('listSupportedDeviceKinds returns only camera', async () => {
    const { provider } = await boot()
    expect(await provider.listSupportedDeviceKinds({ instanceId: 'onvif_001' })).toEqual(['camera'])
  })

  it('exposing two devices assigns distinct ports, re-load keeps them', async () => {
    const { provider, endpoints, served } = await boot()
    await provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '11' })
    await provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '12' })
    const first = await endpoints.get('onvif_001:11')
    const second = await endpoints.get('onvif_001:12')
    expect(first?.data.port).toBe(8100)
    expect(second?.data.port).toBe(8101)
    expect(served).toEqual(['onvif_001/11:8100', 'onvif_001/12:8101'])

    // A fresh book over the same rows (a restart) answers the same ports.
    const reloaded = new EndpointBook(endpoints)
    await reloaded.load()
    expect(reloaded.get('onvif_001', 11)?.port).toBe(8100)
    expect(reloaded.get('onvif_001', 12)?.port).toBe(8101)
  })

  it('an unexposed device keeps its port reserved: nothing else is handed it', async () => {
    const { provider, book } = await boot()
    await provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '11' })
    await provider.unexposeDevice({ instanceId: 'onvif_001', deviceId: '11' })
    await provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '12' })
    expect(book.get('onvif_001', 12)?.port).toBe(8101)
    await provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '11' })
    expect(book.get('onvif_001', 11)?.port).toBe(8100)
    const listed = await provider.listExposedDevices({ instanceId: 'onvif_001' })
    expect(listed.map((d) => d.deviceId)).toEqual(['11', '12'])
  })

  it('unknown instanceId throws ExportInstanceUnknownError', async () => {
    const { provider } = await boot()
    await expect(provider.listExposedDevices({ instanceId: 'nope' })).rejects.toBeInstanceOf(
      ExportInstanceUnknownError,
    )
    await expect(
      provider.exposeDevice({ instanceId: 'nope', deviceId: '11' }),
    ).rejects.toBeInstanceOf(ExportInstanceUnknownError)
  })

  it('a non-camera or missing device is refused by name and nothing is served', async () => {
    const world = makeInMemoryRecords('export-onvif')
    await world.records.declare({ instances: OnvifInstancesKind, endpoints: OnvifEndpointsKind })
    const instances = world.records.kind(OnvifInstancesKind)
    await instances.put({ id: 'onvif_001', data: PORT_INSTANCE }, { ifRev: 0 })
    const book = new EndpointBook(world.records.kind(OnvifEndpointsKind))
    await book.load()
    const logger = new RecordingLogger()
    const provider = createOnvifExportProvider({
      addonId: 'export-onvif',
      logger,
      listInstances: async () => [{ id: 'onvif_001', body: PORT_INSTANCE }],
      book,
      deviceKnown: async () => false,
      serve: async () => {
        throw new Error('must not serve')
      },
      stop: async () => undefined,
      runtimeStatus: (): InstanceRuntimeStatus => ({ state: 'ok' }),
      addressOf: () => null,
      exposedNameOf: async () => null,
      setExposedName: async () => undefined,
    })
    await expect(
      provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '99' }),
    ).rejects.toThrow(/not a camera|not found/)
    expect(book.get('onvif_001', 99)).toBeUndefined()
    expect(logger.taggedWith(99).length).toBeGreaterThan(0)
  })

  it('reports a named instance status instead of linked when the runtime says so', async () => {
    const { provider } = await boot()
    const status = await provider.getStatus({ instanceId: 'onvif_001' })
    expect(status.linkState).toBe('unlinked')
  })

  it('a read without an instance id covers every enabled instance, not the first only (planning#1454)', async () => {
    const { provider, instances } = await boot()
    await instances.put(
      { id: 'onvif_002', data: { ...PORT_INSTANCE, name: 'Second', basePort: 8200 } },
      { ifRev: 0 },
    )
    await provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '11' })
    await provider.exposeDevice({ instanceId: 'onvif_002', deviceId: '11' })
    await provider.exposeDevice({ instanceId: 'onvif_002', deviceId: '12' })
    const all = await provider.listExposedDevices({})
    expect(all.map((d) => d.deviceId).sort()).toEqual(['11', '12'])
    await expect(provider.getStatus({})).resolves.toMatchObject({
      linkState: 'linked',
      exposedDeviceCount: 2,
    })
    expect(await provider.listExposedDevices({ instanceId: 'onvif_001' })).toHaveLength(1)
  })

  it('a camera held by two instances under different names shows no name in the merged read', async () => {
    const { provider, instances, names } = await boot()
    await instances.put(
      { id: 'onvif_002', data: { ...PORT_INSTANCE, name: 'Second', basePort: 8200 } },
      { ifRev: 0 },
    )
    await provider.exposeDevice({ instanceId: 'onvif_001', deviceId: '11' })
    await provider.exposeDevice({ instanceId: 'onvif_002', deviceId: '11' })
    names.set('onvif_001/11', 'Porch')
    names.set('onvif_002/11', 'Gate')
    expect(await provider.listExposedDevices({})).toEqual([{ deviceId: '11' }])
    names.set('onvif_002/11', 'Porch')
    expect(await provider.listExposedDevices({})).toEqual([
      { deviceId: '11', exposedName: 'Porch' },
    ])
    expect(await provider.listExposedDevices({ instanceId: 'onvif_002' })).toEqual([
      { deviceId: '11', exposedName: 'Porch' },
    ])
  })

  it('a read with no instance at all answers unlinked and empty', async () => {
    const { provider, instances } = await boot()
    await instances.delete('onvif_001')
    await expect(provider.listExposedDevices({})).resolves.toEqual([])
    await expect(provider.getStatus({})).resolves.toMatchObject({
      linkState: 'unlinked',
      exposedDeviceCount: 0,
    })
  })
})
