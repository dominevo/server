/**
 * cors-policy — which browser origins may READ this hub's responses (D707).
 *
 * The viewer PWA is hosted at {@link VIEWER_PWA_ORIGIN} and talks to each
 * operator's own hub straight from the browser — no proxy, no cloud. Before
 * D707 the hub answered every request with `Access-Control-Allow-Origin: *`,
 * which let ANY web page a user visited read any hub response its script could
 * reach (an unauthenticated probe of a LAN hub, for one). The policy is now an
 * allowlist:
 *
 *  - the hub's OWN origin — the `Origin` whose host is the request's `Host`
 *    (or `X-Forwarded-Host`, which a relay such as the Home Assistant panel
 *    proxy sets to ITS origin). Same-origin calls never needed CORS; this
 *    entry exists for the WebSocket check, where a browser always sends
 *    `Origin` and the native clients send their target's;
 *  - any of the hub's OWN ADDRESSES — an `Origin` whose `host[:port]` is one
 *    the `local-network` palette names (every row, role and listener origin:
 *    the LAN address, the public tunnel, the mesh, custom addresses). The
 *    desktop viewer loads its bundle from one address and signs in to another;
 *    that is cross-origin, yet both are this hub. The palette is read off the
 *    request path into a snapshot (`own-origin-snapshot.ts`); the verdict only
 *    reads the snapshot's hosts, so it stays synchronous. Reason `own-host`;
 *  - {@link VIEWER_PWA_ORIGIN}, the hosted viewer;
 *  - {@link OPAQUE_ORIGIN} (`null`): the native app's OTA-bundled embed is a
 *    `file://` page inside a WKWebView, whose origin is opaque. Removing it
 *    breaks live view on iOS;
 *  - {@link DESKTOP_VIEWER_ORIGIN} (`dominevo-viewer://app`): the desktop
 *    shell serves its bundled viewer from this privileged scheme. Exactly that
 *    string; any other host under the scheme is denied;
 *  - the operator's extras (`auth.corsOrigins`, System → Authentication,
 *    read live from the settings store). The built-ins above are a floor that
 *    holds before the store is open. The hub's own public address needs no
 *    entry: a browser on it is the `own-host` case above.
 *
 * The answer to an allowed origin REFLECTS it exactly — never `*` — and never
 * carries `Access-Control-Allow-Credentials`. The cross-origin viewer
 * authenticates with a bearer token in `Authorization` (or tRPC
 * `connectionParams` on the socket), which needs no credentials mode; the
 * httpOnly session cookie therefore never rides a cross-origin request, so the
 * cookie-gated surfaces (`auth.exchangeSession`, `/api/embed-auth`, the
 * admin-ui) stay same-origin by construction.
 *
 * Pure: no Fastify, no I/O — `register-cors-policy.ts` is the glue.
 */
import {
  DESKTOP_VIEWER_ORIGIN,
  normalizeOrigin,
  OPAQUE_ORIGIN,
  type ParsedOriginList,
  readOriginSetting,
} from '@dominevo/server/system'

export { DESKTOP_VIEWER_ORIGIN, normalizeOrigin, OPAQUE_ORIGIN, type ParsedOriginList }

/** The hosted viewer PWA (operator decision 2026-10-06). */
export const VIEWER_PWA_ORIGIN = 'https://viewer.dominevo.app'

/** Every method a hub route answers. */
export const CORS_ALLOWED_METHODS = 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS'

/**
 * Request headers a cross-origin caller may send. `authorization` is the
 * whole point; `range` is recorded-media seeking; the `trpc-*` / `x-trpc-*`
 * names are what `@trpc/client` links may add; `x-dominevo-lang` is the
 * language the SDK sends on every request; `x-dominevo-talk-session` names a
 * talk session outside the address. NOT `x-dominevo-exchange`:
 * the cookie→bearer exchange is a same-origin mechanism and a cross-origin
 * page has no business asking for it.
 */
export const CORS_ALLOWED_HEADERS =
  'authorization, content-type, range, if-range, if-none-match, cache-control, trpc-accept, x-trpc-source, x-trpc-batch-mode, x-dominevo-lang, x-dominevo-talk-session'

/**
 * Response headers a cross-origin script may read. The byte-range trio is
 * recorded playback (a seek reads `content-range`); `content-disposition` is
 * export downloads; `retry-after` is the rate limiter; the `x-dominevo-*`
 * trio is the clip-still contract (a 204 that says WHY there is no image).
 */
export const CORS_EXPOSED_HEADERS =
  'content-range, accept-ranges, content-length, content-disposition, etag, retry-after, x-dominevo-reason, x-dominevo-reason-code, x-dominevo-disposition'

/** Preflight cache. Chromium caps at 7200 s; Firefox honours up to 86400. */
export const CORS_PREFLIGHT_MAX_AGE_SEC = 7200

/** The facts the verdict reads off a request. */
export interface CorsRequestFacts {
  readonly origin: string | undefined
  readonly host: string | undefined
  readonly forwardedHost: string | undefined
}

export type CorsAllowReason = 'own-host' | 'listed'

export type CorsVerdict =
  /** No `Origin` header: not a CORS request (native fetch, curl, a server). */
  | { readonly kind: 'no-origin' }
  | { readonly kind: 'allowed'; readonly origin: string; readonly reason: CorsAllowReason }
  | { readonly kind: 'denied'; readonly origin: string }

/** Read the stored `auth.corsOrigins` value (a list, or one comma/space separated string). */
export function parseConfiguredOrigins(value: unknown): ParsedOriginList {
  const entries: readonly unknown[] = Array.isArray(value) ? value : readOriginSetting(value)
  const origins: string[] = []
  const rejected: string[] = []
  for (const entry of entries) {
    if (typeof entry !== 'string') {
      rejected.push(String(entry))
      continue
    }
    const normalized = normalizeOrigin(entry)
    if (normalized === null) rejected.push(entry)
    else origins.push(normalized)
  }
  return { origins, rejected }
}

/** The built-in entries. */
export function builtInOrigins(): readonly string[] {
  return [VIEWER_PWA_ORIGIN, OPAQUE_ORIGIN, DESKTOP_VIEWER_ORIGIN]
}

/** The first value of a possibly comma-joined forwarding header, lower case. */
function firstHost(value: string | undefined): string | null {
  if (value === undefined) return null
  const first = value.split(',')[0]?.trim().toLowerCase() ?? ''
  return first.length > 0 ? first : null
}

/** `host[:port]` of an http(s) origin, or null. */
function hostOfOrigin(origin: string): string | null {
  if (origin === OPAQUE_ORIGIN || origin === DESKTOP_VIEWER_ORIGIN) return null
  try {
    return new URL(origin).host.toLowerCase()
  } catch {
    return null
  }
}

const NO_HOSTS: ReadonlySet<string> = new Set()

/** The `host[:port]` of each http(s) origin, lower case; anything else is skipped. */
export function hostsOfOrigins(origins: readonly string[]): ReadonlySet<string> {
  const hosts = new Set<string>()
  for (const origin of origins) {
    const host = hostOfOrigin(origin)
    if (host !== null) hosts.add(host)
  }
  return hosts
}

/**
 * Judge one request's `Origin`. `listed` is the full allowlist (built-ins and
 * the operator's extras), already normalised. `ownHubHosts` is the
 * `host[:port]` of every address the hub's palette names (see
 * {@link hostsOfOrigins}); the request's own Host needs no entry there. The hub's
 * own address is `own-host` also when the operator listed it.
 */
export function judgeCorsOrigin(
  facts: CorsRequestFacts,
  listed: ReadonlySet<string>,
  ownHubHosts: ReadonlySet<string> = NO_HOSTS,
): CorsVerdict {
  const raw = facts.origin
  if (raw === undefined || raw.length === 0) return { kind: 'no-origin' }
  const normalized = normalizeOrigin(raw)
  if (normalized === null) return { kind: 'denied', origin: raw }
  const originHost = hostOfOrigin(normalized)
  if (originHost !== null) {
    const ownHosts = [firstHost(facts.host), firstHost(facts.forwardedHost)]
    if (ownHosts.includes(originHost) || ownHubHosts.has(originHost)) {
      return { kind: 'allowed', origin: raw, reason: 'own-host' }
    }
  }
  if (listed.has(normalized)) return { kind: 'allowed', origin: raw, reason: 'listed' }
  return { kind: 'denied', origin: raw }
}

/** What a preflight asked for, beyond the method. */
export interface CorsPreflightFacts {
  /** `Access-Control-Request-Private-Network: true` (Chromium PNA). */
  readonly requestPrivateNetwork: boolean
}

/**
 * The headers an ALLOWED origin gets. `preflight` adds the method/header
 * grants and the cache lifetime. The origin is the exact one the browser
 * sent — reflecting it is what lets the browser hand the response to the
 * page, and `Vary: Origin` (set by the glue on every response) keeps a cache
 * from serving one origin's answer to another.
 */
export function corsResponseHeaders(
  origin: string,
  preflight: CorsPreflightFacts | null,
): Readonly<Record<string, string>> {
  const base: Record<string, string> = {
    'access-control-allow-origin': origin,
    'access-control-expose-headers': CORS_EXPOSED_HEADERS,
  }
  if (preflight === null) return base
  return {
    ...base,
    'access-control-allow-methods': CORS_ALLOWED_METHODS,
    'access-control-allow-headers': CORS_ALLOWED_HEADERS,
    'access-control-max-age': String(CORS_PREFLIGHT_MAX_AGE_SEC),
    // A public origin (the PWA) calling a LAN hub is a "private network"
    // request to Chromium; its preflight must be answered explicitly.
    ...(preflight.requestPrivateNetwork ? { 'access-control-allow-private-network': 'true' } : {}),
  }
}

/** Append `token` to a `Vary` value unless it is already there. */
export function appendVary(existing: string | undefined, token: string): string {
  if (existing === undefined || existing.trim().length === 0) return token
  const parts = existing.split(',').map((p) => p.trim().toLowerCase())
  if (parts.includes('*') || parts.includes(token.toLowerCase())) return existing
  return `${existing}, ${token}`
}
