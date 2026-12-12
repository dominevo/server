import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  clearFolderPin,
  loadFolderPins,
  loadSourceFolderPins,
  pinForPath,
  pinMatch,
  removeFolderPins,
  writeFolderPins,
} from '../folder-pins.js'
import { LibraryStore } from '../library-store.js'
import type { LookupIds, MetadataProvider } from '../metadata.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const PATH = '/lib/Alpha Beat'
const pin = (tmdbId: number) => ({
  path: PATH,
  kind: 'series' as const,
  tvdbId: null,
  tmdbId,
})

describe('folder pins in the real store', () => {
  let real: RealDb
  const logger = recordingLogger()
  const invalid = (message: string) => logger.warn(message)

  beforeEach(async () => {
    real = await openRealDb()
    await new LibraryStore(real.db, logger).init()
  })
  afterEach(() => real.close())

  it('a manual pin outranks an arr pin at the same path', async () => {
    await writeFolderPins(real.db, 'arr', [pin(1)], 1)
    await writeFolderPins(real.db, 'manual', [pin(2)], 2)
    const index = await loadFolderPins(real.db, invalid)
    expect(pinForPath(index, PATH, 'series')?.tmdbId).toBe(2)
  })

  it('clearing the manual pin leaves the arr pin, and removing arr pins leaves the manual one', async () => {
    await writeFolderPins(real.db, 'arr', [pin(1)], 1)
    await writeFolderPins(real.db, 'manual', [pin(2)], 2)
    await clearFolderPin(real.db, 'manual', PATH)
    expect(pinForPath(await loadFolderPins(real.db, invalid), PATH, 'series')?.tmdbId).toBe(1)
    await writeFolderPins(real.db, 'manual', [pin(2)], 3)
    await removeFolderPins(real.db, 'arr', [PATH])
    expect(await loadSourceFolderPins(real.db, 'arr', invalid)).toEqual([])
    expect(pinForPath(await loadFolderPins(real.db, invalid), PATH, 'series')?.tmdbId).toBe(2)
  })

  it('a pin reaches the metadata step: the provider is asked for the pinned id, not the name', async () => {
    await writeFolderPins(real.db, 'manual', [pin(777)], 1)
    const asked: LookupIds[] = []
    const provider: MetadataProvider = {
      id: 'tmdb',
      kinds: ['series'],
      lookupBy: ['tmdbId', 'tvdbId'],
      identify: async () => null,
      lookup: async (_kind, ids) => {
        asked.push(ids)
        return null
      },
      episodes: async () => [],
    }
    const rig = scanRig(real.db, logger)
    rig.files.set('/lib/Alpha Beat/Season 01/Zed - S01E01.mp4', {
      size: 10,
      mtimeMs: 1,
    })
    await scanLibrary(
      {
        ...rig.deps,
        providers: [provider],
        walk: async () => ({
          files: [{ path: '/lib/Alpha Beat/Season 01/Zed - S01E01.mp4' }],
          complete: true,
          unreadable: [],
        }),
      },
      { ...ARR_SOURCES, series: null, movies: null, folderRoots: ['/lib'] },
    )
    expect(asked).toContainEqual({ tvdbId: null, imdbId: null, tmdbId: 777 })
  })

  describe('a movie pin on a folder', () => {
    const movie = (path: string) => ({
      path,
      kind: 'movie' as const,
      tvdbId: null,
      tmdbId: 9,
    })

    it('is refused with a reason and writes no row', async () => {
      const out = await pinMatch(real.db, movie('/lib/Movies/Alpha'), 1)
      expect(out).toEqual({
        path: '/lib/Movies/Alpha',
        pinned: false,
        reason: 'movie-pin-needs-file',
      })
      expect(await loadSourceFolderPins(real.db, 'manual', invalid)).toEqual([])
    })

    it('a pin on the movie file still applies', async () => {
      const file = '/lib/Movies/Alpha/Alpha.mkv'
      expect(await pinMatch(real.db, movie(file), 1)).toEqual({
        path: file,
        pinned: true,
        reason: null,
      })
      expect(pinForPath(await loadFolderPins(real.db, invalid), file, 'movie')?.tmdbId).toBe(9)
    })

    it('a stored folder movie row is reported when it is dropped', async () => {
      await writeFolderPins(real.db, 'manual', [movie('/lib/Movies/Alpha')], 1)
      const dropped: string[] = []
      const index = await loadFolderPins(real.db, (m) => dropped.push(m))
      expect(index.byPath.size).toBe(0)
      expect(dropped).toHaveLength(1)
      expect(dropped[0]).toContain('/lib/Movies/Alpha')
    })
  })
})
