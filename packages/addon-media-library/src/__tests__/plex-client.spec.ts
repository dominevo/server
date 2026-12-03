import { describe, expect, it } from 'vitest'
import { PlexClient, PlexError, parsePlexGuids, readCapped, xmlTags } from '../plex-client.js'
import { FRIEND_TOKEN, KID_TOKEN, OWNER_TOKEN, PLEX_BASE, fakePlex } from './plex-fixtures.js'

const client = (plex = fakePlex(), pageSize = 2) =>
  new PlexClient({ baseUrl: PLEX_BASE, token: OWNER_TOKEN }, plex.http, 'https://plex.tv', pageSize)

describe('parsePlexGuids', () => {
  it('reads tmdb, imdb and tvdb, current and legacy agent forms, and ignores the rest', () => {
    expect(
      parsePlexGuids(['plex://movie/abc', 'tmdb://12', 'imdb://tt0000345', 'tvdb://9']),
    ).toEqual({ tmdbId: 12, imdbId: 'tt0000345', tvdbId: 9 })
    expect(
      parsePlexGuids([
        'com.plexapp.agents.themoviedb://77?lang=en',
        'com.plexapp.agents.thetvdb://8/1/2',
      ]),
    ).toEqual({ tmdbId: 77, tvdbId: 8, imdbId: null })
    expect(parsePlexGuids(['imdb://nm123', 'tmdb://abc'])).toEqual({
      tmdbId: null,
      tvdbId: null,
      imdbId: null,
    })
  })
})

describe('xmlTags', () => {
  it('reads attributes and decodes entities', () => {
    expect(xmlTags('<A><User id="1" title="Tom &amp; Jerry"/></A>', 'User')).toEqual([
      { id: '1', title: 'Tom & Jerry' },
    ])
  })
})

describe('PlexClient catalog', () => {
  it('pages every section, keeps guids, files and the episode numbering', async () => {
    const plex = fakePlex()
    const catalog = await client(plex, 2).catalog()
    expect(catalog.movies.map((m) => m.ratingKey)).toEqual(['1001', '1002', '1003', '1004', '1005'])
    expect(catalog.movies[0]).toMatchObject({
      title: 'Moon Harbor',
      ids: { tmdbId: 101, imdbId: 'tt0000101', tvdbId: null },
      files: ['/data/movies/moon.mkv'],
    })
    expect(catalog.shows.map((s) => s.ids.tvdbId)).toEqual([11, 22])
    expect(catalog.episodes[1]).toMatchObject({
      ratingKey: '3002',
      showRatingKey: '2001',
      season: 1,
      episode: 2,
    })
    // 5 movies at 2 per page = 3 requests; the music section is never read
    const movieCalls = plex.requests.filter((r) => r.url.includes('/sections/1/all'))
    expect(movieCalls).toHaveLength(3)
    expect(plex.requests.some((r) => r.url.includes('/sections/3/'))).toBe(false)
  })

  it('bounds every request and sends the token only in a header', async () => {
    const plex = fakePlex()
    await client(plex).catalog()
    expect(plex.requests.length).toBeGreaterThan(0)
    for (const request of plex.requests) {
      expect(request.timeoutMs).toBeGreaterThan(0)
      expect(request.url).not.toContain(OWNER_TOKEN)
      expect(request.headers['X-Plex-Token']).toBe(OWNER_TOKEN)
    }
  })

  it('reads only what a user watched or started', async () => {
    const states = await client().viewStates(OWNER_TOKEN)
    expect(states.find((s) => s.ratingKey === '1002')).toMatchObject({
      viewOffsetMs: 1_500_000,
      lastViewedAtMs: 1_700_000_100_000,
    })
    expect(states.map((s) => s.ratingKey)).not.toContain('1003')
  })

  it('never puts a token in an error, whatever the transport said', async () => {
    const failing = new PlexClient({ baseUrl: PLEX_BASE, token: OWNER_TOKEN }, async (request) => {
      throw new Error(`socket hang up at ${request.url} token=${OWNER_TOKEN}`)
    })
    const error = await failing.catalog().then(
      () => null,
      (e: unknown) => e,
    )
    expect(error).toBeInstanceOf(PlexError)
    expect(String(error instanceof Error ? error.message : error)).not.toContain(OWNER_TOKEN)
    const refused = new PlexClient({ baseUrl: PLEX_BASE, token: OWNER_TOKEN }, async () => ({
      status: 401,
      body: OWNER_TOKEN,
    }))
    const denied = await refused.machineIdentifier().then(
      () => '',
      (e: unknown) => (e instanceof Error ? e.message : ''),
    )
    expect(denied).toBe('identity: HTTP 401')
  })
})

describe('PlexClient users', () => {
  it('finds the owner, a shared friend, a Home user (switched) and says why one has no token', async () => {
    const users = await client().users()
    const by = (id: string) => users.find((u) => u.id === id)
    expect(by('1')).toMatchObject({
      username: 'olivia',
      token: OWNER_TOKEN,
      skipReason: null,
    })
    expect(by('2')).toMatchObject({
      username: 'Frank',
      token: FRIEND_TOKEN,
      skipReason: null,
    })
    expect(by('3')).toMatchObject({
      title: 'Kid',
      token: KID_TOKEN,
      skipReason: null,
    })
    expect(by('4')?.token).toBeNull()
    expect(by('4')?.skipReason).toContain('PIN')
  })

  it('a failing plex.tv call never leaks a token into the error', async () => {
    const error = await client(fakePlex({ failUsers: true }))
      .users()
      .then(
        () => '',
        (e: unknown) => (e instanceof Error ? e.message : ''),
      )
    expect(error).not.toBe('')
    expect(error).not.toContain(OWNER_TOKEN)
  })
})

describe('readCapped', () => {
  it('reads a body within the limit', async () => {
    expect(await readCapped(new Response('hello'), 10)).toBe('hello')
  })
  it('refuses a body past the limit, declared or streamed, naming no token', async () => {
    const declared = new Response('x', { headers: { 'content-length': '999' } })
    await expect(readCapped(declared, 10)).rejects.toThrow('larger than 10 bytes')
    await expect(readCapped(new Response('x'.repeat(50)), 10)).rejects.toThrow(
      'larger than 10 bytes',
    )
  })
})
