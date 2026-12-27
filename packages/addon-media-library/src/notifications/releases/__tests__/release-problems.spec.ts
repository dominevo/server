/** The problems of the library: told when they are still there, and not again for a week. */
import { NotificationRaiseInputSchema } from '@dominevo/types'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { LibraryProblem } from '../../../library-problems.js'
import { releaseRecordKinds } from '../record-kinds.js'
import {
  MIN,
  QUEUED,
  type ReleaseWorld,
  releaseWorld,
  SUNDAY_EVENING as W0,
} from './release-world.js'

const DAY = 24 * 60 * MIN
const TB = 1e12
const SERIES: LibraryProblem = { kind: 'source', source: 'series' }
const MOVIES: LibraryProblem = { kind: 'source', source: 'movies' }
const SERIES_LINE = 'The source of the series does not answer'
const MOVIES_LINE = 'The source of the movies does not answer'
const UNREADABLE: LibraryProblem = { kind: 'folder', root: '/films', why: 'unreadable' }
const EMPTY = { kind: 'folder', root: '/films', why: 'empty' } as const
let w: ReleaseWorld

beforeEach(async () => {
  w = await releaseWorld()
})
afterEach(() => w.close())

const disk = (root: string, percent: number) => ({
  root,
  freeBytes: (percent / 100) * TB,
  totalBytes: TB,
})
/** The evening of a day, and the second look some minutes later. */
async function evening(day: number): Promise<void> {
  await w.tickAt(W0 + day * DAY + MIN)
  await w.tickAt(W0 + day * DAY + 7 * MIN)
}

it('says every problem in one message, about no title', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [SERIES, EMPTY], disks: [disk('/shows', 4), disk('/films', 40)] })
  await evening(0)
  expect(w.raised).toHaveLength(1)
  const [sent] = w.raised
  expect(NotificationRaiseInputSchema.safeParse(sent).error).toBeUndefined()
  expect(sent?.subject).toBeUndefined()
  expect(sent).toMatchObject({
    title: 'Media library: 3 problems',
    body: [
      'The source of the series does not answer',
      'The folder /films is empty and may not be on the disk it was on: is the disk mounted?',
      'The disk of /shows is nearly full: 4% free, 40 GB',
    ].join('\n'),
    translations: { it: { title: 'Libreria multimediale: 3 problemi' } },
  })
})

it('no problem is no message', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [], disks: [disk('/films', 40)] })
  await evening(0)
  expect(w.raised).toEqual([])
  expect(w.said('the library has no problem')).toBe(1)
})

it('a source that answers at the second look is not a problem, also after a restart', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [SERIES], disks: [] })
  await w.tickAt(W0 + MIN)
  w.made()
  await w.tickAt(W0 + 2 * MIN)
  expect(w.raised).toEqual([])
  w.health = () => ({ problems: [], disks: [] })
  await w.tickAt(W0 + 9 * MIN)
  expect(w.raised).toEqual([])
})

it('the same problem is told again after a week, a new one the same day', async () => {
  await w.save('problems', 'ann')
  w.health = () => ({ problems: [SERIES], disks: [] })
  await evening(0)
  await evening(1)
  expect(w.raised).toHaveLength(1)
  w.health = () => ({ problems: [SERIES], disks: [disk('/films', 9)] })
  await evening(2)
  expect(w.raised.at(-1)?.body).toMatch(/^The disk of/)
  for (const day of [3, 4, 5, 6]) await evening(day)
  expect(w.raised).toHaveLength(2)
  await evening(7)
  expect(w.raised.at(-1)?.body).toBe('The source of the series does not answer')
})

it('the room that must stay free is the one chosen', async () => {
  await w.save('problems', 'ann', { freePercent: '5' })
  await w.save('problems', 'ben', { freePercent: '20' })
  w.health = () => ({ problems: [], disks: [disk('/films', 9)] })
  await evening(0)
  expect(w.raised.map((r) => JSON.stringify(r.recipients))).toEqual([
    expect.stringContaining('ben-phone'),
  ])
})

it('a library that cannot be looked at is asked again, never "no problem"', async () => {
  await w.save('problems', 'ann')
  w.health = () => {
    throw new Error('settings not read')
  }
  await w.tickAt(W0 + MIN)
  expect(w.said('the library has no problem')).toBe(0)
  w.health = () => ({ problems: [], disks: [disk('/films', 1)] })
  await w.tickAt(W0 + 20 * MIN)
  expect(w.raised).toHaveLength(1)
})

const bodies = () => w.raised.map((r) => r.body)
const failing = (...problems: readonly LibraryProblem[]) => {
  w.health = () => ({ problems })
}
const toldTo = async (targetId: string) => {
  const row = await w.records.kind(releaseRecordKinds['release-rules']).get('release-problems:ann')
  return Object.keys(row?.data.problemsTold?.[targetId] ?? {})
}

it('a second look that finds another problem tells neither; the other one is told the next day', async () => {
  await w.save('problems', 'ann')
  failing(SERIES)
  await w.tickAt(W0 + MIN)
  failing(MOVIES)
  await w.tickAt(W0 + 7 * MIN)
  expect(w.raised).toEqual([])
  await evening(1)
  expect(bodies()).toEqual([MOVIES_LINE])
})

it('after hours without the hub only what failed in both looks is told', async () => {
  await w.save('problems', 'ann')
  failing(SERIES)
  await w.tickAt(W0 + MIN)
  w.made()
  failing(MOVIES, SERIES)
  await w.tickAt(W0 + 180 * MIN)
  expect(bodies()).toEqual([SERIES_LINE])
})

it('a problem that appears after a send whose answer was lost is told the next day', async () => {
  await w.save('problems', 'ann')
  const taken = new Set<string>()
  const got: string[] = []
  w.answer = ({ occurrenceKey, body }) => {
    if (taken.has(occurrenceKey)) return { recipient: 0, status: 'duplicate', deliveryId: 'd' }
    taken.add(occurrenceKey)
    got.push(body)
    if (taken.size === 1) throw new Error('the hub went down')
    return QUEUED
  }
  failing(SERIES)
  await evening(0)
  failing(SERIES, MOVIES)
  w.health = () => ({ problems: [SERIES, MOVIES], disks: [disk('/films', 1)] })
  w.made()
  await w.tickAt(W0 + 12 * MIN)
  expect(await toldTo('ann-phone')).toEqual(['source:series'])
  await evening(1)
  expect(got).toEqual([
    SERIES_LINE,
    expect.stringMatching(/^The source of the movies.*\n.*\/films/),
  ])
})

it('a phone that is owed gets what the first message said, but not what is over', async () => {
  w.phones = [
    { id: 'ann-phone', owner: 'ann' },
    { id: 'ann-tablet', owner: 'ann' },
  ]
  await w.save('problems', 'ann', { targetIds: ['ann-phone', 'ann-tablet'] })
  w.answer = ({ recipients }) =>
    JSON.stringify(recipients).includes('tablet')
      ? { recipient: 0, status: 'refused', reason: 'rate-limited', retryAfterMs: 5 * MIN }
      : QUEUED
  failing(SERIES, EMPTY)
  await evening(0)
  const before = w.raised.length
  w.answer = () => QUEUED
  failing(SERIES, MOVIES)
  await w.tickAt(W0 + 90 * MIN)
  expect(bodies().slice(before)).toEqual([SERIES_LINE])
})

it('a problem that was over and comes back is told again, one nobody looked at is not', async () => {
  await w.save('problems', 'ann')
  failing(SERIES, EMPTY)
  await evening(0)
  w.health = () => ({ unknown: ['/films'] })
  await evening(1)
  failing(SERIES, EMPTY)
  await evening(2)
  expect(bodies().slice(1)).toEqual([SERIES_LINE])
})

it('what was told long ago is not kept, and a rule that goes on starts again', async () => {
  const id = await w.save('problems', 'ann')
  failing(UNREADABLE)
  await evening(0)
  w.health = () => ({ problems: [SERIES], unknown: ['/films'] })
  await evening(1)
  expect((await toldTo('ann-phone')).toSorted()).toEqual(['folder:/films', 'source:series'])
  await evening(8)
  expect(await toldTo('ann-phone')).toEqual(['source:series'])
  const { source } = w.made()
  await source.setRuleEnabled({ id, enabled: false })
  await source.setRuleEnabled({ id, enabled: true })
  const before = w.raised.length
  await evening(9)
  expect(bodies().slice(before)).toEqual([SERIES_LINE])
})

it('a folder whose disk is away is told every week', async () => {
  await w.save('problems', 'ann')
  failing({ ...EMPTY, why: 'gone' })
  for (const day of [0, 1, 6, 7, 8]) await evening(day)
  expect(w.raised).toHaveLength(2)
  expect(w.raised[0]?.body).toBe(
    'The folder /films is empty and not on the disk it was on: is the disk mounted?',
  )
})

it('an empty folder is told once for as long as it is empty', async () => {
  await w.save('problems', 'ann')
  failing(EMPTY)
  for (const day of [0, 1, 7, 8, 15, 22]) await evening(day)
  expect(w.raised).toHaveLength(1)
  failing()
  await evening(23)
  failing(EMPTY)
  await evening(24)
  expect(w.raised).toHaveLength(2)
})

it('a disk around the limit is told once, and again only after it had some room', async () => {
  await w.save('problems', 'ann')
  const roomOf = async (day: number, percent: number) => {
    w.health = () => ({ disks: [disk('/films', percent)] })
    await evening(day)
  }
  for (const [day, percent] of [9.9, 10.1, 9.9, 11.9, 9.9].entries()) await roomOf(day, percent)
  expect(w.raised).toHaveLength(1)
  await roomOf(5, 12.1)
  await roomOf(6, 9.9)
  expect(w.raised).toHaveLength(2)
})
