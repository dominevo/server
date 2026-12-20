/**
 * The geocoder provider: the ONE client of the geocoding service (planning#1383).
 *
 * Every upstream request goes through one {@link SpacedQueue}. A position is rounded to ~11 m,
 * asked once (two askers of one key share one request), and a found address is persisted for
 * {@link GEOCODER_CACHE_TTL_MS}. The answers stay apart (D393): a lookup that did not produce an
 * answer is `failed` and is never cached, never `none`; `none` is the service saying it knows no
 * address, kept in memory for a short while only; `off` is the operator's blank service address.
 */
import {
  type GeoAddress,
  GeoAddressSchema,
  type GeocoderReverseResult,
  type GeocoderSearchResult,
  type GeocoderStatus,
  type IGeocoderProvider,
  type IScopedLogger,
  errMsg,
} from '@dominevo/types'
import type { RecordKindHandle } from '@dominevo/types'
import type { GeocoderLookupRow } from './geocoder-records.js'
import {
  GEOCODER_COORDINATE_DECIMALS,
  UpstreamBusyError,
  type UpstreamReverse,
  fetchReverse,
  fetchSearch,
  hostOf,
  reverseUrl,
  searchUrl,
} from './nominatim.js'
import { QueueFullError, type SpacedQueue } from './spaced-queue.js'

/** How long an answered "no address here" is remembered, so a screen re-render does not re-ask. */
export const GEOCODER_NONE_MEMORY_MS: number = 60 * 60 * 1_000
const NONE_MEMORY_LIMIT = 512

export interface GeocoderServiceDeps {
  /** The configured search address, trimmed; blank = the operator turned lookups off. */
  readonly readServiceUrl: () => Promise<string>
  readonly lookups: RecordKindHandle<GeocoderLookupRow>
  readonly queue: SpacedQueue
  readonly fetchFn: typeof fetch
  readonly now: () => number
  readonly logger: IScopedLogger
}

function cacheKey(locale: string, latitude: number, longitude: number): string {
  return `${locale}:${latitude.toFixed(GEOCODER_COORDINATE_DECIMALS)}:${longitude.toFixed(GEOCODER_COORDINATE_DECIMALS)}`
}

export function createGeocoderService(deps: GeocoderServiceDeps): IGeocoderProvider {
  /** Askers of one key share one request. */
  const inFlight = new Map<string, Promise<GeocoderReverseResult>>()
  /** key -> when the "none" answer stops counting. */
  const noneUntil = new Map<string, number>()

  const tagsOf = (deviceId: number | undefined): { readonly tags?: { readonly deviceId: number } } =>
    deviceId === undefined ? {} : { tags: { deviceId } }

  const remember = (key: string): void => {
    if (noneUntil.size >= NONE_MEMORY_LIMIT) {
      const oldest = noneUntil.keys().next()
      if (oldest.done !== true) noneUntil.delete(oldest.value)
    }
    noneUntil.set(key, deps.now() + GEOCODER_NONE_MEMORY_MS)
  }

  /** One line per burst of refusals: re-armed when a lookup is accepted again. */
  let busyLogged = false
  const noteBusy = (serviceUrl: string, deviceId: number | undefined): void => {
    if (busyLogged) return
    busyLogged = true
    deps.logger.warn('geocoder: too many lookups waiting, new ones are refused as failed', {
      ...tagsOf(deviceId),
      meta: { host: hostOf(serviceUrl), reason: 'busy' },
    })
  }

  const guard = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (err: unknown) {
      if (err instanceof UpstreamBusyError) deps.queue.holdFor(err.retryAfterMs)
      throw err
    }
  }

  const askService = async (
    serviceUrl: string,
    latitude: number,
    longitude: number,
    locale: string,
    deviceId: number | undefined,
  ): Promise<GeocoderReverseResult> => {
    const url = reverseUrl(serviceUrl, latitude, longitude, locale)
    if (url === null) {
      deps.logger.warn(
        'geocoder: the configured service address has no reverse endpoint (it must end in /search)',
        { ...tagsOf(deviceId), meta: { host: hostOf(serviceUrl) } },
      )
      return { state: 'failed' }
    }
    let answer: UpstreamReverse
    try {
      answer = await guard(() => deps.queue.run(() => fetchReverse(deps.fetchFn, url)))
    } catch (err: unknown) {
      if (err instanceof QueueFullError) {
        noteBusy(serviceUrl, deviceId)
        return { state: 'failed' }
      }
      busyLogged = false
      deps.logger.warn('geocoder: reverse lookup failed', {
        ...tagsOf(deviceId),
        meta: { host: hostOf(serviceUrl), error: errMsg(err) },
      })
      return { state: 'failed' }
    }
    busyLogged = false
    const key = cacheKey(locale, latitude, longitude)
    if (answer.kind === 'none') {
      remember(key)
      return { state: 'none' }
    }
    try {
      await deps.lookups.put({ id: key, data: { address: answer.address } })
    } catch (err: unknown) {
      // The answer is good; only its persistence failed. Say so and serve it.
      deps.logger.warn('geocoder: caching an address failed', {
        ...tagsOf(deviceId),
        meta: { error: errMsg(err) },
      })
    }
    return { state: 'found', address: answer.address }
  }

  const cached = async (key: string): Promise<GeoAddress | null> => {
    try {
      const row = await deps.lookups.get(key)
      if (row === null) return null
      const parsed = GeoAddressSchema.safeParse(row.data.address)
      return parsed.success ? parsed.data : null
    } catch (err: unknown) {
      // A cache that cannot be read costs one upstream request, never a wrong answer.
      deps.logger.warn('geocoder: reading the lookup cache failed', { meta: { error: errMsg(err) } })
      return null
    }
  }

  return {
    getStatus: async (): Promise<GeocoderStatus> => {
      const url = await deps.readServiceUrl()
      return url === '' ? { enabled: false, host: null } : { enabled: true, host: hostOf(url) }
    },

    reverse: async ({ latitude, longitude, locale, deviceId }): Promise<GeocoderReverseResult> => {
      const serviceUrl = await deps.readServiceUrl()
      if (serviceUrl === '') return { state: 'off' }
      const key = cacheKey(locale, latitude, longitude)
      const hit = await cached(key)
      if (hit !== null) return { state: 'found', address: hit }
      const noneEnd = noneUntil.get(key)
      if (noneEnd !== undefined && noneEnd > deps.now()) return { state: 'none' }
      const joined = inFlight.get(key)
      if (joined !== undefined) return joined
      const started = askService(serviceUrl, latitude, longitude, locale, deviceId).finally(() => {
        inFlight.delete(key)
      })
      inFlight.set(key, started)
      return started
    },

    search: async ({ query, locale, limit }): Promise<GeocoderSearchResult> => {
      const serviceUrl = await deps.readServiceUrl()
      if (serviceUrl === '') return { state: 'off', results: [] }
      const url = searchUrl(serviceUrl, query, locale, limit)
      if (url === null) {
        deps.logger.warn('geocoder: the configured service address is not a URL', {
          meta: { host: hostOf(serviceUrl) },
        })
        return { state: 'failed', results: [] }
      }
      try {
        const results = await guard(() => deps.queue.run(() => fetchSearch(deps.fetchFn, url)))
        busyLogged = false
        return { state: 'ok', results: [...results] }
      } catch (err: unknown) {
        if (err instanceof QueueFullError) {
          noteBusy(serviceUrl, undefined)
          return { state: 'failed', results: [] }
        }
        deps.logger.warn('geocoder: search failed', {
          meta: { host: hostOf(serviceUrl), error: errMsg(err) },
        })
        return { state: 'failed', results: [] }
      }
    },
  }
}
