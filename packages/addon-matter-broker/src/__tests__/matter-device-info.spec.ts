/**
 * BasicInformation of a node (an Aqara U200) lands on the node's device metadata, under the keys
 * every provider uses, and the battery voltage lands on the battery slice in volts.
 */
import type { DeviceContext, IDeviceRuntimeState } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MatterNodeDevice } from '../devices/matter-node-device.js'
import { decodeMatterAttribute, MatterAttributeId } from '../matter-attr-decode.js'
import { basicInformationMetadata } from '../matter-basic-information.js'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import { matterNodes } from '../matter-gateway.js'

const BROKER = 'b1'
const NODE = '1'
const DEVICE_ID = 6017

/** What the U200 reports on endpoint 0 (HA: firmware 085, hardware 1.0.0.0, serial 54EF…). */
const U200_BASIC: Readonly<Record<number, unknown>> = {
  1: 'Aqara',
  3: 'Aqara Smart Lock U200',
  8: '1.0.0.0',
  9: 85,
  10: '085',
  15: '54EF441000E634A3',
}

function put(attributeId: number, value: unknown): void {
  matterNodes.recordAttribute(BROKER, {
    nodeId: NODE,
    endpointId: 0,
    clusterId: MatterClusterId.BasicInformation,
    attributeId,
    value,
  })
}

interface Warning {
  readonly message: string
  readonly tags: unknown
}

function nodeDevice(
  patches: Array<Record<string, unknown>>,
  options: {
    readonly withoutDeviceManager?: boolean
    readonly warnings?: Warning[]
  } = {},
): MatterNodeDevice {
  const logger = {
    debug: () => {},
    info: () => {},
    warn: (message: string, extra?: { tags?: unknown }) => {
      options.warnings?.push({ message, tags: extra?.tags })
    },
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: DEVICE_ID,
    stableId: `matter:${BROKER}:${NODE}`,
    parentDeviceId: null,
    deviceMeta: {
      id: DEVICE_ID,
      stableId: `matter:${BROKER}:${NODE}`,
      addonId: 'matter-broker',
      type: 'container',
      name: 'node',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: { brokerId: BROKER, nodeId: NODE },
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
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }) => {
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger,
    api: {
      deviceManager: options.withoutDeviceManager
        ? undefined
        : {
            setMetadata: {
              mutate: async (input: { patch: Record<string, unknown> }) => {
                // the base device also writes its sourceInfo through here: not device info
                if (!('sourceInfo' in input.patch)) patches.push(input.patch)
              },
            },
          },
      deviceState: { getCapSlice: { query: async () => null } },
    },
  } as unknown as DeviceContext
  return new MatterNodeDevice(ctx)
}

describe('BasicInformation → device metadata', () => {
  beforeEach(() => matterNodes.clear())
  afterEach(() => matterNodes.clear())

  it('maps vendor, product, serial, firmware and hardware to the conventional keys', () => {
    expect(basicInformationMetadata((id) => U200_BASIC[id])).toEqual({
      manufacturer: 'Aqara',
      model: 'Aqara Smart Lock U200',
      serialNumber: '54EF441000E634A3',
      firmware: '085',
      hardware: '1.0.0.0',
    })
  })

  it('falls back to the numeric version and leaves out what was not reported', () => {
    expect(basicInformationMetadata((id) => ({ 9: 85 })[id])).toEqual({
      firmware: '85',
    })
  })

  it('writes the node device metadata on activate and again when a report changes it', async () => {
    for (const [id, value] of Object.entries(U200_BASIC)) put(Number(id), value)
    const patches: Array<Record<string, unknown>> = []
    const device = nodeDevice(patches)
    await device.onActivate()
    await Promise.resolve()
    expect(patches).toHaveLength(1)
    expect(patches[0]).toMatchObject({
      firmware: '085',
      serialNumber: '54EF441000E634A3',
    })

    put(10, '086')
    await new Promise((r) => setTimeout(r, 0))
    expect(patches.at(-1)).toMatchObject({ firmware: '086' })
    // the same report again changes nothing
    put(10, '086')
    await new Promise((r) => setTimeout(r, 0))
    expect(patches).toHaveLength(2)
    await device.removeDevice()
  })

  it('logs the drop, per device, when the context has no deviceManager', async () => {
    for (const [id, value] of Object.entries(U200_BASIC)) put(Number(id), value)
    const warnings: Warning[] = []
    const device = nodeDevice([], { withoutDeviceManager: true, warnings })
    await device.onActivate()
    await Promise.resolve()
    expect(warnings.some((w) => /dropped/.test(w.message))).toBe(true)
    expect(warnings.find((w) => /dropped/.test(w.message))?.tags).toEqual({
      deviceId: DEVICE_ID,
    })
    await device.removeDevice()
  })

  it('writes nothing for a node that reported no BasicInformation', async () => {
    const patches: Array<Record<string, unknown>> = []
    const device = nodeDevice(patches)
    await device.onActivate()
    await Promise.resolve()
    expect(patches).toEqual([])
    await device.removeDevice()
  })
})

describe('PowerSource.BatVoltage', () => {
  it('decodes millivolts to volts on the battery cap', () => {
    const decoded = decodeMatterAttribute({
      clusterId: MatterClusterId.PowerSource,
      attributeId: MatterAttributeId.BatVoltage,
      value: 7400,
      at: 1000,
    })
    expect(decoded?.cap).toBe('battery')
    expect(decoded?.patch).toEqual({ voltage: 7.4, lastUpdated: 1000 })
  })
})
