/** The weather as a service (planning#1662, D1286): what a widget or an automation can name of it. */
import {
  defineService,
  type Locale,
  type ServiceArg,
  type ServiceAttribution,
  type ServiceChoice,
  type ServiceDeclaration,
  WEATHER_BELIEVED_MS,
  WEATHER_MAX_DAYS,
  WEATHER_VIEW_FEATURE,
  WeatherConditionSchema,
} from '@dominevo/types'
import { serverText, type ServerTextVars } from '../shared/server-text.js'

export const WEATHER_SERVICE_ID = 'weather'
export const WEATHER_SERVICE_HOURS_MAX = 48

/** The calendar days ahead of today that a value names. */
export const WEATHER_DAY_OFFSETS = { today: 0, tomorrow: 1, 'in-2-days': 2 } as const
/** The hours a value covers, the one now running included. */
export const WEATHER_HOUR_SPANS = {
  'next-1-hour': 1,
  'next-3-hours': 3,
  'next-6-hours': 6,
  'next-12-hours': 12,
  'next-24-hours': 24,
} as const

export function weatherServiceText(locale: Locale, key: string, vars: ServerTextVars = {}): string {
  return serverText(locale, `weather-forecast.service.${key}`, vars)
}

export function weatherService(
  locale: Locale,
  attribution?: ServiceAttribution,
): ServiceDeclaration {
  const text = (key: string): string => weatherServiceText(locale, key)
  const choices = (group: string, values: readonly string[]): readonly ServiceChoice[] =>
    values.map((value) => ({ value, label: text(`${group}.${value}`) }))
  const whenArg = (values: readonly string[]): ServiceArg => ({
    key: 'when',
    label: text('when'),
    offer: { kind: 'enum', values: choices('when', values) },
  })
  const days = Object.keys(WEATHER_DAY_OFFSETS)
  const day = whenArg(days)
  const span = whenArg([...Object.keys(WEATHER_HOUR_SPANS), ...days])
  // What a source does not know is "not known", not one more sky.
  const conditions = choices(
    'condition',
    WeatherConditionSchema.unwrap().options.filter((condition) => condition !== 'unknown'),
  )
  const label = text
  return defineService({
    id: WEATHER_SERVICE_ID,
    name: text('name'),
    icon: 'cloud-sun',
    feature: WEATHER_VIEW_FEATURE,
    item: { noun: text('place'), owners: ['house', 'person'] },
    staleAfterMs: WEATHER_BELIEVED_MS,
    ...(attribution === undefined ? {} : { attribution }),
    values: [
      {
        id: 'now.temperature',
        kind: 'number',
        quantity: 'temperature',
        label: label('now.temperature'),
        icon: 'thermometer',
      },
      {
        id: 'now.condition',
        kind: 'enum',
        label: label('now.condition'),
        icon: 'cloud-sun',
        values: conditions,
      },
      {
        id: 'now.humidity',
        kind: 'number',
        quantity: 'humidity',
        label: label('now.humidity'),
        icon: 'droplets',
      },
      {
        id: 'now.windSpeed',
        kind: 'number',
        quantity: 'speed',
        label: label('now.windSpeed'),
        icon: 'wind',
      },
      {
        id: 'now.uvIndex',
        kind: 'number',
        quantity: 'index',
        label: label('now.uvIndex'),
        icon: 'sun',
      },
      {
        id: 'day.max',
        kind: 'number',
        quantity: 'temperature',
        nature: 'forecast',
        label: label('day.max'),
        icon: 'thermometer-sun',
        args: [day],
      },
      {
        id: 'day.min',
        kind: 'number',
        quantity: 'temperature',
        nature: 'forecast',
        label: label('day.min'),
        icon: 'thermometer-snowflake',
        args: [day],
      },
      {
        id: 'rain.chance',
        kind: 'number',
        quantity: 'percentage',
        nature: 'forecast',
        label: label('rain.chance'),
        icon: 'umbrella',
        args: [span],
      },
      {
        id: 'rain.amount',
        kind: 'number',
        quantity: 'precipitation',
        nature: 'forecast',
        label: label('rain.amount'),
        icon: 'cloud-rain',
        args: [span],
      },
      {
        id: 'rain.expected',
        kind: 'boolean',
        nature: 'forecast',
        label: label('rain.expected'),
        whenTrue: text('rain.expected.true'),
        whenFalse: text('rain.expected.false'),
        icon: 'cloud-rain',
        args: [span],
      },
    ],
    lists: [
      {
        id: 'hours',
        label: label('hours'),
        key: 'startMs',
        max: WEATHER_SERVICE_HOURS_MAX,
        columns: [
          { id: 'startMs', kind: 'time', label: label('hour') },
          {
            id: 'temperature',
            kind: 'number',
            quantity: 'temperature',
            label: label('temperature'),
          },
          { id: 'rain', kind: 'number', quantity: 'precipitation', label: label('rain.amount') },
          { id: 'rainChance', kind: 'number', quantity: 'percentage', label: label('rain.chance') },
          { id: 'condition', kind: 'enum', values: conditions, label: label('condition') },
        ],
      },
      {
        id: 'days',
        label: label('days'),
        key: 'date',
        max: WEATHER_MAX_DAYS,
        columns: [
          { id: 'date', kind: 'text', label: label('date') },
          { id: 'max', kind: 'number', quantity: 'temperature', label: label('day.max') },
          { id: 'min', kind: 'number', quantity: 'temperature', label: label('day.min') },
          { id: 'rain', kind: 'number', quantity: 'precipitation', label: label('rain.amount') },
          { id: 'rainChance', kind: 'number', quantity: 'percentage', label: label('rain.chance') },
          { id: 'condition', kind: 'enum', values: conditions, label: label('condition') },
        ],
      },
    ],
  })
}
