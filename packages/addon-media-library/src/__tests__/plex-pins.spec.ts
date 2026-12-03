import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { stat } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import { walkFolder } from '../folder-walker.js'
import { LibraryStore } from '../library-store.js'
import { loadPins, resolvePins, writePins } from '../pins.js'
import { PINS, type PinRow } from '../rows.js'
import { type ScanDeps, scanLibrary } from '../scanner.js'
import type { ResolvedSources } from '../settings.js'
import { createTvmazeProvider } from '../tvmaze.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const logger = recordingLogger()

function put(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, 'v')
}

const show = (id: number, name: string, thetvdb: number) =>
  JSON.stringify({
    id,
    name,
    premiered: '2021-05-01',
    summary: `<p>${name} plot</p>`,
    externals: { thetvdb, imdb: null },
  })

describe('pinned ids', () => {
  let real: RealDb
  let tree: string
  const calls: string[] = []

  const deps = (extra: Partial<ScanDeps> = {}): ScanDeps => {
    let clock = 5_000_000
    return {
      db: real.db,
      logger,
      arrFetch: async () => {
        throw new Error('no arr')
      },
      walk: walkFolder,
      stat: async (path) => {
        try {
          const info = await stat(path)
          return { size: info.size, mtimeMs: Math.floor(info.mtimeMs) }
        } catch {
          return null
        }
      },
      probe: async () => ({
        container: 'mkv',
        durationMs: 60_000,
        streams: [],
        chapters: [],
      }),
      now: () => (clock += 1000),
      providers: [
        createTvmazeProvider({
          fetch: async (url) => {
            calls.push(url)
            if (url.includes('/lookup/shows?thetvdb=333'))
              return Buffer.from(show(700, 'Beta From Arr', 333))
            if (url.includes('/lookup/shows?thetvdb=9999'))
              return Buffer.from(show(600, 'Beta Pinned', 9999))
            if (url.includes('/lookup/shows?thetvdb=')) throw new Error('HTTP 404')
            if (url.includes('/search/shows?q=Beta')) {
              return Buffer.from(`[{"score":9,"show":${show(500, 'Beta', 222)}}]`)
            }
            return Buffer.from('[]')
          },
          sleep: async () => {},
        }),
      ],
      ...extra,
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
    await new LibraryStore(real.db, logger).init()
    tree = realpathSync(mkdtempSync(join(tmpdir(), 'dominevo-pins-')))
    put(join(tree, 'Beta', 'Season 2', '03 - Foo.mkv'))
  })
  afterEach(() => {
    real.close()
    rmSync(tree, { recursive: true, force: true })
  })

  const series = async (title?: string) =>
    (
      await new LibraryStore(real.db, logger).queryItems({
        where: { kind: 'series' },
      })
    ).find((item) => title === undefined || item.title === title)

  it('asks the provider for the pinned id instead of searching by title', async () => {
    await scanLibrary(deps(), sources())
    const beta = await series('Beta')
    expect(beta?.tvdbId).toBe(222) // the online guess
    await writePins(
      real.db,
      'plex',
      [
        {
          itemId: beta?.id ?? '',
          kind: 'series',
          ids: { tvdbId: 9999, tmdbId: null, imdbId: null },
        },
      ],
      1,
    )
    calls.length = 0
    await scanLibrary(deps(), sources())
    expect(calls.some((url) => url.includes('/lookup/shows?thetvdb=9999'))).toBe(true)
    expect(calls.some((url) => url.includes('/search/shows'))).toBe(false)
    const after = await series()
    expect(after).toMatchObject({
      tvdbId: 9999,
      title: 'Beta Pinned',
      overview: 'Beta Pinned plot',
    })
  })

  it('a pinned id the provider does not know is not turned into a title guess', async () => {
    await scanLibrary(deps({ providers: [] }), sources())
    const beta = await series()
    await writePins(
      real.db,
      'plex',
      [
        {
          itemId: beta?.id ?? '',
          kind: 'series',
          ids: { tvdbId: 4242, tmdbId: null, imdbId: null },
        },
      ],
      1,
    )
    calls.length = 0
    await scanLibrary(deps(), sources())
    expect(calls.some((url) => url.includes('/search/shows'))).toBe(false)
    expect((await series())?.tvdbId).toBe(4242)
  })

  it('survives a rescan, even of an item that has since left the catalogue', async () => {
    await scanLibrary(deps(), sources())
    const beta = await series()
    await writePins(
      real.db,
      'plex',
      [
        {
          itemId: beta?.id ?? '',
          kind: 'series',
          ids: { tvdbId: 9999, tmdbId: null, imdbId: null },
        },
        {
          itemId: 'gone',
          kind: 'movie',
          ids: { tvdbId: null, tmdbId: 7, imdbId: null },
        },
      ],
      1,
    )
    await scanLibrary(deps(), sources())
    await scanLibrary(deps(), sources())
    expect(await real.db.count(PINS)).toBe(2)
  })

  it('never replaces an id the arr supplied', async () => {
    const arr: ArrFetch = async (url) =>
      url.endsWith('/api/v3/series')
        ? [{ id: 7, title: 'Beta', year: 2021, tvdbId: 333, images: [] }]
        : []
    const src = sources({
      series: {
        baseUrl: 'http://sonarr.test',
        apiKey: 'k',
        pathFrom: '/tv',
        pathTo: tree,
      },
      folderRoots: [],
    })
    await writePins(
      real.db,
      'plex',
      [
        {
          itemId: 'arr-series:s:7',
          kind: 'series',
          ids: { tvdbId: 9999, tmdbId: 55, imdbId: null },
        },
      ],
      1,
    )
    await scanLibrary(deps({ arrFetch: arr }), src)
    const row = await series()
    expect(row?.id).toBe('arr-series:s:7')
    expect(row?.tvdbId).toBe(333) // the arr's, not Plex's 9999
    expect(row?.tmdbId).toBe(55) // the arr had none: the pin fills it
    // the text comes from the show the item keeps, never from the pin's other show
    expect(calls.some((url) => url.includes('thetvdb=9999'))).toBe(false)
    expect(calls.some((url) => url.includes('thetvdb=333'))).toBe(true)
    expect(row?.title).toBe('Beta') // the arr's title wins too
    expect(row?.overview).toBe('Beta From Arr plot')
  })
})

describe('resolvePins', () => {
  const row = (source: 'plex' | 'manual', ids: Partial<PinRow>): PinRow => ({
    itemId: 'x',
    source,
    kind: 'series',
    tvdbId: null,
    tmdbId: null,
    imdbId: null,
    pinnedAt: 1,
    ...ids,
  })
  it('a manual pin wins over a plex pin per field, and each fills what the other lacks', () => {
    const resolved = resolvePins([
      row('plex', { tvdbId: 1, tmdbId: 2 }),
      row('manual', { tvdbId: 10, imdbId: 'tt0000010' }),
    ])
    expect(resolved.get('x')).toEqual({
      tvdbId: 10,
      tmdbId: 2,
      imdbId: 'tt0000010',
    })
  })
  it('loadPins reads what writePins wrote', async () => {
    const real = await openRealDb()
    try {
      await new LibraryStore(real.db, logger).init()
      await writePins(
        real.db,
        'plex',
        [
          {
            itemId: 'a',
            kind: 'movie',
            ids: { tvdbId: null, tmdbId: 3, imdbId: null },
          },
        ],
        5,
      )
      expect((await loadPins(real.db, () => {})).get('a')).toEqual({
        tvdbId: null,
        tmdbId: 3,
        imdbId: null,
      })
    } finally {
      real.close()
    }
  })
})
