/** The seasons a source lists with no dated episode are kept and answered as announced (planning#1784). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FollowService } from '../follow-service.js'
import type {
  MetadataProvider,
  ProviderEpisode,
  ProviderSeason,
  SeasonListing,
} from '../metadata.js'
import { COLLECTIONS, FOLLOWED, ITEMS } from '../rows.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const NOW = new Date(2026, 5, 15, 12).getTime()
const SERIES = 'folder:s:aaa'

let real: RealDb
let clock: number
let listed: ProviderEpisode[]
let seasons: ProviderSeason[]
let outlookFails: boolean
let second: SeasonListing
let secondFails: boolean
let service: FollowService

const ep = (season: number, episode: number, airDate?: string): ProviderEpisode => ({
  season,
  episode,
  title: null,
  overview: null,
  still: null,
  ...(airDate === undefined ? {} : { airDate }),
})
const season = (number: number, date: string | null = null): ProviderSeason => ({
  season: number,
  date,
  overview: null,
})

const unused = async (): Promise<never> => {
  throw new Error('not used here')
}
const tmdb: MetadataProvider = {
  id: 'tmdb',
  kinds: ['series'],
  lookup: async () => null,
  identify: unused,
  episodes: async () => listed,
  seriesOutlook: async () => {
    if (outlookFails) throw new Error('down')
    return { ended: true, poster: null, seasons }
  },
}
const other: MetadataProvider = {
  id: 'other',
  kinds: ['series'],
  lookup: async () => ({
    providerId: 'other',
    remoteId: '9',
    title: 'North Harbour',
    year: 2021,
    overview: null,
    tvdbId: 7,
    tmdbId: null,
    imdbId: null,
    poster: null,
    fanart: null,
  }),
  identify: unused,
  episodes: unused,
  numbering: async () => {
    if (secondFails) throw new Error('down')
    return second
  },
}

const item = (fields: Record<string, unknown>): Record<string, unknown> => ({
  parentId: null,
  sortTitle: 'x',
  titleFold: 'x',
  year: null,
  seasonNumber: null,
  episodeNumber: null,
  overview: null,
  tvdbId: null,
  tmdbId: null,
  imdbId: null,
  posterSource: null,
  fanartSource: null,
  sourceId: 'folder',
  filePath: null,
  topLevel: false,
  addedAt: 1,
  seenAt: 1,
  ...fields,
})

async function holds(numbers: ReadonlyArray<readonly [number, number]>): Promise<void> {
  await real.db.upsertMany(
    ITEMS,
    ['id'],
    [
      item({
        id: SERIES,
        kind: 'series',
        title: 'North Harbour',
        tmdbId: 1,
        tvdbId: 7,
        topLevel: true,
      }),
      ...numbers.map(([s, e]) =>
        item({
          id: `${SERIES}:e:${String(s)}x${String(e)}`,
          kind: 'episode',
          parentId: SERIES,
          title: 'e',
          seasonNumber: s,
          episodeNumber: e,
          filePath: `/tv/${String(s)}x${String(e)}.mkv`,
        }),
      ),
    ],
  )
}

const announced = async (): Promise<unknown> =>
  (await service.absentEpisodes(SERIES, 1))?.announced ?? null

beforeEach(async () => {
  real = await openRealDb()
  for (const declaration of COLLECTIONS) await real.db.declare(declaration)
  clock = NOW
  listed = [ep(1, 1, '2025-01-01'), ep(2, 1, '2026-01-01')]
  seasons = [season(1), season(2), season(3)]
  outlookFails = false
  secondFails = false
  second = { seasons: [], episodes: [] }
  service = new FollowService({
    db: real.db,
    logger: recordingLogger(),
    now: () => clock,
    tmdb: async () => tmdb,
    otherNumberings: async () => [other],
    seriesRoots: async () => [],
    movieRoots: async () => [],
    tmdbClient: async () => null,
    libraryRoots: async () => [],
    rescan: () => true,
  })
  await holds([
    [1, 1],
    [2, 1],
  ])
  await real.db.upsertMany(
    FOLLOWED,
    ['id'],
    [{ id: SERIES, tmdbId: 1, title: 'North Harbour', year: 2021, fromSeason: 1, createdAt: 1 }],
  )
})
afterEach(() => {
  service.dispose()
  real.close()
})

describe('an announced season', () => {
  it('is a listed season with no dated episode, and an ended series does not hide it', async () => {
    await service.refresh(SERIES)
    expect(await announced()).toEqual([
      { seasonNumber: 3, date: null, overview: null, announcedAt: null },
    ])
  })

  it('keeps the date or the year, and what the source says of it', async () => {
    seasons = [season(2), { season: 3, date: '2027', overview: 'Back to the harbour.' }]
    await service.refresh(SERIES)
    expect(await announced()).toEqual([
      { seasonNumber: 3, date: '2027', overview: 'Back to the harbour.', announcedAt: null },
    ])
  })

  it('that appears after the first read says when it was seen, and keeps saying it', async () => {
    seasons = [season(1), season(2)]
    await service.refresh(SERIES)
    expect(await announced()).toEqual([])
    seasons = [season(1), season(2), season(3)]
    clock += 86_400_000
    await service.refresh(SERIES)
    const seen = clock
    clock += 86_400_000
    await service.refresh(SERIES)
    expect(await announced()).toEqual([
      { seasonNumber: 3, date: null, overview: null, announcedAt: seen },
    ])
  })

  it('stays as it was when the read of the seasons fails', async () => {
    await service.refresh(SERIES)
    outlookFails = true
    seasons = []
    await service.refresh(SERIES)
    expect(await announced()).toHaveLength(1)
  })

  it('is not one that has a dated episode, an older one, or one the library holds', async () => {
    listed = [...listed, ep(3, 1, '2027-03-14')]
    await service.refresh(SERIES)
    expect(await announced()).toEqual([])
    // A file of it is in the library: it is not to come any more.
    listed = [ep(1, 1, '2025-01-01'), ep(2, 1, '2026-01-01'), ep(3, 1)]
    await holds([[3, 1]])
    await service.refresh(SERIES)
    expect(await announced()).toEqual([])
  })

  it('is not an old one the source lacks the episodes of', async () => {
    listed = [ep(1, 1, '2025-01-01'), ep(3, 1, '2026-01-01')]
    await holds([[1, 1]])
    await real.db.deleteWhere(ITEMS, { where: { id: `${SERIES}:e:2x1` } })
    await service.refresh(SERIES)
    expect(await announced()).toEqual([])
  })
})

describe('a series the source numbers another way', () => {
  beforeEach(() => {
    listed = [ep(1, 1, '2025-01-01'), ep(1, 2, '2026-01-01')]
    seasons = [season(1), season(2)]
  })

  it('is read from a second source that numbers it like the library', async () => {
    second = {
      seasons: [season(1), season(2), season(3)],
      episodes: [
        { season: 1, episode: 1, airDate: '2025-01-01' },
        { season: 2, episode: 1, airDate: '2026-01-01' },
      ],
    }
    await service.refresh(SERIES)
    expect(await announced()).toEqual([
      { seasonNumber: 3, date: null, overview: null, announcedAt: null },
    ])
    expect((await service.absentEpisodes(SERIES, 1))?.episodes).toEqual([])
  })

  it('shows nothing when no source numbers it like the library', async () => {
    second = { seasons: [season(3)], episodes: [{ season: 1, episode: 1, airDate: '2025-01-01' }] }
    await service.refresh(SERIES)
    expect(await service.absentEpisodes(SERIES, 1)).toBeNull()
  })

  it('keeps what it held when the second source fails', async () => {
    second = {
      seasons: [season(3)],
      episodes: [
        { season: 1, episode: 1, airDate: '2025-01-01' },
        { season: 2, episode: 1, airDate: '2026-01-01' },
      ],
    }
    await service.refresh(SERIES)
    secondFails = true
    await service.refresh(SERIES)
    expect(await announced()).toHaveLength(1)
  })
})

describe('a known announced season', () => {
  const DAY_MS = 86_400_000
  const numbers = async (): Promise<readonly number[]> =>
    ((await service.absentEpisodes(SERIES, 1))?.announced ?? []).map((s) => s.seasonNumber)
  const readOn = async (day: number): Promise<void> => {
    clock = NOW + day * DAY_MS
    await service.refresh(SERIES)
  }

  beforeEach(async () => {
    seasons = [season(1), season(2)]
    await readOn(0)
    seasons = [season(1), season(2), season(3)]
    await readOn(1)
  })

  it('leaves only when its source answered without it on two different days', async () => {
    seasons = []
    await readOn(2)
    await readOn(2)
    expect(await numbers()).toEqual([3])
    await readOn(3)
    expect(await numbers()).toEqual([])
  })

  it('that is listed again starts the count anew', async () => {
    seasons = []
    await readOn(2)
    seasons = [season(3)]
    await readOn(3)
    seasons = []
    await readOn(4)
    expect(await numbers()).toEqual([3])
  })

  it('that comes back after it left keeps when it was first seen', async () => {
    seasons = []
    await readOn(2)
    await readOn(3)
    seasons = [season(3)]
    await readOn(4)
    expect(await announced()).toMatchObject([{ seasonNumber: 3, announcedAt: NOW + DAY_MS }])
  })

  it('leaves at once when the numbering flips, either way, and no date is carried over', async () => {
    seasons = [season(1), season(2), { season: 3, date: '2027', overview: null }]
    await readOn(2)
    // One new file the catalogue does not list: the series is numbered another way from now on.
    await holds([[2, 2]])
    second = { seasons: [], episodes: [] }
    await readOn(3)
    expect(await numbers()).toEqual([])
    second = {
      seasons: [season(1), season(2), season(3)],
      episodes: [
        { season: 1, episode: 1, airDate: '2025-01-01' },
        { season: 2, episode: 1, airDate: '2026-01-01' },
        { season: 2, episode: 2, airDate: '2026-01-08' },
      ],
    }
    await readOn(4)
    expect(await announced()).toMatchObject([
      { seasonNumber: 3, date: null, announcedAt: NOW + DAY_MS },
    ])
    listed = [...listed, ep(2, 2, '2026-01-08')]
    seasons = [season(1), season(2)]
    outlookFails = true
    await readOn(5)
    expect(await numbers()).toEqual([])
  })

  it('leaves when a later season has dated episodes', async () => {
    seasons = [season(1), season(2), season(3), season(4)]
    listed = [...listed, ep(4, 1, '2027-01-01')]
    await readOn(2)
    expect(await numbers()).toEqual([])
  })

  it('stays, with its day, while its source lists it after that day without episodes', async () => {
    seasons = [season(3, '2026-06-18')]
    await readOn(2)
    await readOn(9)
    expect(await announced()).toMatchObject([{ seasonNumber: 3, date: '2026-06-18' }])
  })
})

describe('the dates of a series numbered another way', () => {
  const own = [
    { season: 1, episode: 1, airDate: '2025-01-01' },
    { season: 2, episode: 1, airDate: '2026-01-01' },
  ]
  beforeEach(async () => {
    listed = [ep(1, 1, '2025-01-01'), ep(1, 2, '2026-01-01'), ep(3, 1, '2026-09-09')]
    seasons = [season(1), season(3)]
    second = { seasons: [season(1), season(2), season(3)], episodes: own }
    await service.refresh(SERIES)
  })

  it('keeps an announced season with the day of its first episode until a file of it is there', async () => {
    second = {
      seasons: [season(1), season(2), season(3)],
      episodes: [
        ...own,
        { season: 3, episode: 2, airDate: '2027-03-21' },
        { season: 3, episode: 1, airDate: '2027-03-14' },
      ],
    }
    await service.refresh(SERIES)
    expect(await announced()).toMatchObject([{ seasonNumber: 3, date: '2027-03-14' }])
    clock = new Date(2027, 3, 1).getTime()
    await service.refresh(SERIES)
    expect(await announced()).toMatchObject([{ seasonNumber: 3, date: '2027-03-14' }])
    await holds([[3, 1]])
    await service.refresh(SERIES)
    // Nothing is left to say of it: its numbering lists no missing episodes either.
    expect(await announced()).toBeNull()
  })

  it('leaves when a later season has aired or has dated episodes', async () => {
    second = {
      seasons: [season(1), season(2), season(3), season(4)],
      episodes: [...own, { season: 4, episode: 1, airDate: '2027-01-01' }],
    }
    await service.refresh(SERIES)
    expect(await announced()).toMatchObject([{ seasonNumber: 4, date: '2027-01-01' }])
  })

  it('leaves 60 days after its own day, also when no source can be read', async () => {
    second = {
      seasons: [season(1), season(2), season(3)],
      episodes: [...own, { season: 3, episode: 1, airDate: '2026-07-01' }],
    }
    await service.refresh(SERIES)
    clock = new Date(2026, 7, 30, 12).getTime()
    await service.refresh(SERIES)
    expect(await announced()).toMatchObject([{ seasonNumber: 3, date: '2026-07-01' }])
    secondFails = true
    clock = new Date(2026, 7, 31, 12).getTime()
    await service.refresh(SERIES)
    expect(await announced()).toBeNull()
    secondFails = false
    await service.refresh(SERIES)
    expect(await announced()).toBeNull()
  })

  it('is said to the watch as its own numbering, without the gone ones', async () => {
    const [follow] = await service.datedFollows()
    expect(follow?.numberedElsewhere).toBe(true)
    expect(follow?.announced).toEqual([{ season: 3, date: null }])
  })
})
