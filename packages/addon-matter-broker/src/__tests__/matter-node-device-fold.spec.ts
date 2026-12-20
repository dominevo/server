/**
 * planning#1204 P1: a node with ONE lock endpoint declares the fold only when it is certain,
 * and once the fold is applied the node is built as the lock the child was.
 */
import { DeviceType, type IDeviceRuntimeState } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { MatterNodeDevice, type MatterEndpointEntry } from '../devices/matter-node-device.js'
import { MatterAttributeId } from '../matter-attr-decode.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { matterNodes } from '../matter-gateway.js'
import { fakeDeviceContext } from './fake-device-context.js'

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
  readonly warnings: Array<{ message: string; tags: unknown }>
}

function build(
  endpoints: readonly MatterEndpointEntry[],
  fold: boolean,
  primaryChildKey = '1',
): Built {
  const caps: string[] = []
  const providers = new Map<string, object>()
  const warnings: Array<{ message: string; tags: unknown }> = []
  let runtime: IDeviceRuntimeState | null = null
  const ctx = fakeDeviceContext({
    id: 31,
    stableId: `matter:${BROKER}:${NODE}`,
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
      ...(fold ? { fold: { type: DeviceType.Lock, primaryChildKey, appliedAt: 1 } } : {}),
    },
    persistedConfig: { brokerId: BROKER, nodeId: NODE, endpoints },
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap, provider) => {
      caps.push(cap.name)
      providers.set(cap.name, provider)
      if (cap.runtimeState !== undefined && runtime !== null) {
        runtime.installCapSchema(cap.name, cap.runtimeState)
      }
    },
    warnings,
  })
  return { device: new MatterNodeDevice(ctx), caps, providers, warnings }
}

describe('MatterNodeDevice.getContainerFold', () => {
  it('declares a Lock for a reconciled online node with exactly one lock endpoint', () => {
    live([LOCK_ENDPOINT])
    const { device } = build([LOCK_ENDPOINT], false)
    expect(device.getContainerFold()).toEqual({
      type: DeviceType.Lock,
      primaryChildKey: '1',
    })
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

  it('keeps serving the absorbed lock when a second endpoint appears after the fold', async () => {
    live([LOCK_ENDPOINT, SWITCH_ENDPOINT])
    const { device, caps } = build([LOCK_ENDPOINT, SWITCH_ENDPOINT], true)
    await device.onActivate()
    expect(caps).toContain('lock-control')
    // The node no longer declares a fold (not exactly one lock), which never undoes one applied.
    expect(device.getContainerFold()).toBeNull()
  })

  it('mounts the lock of the STORED key, not of whichever endpoint is first', async () => {
    const otherLock: MatterEndpointEntry = { ...LOCK_ENDPOINT, endpointId: 5 }
    live([otherLock, LOCK_ENDPOINT])
    const { device, caps } = build([otherLock, LOCK_ENDPOINT], true, '1')
    await device.onActivate()
    expect(caps).toContain('lock-control')
    matterNodes.recordAttribute(BROKER, {
      nodeId: NODE,
      endpointId: 5,
      clusterId: MatterClusterId.DoorLock,
      attributeId: MatterAttributeId.LockState,
      value: 1,
    })
    expect(device.runtimeState.getCapState<{ state: string }>('lock-control')?.state).not.toBe(
      'locked',
    )
  })

  it('reports itself unavailable, with a tagged warn, when the absorbed endpoint vanished', async () => {
    live([SWITCH_ENDPOINT])
    const { device, caps, warnings } = build([SWITCH_ENDPOINT], true)
    await device.onActivate()
    expect(caps).not.toContain('lock-control')
    expect(device.online).toBe(false)
    expect(warnings.map((w) => w.tags)).toContainEqual({ deviceId: 31 })
    // A node presence event must not make a lock-less Lock look available.
    matterNodes.setNodes(BROKER, [
      { nodeId: NODE, label: 'n', online: true, endpoints: [SWITCH_ENDPOINT] },
    ])
    expect(device.online).toBe(false)
  })
})
