/**
 * The readings a detail lists on their own (planning#1654): a weather station measures some twenty
 * things, and its hero card keeps three of them as short facts without a name. A detail has the room,
 * so here every reading the station reports is one row: the name the cap's vocabulary gives it, and
 * the value with its unit. A reading that is null is not there (D393), a reported zero is.
 *
 * The rows belong to the detail alone: the hero model, and with it the tile, the row and the card,
 * does not carry them.
 */
import {
  WeatherStationReadingsSchema,
  WeatherStationStatusSchema,
} from '../../capabilities/weather-station.cap.js'
import type { ReadingQuantity } from '../../units/quantity.js'
import { formatReading } from '../../units/format-reading.js'
import type { Phrase } from '../../i18n/phrase.js'
import type { VocabIcon } from '../cap-vocabulary/types.js'
import { CAP_VOCABULARY_BY_NAME } from '../cap-vocabulary/vocabulary.js'
import { type Draft, heroDecimal } from '../hero/hero-draft.js'
import { weatherStationFacts } from '../hero/hero-contributions-sensors.js'
import type { HeroFact } from '../hero/hero-model.js'
import { enumerateSchemaFields, precisionOfField } from '../schema-fields.js'

const STATION_CAP = 'weather-station'

type StationReading = keyof typeof WeatherStationReadingsSchema.shape

/** The order a person reads a station in; a reading that is not listed follows, in the cap's order. */
const STATION_ORDER: readonly StationReading[] = [
  'temperature',
  'feelsLike',
  'windChill',
  'heatIndex',
  'dewPoint',
  'humidity',
  'pressure',
  'windSpeed',
  'windGust',
  'windGustMax',
  'windBearing',
  'windBearingAvg',
  'rainRate',
  'rainEvent',
  'rainHourly',
  'rainDaily',
  'rain24h',
  'rainWeekly',
  'rainMonthly',
  'rainYearly',
  'rainTotal',
  'solarRadiation',
  'illuminance',
  'uv',
  'blackGlobe',
  'wbgt',
]

export interface DetailReading {
  readonly id: string
  readonly icon: VocabIcon
  readonly label: Phrase
  readonly value: Phrase
}

export interface DetailReadings {
  readonly rows: readonly DetailReading[]
  /** The hero's short facts the rows say in full: the detail does not repeat them. */
  readonly restated: readonly Draft<HeroFact>[]
}

const NO_READINGS: DetailReadings = { rows: [], restated: [] }

const STATION_QUANTITIES: ReadonlyMap<string, ReadingQuantity | undefined> = new Map(
  enumerateSchemaFields(WeatherStationReadingsSchema).map((f) => [f.path, f.quantity]),
)

const STATION_PRECISIONS: ReadonlyMap<string, number | undefined> = new Map(
  Object.entries(WeatherStationReadingsSchema.shape).map(([field, schema]) => [
    field,
    precisionOfField(schema),
  ]),
)

function orderOf(field: string): number {
  const at = STATION_ORDER.findIndex((listed) => listed === field)
  return at === -1 ? STATION_ORDER.length : at
}

/** "18.4°C", "60%", "3.2 m/s", "3.0": a degree and a percent sign touch the number, as on the hero. */
function valueText(
  value: number,
  quantity: ReadingQuantity,
  precision: number | undefined,
  declaredUnit: string,
): Phrase {
  const shown = formatReading({ value, quantity, precision })
  // A quantity with no base unit (the vapour-pressure deficit) reads in the unit its cap declares.
  const unit = shown.unit === '' ? declaredUnit : shown.unit
  return heroDecimal(shown.text, unit === '' || /^[°%]/.test(unit) ? unit : ` ${unit}`)
}

/** The readings of the device's slices that the detail lists; none for a device with no station. */
export function detailReadingsOf(slices: Readonly<Record<string, unknown>>): DetailReadings {
  const parsed = WeatherStationStatusSchema.safeParse(slices[STATION_CAP])
  if (!parsed.success) return NO_READINGS
  const values: ReadonlyMap<string, unknown> = new Map(Object.entries(parsed.data))
  const rows = (CAP_VOCABULARY_BY_NAME[STATION_CAP]?.state ?? [])
    .toSorted((a, b) => orderOf(a.field) - orderOf(b.field))
    .flatMap((entry): readonly DetailReading[] => {
      const value = values.get(entry.field)
      if (entry.kind !== 'numeric' || typeof value !== 'number') return []
      const quantity = STATION_QUANTITIES.get(entry.field) ?? 'none'
      return [
        {
          id: `${STATION_CAP}.${entry.field}`,
          icon: entry.icon,
          label: entry.label,
          value: valueText(value, quantity, STATION_PRECISIONS.get(entry.field), entry.unit ?? ''),
        },
      ]
    })
  return { rows, restated: weatherStationFacts(parsed.data) }
}
