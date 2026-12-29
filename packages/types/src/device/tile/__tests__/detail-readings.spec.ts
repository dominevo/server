/**
 * A weather station's detail says every reading it has (planning#1654), and no detail of any kind
 * carries two facts, two badges or two rows with one id: a client lists them by id.
 */
import * as fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  WeatherStationReadingsSchema,
  type WeatherStationStatus,
} from '../../../capabilities/weather-station.cap.js'
import { frameworkCatalogLookup } from '../../../i18n/framework-catalogs-node.js'
import type { Locale } from '../../../i18n/locales.js'
import { CAP_VOCABULARY_BY_NAME } from '../../cap-vocabulary/vocabulary.js'
import { DeviceType } from '../../device-type.js'
import { buildHeroModel, type HeroModelInput } from '../../hero/build-hero-model.js'
import { heroEnglish } from '../../hero/hero-draft.js'
import { DeviceDetailSchema, type DeviceDetail } from '../detail-schema.js'
import { projectDeviceDetail } from '../project-device-detail.js'
import { projectDeviceTile, resolveDeviceTile } from '../project-device-tile.js'
import { NOW, TILE_FIXTURES } from './tile-fixtures.js'

const ctx = { ref: { kind: 'device', deviceId: 7 } as const, authority: 7, at: 5, talk: false }

function detailOf(input: HeroModelInput, locale: Locale = 'en'): DeviceDetail {
  const lookup = frameworkCatalogLookup(locale)
  const model = buildHeroModel(input)
  const tile = resolveDeviceTile(projectDeviceTile(model, ctx), lookup)
  return projectDeviceDetail(model, tile, lookup, input.slices)
}

function inputOf(
  type: string,
  slices: Readonly<Record<string, unknown>>,
  caps: readonly string[] = Object.keys(slices),
): HeroModelInput {
  return {
    device: { id: 7, type, role: null, name: 'Device', online: true },
    caps,
    features: [],
    slices,
    now: NOW,
    remoteCommands: 0,
    access: { canActuate: true },
  }
}

const FULL: WeatherStationStatus = {
  temperature: 18.4,
  humidity: 60,
  pressure: 1013.2,
  windSpeed: 3.2,
  windGust: 5.1,
  windBearing: 225,
  rainRate: 1.2,
  rainDaily: 4.6,
  rainEvent: 3.1,
  uv: 3,
  solarRadiation: 420,
  dewPoint: 10.5,
  feelsLike: 17.9,
  vpd: 0.85,
  windGustMax: 9.8,
  windBearingAvg: 210,
  rain24h: 5.4,
  rainWeekly: 12,
  rainMonthly: 48.5,
  rainYearly: 612,
  illuminance: 53214,
  windChill: 16.2,
  heatIndex: 18.6,
  blackGlobe: 31.4,
  wbgt: 19.7,
  rainHourly: 0.8,
  rainTotal: 2140.5,
  lastFetchedAt: NOW,
}
const NOTHING: WeatherStationStatus = {
  ...WeatherStationReadingsSchema.parse({}),
  lastFetchedAt: NOW,
}

const station = (slice: unknown, locale: Locale = 'en'): DeviceDetail =>
  detailOf(inputOf(DeviceType.WeatherStation, { 'weather-station': slice }), locale)
const lines = (detail: DeviceDetail): readonly string[] =>
  detail.rows.map((r) => `${r.label?.text}: ${r.status?.text}`)

describe('the detail of a weather station', () => {
  it('carries every reading, named by the cap, in the order a person reads them', () => {
    expect(lines(station(FULL))).toEqual([
      'Temperature: 18.4°C',
      'Feels like: 17.9°C',
      'Wind chill: 16.2°C',
      'Heat index: 18.6°C',
      'Dew point: 10.5°C',
      'Humidity: 60%',
      'Pressure: 1013.2 hPa',
      'Wind: 3.2 m/s',
      'Gust: 5.1 m/s',
      'Max gust: 9.8 m/s',
      'Wind bearing: 225°',
      'Avg bearing: 210°',
      'Rain rate: 1.2 mm/h',
      'Rain event: 3.1 mm',
      'Rain hour: 0.8 mm',
      'Rain today: 4.6 mm',
      'Rain 24 h: 5.4 mm',
      'Rain week: 12.0 mm',
      'Rain month: 48.5 mm',
      'Rain year: 612.0 mm',
      'Rain total: 2140.5 mm',
      'Solar: 420 W/m²',
      'Light: 53214 lx',
      'UV: 3.0',
      'Black globe: 31.4°C',
      'WBGT: 19.7°C',
      'VPD: 0.85 kPa',
    ])
  })

  it('every reading the cap stores has a name and, alone, is a row', () => {
    const named = (CAP_VOCABULARY_BY_NAME['weather-station']?.state ?? []).map((s) => s.field)
    for (const field of Object.keys(WeatherStationReadingsSchema.shape)) {
      expect(named, field).toContain(field)
      expect(lines(station({ ...NOTHING, [field]: 1 })), field).toHaveLength(1)
    }
  })

  it('a reading the station does not report is absent; a zero it reports is there', () => {
    expect(lines(station({ ...NOTHING, humidity: 60, rainRate: 0 }))).toEqual([
      'Humidity: 60%',
      'Rain rate: 0.0 mm/h',
    ])
    expect(station(NOTHING).rows).toEqual([])
    expect(station(undefined).rows).toEqual([])
  })

  it('reads at the precision the cap declares, and never as a negative zero', () => {
    const detail = station({
      ...NOTHING,
      temperature: 18.3333,
      dewPoint: -0.001,
      humidity: 60.4,
      rainWeekly: 12.345,
      vpd: 0.856,
    })
    expect(lines(detail)).toEqual([
      'Temperature: 18.3°C',
      'Dew point: 0.0°C',
      'Humidity: 60%',
      'Rain week: 12.3 mm',
      'VPD: 0.86 kPa',
    ])
    // The page says the temperature on top and in its row: one precision for both.
    expect(JSON.stringify(detail)).not.toContain('18.33')
  })

  it('is written in the caller language', () => {
    expect(lines(station({ ...NOTHING, feelsLike: 17.9 }, 'it'))).toEqual(['Percepita: 17,9°C'])
  })

  it('says a reading once: the short facts of the card are the rows here, other facts stay', () => {
    expect(station(FULL).facts).toEqual([])
    const withPlace = detailOf(
      inputOf(DeviceType.WeatherStation, {
        'weather-station': FULL,
        presence: { state: 'home', location: 'Garden', gps: null, lastChangedAt: 0 },
      }),
    )
    expect(withPlace.facts.map((f) => f.text.text)).toEqual(['Garden'])
  })

  it('leaves the tile and the hero card as they were', () => {
    const model = buildHeroModel(inputOf(DeviceType.WeatherStation, { 'weather-station': FULL }))
    expect(model.rows).toEqual([])
    expect(model.facts.map((f) => heroEnglish(f.text))).toEqual(['18.4°C', '60%', '3.2 m/s'])
  })
})

interface GoldenCase {
  readonly label: string
  readonly input: HeroModelInput
}
const golden: readonly GoldenCase[] = JSON.parse(
  fs.readFileSync(new URL('../../hero/__tests__/hero-wire-golden.json', import.meta.url), 'utf8'),
)

const CASES: readonly GoldenCase[] = [
  ...golden,
  ...TILE_FIXTURES.map((f) => ({
    label: f.label,
    input: {
      ...inputOf(f.type, f.slices, f.caps),
      features: f.features,
      device: { id: 7, type: f.type, role: f.role, name: 'Device', online: f.online ?? true },
    },
  })),
  {
    label: 'weather station, every reading',
    input: inputOf(DeviceType.WeatherStation, { 'weather-station': FULL }),
  },
  {
    label: 'weather, every reading',
    input: inputOf(DeviceType.Weather, {
      weather: {
        condition: 'sunny',
        temperature: 18,
        humidity: 60,
        pressure: 1013,
        windSpeed: 3,
        windBearing: 90,
        lastFetchedAt: NOW - 600_000,
      },
    }),
  },
]

describe('the ids of a detail', () => {
  it('are unique among the facts, the badges and the rows, for every kind', () => {
    expect(new Set(CASES.map((c) => c.input.device.type)).size).toBeGreaterThan(30)
    for (const { label, input } of CASES) {
      const detail = detailOf(input)
      expect(DeviceDetailSchema.safeParse(detail).success, label).toBe(true)
      for (const part of ['facts', 'badges', 'rows'] as const) {
        const ids = detail[part].map((p) => p.id)
        expect(ids, `${label}: ${part}`).toEqual([...new Set(ids)])
      }
    }
  })

  it('keep the first of a repeated id as it was', () => {
    const weather = CASES.find((c) => c.label === 'weather, every reading')
    if (weather === undefined) throw new Error('fixture')
    expect(detailOf(weather.input).facts.map((f) => f.id)).toEqual([
      'reading',
      'reading:2',
      'reading:3',
      'reading:4',
      'since',
    ])
  })
})
