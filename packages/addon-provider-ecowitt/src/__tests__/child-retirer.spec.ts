/**
 * Retiring a sensor child the station replaced (planning#1735). The saved day and night setting can
 * name the light child: it moves to the station first, and a child that cannot be let go stays.
 */
import type { Ecowitt, Sensor } from '@apocaliss92/nodewitt'
import { type DaylightSettings, DeviceType, type IScopedLogger } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EcowittChildRetirer } from '../ecowitt-child-retirer.js'
import type { DuplicateScanRow } from '../ecowitt-duplicate-sensors.js'
import { ecowittFacades } from '../ecowitt-gateway.js'

const GW = 'ecowitt:int-1'
const STATION = 295
const LIGHT = 4000
const WIND = 4001

const NIGHT: DaylightSettings = {
  source: 'sensor',
  deviceId: LIGHT,
  cap: 'ambient-light-sensor',
  fieldPath: 'illuminance',
  darkBelow: 12,
  hysteresis: 7,
  minDwellMin: 9,
}

const child = (id: number, sensorId: string, quantity: string): DuplicateScanRow => ({
  id,
  type: DeviceType.Sensor,
  parentDeviceId: STATION,
  config: { gatewayId: GW, sensorId, quantity },
})
const ROWS: readonly DuplicateScanRow[] = [
  {
    id: STATION,
    type: DeviceType.WeatherStation,
    parentDeviceId: null,
    config: { gatewayId: GW, deviceGroup: 'weather-station' },
  },
  child(LIGHT, '8E:0x15', 'illuminance'),
  child(WIND, '8E:0x04', 'temperature'),
]

const reading = (id: string, quantity: Sensor['quantity'], unit: string): Sensor => ({
  id,
  category: 'weather-station',
  quantity,
  value: 5,
  unit,
  raw: '5',
  lastUpdated: 1_000,
})
const LIVE = [reading('8E:0x15', 'irradiance', 'W/m2'), reading('8E:0x04', 'temperature', '°C')]

interface Line {
  readonly level: string
  readonly message: string
  readonly deviceId: unknown
}

function rig(settings: DaylightSettings) {
  const world = {
    settings,
    readFails: false,
    moveFails: false,
    removeFails: false,
    steps: [] as string[],
    lines: [] as Line[],
  }
  const line =
    (level: string): IScopedLogger['info'] =>
    (message, extra) => {
      world.lines.push({ level, message, deviceId: extra?.tags?.['deviceId'] })
    }
  const logger: IScopedLogger = {
    debug: line('debug'),
    info: line('info'),
    warn: line('warn'),
    error: line('error'),
    child: () => logger,
    withTags: () => logger,
  }
  const retirer = new EcowittChildRetirer({
    logger,
    devices: () => [],
    savedRows: () => ROWS,
    loadConfig: async () => ({}),
    remove: async (id) => {
      if (world.removeFails) throw new Error('store busy')
      world.steps.push(`remove ${id}`)
    },
    daylight: {
      getSettings: async () => {
        if (world.readFails) throw new Error('no provider')
        return world.settings
      },
      setSettings: async (next) => {
        if (world.moveFails) throw new Error('refused')
        world.steps.push('move')
        world.settings = next
      },
    },
  })
  const kept = (id: number): readonly Line[] =>
    world.lines.filter((l) => l.level === 'warn' && l.deviceId === id)
  return { world, retirer, kept }
}

let live: readonly Sensor[] = []
beforeEach(() => {
  live = LIVE
  const facade: Pick<Ecowitt, 'getSensors'> = { getSensors: () => [...live] }
  vi.spyOn(ecowittFacades, 'getSensors').mockImplementation(() => facade.getSensors())
})
afterEach(() => {
  vi.restoreAllMocks()
  ecowittFacades.clear()
})

describe('a day and night setting that names the retired light sensor', () => {
  it('moves to the light level of the station, rule unchanged, before the child goes', async () => {
    const { world, retirer } = rig(NIGHT)
    await retirer.scan(GW)
    expect(world.settings).toEqual({
      ...NIGHT,
      deviceId: STATION,
      cap: 'weather-station',
      fieldPath: 'illuminance',
    })
    expect(world.steps).toEqual(['move', `remove ${LIGHT}`, `remove ${WIND}`])
    expect(retirer.due(GW, LIVE)).toBe(false)
  })

  it.each([
    ['the sun is the source', { source: 'sun' } as const],
    ['it names another device', { ...NIGHT, deviceId: 7 } as const],
  ])('%s: it is not touched, and the children go', async (_name, settings) => {
    const { world, retirer } = rig(settings)
    await retirer.scan(GW)
    expect(world.steps).toEqual([`remove ${LIGHT}`, `remove ${WIND}`])
    expect(world.settings).toEqual(settings)
  })

  it('that cannot be moved keeps the child, says so once, and is tried again', async () => {
    const { world, retirer, kept } = rig(NIGHT)
    world.moveFails = true
    await retirer.scan(GW)
    expect(world.steps).toEqual([`remove ${WIND}`])
    expect(retirer.due(GW, LIVE)).toBe(true)
    await retirer.scan(GW)
    expect(kept(LIGHT)).toHaveLength(1)
    world.moveFails = false
    await retirer.scan(GW)
    expect(world.steps).toEqual([`remove ${WIND}`, 'move', `remove ${LIGHT}`])
    expect(retirer.due(GW, LIVE)).toBe(false)
  })

  it('that cannot be read keeps every child: any of them may be the one it names', async () => {
    const { world, retirer, kept } = rig(NIGHT)
    world.readFails = true
    await retirer.scan(GW)
    expect(world.steps).toEqual([])
    expect(kept(LIGHT)).toHaveLength(1)
    expect(kept(WIND)).toHaveLength(1)
    expect(retirer.due(GW, LIVE)).toBe(true)
  })

  it('that reads something the station does not replace keeps the child', async () => {
    const other: DaylightSettings = { ...NIGHT, deviceId: WIND, cap: 'temperature-sensor' }
    const { world, retirer, kept } = rig(other)
    await retirer.scan(GW)
    expect(world.steps).toEqual([`remove ${LIGHT}`])
    expect(world.settings).toEqual(other)
    expect(kept(WIND)).toHaveLength(1)
  })
})

describe('the hold on the children of a gateway', () => {
  it('starts before the restore and ends when the last one is gone', async () => {
    const { world, retirer } = rig(NIGHT)
    retirer.holdSaved()
    expect(ecowittFacades.childrenHeld(GW)).toBe(true)
    world.moveFails = true
    await retirer.scan(GW)
    expect(ecowittFacades.childrenHeld(GW)).toBe(true)
    world.moveFails = false
    await retirer.scan(GW)
    expect(ecowittFacades.childrenHeld(GW)).toBe(false)
    // A later restore pass brings the same saved rows back: what was removed holds nothing.
    retirer.holdSaved()
    expect(ecowittFacades.childrenHeld(GW)).toBe(false)
  })

  it('stays while a reading is not supplied, and that child is not removed', async () => {
    live = [LIVE[1]].flatMap((s) => (s === undefined ? [] : [s]))
    const { world, retirer } = rig(NIGHT)
    await retirer.scan(GW)
    expect(world.steps).toEqual([`remove ${WIND}`])
    expect(world.settings).toEqual(NIGHT)
    expect(ecowittFacades.childrenHeld(GW)).toBe(true)
    expect(retirer.due(GW, LIVE)).toBe(true)
  })

  it('a removal that failed is tried again', async () => {
    const { world, retirer } = rig({ source: 'sun' })
    world.removeFails = true
    await retirer.scan(GW)
    expect(retirer.due(GW, LIVE)).toBe(true)
    world.removeFails = false
    await retirer.scan(GW)
    expect(world.steps).toEqual([`remove ${LIGHT}`, `remove ${WIND}`])
  })
})
