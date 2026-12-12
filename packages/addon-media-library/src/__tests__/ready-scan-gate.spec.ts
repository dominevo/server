import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LibraryStore } from '../library-store.js'
import { scanLibrary, type AppearedFile } from '../scanner.js'
import type { ArrFetch } from '../arr-client.js'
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
