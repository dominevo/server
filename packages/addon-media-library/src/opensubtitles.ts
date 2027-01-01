import { open } from 'node:fs/promises'
import type { IScopedLogger } from '@dominevo/types'
import { HttpStatusError, RateLimitedError, type RemoteFetch } from './remote-fetch.js'

const DEFAULT_HOST = 'api.opensubtitles.com'
const DEFAULT_API = `https://${DEFAULT_HOST}/api/v1`
/** The only hosts a login answer may send later requests to. */
const LOGIN_HOSTS: readonly string[] = [DEFAULT_HOST, 'vip-api.opensubtitles.com']
const TOKEN_LIFE_MS = 86_400_000
const LOGIN_SPACING_MS = 1_000
/** The service's limits on `/login`, beside one a second. */
const LOGIN_WINDOWS = [
  { ms: 60_000, most: 10 },
  { ms: 3_600_000, most: 30 },
] as const
const LOG_MESSAGE_CHARS = 160
const HASH_CHUNK = 65_536
const DAY_MS = 86_400_000

export type OpenSubtitlesErrorCode =
  | 'not-configured'
  | 'quota-exhausted'
  | 'rate-limited'
  | 'not-found'
  | 'rejected'
  | 'upstream'
  | 'save-failed'

/** A refusal the caller can name. The message never carries a credential, a token or a URL with a query. */
export class OpenSubtitlesError extends Error {
  constructor(
    readonly code: OpenSubtitlesErrorCode,
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(`${code}: ${message}`)
    this.name = 'OpenSubtitlesError'
  }
}

export interface OpenSubtitlesAccount {
  readonly username: string
  readonly password: string
}

/** `refused`: the service refused this username and password; they are not sent again until they change. */
export type OpenSubtitlesAccountState = 'none' | 'set' | 'refused'

/**
 * What the last download answer said about the day's allowance; `resetAt` is epoch ms, `null` when the answer named none.
 * `remaining: 0` after a 406 means the provider said "exhausted"; it is distinct from no quota object at all
 * (`quota()` returns `null`: unknown, nothing downloaded yet).
 */
export interface OpenSubtitlesQuota {
  readonly remaining: number
  readonly resetAt: number | null
}

export interface SubtitleSearchQuery {
  readonly kind: 'movie' | 'episode'
  /** The movie's ids, or the SERIES' ids for an episode. */
  readonly tmdbId: number | null
  readonly imdbId: string | null
  readonly seasonNumber: number | null
  readonly episodeNumber: number | null
  readonly language: string
  readonly moviehash: string | null
}

export interface SubtitleSearchResult {
  readonly id: string
  readonly fileId: number
  readonly language: string
  readonly release: string
  readonly hearingImpaired: boolean
  readonly downloadCount: number
  readonly hashMatch: boolean
}

export interface DownloadedSubtitle {
  readonly content: string
}

export interface OpenSubtitlesClient {
  search(query: SubtitleSearchQuery): Promise<readonly SubtitleSearchResult[]>
  download(fileId: number): Promise<DownloadedSubtitle>
  /** From the last download answer in this process; `null` before any (unknown, never 0). */
  quota(): OpenSubtitlesQuota | null
  /** What is known of the account as it is set now. Never logs in. */
  accountState(): Promise<OpenSubtitlesAccountState>
}

export interface OpenSubtitlesDeps {
  readonly fetch: RemoteFetch
  /** The application's key, delivered with the build; `null` in a build without one. */
  readonly apiKey: string | null
  /** The operator's own account; `null` unless both username and password are set. */
  readonly account: () => Promise<OpenSubtitlesAccount | null>
  /** The addon's package version, for the `Dominevo v<version>` user agent. */
  readonly version: string
  readonly logger: IScopedLogger
  readonly now: () => number
  readonly sleep?: (ms: number) => Promise<void>
}

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms)
  })

const identityOf = (account: OpenSubtitlesAccount): string =>
  JSON.stringify([account.username, account.password])

/**
 * The OpenSubtitles moviehash: the file size plus every little-endian 64-bit word of the first and the
 * last 64 KiB, modulo 2^64, as 16 hex digits.
 */
export function openSubtitlesHash(size: number, head: Buffer, tail: Buffer): string {
  const mask = (1n << 64n) - 1n
  let sum = BigInt(size)
  for (const chunk of [head, tail]) {
    for (let at = 0; at + 8 <= chunk.length; at += 8) sum = (sum + chunk.readBigUInt64LE(at)) & mask
  }
  return sum.toString(16).padStart(16, '0')
}

/** The moviehash of a readable file; `null` when it is unreadable or under 128 KiB (the scheme is undefined there). */
export async function hashFile(path: string): Promise<string | null> {
  let handle
  try {
    handle = await open(path, 'r')
    const { size } = await handle.stat()
    if (size < HASH_CHUNK * 2) return null
    const head = Buffer.alloc(HASH_CHUNK)
    const tail = Buffer.alloc(HASH_CHUNK)
    await handle.read(head, 0, HASH_CHUNK, 0)
    await handle.read(tail, 0, HASH_CHUNK, size - HASH_CHUNK)
    return openSubtitlesHash(size, head, tail)
  } catch {
    return null
  } finally {
    await handle?.close()
  }
}

/** The status of a failed remote fetch (`HTTP 401`), or `null` for a network failure. Never the message itself: it may echo a secret. */
function statusOf(error: unknown): number | null {
  if (!(error instanceof Error)) return null
  const match = /HTTP (\d{3})/.exec(error.message)
  return match?.[1] === undefined ? null : Number(match[1])
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

function parseJson(body: Buffer): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(body.toString('utf8'))) ?? {}
  } catch {
    return {}
  }
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

function nextUtcMidnight(now: number): number {
  return (Math.floor(now / DAY_MS) + 1) * DAY_MS
}

/** The package's own version, for the user agent; `0` when the manifest is unreadable. */
export function packageVersionOf(manifest: string): string {
  try {
    const parsed = asRecord(JSON.parse(manifest))
    return typeof parsed?.['version'] === 'string' ? parsed['version'] : '0'
  } catch {
    return '0'
  }
}

/** The host a login answer names, if it is one of the service's two; else the default. */
function loginHost(baseUrl: string): string {
  const named = baseUrl.replace(/^https:\/\//i, '').replace(/\/.*$/, '')
  return LOGIN_HOSTS.includes(named) ? named : DEFAULT_HOST
}

/** The service's own sentence about a refusal: secrets removed first, then cut. */
function refusalMessage(body: string, secrets: readonly string[]): string {
  let message = str(parseJson(Buffer.from(body))['message'])
  for (const secret of secrets) {
    if (secret === '') continue
    const literal = secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    message = message.replace(new RegExp(literal, 'gi'), '[removed]')
  }
  return message.slice(0, LOG_MESSAGE_CHARS)
}

export function createOpenSubtitlesClient(deps: OpenSubtitlesDeps): OpenSubtitlesClient {
  const sleep = deps.sleep ?? realSleep
  let session: { identity: string; token: string; host: string; at: number } | null = null
  let quota: OpenSubtitlesQuota | null = null
  /** Whose allowance `quota` is: an account's identity, or '' without login. */
  let quotaOwner = ''
  let refused: string | null = null
  let loginTimes: readonly number[] = []
  let pendingLogin: { identity: string; token: Promise<string> } | null = null

  const live = (): typeof session =>
    session !== null && deps.now() - session.at < TOKEN_LIFE_MS ? session : null

  const api = (): string => `https://${live()?.host ?? DEFAULT_HOST}/api/v1`

  const headers = (apiKey: string, bearer?: string): Record<string, string> => ({
    'Api-Key': apiKey,
    'User-Agent': `Dominevo v${deps.version}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(bearer === undefined ? {} : { Authorization: `Bearer ${bearer}` }),
  })

  const requireKey = (): string => {
    if (deps.apiKey === null) {
      throw new OpenSubtitlesError('not-configured', 'this build has no key for the service')
    }
    return deps.apiKey
  }

  /** The account as set now; a session or an allowance of another one is forgotten. */
  const currentAccount = async (): Promise<{
    account: OpenSubtitlesAccount | null
    state: OpenSubtitlesAccountState
  }> => {
    const account = await deps.account()
    const identity = account === null ? '' : identityOf(account)
    if (session !== null && session.identity !== identity) session = null
    const state = account === null ? 'none' : refused === identity ? 'refused' : 'set'
    if (quota !== null && quotaOwner !== (state === 'set' ? identity : '')) quota = null
    return { account, state }
  }

  /**
   * One call; a failure becomes a typed error that names the status and nothing the remote echoed.
   * `refusedBy` are the statuses that refuse a credential of this call; `secrets`, when given, lets the
   * log keep the service's own message with those removed.
   */
  const call = async (
    what: string,
    url: string,
    init: Parameters<RemoteFetch>[1],
    refusedBy: readonly number[] = [],
    secrets?: readonly string[],
  ): Promise<Buffer> => {
    try {
      return await deps.fetch(url, init)
    } catch (error) {
      if (error instanceof RateLimitedError) {
        deps.logger.warn('opensubtitles rate limited', {
          meta: { what, retryAfterMs: error.retryAfterMs },
        })
        throw new OpenSubtitlesError('rate-limited', 'too many requests', error.retryAfterMs)
      }
      const status = statusOf(error)
      deps.logger.warn('opensubtitles request failed', {
        meta: {
          what,
          status,
          ...(error instanceof HttpStatusError && secrets !== undefined
            ? { message: refusalMessage(error.body, secrets) }
            : {}),
        },
      })
      if (status !== null && refusedBy.includes(status))
        throw new OpenSubtitlesError('rejected', `${what}: refused (HTTP ${status})`)
      if (status === 404) throw new OpenSubtitlesError('not-found', `${what}: not found`)
      if (status === 406)
        throw new OpenSubtitlesError('quota-exhausted', 'the daily download quota is used')
      throw new OpenSubtitlesError(
        'upstream',
        `${what}: failed${status === null ? '' : ` (HTTP ${status})`}`,
      )
    }
  }

  /** Waits out the one-a-second spacing and refuses past the longer limits. */
  const takeLoginSlot = async (): Promise<void> => {
    const now = deps.now()
    const longest = Math.max(...LOGIN_WINDOWS.map((window) => window.ms))
    loginTimes = loginTimes.filter((at) => now - at < longest)
    for (const window of LOGIN_WINDOWS) {
      const inside = loginTimes.filter((at) => now - at < window.ms)
      const oldest = inside[0]
      if (inside.length >= window.most && oldest !== undefined) {
        deps.logger.warn('opensubtitles login held back by its limit', {
          meta: { windowMs: window.ms, attempts: inside.length },
        })
        throw new OpenSubtitlesError('rate-limited', 'too many logins', oldest + window.ms - now)
      }
    }
    const last = loginTimes.at(-1)
    const wait = last === undefined ? 0 : last + LOGIN_SPACING_MS - now
    if (wait > 0) await sleep(wait)
    loginTimes = [...loginTimes, deps.now()]
  }

  /** A refusal here is final for this username and password: they are remembered and not sent again. */
  const sendLogin = async (apiKey: string, account: OpenSubtitlesAccount): Promise<string> => {
    const identity = identityOf(account)
    if (refused === identity) throw new OpenSubtitlesError('rejected', 'login: refused before')
    await takeLoginSlot()
    let answer: Buffer
    try {
      answer = await call(
        'login',
        `${DEFAULT_API}/login`,
        {
          headers: headers(apiKey),
          body: JSON.stringify({ username: account.username, password: account.password }),
          readErrorBody: true,
        },
        [400, 401, 403],
        [account.username, account.password, apiKey],
      )
    } catch (error) {
      if (error instanceof OpenSubtitlesError && error.code === 'rejected') refused = identity
      throw error
    }
    const info = parseJson(answer)
    const token = str(info['token'])
    if (token === '') throw new OpenSubtitlesError('upstream', 'login answered no token')
    session = { identity, token, host: loginHost(str(info['base_url'])), at: deps.now() }
    return token
  }

  /** The live token, else one login shared by whoever asks while it runs. */
  const tokenFor = (apiKey: string, account: OpenSubtitlesAccount): Promise<string> => {
    const identity = identityOf(account)
    const held = live()
    if (held !== null && held.identity === identity) return Promise.resolve(held.token)
    if (pendingLogin?.identity === identity) return pendingLogin.token
    const token = sendLogin(apiKey, account).finally(() => {
      pendingLogin = null
    })
    pendingLogin = { identity, token }
    return token
  }

  /** `bearer` absent: without login, with the key alone. */
  const requestDownload = (apiKey: string, fileId: number, bearer?: string): Promise<Buffer> =>
    call(
      'download',
      `${bearer === undefined ? DEFAULT_API : api()}/download`,
      {
        headers: headers(apiKey, bearer),
        body: JSON.stringify({ file_id: fileId, sub_format: 'srt' }),
      },
      bearer === undefined ? [] : [401, 403],
    )

  /** Only a token refused on `/download` renews the login, once; `/login`'s own refusal is thrown as is. */
  const asAccount = async (
    apiKey: string,
    account: OpenSubtitlesAccount,
    fileId: number,
  ): Promise<Buffer> => {
    const token = await tokenFor(apiKey, account)
    try {
      return await requestDownload(apiKey, fileId, token)
    } catch (error) {
      if (!(error instanceof OpenSubtitlesError) || error.code !== 'rejected') throw error
      session = null
      deps.logger.info('opensubtitles token refreshed after a refusal')
      return requestDownload(apiKey, fileId, await tokenFor(apiKey, account))
    }
  }

  /** One spend of `owner`'s allowance; a used-up one is remembered as zero for them. */
  const spendAs = async (
    owner: string,
    run: () => Promise<Buffer>,
  ): Promise<{ answer: Buffer; owner: string }> => {
    try {
      return { answer: await run(), owner }
    } catch (error) {
      if (error instanceof OpenSubtitlesError && error.code === 'quota-exhausted') {
        quota = { remaining: 0, resetAt: nextUtcMidnight(deps.now()) }
        quotaOwner = owner
      }
      throw error
    }
  }

  /** As the account when there is one the service accepts, else without login. */
  const spend = async (
    apiKey: string,
    fileId: number,
  ): Promise<{ answer: Buffer; owner: string }> => {
    const anonymously = () => spendAs('', () => requestDownload(apiKey, fileId))
    const { account, state } = await currentAccount()
    if (account === null || state === 'refused') return anonymously()
    const owner = identityOf(account)
    try {
      return await spendAs(owner, () => asAccount(apiKey, account, fileId))
    } catch (error) {
      // A login refused just now: the person is not stuck, the download goes on without it.
      if (refused !== owner) throw error
      deps.logger.info('opensubtitles account refused: downloading without login')
      return anonymously()
    }
  }

  return {
    quota: () => quota,

    accountState: async () => (await currentAccount()).state,

    async search(query) {
      const apiKey = requireKey()
      const params = new Map<string, string>([
        ['languages', query.language.trim().toLowerCase()],
        ['type', query.kind],
      ])
      const imdb = query.imdbId?.replace(/^tt/i, '') ?? null
      const prefix = query.kind === 'episode' ? 'parent_' : ''
      if (query.tmdbId !== null) params.set(`${prefix}tmdb_id`, String(query.tmdbId))
      else if (imdb !== null && imdb !== '') params.set(`${prefix}imdb_id`, imdb)
      if (query.kind === 'episode') {
        if (query.seasonNumber !== null) params.set('season_number', String(query.seasonNumber))
        if (query.episodeNumber !== null) params.set('episode_number', String(query.episodeNumber))
      }
      if (query.moviehash !== null) params.set('moviehash', query.moviehash)
      const search = [...params.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
        .join('&')
      const body = await call('search', `${api()}/subtitles?${search}`, {
        headers: headers(apiKey),
      })
      const data = parseJson(body)['data']
      const results: SubtitleSearchResult[] = []
      for (const entry of Array.isArray(data) ? data : []) {
        const row = asRecord(entry)
        const attributes = asRecord(row?.['attributes'])
        const files = attributes?.['files']
        const first = asRecord(Array.isArray(files) ? files[0] : null)
        const fileId = num(first?.['file_id'])
        if (row === null || attributes === null || fileId === null) continue
        results.push({
          id: str(row['id']),
          fileId,
          language: str(attributes['language']),
          release: str(attributes['release']),
          hearingImpaired: attributes['hearing_impaired'] === true,
          downloadCount: num(attributes['download_count']) ?? 0,
          hashMatch: attributes['moviehash_match'] === true,
        })
      }
      return results
    },

    async download(fileId) {
      const { answer, owner } = await spend(requireKey(), fileId)
      const info = parseJson(answer)
      const link = str(info['link'])
      if (link === '') throw new OpenSubtitlesError('not-found', 'the download answered no link')
      const remaining = num(info['remaining'])
      const reset = Date.parse(str(info['reset_time_utc']))
      if (remaining !== null) {
        quotaOwner = owner
        quota = {
          remaining,
          resetAt: Number.isNaN(reset) ? nextUtcMidnight(deps.now()) : reset,
        }
      }
      const file = await call('download-file', link, {
        headers: { 'User-Agent': `Dominevo v${deps.version}` },
      })
      return { content: file.toString('utf8') }
    },
  }
}
