/**
 * The answer of https://docs.pirateweather.net/en/latest/API/ under `units=si`, as a forecast.
 *
 * Fractions become percent, kilometres and centimetres become metres and millimetres, and `-999`,
 * the service's "missing", becomes `null`.
 */
import {
  isUsableTimeZone,
  localDateOf,
  type WeatherAlert,
  type WeatherAlertSeverity,
  type WeatherCondition,
  type WeatherForecastData,
} from '@dominevo/types'
import { z } from 'zod'

const SEC = 1_000
const HOUR_SEC = 3_600
const MISSING = -999

const Reading = z
  .number()
  .nullish()
  .transform((value) => (value === undefined || value === MISSING ? null : value))

const PointSchema = z.object({
  time: z.number(),
  icon: z.string().optional(),
  temperature: Reading,
  apparentTemperature: Reading,
  dewPoint: Reading,
  humidity: Reading,
  pressure: Reading,
  windSpeed: Reading,
  windGust: Reading,
  windBearing: Reading,
  cloudCover: Reading,
  uvIndex: Reading,
  visibility: Reading,
  precipIntensity: Reading,
  precipProbability: Reading,
})
type Point = z.infer<typeof PointSchema>

const DaySchema = z.object({
  time: z.number(),
  icon: z.string().optional(),
  temperatureMax: Reading,
  temperatureMin: Reading,
  liquidAccumulation: Reading,
  iceAccumulation: Reading,
  snowAccumulation: Reading,
  precipProbability: Reading,
  windSpeed: Reading,
  windGust: Reading,
  windBearing: Reading,
  uvIndex: Reading,
  sunriseTime: Reading,
  sunsetTime: Reading,
})
type Day = z.infer<typeof DaySchema>

const AlertSchema = z.object({
  title: z.string(),
  severity: z.string().optional(),
  time: Reading,
  expires: Reading,
  description: z.string().nullish(),
  uri: z.string().nullish(),
})

const AnswerSchema = z.object({
  timezone: z.string().optional(),
  currently: PointSchema.optional(),
  hourly: z.object({ data: z.array(PointSchema) }),
  daily: z.object({ data: z.array(DaySchema) }),
  alerts: z.array(AlertSchema).optional(),
})

/** The documented icons, the expanded set included, without their `-day` / `-night` ending. */
const CONDITION_BY_ICON: Readonly<Record<string, WeatherCondition>> = {
  clear: 'clear',
  'mostly-clear': 'mostly-clear',
  'partly-cloudy': 'partly-cloudy',
  'mostly-cloudy': 'cloudy',
  cloudy: 'cloudy',
  fog: 'fog',
  mist: 'fog',
  haze: 'haze',
  smoke: 'haze',
  drizzle: 'drizzle',
  precipitation: 'rain',
  'possible-precipitation': 'light-rain',
  'possible-rain': 'light-rain',
  'light-rain': 'light-rain',
  rain: 'rain',
  'heavy-rain': 'heavy-rain',
  'possible-sleet': 'sleet',
  'very-light-sleet': 'sleet',
  'light-sleet': 'sleet',
  sleet: 'sleet',
  'heavy-sleet': 'sleet',
  mixed: 'sleet',
  'possible-snow': 'light-snow',
  flurries: 'light-snow',
  'light-snow': 'light-snow',
  snow: 'snow',
  'heavy-snow': 'heavy-snow',
  hail: 'hail',
  'possible-thunderstorm': 'thunderstorm',
  thunderstorm: 'thunderstorm',
  breezy: 'windy',
  wind: 'windy',
  'dangerous-wind': 'windy',
  // Documented as "not available".
  none: 'unknown',
}

const SEVERITIES: Readonly<Record<string, WeatherAlertSeverity>> = {
  extreme: 'extreme',
  severe: 'severe',
  moderate: 'moderate',
  minor: 'minor',
}

const DAY_OR_NIGHT = /-(day|night)$/

function percent(fraction: number | null): number | null {
  return fraction === null ? null : Math.round(fraction * 100)
}

function webAddress(value: string | null | undefined): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null
}

/** An icon that names no half of the day (`rain`) leaves it to the sun of that day. */
function isDayAt(point: Point, days: readonly Day[]): boolean | null {
  const named = point.icon === undefined ? null : DAY_OR_NIGHT.exec(point.icon)
  if (named !== null) return named[1] === 'day'
  const day = days.findLast((entry) => entry.time <= point.time)
  if (day === undefined || day.sunriseTime === null || day.sunsetTime === null) return null
  return point.time >= day.sunriseTime && point.time < day.sunsetTime
}

/**
 * Water over the day in millimetres. The accumulations are centimetres; snow is a depth, and the
 * service documents about ten of depth to one of water.
 */
function waterOf(day: Day): number | null {
  const { liquidAccumulation: liquid, iceAccumulation: ice, snowAccumulation: snow } = day
  if (liquid === null && ice === null && snow === null) return null
  const millimetres = (liquid ?? 0) * 10 + (ice ?? 0) * 10 + (snow ?? 0)
  return Number(millimetres.toFixed(2))
}

/**
 * The daily block carries the day's average wind and gust, so the strongest is read from its hours, and only
 * when they are all there: today's have partly gone by, and the last day is cut short.
 */
function strongestOf(
  reading: 'windSpeed' | 'windGust',
  hours: readonly Point[],
  day: Day,
  next: Day | undefined,
): number | null {
  if (next === undefined) return null
  const speeds = hours
    .filter((hour) => hour.time >= day.time && hour.time < next.time)
    .map((hour) => hour[reading])
    .filter((speed) => speed !== null)
  return speeds.length > 0 && speeds.length * HOUR_SEC === next.time - day.time
    ? Math.max(...speeds)
    : null
}

export function parsePirateWeatherForecast(
  body: unknown,
  askedTimeZone: string,
  onUnknownIcon: (icon: string) => void,
): WeatherForecastData | null {
  const parsed = AnswerSchema.safeParse(body)
  if (!parsed.success) return null
  const { timezone, currently, hourly, daily, alerts } = parsed.data
  // The service cuts its days in the zone it names.
  const zone = timezone !== undefined && isUsableTimeZone(timezone) ? timezone : askedTimeZone

  const conditionOf = (icon: string | undefined): WeatherCondition => {
    if (icon === undefined) return 'unknown'
    const known = CONDITION_BY_ICON[icon.replace(DAY_OR_NIGHT, '')]
    if (known === undefined) onUnknownIcon(icon)
    return known ?? 'unknown'
  }
  const pointOf = (point: Point) => ({
    condition: conditionOf(point.icon),
    isDay: isDayAt(point, daily.data),
    temperature: point.temperature,
    apparentTemperature: point.apparentTemperature,
    dewPoint: point.dewPoint,
    humidity: percent(point.humidity),
    pressure: point.pressure,
    windSpeed: point.windSpeed,
    windGust: point.windGust,
    windBearing: point.windBearing,
    cloudCover: percent(point.cloudCover),
    uvIndex: point.uvIndex,
    visibility: point.visibility === null ? null : Math.round(point.visibility * 1_000),
  })

  return {
    current: currently === undefined ? null : { atMs: currently.time * SEC, ...pointOf(currently) },
    hourly: hourly.data.map((point) => ({
      startMs: point.time * SEC,
      ...pointOf(point),
      // Millimetres per hour, held for one hour.
      precipitation: point.precipIntensity,
      precipitationProbability: percent(point.precipProbability),
    })),
    daily: daily.data.map((day, index) => ({
      date: localDateOf(day.time * SEC, zone),
      condition: conditionOf(day.icon),
      temperatureMax: day.temperatureMax,
      temperatureMin: day.temperatureMin,
      precipitation: waterOf(day),
      precipitationProbability: percent(day.precipProbability),
      snowfall: day.snowAccumulation === null ? null : day.snowAccumulation / 100,
      windSpeedMax: strongestOf('windSpeed', hourly.data, day, daily.data[index + 1]),
      windGustMax: strongestOf('windGust', hourly.data, day, daily.data[index + 1]),
      windBearing: day.windBearing,
      uvIndexMax: day.uvIndex,
      sunriseMs: day.sunriseTime === null ? null : day.sunriseTime * SEC,
      sunsetMs: day.sunsetTime === null ? null : day.sunsetTime * SEC,
    })),
    alerts:
      alerts?.map(
        (alert): WeatherAlert => ({
          title: alert.title,
          severity: SEVERITIES[alert.severity?.toLowerCase() ?? ''] ?? 'unknown',
          startMs: alert.time === null ? null : alert.time * SEC,
          endMs: alert.expires === null ? null : alert.expires * SEC,
          description: alert.description ?? null,
          url: webAddress(alert.uri),
        }),
      ) ?? null,
  }
}
