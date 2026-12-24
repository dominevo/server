/**
 * What a water heater and a heat pump are doing, by the one rule the card, the hero, the row and the
 * tile share (planning#1422): magenta only while it really heats, blue while it cools.
 *
 * Disarm (each makes a case below fail): read a missing temperature as 0; count "away" or "at
 * temperature" as heating; ignore `compressorRunning`; take the tile tone from the table alone; fall
 * back to heating when a running pump names no active circuit; read `heatCool` as heating; let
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

type Circuit = HeatPumpStatus['circuits'][number]

const circuit = (kind: Circuit['kind'], over: Partial<Circuit> = {}): Circuit => ({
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
  ...over,
})

/** A circuit as a gateway that does not say which one it serves reports it. */
const listed = (kind: Circuit['kind'], over: Partial<Circuit> = {}): Circuit =>
  circuit(kind, { active: null, ...over })

/** A room circuit whose heat/cool setting reads `value` (null: the read had no value). */
const room = (value: string | null, over: Partial<Circuit> = {}): Circuit =>
  listed('heating', {
    heatCoolMode: { value, allowed: ['heat', 'cool', 'heatCool'] },
    ...over,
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

  it.each<[string, readonly Circuit[], string, HeroTone]>([
    ['heating circuits', [listed('heating'), listed('dhw')], 'heat', 'heat'],
    ['a circuit set to heat', [room('heat')], 'heat', 'heat'],
    ['a cooling circuit', [listed('cooling')], 'cool', 'info'],
    ['cooling beside hot water', [listed('dhw'), listed('cooling')], 'cool', 'info'],
    ['only hot water', [listed('dhw')], 'dhw', 'heat'],
    ['heating and cooling', [listed('heating'), listed('cooling')], 'running', 'primary'],
    ['an automatic heat/cool circuit', [room('heatCool'), listed('dhw')], 'running', 'primary'],
    ['a heat/cool setting with no value', [room(null)], 'running', 'primary'],
    ['automatic beside cooling', [room('heatCool'), listed('cooling')], 'running', 'primary'],
    ['no circuit', [], 'running', 'primary'],
    ['only solar', [listed('solar')], 'running', 'primary'],
    ['a circuit known at rest', [listed('heating', { active: false })], 'running', 'primary'],
    [
      'cooling while the heating circuit rests',
      [listed('heating', { active: false }), listed('cooling')],
      'cool',
      'info',
    ],
  ])('runs with no circuit known active: %s', (_, circuits, activity, tone) => {
    expect(heatPumpActivityOf({ ...PUMP, circuits: [...circuits] })).toBe(activity)
    expect(pump({ circuits: [...circuits] })).toEqual(all(tone, 'running'))
  })

  it('a demand for hot water says what the pump does; no other demand claims heating', () => {
    const mixed = { ...PUMP, circuits: [room('heatCool'), listed('dhw')] }
    expect(heatPumpActivityOf({ ...mixed, heatDemand: 'dhw' })).toBe('dhw')
    expect(heatPumpActivityOf({ ...mixed, heatDemand: 'ch' })).toBe('running')
    expect(heatPumpActivityOf({ ...mixed, heatDemand: 'frost' })).toBe('running')
    expect(heatPumpActivityOf({ ...mixed, heatDemand: 'idle' })).toBe('running')
    expect(heatPumpActivityOf({ ...PUMP, circuits: [circuit('cooling')], heatDemand: 'dhw' })).toBe(
      'cool',
    )
    expect(heatPumpActivityOf({ ...mixed, heatDemand: 'dhw', compressorRunning: false })).toBe(
      'idle',
    )
  })

  it('a solar circuit that works is not the pump heating', () => {
    expect(heatPumpActivityOf({ ...PUMP, circuits: [circuit('solar'), listed('cooling')] })).toBe(
      'cool',
    )
  })

  it('the hero caption says what the active circuit does, and nothing when the pump rests', () => {
    const caption = (over: Partial<HeatPumpStatus>): string | undefined =>
      buildDraft(DeviceType.HeatPump, ['heat-pump-status'], {
        'heat-pump-status': { ...PUMP, ...over },
      }).caption?.en
    expect(caption({})).toBe('{label} · HEATING')
    expect(caption({ circuits: [circuit('cooling')] })).toBe('{label} · COOLING')
    expect(caption({ compressorRunning: false })).toBeUndefined()
    expect(caption({ circuits: [listed('cooling')] })).toBeUndefined()
  })

  it('another cap that names a tile state first does not take its colour away', () => {
    const d = drawn(DeviceType.HeatPump, {
      'air-quality-sensor': { aqi: 160, lastFetchedAt: 1 },
      'heat-pump-status': PUMP,
    })
    expect(d).toEqual(all('heat', 'running'))
  })
})
