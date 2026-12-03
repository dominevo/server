import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { stat } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import type { LibraryDb } from '../db.js'
import { folderItems } from '../folder-items.js'
import { walkFolder } from '../folder-walker.js'
import { LibraryStore } from '../library-store.js'
import { ABSENT_TTL_MS, FOUND_TTL_MS, MATCHES, MatchCache } from '../match-cache.js'
import type { ProviderMatch } from '../metadata.js'
import { parseNfo } from '../nfo.js'
import { type ScanDeps, scanLibrary } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import { createTvmazeProvider } from '../tvmaze.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const NO_DISK = { list: async () => new Map<string, string>(), nfo: async () => null }

describe('the nfo reader is linear', () => {
  it('an unclosed tag repeated 30000 times parses fast and sanely', () => {
    const started = performance.now()
    const parsed = parseNfo(`<tvshow><title>Real</title>${'<plot >'.repeat(30000)}`)
    expect(performance.now() - started).toBeLessThan(100)
    expect(parsed).toMatchObject({ root: 'tvshow', title: 'Real', plot: null })
    const hostile = performance.now()
    parseNfo(`<tvshow>${'<title >'.repeat(30000)}`)
    parseNfo(`<tvshow>${'<!DOCTYPE '.repeat(30000)}`)
    parseNfo(`<tvshow>${'<!-- '.repeat(30000)}`)
    expect(performance.now() - hostile).toBeLessThan(100)
  })
})

describe('folder item ids', () => {
  it('episode and movie ids are the path hashes of the first folder scheme; a show keeps its folded-title hash', async () => {
    const out = await folderItems(
      '/lib',
      [
        '/lib/Show/Season 01/S01E01.mkv',
        '/lib/Show/Show - S01E02.mkv',
        '/lib/Movies/Gamma (2019)/gamma.mkv',
      ],
      NO_DISK,
    )
    const ids = out.map((item) => `${item.kind}:${item.id}`).toSorted()
    expect(ids).toEqual([
      'episode:folder:e:aa737c51027e8ab9',
      'episode:folder:e:f25c74764972bfdb',
      'movie:folder:m:d2f9d347df61a427',
      'series:folder:s:9fb29051f2217270',
    ])
    const episodes = out.filter((item) => item.kind === 'episode')
    expect(new Set(episodes.map((item) => item.parentId))).toEqual(
      new Set(['folder:s:9fb29051f2217270']),
    )
  })
})

describe('the matches cache', () => {
  const match: ProviderMatch = {
    providerId: 'tvmaze',
    remoteId: '1',
    title: 'T',
    year: null,
    overview: null,
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    poster: null,
    fanart: null,
  }
  it('expires a found match after 30 days, an absent one and an episode list after 3', () => {
    let clock = 1_000
    const cache = new MatchCache(() => clock)
    cache.putMatch('found', { found: true, match })
    cache.putMatch('absent', { found: false })
    cache.putEpisodes('eps', { episodes: [] })
    clock += ABSENT_TTL_MS - 1
    expect(cache.getMatch('found')).not.toBeNull()
    expect(cache.getMatch('absent')).not.toBeNull()
    expect(cache.getEpisodes('eps')).not.toBeNull()
    clock += 2
    expect(cache.getMatch('found')).not.toBeNull()
    expect(cache.getMatch('absent')).toBeNull()
    expect(cache.getEpisodes('eps')).toBeNull()
    clock += FOUND_TTL_MS
    expect(cache.getMatch('found')).toBeNull()
  })
})

describe('tvmaze', () => {
  it('spaces concurrent callers under the rate limit', async () => {
    let clock = 0
    const at: number[] = []
    const provider = createTvmazeProvider({
      fetch: async () => {
        at.push(clock)
        return Buffer.from('[]')
      },
      now: () => clock,
      sleep: async (ms) => {
        clock += ms
      },
      minGapMs: 600,
    })
    await Promise.all(['a', 'b', 'c', 'd', 'e'].map((q) => provider.identify('series', q, null)))
    expect(at).toHaveLength(5)
    for (let i = 1; i < at.length; i += 1)
      expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBeGreaterThanOrEqual(600)
  })

  it('decodes numeric entities in a summary', async () => {
    const provider = createTvmazeProvider({
      fetch: async () =>
        Buffer.from(
          JSON.stringify([
            {
              score: 1,
              show: { id: 1, name: 'X', summary: '<p>It&#39;s &#x26; &#8211; ok &amp;lt;</p>' },
            },
          ]),
        ),
      sleep: async () => {},
    })
    expect((await provider.identify('series', 'X', null))?.overview).toBe("It's & – ok &lt;")
  })
})

describe('scanning with providers', () => {
  let real: RealDb
  let tree: string
  const logger = recordingLogger()
  const calls: string[] = []
  const matchBatches: number[] = []

  const put = (path: string): void => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, 'v')
  }
  const spyDb = (db: LibraryDb): LibraryDb => ({
    ...db,
    declare: (declaration) => db.declare(declaration),
    query: (collection, filter) => db.query(collection, filter),
    count: (collection, filter) => db.count(collection, filter),
    deleteWhere: (collection, filter) => db.deleteWhere(collection, filter),
    upsertMany: async (collection, conflict, rows) => {
      if (collection === MATCHES) matchBatches.push(rows.length)
      return db.upsertMany(collection, conflict, rows)
    },
  })
  const deps = (fail: boolean, arrFetch?: ArrFetch): ScanDeps => {
    let clock = 9_000_000
    return {
      db: spyDb(real.db),
      logger,
      arrFetch:
        arrFetch ??
        (async () => {
          throw new Error('no arr')
        }),
      walk: walkFolder,
      stat: async (path) => {
        try {
          const info = await stat(path)
          return { size: info.size, mtimeMs: Math.floor(info.mtimeMs) }
        } catch {
          return null
        }
      },
      probe: async () => ({ container: 'mkv', durationMs: 1000, streams: [], chapters: [] }),
      now: () => (clock += 1000),
      providers: [
        createTvmazeProvider({
          fetch: async (url) => {
            calls.push(url)
            if (fail) throw new Error('HTTP 503')
            return Buffer.from('[]')
          },
          sleep: async () => {},
        }),
      ],
    }
  }
  const sources = (over: Partial<ResolvedSources> = {}): ResolvedSources => ({
    series: null,
    movies: null,
    folderRoots: [tree],
    ...over,
  })

  beforeEach(async () => {
    real = await openRealDb()
    logger.lines.length = 0
    calls.length = 0
    matchBatches.length = 0
    await new LibraryStore(real.db, logger).init()
    tree = mkdtempSync(join(tmpdir(), 'dominevo-lib-hard-'))
  })
  afterEach(() => {
    real.close()
    rmSync(tree, { recursive: true, force: true })
  })

  it('pauses a failing provider for the rest of the scan after three failures', async () => {
    for (let i = 0; i < 6; i += 1) put(join(tree, `Show${i}`, `Show${i}.S01E01.mkv`))
    const status = await scanLibrary(deps(true), sources())
    expect(status.lastError).toBeNull()
    expect(calls).toHaveLength(3)
    expect(logger.lines.filter((l) => l.message.includes('provider failed'))).toHaveLength(3)
  })

  it('writes the matches every 20 and at the end of the source', async () => {
    for (let i = 0; i < 45; i += 1) put(join(tree, `Show${i}`, `Show${i}.S01E01.mkv`))
    await scanLibrary(deps(false), sources())
    expect(matchBatches).toEqual([20, 20, 5])
  })

  it('an arr item whose fields the arr filled comes out unchanged and TVmaze is not asked', async () => {
    const arr: ArrFetch = async (url) => {
      if (url.endsWith('/api/v3/series')) {
        return [
          {
            id: 1,
            title: 'Arr Show',
            year: 2020,
            overview: 'ARR overview',
            tvdbId: 5,
            images: [{ coverType: 'poster', url: '/MediaCover/1/poster.jpg' }],
          },
        ]
      }
      if (url.includes('seriesId=1')) return []
      if (url.endsWith('/api/v3/movie')) {
        return [{ id: 7, title: 'Arr Movie', year: 2019, overview: 'm', images: [] }]
      }
      throw new Error(url)
    }
    await scanLibrary(deps(false, arr), {
      series: { baseUrl: 'http://sonarr.test', apiKey: 'k', pathFrom: '', pathTo: '' },
      movies: { baseUrl: 'http://radarr.test', apiKey: 'k', pathFrom: '', pathTo: '' },
      folderRoots: [],
    })
    expect(calls).toEqual([])
    const store = new LibraryStore(real.db, logger)
    const [series] = await store.queryItems({ where: { id: 'arr-series:s:1' } })
    expect(series).toMatchObject({
      title: 'Arr Show',
      year: 2020,
      overview: 'ARR overview',
      tvdbId: 5,
      posterSource: '/MediaCover/1/poster.jpg',
    })
    const [movie] = await store.queryItems({ where: { id: 'arr-movies:m:7' } })
    expect(movie).toMatchObject({ title: 'Arr Movie', overview: 'm', posterSource: null })
  })
})
