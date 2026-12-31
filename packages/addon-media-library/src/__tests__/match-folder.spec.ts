import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeFolderPins } from '../folder-pins.js'
import { MatchGate } from '../match-gate.js'
import { createPinActions } from '../pin-actions.js'
import { CHOSEN_MATCHES } from '../rows.js'
import { itemId, hashKey } from '../naming.js'
import { ADMIN, openWorld, OTHER_FILM, RIGHT_FILM, type World, WRONG_FILM } from './match-world.js'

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
      fileName: 'harbor.mkv',
    })
  })
})

describe('identifying the folder of an item whose title was chosen by hand', () => {
  let world: World

  beforeEach(async () => {
    world = await openWorld({
      walk: async () => ({ files: [{ path: FILE }], complete: true, unreadable: [] }),
      stat: async (path) => (path === FILE ? { size: 1, mtimeMs: 1 } : null),
    })
    world.sources = { ...world.sources, series: null, movies: null, folderRoots: ['/mnt/lib'] }
    await world.scan()
  })
  afterEach(() => world.close())

  const row = async () => (await world.store.queryItems({ where: { id: ID }, limit: 1 }))[0]

  it('gives way to a later identify of its folder, which says how many it replaced', async () => {
    await world.service().setMatch({ itemId: ID, tmdbId: RIGHT_FILM }, ADMIN)
    world.audit.events.length = 0
    const actions = createPinActions({
      db: world.real.db,
      audit: world.audit,
      gate: new MatchGate(),
      logger: world.logger,
    })

    const answer = await actions.setPinnedMatch({
      path: FILE,
      kind: 'movie',
      tvdbId: null,
      tmdbId: OTHER_FILM,
    })

    expect(answer).toMatchObject({ pinned: true, replaced: 1 })
    expect(await world.real.db.count(CHOSEN_MATCHES)).toBe(0)
    // What was read for the replaced title is gone before the next scan.
    expect(await row()).toMatchObject({ details: null, overview: null })
    expect(world.audit.events.find((event) => event.action === 'set-match')).toMatchObject({
      subject: { kind: 'movie', id: ID },
      detail: { oldTmdbId: RIGHT_FILM, tmdbId: 'automatic' },
    })
    await world.scan()
    expect(await row()).toMatchObject({ tmdbId: OTHER_FILM, title: 'Paper Lantern' })
  })
})
