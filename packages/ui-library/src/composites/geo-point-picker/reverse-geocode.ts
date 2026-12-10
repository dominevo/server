/**
 * The address of a point, asked of the same Nominatim-style geocoder the address search uses
 * (`places.getMapSettings().geocoderUrl`). The reverse endpoint is the search endpoint's sibling:
 * `…/search` becomes `…/reverse`. A geocoder whose URL has another shape offers no lookup.
 *
 * Four answers stay apart (D393): still asking, an address, "the geocoder knows no address here",
 * and "the lookup failed". A failed lookup never reads as "no address".
 */
import { useEffect, useState } from 'react'
import { z } from 'zod'

export interface GeoCoordinates {
  readonly latitude: number
  readonly longitude: number
}

export type ResolvedAddress =
  /** Nothing to ask: no point, or no geocoder that can answer. */
  | { readonly kind: 'off' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'found'; readonly address: string }
  /** The geocoder answered and knows no address at this point. */
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' }

type SettledAddress = Extract<ResolvedAddress, { kind: 'found' | 'none' }>

const SEARCH_SUFFIX = '/search'
const REVERSE_SUFFIX = '/reverse'
/** ~1 m: a finer key would ask again for a point the geocoder cannot tell apart. */
const COORDINATE_DECIMALS = 5
/** Building level, the most detailed address the geocoder gives. */
const ADDRESS_ZOOM = '18'
/** The public geocoder allows one request per second. */
export const REVERSE_MIN_SPACING_MS = 1_100
const CACHE_LIMIT = 64

const ReverseAnswer = z.object({
  display_name: z.string().optional(),
  error: z.unknown().optional(),
})

/** The reverse-lookup URL for a point, or null when this geocoder URL has no reverse sibling. */
export function reverseGeocodeUrl(
  geocoderUrl: string | null | undefined,
  point: GeoCoordinates | null,
): string | null {
  if (geocoderUrl === null || geocoderUrl === undefined || point === null) return null
  let target: URL
  try {
    target = new URL(geocoderUrl.trim())
  } catch {
    return null
  }
  const path = target.pathname.replace(/\/+$/, '')
  if (!path.endsWith(SEARCH_SUFFIX)) return null
  target.pathname = `${path.slice(0, -SEARCH_SUFFIX.length)}${REVERSE_SUFFIX}`
  target.searchParams.set('lat', point.latitude.toFixed(COORDINATE_DECIMALS))
  target.searchParams.set('lon', point.longitude.toFixed(COORDINATE_DECIMALS))
  target.searchParams.set('format', 'json')
  target.searchParams.set('zoom', ADDRESS_ZOOM)
  return target.toString()
}

/** The host a reverse lookup is sent to, for the privacy note; null when there is no lookup. */
export function reverseGeocodeHost(geocoderUrl: string | null | undefined): string | null {
  const url = reverseGeocodeUrl(geocoderUrl, { latitude: 0, longitude: 0 })
  return url === null ? null : new URL(url).host
}

/** One lookup. Rejects when the request or its answer is not usable; never returns a guess. */
export async function reverseGeocode(url: string, signal?: AbortSignal): Promise<SettledAddress> {
  const res = await fetch(url, signal === undefined ? {} : { signal })
  if (!res.ok) throw new Error(`geocoder ${String(res.status)}`)
  const answer = ReverseAnswer.parse(await res.json())
  const address = answer.display_name?.trim() ?? ''
  if (address !== '') return { kind: 'found', address }
  // Nominatim says "Unable to geocode" with a 200 for a point it has no address for.
  if (answer.error !== undefined) return { kind: 'none' }
  throw new Error('geocoder answered without an address or a reason')
}

const cache = new Map<string, SettledAddress>()
let lastRequestAt = 0

function remember(url: string, settled: SettledAddress): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (oldest.done !== true) cache.delete(oldest.value)
  }
  cache.set(url, settled)
}

/** Test seam: forget every answer and the request clock. */
export function resetReverseGeocodeCache(): void {
  cache.clear()
  lastRequestAt = 0
}

interface Settled {
  readonly url: string
  readonly result: Exclude<ResolvedAddress, { kind: 'off' | 'pending' }>
}

/**
 * The address of `point`. One request per distinct point, spaced {@link REVERSE_MIN_SPACING_MS}
 * apart; a point that changes before its turn is never asked.
 */
export function useResolvedAddress(
  geocoderUrl: string | null | undefined,
  point: GeoCoordinates | null,
): ResolvedAddress {
  const latitude = point?.latitude ?? null
  const longitude = point?.longitude ?? null
  const url =
    latitude === null || longitude === null
      ? null
      : reverseGeocodeUrl(geocoderUrl, { latitude, longitude })
  const [settled, setSettled] = useState<Settled | null>(null)

  useEffect(() => {
    if (url === null || cache.has(url)) return
    const controller = new AbortController()
    const wait = Math.max(0, lastRequestAt + REVERSE_MIN_SPACING_MS - Date.now())
    const timer = setTimeout(() => {
      lastRequestAt = Date.now()
      reverseGeocode(url, controller.signal).then(
        (result) => {
          remember(url, result)
          if (!controller.signal.aborted) setSettled({ url, result })
        },
        () => {
          if (!controller.signal.aborted) setSettled({ url, result: { kind: 'failed' } })
        },
      )
    }, wait)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [url])

  if (url === null) return { kind: 'off' }
  const cached = cache.get(url)
  if (cached !== undefined) return cached
  if (settled !== null && settled.url === url) return settled.result
  return { kind: 'pending' }
}
