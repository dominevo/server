import { describe, expect, it } from 'vitest'
import {
  OpenSubtitlesError,
  createOpenSubtitlesClient,
  openSubtitlesHash,
  type OpenSubtitlesCredentials,
} from '../opensubtitles.js'
import { RateLimitedError, type RemoteFetchInit } from '../remote-fetch.js'
import { recordingLogger } from './helpers.js'

const CREDENTIALS: OpenSubtitlesCredentials = {
  apiKey: 'KEY-abc-123',
  username: 'ann-os',
  password: 'hunter2-pass',
}

interface Call {
  readonly url: string
  readonly init: RemoteFetchInit | undefined
}

function json(value: unknown): Buffer {
  return Buffer.from(JSON.stringify(value))
}

/** A fake at the boundary: answers by URL, records every call. A handler may throw to model an HTTP error. */
function rig(answer: (call: Call, index: number) => Buffer) {
  const calls: Call[] = []
  const fetch = async (url: string, init?: RemoteFetchInit): Promise<Buffer> => {
    const call = { url, init }
    calls.push(call)
    return answer(call, calls.length - 1)
  }
  const logger = recordingLogger()
  const client = createOpenSubtitlesClient({
    fetch,
    credentials: async () => CREDENTIALS,
    version: '1.2.3',
    logger,
    now: () => Date.UTC(2026, 11, 5, 10, 0, 0),
  })
  return { calls, client, logger }
}

describe('openSubtitlesHash', () => {
  const block = (words: readonly bigint[], length: number): Buffer => {
    const out = Buffer.alloc(length)
    words.forEach((word, index) => out.writeBigUInt64LE(word, index * 8))
    return out
  }
  const LIMIT = 65536

  it('is the size plus the 64-bit little-endian words of the first and last 64 KiB', () => {
    const head = block([1n], LIMIT)
    const tail = Buffer.alloc(LIMIT)
    tail[LIMIT - 1] = 1 // last word = 0x0100000000000000
    expect(openSubtitlesHash(2 * LIMIT, head, tail)).toBe('0100000000020001')
  })

  it('an all-zero file hashes to its size', () => {
    expect(openSubtitlesHash(2 * LIMIT, Buffer.alloc(LIMIT), Buffer.alloc(LIMIT))).toBe(
      '0000000000020000',
    )
  })

  it('wraps modulo 2^64', () => {
    const head = block([0xffffffffffffffffn], LIMIT)
    expect(openSubtitlesHash(2 * LIMIT, head, Buffer.alloc(LIMIT))).toBe('000000000001ffff')
  })
})

describe('search', () => {
  const RESULT = {
    data: [
      {
        id: '900',
        attributes: {
          language: 'en',
          release: 'Movie.2020.1080p',
          hearing_impaired: true,
          download_count: 42,
          moviehash_match: true,
          files: [{ file_id: 777, file_name: 'a.srt' }],
        },
      },
      { id: '901', attributes: { language: 'en', files: [] } },
    ],
  }

  it('sends ids, language and hash as lowercase sorted params with the api key and a Dominevo user agent', async () => {
    const { calls, client } = rig(() => json(RESULT))
    const results = await client.search({
      kind: 'movie',
      tmdbId: 603,
      imdbId: null,
      seasonNumber: null,
      episodeNumber: null,
      language: 'EN',
      moviehash: '0100000000020001',
    })
    expect(calls).toHaveLength(1)
    const url = new URL(calls[0]?.url ?? '')
    expect(url.origin + url.pathname).toBe('https://api.opensubtitles.com/api/v1/subtitles')
    expect([...url.searchParams.keys()]).toEqual(['languages', 'moviehash', 'tmdb_id', 'type'])
    expect(url.searchParams.get('languages')).toBe('en')
    expect(url.searchParams.get('moviehash')).toBe('0100000000020001')
    expect(url.searchParams.get('tmdb_id')).toBe('603')
    expect(url.searchParams.get('type')).toBe('movie')
    expect(calls[0]?.init?.headers?.['Api-Key']).toBe('KEY-abc-123')
    expect(calls[0]?.init?.headers?.['User-Agent']).toBe('Dominevo v1.2.3')
    expect(calls[0]?.init?.headers?.['Authorization']).toBeUndefined()
    // a file entry-less result cannot be downloaded: dropped
    expect(results).toEqual([
      {
        id: '900',
        fileId: 777,
        language: 'en',
        release: 'Movie.2020.1080p',
        hearingImpaired: true,
        downloadCount: 42,
        hashMatch: true,
      },
    ])
  })

  it('an episode is asked by the series ids and its season and episode', async () => {
    const { calls, client } = rig(() => json({ data: [] }))
    await client.search({
      kind: 'episode',
      tmdbId: 1399,
      imdbId: 'tt0944947',
      seasonNumber: 2,
      episodeNumber: 5,
      language: 'it',
      moviehash: null,
    })
    const url = new URL(calls[0]?.url ?? '')
    expect(url.searchParams.get('parent_tmdb_id')).toBe('1399')
    expect(url.searchParams.get('season_number')).toBe('2')
    expect(url.searchParams.get('episode_number')).toBe('5')
    expect(url.searchParams.get('type')).toBe('episode')
    expect(url.searchParams.has('moviehash')).toBe(false)
    expect(url.searchParams.has('parent_imdb_id')).toBe(false)
  })

  it('falls back to the imdb id when there is no tmdb id', async () => {
    const { calls, client } = rig(() => json({ data: [] }))
    await client.search({
      kind: 'movie',
      tmdbId: null,
      imdbId: 'tt0133093',
      seasonNumber: null,
      episodeNumber: null,
      language: 'en',
      moviehash: null,
    })
    expect(new URL(calls[0]?.url ?? '').searchParams.get('imdb_id')).toBe('0133093')
  })

  it('a 429 is a typed rate-limited error', async () => {
    const { client } = rig(() => {
      throw new RateLimitedError(3000)
    })
    const error = await client
      .search({
        kind: 'movie',
        tmdbId: 1,
        imdbId: null,
        seasonNumber: null,
        episodeNumber: null,
        language: 'en',
        moviehash: null,
      })
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(OpenSubtitlesError)
    expect(error).toMatchObject({ code: 'rate-limited', retryAfterMs: 3000 })
  })
})

describe('download and quota', () => {
  const answerFlow =
    (downloads: { remaining: number }) =>
    (call: Call): Buffer => {
      if (call.url.endsWith('/login')) return json({ token: 'JWT-1' })
      if (call.url.endsWith('/download'))
        return json({
          link: 'https://dl.opensubtitles.com/file/777.srt',
          remaining: downloads.remaining,
          reset_time_utc: '2026-12-06T00:00:00.000Z',
        })
      return Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nHello\n')
    }

  it('the quota is unknown before any download, then mapped from the download answer', async () => {
    const { client, calls } = rig(answerFlow({ remaining: 17 }))
    expect(client.quota()).toBeNull()
    const got = await client.download(777)
    expect(got.content).toContain('Hello')
    expect(client.quota()).toEqual({
      remaining: 17,
      resetAt: Date.UTC(2026, 11, 6),
    })
    const login = calls.find((call) => call.url.endsWith('/login'))
    expect(JSON.parse(login?.init?.body ?? '{}')).toEqual({
      username: 'ann-os',
      password: 'hunter2-pass',
    })
    const download = calls.find((call) => call.url.endsWith('/download'))
    expect(download?.init?.headers?.['Authorization']).toBe('Bearer JWT-1')
    expect(JSON.parse(download?.init?.body ?? '{}')).toEqual({
      file_id: 777,
      sub_format: 'srt',
    })
  })

  it('the token is cached in memory and refreshed on a 401', async () => {
    let tokens = 0
    let downloads = 0
    const { client, calls } = rig((call) => {
      if (call.url.endsWith('/login')) {
        tokens += 1
        return json({ token: `JWT-${tokens}` })
      }
      if (call.url.endsWith('/download')) {
        downloads += 1
        if (downloads === 2) throw new Error('HTTP 401')
        return json({
          link: 'https://dl.opensubtitles.com/f.srt',
          remaining: 5,
        })
      }
      return Buffer.from('x')
    })
    await client.download(1)
    await client.download(2)
    expect(tokens).toBe(2)
    expect(calls.filter((call) => call.url.endsWith('/login'))).toHaveLength(2)
    const last = calls.filter((call) => call.url.endsWith('/download')).at(-1)
    expect(last?.init?.headers?.['Authorization']).toBe('Bearer JWT-2')
  })

  it('a 406 is quota-exhausted and the quota reads zero until the next UTC midnight', async () => {
    const { client } = rig((call) => {
      if (call.url.endsWith('/login')) return json({ token: 'T' })
      throw new Error('HTTP 406')
    })
    await expect(client.download(1)).rejects.toMatchObject({
      code: 'quota-exhausted',
    })
    expect(client.quota()).toEqual({
      remaining: 0,
      resetAt: Date.UTC(2026, 11, 6),
    })
  })

  it('a missing credential is not-configured and nothing is requested', async () => {
    const calls: string[] = []
    const client = createOpenSubtitlesClient({
      fetch: async (url) => {
        calls.push(url)
        return Buffer.alloc(0)
      },
      credentials: async () => null,
      version: '1.0.0',
      logger: recordingLogger(),
      now: () => 0,
    })
    await expect(client.download(1)).rejects.toMatchObject({
      code: 'not-configured',
    })
    expect(calls).toEqual([])
  })

  it('no secret reaches a log line, even when a request fails', async () => {
    const lines: string[] = []
    const capture = (message: string, extras?: unknown): void => {
      lines.push(`${message} ${JSON.stringify(extras ?? {})}`)
    }
    const logger = {
      debug: capture,
      info: capture,
      warn: capture,
      error: capture,
      child: () => logger,
      withTags: () => logger,
    }
    const client = createOpenSubtitlesClient({
      fetch: async (url) => {
        if (url.endsWith('/login')) return json({ token: 'JWT-SECRET-TOKEN' })
        throw new Error(
          `HTTP 500 for ${url} with KEY-abc-123 and hunter2-pass and JWT-SECRET-TOKEN`,
        )
      },
      credentials: async () => CREDENTIALS,
      version: '1.0.0',
      logger,
      now: () => 0,
    })
    await client.download(1).catch(() => undefined)
    await client
      .search({
        kind: 'movie',
        tmdbId: 1,
        imdbId: null,
        seasonNumber: null,
        episodeNumber: null,
        language: 'en',
        moviehash: null,
      })
      .catch(() => undefined)
    const all = lines.join('\n')
    expect(lines.length).toBeGreaterThan(0)
    for (const secret of ['KEY-abc-123', 'hunter2-pass', 'ann-os', 'JWT-SECRET-TOKEN'])
      expect(all).not.toContain(secret)
  })
})
