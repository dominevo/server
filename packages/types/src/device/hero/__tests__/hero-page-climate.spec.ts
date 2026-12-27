/** What the page of a climate device is told beyond its rows (planning#1422, D1275). */
import { describe, expect, it } from 'vitest'
import type { ClimateControlStatus } from '../../../capabilities/climate-control.cap.js'
import { DeviceType } from '../../device-type.js'
import type { HeroModelInput } from '../build-hero-model.js'
import { buildWire, NOW } from './hero-test-kit.js'

const STATUS: ClimateControlStatus = {
  mode: 'heat',
  action: 'heating',
  availableModes: ['off', 'heat', 'cool', 'auto', 'dry'],
  fanMode: 'low',
  availableFanModes: ['low', 'high'],
  preset: 'eco',
  availablePresets: ['eco', 'away'],
  target: 22,
  targetHigh: null,
  targetLow: null,
  targetHumidity: null,
  currentTemp: 20.5,
  currentHumidity: 48,
  swingVertical: null,
  swingHorizontal: null,
  minTemp: 7,
  maxTemp: 28,
  tempStep: 0.5,
  lastFetchedAt: 1,
}
const built = (status: Partial<ClimateControlStatus> | null, more: Partial<HeroModelInput> = {}) =>
  buildWire({
    device: { id: 7, type: DeviceType.Climate, role: null, name: 'Dev', online: true },
    caps: ['climate-control'],
    features: [],
    slices: status === null ? {} : { 'climate-control': { ...STATUS, ...status } },
    now: NOW,
    remoteCommands: 0,
    access: { canActuate: true },
    ...more,
  })
const part = (status: Partial<ClimateControlStatus> | null, more?: Partial<HeroModelInput>) =>
  built(status, more).page?.climate

describe('the climate page part', () => {
  it('says the setpoint on its own scale, the room and what the device does', () => {
    expect(part({})).toMatchObject({
      doing: { en: 'Heating' },
      current: 20.5,
      humidity: 48,
      dial: 'stretch',
      works: true,
      target: { value: 22, min: 7, max: 28, step: 0.5, valueArg: 'target' },
      band: null,
      valve: null,
    })
  })

  it('says the humidity it aims for', () => {
    expect(part({ targetHumidity: 55 })?.targetHumidity).toBe(55)
    expect(part({})?.targetHumidity).toBeNull()
  })

  it('a device that declares no scale takes the web card’s', () => {
    expect(part({ minTemp: null, maxTemp: undefined, tempStep: null })?.target).toMatchObject({
      min: 16,
      max: 30,
      step: 0.5,
    })
  })

  it('waits when it reports that it does neither, works when it does not say', () => {
    expect(part({ action: 'idle' })?.works).toBe(false)
    expect(part({ action: null })).toMatchObject({ works: true, doing: null })
    // An automatic mode is always lit, and still waits while idle.
    expect(part({ mode: 'auto', action: 'idle' })?.works).toBe(false)
  })

  it('dry moves towards no temperature', () => {
    expect(part({ mode: 'dry', action: 'drying' })?.dial).toBe('ring')
  })

  it('a band takes the place of the target and is sent whole, only when the device can take it', () => {
    const held = { mode: 'heat_cool', target: 22, targetLow: 20, targetHigh: 24 } as const
    expect(part(held)).toMatchObject({
      target: null,
      band: {
        low: 20,
        high: 24,
        call: { cap: 'climate-control', method: 'setTargetRange' },
        lowArg: 'targetLow',
        highArg: 'targetHigh',
      },
    })
    const fixed = part(held, { implementedMethods: { 'climate-control': ['setMode'] } })
    expect(fixed?.band).toMatchObject({ low: 20, call: null })
  })

  it('turning on asks for the mode only when none is remembered', () => {
    const asked = part({ mode: 'off', action: null })
    expect(asked?.startModes.map((a) => a.call.args)).toEqual([
      { mode: 'auto' },
      { mode: 'heat' },
      { mode: 'cool' },
      { mode: 'dry' },
    ])
    expect(part({ mode: 'off', lastActiveMode: 'cool' })?.startModes).toEqual([])
    expect(part({ mode: 'off', availableModes: ['off', 'heat'] })?.startModes).toEqual([])
    expect(part({})?.startModes).toEqual([])
  })

  it('a mode that was not read is not off: both commands are offered and nothing is measured', () => {
    expect(part(null)).toMatchObject({
      unread: {
        turnOn: { call: { args: { mode: 'auto' } } },
        turnOff: { call: { args: { mode: 'off' } } },
      },
      current: null,
      target: null,
      works: false,
    })
    expect(part({})?.unread).toBeNull()
  })

  it('a valve says its opening, and that it has not reported', () => {
    const valve = (slice: Record<string, unknown> | undefined) =>
      part(null, { caps: ['heating-valve'], slices: { 'heating-valve': slice } })
    expect(valve(undefined)).toMatchObject({ valve: { position: null }, unread: null })
  })

  it('offers no fan, preset or louvre the provider does not implement', () => {
    const ids = (more: Partial<HeroModelInput>) =>
      built({}, more).rows.flatMap((r) =>
        r.controls.map((c) => (c.kind === 'action' ? c.action.id : c.id)),
      )
    expect(ids({})).toEqual(expect.arrayContaining(['climate.fan', 'climate.preset']))
    const plain = ids({ implementedMethods: { 'climate-control': ['setMode', 'setTarget'] } })
    expect(plain).toEqual(['climate.mode', 'climate.target'])
  })

  it('gates the part for a person who may only look', () => {
    expect(built({}, { access: { canActuate: false } }).gated).toContain('page.climate')
  })
})
