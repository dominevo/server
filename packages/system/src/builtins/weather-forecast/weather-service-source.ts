/**
 * The provider of the weather service: it reads the ONE forecast cache of the hub, for the house or
 * for a person, and keeps nothing itself.
 */
import {
  ServiceAttributionSchema,
  serviceSource,
  WEATHER_HOME_PLACE_ID,
  type IServiceSourceProvider,
  type Locale,
  type ServiceAttribution,
  type ServiceFreshness,
  type ServiceReason,
  type WeatherCredit,
} from '@dominevo/types'
import { waitAtMost } from '../services/source-patience.js'
import { spotOf, type ForecastCache } from './forecast-cache.js'
import { forecastForPlace } from './forecast-for-place.js'
import type { PlaceLocator, PlaceRefusal } from './place-locator.js'
import type { WeatherPlacesStore } from './places-store.js'
import type { WeatherForecastRowBody } from './record-kinds.js'
import { WEATHER_REFRESH_MS } from './request-share.js'
import type { SourceDirectory } from './source-directory.js'
import { weatherService, weatherServiceText } from './weather-service.js'
import { type ForecastMoment, weatherRows, weatherValue } from './weather-service-values.js'

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
/** The door waits 5 seconds for everything: what is held is served before that. */
const REFRESH_PATIENCE_MS = 2_000
/** Every reader waits for what a service offers, so its credit may cost only this. */
const CREDIT_PATIENCE_MS = 500
/** When to look again after a refresh that is due did not come. */
const LOOK_AGAIN_MS = 5 * MINUTE_MS

const REASON_OF: Readonly<Record<PlaceRefusal, ServiceReason>> = {
  'home-not-set': 'no-value',
  'home-position-unread': 'read-failed',
  'place-removed': 'item-removed',
  'place-not-found': 'not-visible',
}

export interface WeatherServiceDeps {
  readonly places: WeatherPlacesStore
  readonly forecasts: Pick<ForecastCache, 'readWithin'>
  readonly directory: SourceDirectory
  readonly locator: PlaceLocator
  readonly now: () => number
}

type Held =
  | { readonly ok: true; readonly moment: ForecastMoment; readonly age: ServiceFreshness }
  | { readonly ok: false; readonly reason: ServiceReason; readonly age: ServiceFreshness }

const NO_AGE: ServiceFreshness = { asOfMs: null, freshUntilMs: null }

function attributionOf({ shortText, text, url }: WeatherCredit): ServiceAttribution | undefined {
  // One a source wrote badly must not take the whole service away.
  const parsed = ServiceAttributionSchema.safeParse({ short: shortText, long: text, url })
  return parsed.success ? parsed.data : undefined
}

/** The hours move on by themselves, so an answer is good to the end of this one at most. */
function freshUntil(row: WeatherForecastRowBody, nowMs: number): number {
  const due = row.fetchedAtMs + WEATHER_REFRESH_MS
  const nextHour = (Math.floor(nowMs / HOUR_MS) + 1) * HOUR_MS
  return Math.min(due > nowMs ? due : nowMs + LOOK_AGAIN_MS, nextHour)
}

export function createWeatherServiceSource(deps: WeatherServiceDeps): IServiceSourceProvider {
  let credit: ServiceAttribution | undefined

  const held = async (forUserId: string | null, item: string | null): Promise<Held> => {
    if (item === null) return { ok: false, reason: 'no-binding', age: NO_AGE }
    const located = await deps.locator.locate(forUserId, item)
    if (!located.ok) return { ok: false, reason: REASON_OF[located.reason], age: NO_AGE }
    const { position, reader, sinceMs } = located
    const cached = await deps.forecasts.readWithin(position, reader, REFRESH_PATIENCE_MS)
    const nowMs = deps.now()
    const read = cached === null ? null : forecastForPlace(cached, sinceMs, nowMs)
    if (read === null || read.row === null) {
      const age = { asOfMs: null, freshUntilMs: nowMs + LOOK_AGAIN_MS }
      return { ok: false, reason: 'read-failed', age }
    }
    const { row, failure } = read
    return {
      ok: true,
      moment: { forecast: row.forecast, nowMs, timeZone: position.timeZone },
      age: {
        asOfMs: row.fetchedAtMs,
        freshUntilMs: freshUntil(row, nowMs),
        ...(failure === null ? {} : { staleSinceMs: failure.atMs }),
      },
    }
  }

  const chosenCredit = async (): Promise<ServiceAttribution | undefined> => {
    const lookup = await deps.directory.find(await deps.directory.selectedId())
    return lookup.state === 'found' ? attributionOf(lookup.source.info.credit) : credit
  }

  const source = serviceSource((locale: Locale) => weatherService(locale), {
    now: deps.now,
    items: async ({ forUserId, locale }) => {
      const [status, house, own] = await Promise.all([
        deps.locator.siteStatus(),
        deps.places.listWithRemoved('house'),
        forUserId === null
          ? { places: [], removed: [] }
          : deps.places.listWithRemoved({ userId: forUserId }),
      ])
      const lists = [
        { body: house, ownerUserId: null },
        { body: own, ownerUserId: forUserId },
      ]
      return {
        items: [
          {
            id: WEATHER_HOME_PLACE_ID,
            name: weatherServiceText(locale, 'home'),
            ownerUserId: null,
            ...(status === null ? {} : { timeZone: status.timeZone }),
          },
          ...lists.flatMap(({ body, ownerUserId }) =>
            body.places.map(({ id, name, timeZone }) => ({ id, name, ownerUserId, timeZone })),
          ),
        ],
        removed: lists.flatMap(({ body, ownerUserId }) =>
          body.removed.map((id) => ({ id, ownerUserId })),
        ),
      }
    },
    read: async ({ forUserId, item, value, args }) => {
      const read = await held(forUserId, item)
      if (!read.ok) return { value: null, reason: read.reason, ...read.age }
      const found = weatherValue(read.moment, value, args)
      if (found === undefined) return { value: null, reason: 'no-binding', ...read.age }
      return { value: found, ...(found === null ? { reason: 'no-value' } : {}), ...read.age }
    },
    list: async ({ forUserId, item, list, limit }) => {
      const read = await held(forUserId, item)
      if (!read.ok) return { rows: null, reason: read.reason, ...read.age }
      const rows = weatherRows(read.moment, list, limit)
      if (rows === undefined) return { rows: null, reason: 'no-binding', ...read.age }
      return { rows, ...(rows === null ? { reason: 'no-value' } : {}), ...read.age }
    },
  })

  return {
    ...source,
    describe: async ({ locale = 'en' }) => {
      const asked = await waitAtMost(CREDIT_PATIENCE_MS, chosenCredit)
      if (asked.status === 'ok') credit = asked.value
      return [weatherService(locale, credit)]
    },
  }
}

/**
 * The items to announce when the forecast of this spot is another one. An id of one person's place is
 * never announced: `null` stands for it, and then for every item, because it wakes them all.
 */
export async function itemsToAnnounce(
  spot: string,
  deps: Pick<WeatherServiceDeps, 'places' | 'locator'>,
): Promise<readonly (string | null)[]> {
  const [house, people, status] = await Promise.all([
    deps.places.list('house'),
    deps.places.ofPeople(),
    deps.locator.siteStatus(),
  ])
  if (people.some((place) => spotOf(place) === spot)) return [null]
  const { location = null, timeZone = '' } = status ?? {}
  const isHome = location !== null && spotOf({ ...location, timeZone }) === spot
  return [
    ...(isHome ? [WEATHER_HOME_PLACE_ID] : []),
    ...house.filter((place) => spotOf(place) === spot).map((place) => place.id),
  ]
}
