import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FollowService } from '../follow-service.js'
import { idleCollections } from './collection-world.js'
import { LibraryStore } from '../library-store.js'
import { createMediaLibraryProvider } from '../provider.js'
import { parseVerifiedPlaybackLink } from '../playback-link.js'
import { ScanController } from '../scan-controller.js'
import { StreamingSearch } from '../streaming.js'
import { scanLibrary } from '../scanner.js'
import { ARR_SOURCES, scanRig } from './fixtures.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const SECRET = 'mint-secret'
const NOW = 1_700_000_000_000
const MOVIE = 'arr-movies:m:7'
const EPISODE_NO_FILE = 'arr-series:e:201'

describe('mediaLibrary.getPlaybackLinks, the mint path over the real store', () => {
  let real: RealDb
  let store: LibraryStore
  const logger = recordingLogger()

  const mint = (userId: string, itemId: string) => {
    const refused = async (): Promise<never> => {
      throw new Error('not used by getPlaybackLinks')
    }
    const rig = scanRig(real.db, logger)
    const follows = new FollowService({
      db: real.db,
      logger,
      now: () => NOW,
      tmdb: refused,
      seriesRoots: refused,
      movieRoots: refused,
      tmdbClient: refused,
      libraryRoots: refused,
      rescan: () => false,
    })
    const provider = createMediaLibraryProvider(
      store,
      new ScanController(rig.deps, async () => ARR_SOURCES, logger),
      new StreamingSearch({
        config: refused,
        client: () => {
          throw new Error('not used by getPlaybackLinks')
        },
        library: refused,
        defaultLanguage: () => 'en',
        logger,
        now: () => NOW,
      }),
      { search: refused, fetch: refused, quota: refused },
      follows,
      idleCollections(follows),
      { secret: async () => SECRET, now: () => NOW },
      async () => [],
    )
    return provider.getPlaybackLinks({ itemId, caller: { userId, isAdmin: false } })
  }

  beforeEach(async () => {
    real = await openRealDb()
    store = new LibraryStore(real.db, logger)
    await store.init()
    await scanLibrary(scanRig(real.db, logger).deps, ARR_SOURCES)
  })
  afterEach(() => real.close())

  it('a visible item with a file returns links that verify for that item', async () => {
    const links = await mint('ann', MOVIE)
    expect(links).not.toBeNull()
    const parsed = parseVerifiedPlaybackLink(
      `/${links?.video.split('/link/')[1] ?? ''}`,
      SECRET,
      NOW,
    )
    expect(parsed).not.toBeNull()
  })

  it('an item with no file returns null', async () => {
    expect(await mint('ann', EPISODE_NO_FILE)).toBeNull()
  })

  it('an item blocked for the caller returns null; another user still gets links', async () => {
    await store.setItemBlocks(MOVIE, ['ann'])
    expect(await mint('ann', MOVIE)).toBeNull()
    expect(await mint('bob', MOVIE)).not.toBeNull()
  })
})
