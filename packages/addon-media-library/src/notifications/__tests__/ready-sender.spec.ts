import {
  type NotificationRaiseInput,
  NotificationRaiseInputSchema,
  type NotificationRaiseResult,
  type NotificationTargetsRead,
  type RuleDelivery,
} from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { type RecordingLogger, recordingLogger } from '../../__tests__/helpers.js'
import type { ItemRow } from '../../rows.js'
import { createReadyAnswers } from '../answers.js'
import { ReadyArrivals } from '../arrivals.js'
import { readReadyTitle } from '../library-title.js'
import { ReadyOccurrences } from '../occurrences.js'
import type { MediaPerson } from '../people.js'
import { POSTER_JUDGE_MS, POSTER_KEEP_MS, READY_GIVE_UP_MS, ReadySender } from '../ready-sender.js'
import { ReadyConfigSchema, readyRecordKinds, type StoredPoster } from '../record-kinds.js'
import { personalRuleId, ReadyRuleStore, type RuleEdit } from '../rule-store.js'
import {
  appeared,
  episodeRow,
  itemRow,
  MOVIE_ID,
  MOVIE_KEY,
  MOVIE_SUBJECT,
  person,
  recordsWorld,
  SERIES_ID,
  SERIES_KEY,
  SERIES_SUBJECT,
  targetsRead,
} from './support.js'

const MIN = 60_000
type Raised = NotificationRaiseInput & { readonly subject?: { readonly ids: readonly string[] } }

let now: number
let logger: RecordingLogger
let raised: Raised[]
let people: readonly MediaPerson[] | Error
let targets: NotificationTargetsRead
let answer: (input: NotificationRaiseInput) => NotificationRaiseResult | Error
let rows: ItemRow[]
let released: string[]
let filed: (readonly string[] | null)[]
/** The earlier pictures each filing keeps. */
let kept: (readonly StoredPoster[])[]
let poster: boolean
let commits: boolean
let library: 'up' | 'down'
/** Who may not see the title. */
let barred: readonly string[] | Error
/** Whose own rule cannot be read. */
let unread: readonly string[]
let accessVersion: string
let occurrences: ReadyOccurrences
let askedAbout: (readonly string[])[]
/** The follow names the library series itself, not only its TMDB id. */
let followedById: boolean
let world: Awaited<ReturnType<typeof recordsWorld>>
let rules: ReadyRuleStore
let sender: ReadySender

const queued: NotificationRaiseResult = { recipient: 0, status: 'queued', deliveryId: 'd' }
const film = itemRow({ id: MOVIE_ID, kind: 'movie', title: 'Il faro', year: 2026, tmdbId: 20 })
const series = itemRow({ id: SERIES_ID, kind: 'series', title: 'Costa Nord', filePath: null })

/** A sender over the SAME stored rows: what a restart of the hub starts from. */
function start(
  over = new ReadyOccurrences(
    world.records.kind(readyRecordKinds['ready-occurrences']),
    () => now,
    () => {},
    world.records.kind(readyRecordKinds['ready-announced']),
  ),
): ReadySender {
  occurrences = over
  return new ReadySender({
    arrivals: new ReadyArrivals(
      world.records.kind(readyRecordKinds['ready-arrivals']),
      () => now,
      logger,
    ),
    occurrences,
    rules,
    posters: {
      file: async (_occurrence, _item, readers, still, note) => {
        filed.push(readers)
        kept.push(still)
        if (!poster) return { why: 'no-poster' }
        const artifactId = `art_${String(filed.length).padStart(22, '0')}`
        const stored = { artifactId, readers: readers === null ? null : [...readers] }
        await note({ ...stored, committed: false })
        if (!commits) return { why: 'failed', detail: 'hub busy' }
        await note({ ...stored, committed: true })
        return { id: artifactId }
      },
      release: async (id) => void released.push(id),
    },
    subjectOf: async (file) => {
      if (library === 'down') throw new Error('library busy')
      if (file.kind === 'movie') {
        return file.tmdbId === MOVIE_SUBJECT.tmdbId
          ? { ...MOVIE_SUBJECT, itemId: file.id }
          : { followed: false, reason: 'movie-not-followed' }
      }
      const matched = rows.some((row) => row.id === SERIES_ID && row.tmdbId !== null)
      return followedById || matched
        ? SERIES_SUBJECT
        : { followed: false, reason: 'series-not-followed' }
    },
    itemOf: async (id) => rows.find((row) => row.id === id),
    readTitle: (occurrence) =>
      readReadyTitle(
        {
          queryItems: async () => rows,
          queryFiles: async () => [],
        },
        occurrence,
      ),
    accessVersion: () => accessVersion,
    audienceOf: async (ids, userIds) => {
      if (barred instanceof Error) throw barred
      const hidden = barred
      askedAbout.push(ids)
      return {
        seen: userIds.filter((id) => !hidden.includes(id) && !unread.includes(id)),
        unread: userIds.filter((id) => unread.includes(id)),
      }
    },
    people: async () => {
      if (people instanceof Error) throw people
      return people
    },
    targets: async () => targets,
    raise: async (input) => {
      const result = answer(input)
      if (result instanceof Error) throw result
      raised.push(input)
      return { results: [result] }
    },
    language: () => 'en',
    windowMin: () => 10,
    logger,
    now: () => now,
  })
}

async function saveRule(
  id: string,
  config: Record<string, unknown>,
  enabled = true,
  delivery?: RuleDelivery,
): Promise<void> {
  const edit: RuleEdit = {
    name: 'r',
    enabled,
    config: ReadyConfigSchema.parse(config),
    ...(delivery !== undefined ? { delivery } : {}),
  }
  if (id.startsWith('house:')) await rules.create(id, edit)
  else await rules.change(personalRuleId(id), undefined, () => edit)
}

const sentTo = (): string[] =>
  raised.map((r) => {
    const [to] = r.recipients
    return to?.kind === 'target' ? to.targetId : '?'
  })

beforeEach(async () => {
  now = 1_000_000
  logger = recordingLogger()
  raised = []
  people = [person('anna'), person('boss', { isAdmin: true })]
  targets = targetsRead({ 'anna-phone': 'anna', 'boss-phone': 'boss', group: null })
  answer = () => queued
  rows = [film, series, episodeRow(2, 4, 'A'), episodeRow(2, 5, 'B')]
  released = []
  filed = []
  kept = []
  poster = true
  commits = true
  unread = []
  accessVersion = '0'
  library = 'up'
  barred = []
  askedAbout = []
  followedById = true
  world = await recordsWorld()
  rules = new ReadyRuleStore(world.records.kind(readyRecordKinds['ready-rules']), () => now)
  sender = start()
})

describe('one notification per title', () => {
  it('a film goes out at once, with its poster, its subject and no choice', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(film)])
    await sender.tick()
    expect(raised).toHaveLength(1)
    expect(raised[0]).toMatchObject({
      title: 'Il faro',
      subject: { ids: [MOVIE_ID] },
      open: { app: 'media', target: `item:${MOVIE_ID}` },
      media: [{ mediaType: 'image' }],
      category: 'media',
    })
    expect(raised[0]?.choices).toBeUndefined()
    expect(filed).toEqual([['anna']])
    expect(NotificationRaiseInputSchema.safeParse(raised[0]).success).toBe(true)
  })

  it('is kept in front as long as the rule that asks for the most (planning#1636)', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] }, true, { keepInFrontMin: 1 })
    await saveRule('boss', { targetIds: ['boss-phone', 'anna-phone'] }, true, { keepInFrontMin: 5 })
    await saveRule('house:h', { targetIds: ['group'] })
    await sender.note([appeared(film)])
    await sender.tick()
    const minutes = raised.map((each, index) => [sentTo()[index], each.keepInFront?.minutes])
    expect(new Map(minutes.map(([to, kept]) => [to, kept]))).toEqual(
      new Map([
        ['anna-phone', 5],
        ['boss-phone', 5],
        ['group', undefined],
      ]),
    )
  })

  it('episodes that arrive together are one, sent after the quiet window', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(episodeRow(2, 4, 'A'))])
    now += 9 * MIN
    await sender.note([appeared(episodeRow(2, 5, 'B'))])
    now += 9 * MIN
    await sender.tick()
    expect(raised).toHaveLength(0)
    now += MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
    expect(raised[0]).toMatchObject({
      subject: { ids: [SERIES_ID, 'folder:e:2x4', 'folder:e:2x5'] },
      choices: [{ id: 'stop-series' }],
    })
    expect(NotificationRaiseInputSchema.safeParse(raised[0]).success).toBe(true)
  })

  it('a person named by their own rule and by one for everyone gets one', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    await sender.note([appeared(film)])
    await sender.tick()
    expect(sentTo().toSorted()).toEqual(['anna-phone', 'boss-phone'])
  })
})

describe('never twice, never lost', () => {
  it('an open window survives a restart', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(episodeRow(2, 4, 'A'))])
    sender = start()
    now += 10 * MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it('a restart and the same files again send nothing more', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(film), appeared(episodeRow(2, 4, 'A'))])
    now += 10 * MIN
    await sender.tick()
    expect(raised).toHaveLength(2)
    sender = start()
    await sender.note([appeared(film), appeared(episodeRow(2, 4, 'A'))])
    now += 20 * MIN
    await sender.tick()
    expect(raised).toHaveLength(2)
  })

  it('a refused rate is tried again under the same key, only where it is owed', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    const limited: NotificationRaiseResult = {
      recipient: 0,
      status: 'refused',
      reason: 'rate-limited',
      retryAfterMs: 5 * MIN,
    }
    answer = (input) =>
      JSON.stringify(input.recipients).includes('boss') && now < 1_000_000 + 5 * MIN
        ? limited
        : queued
    await sender.note([appeared(film)])
    await sender.tick()
    sender = start()
    await sender.tick()
    now += 5 * MIN
    await sender.tick()
    expect(sentTo()).toEqual(['anna-phone', 'boss-phone', 'boss-phone'])
    expect(new Set(raised.map((r) => r.occurrenceKey)).size).toBe(1)
    expect(filed).toHaveLength(1)
  })

  it('a stop between the raise and its note, and an episode that vanishes, keep the key', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(episodeRow(2, 4, 'A')), appeared(episodeRow(2, 5, 'B'))])
    now += 10 * MIN
    const write = vi.spyOn(occurrences, 'write')
    // It left, and the hub stopped before that was stored.
    answer = () => {
      write.mockRejectedValueOnce(new Error('stopped'))
      return queued
    }
    await sender.tick()
    write.mockRestore()
    answer = () => queued
    rows = rows.filter((row) => row.id !== 'folder:e:2x5')
    sender = start()
    now += 2 * MIN
    await sender.tick()
    expect(raised).toHaveLength(2)
    expect(new Set(raised.map((r) => r.occurrenceKey)).size).toBe(1)
  })

  it('people that cannot be read leave it owed; a day later it is given up, by name', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    people = new Error('down')
    await sender.note([appeared(film)])
    await sender.tick()
    now += 5 * MIN
    await sender.tick()
    expect(raised).toHaveLength(0)
    expect(logger.lines.filter((l) => l.message.includes('stays owed'))).toHaveLength(1)
    now += READY_GIVE_UP_MS
    await sender.tick()
    expect(logger.lines.some((l) => l.message.includes('given up'))).toBe(true)
    people = [person('anna')]
    now += MIN * 60
    await sender.tick()
    expect(raised).toHaveLength(0)
  })

  it('a send door that throws leaves it owed', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    answer = () => new Error('hub busy')
    await sender.note([appeared(film)])
    await sender.tick()
    answer = () => queued
    now += 2 * MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })
})

describe('who gets it', () => {
  it.each([
    ['no recipient chosen', { targetIds: [] }, true],
    ['a rule that is off', { targetIds: ['anna-phone'] }, false],
    [
      'another title chosen',
      { scope: 'chosen', titles: [SERIES_KEY], targetIds: ['anna-phone'] },
      true,
    ],
    ["another person's target", { targetIds: ['boss-phone'] }, true],
  ])('%s: nothing is sent', async (_name, config, enabled) => {
    await saveRule('anna', config, enabled)
    await sender.note([appeared(film)])
    await sender.tick()
    expect(raised).toHaveLength(0)
  })

  it('a chosen title is sent', async () => {
    await saveRule('anna', { scope: 'chosen', titles: [MOVIE_KEY], targetIds: ['anna-phone'] })
    await sender.note([appeared(film)])
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it.each([
    'disabled',
    'not-allowed',
  ] as const)('an owner who is %s gets nothing', async (access) => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    people = [person('anna', { access })]
    await sender.note([appeared(film)])
    await sender.tick()
    expect(raised).toHaveLength(0)
  })

  it('a target that belongs to nobody gets a poster of its own', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'group'] })
    await sender.note([appeared(film)])
    await sender.tick()
    expect(filed).toEqual([['anna'], null])
  })
})

describe('stop telling me about this series', () => {
  type Answer = Parameters<ReturnType<typeof createReadyAnswers>['deliver']>[0]
  /** The hub writes who calls beside the input. */
  const deliver = async (
    over: Partial<Answer>,
    callerAddonId = 'pipeline-analytics',
  ): Promise<unknown> => {
    const input = {
      callerAddonId,
      answerId: 'a',
      kind: 'choice' as const,
      occurrenceKey: raised[0]?.occurrenceKey ?? '',
      userId: 'anna',
      choiceId: 'stop-series',
      answeredAt: 1,
      attempt: 1,
      ...over,
    }
    return createReadyAnswers({ store: rules, occurrences, logger }).deliver(input)
  }
  const tap = (userId: string): Promise<unknown> => deliver({ userId })
  const next = async (): Promise<void> => {
    raised = []
    rows = [...rows, episodeRow(2, 6, 'C')]
    await sender.note([appeared(episodeRow(2, 6, 'C'))])
    now += 10 * MIN
    await sender.tick()
  }

  beforeEach(async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    await sender.note([appeared(episodeRow(2, 4, 'A'))])
    now += 10 * MIN
    await sender.tick()
  })

  it('a rule for everyone goes on for the others, and is not changed', async () => {
    const before = await rules.get('house:1')
    expect(await tap('anna')).toEqual({ status: 'accepted' })
    expect((await rules.get('house:1'))?.config).toEqual(before?.config)
    await next()
    expect(sentTo()).toEqual(['boss-phone'])
  })

  it('twice is once, and works for a person who has no rule', async () => {
    await tap('anna')
    const first = await rules.get(personalRuleId('anna'))
    expect(first).toMatchObject({ enabled: false, config: { exceptTitles: [SERIES_KEY] } })
    expect(await tap('anna')).toEqual({ status: 'accepted' })
    expect(await rules.get(personalRuleId('anna'))).toEqual(first)
    const written = JSON.stringify(logger.lines)
    expect(written).toContain('a person stopped a series')
    expect(written).not.toContain(SERIES_KEY)
  })

  it('answers other than ours are ignored, and another caller is refused', async () => {
    const forFilm = { occurrenceKey: 'ready:v1:00000000-0000-4000-8000-000000000000' }
    expect(await deliver(forFilm)).toEqual({ status: 'ignored', reason: 'unknown-title' })
    expect(await deliver({ choiceId: 'other' })).toMatchObject({ reason: 'unknown-choice' })
    await expect(deliver({}, 'someone')).rejects.toThrow()
    expect(await rules.get(personalRuleId('anna'))).toMatchObject({ rev: 0 })
  })
})

describe('who may read the poster', () => {
  const pictures = (): Record<string, boolean> =>
    Object.fromEntries(sentTo().map((id, i) => [id, raised[i]?.media !== undefined]))

  it('only the people who may see what the notification is about', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    barred = ['anna']
    await sender.note([appeared(episodeRow(2, 4, 'A'))])
    now += 10 * MIN
    await sender.tick()
    expect(filed).toEqual([['boss']])
    expect(pictures()).toEqual({ 'anna-phone': false, 'boss-phone': true })
    expect(askedAbout).toEqual([[SERIES_ID, 'folder:e:2x4']])
  })

  it('a target that belongs to nobody gets it only when everybody may see it', async () => {
    await saveRule('house:1', { targetIds: ['boss-phone', 'group'] })
    barred = ['anna']
    await sender.note([appeared(film)])
    await sender.tick()
    expect(filed).toEqual([['boss']])
    expect(pictures()).toEqual({ 'boss-phone': true, group: false })
  })

  it.each([
    'not-allowed',
    'unknown',
  ] as const)('none for everybody while somebody is %s to use Media', async (access) => {
    await saveRule('house:1', { targetIds: ['boss-phone', 'group'] })
    people = [person('boss', { isAdmin: true }), person('anna', { access })]
    await sender.note([appeared(film)])
    await sender.tick()
    expect(filed).toEqual([['boss']])
    expect(pictures()).toEqual({ 'boss-phone': true, group: false })
  })

  it('nobody, when that cannot be read; the message goes without it', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'group'] })
    barred = new Error('store busy')
    await sender.note([appeared(film)])
    await sender.tick()
    expect(filed).toEqual([])
    expect(pictures()).toEqual({ 'anna-phone': false, group: false })
  })

  it('a person barred before a later try is taken off it', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    answer = () => new Error('hub busy')
    await sender.note([appeared(film)])
    await sender.tick()
    expect(filed).toEqual([['anna', 'boss']])
    answer = () => queued
    barred = ['anna']
    now += 2 * MIN
    await sender.tick()
    expect(released).toHaveLength(1)
    expect(filed).toEqual([['anna', 'boss'], ['boss']])
    expect(kept).toEqual([[], []])
    expect(pictures()).toEqual({ 'anna-phone': false, 'boss-phone': true })
  })

  it('and is taken off it also when nobody is left to file another for', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    answer = () => new Error('hub busy')
    await sender.note([appeared(film)])
    await sender.tick()
    answer = () => queued
    barred = ['anna']
    now += 2 * MIN
    await sender.tick()
    expect(released).toHaveLength(1)
    expect(filed).toHaveLength(1)
  })
})

describe('a poster that was sent is judged for as long as it is there', () => {
  const stored = async (): Promise<number> =>
    (await occurrences.withPosters(0)).reduce((sum, row) => sum + row.posters.length, 0)
  const send = async (targetIds: readonly string[]): Promise<void> => {
    await saveRule('house:1', { targetIds })
    await sender.note([appeared(film)])
    await sender.tick()
    expect(await stored()).toBe(targetIds.length)
    expect(released).toEqual([])
  }
  const later = async (ms: number): Promise<void> => {
    now += ms
    await sender.tick()
  }

  it('a reader who is barred after the send loses it at the next pass', async () => {
    await send(['anna-phone'])
    barred = ['anna']
    accessVersion = '1'
    await later(15_000)
    expect(released).toHaveLength(1)
    expect(await stored()).toBe(0)
    expect(raised).toHaveLength(1)
  })

  it('and the one any signed-in person may read goes when anybody is barred', async () => {
    await send(['group'])
    barred = ['anna']
    accessVersion = '1'
    await later(15_000)
    expect(await stored()).toBe(0)
  })

  it('without being told of a change it is judged every ten minutes, and not at every pass', async () => {
    await send(['anna-phone'])
    askedAbout = []
    barred = ['anna']
    await later(MIN)
    expect(askedAbout).toEqual([])
    await later(POSTER_JUDGE_MS)
    expect(await stored()).toBe(0)
  })

  it('after a restart it is judged at once', async () => {
    await send(['anna-phone'])
    barred = ['anna']
    sender = start()
    await sender.tick()
    expect(await stored()).toBe(0)
  })

  it('also when its rule is gone and it stays owed to nobody', async () => {
    answer = (input) =>
      JSON.stringify(input.recipients).includes('boss') ? new Error('hub busy') : queued
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    await sender.note([appeared(film)])
    await sender.tick()
    await rules.remove('house:1')
    await later(2 * MIN)
    expect(await stored()).toBe(1)
    barred = ['anna']
    accessVersion = '1'
    await later(15_000)
    expect(await stored()).toBe(0)
  })

  it.each([
    ['the library', () => void (barred = new Error('store busy'))],
    ['one person', () => void (unread = ['anna'])],
    ['the people', () => void (people = new Error('down'))],
  ])('a read that fails takes nothing back and is asked again soon: %s', async (_name, fail) => {
    await send(['anna-phone', 'group'])
    fail()
    accessVersion = '1'
    await later(15_000)
    expect(await stored()).toBe(2)
    expect(filed).toHaveLength(2)
    barred = ['anna']
    unread = []
    people = [person('anna'), person('boss', { isAdmin: true })]
    await later(2 * MIN)
    expect(await stored()).toBe(0)
  })

  const boss = person('boss', { isAdmin: true })
  it.each([
    ['lost the permission', [boss, person('anna', { access: 'not-allowed' })]],
    ['was disabled', [boss, person('anna', { access: 'disabled' })]],
    ['was removed', [boss]],
  ])('a reader who %s loses it, though no title is hidden', async (_name, left) => {
    await send(['anna-phone'])
    people = left
    await later(POSTER_JUDGE_MS)
    expect(released).toHaveLength(1)
    expect(await stored()).toBe(0)
  })

  it.each([
    ['who may not use Media takes back', 'not-allowed', 0],
    ['who is disabled, and cannot sign in, leaves', 'disabled', 1],
  ] as const)('a person %s the one any signed-in person may read', async (_name, access, left) => {
    await send(['group'])
    people = [boss, person('anna', { access })]
    await later(POSTER_JUDGE_MS)
    expect(await stored()).toBe(left)
  })

  it.each([
    ['whether they may use Media', [boss, person('anna', { access: 'unknown' })]],
    ['anybody', []],
  ])('it stays while nobody can say %s, and is asked about again soon', async (_name, unsure) => {
    await send(['anna-phone', 'group'])
    people = unsure
    await later(POSTER_JUDGE_MS)
    expect(await stored()).toBe(2)
    people = [boss, person('anna', { access: 'not-allowed' })]
    await later(2 * MIN)
    expect(await stored()).toBe(0)
  })

  it('a title the library lost has no poster left', async () => {
    await send(['anna-phone'])
    rows = []
    await later(POSTER_JUDGE_MS)
    expect(await stored()).toBe(0)
  })
})

describe('the poster', () => {
  it('that was not committed is not used at the next try', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    commits = false
    answer = () => new Error('hub busy')
    await sender.note([appeared(film)])
    await sender.tick()
    commits = true
    answer = () => queued
    now += 2 * MIN
    await sender.tick()
    expect(filed).toHaveLength(2)
    expect(raised[0]?.media).toMatchObject([{ artifactId: `art_${'2'.padStart(22, '0')}` }])
  })

  it('that is missing for the same reason is said once', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    answer = () => new Error('hub busy')
    const said = (): number =>
      logger.lines.filter(
        ({ level, message }) => level === 'warn' && message.includes('its poster'),
      ).length
    poster = false
    await sender.note([appeared(film)])
    for (let i = 0; i < 4; i += 1) {
      await sender.tick()
      now += 2 * MIN
    }
    expect(filed).toHaveLength(4)
    expect(said()).toBe(1)
    barred = new Error('store busy')
    for (let i = 0; i < 4; i += 1) {
      await sender.tick()
      now += 2 * MIN
    }
    expect(said()).toBe(2)
  })

  it('is released a week later, and only then', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(film)])
    await sender.tick()
    now += POSTER_KEEP_MS - MIN
    await sender.tick()
    expect(released).toHaveLength(0)
    now += 2 * 60 * MIN
    await sender.tick()
    now += 2 * 60 * MIN
    await sender.tick()
    expect(released).toHaveLength(1)
  })

  it('that cannot be had, or that the door refuses, never costs the message', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    answer = (input) =>
      input.media === undefined
        ? queued
        : { recipient: 0, status: 'refused', reason: 'media-not-readable' }
    await sender.note([appeared(film)])
    await sender.tick()
    expect(raised.at(-1)?.media).toBeUndefined()
    expect(raised).toHaveLength(2)
  })
})

describe('a new file is written down before anything is asked about it', () => {
  it('one failed read only delays it', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    library = 'down'
    await sender.note([appeared(film)])
    await sender.tick()
    expect(raised).toHaveLength(0)
    library = 'up'
    sender = start()
    now += 2 * MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it('a file the scan still works on waits for it; after a restart it does not', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.expect([appeared(film)])
    await sender.tick()
    expect(raised).toHaveLength(0)
    sender = start()
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it('a store that refuses the file for a moment only delays it', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    const kind = world.records.kind(readyRecordKinds['ready-arrivals'])
    vi.spyOn(kind, 'put').mockRejectedValueOnce(new Error('store busy'))
    const arrivals = new ReadyArrivals(kind, () => now, logger)
    await arrivals.add([appeared(film)])
    expect(await arrivals.due()).toMatchObject([{ id: MOVIE_ID }])
  })

  it('the quiet window counts from when the file appeared, not from the late read', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    library = 'down'
    await sender.note([appeared(episodeRow(2, 4, 'A')), appeared(episodeRow(2, 5, 'B'))])
    await sender.tick()
    library = 'up'
    now += 10 * MIN
    await sender.tick()
    expect(raised.map((r) => r.subject?.ids.length)).toEqual([3])
  })

  it('a day without an answer is the bound, and says so', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    library = 'down'
    await sender.note([appeared(film)])
    await sender.tick()
    now += READY_GIVE_UP_MS
    await sender.tick()
    expect(logger.lines.some((l) => l.message.includes('given up'))).toBe(true)
    library = 'up'
    now += 60 * MIN
    await sender.tick()
    expect(raised).toHaveLength(0)
  })

  it('an episode without a number is left out, and does not cost the others', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    const unnumbered = { ...episodeRow(2, 9, 'X'), episodeNumber: null }
    rows = [...rows, unnumbered]
    await sender.note([appeared(unnumbered), appeared(episodeRow(2, 4, 'A'))])
    now += 10 * MIN
    await sender.tick()
    expect(raised.map((r) => r.subject?.ids)).toEqual([[SERIES_ID, 'folder:e:2x4']])
    expect(logger.lines.some((l) => l.message.includes('no season or episode number'))).toBe(true)
  })
})

describe('a title TMDB has not matched yet', () => {
  it.each([
    ['a film', film, film],
    ['an episode', episodeRow(2, 4, 'A'), series],
  ])('%s is asked about until the match is there', async (_name, file, title) => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    followedById = false
    const unmatched = { ...file, tmdbId: null }
    rows = [series, unmatched]
    await sender.note([appeared(unmatched)])
    await sender.tick()
    now += 60 * MIN
    await sender.tick()
    expect(raised).toHaveLength(0)
    const tmdbId = title.kind === 'movie' ? 20 : 10
    rows = [series, file].map((row) => (row.id === title.id ? { ...row, tmdbId } : row))
    now += 60 * MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it('is let go after a day, and at once when its item is gone or matched to another film', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    const waiting = async (): Promise<number> =>
      world.records.kind(readyRecordKinds['ready-arrivals']).count({})
    const unmatched = { ...film, tmdbId: null }
    rows = [unmatched]
    await sender.note([appeared(unmatched)])
    await sender.tick()
    expect(await waiting()).toBe(1)
    now += READY_GIVE_UP_MS
    await sender.tick()
    expect(await waiting()).toBe(0)
    for (const library of [[], [{ ...film, tmdbId: 99 }]]) {
      await sender.note([appeared(unmatched)])
      rows = library
      await sender.tick()
      expect(await waiting()).toBe(0)
    }
    expect(raised).toHaveLength(0)
  })
})

describe('the same film or episode under another file', () => {
  const otherFilm = { ...film, id: 'arr:m:7', sourceId: 'arr' }
  const otherEpisode = { ...episodeRow(2, 4, 'A'), id: 'folder:e:better', filePath: '/b.mkv' }

  it.each([
    ['a better file later', true],
    ['two sources in one scan', false],
  ])('%s: one film, one notification', async (_name, later) => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(film)])
    if (later) await sender.tick()
    rows = [...rows, otherFilm]
    await sender.note([appeared(otherFilm)])
    now += MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it.each([
    ['a better file later', true],
    ['two files in one window', false],
  ])('%s: an episode is told and named once', async (_name, later) => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(episodeRow(2, 4, 'A'))])
    now += 10 * MIN
    if (later) await sender.tick()
    else now -= 9 * MIN
    rows = [...rows, otherEpisode]
    await sender.note([appeared(otherEpisode)])
    now += 20 * MIN
    await sender.tick()
    expect(raised.map((r) => r.subject?.ids.length)).toEqual([2])
  })

  it.each([
    ['a film', film, otherFilm],
    ['an episode', episodeRow(2, 4, 'A'), otherEpisode],
  ])('%s that was told is not told again after its row is gone', async (_name, first, better) => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(first)])
    now += 10 * MIN
    await sender.tick()
    const kind = world.records.kind(readyRecordKinds['ready-occurrences'])
    const old = await kind.query({ limit: 10 })
    await kind.deleteMany(old.records.map(({ id }) => id))
    now += 700 * 24 * 60 * MIN
    rows = [...rows, better]
    await sender.note([appeared(better)])
    now += 10 * MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it.each([
    ['a film', otherFilm],
    ['an episode', otherEpisode],
  ])('%s the library held before is not news, though nothing was told', async (_name, better) => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    rows = [...rows, better]
    await sender.note([appeared(better, true)])
    now += 10 * MIN
    await sender.tick()
    expect(raised).toHaveLength(0)
    expect(logger.lines.some((l) => l.message.includes('already held'))).toBe(true)
  })

  it.each([
    'open',
    'owed',
  ])('a file that replaces one still to be told takes its place: %s', async (state) => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(episodeRow(2, 4, 'A'))])
    await sender.tick()
    if (state === 'owed') {
      answer = () => new Error('hub busy')
      now += 10 * MIN
      await sender.tick()
      answer = () => queued
    }
    rows = [film, series, otherEpisode]
    await sender.note([appeared(otherEpisode, true)])
    now += 10 * MIN
    await sender.tick()
    expect(raised.map((r) => r.subject?.ids)).toEqual([[SERIES_ID, otherEpisode.id]])
  })

  it('the film whose first file went away is told with the file that is there', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(film), appeared(otherFilm)])
    rows = [otherFilm, series]
    await sender.tick()
    expect(raised.map((r) => r.subject?.ids)).toEqual([[otherFilm.id]])
  })
})

describe('a file that was away when its turn came, and returns', () => {
  it('is told then: a film', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    rows = [series]
    await sender.note([appeared(film)])
    await sender.tick()
    expect(raised).toHaveLength(0)
    rows = [film, series]
    await sender.note([appeared(film)])
    now += MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })

  it('is told then: one episode of several, without the others', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(episodeRow(2, 4, 'A')), appeared(episodeRow(2, 5, 'B'))])
    const all = rows
    rows = rows.filter((row) => row.id !== 'folder:e:2x5')
    now += 10 * MIN
    await sender.tick()
    rows = all
    await sender.note([appeared(episodeRow(2, 4, 'A')), appeared(episodeRow(2, 5, 'B'))])
    now += 10 * MIN
    await sender.tick()
    expect(raised.map((r) => r.subject?.ids)).toEqual([
      [SERIES_ID, 'folder:e:2x4'],
      [SERIES_ID, 'folder:e:2x5'],
    ])
  })
})

describe('a file that goes away after some were told', () => {
  const FIRST_RETRY = 1_000_000 + 11 * MIN
  /** The one of the administrator cannot be sent until the first retry. */
  const bossWaits = (): void => {
    answer = (input) =>
      JSON.stringify(input.recipients).includes('boss') && now < FIRST_RETRY
        ? new Error('hub busy')
        : queued
  }
  const arrive = async (...files: readonly ItemRow[]): Promise<void> => {
    await sender.note(files.map((file) => appeared(file)))
    now += 10 * MIN
    await sender.tick()
  }

  it.each([
    ['a film', film],
    ['the only episode', episodeRow(2, 4, 'A')],
  ])('%s: when it returns only the others are told, under the same key', async (_name, file) => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    bossWaits()
    await arrive(file)
    expect(sentTo()).toEqual(['anna-phone'])
    rows = [series]
    now += 2 * MIN
    await sender.tick()
    rows = [series, file]
    await arrive(file)
    now += 20 * MIN
    await sender.tick()
    expect(sentTo()).toEqual(['anna-phone', 'boss-phone'])
    expect(new Set(raised.map((r) => r.occurrenceKey)).size).toBe(1)
  })

  it('one that returns after a day is not told again', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    bossWaits()
    await arrive(film)
    rows = [series]
    now += 2 * MIN
    await sender.tick()
    now += READY_GIVE_UP_MS
    await sender.tick()
    rows = [film, series]
    await arrive(film)
    expect(sentTo()).toEqual(['anna-phone'])
  })

  it('one episode of several: nobody who was told of it is told again', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    bossWaits()
    const all = rows
    await arrive(episodeRow(2, 4, 'A'), episodeRow(2, 5, 'B'))
    rows = rows.filter((row) => row.id !== 'folder:e:2x5')
    now += 2 * MIN
    await sender.tick()
    rows = all
    await arrive(episodeRow(2, 5, 'B'))
    now += 20 * MIN
    await sender.tick()
    expect(sentTo()).toEqual(['anna-phone', 'boss-phone'])
    expect(raised.map((r) => r.subject?.ids.length)).toEqual([3, 2])
  })
})

describe('the log lines', () => {
  it('name the occurrence by its random id, and nothing of the library', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone', 'lost-phone'] })
    const unnumbered = { ...episodeRow(2, 9, 'X'), episodeNumber: null }
    rows = [...rows, unnumbered]
    poster = false
    answer = (input) =>
      JSON.stringify(input.recipients).includes('boss')
        ? new Error('hub busy')
        : { recipient: 0, status: 'refused', reason: 'target-disabled' }
    const files = [film, episodeRow(2, 4, 'A'), unnumbered]
    await sender.note(files.map((file) => appeared(file)))
    library = 'down'
    await sender.tick()
    library = 'up'
    now += 10 * MIN
    await sender.tick()
    barred = new Error('store busy')
    now += 10 * MIN
    await sender.tick()
    now += READY_GIVE_UP_MS
    await sender.tick()
    await sender.note(files.map((file) => appeared(file)))
    await sender.note([appeared({ ...episodeRow(2, 5, 'B') }, true)])
    await sender.tick()
    followedById = false
    rows = rows.map((row) => ({ ...row, tmdbId: null }))
    await sender.note([appeared(episodeRow(2, 6, 'C'))])
    await sender.tick()
    now += READY_GIVE_UP_MS
    await sender.tick()
    const said = logger.lines.map(({ message }) => message).join('\n')
    for (const part of [
      'asked about again',
      'no season or episode number',
      'not sent there',
      'goes without its poster',
      'refused',
      'stays owed',
      'who may see its poster',
      'too late to send it',
      'closed',
      'already announced',
      'already held it',
      'no TMDB match yet',
      'no TMDB match in a day',
    ]) {
      expect(said).toContain(part)
    }
    expect(JSON.stringify(logger.lines)).not.toMatch(/itemId|folder:|movie:20|series:10/)
    const { records } = await world.records
      .kind(readyRecordKinds['ready-occurrences'])
      .query({ limit: 10 })
    const closed = logger.lines.filter(({ message }) => message.endsWith('closed'))
    expect(closed.map(({ tags }) => tags['occurrenceId']).toSorted()).toEqual(
      records.map(({ id }) => id).toSorted(),
    )
  })

  it('of a poster that was taken back too', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(film)])
    await sender.tick()
    barred = ['anna']
    accessVersion = '1'
    await sender.tick()
    const line = logger.lines.find(({ message }) => message.includes('taken back'))
    expect(raised[0]?.occurrenceKey).toBe(`ready:v1:${String(line?.tags['occurrenceId'])}`)
    expect(JSON.stringify(logger.lines)).not.toMatch(/itemId|folder:/)
  })
})

describe('a person named by a rule that is not theirs', () => {
  it.each([
    ['a rule for everyone', 'house:1'],
    ["an administrator's own rule", 'boss'],
  ])('%s: without Media they get nothing and read no poster', async (_name, rule) => {
    const boss = person('boss', { isAdmin: true })
    for (const anna of [
      [person('anna', { access: 'disabled' })],
      [person('anna', { access: 'not-allowed' })],
      [],
    ]) {
      raised = []
      filed = []
      world = await recordsWorld()
      rules = new ReadyRuleStore(world.records.kind(readyRecordKinds['ready-rules']), () => now)
      await saveRule(rule, { targetIds: ['anna-phone', 'boss-phone'] })
      sender = start()
      people = [boss, ...anna]
      await sender.note([appeared(film)])
      await sender.tick()
      expect(sentTo()).toEqual(['boss-phone'])
      expect(filed).toEqual([['boss']])
    }
  })

  it('an unknown answer is asked again, and holds nobody else back', async () => {
    await saveRule('house:1', { targetIds: ['anna-phone', 'boss-phone'] })
    const boss = person('boss', { isAdmin: true })
    people = [boss, person('anna', { access: 'unknown' })]
    await sender.note([appeared(film)])
    await sender.tick()
    expect(sentTo()).toEqual(['boss-phone'])
    people = [boss, person('anna')]
    now += 2 * MIN
    await sender.tick()
    expect(sentTo()).toEqual(['boss-phone', 'anna-phone'])
  })
})

describe('what could not be seen is not gone', () => {
  it('a target whose addon does not answer stays owed', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    const seen = targets
    targets = targetsRead({}, { unreadable: [{ addonId: 'notifier', error: 'not running' }] })
    await sender.note([appeared(film)])
    await sender.tick()
    targets = seen
    now += 2 * MIN
    await sender.tick()
    expect(raised).toHaveLength(1)
  })
})

describe('the passes', () => {
  it('a second pass does not start while one is sending', async () => {
    await saveRule('anna', { targetIds: ['anna-phone'] })
    await sender.note([appeared(film)])
    await Promise.all([sender.tick(), sender.tick()])
    expect(raised).toHaveLength(1)
  })

  it('a failure after a good pass is logged again', async () => {
    const failures = (): number =>
      logger.lines.filter((l) => l.message.includes('not sent this pass')).length
    const kind = world.records.kind(readyRecordKinds['ready-occurrences'])
    let down = true
    const failing = new ReadyOccurrences(
      {
        ...kind,
        query: async (q, o) => {
          if (down) throw new Error('store busy')
          return kind.query(q, o)
        },
      },
      () => now,
      () => {},
      world.records.kind(readyRecordKinds['ready-announced']),
    )
    sender = start(failing)
    await sender.tick()
    await sender.tick()
    expect(failures()).toBe(1)
    down = false
    await sender.tick()
    down = true
    await sender.tick()
    expect(failures()).toBe(2)
  })
})
