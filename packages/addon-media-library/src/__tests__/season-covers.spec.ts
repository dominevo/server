import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { coverImageKey, isImageKind, seasonImageKey } from '../item-details.js'
import { LibraryStore } from '../library-store.js'
import type { ImageProvider } from '../metadata.js'
import { newItem } from '../new-item.js'
import { ITEMS } from '../rows.js'
import { SeasonCoverService } from '../season-covers.js'
import type { TmdbClient } from '../tmdb.js'
import { openRealDb, type RealDb, recordingAudit, recordingLogger } from './helpers.js'

const ADMIN = { userId: 'admin', isAdmin: true }
const SERIES = 'folder:s:1'
const AUTO = 'https://image.tmdb.org/t/p/w500/auto.jpg'
const SERIES_POSTER = 'https://image.tmdb.org/t/p/w500/series.jpg'

let real: RealDb
let store: LibraryStore
let season: string
let asked: string[]
let tmdbDown: boolean
let tmdbMissing: boolean

const client: TmdbClient = {
  language: 'it-IT',
  withLanguage: (language) => ({ ...client, language }),
  call: async (path) => {
    asked.push(path)
    if (tmdbDown) throw new Error('HTTP 503')
    if (tmdbMissing) throw new Error('HTTP 404')
    return {
      posters: [
        { file_path: '/plain.jpg', iso_639_1: null, vote_average: 3 },
        { file_path: '/it.jpg', iso_639_1: 'it', vote_average: 9 },
        { file_path: '/auto.jpg', iso_639_1: 'en', vote_average: 5 },
      ],
    }
  },
}

const fanart: ImageProvider = {
  id: 'fanart',
  kinds: ['series'],
  lookupBy: ['tvdbId'],
  images: async () => null,
  seasonPosters: async () => [
    { url: 'https://assets.fanart.tv/en.jpg', language: 'en', textless: false },
  ],
}

const audit = recordingAudit()

function service(): SeasonCoverService {
  const made = new SeasonCoverService({
    db: real.db,
    store,
    tmdbClient: async () => client,
    fanart: async () => fanart,
    audit,
    now: () => 5000,
  })
  store.attachCoverPreviews(made)
  return made
}

const rowOf = (over: Partial<Parameters<typeof newItem>[0]> & { readonly id: string }) => ({
  ...newItem({ kind: 'series', title: 'Show', sourceId: 'folder', topLevel: true, ...over }),
  addedAt: 1,
  recentAt: 1,
  seenAt: 1,
})

const putSeries = (tmdbId: number) =>
  real.db.upsertMany(
    ITEMS,
    ['id'],
    [
      rowOf({
        id: SERIES,
        tmdbId,
        tvdbId: 77,
        posterSource: SERIES_POSTER,
        seasonPosters: { '2': AUTO },
      }),
    ],
  )

const posterOfSeason2 = async () =>
  (await store.listSeasons('ann', SERIES)).find((entry) => entry.seasonNumber === 2)?.posterUrl

const sourcesOfSeason2 = () => store.imageSource('ann', SERIES, seasonImageKey(2))

beforeEach(async () => {
  asked = []
  tmdbDown = false
  tmdbMissing = false
  audit.events.length = 0
  real = await openRealDb()
  store = new LibraryStore(real.db, recordingLogger())
  await store.init()
  season = join(real.dir, 'Show', 'Season 02')
  mkdirSync(season, { recursive: true })
  for (const name of ['E1.mkv', 'E1-thumb.jpg', 'poster.jpg', 'fanart.jpg']) {
    writeFileSync(join(season, name), 'x')
  }
  await putSeries(10)
  await real.db.upsertMany(
    ITEMS,
    ['id'],
    [
      rowOf({
        id: 'folder:e:1',
        kind: 'episode',
        topLevel: false,
        parentId: SERIES,
        seasonNumber: 2,
        episodeNumber: 1,
        filePath: join(season, 'E1.mkv'),
      }),
    ],
  )
})
afterEach(() => real.close())

describe('the pictures offered for a season', () => {
  it('lists the sources, the series poster and the folder file, without a still or a backdrop', async () => {
    const listed = await service().list(SERIES, 2, 'admin')
    expect(listed.covers.map((c) => [c.kind, c.language, c.textless])).toEqual([
      ['season', 'it', false],
      ['season', null, true],
      ['season', 'en', false],
      ['series', null, false],
      ['file', null, false],
    ])
    expect(listed).toMatchObject({ chosenId: null, unread: false })
    expect(listed.automaticUrl).toContain(`/${SERIES}/cover-2-auto`)
    expect(asked).toEqual(['/tv/10/season/2/images'])
    // an address the app can show, never one of a source
    expect(listed.covers.every((c) => c.previewUrl.startsWith('/'))).toBe(true)
  })

  it('a preview is one of the listed ones, served by its id', async () => {
    const covers = service()
    const listed = await covers.list(SERIES, 2, 'admin')
    const first = listed.covers[0]!
    const key = coverImageKey(2, first.id)
    expect(isImageKind(key)).toBe(true)
    expect(await store.imageSource('ann', SERIES, key)).toEqual([
      { kind: 'remote', url: 'https://image.tmdb.org/t/p/w500/it.jpg' },
    ])
    expect(await store.imageSource('ann', SERIES, coverImageKey(2, '0'.repeat(16)))).toEqual([])
  })

  it('says a source did not answer rather than offering less in silence', async () => {
    tmdbDown = true
    const listed = await service().list(SERIES, 2, 'admin')
    expect(listed.unread).toBe(true)
    expect(listed.covers.length).toBeGreaterThan(0)
  })

  it('a source that holds no such season is not one that did not answer', async () => {
    tmdbMissing = true
    const listed = await service().list(SERIES, 2, 'admin')
    expect(listed.unread).toBe(false)
  })

  it('works for a season numbered by its year: preview, choice and poster', async () => {
    const covers = service()
    const id = (await covers.list(SERIES, 2024, 'admin')).covers[0]!.id
    expect(isImageKind(coverImageKey(2024, id))).toBe(true)
    expect(isImageKind(seasonImageKey(2024))).toBe(true)
    const chosen = { kind: 'remote', url: 'https://image.tmdb.org/t/p/w500/it.jpg' }
    expect(await store.imageSource('ann', SERIES, coverImageKey(2024, id))).toEqual([chosen])
    await covers.set({ seriesId: SERIES, seasonNumber: 2024, coverId: id }, ADMIN)
    expect((await store.imageSource('ann', SERIES, seasonImageKey(2024)))[0]).toEqual(chosen)
  })
})

describe('the choice', () => {
  const pick = async (covers: SeasonCoverService) => {
    const listed = await covers.list(SERIES, 2, 'admin')
    const id = listed.covers[0]!.id
    await covers.set({ seriesId: SERIES, seasonNumber: 2, coverId: id }, ADMIN)
    return id
  }

  it('is what everyone gets, at a new address, with the automatic one behind it', async () => {
    const before = await posterOfSeason2()
    await pick(service())
    expect(await posterOfSeason2()).not.toBe(before)
    expect((await sourcesOfSeason2())[0]).toEqual({
      kind: 'remote',
      url: 'https://image.tmdb.org/t/p/w500/it.jpg',
    })
    expect((await sourcesOfSeason2())[1]).toEqual({ kind: 'remote', url: AUTO })
    expect(audit.events).toMatchObject([{ action: 'set-season-cover', actorUserId: 'admin' }])
  })

  it('survives a scan and a new match of the same title, and is not another title’s', async () => {
    await pick(service())
    await putSeries(10)
    expect((await sourcesOfSeason2())[0]).toMatchObject({
      url: 'https://image.tmdb.org/t/p/w500/it.jpg',
    })
    await putSeries(11)
    expect((await sourcesOfSeason2())[0]).toEqual({ kind: 'remote', url: AUTO })
    await putSeries(10)
    expect((await sourcesOfSeason2())[0]).toMatchObject({
      url: 'https://image.tmdb.org/t/p/w500/it.jpg',
    })
  })

  it('automatic takes it back', async () => {
    const covers = service()
    await pick(covers)
    await covers.set({ seriesId: SERIES, seasonNumber: 2, coverId: null }, ADMIN)
    expect(await sourcesOfSeason2()).toEqual([{ kind: 'remote', url: AUTO }])
  })

  it('is found again after a restart, and refused when the hub does not list it', async () => {
    const listed = await service().list(SERIES, 2, 'admin')
    const id = listed.covers[0]!.id
    await service().set({ seriesId: SERIES, seasonNumber: 2, coverId: id }, ADMIN)
    await expect(
      service().set({ seriesId: SERIES, seasonNumber: 2, coverId: 'f'.repeat(16) }, ADMIN),
    ).rejects.toThrow('unknown-cover')
    tmdbDown = true
    await expect(
      service().set({ seriesId: SERIES, seasonNumber: 2, coverId: id }, ADMIN),
    ).rejects.toThrow('source-unavailable')
  })

  it('is about a series the person can see', async () => {
    await expect(service().list('nope', 2, 'admin')).rejects.toThrow('unknown-item')
    await expect(service().list('folder:e:1', 2, 'admin')).rejects.toThrow('not-a-series')
    rmSync(season, { recursive: true })
    expect((await service().list(SERIES, 2, 'admin')).unread).toBe(false)
  })
})
