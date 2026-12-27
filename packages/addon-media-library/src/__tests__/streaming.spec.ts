import { beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import {
  StreamingSearch,
  WATCH_PROVIDERS_CACHE_MAX,
  WATCH_PROVIDERS_TTL_MS,
  householdCountryOf,
  serviceSearchUrl,
  type StreamingConfig,
} from '../streaming.js'
import { resolveStreaming, MediaLibrarySettingsSchema } from '../settings.js'
import { scanLibrary } from '../scanner.js'
import type { TmdbClient } from '../tmdb.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RecordingLogger } from './helpers.js'

const NETFLIX = 8
const DISNEY = 337
const PRIME = 9
const HULU = 15

const SEARCH_TV = {
  results: [
    {
      id: 100,
      name: 'Dark Matter',
      first_air_date: '2024-05-01',
      poster_path: '/dm.jpg',
    },
    {
      id: 101,
      name: 'In Library Show',
      first_air_date: '2020-01-01',
      poster_path: null,
    },
  ],
}
const SEARCH_MOVIE = {
  results: [
    {
      id: 200,
      title: 'Dark Moon',
      release_date: '2019-02-02',
      poster_path: '/mo.jpg',
    },
  ],
}
/** What the watch/providers endpoint answers, per `<segment>/<id>`. */
const OFFERS: Readonly<Record<string, unknown>> = {
  'tv/100': {
    results: {
      DE: {
        link: 'https://www.themoviedb.org/tv/100/watch?locale=DE',
        flatrate: [
          {
            provider_id: NETFLIX,
            provider_name: 'Netflix',
            logo_path: '/n.jpg',
          },
          { provider_id: HULU, provider_name: 'Hulu', logo_path: '/h.jpg' },
        ],
        rent: [
          {
            provider_id: PRIME,
            provider_name: 'Amazon Prime Video',
            logo_path: '/p.jpg',
          },
        ],
      },
      US: {
        link: 'https://www.themoviedb.org/tv/100/watch?locale=US',
        flatrate: [
          {
            provider_id: DISNEY,
            provider_name: 'Disney Plus',
            logo_path: '/d.jpg',
          },
        ],
      },
    },
  },
  'movie/200': { results: {} },
}

interface RigState {
  readonly calls: string[]
  readonly logger: RecordingLogger
  config: StreamingConfig
  clock: number
  library: { series: Set<number>; movie: Set<number> }
}
interface Rig {
  readonly search: StreamingSearch
  readonly state: RigState
}

function stubClient(call: TmdbClient['call']): TmdbClient {
  const client: TmdbClient = { language: 'en-US', call, withLanguage: () => client }
  return client
}

function fakeClient(calls: string[]): TmdbClient {
  return stubClient(async (path) => {
    calls.push(path)
    if (path === '/search/tv') return SEARCH_TV
    if (path === '/search/movie') return SEARCH_MOVIE
    const offers = /^\/(tv|movie)\/(\d+)\/watch\/providers$/.exec(path)
    if (offers !== null) return OFFERS[`${offers[1]}/${offers[2]}`] ?? { results: {} }
    throw new Error(`unexpected ${path}`)
  })
}

function rig(config: StreamingConfig): Rig {
  const state: RigState = {
    calls: [],
    logger: recordingLogger(),
    config,
    clock: 1_000,
    library: { series: new Set(), movie: new Set() },
  }
  const client = fakeClient(state.calls)
  const search = new StreamingSearch({
    config: async () => state.config,
    client: () => client,
    library: async () => state.library,
    defaultLanguage: () => 'en',
    logger: state.logger,
    now: () => state.clock,
  })
  return { search, state }
}

const watchCalls = (r: Rig): string[] =>
  r.state.calls.filter((path) => path.endsWith('/watch/providers'))

describe('where to watch: titles outside the library', () => {
  let r: Rig
  beforeEach(() => {
    r = rig({ token: 'tok', region: 'DE', services: [NETFLIX, DISNEY] })
  })

  it('keeps flatrate offers of the configured region whose provider is subscribed', async () => {
    const found = await r.search.search('dark')
    const show = found.find((title) => title.tmdbId === 100)
    // Hulu is offered but not subscribed; Prime is only rent; Disney is offered in the US, not DE.
    expect(show?.providers).toEqual([
      {
        id: NETFLIX,
        name: 'Netflix',
        logoUrl: 'https://image.tmdb.org/t/p/w92/n.jpg',
        searchUrl: 'https://www.netflix.com/search?q=Dark%20Matter',
      },
    ])
    expect(show?.watchLink).toBe('https://www.themoviedb.org/tv/100/watch?locale=DE')
    expect(show).toMatchObject({
      kind: 'series',
      title: 'Dark Matter',
      year: 2024,
    })
    expect(show?.posterUrl).toBe('https://image.tmdb.org/t/p/w185/dm.jpg')
  })

  it('reads the other region when it is the configured one', async () => {
    r.state.config = {
      token: 'tok',
      region: 'us',
      services: [NETFLIX, DISNEY],
    }
    const show = (await r.search.search('dark')).find((title) => title.tmdbId === 100)
    expect(show?.providers?.map((provider) => provider.id)).toEqual([DISNEY])
    expect(show?.watchLink).toContain('locale=US')
  })

  it('still returns a title no subscribed service offers, with no providers and no link', async () => {
    const movie = (await r.search.search('dark')).find((title) => title.tmdbId === 200)
    expect(movie).toMatchObject({
      kind: 'movie',
      providers: [],
      watchLink: null,
    })
  })

  it('drops what the library already holds, per kind', async () => {
    r.state.library = { series: new Set([101]), movie: new Set([200]) }
    const ids = (await r.search.search('dark')).map((title) => title.tmdbId)
    expect(ids).toEqual([100])
    // a movie id equal to a series in the library is a different title
    r.state.library = { series: new Set([200]), movie: new Set() }
    expect((await r.search.search('dark')).map((title) => title.tmdbId)).toContain(200)
  })

  it('answers empty, and says so once, with no token or no service', async () => {
    r.state.config = { token: '', region: 'DE', services: [NETFLIX] }
    expect(await r.search.search('dark')).toEqual([])
    expect(await r.search.search('dark')).toEqual([])
    r.state.config = { token: 'tok', region: 'DE', services: [] }
    expect(await r.search.search('dark')).toEqual([])
    expect(r.state.calls).toEqual([])
    expect(
      r.state.logger.lines.filter((line) => line.message.startsWith('streaming search is off')),
    ).toHaveLength(1)
  })

  it('asks the watch providers of a title once per 12 hours', async () => {
    await r.search.search('dark')
    const first = watchCalls(r).length
    expect(first).toBe(3)
    r.state.clock += WATCH_PROVIDERS_TTL_MS - 1
    await r.search.search('dark')
    expect(watchCalls(r)).toHaveLength(first)
    r.state.clock += 2
    await r.search.search('dark')
    expect(watchCalls(r)).toHaveLength(first * 2)
  })

  it('applies a changed service list at once, from the cached offers', async () => {
    await r.search.search('dark')
    const before = watchCalls(r).length
    r.state.config = { token: 'tok', region: 'DE', services: [HULU] }
    const show = (await r.search.search('dark')).find((title) => title.tmdbId === 100)
    expect(show?.providers?.map((provider) => provider.id)).toEqual([HULU])
    expect(watchCalls(r)).toHaveLength(before)
  })

  it('the country of the household is the configured region, else that of the language', () => {
    expect(householdCountryOf(' de ', 'it')).toBe('DE')
    expect(householdCountryOf('', 'it')).toBe('IT')
    expect(householdCountryOf('Germany', 'it')).toBe('IT')
  })

  it('derives the region from the language when none is set', async () => {
    r.state.config = { token: 'tok', region: '', services: [NETFLIX] }
    // 'de' => DE
    const show = (await r.search.search('dark', undefined, 'de')).find(
      (title) => title.tmdbId === 100,
    )
    expect(show?.providers?.map((provider) => provider.id)).toEqual([NETFLIX])
  })

  it('reports a failed watch-provider read as unknown, never as "none", and does not cache it', async () => {
    let fail = true
    const search = new StreamingSearch({
      config: async () => ({ token: 'tok', region: 'DE', services: [NETFLIX] }),
      client: () =>
        stubClient(async (path) => {
          if (path.endsWith('/watch/providers')) {
            if (fail) throw new Error('boom')
            return OFFERS['tv/100']
          }
          return path === '/search/tv' ? SEARCH_TV : { results: [] }
        }),
      library: async () => ({ series: new Set(), movie: new Set() }),
      defaultLanguage: () => 'en',
      logger: recordingLogger(),
      now: () => 1,
    })
    expect((await search.search('dark'))[0]?.providers).toBeNull()
    fail = false
    expect((await search.search('dark'))[0]?.providers).toHaveLength(1)
  })

  it('logs and answers empty when the TMDB search itself fails, without the token', async () => {
    const logger = recordingLogger()
    const search = new StreamingSearch({
      config: async () => ({ token: 'secret-tok', region: 'DE', services: [NETFLIX] }),
      client: () =>
        stubClient(async () => {
          throw new Error('HTTP 429')
        }),
      library: async () => ({ series: new Set(), movie: new Set() }),
      defaultLanguage: () => 'en',
      logger,
      now: () => 1,
    })
    expect(await search.search('dark')).toEqual([])
    const lines = logger.lines.filter((line) => line.level === 'warn')
    expect(lines).toHaveLength(1)
    expect(JSON.stringify(lines)).not.toContain('secret-tok')
  })

  it('opens each known service on its own search page, built from the title', async () => {
    r.state.config = { token: 'tok', region: 'DE', services: [NETFLIX, DISNEY, PRIME, HULU] }
    expect(serviceSearchUrl(NETFLIX, 'A & B')).toBe('https://www.netflix.com/search?q=A%20%26%20B')
    expect(serviceSearchUrl(PRIME, 'x')).toBe('https://www.primevideo.com/search?phrase=x')
    expect(serviceSearchUrl(119, 'x')).toBe('https://www.primevideo.com/search?phrase=x')
    expect(serviceSearchUrl(DISNEY, 'x')).toBe('https://www.disneyplus.com/search?q=x')
    expect(serviceSearchUrl(HULU, 'x')).toBeNull()
    const show = (await r.search.search('dark')).find((title) => title.tmdbId === 100)
    const byId = Object.fromEntries((show?.providers ?? []).map((p) => [p.id, p.searchUrl]))
    expect(byId[NETFLIX]).toBe('https://www.netflix.com/search?q=Dark%20Matter')
    expect(byId[HULU]).toBeNull()
  })

  it('shares one search between identical requests running together', async () => {
    const [a, b] = await Promise.all([r.search.search('dark'), r.search.search('dark')])
    expect(b).toBe(a)
    expect(r.state.calls.filter((path) => path === '/search/tv')).toHaveLength(1)
    await r.search.search('dark')
    expect(r.state.calls.filter((path) => path === '/search/tv')).toHaveLength(2)
  })

  it('keeps at most WATCH_PROVIDERS_CACHE_MAX answers, the least recently used going first', async () => {
    const asked: string[] = []
    const many = Array.from({ length: WATCH_PROVIDERS_CACHE_MAX + 5 }, (_, i) => ({
      id: 1000 + i,
      name: `T${i}`,
    }))
    const search = new StreamingSearch({
      config: async () => ({ token: 'tok', region: 'DE', services: [NETFLIX] }),
      client: () =>
        stubClient(async (path) => {
          if (path === '/search/tv') return { results: many }
          if (path === '/search/movie') return { results: [] }
          asked.push(path)
          return { results: {} }
        }),
      library: async () => ({ series: new Set(), movie: new Set() }),
      defaultLanguage: () => 'en',
      logger: recordingLogger(),
      now: () => 1,
    })
    await search.search('t', WATCH_PROVIDERS_CACHE_MAX + 5)
    expect(asked).toHaveLength(WATCH_PROVIDERS_CACHE_MAX + 5)
    asked.length = 0
    await search.search('t', WATCH_PROVIDERS_CACHE_MAX + 5)
    // the five oldest were evicted and are asked again; the rest are still cached
    expect(asked).toHaveLength(5)
  })
})

describe('the streaming settings', () => {
  it('reads service ids as numbers and drops what is not an id', () => {
    const settings = MediaLibrarySettingsSchema.parse({
      streamingRegion: ' de ',
      streamingServices: ['8', ' 337 ', 'netflix', '-1', '8', '9.5'],
    })
    expect(resolveStreaming(settings)).toEqual({
      region: 'de',
      services: [8, 337],
    })
  })
})

describe('the library TMDB ids', () => {
  it('lists the ids of series and movies the library holds', async () => {
    const real = await openRealDb()
    try {
      const logger = recordingLogger()
      const store = new LibraryStore(real.db, logger, () => 'en')
      await store.init()
      await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
      const ids = await store.tmdbIds()
      expect([...ids.movie]).toEqual([77])
      expect([...ids.series]).toEqual([])
    } finally {
      await real.close()
    }
  })
})
