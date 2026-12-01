/** A Matter node device serves `network-link` from what the fabric already cached (planning#856). */
import type { DeviceContext, IDeviceRuntimeState, NetworkLinkStatus } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MatterNodeDevice } from '../devices/matter-node-device.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { matterNodes } from '../matter-gateway.js'
import { matterMesh } from '../matter-mesh.js'

const BROKER = 'b1'
const THREAD = MatterClusterId.ThreadNetworkDiagnostics
const GENERAL = MatterClusterId.GeneralDiagnostics
const WIFI = MatterClusterId.WiFiNetworkDiagnostics

const PARENT_EXT = 0xaaaa000000000001n
const CHILD_EXT = 0xbbbb000000000002n
const PARENT_DEVICE_ID = 21
const CHILD_DEVICE_ID = 22
const WIFI_DEVICE_ID = 23

interface Harness {
  readonly registered: Map<string, object>
  readonly slices: Map<string, unknown>
  readonly device: MatterNodeDevice
}

function build(deviceId: number, nodeId: string): Harness {
  const registered = new Map<string, object>()
  const slices = new Map<string, unknown>()
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: deviceId,
    stableId: `matter:${BROKER}:${nodeId}`,
    parentDeviceId: null,
    deviceMeta: {
      id: deviceId,
      stableId: `matter:${BROKER}:${nodeId}`,
      addonId: 'matter-broker',
      type: 'container',
      name: 'node',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: { brokerId: BROKER, nodeId },
    initialRuntimeState: {},
    eventBus: {
      emit: () => {},
      subscribe: () => () => {},
      getRecent: () => [],
    },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: object) => {
      registered.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child: () => ctx.logger,
      withTags: () => ctx.logger,
    },
    api: {
      deviceManager: {},
      deviceState: { getCapSlice: { query: async () => null } },
    },
  } as unknown as DeviceContext
  const device = new MatterNodeDevice(ctx)
  return { registered, slices, device }
}

function put(nodeId: string, clusterId: number, attributeId: number, value: unknown): void {
  matterNodes.recordAttribute(BROKER, {
    nodeId,
    endpointId: 0,
    clusterId,
    attributeId,
    value,
  })
}

async function statusOf(h: Harness): Promise<NetworkLinkStatus> {
  const provider = h.registered.get('network-link')
  if (provider === undefined) throw new Error('network-link was not registered')
  const getStatus = Reflect.get(provider, 'getStatus')
  if (typeof getStatus !== 'function') throw new Error('network-link has no getStatus')
  return Reflect.apply(getStatus, provider, [{ deviceId: 0 }])
}

describe('MatterNodeDevice network-link', () => {
  beforeEach(() => {
    const ep = [{ endpointId: 0, clusterIds: [] }]
    matterNodes.setNodes(BROKER, [
      { nodeId: 'parent', label: 'Router', online: true, endpoints: ep },
      { nodeId: 'child', label: 'Sensor', online: true, endpoints: ep },
      { nodeId: 'wifi', label: 'Plug', online: true, endpoints: ep },
    ])
    matterNodes.bindDevice('parent', PARENT_DEVICE_ID)
    matterNodes.bindDevice('child', CHILD_DEVICE_ID)
    matterNodes.bindDevice('wifi', WIFI_DEVICE_ID)
    // The router: Thread interface address + role router.
    put('parent', GENERAL, 0, [{ type: 4, hardwareAddress: PARENT_EXT }])
    put('parent', THREAD, 1, 5)
    // The sleepy child: its neighbour table lists the router (best LQI) and a foreign peer.
    put('child', GENERAL, 0, [{ type: 4, hardwareAddress: CHILD_EXT }])
    put('child', THREAD, 1, 2)
    put('child', THREAD, 7, [
      {
        extAddress: 0xcccc000000000003n,
        rloc16: 0x0800,
        lqi: 90,
        averageRssi: -90,
        lastRssi: -90,
        isChild: false,
        fullThreadDevice: true,
      },
      {
        extAddress: PARENT_EXT,
        rloc16: 0x0400,
        lqi: 204,
        averageRssi: -60,
        lastRssi: -61,
        isChild: false,
        fullThreadDevice: true,
      },
    ])
    // The Wi-Fi plug.
    put('wifi', GENERAL, 0, [{ type: 1, hardwareAddress: 1n }])
    put('wifi', WIFI, 4, -75)
  })
  afterEach(() => {
    matterMesh.detach()
    matterNodes.clear()
  })

  it('a Thread end device reports its type, lqi, signal and the PARENT device id', async () => {
    const h = build(CHILD_DEVICE_ID, 'child')
    const s = await statusOf(h)
    expect(s).toMatchObject({
      type: 'thread',
      lqi: 204,
      signal: 80,
      rssi: -60,
      parentDeviceId: PARENT_DEVICE_ID,
    })
  })

  it('a parent that is no commissioned node is null, never 0', async () => {
    matterNodes.clear()
    matterNodes.setNodes(BROKER, [
      {
        nodeId: 'child',
        label: 'Sensor',
        online: true,
        endpoints: [{ endpointId: 0, clusterIds: [] }],
      },
    ])
    matterNodes.bindDevice('child', CHILD_DEVICE_ID)
    put('child', GENERAL, 0, [{ type: 4, hardwareAddress: CHILD_EXT }])
    put('child', THREAD, 1, 3)
    put('child', THREAD, 7, [
      {
        extAddress: PARENT_EXT,
        rloc16: 1,
        lqi: 100,
        isChild: false,
        fullThreadDevice: true,
      },
    ])
    const s = await statusOf(build(CHILD_DEVICE_ID, 'child'))
    expect(s.parentDeviceId).toBeNull()
    expect(s.lqi).toBe(100)
  })

  it('a Wi-Fi node reports wifi with its rssi', async () => {
    const s = await statusOf(build(WIFI_DEVICE_ID, 'wifi'))
    expect(s).toMatchObject({ type: 'wifi', rssi: -75, signal: 50 })
  })

  it('the slice follows a later report of the node (no extra read)', async () => {
    const h = build(WIFI_DEVICE_ID, 'wifi')
    await h.device.onActivate()
    put('wifi', WIFI, 4, -55)
    await Promise.resolve()
    const slice = h.device.runtimeState.getCapState<NetworkLinkStatus>('network-link')
    expect(slice).toMatchObject({ type: 'wifi', rssi: -55, signal: 90 })
  })

  it('a burst of reports decodes the fabric ONCE for every bound node, not once per node', async () => {
    const a = build(CHILD_DEVICE_ID, 'child')
    const b = build(PARENT_DEVICE_ID, 'parent')
    const c = build(WIFI_DEVICE_ID, 'wifi')
    await Promise.all([a.device.onActivate(), b.device.onActivate(), c.device.onActivate()])
    const decodes = vi.spyOn(matterNodes, 'cachedAttributesOf')
    put('wifi', WIFI, 4, -55)
    put('parent', THREAD, 1, 5)
    put('child', THREAD, 1, 2)
    await Promise.resolve()
    // One pass over the three nodes of the fabric = three cache reads, however many nodes listen.
    expect(decodes).toHaveBeenCalledTimes(3)
    expect(c.device.runtimeState.getCapState('network-link')).toMatchObject({ rssi: -55 })
  })
})
