/**
 * The weather station and its children at device level: the station carries the battery of its main
 * hardware, a child of that hardware does not repeat it, and a child the slice replaces is only
 * given up once the slice carries its reading.
 */
import type { Sensor } from '@apocaliss92/nodewitt'
import {
  type BatteryStatus,
  type CapabilityDefinition,
  type DeviceContext,
  DeviceType,
  type IDeviceRuntimeState,
  type IScopedLogger,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EcowittContainerDevice } from '../devices/ecowitt-container-device.js'
import { EcowittSensorDevice } from '../devices/ecowitt-sensor-device.js'
import { ecowittFacades } from '../ecowitt-gateway.js'

const GW = 'gw'

function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

function rig(type: DeviceType, config: Record<string, unknown>) {
  let runtime: IDeviceRuntimeState | null = null
  const caps: string[] = []
  const retracted: string[] = []
  // A DeviceContext is the kernel's own object; the spec supplies only what the device reads.
  const ctx = {
    id: 295,
    stableId: 'ecowitt:gw:device',
    parentDeviceId: null,
    deviceMeta: {
      type,
      name: 'Device',
      location: null,
      disabled: false,
      addonId: 'provider-ecowitt',
      metadata: {},
    },
    persistedConfig: { gatewayId: GW, ...config },
    initialRuntimeState: {},
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: CapabilityDefinition) => {
      caps.push(cap.name)
      if (cap.runtimeState !== undefined) runtime?.installCapSchema(cap.name, cap.runtimeState)
    },
    unregisterNativeCap: (name: string) => {
      retracted.push(name)
    },
    api: {},
    logger: silentLogger(),
  } as unknown as DeviceContext
  return {
    ctx,
    caps,
    retracted,
    battery: () => runtime?.getCapState<BatteryStatus>('battery'),
  }
}

const reading = (id: string, patch: Partial<Sensor> = {}): Sensor => ({
  id,
  category: 'weather-station',
  quantity: 'temperature',
  value: 20,
  unit: '°C',
  raw: '20',
  lastUpdated: 1_000,
  ...patch,
})
const solar = (patch: Partial<Sensor> = {}): Sensor =>
  reading('8E:0x15', { quantity: 'irradiance', value: 300, unit: 'W/m²', ...patch })

let live: readonly Sensor[] = []
beforeEach(() => {
  live = []
  vi.spyOn(ecowittFacades, 'getSensors').mockImplementation(() => live)
})
afterEach(() => vi.restoreAllMocks())

const STATION = {
  deviceGroup: 'weather-station',
  sensors: [
    { sensorId: '8E:0x02', quantity: 'temperature' },
    { sensorId: '8E:0x15', quantity: 'irradiance' },
  ],
}

async function station() {
  const r = rig(DeviceType.WeatherStation, STATION)
  const device = new EcowittContainerDevice(r.ctx)
  await device.onActivate()
  return { ...r, device }
}

async function child(sensorId: string, quantity: string) {
  const r = rig(DeviceType.Sensor, { sensorId, quantity })
  await new EcowittSensorDevice(r.ctx).onActivate()
  return r
}

describe('the battery of the weather station', () => {
  it('a percent battery fills the level', async () => {
    live = [reading('8E:0x02', { battery: 80, batteryUnit: '%' })]
    expect((await station()).battery()).toMatchObject({ level: 80, charging: 'none' })
  })

  it('a voltage battery fills the voltage and leaves the level unknown', async () => {
    live = [reading('8E:0x02', { battery: 2.7, batteryUnit: 'V' })]
    expect((await station()).battery()).toMatchObject({ level: null, voltage: 2.7 })
  })

  it('a battery that never reported a value is unknown, not 0', async () => {
    live = [reading('8E:0x02', { batteryUnit: '%' })]
    expect((await station()).battery()).toMatchObject({ level: null, charging: 'unknown' })
  })

  it('hardware with no battery gives the station none', async () => {
    live = [reading('8E:0x02')]
    expect((await station()).caps).not.toContain('battery')
  })

  it('a station restored before the first poll gets it from the first poll', async () => {
    const r = await station()
    expect(r.caps).not.toContain('battery')
    live = [reading('8E:0x02', { battery: 60, batteryUnit: '%' })]
    ecowittFacades.emitSnapshot(GW)
    expect(r.battery()?.level).toBe(60)
    ecowittFacades.emitSnapshot(GW)
    expect(r.caps.filter((name) => name === 'battery')).toHaveLength(1)
  })

  it('of two pieces of hardware, the one with the outdoor temperature gives it', async () => {
    live = [
      reading('W5:0x0B', { quantity: 'wind_speed', unit: 'm/s', battery: 20, batteryUnit: '%' }),
      reading('8E:0x02', { battery: 90, batteryUnit: '%' }),
    ]
    expect((await station()).battery()?.level).toBe(90)
  })
})

describe('the battery of a sensor child', () => {
  const main = reading('8E:0x02', { battery: 90, batteryUnit: '%' })

  it('is not registered for the station main hardware, and an older binding is taken back', async () => {
    live = [main, reading('8E:0x16', { quantity: 'irradiance', battery: 90, batteryUnit: '%' })]
    const r = await child('8E:0x16', 'irradiance')
    expect(r.caps).not.toContain('battery')
    expect(r.retracted).toEqual(['battery'])
  })

  it('is kept for other hardware', async () => {
    live = [
      main,
      reading('W5:0x16', { quantity: 'irradiance', battery: 20, batteryUnit: '%' }),
      reading('8E:lightning_num', {
        category: 'external',
        quantity: 'lightning_count',
        unit: '',
        battery: 40,
        batteryUnit: '%',
      }),
    ]
    expect((await child('W5:0x16', 'irradiance')).battery()?.level).toBe(20)
    // A gateway can give two pieces of hardware the same short id: the group tells them apart.
    expect((await child('8E:lightning_num', 'lightning_count')).battery()?.level).toBe(40)
  })
})

describe('the children of the weather station', () => {
  it('there is none once the slice carries every reading', async () => {
    const { device } = await station()
    live = [reading('8E:0x02'), solar()]
    expect(device.getAccessoryChildren()).toEqual([])
  })

  it.each([
    ['no poll answered', []],
    ['the poll left the light out', [reading('8E:0x02')]],
    ['the light has no value', [reading('8E:0x02'), solar({ value: Number.NaN })]],
  ])('%s: the list is not complete, so nothing is pruned', async (_name, sensors) => {
    const { device } = await station()
    live = sensors
    expect(device.getAccessoryChildren()).toMatchObject({ kind: 'unknown', known: [] })
  })

  it('a replaced child is still to be retired: the kernel is not told the list is complete', async () => {
    const { device } = await station()
    live = [reading('8E:0x02'), solar()]
    ecowittFacades.holdChildren(GW)
    expect(device.getAccessoryChildren()).toMatchObject({ kind: 'unknown', known: [] })
    ecowittFacades.releaseChildren(GW)
    expect(device.getAccessoryChildren()).toEqual([])
  })
})
