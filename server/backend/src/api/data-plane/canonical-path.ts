/**
 * The ONE canonical form of an addon data-plane sub-path.
 *
 * The hub judges a request (`DataPlaneRegistry.match` → the endpoint's `access`)
 * and forwards it to the addon's listener. Both must see the SAME path, and that
 * path must not be able to name another one: `/<publicPrefix>/../<other>` is
 * judged by the public endpoint and then resolved by the addon to `<other>`.
 * So the hub refuses — never rewrites — any path that could resolve elsewhere.
 */

export type DataPlanePathRefusal =
  | 'dot-segment'
  | 'encoded-separator'
  | 'backslash'
  | 'nul'
  | 'malformed-encoding'

export type CanonicalDataPlanePath =
  | {
      readonly ok: true
      /** Decoded sub-path, no leading slash — what `match()` judges. */
      readonly subPath: string
      /** The same path re-encoded per segment — what is forwarded. */
      readonly forwardPath: string
    }
  | { readonly ok: false; readonly reason: DataPlanePathRefusal }

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function refusalOf(segment: string): DataPlanePathRefusal | null {
  if (segment === '.' || segment === '..') return 'dot-segment'
  if (segment.includes('\0')) return 'nul'
  if (segment.includes('\\')) return 'backslash'
  if (segment.includes('/')) return 'encoded-separator'
  return null
}

/**
 * @param rawSubPath the part after `/addon/<addonId>/` exactly as it arrived on
 *   the wire (percent-encoding intact, NO query string).
 */
export function canonicalizeDataPlanePath(rawSubPath: string): CanonicalDataPlanePath {
  if (rawSubPath.includes('\0')) return { ok: false, reason: 'nul' }
  if (rawSubPath.includes('\\')) return { ok: false, reason: 'backslash' }
  const decodedSegments: string[] = []
  for (const rawSegment of rawSubPath.split('/')) {
    const once = safeDecode(rawSegment)
    if (once === null) return { ok: false, reason: 'malformed-encoding' }
    const direct = refusalOf(once)
    if (direct !== null) return { ok: false, reason: direct }
    // A second decode must not reveal anything the first one hid (`%252e`).
    const twice = safeDecode(once)
    if (twice !== null && twice !== once) {
      const hidden = refusalOf(twice)
      if (hidden !== null) return { ok: false, reason: hidden }
    }
    decodedSegments.push(once)
  }
  return {
    ok: true,
    subPath: decodedSegments.join('/'),
    forwardPath: decodedSegments.map((s) => encodeURIComponent(s)).join('/'),
  }
}

/** The sub-path of `/addon/<addonId>/<sub>` taken from the raw request URL. */
export function rawAddonSubPath(requestUrl: string): string {
  const qIdx = requestUrl.indexOf('?')
  const pathname = qIdx >= 0 ? requestUrl.slice(0, qIdx) : requestUrl
  return pathname.split('/').slice(3).join('/')
}
