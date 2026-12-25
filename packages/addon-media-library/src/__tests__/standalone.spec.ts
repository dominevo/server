import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import { createImagePlaneHandler } from '../img-plane.js'
import { LibraryStore } from '../library-store.js'
import { parseNfo } from '../nfo.js'
import type { ProbeResult } from '../probe.js'
import { walkFolder } from '../folder-walker.js'
import { type ScanDeps, scanLibrary } from '../scanner.js'
import {
  resolveMetadataSteps,
  type MediaLibrarySettings,
  MediaLibrarySettingsSchema,
  type ResolvedSources,
} from '../settings.js'
import { createTvmazeProvider } from '../tvmaze.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'
import { providerRowsWith } from './provider-rows.js'
import { stat } from 'node:fs/promises'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const SECRET = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9, 9])

function put(path: string, body: string | Buffer = ''): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body)
}

const SHOW_NFO = `<?xml version="1.0" encoding="UTF-8"?>
<tvshow>
  <title>The Alpha Show</title>
  <year>2020</year>
  <plot>Local &amp; true plot.</plot>
  <uniqueid type="tvdb" default="true">111</uniqueid>
  <uniqueid type="imdb">tt0000111</uniqueid>
</tvshow>`
const EPISODE_NFO = `<episodedetails><title>Local Pilot</title><plot><![CDATA[Pilot <plot>]]></plot><season>1</season><episode>1</episode></episodedetails>`
const MOVIE_NFO = `<movie><title>Gamma Local</title><year>2019</year><plot>Gamma plot</plot><uniqueid type="tmdb">77</uniqueid></movie>`

function tvmazeBytes(url: string): Buffer {
  if (url.includes('/search/shows?q=Beta')) {
    return Buffer.from(
      JSON.stringify([
        {
          score: 9,
          show: {
            id: 500,
            name: 'Beta',
            premiered: '2021-05-01',
            summary: '<p>Online <b>beta</b> plot.</p>',
            image: {
              medium: 'https://static.tvmaze.com/m.jpg',
              original: 'https://static.tvmaze.com/o.jpg',
            },
            externals: { thetvdb: 222, imdb: 'tt0000222' },
          },
        },
      ]),
    )
  }
  if (url.includes('/search/shows?q=')) return Buffer.from('[]')
  if (url.includes('/shows/500/episodes')) {
    return Buffer.from(
      JSON.stringify([
        {
          name: 'Online Three',
          season: 2,
          number: 3,
          summary: '<p>Ep plot</p>',
          image: { original: 'https://static.tvmaze.com/ep3.jpg' },
        },
      ]),
    )
  }
  throw new Error(`HTTP 404 ${url}`)
}

describe('a library with no arr: folders, sidecars and online metadata', () => {
  let real: RealDb
  let tree: string
  let outside: string
  const logger = recordingLogger()
  const calls: string[] = []
  let tvmazeDown = false

  const noArr: ArrFetch = async () => {
    throw new Error('no arr configured')
  }

  const deps = (extra: Partial<ScanDeps> = {}): ScanDeps => {
    let clock = 5_000_000
    const probe: ProbeResult = {
      container: 'mkv',
      durationMs: 60_000,
      streams: [],
      chapters: [],
    }
    return {
      db: real.db,
      logger,
      arrFetch: noArr,
      walk: walkFolder,
      stat: async (path) => {
        try {
          const info = await stat(path)
          return { size: info.size, mtimeMs: Math.floor(info.mtimeMs) }
        } catch {
          return null
        }
      },
      probe: async () => probe,
      now: () => (clock += 1000),
      providers: [
        createTvmazeProvider({
          fetch: async (url) => {
            calls.push(url)
            if (tvmazeDown) throw new Error('HTTP 503')
            return tvmazeBytes(url)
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
    tvmazeDown = false
    await new LibraryStore(real.db, logger).init()
    tree = realpathSync(mkdtempSync(join(tmpdir(), 'dominevo-lib-tree-')))
    outside = realpathSync(mkdtempSync(join(tmpdir(), 'dominevo-lib-out-')))
    put(join(tree, 'Alpha (2020)', 'tvshow.nfo'), SHOW_NFO)
    put(join(tree, 'Alpha (2020)', 'poster.jpg'), JPEG)
    put(join(tree, 'Alpha (2020)', 'fanart.jpg'), JPEG)
    put(join(tree, 'Alpha (2020)', 'Season 01', 'Alpha.S01E01.mkv'), 'v')
    put(join(tree, 'Alpha (2020)', 'Season 01', 'Alpha.S01E01.nfo'), EPISODE_NFO)
    put(join(tree, 'Alpha (2020)', 'Season 01', 'Alpha.S01E01-thumb.jpg'), JPEG)
    put(join(tree, 'Alpha (2020)', 'Season 01', 'Alpha.S01E02.mkv'), 'v')
    put(join(tree, 'Alpha (2020)', 'Specials', 'Alpha.S00E01.mkv'), 'v')
    put(join(tree, 'Beta', 'Season 2', '03 - Foo.mkv'), 'v')
    put(join(tree, 'Movies', 'Gamma (2019)', 'gamma.mkv'), 'v')
    put(join(tree, 'Movies', 'Gamma (2019)', 'movie.nfo'), MOVIE_NFO)
    put(join(tree, 'Movies', 'Gamma (2019)', 'poster.jpg'), JPEG)
    put(join(tree, 'Movies', 'delta.2018.mkv'), 'v')
  })
  afterEach(() => {
    real.close()
    rmSync(tree, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
  })

  const items = () => new LibraryStore(real.db, logger).queryItems({})

  it('groups series, seasons and movies from the folders alone', async () => {
    await scanLibrary(deps({ providers: [] }), sources())
    const all = await items()
    const series = all.filter((item) => item.kind === 'series').map((item) => item.title)
    expect(series.toSorted()).toEqual(['Beta', 'The Alpha Show'])
    const alpha = all.find((item) => item.kind === 'series' && item.title === 'The Alpha Show')
    const episodes = all
      .filter((item) => item.kind === 'episode' && item.parentId === alpha?.id)
      .map((item) => [item.seasonNumber, item.episodeNumber])
      .toSorted()
    expect(episodes).toEqual([
      [0, 1],
      [1, 1],
      [1, 2],
    ])
    const beta = all.find((item) => item.kind === 'series' && item.title === 'Beta')
    const betaEp = all.find((item) => item.kind === 'episode' && item.parentId === beta?.id)
    expect([betaEp?.seasonNumber, betaEp?.episodeNumber]).toEqual([2, 3])
    const movies = all.filter((item) => item.kind === 'movie')
    expect(movies.map((m) => [m.title, m.year]).toSorted()).toEqual([
      ['Gamma Local', 2019],
      ['delta', 2018],
    ])
    expect(all.every((item) => item.id.startsWith('folder:'))).toBe(true)
  })

  it('takes title, year, plot, ids and images from the local sidecars', async () => {
    await scanLibrary(deps({ providers: [] }), sources())
    const all = await items()
    const alpha = all.find((item) => item.kind === 'series' && item.title === 'The Alpha Show')
    expect(alpha).toMatchObject({
      year: 2020,
      overview: 'Local & true plot.',
      tvdbId: 111,
      imdbId: 'tt0000111',
      posterSource: `local:${join(tree, 'Alpha (2020)', 'poster.jpg')}`,
      fanartSource: `local:${join(tree, 'Alpha (2020)', 'fanart.jpg')}`,
    })
    const pilot = all.find((item) => item.kind === 'episode' && item.title === 'Local Pilot')
    expect(pilot?.overview).toBe('Pilot <plot>')
    expect(pilot?.posterSource).toBe(
      `local:${join(tree, 'Alpha (2020)', 'Season 01', 'Alpha.S01E01-thumb.jpg')}`,
    )
    const gamma = all.find((item) => item.kind === 'movie' && item.title === 'Gamma Local')
    expect(gamma).toMatchObject({ overview: 'Gamma plot', tmdbId: 77 })
    // delta shares its folder with no poster of its own: nothing is guessed
    const delta = all.find((item) => item.title === 'delta')
    expect(delta?.posterSource).toBeNull()
  })

  it('serves a local poster from disk, and only from inside the configured roots', async () => {
    await scanLibrary(deps({ providers: [] }), sources())
    put(join(outside, 'secret.jpg'), SECRET)
    symlinkSync(join(outside, 'secret.jpg'), join(tree, 'Beta', 'poster.jpg'))
    await scanLibrary(deps({ providers: [] }), sources())
    const store = new LibraryStore(real.db, logger)
    const handler = createImagePlaneHandler({
      source: (id, which, userId) => store.imageSource(userId, id, which),
      fetchRemote: async () => {
        throw new Error('no network')
      },
      roots: async () => [tree],
      arrSource: async () => null,
      cacheDir: join(outside, 'cache'),
      fetchImage: async () => {
        throw new Error('no arr')
      },
      grabFrame: async () => {
        throw new Error('no frame')
      },
      logger,
    })
    const server = createServer((req, res) => void handler(req, res, 'ann'))
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address()
    const base = `http://127.0.0.1:${typeof address === 'object' && address !== null ? address.port : 0}`
    try {
      const all = await items()
      const alpha = all.find((item) => item.kind === 'series' && item.title === 'The Alpha Show')
      const ok = await fetch(`${base}/${alpha?.id}/poster`)
      expect(ok.status).toBe(200)
      expect(Buffer.from(await ok.arrayBuffer()).equals(JPEG)).toBe(true)
      // Beta's poster.jpg is a symlink to a file outside every root
      const beta = all.find((item) => item.kind === 'series' && item.title === 'Beta')
      expect(beta?.posterSource).toContain('local:')
      const refused = await fetch(`${base}/${beta?.id}/poster`)
      expect(refused.status).toBe(404)
      expect(logger.lines.some((line) => line.message.includes('outside the configured'))).toBe(
        true,
      )
    } finally {
      await new Promise<void>((done) => server.close(() => done()))
    }
  })

  it('fills only what the sidecars left empty from TVmaze, and does not ask again on a rescan', async () => {
    await scanLibrary(deps(), sources())
    const all = await items()
    const beta = all.find((item) => item.kind === 'series' && item.title === 'Beta')
    expect(beta).toMatchObject({
      overview: 'Online beta plot.',
      posterSource: 'https://static.tvmaze.com/o.jpg',
      tvdbId: 222,
      year: 2021,
    })
    const ep = all.find((item) => item.kind === 'episode' && item.parentId === beta?.id)
    expect(ep).toMatchObject({
      title: 'Online Three',
      overview: 'Ep plot',
      posterSource: 'https://static.tvmaze.com/ep3.jpg',
    })
    // Alpha's own plot and poster came from its sidecars and are never replaced
    const alpha = all.find((item) => item.kind === 'series' && item.title === 'The Alpha Show')
    expect(alpha?.overview).toBe('Local & true plot.')
    // a movie is never sent to TVmaze
    expect(calls.some((url) => url.includes('Gamma') || url.includes('delta'))).toBe(false)
    const callsAfterFirst = calls.length
    expect(callsAfterFirst).toBeGreaterThan(0)
    await scanLibrary(deps(), sources())
    expect(calls.slice(callsAfterFirst)).toEqual([])
    const again = (await items()).find((item) => item.id === beta?.id)
    expect(again?.overview).toBe('Online beta plot.')
  })

  it('a provider that is down never fails the scan: the fields stay for the next step', async () => {
    tvmazeDown = true
    const status = await scanLibrary(deps(), sources())
    expect(status.lastError).toBeNull()
    const all = await items()
    expect(all.filter((item) => item.kind === 'series')).toHaveLength(2)
    const beta = all.find((item) => item.kind === 'series' && item.title === 'Beta')
    expect(beta?.overview).toBeNull()
    expect(logger.lines.some((line) => line.message.includes('provider failed'))).toBe(true)
    // nothing was cached from the failure: it is asked again once the provider is back
    tvmazeDown = false
    await scanLibrary(deps(), sources())
    expect((await items()).find((item) => item.id === beta?.id)?.overview).toBe('Online beta plot.')
  })

  describe('chain precedence per field', () => {
    const arr: ArrFetch = async (url) => {
      if (url.endsWith('/api/v3/series')) {
        return [
          {
            id: 1,
            title: 'Arr Alpha',
            year: 2020,
            overview: 'ARR overview',
            images: [],
          },
          {
            id: 2,
            title: 'Beta',
            year: 2021,
            overview: 'ARR beta overview',
            images: [],
          },
        ]
      }
      if (url.includes('seriesId=1')) {
        return [
          {
            id: 11,
            title: 'Arr Pilot',
            seasonNumber: 1,
            episodeNumber: 1,
            episodeFile: {
              path: `/tv/Alpha (2020)/Season 01/Alpha.S01E01.mkv`,
            },
            images: [],
          },
        ]
      }
      return []
    }
    const arrSources = (): ResolvedSources =>
      sources({
        series: {
          baseUrl: 'http://sonarr.test',
          apiKey: 'k',
          pathFrom: '/tv',
          pathTo: tree,
        },
        folderRoots: [],
      })

    it('local beats arr beats tvmaze', async () => {
      await scanLibrary(deps({ arrFetch: arr }), arrSources())
      const all = await items()
      const alpha = all.find((item) => item.id === 'arr-series:s:1')
      // the sidecar's plot and title beat the arr's
      expect(alpha?.overview).toBe('Local & true plot.')
      expect(alpha?.title).toBe('The Alpha Show')
      const beta = all.find((item) => item.id === 'arr-series:s:2')
      // the arr answered the overview, so tvmaze is not asked for it; it still gave no poster
      expect(beta?.overview).toBe('ARR beta overview')
      expect(beta?.posterSource).toBe('https://static.tvmaze.com/o.jpg')
      const pilot = all.find((item) => item.id === 'arr-series:e:11')
      expect(pilot?.title).toBe('Local Pilot')
    })

    it('with the order flipped the arr answers first; with local off the sidecars are ignored', async () => {
      await scanLibrary(deps({ arrFetch: arr }), {
        ...arrSources(),
        metadataSteps: ['arr', 'local', 'tvmaze'],
      })
      const arrFirst = (await items()).find((item) => item.id === 'arr-series:s:1')
      expect(arrFirst?.overview).toBe('ARR overview')
      expect(arrFirst?.title).toBe('Arr Alpha')
      await scanLibrary(deps({ arrFetch: arr }), {
        ...arrSources(),
        metadataSteps: ['arr'],
      })
      const arrOnly = (await items()).find((item) => item.id === 'arr-series:s:1')
      expect(arrOnly?.posterSource).toBeNull()
      expect(arrOnly?.overview).toBe('ARR overview')
    })
  })
})

describe('the nfo reader', () => {
  it('reads the three documents and nothing else', () => {
    expect(parseNfo('<html><title>x</title></html>')).toBeNull()
    expect(parseNfo(SHOW_NFO)?.root).toBe('tvshow')
  })
  it('never expands an entity from a DOCTYPE and refuses an oversize file', () => {
    const xxe = `<?xml version="1.0"?><!DOCTYPE m [<!ENTITY x SYSTEM "file:///etc/passwd">]><movie><title>&x;</title><plot>a&#38;b</plot></movie>`
    const parsed = parseNfo(xxe)
    expect(parsed?.title).toBeNull()
    expect(parsed?.plot).toBe('a&b')
    expect(parseNfo(`<movie><plot>${'a'.repeat(300 * 1024)}</plot></movie>`)).toBeNull()
  })
})

describe('the metadata settings', () => {
  const settings = (over: Partial<MediaLibrarySettings> = {}): MediaLibrarySettings => ({
    ...MediaLibrarySettingsSchema.parse({}),
    ...over,
  })
  it('defaults to local, arr, tvmaze', () => {
    expect(resolveMetadataSteps(settings())).toEqual(['local', 'arr', 'tvmaze'])
  })
  it('follows the rows, drops a disabled or missing step and ignores an unknown id', () => {
    const rows = [
      ...providerRowsWith({
        order: ['tvmaze', 'arr', 'local'],
        on: { arr: false },
      }),
      { id: 'bogus', name: '', enabled: true, apiKey: '' },
    ]
    expect(resolveMetadataSteps(settings({ metadataProviders: rows }))).toEqual(['tvmaze', 'local'])
    expect(
      resolveMetadataSteps(settings({ metadataProviders: providerRowsWith({ order: ['arr'] }) })),
    ).toEqual(['arr'])
  })
})

describe('the tvmaze provider', () => {
  it('spaces its calls under the rate limit', async () => {
    let clock = 0
    const sleeps: number[] = []
    const provider = createTvmazeProvider({
      fetch: async () => Buffer.from('[]'),
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms)
        clock += ms
      },
      minGapMs: 600,
    })
    await provider.identify('series', 'A', null)
    await provider.identify('series', 'B', null)
    await provider.identify('series', 'C', null)
    expect(sleeps).toEqual([600, 600])
  })
})
