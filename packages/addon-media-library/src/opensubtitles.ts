import { open } from 'node:fs/promises'
import type { IScopedLogger } from '@dominevo/types'
import { RateLimitedError, type RemoteFetch } from './remote-fetch.js'

const API = 'https://api.opensubtitles.com/api/v1'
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

export interface OpenSubtitlesCredentials {
  readonly apiKey: string
  readonly username: string
  readonly password: string
}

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
}

export interface OpenSubtitlesDeps {
  readonly fetch: RemoteFetch
  /** `null` when the operator has not set the key, the username and the password. */
  readonly credentials: () => Promise<OpenSubtitlesCredentials | null>
  /** The addon's package version, for the `Dominevo v<version>` user agent. */
  readonly version: string
  readonly logger: IScopedLogger
  readonly now: () => number
}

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

export function createOpenSubtitlesClient(deps: OpenSubtitlesDeps): OpenSubtitlesClient {
  let token: string | null = null
  let quota: OpenSubtitlesQuota | null = null

  const headers = (apiKey: string, bearer?: string): Record<string, string> => ({
    'Api-Key': apiKey,
    'User-Agent': `Dominevo v${deps.version}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(bearer === undefined ? {} : { Authorization: `Bearer ${bearer}` }),
  })

  const credentials = async (): Promise<OpenSubtitlesCredentials> => {
    const found = await deps.credentials()
    if (found === null || found.apiKey === '' || found.username === '' || found.password === '') {
      throw new OpenSubtitlesError('not-configured', 'set the API key, username and password')
    }
    return found
  }

  /** One call; a failure becomes a typed error that names the status and nothing the remote echoed. */
  const call = async (
    what: string,
    url: string,
    init: Parameters<RemoteFetch>[1],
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
        meta: { what, status },
      })
      if (status === 401 || status === 403)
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

  const login = async (creds: OpenSubtitlesCredentials): Promise<string> => {
    const body = await call('login', `${API}/login`, {
      headers: headers(creds.apiKey),
      body: JSON.stringify({
        username: creds.username,
        password: creds.password,
      }),
    })
    const next = str(parseJson(body)['token'])
    if (next === '') throw new OpenSubtitlesError('rejected', 'login answered no token')
    token = next
    return next
  }

  const authorised = async (
    creds: OpenSubtitlesCredentials,
    run: (bearer: string) => Promise<Buffer>,
  ): Promise<Buffer> => {
    try {
      return await run(token ?? (await login(creds)))
    } catch (error) {
      if (!(error instanceof OpenSubtitlesError) || error.code !== 'rejected') throw error
      token = null
      deps.logger.info('opensubtitles token refreshed after a refusal')
      return run(await login(creds))
    }
  }

  return {
    quota: () => quota,

    async search(query) {
      const creds = await credentials()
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
      const body = await call('search', `${API}/subtitles?${search}`, {
        headers: headers(creds.apiKey),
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
      const creds = await credentials()
      let answer: Buffer
      try {
        answer = await authorised(creds, (bearer) =>
          call('download', `${API}/download`, {
            headers: headers(creds.apiKey, bearer),
            body: JSON.stringify({ file_id: fileId, sub_format: 'srt' }),
          }),
        )
      } catch (error) {
        if (error instanceof OpenSubtitlesError && error.code === 'quota-exhausted') {
          quota = { remaining: 0, resetAt: nextUtcMidnight(deps.now()) }
        }
        throw error
      }
      const info = parseJson(answer)
      const link = str(info['link'])
      if (link === '') throw new OpenSubtitlesError('not-found', 'the download answered no link')
      const remaining = num(info['remaining'])
      const reset = Date.parse(str(info['reset_time_utc']))
      if (remaining !== null) {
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
