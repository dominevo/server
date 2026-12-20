/**
 * The upstream half of the geocoder: the URLs of a Nominatim-compatible service and what its
 * answers mean. Pure except for the `fetch` it is given.
 *
 * The configured address is the SEARCH endpoint (`…/search`, `…/search.php`); the reverse endpoint
 * is its sibling (`…/reverse`). A service whose address has another shape cannot be asked to
 * reverse, and that is a configuration fault the caller reports as a failed lookup, never as "no
 * address here" (D393).
 */
import {
  type GeoAddress,
  type GeoSearchHit,
  GeoSearchHitSchema,
} from '@dominevo/types'
import { z } from 'zod'

/** The service an operator gets until they change or clear it. */
export const DEFAULT_GEOCODER_URL = 'https://nominatim.openstreetmap.org/search'
/** Generic on purpose: the service sees an application name, never a site or a person. */
export const GEOCODER_USER_AGENT = 'Dominevo-Geocoder/1'
/** The public service allows one request per second; this leaves headroom. */
export const GEOCODER_MIN_SPACING_MS = 1_100
/** Lookups waiting on the one lane at most; past it a lookup is refused as busy, not queued. */
export const GEOCODER_MAX_PENDING = 20
/** ~11 m: a phone's fix jitters by metres, and a finer key would ask again for one address. */
export const GEOCODER_COORDINATE_DECIMALS = 4
const REQUEST_TIMEOUT_MS = 10_000
/** Building level, the most detailed address the service gives. */
const ADDRESS_ZOOM = '18'

const SEARCH_SEGMENT = /\/search(\.[a-z0-9]+)?$/i

const ReverseAnswerSchema = z.object({
  display_name: z.string().optional(),
  error: z.unknown().optional(),
  address: z
    .object({
      city: z.string().optional(),
      town: z.string().optional(),
      village: z.string().optional(),
      hamlet: z.string().optional(),
      municipality: z.string().optional(),
      country: z.string().optional(),
    })
    .optional(),
})

const SearchAnswerSchema = z.array(
  z.object({ display_name: z.string(), lat: z.string(), lon: z.string() }),
)

export type UpstreamReverse =
  | { readonly kind: 'found'; readonly address: GeoAddress }
  | { readonly kind: 'none' }

/** A service that said "slow down": the queue holds its next request for `retryAfterMs`. */
export class UpstreamBusyError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterMs: number,
  ) {
    super(`geocoder busy (${String(status)})`)
  }
}

export interface UpstreamConfig {
  readonly searchUrl: string
}

/** The host a position or a search is sent to; `null` for an address that is not a URL. */
export function hostOf(searchUrl: string): string | null {
  try {
    return new URL(searchUrl).host
  } catch {
    return null
  }
}

/** The reverse URL for a position, or null when the configured address has no reverse sibling. */
export function reverseUrl(
  searchUrl: string,
  latitude: number,
  longitude: number,
  locale: string,
): string | null {
  let target: URL
  try {
    target = new URL(searchUrl)
  } catch {
    return null
  }
  const path = target.pathname.replace(/\/+$/, '')
  const match = SEARCH_SEGMENT.exec(path)
  if (match === null) return null
  target.pathname = `${path.slice(0, match.index)}/reverse${match[1] ?? ''}`
  target.searchParams.set('lat', latitude.toFixed(GEOCODER_COORDINATE_DECIMALS))
  target.searchParams.set('lon', longitude.toFixed(GEOCODER_COORDINATE_DECIMALS))
  target.searchParams.set('format', 'jsonv2')
  target.searchParams.set('addressdetails', '1')
  target.searchParams.set('zoom', ADDRESS_ZOOM)
  target.searchParams.set('accept-language', locale)
  return target.toString()
}

export function searchUrl(
  configured: string,
  query: string,
  locale: string,
  limit: number,
): string | null {
  let target: URL
  try {
    target = new URL(configured)
  } catch {
    return null
  }
  target.searchParams.set('q', query)
  target.searchParams.set('format', 'jsonv2')
  target.searchParams.set('limit', String(limit))
  target.searchParams.set('accept-language', locale)
  return target.toString()
}

function retryAfterMs(res: Response): number {
  const header = res.headers.get('retry-after')
  const seconds = header === null ? NaN : Number(header)
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1_000 : 60_000
}

async function getJson(fetchFn: typeof fetch, url: string): Promise<unknown> {
  const res = await fetchFn(url, {
    headers: { 'user-agent': GEOCODER_USER_AGENT, accept: 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (res.status === 429 || res.status === 503) {
    throw new UpstreamBusyError(res.status, retryAfterMs(res))
  }
  if (!res.ok) throw new Error(`geocoder ${String(res.status)}`)
  return res.json()
}

/** One reverse lookup. Throws when the request or its answer is not usable; never guesses. */
export async function fetchReverse(fetchFn: typeof fetch, url: string): Promise<UpstreamReverse> {
  const answer = ReverseAnswerSchema.parse(await getJson(fetchFn, url))
  const displayName = answer.display_name?.trim() ?? ''
  if (displayName !== '') {
    const a = answer.address
    const locality = a?.city ?? a?.town ?? a?.village ?? a?.hamlet ?? a?.municipality
    return {
      kind: 'found',
      address: {
        displayName,
        ...(locality !== undefined ? { locality } : {}),
        ...(a?.country !== undefined ? { country: a.country } : {}),
      },
    }
  }
  // Nominatim says "Unable to geocode" with a 200 for a position it has no address for.
  if (answer.error !== undefined) return { kind: 'none' }
  throw new Error('geocoder answered without an address or a reason')
}

export async function fetchSearch(
  fetchFn: typeof fetch,
  url: string,
): Promise<readonly GeoSearchHit[]> {
  const rows = SearchAnswerSchema.parse(await getJson(fetchFn, url))
  const hits: GeoSearchHit[] = []
  for (const row of rows) {
    const parsed = GeoSearchHitSchema.safeParse({
      displayName: row.display_name,
      latitude: Number(row.lat),
      longitude: Number(row.lon),
    })
    if (parsed.success) hits.push(parsed.data)
  }
  return hits
}
