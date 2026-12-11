import { describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import {
  pinKey,
  runArrFollowImport,
  type ArrFollowDeps,
  type FolderPinStore,
} from '../arr-follow-import.js'
import { folderItemsPinned } from '../folder-items.js'
import { type FolderPinWrite, pinForPath } from '../folder-pins.js'
import type { PinnedIds } from '../pins.js'
import { recordingLogger } from './helpers.js'

const NO_DISK = {
  list: async () => new Map<string, string>(),
  nfo: async () => null,
}

const ids = (tmdbId: number, tvdbId: number | null = null): PinnedIds => ({
  tmdbId,
  tvdbId,
  imdbId: null,
})

describe('a folder pin settles an item whose name nothing can parse', () => {
  it('a junk-tagged series folder with a pin resolves to the pinned ids', async () => {
    const out = await folderItemsPinned(
      '/lib',
      ['/lib/www junk org - Zeta Quest/Season 01/ep - S01E01.mp4'],
      NO_DISK,
      new Map([['/lib/www junk org - Zeta Quest', ids(777, 55)]]),
    )
    const series = out.items.find((item) => item.kind === 'series')
    expect(series).toBeDefined()
    expect(out.pins.get(series?.id ?? '')).toEqual(ids(777, 55))
  })

  it('without a pin the same folder settles nothing', async () => {
    const out = await folderItemsPinned(
      '/lib',
      ['/lib/www junk org - Zeta Quest/Season 01/ep - S01E01.mp4'],
      NO_DISK,
      new Map(),
    )
    expect(out.pins.size).toBe(0)
  })

  it('a pin whose root differs is matched by its folder name, when only one pin has it', () => {
    const pins = new Map([['/mnt/tv/Zeta Quest', ids(1)]])
    expect(pinForPath(pins, '/lib/Zeta Quest')).toEqual(ids(1))
    const twice = new Map([
      ['/mnt/tv/Zeta Quest', ids(1)],
      ['/mnt/other/Zeta Quest', ids(2)],
    ])
    expect(pinForPath(twice, '/lib/Zeta Quest')).toBeNull()
  })

  it('a movie folder pin settles the movie file inside it', async () => {
    const out = await folderItemsPinned(
      '/lib',
      ['/lib/Odd Movie Folder/file.mkv'],
      NO_DISK,
      new Map([['/lib/Odd Movie Folder', ids(9)]]),
    )
    const movie = out.items.find((item) => item.kind === 'movie')
    expect(out.pins.get(movie?.id ?? '')).toEqual(ids(9))
  })
})

const SONARR = { baseUrl: 'http://sonarr.example', apiKey: 'k', pathFrom: '/tv', pathTo: '/lib' }
const RADARR = { baseUrl: 'http://radarr.example', apiKey: 'k', pathFrom: '', pathTo: '' }

function importRig(held: Set<string>) {
  const written: FolderPinWrite[] = []
  const store: FolderPinStore = {
    heldKeys: async () => held,
    write: async (writes) => {
      for (const write of writes) {
        written.push(write)
        held.add(pinKey(write))
      }
    },
  }
  const get: ArrFetch = async (url) =>
    url.includes('/series')
      ? [
          {
            title: 'Zeta Quest',
            path: '/tv/[SUB-ITA]Zeta Quest',
            tvdbId: 55,
            tmdbId: 777,
            monitored: true,
            seasons: [],
          },
        ]
      : [{ title: 'Odd Movie', path: '/movies/Odd Movie', tmdbId: 9, monitored: true }]
  const deps: ArrFollowDeps = {
    series: SONARR,
    movies: RADARR,
    get,
    follows: {
      listFollowed: async () => [{ kind: 'series', tmdbId: 777 }],
      follow: async () => undefined,
      followMovie: async () => undefined,
      lookupSeries: async () => ({ tmdbId: 777, title: 'Zeta Quest', year: null, followed: true }),
    },
    folderPins: store,
    logger: recordingLogger(),
    now: () => 1,
  }
  return { deps, written }
}

describe('the follow import writes folder pins from the apps paths', () => {
  it('maps the series path, keeps the unmapped movie path, and a re-run adds nothing', async () => {
    const held = new Set<string>()
    const { deps, written } = importRig(held)
    const preview = await runArrFollowImport(deps, 'preview')
    expect(preview.pins).toEqual({ added: 2, alreadyPinned: 0, unmapped: 1 })
    expect(written).toHaveLength(0)

    const first = await runArrFollowImport(deps, 'run')
    expect(first.pins.added).toBe(2)
    expect(written.map((w) => w.path).toSorted()).toEqual([
      '/lib/[SUB-ITA]Zeta Quest',
      '/movies/Odd Movie',
    ])

    const second = await runArrFollowImport(deps, 'run')
    expect(second.pins).toEqual({ added: 0, alreadyPinned: 2, unmapped: 1 })
    expect(written).toHaveLength(2)
  })
})
