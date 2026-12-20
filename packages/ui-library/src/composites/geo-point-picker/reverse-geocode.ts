/**
 * The address of a point, asked of the hub's `geocoder` capability (planning#1383). The browser
 * never contacts a geocoder: the hub rounds the position, queues the request, caches the answer
 * and says what happened.
 *
 * The answers stay apart (D393): still asking, an address, "the geocoder knows no address here",
 * "the lookup failed" and "address lookup is off". A failed lookup never reads as "no address".
 */
import { useGeocoderReverse } from '../../generated/system-hooks'

export interface GeoCoordinates {
  readonly latitude: number
  readonly longitude: number
}

export type ResolvedAddress =
  /** Nothing to ask: no point, or address lookup is off on the hub. */
  | { readonly kind: 'off' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'found'; readonly address: string }
  /** The geocoder answered and knows no address at this point. */
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' }

/** The language the hub asks the geocoder for: the page's own. */
export function uiLocale(): string {
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang.trim()
  return lang === '' ? 'en' : lang
}

/**
 * The address of `point`. `enabled` is false while the hub's geocoder status is unknown or off:
 * nothing is asked then.
 */
export function useResolvedAddress(
  point: GeoCoordinates | null,
  options: { readonly enabled: boolean; readonly deviceId?: number },
): ResolvedAddress {
  const asked = options.enabled && point !== null
  const query = useGeocoderReverse(
    {
      latitude: point?.latitude ?? 0,
      longitude: point?.longitude ?? 0,
      locale: uiLocale(),
      ...(options.deviceId === undefined ? {} : { deviceId: options.deviceId }),
    },
    { enabled: asked, staleTime: 5 * 60_000 },
  )
  if (!asked) return { kind: 'off' }
  if (query.isError) return { kind: 'failed' }
  const data = query.data
  if (data === undefined) return { kind: 'pending' }
  switch (data.state) {
    case 'found':
      return { kind: 'found', address: data.address.displayName }
    case 'none':
      return { kind: 'none' }
    case 'off':
      return { kind: 'off' }
    case 'failed':
      return { kind: 'failed' }
  }
}
