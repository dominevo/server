import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { folderItemsPinned } from '../folder-items.js'
import { applyFolderPins, loadFolderPins, writeFolderPins } from '../folder-pins.js'
import { LibraryStore } from '../library-store.js'
import { loadPins, writePins } from '../pins.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const FILE = '/lib/Alpha One.mkv'
const NO_DISK = {
  list: async () => new Map<string, string>(),
  nfo: async () => null,
}
const NONE = { tvdbId: null, tmdbId: null, imdbId: null }
const folderPin = (tmdbId: number) => ({
  path: FILE,
  kind: 'movie' as const,
  tvdbId: null,
  tmdbId,
})

describe('which pin settles an item: manual folder pin, item pin, arr folder pin', () => {
  let real: RealDb
  const logger = recordingLogger()

  beforeEach(async () => {
    real = await openRealDb()
    await new LibraryStore(real.db, logger).init()
  })
  afterEach(() => real.close())

  /** What the scanner does: item pins first, then the folder pins of the files found. */
  async function settled(): Promise<{ id: string; pin: unknown }> {
    const folderPins = await loadFolderPins(real.db, (message) => logger.warn(message))
    const found = await folderItemsPinned('/lib', [FILE], NO_DISK, folderPins)
    const pins = await loadPins(real.db, (message) => logger.warn(message))
    applyFolderPins(pins, found.pins, found.manual)
    const id = found.items[0]?.id ?? ''
    return { id, pin: pins.get(id) }
  }

  async function plexPin(): Promise<void> {
    const found = await folderItemsPinned(
      '/lib',
      [FILE],
      NO_DISK,
      await loadFolderPins(real.db, () => {}),
    )
    const id = found.items[0]?.id ?? ''
    await writePins(
      real.db,
      'plex',
      [{ itemId: id, kind: 'movie', ids: { ...NONE, tvdbId: 11 } }],
      1,
    )
  }

  it('an admin manual match wins over the Plex item pin', async () => {
    await plexPin()
    await writeFolderPins(real.db, 'manual', [folderPin(22)], 2)
    expect((await settled()).pin).toEqual({ ...NONE, tmdbId: 22 })
  })

  it('an arr folder pin does not override the Plex item pin', async () => {
    await plexPin()
    await writeFolderPins(real.db, 'arr', [folderPin(33)], 2)
    expect((await settled()).pin).toEqual({ ...NONE, tvdbId: 11 })
  })

  it('an arr folder pin still settles an item no item pin names', async () => {
    await writeFolderPins(real.db, 'arr', [folderPin(33)], 2)
    expect((await settled()).pin).toEqual({ ...NONE, tmdbId: 33 })
  })
})
