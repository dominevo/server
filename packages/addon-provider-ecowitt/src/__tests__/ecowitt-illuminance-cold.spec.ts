/**
 * The derived illuminance child must never publish a lux it did not measure. Before the
 * gateway's first snapshot (a restart of the addon or of the client) the child has no
 * sensor to read: the cold slice used to say 0 lx, which the daylight authority read as
 * night in full daylight (planning#1041).
 */
import type { Sensor } from '@apocaliss92/nodewitt'
import {
  type CapabilityDefinition,
  type DeviceContext,
  DeviceType,
  type IDeviceRuntimeState,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EcowittSensorDevice } from '../devices/ecowitt-sensor-device.js'
import { ecowittFacades } from '../ecowitt-gateway.js'

interface LogLine {
  readonly msg: string
  readonly deviceId: unknown
}

type LuxSlice = {
  readonly illuminance: number | null
  readonly lastFetchedAt: number
}

function recordingLogger(lines: LogLine[]): IScopedLogger {
  const push = (msg: string, ctx?: { tags?: Record<string, unknown> }): void => {
    lines.push({ msg, deviceId: ctx?.tags?.['deviceId'] })
  }
  const logger: IScopedLogger = {
    debug: push,
    info: push,
    warn: push,
    error: push,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

interface Rig {
  readonly device: EcowittSensorDevice
  readonly lines: LogLine[]
  readonly slice: () => LuxSlice | undefined
}

function rig(): Rig {
  const lines: LogLine[] = []
  let runtime: IDeviceRuntimeState | null = null
  // A DeviceContext is the kernel's own object; the spec supplies only what the device reads.
  const ctx = {
    id: 295,
    stableId: 'ecowitt:gw:0x15:illuminance',
    parentDeviceId: null,
    deviceMeta: {
      type: DeviceType.Sensor,
      name: 'Illuminance',
      location: null,
      disabled: false,
      addonId: 'provider-ecowitt',
      metadata: {},
    },
    persistedConfig: { sensorId: 'gateway:0x15', gatewayId: 'gw', quantity: 'illuminance' },
    initialRuntimeState: {},
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: CapabilityDefinition) => {
      if (cap.runtimeState !== undefined && runtime !== null) {
        runtime.installCapSchema(cap.name, cap.runtimeState)
      }
    },
    api: {},
    logger: recordingLogger(lines),
  } as unknown as DeviceContext
  const device = new EcowittSensorDevice(ctx)
  return {
    device,
    lines,
    slice: () => runtime?.getCapState<LuxSlice>('ambient-light-sensor') ?? undefined,
  }
}

const SOLAR: Sensor = {
  id: 'gateway:0x15',
  category: 'gateway',
  quantity: 'irradiance',
  value: 1.7,
  unit: 'W/m²',
  raw: '1.7 W/m²',
  lastUpdated: 1_000,
}

describe('EcowittSensorDevice illuminance child', () => {
  afterEach(() => vi.restoreAllMocks())

  it('before the first snapshot the slice reads NO value, never 0 lx', async () => {
    vi.spyOn(ecowittFacades, 'getSensor').mockReturnValue(null)
    const { device, slice, lines } = rig()
    await device.onActivate()
    expect(slice()?.illuminance).toBeNull()
    expect(lines.some((l) => l.msg.includes('illuminance') && l.deviceId === 295)).toBe(true)
  })

  it('a missing sensor after a real value keeps the previous lux', async () => {
    const spy = vi.spyOn(ecowittFacades, 'getSensor').mockReturnValue(SOLAR)
    const { device, slice } = rig()
    await device.onActivate()
    expect(slice()?.illuminance).toBeCloseTo(1.7 * 126.7)
    spy.mockReturnValue(null)
    ecowittFacades.emitSnapshot('gw')
    expect(slice()?.illuminance).toBeCloseTo(1.7 * 126.7)
  })

  it('logs the missing reading once, and once when it returns', async () => {
    const spy = vi.spyOn(ecowittFacades, 'getSensor').mockReturnValue(null)
    const { device, lines } = rig()
    await device.onActivate()
    ecowittFacades.emitSnapshot('gw')
    ecowittFacades.emitSnapshot('gw')
    expect(lines.filter((l) => l.msg.includes('missing'))).toHaveLength(1)
    spy.mockReturnValue(SOLAR)
    ecowittFacades.emitSnapshot('gw')
    ecowittFacades.emitSnapshot('gw')
    expect(lines.filter((l) => l.msg.includes('back') && l.deviceId === 295)).toHaveLength(1)
  })
})
