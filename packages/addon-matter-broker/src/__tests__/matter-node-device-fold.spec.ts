/**
 * planning#1204 P1: a node with ONE lock endpoint declares the fold only when it is certain,
 * and once the fold is applied the node is built as the lock the child was.
 */
import { DeviceType, type DeviceContext, type IDeviceRuntimeState } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { MatterNodeDevice, type MatterEndpointEntry } from '../devices/matter-node-device.js'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { matterNodes } from '../matter-gateway.js'

const BROKER = 'b1'
const NODE = '7'
const LOCK_ENDPOINT: MatterEndpointEntry = {
  endpointId: 1,
  clusterIds: [MatterClusterId.DoorLock],
  deviceTypeIds: [],
  attributes: [],
}
const SWITCH_ENDPOINT: MatterEndpointEntry = {
  endpointId: 2,
  clusterIds: [MatterClusterId.OnOff],
  deviceTypeIds: [],
  attributes: [],
}

afterEach(() => {
  matterNodes.clear()
})

function live(endpoints: readonly MatterEndpointEntry[], online: boolean | null = true): void {
  matterNodes.setNodes(BROKER, [{ nodeId: NODE, label: 'n', online, endpoints }])
}

interface Built {
  readonly device: MatterNodeDevice
  readonly caps: string[]
  readonly providers: Map<string, object>
}

function build(endpoints: readonly MatterEndpointEntry[], fold: boolean): Built {
  const caps: string[] = []
  const providers = new Map<string, object>()
  let runtime: IDeviceRuntimeState | null = null
  const logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  const ctx = {
    id: 31,
    stableId: `matter:${BROKER}:${NODE}`,
    parentDeviceId: null,
    deviceMeta: {
      id: 31,
      stableId: `matter:${BROKER}:${NODE}`,
      addonId: 'matter-broker',
      type: fold ? DeviceType.Lock : DeviceType.Container,
      name: 'node',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
      ...(fold ? { fold: { type: DeviceType.Lock, primaryChildKey: '1', appliedAt: 1 } } : {}),
    },
    persistedConfig: { brokerId: BROKER, nodeId: NODE, endpoints },
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: object) => {
      caps.push(cap.name)
      providers.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger,
    api: { deviceManager: {}, deviceState: { getCapSlice: { query: async () => null } } },
  } as unknown as DeviceContext
  return { device: new MatterNodeDevice(ctx), caps, providers }
}

describe('MatterNodeDevice.getContainerFold', () => {
  it('declares a Lock for a reconciled online node with exactly one lock endpoint', () => {
    live([LOCK_ENDPOINT])
    const { device } = build([LOCK_ENDPOINT], false)
    expect(device.getContainerFold()).toEqual({ type: DeviceType.Lock, primaryChildKey: '1' })
  })

  it('stays a Container with more than one endpoint', () => {
    live([LOCK_ENDPOINT, SWITCH_ENDPOINT])
    const { device } = build([LOCK_ENDPOINT, SWITCH_ENDPOINT], false)
    expect(device.getContainerFold()).toBeNull()
  })

  it('stays a Container when the single endpoint is not a lock', () => {
    live([SWITCH_ENDPOINT])
    const { device } = build([SWITCH_ENDPOINT], false)
    expect(device.getContainerFold()).toBeNull()
  })

  it.each([
    ['offline', false],
    ['not yet read', null],
  ] as const)('stays a Container when the node is %s', (_label, online) => {
    live([LOCK_ENDPOINT], online)
    const { device } = build([LOCK_ENDPOINT], false)
    expect(device.getContainerFold()).toBeNull()
  })

  it('stays a Container when the persisted list is not reconciled with the node', () => {
    live([LOCK_ENDPOINT, SWITCH_ENDPOINT])
    const { device } = build([LOCK_ENDPOINT], false)
    expect(device.getContainerFold()).toBeNull()
  })

  it('stays a Container when the node was never read', () => {
    const { device } = build([LOCK_ENDPOINT], false)
    expect(device.getContainerFold()).toBeNull()
  })
})

describe('a node whose fold was applied', () => {
  it('serves the lock behaviour of the endpoint child', async () => {
    live([LOCK_ENDPOINT])
    const { device, caps, providers } = build([LOCK_ENDPOINT], true)
    await device.onActivate()
    expect(caps).toEqual(expect.arrayContaining(['lock-control', 'lock-credentials']))
    expect(providers.has('network-link')).toBe(true)
    matterNodes.recordAttribute(BROKER, {
      nodeId: NODE,
      endpointId: 1,
      clusterId: MatterClusterId.DoorLock,
      attributeId: MatterAttributeId.LockState,
      value: 1,
    })
    expect(device.runtimeState.getCapState<{ state: string }>('lock-control')?.state).toBe('locked')
    expect(device.online).toBe(true)
  })

  it('a node that is not folded registers no lock behaviour', async () => {
    live([LOCK_ENDPOINT])
    const { device, caps } = build([LOCK_ENDPOINT], false)
    await device.onActivate()
    expect(caps).not.toContain('lock-control')
  })
})
