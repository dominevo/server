/**
 * media-urls — how the media data plane is reached and authenticated, pure.
 *
 * The host's kit elects the media origin and decides, per URL, whether a
 * credential travels (`useKitMediaOrigin`, `useAuthHeaders`): the plugin only
 * joins a hub-relative path to that origin.
 *
 * A `<video>` element cannot carry headers, so a web viewer pointed at ANOTHER
 * origin has no credential a video can send: the player says so instead of a
 * silent 401 (`videoPlaybackSupported`).
 */
export interface MediaUrls {
  /** False while the media origin is still being elected: build the PLAY url only once true. */
  readonly settled: boolean
  /** The hub the data plane lives on. */
  readonly serverUrl: string | null
  /** Absolute URL of a hub-relative path; `null` when there is no hub address yet. */
  readonly resolve: (path: string | null) => string | null
  /** The credential headers for one absolute URL, or `undefined` when none travels. */
  readonly headersFor: (url: string) => Readonly<Record<string, string>> | undefined
  /** The elected origin failed a media request: the kit falls back to the connected hub at once. */
  readonly reportOriginFailure: () => void
}

/** Absolute URL of a path or URL against the origin; `data:` and absolute URLs pass through. */
export function absoluteMediaPath(
  serverUrl: string | null,
  pathOrUrl: string | undefined,
): string | null {
  if (pathOrUrl === undefined || pathOrUrl.length === 0) return null
  if (pathOrUrl.startsWith('data:') || /^https?:\/\//i.test(pathOrUrl)) return pathOrUrl
  if (serverUrl === null || serverUrl.length === 0) return null
  const base = serverUrl.replace(/\/+$/, '')
  return pathOrUrl.startsWith('/') ? `${base}${pathOrUrl}` : `${base}/${pathOrUrl}`
}

/** An image / video source for a hub URL, carrying the credential the kit says that URL needs. */
export function authedSource(
  uri: string,
  headersFor: MediaUrls['headersFor'],
): { readonly uri: string; readonly headers?: Readonly<Record<string, string>> } {
  const headers = headersFor(uri)
  return headers === undefined ? { uri } : { uri, headers }
}

export function buildMediaUrls(
  origin: string | null,
  settled: boolean,
  headersFor: MediaUrls['headersFor'],
  reportOriginFailure: () => void = () => undefined,
): MediaUrls {
  return {
    settled,
    serverUrl: origin,
    resolve: (path) => (path === null ? null : absoluteMediaPath(origin, path)),
    headersFor,
    reportOriginFailure,
  }
}

export interface VideoSupportInput {
  /** `Platform.OS`. */
  readonly platform: string
  readonly serverUrl: string | null
  /** `window.location.origin`, or null off-browser. */
  readonly pageOrigin: string | null
}

/** False for a web page that is not on the hub's origin: its `<video>` has no way to authenticate. */
export function videoPlaybackSupported(input: VideoSupportInput): boolean {
  if (input.platform !== 'web') return true
  if (input.serverUrl === null || input.pageOrigin === null) return true
  try {
    return new URL(input.serverUrl).origin === input.pageOrigin
  } catch {
    return false
  }
}

/** The origin of the page the app runs in (the web build); `null` on a phone. */
export function pageOrigin(): string | null {
  const loc: unknown = Reflect.get(globalThis, 'location')
  if (typeof loc !== 'object' || loc === null) return null
  const origin: unknown = Reflect.get(loc, 'origin')
  return typeof origin === 'string' && origin.length > 0 ? origin : null
}
