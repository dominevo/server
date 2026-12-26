/**
 * Pirate Weather (https://docs.pirateweather.net) as a `weather-forecast-source`: one source per
 * account. The account is read on every call, so a new key or a switched-off account counts at once.
 *
 * The key travels in the `apikey` header, which the service documents beside the path form: a URL
 * ends up in places a header does not.
 */
import {
  type BoundedJsonResult,
  fetchBoundedJson,
  type IScopedLogger,
  type IWeatherForecastSourceProvider,
  maxAgeMsOf,
  WEATHER_COORDINATE_DECIMALS,
  weatherFailureOfHttp,
  type WeatherPosition,
  type WeatherSourceBlockedReason,
  type WeatherSourceForecastResult,
  type WeatherSourceInfo,
} from '@dominevo/types'
import { parsePirateWeatherForecast } from './parse-forecast.js'

const FORECAST_URL = 'https://api.pirateweather.net/forecast'
/** Stands where the path form carries the key; with the header it is ignored. */
const KEY_IN_HEADER = 'header'
const USER_AGENT = 'Dominevo-Weather/1'
const REQUEST_TIMEOUT_MS = 10_000
const MAX_BYTES = 1024 * 1024
const DAYS_AHEAD = 8

/**
 * The free plan allows 10,000 requests a month, 322 a day over 31 days. Half of that, so the same
 * key can also serve something else and a restart costs nothing that matters: up to three places
 * refresh every 30 minutes, and the hub spreads more of them further apart.
 */
export const REQUESTS_PER_DAY = 160

export interface WeatherAccount {
  readonly id: string
  readonly name: string
  readonly apiKey: string
  readonly enabled: boolean
  readonly secrets: 'resolved' | 'unavailable'
}

export interface ForecastSourceDeps {
  readonly accounts: () => Promise<readonly WeatherAccount[]>
  readonly account: (id: string) => Promise<WeatherAccount | null>
  readonly fetchFn: typeof fetch
  readonly logger: IScopedLogger
  readonly now: () => number
}

export function blockedReasonOf(account: WeatherAccount): WeatherSourceBlockedReason | null {
  if (!account.enabled) return 'disabled'
  if (account.secrets === 'unavailable') return 'key-unavailable'
  return account.apiKey === '' ? 'key-missing' : null
}

function sourceOf(account: WeatherAccount): WeatherSourceInfo {
  return {
    id: account.id,
    name: account.name,
    instanceId: account.id,
    offers: { current: true, hourly: true, daily: true, alerts: true },
    findsPlaces: false,
    daysAhead: DAYS_AHEAD,
    credit: {
      text: 'Powered by Pirate Weather',
      shortText: 'Pirate Weather',
      url: 'https://pirateweather.net/',
    },
    requestsPerDay: REQUESTS_PER_DAY,
    blocked: blockedReasonOf(account),
  }
}

function forecastUrl({ latitude, longitude }: WeatherPosition): string {
  const spot = [latitude, longitude]
    .map((value) => String(Number(value.toFixed(WEATHER_COORDINATE_DECIMALS)) + 0))
    .join(',')
  const url = new URL(`${FORECAST_URL}/${KEY_IN_HEADER}/${spot}`)
  url.searchParams.set('units', 'si')
  url.searchParams.set('version', '2')
  url.searchParams.set('icon', 'pirate')
  url.searchParams.set('extend', 'hourly')
  url.searchParams.set('exclude', 'minutely')
  return url.toString()
}

/** One request with a key. The result never carries the URL or the key. */
export function requestForecast(
  deps: Pick<ForecastSourceDeps, 'fetchFn' | 'now'>,
  apiKey: string,
  position: WeatherPosition,
): Promise<BoundedJsonResult> {
  return fetchBoundedJson({
    fetchFn: deps.fetchFn,
    url: forecastUrl(position),
    headers: { 'user-agent': USER_AGENT, apikey: apiKey },
    timeoutMs: REQUEST_TIMEOUT_MS,
    maxBytes: MAX_BYTES,
    now: deps.now,
  })
}

export function createPirateWeatherSource(
  deps: ForecastSourceDeps,
): IWeatherForecastSourceProvider {
  const seenIcons = new Set<string>()
  const onUnknownIcon = (icon: string): void => {
    if (seenIcons.has(icon)) return
    seenIcons.add(icon)
    deps.logger.warn('pirate weather: a condition has no meaning here', {
      meta: { icon: icon.slice(0, 40) },
    })
  }
  return {
    listSources: async () => (await deps.accounts()).map(sourceOf),

    getForecast: async ({ sourceId, position }): Promise<WeatherSourceForecastResult> => {
      const account = await deps.account(sourceId)
      if (account === null) return { ok: false, reason: 'source-missing' }
      if (blockedReasonOf(account) !== null) return { ok: false, reason: 'not-usable' }
      const answer = await requestForecast(deps, account.apiKey, position)
      if (!answer.ok) return weatherFailureOfHttp(answer)
      const forecast = parsePirateWeatherForecast(answer.body, position.timeZone, onUnknownIcon)
      if (forecast === null) return { ok: false, reason: 'bad-answer' }
      const maxAgeMs = maxAgeMsOf(answer.headers.get('cache-control'))
      return {
        ok: true,
        forecast,
        expiresAtMs: maxAgeMs === undefined ? null : deps.now() + maxAgeMs,
      }
    },
  }
}
