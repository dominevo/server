import { EMPTY_DETAILS } from '../item-details.js'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_STEPS, enrichItems } from '../enrich.js'
import { imagePathOf, LibraryStore } from '../library-store.js'
import { MatchCache } from '../match-cache.js'
import { newItem } from '../new-item.js'
import type { RemoteFetch } from '../remote-fetch.js'
import { ITEMS } from '../rows.js'
import type { LocalReader } from '../sidecars.js'
import { createTmdbProvider } from '../tmdb.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const SHOW_DIR = '/lib/Show'
const SERIES = 'folder:s:1'
const TMDB_S1 = 'https://image.tmdb.org/t/p/w500/s1.jpg'

const SHOW = {
  id: 1399,
  name: 'Show',
  first_air_date: '2011-04-17',
  overview: 'Online plot.',
  poster_path: '/sp.jpg',
  seasons: [
    { season_number: 0, poster_path: '/s0.jpg' },
    { season_number: 1, poster_path: '/s1.jpg' },
    { season_number: 2, poster_path: null },
  ],
}

const tmdbFetch: RemoteFetch = async (url) => {
  const path = new URL(url).pathname
  const body =
    path === '/3/search/tv'
      ? { results: [{ id: 1399, name: 'Show', first_air_date: '2011-04-17' }] }
      : path === '/3/tv/1399'
        ? SHOW
        : { episodes: [] }
  return Buffer.from(JSON.stringify(body))
}

function readerWith(names: readonly string[]): LocalReader {
  return {
    list: async (dir) =>
      dir === SHOW_DIR ? new Map(names.map((name) => [name.toLowerCase(), name])) : new Map(),
    nfo: async () => null,
  }
}

async function enrich(names: readonly string[], online: boolean) {
  const items = [
    newItem({ id: SERIES, kind: 'series', title: 'Show', sourceId: 'folder', topLevel: true }),
    newItem({
      id: 'folder:e:1',
      kind: 'episode',
      title: 'Pilot',
      sourceId: 'folder',
      topLevel: false,
      parentId: SERIES,
      seasonNumber: 1,
      episodeNumber: 1,
      filePath: `${SHOW_DIR}/Season 01/S01E01.mkv`,
    }),
  ]
  const out = await enrichItems(items, DEFAULT_STEPS, {
    reader: readerWith(names),
    providers: online ? [createTmdbProvider({ fetch: tmdbFetch, token: 'tok' })] : [],
    cache: new MatchCache(() => 0),
    logger: recordingLogger(),
  })
  const series = out.find((item) => item.id === SERIES)
  if (series === undefined) throw new Error('series missing')
  return series
}

describe('season posters in enrichment', () => {
  it('a sidecar next to the series wins over TMDB, per season', async () => {
    const series = await enrich(['season01-poster.jpg', 'season-specials-poster.png'], true)
    expect(series.seasonPosters?.['1']).toBe(`local:${SHOW_DIR}/season01-poster.jpg`)
    expect(series.seasonPosters?.['0']).toBe(`local:${SHOW_DIR}/season-specials-poster.png`)
  })

  it('recognises the seasonNN.jpg spelling', async () => {
    const series = await enrich(['season02.jpg'], false)
    expect(series.seasonPosters).toEqual({ '2': `local:${SHOW_DIR}/season02.jpg` })
  })

  it('TMDB fills the seasons no sidecar covers; a season without a poster stays absent', async () => {
    const series = await enrich(['season-specials-poster.jpg'], true)
    expect(series.seasonPosters).toEqual({
      '0': `local:${SHOW_DIR}/season-specials-poster.jpg`,
      '1': TMDB_S1,
    })
  })

  it('no sidecar and no TMDB leaves nothing', async () => {
    expect((await enrich([], false)).seasonPosters ?? null).toBeNull()
  })
})

describe('season posters served by listSeasons', () => {
  let real: RealDb
  let store: LibraryStore
  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, recordingLogger())
    await store.init()
  })
  afterEach(() => real.close())

  async function seed(seasonPosters: Record<string, string> | null) {
    const series = newItem({
      id: SERIES,
      kind: 'series',
      title: 'Show',
      sourceId: 'folder',
      topLevel: true,
      seasonPosters,
    })
    const episode = (n: number, season: number) =>
      newItem({
        id: `folder:e:${season}${n}`,
        kind: 'episode',
        title: `E${n}`,
        sourceId: 'folder',
        topLevel: false,
        parentId: SERIES,
        seasonNumber: season,
        episodeNumber: n,
      })
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [series, episode(1, 1), episode(1, 2)].map(
        ({ addedHint: _a, titlePlaceholder: _t, ...row }) => ({
          ...row,
          addedAt: 1,
          seenAt: 1,
        }),
      ),
    )
  }

  it('exposes a plane path for a season with a stored poster, null for one without', async () => {
    await seed({ '1': TMDB_S1 })
    expect(await store.listSeasons('ann', SERIES)).toEqual([
      {
        seasonNumber: 1,
        episodeCount: 1,
        watchedCount: 0,
        posterUrl: imagePathOf(SERIES, 'season-1'),
      },
      { seasonNumber: 2, episodeCount: 1, watchedCount: 0, posterUrl: null },
    ])
  })

  it('the image plane source of a season is its stored one, remote or local', async () => {
    await seed({ '1': TMDB_S1, '2': `local:${SHOW_DIR}/season02.jpg` })
    expect(await store.imageSource('ann', SERIES, 'season-1')).toEqual([
      { kind: 'remote', url: TMDB_S1 },
    ])
    expect(await store.imageSource('ann', SERIES, 'season-2')).toEqual([
      { kind: 'local', path: `${SHOW_DIR}/season02.jpg` },
    ])
    expect(await store.imageSource('ann', SERIES, 'season-3')).toEqual([])
  })
})

describe('a cached TMDB match and season posters', () => {
  async function run(cache: MatchCache) {
    let calls = 0
    const counting: RemoteFetch = async (url) => {
      if (new URL(url).pathname === '/3/search/tv') calls += 1
      return tmdbFetch(url)
    }
    const out = await enrichItems(
      [
        newItem({ id: SERIES, kind: 'series', title: 'Show', sourceId: 'folder', topLevel: true }),
        newItem({
          id: 'folder:e:1',
          kind: 'episode',
          title: 'Pilot',
          sourceId: 'folder',
          topLevel: false,
          parentId: SERIES,
          seasonNumber: 1,
          episodeNumber: 1,
          filePath: `${SHOW_DIR}/Season 01/S01E01.mkv`,
        }),
      ],
      DEFAULT_STEPS,
      {
        reader: readerWith([]),
        providers: [createTmdbProvider({ fetch: counting, token: 'tok' })],
        cache,
        logger: recordingLogger(),
      },
    )
    return { series: out.find((item) => item.id === SERIES), calls }
  }
  const key = 'tmdb:id2:series:show:0'
  const cached = (seasonPosters?: Record<string, string>) => {
    const cache = new MatchCache(() => 0)
    cache.putMatch(key, {
      found: true,
      match: {
        providerId: 'tmdb',
        remoteId: '1399',
        title: 'Show',
        year: null,
        overview: 'Online plot.',
        tvdbId: null,
        tmdbId: 1399,
        imdbId: null,
        poster: 'https://image.tmdb.org/t/p/w500/sp.jpg',
        fanart: null,
        translations: {},
        details: EMPTY_DETAILS,
        ...(seasonPosters === undefined ? {} : { seasonPosters }),
      },
    })
    return cache
  }

  it('a cached match without the field is asked again once and the posters are stored', async () => {
    const { series, calls } = await run(cached())
    expect(calls).toBe(1)
    expect(series?.seasonPosters?.['1']).toBe(TMDB_S1)
  })

  it('a cached match with an empty map is not asked again', async () => {
    const { calls } = await run(cached({}))
    expect(calls).toBe(0)
  })
})
