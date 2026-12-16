import { type DeviceContext, DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { MatterEndpointDevice } from '../devices/matter-endpoint-device.js'
import { MatterNodeDevice } from '../devices/matter-node-device.js'
import { matterNodes } from '../matter-gateway.js'
import { activeEndpoint, FIXTURE_DEVICE_ID, type LogLine } from './matter-device-fixture.js'

type Status = { online: boolean; unknown?: true }

afterEach(() => {
  matterNodes.clear()
})

function snapshot(online: boolean | null) {
  return { nodeId: '1', label: 'node', online, endpoints: [] }
}

/** A node device over a minimal kernel-boundary fake; the cast lives here only. */
function nodeContext(logs: LogLine[]): DeviceContext {
  const logger = {
    debug: () => {},
    info: (message: string, ctx?: { tags?: unknown; meta?: unknown }) => {
      logs.push({ level: 'info', message, tags: ctx?.tags, meta: ctx?.meta })
    },
    warn: () => {},
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  let runtime: IDeviceRuntimeState | null = null
  return {
    id: FIXTURE_DEVICE_ID,
    stableId: 'matter:b1:1',
    parentDeviceId: null,
    deviceMeta: {
      id: FIXTURE_DEVICE_ID,
      stableId: 'matter:b1:1',
      addonId: 'matter-broker',
      type: DeviceType.Container,
      name: 'node',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: { brokerId: 'b1', nodeId: '1' },
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger,
    api: { deviceState: { getCapSlice: { query: async () => null } }, deviceManager: {} },
  } as unknown as DeviceContext
}

describe('a node that comes online between construction and activate (planning#1303)', () => {
  it('the node device is online right after activate, with no further setNodes', async () => {
    matterNodes.setNodes('b1', [snapshot(false)])
    const logs: LogLine[] = []
    const device = new MatterNodeDevice(nodeContext(logs))
    expect(device.online).toBe(false)

    // The presence event fires here with no listener registered yet.
    matterNodes.setNodes('b1', [snapshot(true)])
    expect(device.online).toBe(false)

    await device.onActivate()
    expect(device.online).toBe(true)
    expect(logs.filter((l) => l.message.includes('replayed'))).toHaveLength(1)
    expect(logs.find((l) => l.message.includes('replayed'))?.tags).toEqual({
      deviceId: FIXTURE_DEVICE_ID,
    })
  })

  it('the node device logs nothing when the replay changes nothing', async () => {
    matterNodes.setNodes('b1', [snapshot(true)])
    const logs: LogLine[] = []
    const device = new MatterNodeDevice(nodeContext(logs))
    await device.onActivate()
    expect(device.online).toBe(true)
    expect(logs.filter((l) => l.message.includes('replayed'))).toHaveLength(0)
  })

  it('a non-lock endpoint device is online right after activate', async () => {
    matterNodes.setNodes('b1', [snapshot(false)])
    const fx = await activeEndpoint({
      type: DeviceType.Sensor,
      capabilities: ['air-quality-sensor'],
      build: (ctx) => {
        const device = new MatterEndpointDevice(ctx)
        matterNodes.setNodes('b1', [snapshot(true)])
        return device
      },
    })
    expect(fx.device.online).toBe(true)
    expect(fx.device.runtimeState.getCapState<Status>('device-status')).toMatchObject({
      online: true,
    })
    const line = fx.logs.find((l) => l.message.includes('replayed'))
    expect(line?.tags).toEqual({ deviceId: FIXTURE_DEVICE_ID })
  })

  it('a lock endpoint keeps its LockState gate: online replays as the presumption, not a bare true', async () => {
    matterNodes.setNodes('b1', [snapshot(false)])
    const fx = await activeEndpoint({
      type: DeviceType.Lock,
      capabilities: ['lock-control'],
      build: (ctx) => {
        const device = new MatterEndpointDevice(ctx)
        matterNodes.setNodes('b1', [snapshot(true)])
        return device
      },
    })
    const status = fx.device.runtimeState.getCapState<Status>('device-status')
    expect(status?.unknown).toBe(true)
  })
})
