import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { scanLibrary, type AppearedFile } from '../scanner.js'
import type { ArrFetch } from '../arr-client.js'
import { ITEMS } from '../rows.js'
import type { ResolvedSources } from '../settings.js'
import { ARR_SOURCES, arrAnswers, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

/** The arr answers of the fixture, with the episode lists of series 1 and 2 replaced by what a test says. */
function withEpisodes(episodes: {
  readonly one: readonly unknown[]
  readonly two: readonly unknown[]
}): ArrFetch {
  const base = arrAnswers()
  return async (url, apiKey) => {
    if (url.includes('/api/v3/episode?seriesId=1')) return [...episodes.one]
    if (url.includes('/api/v3/episode?seriesId=2')) return [...episodes.two]
    return base(url, apiKey)
  }
}

const pilot = {
  id: 101,
  title: 'Pilot',
  seasonNumber: 1,
  episodeNumber: 1,
  episodeFile: { path: '/tv/Alpha/S01E01.mkv' },
  images: [],
}
const second = {
  id: 102,
  title: 'Second',
  seasonNumber: 1,
  episodeNumber: 2,
  episodeFile: { path: '/tv/Alpha/S01E02.mkv' },
  images: [],
}
const unfiled = {
  id: 201,
  title: 'Uno',
  seasonNumber: 1,
  episodeNumber: 1,
  episodeFile: null,
  images: [],
}
const filed = { ...unfiled, episodeFile: { path: '/tv/Beta/S01E01.mkv' } }

describe('scanLibrary announces only files that are NEW to the library', () => {
  let real: RealDb
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    logger.lines.length = 0
    await new LibraryStore(real.db, logger).init()
  })
  afterEach(() => real.close())

  const scanWith = async (
    arr: ArrFetch,
    extraFiles: readonly string[],
  ): Promise<AppearedFile[]> => {
    const rig = scanRig(real.db, logger, arr)
    for (const path of extraFiles) rig.files.set(path, { size: 10, mtimeMs: 1 })
    const appeared: AppearedFile[] = []
    await scanLibrary(
      { ...rig.deps, onFilesAppeared: (files) => appeared.push(...files) },
      ARR_SOURCES,
    )
    return appeared
  }

  const rescanFiles = [
    '/mnt/tv/Alpha/S01E01.mkv',
    '/mnt/tv/Alpha/S01E02.mkv',
    '/mnt/tv/Beta/S01E01.mkv',
  ]

  it('announces nothing on the first scan of an empty library, and says why', async () => {
    const appeared = await scanWith(withEpisodes({ one: [pilot], two: [unfiled] }), rescanFiles)
    expect(appeared).toEqual([])
    expect(logger.lines.some((line) => line.message.includes('first scan of a source'))).toBe(true)
  })

  it('announces nothing when known files are scanned again', async () => {
    const arr = withEpisodes({ one: [pilot], two: [unfiled] })
    await scanWith(arr, rescanFiles)
    expect(await scanWith(arr, rescanFiles)).toEqual([])
  })

  it('announces an episode whose row did not exist and one whose row had no file', async () => {
    await scanWith(withEpisodes({ one: [pilot], two: [unfiled] }), rescanFiles)
    const appeared = await scanWith(
      withEpisodes({ one: [pilot, second], two: [filed] }),
      rescanFiles,
    )
    expect(appeared.map((file) => file.id).toSorted()).toEqual([
      'arr-series:e:102',
      'arr-series:e:201',
    ])
    expect(appeared.find((file) => file.id === 'arr-series:e:102')).toMatchObject({
      kind: 'episode',
      parentId: 'arr-series:s:1',
      seasonNumber: 1,
      episodeNumber: 2,
      title: 'Second',
    })
  })

  it('names a new file before its item is stored, so a stop in between loses nothing', async () => {
    await scanWith(withEpisodes({ one: [pilot], two: [unfiled] }), rescanFiles)
    const rig = scanRig(real.db, logger, withEpisodes({ one: [pilot, second], two: [unfiled] }))
    for (const path of rescanFiles) rig.files.set(path, { size: 10, mtimeMs: 1 })
    const store = new LibraryStore(real.db, logger)
    const seen: (readonly [string, number])[] = []
    const stored = async (ids: string[]): Promise<number> =>
      (await store.queryItems({ whereIn: { id: ids }, limit: 5 })).length
    await scanLibrary(
      {
        ...rig.deps,
        onFilesExpected: async (files) => {
          for (const { id } of files) seen.push([id, await stored([id])])
        },
      },
      ARR_SOURCES,
    )
    expect(seen).toEqual([['arr-series:e:102', 0]])
    expect(await stored(['arr-series:e:102'])).toBe(1)
  })

  it('does not announce a file the hub cannot read', async () => {
    await scanWith(withEpisodes({ one: [pilot], two: [unfiled] }), rescanFiles)
    const appeared = await scanWith(withEpisodes({ one: [pilot, second], two: [unfiled] }), [
      '/mnt/tv/Alpha/S01E01.mkv',
    ])
    expect(appeared).toEqual([])
  })

  it('does not announce a known episode whose file moved to another path', async () => {
    await scanWith(withEpisodes({ one: [pilot], two: [unfiled] }), rescanFiles)
    const moved = { ...pilot, episodeFile: { path: '/tv/Alpha/Renamed.mkv' } }
    expect(
      await scanWith(withEpisodes({ one: [moved], two: [unfiled] }), [
        ...rescanFiles,
        '/mnt/tv/Alpha/Renamed.mkv',
      ]),
    ).toEqual([])
  })
})

describe('scanLibrary does not announce a folder file that only MOVED', () => {
  let real: RealDb
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    logger.lines.length = 0
    await new LibraryStore(real.db, logger).init()
  })
  afterEach(() => real.close())

  const sources = { series: null, movies: null, folderRoots: ['/lib', '/lib2'] }
  const stats = new Map<string, { size: number; mtimeMs: number }>()
  const stored = (path: string, size: number): string => {
    stats.set(path, { size, mtimeMs: size })
    return path
  }

  /** Scans the folder source with exactly these files on disk; returns what was announced. */
  const scanFolder = async (
    paths: readonly string[],
    from: ResolvedSources = sources,
  ): Promise<AppearedFile[]> => {
    const rig = scanRig(real.db, logger, () => Promise.reject(new Error('down')))
    const appeared: AppearedFile[] = []
    await scanLibrary(
      {
        ...rig.deps,
        stat: async (path) => stats.get(path) ?? null,
        walk: async (root) => ({
          files: paths.filter((path) => path.startsWith(`${root}/`)).map((path) => ({ path })),
          complete: true,
          unreadable: [],
        }),
        onFilesAppeared: (files) => appeared.push(...files),
      },
      from,
    )
    return appeared
  }

  const base = [
    stored('/lib/Shows/Alpha/Season 01/Alpha S01E01.mkv', 101),
    stored('/lib/Shows/Alpha/Season 01/Alpha S01E02.mkv', 102),
    stored('/lib/Films/Zeta (2020)/zeta.mkv', 103),
  ]

  it('a renamed file, a renamed season folder and a moved library root announce nothing', async () => {
    expect(await scanFolder(base)).toEqual([])
    // renamed file
    const renamed = [
      stored('/lib/Shows/Alpha/Season 01/Alpha - S01E01 - Pilot.mkv', 101),
      base[1] ?? '',
      base[2] ?? '',
    ]
    expect(await scanFolder(renamed)).toEqual([])
    // renamed season folder
    const season = renamed.map((path) => path.replace('Season 01', 'S01'))
    for (const [index, path] of season.entries())
      stats.set(path, stats.get(renamed[index] ?? '') ?? { size: 0, mtimeMs: 0 })
    expect(await scanFolder(season)).toEqual([])
    // moved root: every path changes, the files are the same
    const moved = season.map((path) => path.replace('/lib/', '/lib2/'))
    for (const [index, path] of moved.entries())
      stats.set(path, stats.get(season[index] ?? '') ?? { size: 0, mtimeMs: 0 })
    expect(await scanFolder(moved)).toEqual([])
    expect(logger.lines.some((line) => line.message.includes('moved'))).toBe(true)
  })

  it('says of a new file whether the library held its film or episode before', async () => {
    const other = stored('/lib2/Films/Omega (2001)/omega.mkv', 107)
    await scanFolder([...base, other])
    const better = [
      other,
      stored('/lib/Shows/Alpha/Season 01/Alpha S01E01 2160p.mkv', 901),
      base[1] ?? '',
      stored('/lib/Films/Zeta (2020)/zeta-2160p.mkv', 903),
      stored('/lib2/Shows/Alpha/Season 01/Alpha S01E02.mkv', 904),
      stored('/lib/Shows/Alpha/Season 01/Alpha S01E05.mkv', 905),
      stored('/lib/Films/Zeta (1999)/zeta.mkv', 906),
    ]
    const held = await scanFolder(better)
    const of = (part: Partial<AppearedFile>): boolean[] =>
      held
        .filter((file) => Object.entries(part).every(([k, v]) => Reflect.get(file, k) === v))
        .map((file) => file.heldBefore)
    expect(of({ episodeNumber: 1 })).toEqual([true])
    expect(of({ episodeNumber: 2 })).toEqual([true])
    expect(of({ episodeNumber: 5 })).toEqual([false])
    expect(of({ kind: 'movie', year: 2020 })).toEqual([true])
    expect(of({ kind: 'movie', year: 1999 })).toEqual([false])
  })

  it('the first scan of an added folder is an import; its next new file is news', async () => {
    await scanFolder(base)
    const added = [
      ...base,
      stored('/lib2/Films/Omega (2001)/omega.mkv', 107),
      stored('/lib2/Films/Sigma (2002)/sigma.mkv', 108),
    ]
    expect(await scanFolder(added)).toEqual([])
    const fresh = stored('/lib2/Films/Tau (2003)/tau.mkv', 109)
    expect((await scanFolder([...added, fresh])).map(({ year }) => year)).toEqual([2003])
  })

  it('an added folder that holds a known one is an import too', async () => {
    const inner = { ...sources, folderRoots: ['/lib/Films'] }
    const film = base[2] ?? ''
    await scanFolder([film], inner)
    const outer = { ...sources, folderRoots: ['/lib', '/lib/Films'] }
    expect(await scanFolder(base, outer)).toEqual([])
  })

  it('a source that is not connected any more holds nothing; one that failed still does', async () => {
    await scanFolder(base)
    const zeta = {
      ...(
        await new LibraryStore(real.db, logger).queryItems({ where: { kind: 'movie' }, limit: 1 })
      )[0],
      id: 'arr-movies:m:77',
      sourceId: 'arr-movies',
      title: 'Kappa',
      titleFold: 'kappa',
      year: 2005,
      filePath: '/mnt/movies/kappa.mkv',
    }
    await real.db.upsertMany(ITEMS, ['id'], [zeta])
    const kappa = stored('/lib/Films/Kappa (2005)/kappa.mkv', 110)
    const failing = { ...sources, movies: ARR_SOURCES.movies }
    expect((await scanFolder([...base, kappa], failing)).map((f) => f.heldBefore)).toEqual([true])
    await scanFolder(base)
    expect((await scanFolder([...base, kappa])).map((f) => f.heldBefore)).toEqual([false])
  })

  it('a folder that was taken out holds nothing', async () => {
    const other = stored('/lib2/Films/Omega (2001)/omega.mkv', 107)
    await scanFolder([...base, other])
    const zeta = stored('/lib2/Films/Zeta (2020)/zeta-2160p.mkv', 903)
    const left = await scanFolder([other, zeta], { ...sources, folderRoots: ['/lib2'] })
    expect(left.map(({ year, heldBefore }) => [year, heldBefore])).toEqual([[2020, false]])
  })

  it('a film that left the library and returns later was not held', async () => {
    await scanFolder(base)
    await scanFolder(base.slice(0, 2))
    expect((await scanFolder(base)).map(({ heldBefore }) => heldBefore)).toEqual([false])
  })

  it('a genuinely new folder file is announced, and so is a copy of a file that is still there', async () => {
    await scanFolder(base)
    const fresh = stored('/lib/Shows/Alpha/Season 01/Alpha S01E03.mkv', 104)
    const copy = stored('/lib/Shows/Alpha/Season 01/Alpha S01E04.mkv', 101)
    const appeared = await scanFolder([...base, fresh, copy])
    expect(appeared.map((file) => file.episodeNumber).toSorted()).toEqual([3, 4])
  })
})
