/**
 * The viewer app's custom-scheme callback — the ONE list of URLs a hub flow
 * may hand a browser back to the native app at.
 *
 * Two readers, one answer: the admin-ui login page (`redirect=` for the
 * native sign-in handoff) and the hub itself (`auth.beginExternalLink`'s
 * `returnTo` for a native account link, D801). Both validate against this
 * list, so a scheme added for one flow can never be accepted by one side and
 * refused by the other.
 *
 * `dominevo` is the production app; `dominevo.dev` the dev client
 * (`APP_VARIANT=development`). Exact match after canonicalisation — no
 * query or fragment riders, no http(s).
 */
export const APP_AUTH_CALLBACK_URLS: readonly string[] = [
  'dominevo://auth-callback',
  'dominevo.dev://auth-callback',
]

/** Longest raw callback value considered at all. */
export const APP_AUTH_CALLBACK_MAX_LENGTH = 512

/**
 * The variants the OS / linking layer produces for the same callback:
 * `scheme:///auth-callback` (expo-linking's empty-host standalone form — three
 * slashes) and a trailing `/` both mean `scheme://auth-callback`. Nothing else
 * is normalised: riders keep failing the exact match.
 */
export function canonicalizeAppCallback(raw: string): string {
  return raw.replace(/^([a-z][a-z0-9.+-]*):\/\/\/(?!\/)/i, '$1://').replace(/\/$/, '')
}

/** The canonical allowlisted callback `raw` names, or `null`. */
export function parseAppAuthCallback(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > APP_AUTH_CALLBACK_MAX_LENGTH)
    return null
  const canonical = canonicalizeAppCallback(raw)
  return APP_AUTH_CALLBACK_URLS.includes(canonical) ? canonical : null
}

/**
 * The ONE path a web viewer exposes for the sign-in return (D1114). A viewer
 * running on a foreign origin (the hosted PWA, a localhost dev server) signs in
 * through a window on the hub's own domain and is sent back to
 * `<its origin>/auth/callback?code=…&state=…`.
 */
export const APP_WEB_CALLBACK_PATH = '/auth/callback'

/**
 * The canonical web callback `raw` names, or `null`. `webOrigins` is the
 * hub's own list of viewer origins (the CORS allow-list, normalised): the URL
 * must be EXACTLY `<one of them><APP_WEB_CALLBACK_PATH>` - no wildcard, no other
 * path, no query, fragment or credentials, no trailing slash.
 */
export function parseAppWebCallback(
  raw: string | null | undefined,
  webOrigins: readonly string[],
): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > APP_AUTH_CALLBACK_MAX_LENGTH)
    return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!webOrigins.includes(url.origin)) return null
  const canonical = `${url.origin}${APP_WEB_CALLBACK_PATH}`
  return raw === canonical ? canonical : null
}

/** A native callback (custom scheme) or, when `webOrigins` names its origin, a web viewer callback. */
export function parseAppRedirect(
  raw: string | null | undefined,
  webOrigins: readonly string[] = [],
): string | null {
  return parseAppAuthCallback(raw) ?? parseAppWebCallback(raw, webOrigins)
}

/** True for a URL with a scheme (`dominevo://…`, `https://…`) — not a hub-relative path. */
export function hasUrlScheme(url: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(url)
}
