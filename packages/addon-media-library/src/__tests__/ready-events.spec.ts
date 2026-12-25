import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IEventBus, SystemEvent } from '@dominevo/types'
import { z } from 'zod'
import { FollowService, type FollowedSubject, type NotFollowed } from '../follow-service.js'
import { MEDIA_LIBRARY_EVENTS, rangeOf, ReadyNotifier } from '../ready-events.js'
import { COLLECTIONS, FOLLOWED, ITEMS } from '../rows.js'
import { MediaLibrarySettingsSchema } from '../settings.js'
import type { AppearedFile } from '../scanner.js'
import { openRealDb, recordingLogger, type RealDb } from './helpers.js'

const MIN = 60_000
const EmittedSchema = z.object({
  kind: z.string(),
  payload: z.record(z.string(), z.unknown()),
  subject: z.object({ ids: z.array(z.string()) }),
})

/** A clock the spec owns: timers fire only when `advance` passes them. */
function fakeClock() {
  let now = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  let next = 0
  return {
    after: (fn: () => void, ms: number): (() => void) => {
      const id = next++
      timers.set(id, { at: now + ms, fn })
      return () => void timers.delete(id)
    },
    advance(ms: number): void {
      now += ms
      for (const [id, timer] of [...timers])
        if (timer.at <= now) {
          timers.delete(id)
          timer.fn()
        }
    },
    pending: () => timers.size,
  }
}

const episode = (series: string, season: number, number: number): AppearedFile => ({
  id: `${series}:e:${season}x${number}`,
  kind: 'episode',
  parentId: series,
  title: `Ep ${season}x${number}`,
  year: null,
  seasonNumber: season,
  episodeNumber: number,
  tmdbId: null,
  heldBefore: false,
})
const movie = (id: string, title: string): AppearedFile => ({
  id,
  kind: 'movie',
  parentId: null,
  title,
  year: 2024,
  seasonNumber: null,
  episodeNumber: null,
  tmdbId: 5,
  heldBefore: false,
})

describe('ReadyNotifier', () => {
  const logger = recordingLogger()
  let clock: ReturnType<typeof fakeClock>
  let windowMin: number
  let emitted: { data: z.infer<typeof EmittedSchema> }[]
  let followed: Set<string>
  let notifier: ReadyNotifier

  beforeEach(() => {
    logger.lines.length = 0
    clock = fakeClock()
    windowMin = 10
    emitted = []
    followed = new Set(['sa', 'sb', 'm1'])
    const bus: Pick<IEventBus, 'emit'> = {
      emit: (event: SystemEvent) => {
        const data = EmittedSchema.parse(event.data)
        emitted.push({ data })
      },
    }
    const titles: Record<string, string> = {
      sa: 'Alpha',
      sb: 'Beta',
      m1: 'Gamma',
    }
    notifier = new ReadyNotifier({
      logger,
      bus,
      windowMin: () => windowMin,
      after: clock.after,
      subjectOf: async (file): Promise<FollowedSubject | NotFollowed> => {
        const key = file.kind === 'movie' ? file.id : (file.parentId ?? '')
        if (!followed.has(key))
          return {
            followed: false,
            reason: file.kind === 'movie' ? 'movie-not-followed' : 'series-not-followed',
          }
        return {
          followed: true,
          kind: file.kind === 'movie' ? 'movie' : 'series',
          itemId: key,
          tmdbId: 1,
          title: titles[key] ?? key,
          year: 2020,
        }
      },
    })
  })

  const payloads = (): Record<string, unknown>[] => emitted.map((e) => e.data.payload)

  it('the log names the item and never the title', async () => {
    await notifier.note([movie('m1', 'Gamma')])
    await notifier.note([episode('sa', 1, 1)])
    clock.advance(10 * MIN)
    await notifier.note([episode('sb', 1, 1)])
    notifier.dispose()
    const written = JSON.stringify(logger.lines)
    expect(written).toContain('followed movie announced')
    expect(written).toContain('series batch announced')
    expect(written).toContain('stopped with a batch still open')
    expect(written).toContain('sb')
    for (const title of ['Alpha', 'Beta', 'Gamma']) expect(written).not.toContain(title)
  })

  it('six episodes inside one window make ONE event with the count and the range', async () => {
    for (let n = 13; n <= 18; n++) {
      await notifier.note([episode('sa', 1, n)])
      clock.advance(2 * MIN)
    }
    expect(emitted).toHaveLength(0)
    clock.advance(8 * MIN)
    expect(emitted).toHaveLength(1)
    expect(emitted[0]?.data.kind).toBe('ready')
    expect(payloads()[0]).toEqual({
      title: 'Alpha',
      kind: 'series',
      itemId: 'sa',
      count: 6,
      range: 'S01E13–E18',
      season: 1,
      year: 2020,
    })
  })

  it('every new episode re-arms the window: nothing is said until a full quiet window passes', async () => {
    await notifier.note([episode('sa', 1, 1)])
    clock.advance(9 * MIN)
    await notifier.note([episode('sa', 1, 2)])
    clock.advance(9 * MIN)
    expect(emitted).toHaveLength(0)
    clock.advance(1 * MIN)
    expect(payloads()).toHaveLength(1)
    expect(payloads()[0]).toMatchObject({ count: 2, range: 'S01E01–E02' })
  })

  it('one episode names its title and a single range', async () => {
    await notifier.note([episode('sa', 1, 5)])
    clock.advance(10 * MIN)
    expect(payloads()[0]).toMatchObject({
      count: 1,
      range: 'S01E05',
      episodeTitle: 'Ep 1x5',
    })
  })

  it('two series are two events, and episodes across seasons span both', async () => {
    await notifier.note([episode('sa', 1, 9), episode('sa', 2, 2), episode('sb', 1, 1)])
    clock.advance(10 * MIN)
    expect(payloads()).toHaveLength(2)
    const alpha = payloads().find((p) => p['title'] === 'Alpha')
    expect(alpha).toMatchObject({ count: 2, range: 'S01E09–S02E02' })
    expect(alpha).not.toHaveProperty('season')
    expect(alpha).not.toHaveProperty('episodeTitle')
  })

  it('names every item it is about beside the payload (planning#1589)', async () => {
    await notifier.note([movie('m1', 'Gamma'), episode('sa', 1, 1), episode('sa', 1, 2)])
    clock.advance(10 * MIN)
    expect(emitted.map((e) => e.data.subject.ids)).toEqual([['m1'], ['sa', 'sa:e:1x1', 'sa:e:1x2']])
  })

  it('a batch over the bound of one event takes several, and none names too many', async () => {
    await notifier.note(Array.from({ length: 600 }, (_, n) => episode('sa', 1, n + 1)))
    clock.advance(10 * MIN)
    expect(emitted.map((e) => e.data.subject.ids.length)).toEqual([500, 102])
    expect(payloads().map((p) => p['count'])).toEqual([499, 101])
  })

  it('a movie is announced at once', async () => {
    await notifier.note([movie('m1', 'Gamma')])
    expect(payloads()).toEqual([
      { title: 'Gamma', kind: 'movie', itemId: 'm1', count: 1, year: 2020 },
    ])
    expect(clock.pending()).toBe(0)
  })

  it('says nothing, and logs why, for a file that is not followed', async () => {
    await notifier.note([episode('sz', 1, 1), movie('m9', 'Nope')])
    clock.advance(60 * MIN)
    expect(emitted).toHaveLength(0)
    expect(logger.lines.filter((l) => l.message.includes('not followed'))).toHaveLength(2)
  })

  it('honours the window setting at the moment a batch is armed', async () => {
    windowMin = 1
    await notifier.note([episode('sa', 1, 1)])
    clock.advance(1 * MIN)
    expect(emitted).toHaveLength(1)
    windowMin = 30
    await notifier.note([episode('sb', 1, 1)])
    clock.advance(29 * MIN)
    expect(emitted).toHaveLength(1)
    clock.advance(1 * MIN)
    expect(emitted).toHaveLength(2)
  })

  it('a stop with a batch open logs the title and count it drops, and emits nothing', async () => {
    await notifier.note([episode('sa', 1, 1), episode('sa', 1, 2)])
    notifier.dispose()
    clock.advance(60 * MIN)
    expect(emitted).toHaveLength(0)
    const line = logger.lines.find((l) => l.message.includes('stopped with a batch'))
    expect(line).toBeDefined()
  })

  it('the declared kind is `ready` in the addons group, snoozed by title', () => {
    expect(MEDIA_LIBRARY_EVENTS.ready.kind).toBe('ready')
    expect(MEDIA_LIBRARY_EVENTS.ready.declaration.snoozeKey).toBe('title')
    expect(MEDIA_LIBRARY_EVENTS.ready.declaration.group).toBe('addons')
  })
})

describe('rangeOf', () => {
  it('one episode, one season, across seasons', () => {
    expect(rangeOf([{ season: 1, episode: 5 }])).toBe('S01E05')
    expect(
      rangeOf([
        { season: 1, episode: 18 },
        { season: 1, episode: 13 },
      ]),
    ).toBe('S01E13–E18')
    expect(
      rangeOf([
        { season: 2, episode: 2 },
        { season: 1, episode: 9 },
      ]),
    ).toBe('S01E09–S02E02')
  })
})

describe('the window setting', () => {
  it('defaults to 10 and refuses under 1 or over 120', () => {
    expect(MediaLibrarySettingsSchema.parse({}).readyGroupWindowMin).toBe(10)
    expect(MediaLibrarySettingsSchema.safeParse({ readyGroupWindowMin: 0 }).success).toBe(false)
    expect(MediaLibrarySettingsSchema.safeParse({ readyGroupWindowMin: 121 }).success).toBe(false)
    expect(MediaLibrarySettingsSchema.parse({ readyGroupWindowMin: 45 }).readyGroupWindowMin).toBe(
      45,
    )
  })
})

describe('FollowService.followedSubject over the real store', () => {
  let real: RealDb
  let service: FollowService

  const row = (fields: Record<string, unknown>): Record<string, unknown> => ({
    parentId: null,
    sortTitle: 'x',
    titleFold: 'x',
    year: 2020,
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
    topLevel: true,
    addedAt: 1,
    seenAt: 1,
    ...fields,
  })

  beforeEach(async () => {
    real = await openRealDb()
    for (const declaration of COLLECTIONS) await real.db.declare(declaration)
    service = new FollowService({
      db: real.db,
      logger: recordingLogger(),
      now: () => 1,
      tmdb: async () => null,
      seriesRoots: async () => [],
      movieRoots: async () => [],
      tmdbClient: async () => null,
      libraryRoots: async () => [],
      rescan: () => true,
    })
    await real.db.upsertMany(
      ITEMS,
      ['id'],
      [
        row({ id: 'S1', kind: 'series', title: 'Followed', tmdbId: 100 }),
        row({ id: 'S2', kind: 'series', title: 'Other', tmdbId: 200 }),
        row({ id: 'M1', kind: 'movie', title: 'Film', tmdbId: 300 }),
      ],
    )
    await real.db.upsertMany(
      FOLLOWED,
      ['id'],
      [
        {
          id: 'tmdb:100',
          tmdbId: 100,
          title: 'Followed',
          year: 2020,
          fromSeason: 1,
          createdAt: 1,
          kind: 'series',
        },
        {
          id: 'tmdb-movie:300',
          tmdbId: 300,
          title: 'Film',
          year: 2020,
          fromSeason: 1,
          createdAt: 1,
          kind: 'movie',
        },
      ],
    )
  })
  afterEach(() => {
    service.dispose()
    real.close()
  })

  const file = (fields: Partial<AppearedFile>): AppearedFile => ({
    ...movie('x', 'x'),
    ...fields,
  })

  it('an episode of a followed series resolves to the library series; one of another series does not', async () => {
    expect(
      await service.followedSubject(
        file({ id: 'e', kind: 'episode', parentId: 'S1', tmdbId: null }),
      ),
    ).toMatchObject({
      followed: true,
      kind: 'series',
      itemId: 'S1',
      title: 'Followed',
    })
    expect(
      await service.followedSubject(
        file({ id: 'e', kind: 'episode', parentId: 'S2', tmdbId: null }),
      ),
    ).toEqual({
      followed: false,
      reason: 'series-not-followed',
    })
  })

  it('a movie is followed by TMDB id', async () => {
    expect(
      await service.followedSubject(file({ id: 'M1', tmdbId: 300, title: 'Film' })),
    ).toMatchObject({
      followed: true,
      kind: 'movie',
      itemId: 'M1',
    })
    expect(await service.followedSubject(file({ id: 'M9', tmdbId: 301 }))).toEqual({
      followed: false,
      reason: 'movie-not-followed',
    })
  })
})
