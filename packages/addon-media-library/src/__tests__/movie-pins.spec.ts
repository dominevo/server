import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import {
  runArrFollowImport,
  type ArrFollowDeps,
  type FolderPinStore,
} from '../arr-follow-import.js'
import { folderItemsPinned } from '../folder-items.js'
import {
  type FolderPinEntry,
  type FolderPinWrite,
  buildFolderPinIndex,
  loadFolderPins,
  pinForPath,
  writeFolderPins,
} from '../folder-pins.js'
import { LibraryStore } from '../library-store.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const NO_DISK = {
  list: async () => new Map<string, string>(),
  nfo: async () => null,
}
const ids = (tmdbId: number) => ({ tmdbId, tvdbId: null, imdbId: null })
const movie = (tmdbId: number): FolderPinEntry => ({ kind: 'movie', ids: ids(tmdbId) })
const index = (entries: Record<string, FolderPinEntry>) =>
  buildFolderPinIndex(new Map(Object.entries(entries)))

const FILES = [
  '/lib/Collection/Alpha One.mkv',
  '/lib/Collection/Alpha Two.mkv',
  '/lib/Collection/Alpha Three.mkv',
]

describe('a movie pin settles one file, never a collection folder', () => {
  it('a folder-level movie pin settles none of the files under it', async () => {
    const out = await folderItemsPinned(
      '/lib',
      FILES,
      NO_DISK,
      index({ '/lib/Collection': movie(1) }),
    )
    expect(out.items.filter((item) => item.kind === 'movie')).toHaveLength(3)
    expect(out.pins.size).toBe(0)
  })

  it('a file-path pin settles exactly its own file', async () => {
    const out = await folderItemsPinned(
      '/lib',
      FILES,
      NO_DISK,
      index({ '/lib/Collection/Alpha Two.mkv': movie(2) }),
    )
    const settled = out.items.filter((item) => out.pins.has(item.id))
    expect(settled.map((item) => item.filePath)).toEqual(['/lib/Collection/Alpha Two.mkv'])
    expect(settled[0] === undefined ? null : out.pins.get(settled[0].id)).toEqual(ids(2))
  })

  it('an unmapped file path matches by file name only when that name is unique among movie pins', () => {
    const one = index({ '/data/movies/Alpha Two.mkv': movie(2) })
    expect(pinForPath(one, '/lib/Collection/Alpha Two.mkv', 'movie')).toEqual(ids(2))
    const twice = index({
      '/data/a/Alpha Two.mkv': movie(2),
      '/data/b/Alpha Two.mkv': movie(3),
    })
    expect(pinForPath(twice, '/lib/Collection/Alpha Two.mkv', 'movie')).toBeNull()
  })

  it('a same-named folder of a series pin never answers a movie, nor the reverse', () => {
    const pins = index({ '/data/Alpha': { kind: 'series', ids: ids(5) } })
    expect(pinForPath(pins, '/lib/Alpha', 'movie')).toBeNull()
    expect(pinForPath(pins, '/lib/Alpha', 'series')).toEqual(ids(5))
  })
})

describe('the follow import pins the movie FILE, not its folder', () => {
  const run = async (movies: unknown) => {
    const written: FolderPinWrite[] = []
    const store: FolderPinStore = {
      held: async () => [],
      write: async (writes) => {
        written.push(...writes)
      },
      remove: async () => {},
    }
    const get: ArrFetch = async (url) => (url.includes('/movie') ? movies : [])
    const deps: ArrFollowDeps = {
      series: null,
      movies: {
        baseUrl: 'http://radarr.example',
        apiKey: 'k',
        pathFrom: '/movies',
        pathTo: '/lib',
      },
      get,
      follows: {
        listFollowed: async () => [],
        follow: async () => undefined,
        followMovie: async () => undefined,
        lookupSeries: async () => ({ tmdbId: 1, title: 'x', year: null, followed: false }),
      },
      folderPins: store,
      logger: recordingLogger(),
      now: () => 1,
    }
    await runArrFollowImport(deps, 'run')
    return written
  }

  it('writes the mapped movieFile path for a movie whose folder holds a collection', async () => {
    const written = await run([
      {
        title: 'Alpha Two',
        path: '/movies/Collection',
        tmdbId: 2,
        monitored: true,
        movieFile: { path: '/movies/Collection/Alpha Two.mkv' },
      },
    ])
    expect(written).toEqual([
      { path: '/lib/Collection/Alpha Two.mkv', kind: 'movie', tvdbId: null, tmdbId: 2 },
    ])
  })

  it('a movie with no file gets no pin', async () => {
    const written = await run([
      { title: 'Alpha Four', path: '/movies/Collection', tmdbId: 4, monitored: true },
    ])
    expect(written).toEqual([])
  })
})

describe('old folder-level movie pins in the store', () => {
  let real: RealDb
  const logger = recordingLogger()
  beforeEach(async () => {
    real = await openRealDb()
    await new LibraryStore(real.db, logger).init()
  })
  afterEach(() => real.close())

  it('are ignored when loaded, while a file-level movie pin is kept', async () => {
    await writeFolderPins(
      real.db,
      'arr',
      [
        { path: '/lib/Collection', kind: 'movie', tvdbId: null, tmdbId: 1 },
        { path: '/lib/Collection/Alpha Two.mkv', kind: 'movie', tvdbId: null, tmdbId: 2 },
      ],
      1,
    )
    const loaded = await loadFolderPins(real.db, (m) => logger.warn(m))
    expect([...loaded.byPath.keys()]).toEqual(['/lib/Collection/Alpha Two.mkv'])
  })
})
