import type { EpisodeStep, IScopedLogger } from '@dominevo/types'
import { EpisodeTracker } from '@dominevo/types'
import { RetryPause } from './retry-pause'

export interface CloudflareTurnConfig {
  /**
   * Cloudflare Realtime TURN app's "Token ID" (also called "Key ID" in the
   * dashboard). Pasted into the `accountId` field for historical reasons —
   * Cloudflare's docs use both naming conventions.
   */
  readonly accountId: string
  /** Cloudflare Realtime TURN app's API Token (bearer credential). */
  readonly apiToken: string
}

type TurnServer = { urls: string | string[]; username?: string; credential?: string }

export type TestCredentialsResult =
  | {
      ok: true
      urlCount: number
      hasCredentials: boolean
      firstUrl?: string
    }
  | {
      ok: false
      status?: number
      body: string
      hint?: string
    }

/**
 * Cloudflare returns ICE servers in several flavours depending on which
 * endpoint variant + dashboard age:
 *
 *   A) `{ iceServers: { urls: [...], username, credential } }`        — single ICE server object
 *   B) `{ iceServers: [ { urls, username, credential }, ... ] }`      — array of objects
 *   C) `{ urls: [...], username, credential }`                        — flat (no iceServers wrap)
 *   D) `{ urls: 'stun:...', ... }` (single string instead of array)
 *
 * `parseCloudflareTurnResponse` normalises all of them into our
 * canonical `TurnServer[]`. Returns `[]` when the payload doesn't carry
 * any usable URL (caller logs + falls back to stale cache).
 */
function parseCloudflareTurnResponse(body: unknown): readonly TurnServer[] {
  if (!body || typeof body !== 'object') return []
  const b = body as Record<string, unknown>
  // C+D: flat — body itself is an ICE server.
  if ('urls' in b) {
    const s = coerceTurnServer(b)
    return s ? [s] : []
  }
  const ice = b['iceServers']
  if (!ice) return []
  // B: array of servers.
  if (Array.isArray(ice)) {
    return ice
      .map((entry) =>
        entry && typeof entry === 'object'
          ? coerceTurnServer(entry as Record<string, unknown>)
          : null,
      )
      .filter((s): s is TurnServer => s !== null)
  }
  // A: nested single object.
  if (typeof ice === 'object') {
    const s = coerceTurnServer(ice as Record<string, unknown>)
    return s ? [s] : []
  }
  return []
}

function coerceTurnServer(obj: Record<string, unknown>): TurnServer | null {
  const urls = obj['urls']
  if (!urls) return null
  let normalisedUrls: string | string[]
  if (Array.isArray(urls)) {
    const strs = urls.filter((u): u is string => typeof u === 'string')
    if (strs.length === 0) return null
    normalisedUrls = strs
  } else if (typeof urls === 'string') {
    normalisedUrls = urls
  } else {
    return null
  }
  const username = obj['username']
  const credential = obj['credential']
  return {
    urls: normalisedUrls,
    ...(typeof username === 'string' ? { username } : {}),
    ...(typeof credential === 'string' ? { credential } : {}),
  }
}

const TURN_API_BASE = 'https://rtc.live.cloudflare.com/v1/turn/keys'

/**
 * Credential lifetime (seconds) requested from Cloudflare. The hub
 * refreshes well before expiry; consumers (WebRTC sessions) get them
 * fresh per ICE-server enumeration.
 */
const TTL_SECONDS = 86_400
/** Refresh slightly before TTL/2 so a slow request never returns expired creds. */
const REFRESH_BEFORE_MS = (TTL_SECONDS * 1000) / 2

/** A fetch that gave no servers: `reason` names the kind of failure, `meta` what the log line carries. */
interface FetchFailure {
  readonly reason: string
  readonly message: string
  readonly meta: Readonly<Record<string, unknown>>
}

type FetchOutcome =
  | { readonly ok: true; readonly servers: readonly TurnServer[] }
  | { readonly ok: false; readonly failure: FetchFailure }

/** The one condition this service follows: the credential fetch fails. */
const FETCH_EPISODE = 'fetch'

interface CachedServers {
  readonly servers: readonly TurnServer[]
  readonly fetchedAt: number
}

/**
 * Cloudflare TURN/STUN provider.
 *
 * Implements the `turn-provider` capability. On each call, returns the
 * cached short-lived ICE servers (refreshed in the background ~12h
 * before expiry). The first call kicks off the initial fetch — until
 * it completes, an empty list is returned so the WebRTC layer falls
 * back to other providers / no TURN.
 *
 * A fetch that failed is not repeated by the next caller: the service waits a pause that doubles
 * with each failure in a row, up to a ceiling, and answers from what it holds meanwhile. A failing
 * stretch is one episode in the log: its start, a change of reason and its end are said, the
 * repeats are debug. Changed settings make a new service, which tries at once.
 */
export class CloudflareTurnService {
  readonly id = 'cloudflare-turn'
  readonly name = 'Cloudflare TURN'

  private cached: CachedServers | null = null
  /** In-flight refresh promise — coalesces concurrent fetches. */
  private inflight: Promise<readonly TurnServer[]> | null = null

  private readonly pause: RetryPause
  private readonly episodes: EpisodeTracker

  constructor(
    private readonly config: CloudflareTurnConfig,
    private readonly logger: IScopedLogger,
    private readonly now: () => number = Date.now,
  ) {
    this.pause = new RetryPause(now)
    this.episodes = new EpisodeTracker(now)
  }

  /**
   * One-shot probe used by the settings UI's "Test credentials" button.
   * Bypasses the cache so the operator sees what the LIVE Cloudflare
   * response is for the currently-typed credentials. Returns a
   * structured success/failure envelope so the form can render a clear
   * outcome (✓ with server count, ✗ with status + body).
   */
  async testCredentials(): Promise<TestCredentialsResult> {
    if (!this.config.accountId || !this.config.apiToken) {
      return {
        ok: false,
        body: 'TURN Key ID and API Token must both be filled before testing.',
      }
    }
    const url = `${TURN_API_BASE}/${encodeURIComponent(this.config.accountId)}/credentials/generate-ice-servers`
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: TTL_SECONDS }),
      })
    } catch (err) {
      return {
        ok: false,
        body: `Network error: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      const looksLikeKeyMismatch = res.status === 404 && text.includes('cannot find specified key')
      const hint = looksLikeKeyMismatch
        ? 'The "TURN Key ID" does not match any of your TURN apps. Open dash.cloudflare.com → Realtime → TURN and copy the Token ID shown on that page (not the Cloudflare Account ID).'
        : res.status === 401 || res.status === 403
          ? "Authentication failed — the API Token is invalid or doesn't belong to this TURN app. Regenerate the API Token from the TURN app's page."
          : undefined
      return {
        ok: false,
        status: res.status,
        body: text.slice(0, 500),
        ...(hint ? { hint } : {}),
      }
    }
    let body: unknown
    try {
      body = await res.json()
    } catch {
      return { ok: false, body: 'Response was not JSON' }
    }
    const servers = parseCloudflareTurnResponse(body)
    if (servers.length === 0) {
      return {
        ok: false,
        body: `Could not parse ICE servers from response. Raw: ${JSON.stringify(body).slice(0, 400)}`,
      }
    }
    const totalUrls = servers.reduce((n, s) => n + (Array.isArray(s.urls) ? s.urls.length : 1), 0)
    const hasCredentials = servers.some((s) => s.username && s.credential)
    const firstServer = servers[0]
    const firstUrl = firstServer
      ? Array.isArray(firstServer.urls)
        ? firstServer.urls[0]
        : firstServer.urls
      : undefined
    return {
      ok: true,
      urlCount: totalUrls,
      hasCredentials,
      ...(firstUrl ? { firstUrl: String(firstUrl) } : {}),
    }
  }

  async getTurnServers(): Promise<readonly TurnServer[]> {
    if (!this.config.accountId || !this.config.apiToken) {
      // Not configuring Cloudflare TURN is a valid state (LAN-only / other TURN
      // provider), so a per-session "not configured" is expected, not a fault.
      this.logger.debug('Cloudflare TURN: credentials not configured — skipping fetch')
      return []
    }
    const held = this.cached?.servers ?? []
    if (this.cached && this.now() - this.cached.fetchedAt < REFRESH_BEFORE_MS) return held
    // An attempt already runs, or the last one failed and its pause is not over: nothing is asked.
    if (this.inflight === null && !this.pause.mayTry()) return held
    // Past the halfway mark the cache still holds: it is served while the refresh runs. Cold, the
    // first fetch is awaited so the consumer does not see [] when credentials ARE configured.
    const refreshed = this.refresh()
    if (this.cached) {
      void refreshed.catch(() => undefined)
      return held
    }
    return refreshed
  }

  /** One attempt at a time: whoever asks while it runs gets the same answer. */
  private async refresh(): Promise<readonly TurnServer[]> {
    if (this.inflight) return this.inflight
    this.inflight = this.attempt().finally(() => {
      this.inflight = null
    })
    return this.inflight
  }

  private async attempt(): Promise<readonly TurnServer[]> {
    const outcome = await this.doFetch()
    if (!outcome.ok) {
      const pauseMs = this.pause.failed()
      this.sayFailure(
        outcome.failure,
        this.episodes.observe(FETCH_EPISODE, outcome.failure.reason),
        pauseMs,
      )
      return this.cached?.servers ?? []
    }
    this.pause.succeeded()
    this.cached = { servers: outcome.servers, fetchedAt: this.now() }
    const ended = this.episodes.end(FETCH_EPISODE)
    if (ended !== null) {
      this.logger.info('Cloudflare TURN fetch works again', {
        meta: { was: ended.reason, durationMs: ended.durationMs, repeats: ended.repeats },
      })
    }
    return outcome.servers
  }

  /** The start of a failing stretch, a new reason and a very long one are errors; a repeat is debug. */
  private sayFailure(failure: FetchFailure, step: EpisodeStep, pauseMs: number): void {
    const meta = { ...failure.meta, reason: failure.reason, nextAttemptInMs: pauseMs }
    if (step.kind === 'repeat') return this.logger.debug(failure.message, { meta })
    if (step.kind === 'continuing') {
      return this.logger.error(failure.message, {
        meta: { ...meta, failingForMs: step.durationMs, repeats: step.repeats },
      })
    }
    this.logger.error(failure.message, { meta })
  }

  private async doFetch(): Promise<FetchOutcome> {
    const url = `${TURN_API_BASE}/${encodeURIComponent(this.config.accountId)}/credentials/generate-ice-servers`
    this.logger.debug('Fetching TURN servers from Cloudflare', { meta: { url } })
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ttl: TTL_SECONDS }),
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return failed('network', 'Cloudflare TURN fetch failed (network error)', { error: msg })
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      // 404 "cannot find specified key" is the operator-actionable hint:
      // the TURN Key ID field was filled with the wrong value (most often
      // the Cloudflare Account ID instead of the per-app Token ID).
      const looksLikeKeyMismatch = res.status === 404 && text.includes('cannot find specified key')
      // Mask all but the first/last 4 chars of the key so it's safe to
      // log + paste into a bug report.
      const k = this.config.accountId
      const keyMasked = k.length > 8 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '***'
      return failed(`http-${res.status}`, 'Cloudflare TURN fetch failed', {
        status: res.status,
        statusText: res.statusText,
        body: text.slice(0, 500),
        url: `${TURN_API_BASE}/${keyMasked}/credentials/generate-ice-servers`,
        keyMasked,
        tokenLength: this.config.apiToken.length,
        hint: looksLikeKeyMismatch
          ? 'The "TURN Key ID" field does NOT accept the Cloudflare Account ID. Open dash.cloudflare.com → Realtime → TURN and copy the Token ID shown there (a separate hex id from your account).'
          : undefined,
      })
    }
    let body: unknown
    try {
      body = await res.json()
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return failed('not-json', 'Cloudflare TURN response not JSON', { error: msg })
    }
    const servers = parseCloudflareTurnResponse(body)
    if (servers.length === 0) {
      return failed('no-servers', 'Cloudflare TURN response had no usable ICE servers', {
        body: JSON.stringify(body).slice(0, 800),
      })
    }
    const totalUrls = servers.reduce((n, s) => n + (Array.isArray(s.urls) ? s.urls.length : 1), 0)
    const hasCredentials = servers.some((s) => s.username && s.credential)
    this.logger.info('Cloudflare TURN servers fetched', {
      meta: {
        serverCount: servers.length,
        urlCount: totalUrls,
        hasCredentials,
        ttlSeconds: TTL_SECONDS,
      },
    })
    return { ok: true, servers }
  }
}

function failed(
  reason: string,
  message: string,
  meta: Readonly<Record<string, unknown>>,
): FetchOutcome {
  return { ok: false, failure: { reason, message, meta } }
}
