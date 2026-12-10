/**
 * The address of a point, asked of the same Nominatim-style geocoder the address search uses
 * (`places.getMapSettings().geocoderUrl`). The reverse endpoint is the search endpoint's sibling:
 * `…/search` becomes `…/reverse` (`…/search.php` becomes `…/reverse.php`). A geocoder whose URL
 * has another shape cannot be asked, and that is said rather than drawn as nothing.
 *
 * The answers stay apart (D393): still asking, an address, "the geocoder knows no address here",
 * "the lookup failed" and "this service has no reverse lookup". A failed lookup never reads as
 * "no address".
 *
 * Requests are one module-wide queue: one per distinct point, {@link REVERSE_MIN_SPACING_MS}
 * apart however many components ask, and two askers of one point share one request.
 */
import { useEffect, useState } from 'react'
import { z } from 'zod'

export interface GeoCoordinates {
  readonly latitude: number
  readonly longitude: number
}

export type ResolvedAddress =
  /** Nothing to ask: no point, or no geocoder configured. */
  | { readonly kind: 'off' }
  /** A geocoder is configured, but its URL has no reverse endpoint this lookup knows. */
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'found'; readonly address: string }
  /** The geocoder answered and knows no address at this point. */
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' }

type SettledAddress = Extract<ResolvedAddress, { kind: 'found' | 'none' }>

/** `search` or `search.<ext>` as the last path segment; the extension is kept. */
const SEARCH_SEGMENT = /\/search(\.[a-z0-9]+)?$/i
/** ~11 m: a phone's fix jitters by metres, and a finer key would ask again for the same address. */
const COORDINATE_DECIMALS = 4
/** Building level, the most detailed address the geocoder gives. */
const ADDRESS_ZOOM = '18'
/** The public geocoder allows one request per second. */
export const REVERSE_MIN_SPACING_MS = 1_100
const CACHE_LIMIT = 64

const ReverseAnswer = z.object({
  display_name: z.string().optional(),
  error: z.unknown().optional(),
})

function isBlank(geocoderUrl: string | null | undefined): boolean {
  return geocoderUrl === null || geocoderUrl === undefined || geocoderUrl.trim() === ''
}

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
  const match = SEARCH_SEGMENT.exec(path)
  if (match === null) return null
  target.pathname = `${path.slice(0, match.index)}/reverse${match[1] ?? ''}`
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
export async function reverseGeocode(url: string): Promise<SettledAddress> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`geocoder ${String(res.status)}`)
  const answer = ReverseAnswer.parse(await res.json())
  const address = answer.display_name?.trim() ?? ''
  if (address !== '') return { kind: 'found', address }
  // Nominatim says "Unable to geocode" with a 200 for a point it has no address for.
  if (answer.error !== undefined) return { kind: 'none' }
  throw new Error('geocoder answered without an address or a reason')
}

interface QueuedLookup {
  readonly promise: Promise<SettledAddress>
  /** When its request is sent; the queue's clock. */
  readonly at: number
  timer: ReturnType<typeof setTimeout> | null
  askers: number
  readonly reject: (reason: Error) => void
}

const cache = new Map<string, SettledAddress>()
/** Scheduled or in-flight lookups by URL: a second asker of one point joins the first. */
const queued = new Map<string, QueuedLookup>()
/** The earliest moment the next request may be sent. Moved when a request is SCHEDULED. */
let nextSlotAt = 0

function remember(url: string, settled: SettledAddress): void {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next()
    if (oldest.done !== true) cache.delete(oldest.value)
  }
  cache.set(url, settled)
}

/** Test seam: forget every answer, every queued lookup and the request clock. */
export function resetReverseGeocodeCache(): void {
  for (const lookup of queued.values()) if (lookup.timer !== null) clearTimeout(lookup.timer)
  cache.clear()
  queued.clear()
  nextSlotAt = 0
}

/** Join the lookup of `url`, scheduling it in the next free slot when nobody asked yet. */
function enqueue(url: string): QueuedLookup {
  const existing = queued.get(url)
  if (existing !== undefined) {
    existing.askers += 1
    return existing
  }
  const at = Math.max(Date.now(), nextSlotAt)
  nextSlotAt = at + REVERSE_MIN_SPACING_MS
  let reject: (reason: Error) => void = () => undefined
  let start: () => void = () => undefined
  const promise = new Promise<SettledAddress>((resolve, rejectPromise) => {
    reject = rejectPromise
    start = () => {
      reverseGeocode(url).then(resolve, rejectPromise)
    }
  })
  const lookup: QueuedLookup = { promise, at, timer: null, askers: 1, reject }
  lookup.timer = setTimeout(() => {
    lookup.timer = null
    start()
  }, at - Date.now())
  promise.then(
    (settled) => {
      remember(url, settled)
      queued.delete(url)
    },
    () => {
      queued.delete(url)
    },
  )
  queued.set(url, lookup)
  return lookup
}

/** An asker left. A lookup nobody waits for any more, and not yet sent, is never sent. */
function leave(url: string, lookup: QueuedLookup): void {
  lookup.askers -= 1
  if (lookup.askers > 0 || lookup.timer === null) return
  clearTimeout(lookup.timer)
  lookup.timer = null
  queued.delete(url)
  // Hand the slot back when it was the last one, so the point that replaced this one takes it.
  if (nextSlotAt === lookup.at + REVERSE_MIN_SPACING_MS) nextSlotAt = lookup.at
  lookup.reject(new Error('lookup abandoned before it was sent'))
}

interface Settled {
  readonly url: string
  readonly result: Exclude<ResolvedAddress, { kind: 'off' | 'unsupported' | 'pending' }>
}

/**
 * The address of `point`. While a moved point is being asked, the address of the previous point
 * stays: a phone that reports a new fix does not flash "looking up".
 */
export function useResolvedAddress(
  geocoderUrl: string | null | undefined,
  point: GeoCoordinates | null,
): ResolvedAddress {
  const latitude = point?.latitude ?? null
  const longitude = point?.longitude ?? null
  const hasPoint = latitude !== null && longitude !== null
  const url = hasPoint ? reverseGeocodeUrl(geocoderUrl, { latitude, longitude }) : null
  const [settled, setSettled] = useState<Settled | null>(null)

  useEffect(() => {
    if (url === null) return
    const known = cache.get(url)
    if (known !== undefined) {
      setSettled({ url, result: known })
      return
    }
    let current = true
    const lookup = enqueue(url)
    lookup.promise.then(
      (result) => {
        if (current) setSettled({ url, result })
      },
      () => {
        if (current) setSettled({ url, result: { kind: 'failed' } })
      },
    )
    return () => {
      current = false
      leave(url, lookup)
    }
  }, [url])

  if (!hasPoint || isBlank(geocoderUrl)) return { kind: 'off' }
  if (url === null) return { kind: 'unsupported' }
  const cached = cache.get(url)
  if (cached !== undefined) return cached
  if (settled === null) return { kind: 'pending' }
  if (settled.url === url) return settled.result
  // Another point is being asked: keep the last ADDRESS on screen, never a stale failure.
  return settled.result.kind === 'found' ? settled.result : { kind: 'pending' }
}
