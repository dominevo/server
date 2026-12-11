import { describe, expect, it } from 'vitest'
import type { ArrFetch } from '../arr-client.js'
import {
  runArrFollowImport,
  type ArrFollowDeps,
  type FolderPinStore,
} from '../arr-follow-import.js'
import { FOLDER, folderItemsPinned } from '../folder-items.js'
import { foldTitle, hashKey, itemId } from '../naming.js'
import {
  type FolderPinEntry,
  type FolderPinWrite,
  buildFolderPinIndex,
  pinForPath,
} from '../folder-pins.js'
import type { PinnedIds } from '../pins.js'
import { recordingLogger } from './helpers.js'

const NO_DISK = {
  list: async () => new Map<string, string>(),
  nfo: async () => null,
}

const seriesPin = (tmdbId: number, tvdbId: number | null = null): FolderPinEntry => ({
  kind: 'series',
  ids: ids(tmdbId, tvdbId),
})
const pinIndex = (entries: Record<string, FolderPinEntry>) =>
  buildFolderPinIndex(new Map(Object.entries(entries)))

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
      pinIndex({ '/lib/www junk org - Zeta Quest': seriesPin(777, 55) }),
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
      pinIndex({}),
    )
    expect(out.pins.size).toBe(0)
  })

  it('a pin whose root differs is matched by its folder name, when only one pin has it', () => {
    const one = pinIndex({ '/mnt/tv/Zeta Quest': seriesPin(1) })
    expect(pinForPath(one, '/lib/Zeta Quest', 'series')).toEqual(ids(1))
    const twice = pinIndex({
      '/mnt/tv/Zeta Quest': seriesPin(1),
      '/mnt/other/Zeta Quest': seriesPin(2),
    })
    const seen: string[] = []
    expect(pinForPath(twice, '/lib/Zeta Quest', 'series', (name) => seen.push(name))).toBeNull()
    expect(seen).toEqual(['Zeta Quest'])
  })

  it('a series pin on a directory never settles a movie file under it', async () => {
    const out = await folderItemsPinned(
      '/lib',
      ['/lib/Alpha Beat/extras.mkv'],
      NO_DISK,
      pinIndex({ '/lib/Alpha Beat': seriesPin(5) }),
    )
    expect(out.items.some((item) => item.kind === 'movie')).toBe(true)
    expect(out.pins.size).toBe(0)
  })

  it('a tagged folder keeps the series and episode ids the untagged rule derived', async () => {
    const files = ['/lib/[SUB-ITA] Alpha Beat/Season 01/Zed - S01E01.mp4']
    const out = await folderItemsPinned('/lib', files, NO_DISK, pinIndex({}))
    const tagged = out.items.find((item) => item.kind === 'series')
    expect(tagged?.title).toBe('Alpha Beat')
    // Before the tag strip the title came from the file names ('Zed'): the id must not move.
    expect(tagged?.id).toBe(itemId(FOLDER, 's', hashKey(foldTitle('Zed'))))
    const episode = out.items.find((item) => item.kind === 'episode')
    expect(episode?.id).toBe(itemId(FOLDER, 'e', hashKey(files[0] ?? '')))
    expect(episode?.parentId).toBe(tagged?.id)
  })

  it('a movie folder pin settles the movie file inside it', async () => {
    const out = await folderItemsPinned(
      '/lib',
      ['/lib/Odd Movie Folder/file.mkv'],
      NO_DISK,
      pinIndex({ '/lib/Odd Movie Folder': { kind: 'movie', ids: ids(9) } }),
    )
    const movie = out.items.find((item) => item.kind === 'movie')
    expect(out.pins.get(movie?.id ?? '')).toEqual(ids(9))
  })
})

const SONARR = { baseUrl: 'http://sonarr.example', apiKey: 'k', pathFrom: '/tv', pathTo: '/lib' }
const RADARR = { baseUrl: 'http://radarr.example', apiKey: 'k', pathFrom: '', pathTo: '' }

function importRig(initial: FolderPinWrite[] = []) {
  const held = new Map(initial.map((pin): [string, FolderPinWrite] => [pin.path, pin]))
  const written: FolderPinWrite[] = []
  const store: FolderPinStore = {
    held: async () => [...held.values()],
    write: async (writes) => {
      for (const write of writes) {
        written.push(write)
        held.set(write.path, write)
      }
    },
    remove: async (paths) => {
      for (const path of paths) held.delete(path)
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
  return { deps, written, held }
}

describe('an unmonitored series keeps its pin', () => {
  it('pins and keeps the folder of a series the app lists but does not monitor', async () => {
    const { deps, held } = importRig([
      { path: '/lib/Quiet Show', kind: 'series', tvdbId: 3, tmdbId: 4 },
    ])
    const get: ArrFetch = async (url) =>
      url.includes('/series')
        ? [
            {
              title: 'Quiet Show',
              path: '/tv/Quiet Show',
              tvdbId: 3,
              tmdbId: 4,
              monitored: false,
              seasons: [],
            },
          ]
        : []
    const report = await runArrFollowImport({ ...deps, get }, 'run')
    expect(report.pins.removed).toBe(0)
    expect(held.has('/lib/Quiet Show')).toBe(true)
    expect(report.series.read).toBe(0)
  })
})

describe('the follow import writes folder pins from the apps paths', () => {
  it('maps the series path, keeps the unmapped movie path, and a re-run adds nothing', async () => {
    const { deps, written } = importRig()
    const preview = await runArrFollowImport(deps, 'preview')
    expect(preview.pins).toEqual({ added: 2, alreadyPinned: 0, removed: 0, unmapped: 1 })
    expect(written).toHaveLength(0)

    const first = await runArrFollowImport(deps, 'run')
    expect(first.pins.added).toBe(2)
    expect(written.map((w) => w.path).toSorted()).toEqual([
      '/lib/[SUB-ITA]Zeta Quest',
      '/movies/Odd Movie',
    ])

    const second = await runArrFollowImport(deps, 'run')
    expect(second.pins).toEqual({ added: 0, alreadyPinned: 2, removed: 0, unmapped: 1 })
    expect(written).toHaveLength(2)
  })

  it('replaces the arr pin set: a series dropped from the app loses its pin, nothing else does', async () => {
    const stale: FolderPinWrite = {
      path: '/lib/Gone Show',
      kind: 'series',
      tvdbId: 1,
      tmdbId: 2,
    }
    const { deps, held } = importRig([stale])
    const report = await runArrFollowImport(deps, 'preview')
    expect(report.pins.removed).toBe(1)
    expect(held.has('/lib/Gone Show')).toBe(true)
    const run = await runArrFollowImport(deps, 'run')
    expect(run.pins.removed).toBe(1)
    expect([...held.keys()].toSorted()).toEqual(['/lib/[SUB-ITA]Zeta Quest', '/movies/Odd Movie'])
  })
})
