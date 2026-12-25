/**
 * Names that, when used as URL query parameters, almost certainly carry
 * a secret. Matching is case-insensitive and anchored to the full param
 * name to avoid false positives like `user_id` (an entity reference, not
 * a credential) or `topic=password-reset` (a value happens to contain
 * the substring "password" but the param name is unrelated).
 *
 * Add new patterns here as we encounter cameras/APIs that leak through
 * the existing list.
 */
const CREDENTIAL_PARAM_PATTERNS: readonly RegExp[] = [
  /^user$/i,
  /^usr$/i,
  /^username$/i,
  /^password$/i,
  /^pwd$/i,
  /^psw$/i,
  /^pswd$/i,
  /^pass$/i,
  /^passw$/i,
  /^passwd$/i,
  /^passcode$/i,
  /^passphrase$/i,
  // The login of a family of cameras, in every address they give.
  /^loginuse$/i,
  /^loginpas$/i,
  /^secret$/i,
  /^token$/i,
  /^auth$/i,
  /^auth[_-]?token$/i,
  /^bearer$/i,
  /^api[_-]?key$/i,
  /^access[_-]?token$/i,
  /^refresh[_-]?token$/i,
  // One-time sign-in hand-offs: each is a bearer for the few minutes it lives
  // (the SSO login bridge, the OAuth authorization code and state, a login
  // challenge, a link claim / handoff code).
  /^bridge$/i,
  /^code$/i,
  /^state$/i,
  /^challenge$/i,
  // A native app's PKCE challenge on the app sign-in start (D858).
  /^code[_-]?challenge$/i,
  // The one-shot token of the app sign-in confirmation page (D858).
  /^confirm$/i,
  /^link$/i,
  // The signature of an expiring link: whoever holds the whole address is let in (D1254).
  /^sig$/i,
  /^signature$/i,
  /^auth[_-]?sig$/i,
  /^x-amz-(signature|credential|security-token)$/i,
  /^client[_-]?secret$/i,
  /^id[_-]?token$/i,
]

function isCredentialParam(name: string): boolean {
  return CREDENTIAL_PARAM_PATTERNS.some((re) => re.test(name))
}

const MASK = '***'
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i
/** An address inside a text, up to what cannot be in one. */
const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi
/** `name=value` after `?`, `&`, `;` or `#`: what a query looks like, wherever it stands. */
const PARAM_IN_TEXT = /([?&;#])([\w.~-]+)=([^\s"'<>`&#]+)/g
/** What stands before the path: a login, a host, a port. */
const AUTHORITY = /^([^/?#]*@)?([^/?#@]*?)(:\d+)?(?=[/?#])/
/** A host nobody has for a user name. */
const SURELY_HOST = /^(localhost|\[.*\]|\d{1,3}(\.\d{1,3}){3})$/i

/** Credential parameters of whatever has a query, an address or not. */
function maskParams(text: string): string {
  if (!text.includes('=')) return text
  return text.replace(PARAM_IN_TEXT, (whole, mark: string, name: string) =>
    isCredentialParam(name) ? `${mark}${name}=${MASK}` : whole,
  )
}

/** What may be shown of an address nobody can take apart: what follows its last `@`, or nothing. */
function withheld(rawUrl: string): string {
  const scheme = SCHEME.exec(rawUrl)?.[0] ?? ''
  const at = rawUrl.lastIndexOf('@')
  return at < 0 ? `${scheme}${MASK}` : `${scheme}${MASK}${maskParams(rawUrl.slice(at))}`
}

/**
 * A password with a raw `#`, `/` or `?` can still make a good address: `rtsp://admin:12#3@host` reads
 * as the host `admin` at port 12, `http://admin:p@a#s@host` as the host `a`. What tells is an `@`
 * after an authority that has a port or a login.
 */
function mayHideLogin(rawUrl: string): boolean {
  const rest = rawUrl.replace(SCHEME, '')
  const [authority, login, host, port] = AUTHORITY.exec(rest) ?? []
  if (authority === undefined || (login === undefined && port === undefined)) return false
  return !SURELY_HOST.test(host ?? '') && rest.includes('@', authority.length)
}

/**
 * Redact the secrets of ONE address, absolute or a path with a query (what request logs carry):
 *   1. `userinfo` (`user:password@host`) — the classic RTSP shape.
 *   2. Query-string credential params (`?user=...&password=...`) — the Reolink RTMP shape and
 *      several HTTP-pushed-stream APIs — and an address inside a parameter.
 *
 * Param values become `***`, so an operator reading logs still sees WHICH credential was present.
 * The name match is case-insensitive but anchored to the whole param name; values like `user_id=42`
 * or `topic=password-reset` are NOT masked (those are entity references, not credentials).
 *
 * An address with a scheme that cannot be taken apart (a password with a raw `#`, `/` or `?`) shows
 * only what follows its last `@`. Anything without a scheme is not an address and comes back as it is,
 * but for its credential params. Never throws. For a text that may hold addresses: `maskUrlsInText`.
 */
export function maskUrlCredentials(rawUrl: string): string {
  if (!SCHEME.test(rawUrl)) return maskParams(rawUrl)
  if (mayHideLogin(rawUrl)) return withheld(rawUrl)
  let u: URL
  try {
    u = new URL(rawUrl)
  } catch {
    return withheld(rawUrl)
  }
  let touched = false
  if (u.username || u.password) {
    u.username = ''
    u.password = ''
    touched = true
  }
  for (const [key, value] of Array.from(u.searchParams)) {
    const shown = isCredentialParam(key) ? MASK : maskUrlsInText(value)
    if (shown !== value) {
      u.searchParams.set(key, shown)
      touched = true
    }
  }
  return maskParams(touched ? u.toString() : rawUrl)
}

/** A text that starts as an address whose password holds a space: `rtsp://admin:a b@host`. */
function isCutBySpace(text: string): boolean {
  const first = /^\S+/.exec(text)?.[0] ?? ''
  const rest = first.replace(SCHEME, '')
  return /^[^:/?#@]+:(?!\d+$)[^@]+$/.test(rest) && text.includes('@', first.length)
}

/** Redact every address in a text and leave the rest of it alone. */
export function maskUrlsInText(text: string): string {
  if (!text.includes('://')) return maskParams(text)
  if (SCHEME.test(text) && (!/\s/.test(text) || isCutBySpace(text))) {
    return /\s/.test(text) ? withheld(text) : maskUrlCredentials(text)
  }
  return maskParams(text.replace(URL_IN_TEXT, maskUrlCredentials))
}

/**
 * Mask URL credentials in EVERY string of an arbitrary payload — the runtime state reads
 * (`deviceState.getSnapshot` / `getCapSlice` / `getAllSnapshots`), the status aggregates,
 * `streamCatalog.getCatalog` and the values a dashboard reads. A camera driver may keep its stream
 * addresses (`rtsp://user:pass@…`, `…&password=…`) in the `stream-catalog` slice, so a view-level
 * read handed the camera password to any non-admin (D783). Only addresses are touched, relative ones
 * included; no key is judged by its name here, so `eventTypeTokens` & co. keep their values.
 */
export function maskUrlCredentialsDeep(data: unknown): unknown {
  if (typeof data === 'string') return maskUrlsInText(data)
  if (Array.isArray(data)) return data.map(maskUrlCredentialsDeep)
  if (typeof data !== 'object' || data === null) return data
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, maskUrlCredentialsDeep(value)]),
  )
}
