/**
 * The temperatures of a climate tile (planning#1524): the headline value is the MEASURED
 * temperature, the target is a number of its own, and neither is ever a 0 that was not read.
 */
import { describe, expect, it } from 'vitest'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import { DeviceType } from '../../device-type.js'
import { DeviceDetailSchema } from '../detail-schema.js'
import { deviceTileThermal } from '../device-thermal.js'
import { projectDeviceRow } from '../../hero/hero-row.js'
import { projectDeviceDetail } from '../project-device-detail.js'
import {
  projectDeviceTile,
  resolveDeviceTile,
  tileLeadsWithMeasured,
} from '../project-device-tile.js'
import { sideValueKey } from '../tile-choice.js'
import { DeviceTileSchema, type DeviceTile } from '../tile-schema.js'
import { buildFixture, type TileFixture } from './tile-fixtures.js'

const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }
const lookup = frameworkCatalogLookup('en')

/** A thermostat that reports no setpoint bounds: it gets no stepper, the target must still be read. */
const climate = (over: Record<string, unknown> = {}) => ({
  'climate-control': {
    mode: 'heat',
    availableModes: ['off', 'heat', 'auto'],
    fanMode: '',
    availableFanModes: [],
    preset: '',
    availablePresets: [],
    target: 19,
    targetHigh: null,
    targetLow: null,
    targetHumidity: null,
    currentTemp: 20.94,
    currentHumidity: 49,
    swingVertical: null,
    swingHorizontal: null,
    lastFetchedAt: 1,
    ...over,
  },
})

const water = (over: Record<string, unknown> = {}) => ({
  'water-heater': {
    currentTemp: 45.7,
    targetTemp: 41,
    operationMode: 'eco',
    availableModes: ['off', 'eco'],
    away: false,
    minTemp: 30,
    maxTemp: 44,
    lastChangedAt: 1,
    ...over,
  },
})

function fixture(
  type: string,
  caps: readonly string[],
  slices: Record<string, unknown>,
  o: Partial<TileFixture> = {},
): TileFixture {
  return { label: 'x', type, role: null, caps, features: [], slices, ...o }
}

function tileOf(f: TileFixture): DeviceTile {
  const tile = resolveDeviceTile(projectDeviceTile(buildFixture(f), ctx), lookup)
  expect(DeviceTileSchema.safeParse(tile).success).toBe(true)
  return tile
}

const climateTile = (over: Record<string, unknown> = {}, o: Partial<TileFixture> = {}) =>
  tileOf(fixture(DeviceType.Climate, ['climate-control'], climate(over), o))

describe('the value of a climate tile is the measured temperature', () => {
  it('leads with what is measured and carries both numbers and the unit', () => {
    const t = climateTile()
    expect(t.value?.text).toBe('20.9 °C')
    expect(t.thermal).toEqual({ current: 20.9, target: 19, targetRange: null, unit: '°C' })
    // No bounds reported: no stepper. The target is read from `thermal`, not from a control.
    expect(t.secondary.some((s) => s.type === 'setpoint')).toBe(false)
  })

  it('a temperature that is not reported is null: never 0, never the target in its place', () => {
    const t = climateTile({ currentTemp: null })
    expect(t.value).toBeNull()
    expect(t.thermal).toEqual({ current: null, target: 19, targetRange: null, unit: '°C' })
  })

  it('a measured 0 is a reading, not an absence', () => {
    const t = climateTile({ currentTemp: 0 })
    expect(t.value?.text).toBe('0 °C')
    expect(t.thermal?.current).toBe(0)
  })

  it('a device that is off keeps the target the hub knows; an unknown target is null', () => {
    expect(climateTile({ mode: 'off' }).thermal).toMatchObject({ current: 20.9, target: 19 })
    expect(climateTile({ target: null }).thermal).toMatchObject({ current: 20.9, target: null })
  })

  it('target and range never travel together: the range only in a range mode', () => {
    // A provider that keeps the last dual setpoint after leaving the range mode.
    const stale = climateTile({ mode: 'heat', target: 19, targetLow: 18, targetHigh: 24.5 })
    expect(stale.thermal).toMatchObject({ target: 19, targetRange: null })
    // ...and one that keeps the last single setpoint while in the range mode.
    const ranged = climateTile({ mode: 'heat_cool', target: 21, targetLow: 19, targetHigh: 24.5 })
    expect(ranged.thermal).toMatchObject({ target: null, targetRange: { low: 19, high: 24.5 } })
    // A range mode that reports one setpoint only keeps it: there is no range to show.
    const single = climateTile({ mode: 'heat_cool', target: 21 })
    expect(single.thermal).toMatchObject({ target: 21, targetRange: null })
    // Outside a range mode a stale range is not a goal.
    const none = climateTile({ mode: 'heat', target: null, targetLow: 18, targetHigh: 24.5 })
    expect(none.thermal).toMatchObject({ target: null, targetRange: null })
  })

  it('only a kind that leads with its temperature carries one: a heat pump and a vehicle do not', () => {
    for (const type of [DeviceType.HeatPump, DeviceType.Vehicle]) {
      const f = fixture(type, ['climate-control'], climate())
      expect(buildFixture(f).thermal, type).toBeUndefined()
      const t = tileOf(f)
      expect(t.thermal, type).toBeUndefined()
      expect(t.value?.text, type).not.toBe('20.9 °C')
    }
  })

  it('the numbers are in the unit the tile names, and the value is written from the same pair', () => {
    const t = climateTile()
    expect(t.thermal?.unit).toBe('°C')
    expect(t.value?.text).toBe(`${t.thermal?.current} ${t.thermal?.unit}`)
    expect(tileLeadsWithMeasured(t)).toBe(true)
    // A tile whose unit does not belong to its value no longer leads with the measured number.
    const thermal = t.thermal
    if (thermal === undefined) throw new Error('expected thermal')
    expect(tileLeadsWithMeasured({ ...t, thermal: { ...thermal, unit: '°F' } })).toBe(false)
  })

  it('a range mode gives both ends and no single target', () => {
    const t = climateTile({ mode: 'heat_cool', target: null, targetLow: 19, targetHigh: 24.5 })
    expect(t.thermal).toEqual({
      current: 20.9,
      target: null,
      targetRange: { low: 19, high: 24.5 },
      unit: '°C',
    })
  })

  it('an offline or unanswered device says nothing: its last reading is not current', () => {
    const offline = climateTile({}, { online: false })
    expect(offline.value).toBeNull()
    expect(offline.thermal).toBeUndefined()
    const unanswered = tileOf(fixture(DeviceType.Climate, ['climate-control'], {}))
    expect(unanswered.value).toBeNull()
    expect(unanswered.thermal).toBeUndefined()
  })

  it('a water heater leads with its water temperature the same way', () => {
    const t = tileOf(fixture(DeviceType.WaterHeater, ['water-heater'], water()))
    expect(t.value?.text).toBe('45.7 °C')
    expect(t.thermal).toEqual({ current: 45.7, target: 41, targetRange: null, unit: '°C' })
    const cold = tileOf(
      fixture(DeviceType.WaterHeater, ['water-heater'], water({ currentTemp: null })),
    )
    expect(cold.value).toBeNull()
    expect(cold.thermal).toMatchObject({ current: null, target: 41 })
  })

  it('a device with no temperature of its own carries none', () => {
    const t = tileOf(
      fixture(DeviceType.Switch, ['switch'], { switch: { on: true, lastChangedAt: 1 } }),
    )
    expect(t.thermal).toBeUndefined()
    expect(t.value).toBeNull()
  })
})

describe('a climate device in auto is amber whatever it is doing (planning#1422)', () => {
  const AUTO_MODES = ['auto', 'heat_cool'] as const
  const look = (over: Record<string, unknown>, o: Partial<TileFixture> = {}) => {
    const { state, tone, lit } = climateTile(over, o)
    return { state, tone, lit }
  }

  it('idle, heating, cooling or not saying: the state word stays, the tone is amber, the tile is lit', () => {
    for (const mode of AUTO_MODES) {
      expect(look({ mode, action: 'idle' }), mode).toEqual({
        state: 'idle',
        tone: 'primary',
        lit: true,
      })
      expect(look({ mode, action: 'heating' }), mode).toEqual({
        state: 'heat',
        tone: 'primary',
        lit: true,
      })
      expect(look({ mode, action: 'cooling' }), mode).toEqual({
        state: 'cool',
        tone: 'primary',
        lit: true,
      })
      expect(look({ mode }), mode).toEqual({ state: 'idle', tone: 'primary', lit: true })
    }
  })

  it('every other mode keeps its tone', () => {
    expect(look({ mode: 'heat' })).toEqual({ state: 'heat', tone: 'primary', lit: true })
    expect(look({ mode: 'heat', action: 'idle' })).toEqual({
      state: 'idle',
      tone: 'muted',
      lit: false,
    })
    expect(look({ mode: 'cool' })).toEqual({ state: 'cool', tone: 'info', lit: true })
    expect(look({ mode: 'off' })).toEqual({ state: 'off', tone: 'muted', lit: false })
    for (const mode of ['dry', 'fan_only'])
      expect(look({ mode }), mode).toEqual({ state: 'idle', tone: 'muted', lit: false })
  })

  it('offline and a mode nobody reported stay muted', () => {
    expect(look({ mode: 'auto' }, { online: false })).toMatchObject({ tone: 'muted', lit: false })
    const unread = tileOf(fixture(DeviceType.Climate, ['climate-control'], {}))
    expect(unread).toMatchObject({ state: 'unknown', tone: 'muted', lit: false })
  })

  it('the hero card and the row are drawn in the tone of the tile', () => {
    for (const over of [
      { mode: 'auto', action: 'idle' },
      { mode: 'auto', action: 'cooling' },
      { mode: 'heat_cool' },
      { mode: 'cool' },
      { mode: 'dry' },
      { mode: 'off' },
    ]) {
      const model = buildFixture(fixture(DeviceType.Climate, ['climate-control'], climate(over)))
      const tone = projectDeviceTile(model, ctx).tone
      expect(model.look.tone, over.mode).toBe(tone)
      expect(projectDeviceRow(model).look.tone, over.mode).toBe(tone)
    }
  })

  it('a device of another kind with a climate cap keeps its own tone', () => {
    const tone = (mode: string) =>
      tileOf(fixture(DeviceType.HeatPump, ['climate-control'], climate({ mode }))).tone
    expect(tone('auto')).toBe(tone('heat'))
  })
})

describe('the detail does not say the measured temperature twice', () => {
  const detailOf = (f: TileFixture) => {
    const model = buildFixture(f)
    const tile = resolveDeviceTile(projectDeviceTile(model, ctx), lookup)
    const detail = projectDeviceDetail(model, tile, lookup)
    expect(DeviceDetailSchema.safeParse(detail).success).toBe(true)
    return detail
  }
  const climateFact = (f: TileFixture) =>
    detailOf(f).facts.find((x) => x.id === 'climate')?.text.text

  it('the tile leads with the measured temperature, so the fact keeps the target alone', () => {
    const f = fixture(DeviceType.Climate, ['climate-control'], climate())
    expect(detailOf(f).tile.value?.text).toBe('20.9 °C')
    expect(climateFact(f)).toBe('19°')
  })

  it('a range keeps both ends; no target at all leaves no fact', () => {
    expect(
      climateFact(
        fixture(
          DeviceType.Climate,
          ['climate-control'],
          climate({ mode: 'heat_cool', target: 21, targetLow: 19, targetHigh: 24.5 }),
        ),
      ),
    ).toBe('19–24.5°')
    // The sentence and the numbers agree on the goal whether or not a temperature was measured.
    expect(
      climateFact(
        fixture(
          DeviceType.Climate,
          ['climate-control'],
          climate({
            mode: 'heat_cool',
            target: 21,
            targetLow: 19,
            targetHigh: 24.5,
            currentTemp: null,
          }),
        ),
      ),
    ).toBe('19–24.5°')
    expect(
      climateFact(fixture(DeviceType.Climate, ['climate-control'], climate({ target: null }))),
    ).toBeUndefined()
  })

  it('nothing measured: the fact is unchanged', () => {
    expect(
      climateFact(fixture(DeviceType.Climate, ['climate-control'], climate({ currentTemp: null }))),
    ).toBe('19°')
  })

  it('a tile that leads with another value keeps the whole sentence', () => {
    const f = fixture(DeviceType.Climate, ['climate-control'], climate())
    const model = buildFixture(f)
    const humidity = model.sideTiles.left[1]
    if (humidity === undefined) throw new Error('expected the humidity side tile')
    const tile = resolveDeviceTile(
      projectDeviceTile(model, {
        ...ctx,
        choice: { primaryValue: sideValueKey(humidity.label.key) },
      }),
      lookup,
    )
    expect(tile.value?.text).toBe('49%')
    const detail = projectDeviceDetail(model, tile, lookup)
    expect(detail.facts.find((x) => x.id === 'climate')?.text.text).toBe('19° (20.9°)')
  })
})

/**
 * A camera's quick control of a thermostat carries the SAME numbers as the thermostat's tile
 * (planning#1524): `deviceTileThermal` is the tile's own path, fed the raw slices.
 *
 * Disarm: drop the offline gate, the kind gate or the rounding in `device-thermal.ts`, or read
 * the single target in a range mode, and a row below stops matching its tile.
 */
describe("the thermal of a quick control is the tile's", () => {
  const cases: readonly TileFixture[] = [
    fixture(DeviceType.Climate, ['climate-control'], climate()),
    fixture(DeviceType.Climate, ['climate-control'], climate({ mode: 'off' })),
    fixture(DeviceType.Climate, ['climate-control'], climate({ currentTemp: null })),
    fixture(
      DeviceType.Climate,
      ['climate-control'],
      climate({ mode: 'heat_cool', target: null, targetLow: 19.04, targetHigh: 24.46 }),
    ),
    fixture(DeviceType.Climate, ['climate-control', 'switch'], {
      ...climate(),
      switch: { on: true, lastChangedAt: 1 },
    }),
    fixture(DeviceType.Climate, ['climate-control'], climate(), { online: false }),
    fixture(DeviceType.Climate, ['climate-control'], {}),
    fixture(DeviceType.WaterHeater, ['water-heater'], water()),
    fixture(DeviceType.WaterHeater, ['water-heater'], water({ operationMode: null })),
    fixture(DeviceType.WaterHeater, ['water-heater'], water(), { online: false }),
    // Binds the thermostat's cap and leads with its state: no temperatures, on the tile or here.
    fixture(DeviceType.HeatPump, ['climate-control'], climate()),
    fixture(DeviceType.Switch, ['switch'], { switch: { on: true, lastChangedAt: 1 } }),
  ]

  it.each(
    cases.map((f, i) => [`${i}: ${f.type} ${f.caps.join('+')}`, f] as const),
  )('%s', (_label, f) => {
    const fromSlices = deviceTileThermal({
      type: f.type,
      role: f.role,
      online: f.online ?? true,
      caps: f.caps,
      slices: f.slices,
    })
    expect(fromSlices).toEqual(tileOf(f).thermal)
  })

  it('covers a device that has temperatures and ones that have none', () => {
    const present = cases.filter((f) => tileOf(f).thermal !== undefined)
    expect(present.length).toBeGreaterThanOrEqual(5)
    expect(present.length).toBeLessThan(cases.length)
  })
})
