/**
 * What a water heater and a heat pump are doing, by the one rule the card, the hero, the row and the
 * tile share (planning#1422): magenta only while it really heats, blue while it cools.
 *
 * Disarm (each makes a case below fail): read a missing temperature as 0; count "away" or "at
 * temperature" as heating; ignore `compressorRunning`; take the tile tone from the table alone; let
 * a thermostat cap bound next to a heat pump colour it.
 */
import { describe, expect, it } from 'vitest'
import type { HeatPumpStatus } from '../../../capabilities/heat-pump-status.cap.js'
import type { WaterHeaterStatus } from '../../../capabilities/water-heater.cap.js'
import { DeviceType } from '../../device-type.js'
import { projectDeviceTile } from '../../tile/project-device-tile.js'
import { heatPumpActivityOf, waterHeaterActivityOf } from '../heating-activity.js'
import { projectDeviceRow } from '../hero-row.js'
import type { HeroTone } from '../hero-state.js'
import { buildDraft } from './hero-test-kit.js'

const WATER: WaterHeaterStatus = {
  currentTemp: 48,
  targetTemp: 55,
  operationMode: 'eco',
  availableModes: ['off', 'eco', 'electric'],
  away: false,
  minTemp: 30,
  maxTemp: 70,
  lastChangedAt: 1,
}

const circuit = (
  kind: HeatPumpStatus['circuits'][number]['kind'],
): HeatPumpStatus['circuits'][number] => ({
  id: kind,
  kind,
  label: kind,
  icon: 'flame',
  currentTemp: null,
  targetTemp: null,
  mode: null,
  active: true,
  operationMode: null,
  heatCoolMode: null,
  summerWinter: null,
  comfortSetpoint: null,
  ecoSetpoint: null,
  maxFlowTemp: null,
  temperatureLevel: null,
  chargeDuration: null,
  extraHotWater: null,
  levelTemperatures: null,
  controlType: null,
  tankBottomTemp: null,
  maxCylinderTemp: null,
  yieldKwh: null,
  deviceId: null,
})

const PUMP: HeatPumpStatus = {
  circuits: [circuit('heating')],
  system: { silent: null, away: null, additionalHeater: null, holiday: null },
  power: { thermalW: null, electricalW: null, compressorPct: 40 },
  temperatures: { supply: null, return: null, outdoor: null },
  energy: { thermalKwh: null, electricalKwh: null },
  waterPressureBar: null,
  starts: null,
  workingTime: null,
  heatDemand: null,
  heatSourceType: null,
  compressorRunning: null,
  hourAverage: null,
  lastFetchedAt: 1,
}

interface Drawn {
  readonly tile: HeroTone
  readonly hero: HeroTone
  readonly row: HeroTone
  readonly state: string
}

/** The tone of one device on the three surfaces that are projected, and the tile's state word. */
function drawn(type: string, slices: Record<string, unknown>): Drawn {
  const model = buildDraft(type, Object.keys(slices), slices)
  const tile = projectDeviceTile(model, {
    ref: { kind: 'device', deviceId: 7 },
    authority: 7,
    at: 5,
    talk: false,
  })
  return {
    tile: tile.tone,
    hero: model.look.tone,
    row: projectDeviceRow(model).look.tone,
    state: tile.state,
  }
}

const all = (tone: HeroTone, state: string): Drawn => ({ tile: tone, hero: tone, row: tone, state })
const water = (over: Partial<WaterHeaterStatus>): Drawn =>
  drawn(DeviceType.WaterHeater, { 'water-heater': { ...WATER, ...over } })
const pump = (over: Partial<HeatPumpStatus>): Drawn =>
  drawn(DeviceType.HeatPump, { 'heat-pump-status': { ...PUMP, ...over } })

describe('water heater', () => {
  it('is heating only while its water is known to be under its target', () => {
    expect(waterHeaterActivityOf(WATER)).toBe('heat')
    expect(waterHeaterActivityOf({ ...WATER, currentTemp: 55 })).toBe('idle')
    expect(waterHeaterActivityOf({ ...WATER, away: true })).toBe('away')
    expect(waterHeaterActivityOf({ ...WATER, operationMode: 'off' })).toBe('off')
    expect(waterHeaterActivityOf({ ...WATER, operationMode: null })).toBe('off')
  })

  it('a temperature nobody reported is not heating (D393)', () => {
    expect(waterHeaterActivityOf({ ...WATER, currentTemp: null })).toBe('idle')
    expect(waterHeaterActivityOf({ ...WATER, targetTemp: null })).toBe('idle')
  })

  it('the tile, the hero and the row take the heat tone while it heats, amber while it is only on', () => {
    expect(water({})).toEqual(all('heat', 'heating'))
    expect(water({ currentTemp: 55 })).toEqual(all('primary', 'heating'))
    expect(water({ currentTemp: null })).toEqual(all('primary', 'heating'))
    expect(water({ targetTemp: null })).toEqual(all('primary', 'heating'))
    expect(water({ away: true })).toEqual(all('primary', 'heating'))
    expect(water({ operationMode: 'off' })).toEqual(all('muted', 'off'))
  })
})

describe('heat pump', () => {
  it('the tile, the hero and the row are magenta while it heats and blue while it cools', () => {
    expect(pump({})).toEqual(all('heat', 'running'))
    expect(pump({ circuits: [circuit('dhw')] })).toEqual(all('heat', 'running'))
    expect(pump({ circuits: [circuit('cooling')] })).toEqual(all('info', 'running'))
  })

  it('trusts the compressor status over the modulation, on every surface', () => {
    expect(heatPumpActivityOf({ ...PUMP, compressorRunning: false })).toBe('idle')
    expect(pump({ compressorRunning: false })).toEqual(all('muted', 'idle'))
    expect(
      pump({ compressorRunning: true, power: { ...PUMP.power, compressorPct: null } }),
    ).toEqual(all('heat', 'running'))
  })

  it('no reading and no active circuit is not heating', () => {
    const silent: HeatPumpStatus = {
      ...PUMP,
      circuits: [],
      power: { ...PUMP.power, compressorPct: null },
    }
    expect(heatPumpActivityOf(silent)).toBe('idle')
    expect(pump(silent)).toEqual(all('muted', 'running'))
  })

  it('another cap that names a tile state first does not take its colour away', () => {
    const d = drawn(DeviceType.HeatPump, {
      'air-quality-sensor': { aqi: 160, lastFetchedAt: 1 },
      'heat-pump-status': PUMP,
    })
    expect(d).toEqual(all('heat', 'running'))
  })
})
