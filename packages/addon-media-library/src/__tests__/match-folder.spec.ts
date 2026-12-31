import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeFolderPins } from '../folder-pins.js'
import { itemId, hashKey } from '../naming.js'
import { ADMIN, openWorld, RIGHT_FILM, type World, WRONG_FILM } from './match-world.js'

const FILE = '/mnt/lib/harbor.mkv'
const ID = itemId('folder', 'm', hashKey(FILE))

describe('correcting a folder item that a sidecar file and a folder pin name', () => {
  let world: World

  beforeEach(async () => {
    world = await openWorld({
      walk: async () => ({ files: [{ path: FILE }], complete: true, unreadable: [] }),
      stat: async (path) => (path === FILE ? { size: 1, mtimeMs: 1 } : null),
      reader: {
        list: async () => new Map([['harbor.nfo', 'harbor.nfo']]),
        nfo: async () => ({
          root: 'movie',
          title: 'Sidecar Harbor',
          year: 1990,
          plot: 'from the sidecar',
          premiered: null,
          tvdbId: null,
          tmdbId: WRONG_FILM,
          imdbId: 'tt77',
          season: null,
          episode: null,
        }),
      },
    })
    world.sources = {
      ...world.sources,
      series: null,
      movies: null,
      folderRoots: ['/mnt/lib'],
    }
    await writeFolderPins(
      world.real.db,
      'manual',
      [{ path: FILE, kind: 'movie', tvdbId: null, tmdbId: WRONG_FILM }],
      1,
    )
    await world.scan()
  })
  afterEach(() => world.close())

  const row = async () => (await world.store.queryItems({ where: { id: ID }, limit: 1 }))[0]

  it('wins over both, and null gives them back', async () => {
    expect(await row()).toMatchObject({ title: 'Sidecar Harbor', matchSource: 'sidecar' })

    await world.service().setMatch({ itemId: ID, tmdbId: RIGHT_FILM }, ADMIN)
    await world.scan()
    expect(await row()).toMatchObject({
      title: 'Quiet Orchard',
      overview: 'about Quiet Orchard',
      imdbId: 'tt500',
      tmdbId: RIGHT_FILM,
    })

    const answer = await world.service().setMatch({ itemId: ID, tmdbId: null }, ADMIN)
    expect(answer.match).toEqual({
      tmdbId: WRONG_FILM,
      title: 'Sidecar Harbor',
      year: 1990,
      source: 'sidecar',
    })
  })
})
