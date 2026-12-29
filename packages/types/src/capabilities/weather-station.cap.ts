import { z } from 'zod'
import { DeviceType } from '../device/device-type.js'
import { readingMeta } from '../units/quantity.js'
import { type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import type { CapabilityCustomizeSpec, ScalarCustomizeTarget } from './customize-spec.js'

/**
 * A physical weather station (an Ecowitt outdoor array, and the same shape for
 * any later station). Read-only: one slice per station, filled from the
 * station's own poll. `weather` stays the forecast provider.
 *
 * The station is the ONE owner of its readings and of their history: a provider
 * does not also declare them as standalone sensor devices.
 *
 * Every reading is nullable. Null means the station does not report it;
 * a missing sensor is never stored as 0 (D393). Units are the quantity base
 * (D944), declared the same way sibling sensor caps declare them.
 */
export const WeatherStationReadingsSchema = z.object({
  temperature: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('temperature', { precision: 1 })),
  humidity: z
    .number()
    .min(0)
    .max(100)
    .nullable()
    .default(null)
    .meta(readingMeta('humidity', { precision: 0 })),
  pressure: z.number().nullable().default(null).meta(readingMeta('pressure')),
  windSpeed: z.number().nullable().default(null).meta(readingMeta('speed')),
  windGust: z.number().nullable().default(null).meta(readingMeta('speed')),
  windBearing: z.number().nullable().default(null).meta(readingMeta('angle')),
  rainRate: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation-rate', { precision: 1 })),
  rainDaily: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
  rainEvent: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
  uv: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('index', { precision: 1 })),
  solarRadiation: z.number().nullable().default(null).meta(readingMeta('irradiance')),
  dewPoint: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('temperature', { precision: 1 })),
  /** Apparent ("feels like") temperature. */
  feelsLike: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('temperature', { precision: 1 })),
  /** Vapour-pressure deficit, stored in kPa (the unit stations and growers read it in). */
  vpd: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('none', { precision: 2 })),
  /** Highest wind gust since local midnight. */
  windGustMax: z.number().nullable().default(null).meta(readingMeta('speed')),
  /** Wind bearing averaged over the station's own window. */
  windBearingAvg: z.number().nullable().default(null).meta(readingMeta('angle')),
  rain24h: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
  rainWeekly: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
  rainMonthly: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
  rainYearly: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
  /**
   * Light level in lux. A station that measures irradiance only has it converted by its provider
   * (an approximation, good for a day / night threshold); one set to a light unit reports it.
   */
  illuminance: z
    .number()
    .min(0)
    .nullable()
    .default(null)
    .meta(readingMeta('illuminance', { precision: 0 })),
  /** Wind chill, the cold a person feels in the wind. */
  windChill: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('temperature', { precision: 1 })),
  /** Heat index, the heat a person feels in humid air. */
  heatIndex: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('temperature', { precision: 1 })),
  /** Black globe temperature (a globe thermometer in the sun). */
  blackGlobe: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('temperature', { precision: 1 })),
  /** Wet bulb globe temperature, the heat-stress index. */
  wbgt: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('temperature', { precision: 1 })),
  /** Rain of the current hour. */
  rainHourly: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
  /** All the rain since the station was installed; it never restarts with the calendar. */
  rainTotal: z
    .number()
    .nullable()
    .default(null)
    .meta(readingMeta('precipitation', { precision: 1 })),
})

export const WeatherStationStatusSchema = WeatherStationReadingsSchema.extend({
  /** Ms epoch of the poll that produced this slice. 0 before the first one. */
  lastFetchedAt: z.number(),
})

export type WeatherStationStatus = z.infer<typeof WeatherStationStatusSchema>

const numeric = (
  field: string,
  quantity: string,
  label: string,
  unit: string,
  icon: 'thermometer' | 'droplets' | 'gauge' | 'wind' | 'cloud-sun' | 'sun',
) => ({
  kind: 'numeric' as const,
  field,
  quantity,
  label,
  unit,
  icon,
})

/** Every reading of the station with the unit a Customize source must carry ('' = dimensionless). */
const STATION_FIELD_UNITS = {
  temperature: '°C',
  humidity: '%',
  pressure: 'hPa',
  windSpeed: 'm/s',
  windGust: 'm/s',
  windBearing: '°',
  rainRate: 'mm/h',
  rainDaily: 'mm',
  rainEvent: 'mm',
  uv: '',
  solarRadiation: 'W/m²',
  dewPoint: '°C',
  feelsLike: '°C',
  vpd: 'kPa',
  windGustMax: 'm/s',
  windBearingAvg: '°',
  rain24h: 'mm',
  rainWeekly: 'mm',
  rainMonthly: 'mm',
  rainYearly: 'mm',
  illuminance: 'lx',
  windChill: '°C',
  heatIndex: '°C',
  blackGlobe: '°C',
  wbgt: '°C',
  rainHourly: 'mm',
  rainTotal: 'mm',
} as const satisfies Record<keyof z.infer<typeof WeatherStationReadingsSchema>, string>

type StationField = keyof typeof STATION_FIELD_UNITS

function isStationField(key: string): key is StationField {
  return Object.prototype.hasOwnProperty.call(STATION_FIELD_UNITS, key)
}

const STATION_FIELDS: readonly StationField[] =
  Object.keys(STATION_FIELD_UNITS).filter(isStationField)

/**
 * One scalar target per reading, `apply: 'add'` and listed in `overridable` by its own id
 * (the running-state / climate-control mechanism, D984 / D990): a station that reports a
 * reading natively keeps it until the operator assigns another device to that ONE field,
 * and a device with no `weather-station` slice becomes one from the sources picked. On an
 * add, every other reading is absent from the claim and the schema defaults it to null
 * (a missing sensor is never 0, D393) — the fan-control precedent, never a cross-field companion
 * (the scalar merge treats a companion as owned by its target).
 */
function stationTarget(field: StationField): ScalarCustomizeTarget {
  const unit = STATION_FIELD_UNITS[field]
  return {
    id: field,
    cardinality: 'scalar',
    vocabulary: { cap: 'weather-station', stateField: field },
    deviceTypes: [DeviceType.WeatherStation],
    apply: 'add',
    path: field,
    sources: [
      {
        kind: 'numeric',
        ...(unit.length > 0 ? { requiredUnit: unit } : {}),
        transforms: [{ kind: 'identity' }],
      },
    ],
    companions: [{ kind: 'clock', path: 'lastFetchedAt', when: 'add' }],
    sourceReport: { status: 'assignment-status' },
  }
}

const weatherStationCustomize = {
  version: 1,
  overridable: STATION_FIELDS.map((field) => ({ path: field, by: field })),
  targets: STATION_FIELDS.map(stationTarget),
} as const satisfies CapabilityCustomizeSpec

export const weatherStationCapability = {
  name: 'weather-station',
  scope: 'device',
  deviceNative: true,
  mode: 'singleton',
  deviceTypes: [DeviceType.WeatherStation],
  methods: {},
  status: {
    schema: WeatherStationStatusSchema,
    kind: 'push',
  },
  runtimeState: WeatherStationStatusSchema,
  /**
   * History (D850): the station records its own readings. Rain totals that
   * reset (event, hour, day, week, month, year) and the sliding 24 h total are
   * levels, so `gauge`; `counter` is for a monotonic meter only, which the total
   * since installation is. The light level has the wide range of
   * `ambient-light-sensor`, and its relative deadband.
   */
  history: {
    primary: 'temperature',
    priority: 60,
    fields: {
      temperature: { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1 },
      humidity: { kind: 'gauge', unit: '%', deadband: 1 },
      pressure: { kind: 'gauge', unit: 'hPa', deadband: 0.2 },
      windSpeed: { group: 'wind-speed', kind: 'gauge', unit: 'm/s', deadband: 0.2 },
      windGust: { group: 'wind-speed', kind: 'gauge', unit: 'm/s', deadband: 0.2 },
      windBearing: {
        group: 'wind-bearing',
        kind: 'gauge',
        unit: '°',
        deadband: 5,
        rollup: 'none',
      },
      rainRate: { kind: 'gauge', unit: 'mm/h', deadband: 0.1 },
      rainDaily: { kind: 'gauge', unit: 'mm', deadband: 0.1 },
      rainEvent: { kind: 'gauge', unit: 'mm', deadband: 0.1 },
      uv: { kind: 'gauge', unit: 'index', deadband: 0.1 },
      solarRadiation: { kind: 'gauge', unit: 'W/m²', deadband: 5 },
      dewPoint: { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1 },
      feelsLike: { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1 },
      vpd: { kind: 'gauge', unit: 'kPa', deadband: 0.05 },
      windGustMax: { group: 'wind-speed', kind: 'gauge', unit: 'm/s', deadband: 0.2 },
      windBearingAvg: {
        group: 'wind-bearing',
        kind: 'gauge',
        unit: '°',
        deadband: 5,
        rollup: 'none',
      },
      rain24h: { kind: 'gauge', unit: 'mm', deadband: 0.1 },
      rainWeekly: { kind: 'gauge', unit: 'mm', deadband: 0.1 },
      rainMonthly: { kind: 'gauge', unit: 'mm', deadband: 0.1 },
      rainYearly: { kind: 'gauge', unit: 'mm', deadband: 0.1 },
      illuminance: { kind: 'gauge', unit: 'lx', deadbandPct: 10, minIntervalMs: 60000 },
      windChill: { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1 },
      heatIndex: { group: 'temperature', kind: 'gauge', unit: '°C', deadband: 0.1 },
      blackGlobe: { group: 'heat-stress', kind: 'gauge', unit: '°C', deadband: 0.1 },
      wbgt: { group: 'heat-stress', kind: 'gauge', unit: '°C', deadband: 0.1 },
      rainHourly: { kind: 'gauge', unit: 'mm', deadband: 0.1 },
      rainTotal: { kind: 'counter', unit: 'mm', deadband: 0.1 },
    },
  },
  customize: weatherStationCustomize,
  /** The poll clock is written but is no reason to commit a row. */
  volatileStateFields: ['lastFetchedAt'],
  /**
   * Runtime-state durability: **session** — a station reading is stale the
   * moment the hub is down; the provider re-reads on the next poll.
   */
  durability: 'session',
  vocabulary: {
    noun: 'Weather station',
    order: 5235,
    state: [
      numeric('temperature', 'the outdoor temperature', 'Temperature', '°C', 'thermometer'),
      numeric('humidity', 'the outdoor humidity', 'Humidity', '%', 'droplets'),
      numeric('pressure', 'the air pressure', 'Pressure', 'hPa', 'gauge'),
      numeric('windSpeed', 'the wind speed', 'Wind', 'm/s', 'wind'),
      numeric('windGust', 'the wind gust', 'Gust', 'm/s', 'wind'),
      numeric('windBearing', 'the wind bearing', 'Wind bearing', '°', 'wind'),
      numeric('rainRate', 'the rain rate', 'Rain rate', 'mm/h', 'droplets'),
      numeric('rainDaily', 'the rain today', 'Rain today', 'mm', 'droplets'),
      numeric('rainEvent', 'the rain this event', 'Rain event', 'mm', 'droplets'),
      numeric('uv', 'the UV index', 'UV', '', 'cloud-sun'),
      numeric('solarRadiation', 'the solar radiation', 'Solar', 'W/m²', 'cloud-sun'),
      numeric('dewPoint', 'the dew point', 'Dew point', '°C', 'thermometer'),
      numeric('feelsLike', 'the feels-like temperature', 'Feels like', '°C', 'thermometer'),
      numeric('vpd', 'the vapour-pressure deficit', 'VPD', 'kPa', 'gauge'),
      numeric('windGustMax', 'the highest gust today', 'Max gust', 'm/s', 'wind'),
      numeric('windBearingAvg', 'the average wind bearing', 'Avg bearing', '°', 'wind'),
      numeric('rain24h', 'the rain in the last 24 hours', 'Rain 24 h', 'mm', 'droplets'),
      numeric('rainWeekly', 'the rain this week', 'Rain week', 'mm', 'droplets'),
      numeric('rainMonthly', 'the rain this month', 'Rain month', 'mm', 'droplets'),
      numeric('rainYearly', 'the rain this year', 'Rain year', 'mm', 'droplets'),
      numeric('illuminance', 'the outdoor light level', 'Light', 'lx', 'sun'),
      numeric('windChill', 'the wind chill', 'Wind chill', '°C', 'thermometer'),
      numeric('heatIndex', 'the heat index', 'Heat index', '°C', 'thermometer'),
      numeric('blackGlobe', 'the black globe temperature', 'Black globe', '°C', 'thermometer'),
      numeric('wbgt', 'the wet bulb globe temperature', 'WBGT', '°C', 'thermometer'),
      numeric('rainHourly', 'the rain this hour', 'Rain hour', 'mm', 'droplets'),
      numeric('rainTotal', 'the rain since installation', 'Rain total', 'mm', 'droplets'),
    ],
  },
} as const satisfies CapabilityDefinition

export type IWeatherStationProvider = InferProvider<typeof weatherStationCapability>
